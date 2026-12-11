import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, gte, lt, or } from "drizzle-orm";
import { barrierCommandsTable, camerasTable, db, devicesTable, parkingGatesTable, parkingLotsTable, type BarrierCommand } from "@workspace/db";

/**
 * Barrier opening.
 *
 * ParkOS runs on the Internet and cannot reach a barrier inside the car park's own network. Each lot therefore
 * runs a small barrier agent on a computer at the gate: it asks the cloud for open commands over HTTPS
 * (outbound only, no port to open) and opens the barrier on the local network, through the relay output of the
 * lane camera or through a network relay controller.
 *
 * Safety rules:
 *  - a command lives only a few seconds: a command that was not picked up in time is never delivered later;
 *  - a command is delivered once (pending → sent is a single conditional update);
 *  - only lanes whose barrier is set to open by camera relay or network controller get commands.
 */
export const BARRIER_COMMAND_TTL_MS = 15_000;
export const BARRIER_AGENT_ONLINE_MS = 90_000;
export const BARRIER_AGENT_MAX_WAIT_SECONDS = 25;

export type BarrierOpenReason = "entry_recorded" | "exit_approved" | "test";
export type BarrierOpenStatus = "queued" | "disabled" | "manual" | "no_barrier" | "unsupported" | "no_lane";

export type BarrierOpenResult = {
  status: BarrierOpenStatus;
  commandId?: number;
  agentOnline?: boolean;
  message: string;
};

const COMMAND_METHODS = new Set(["camera_relay", "network_controller"]);

export function barrierAgentKey(lotId: number, secret = process.env.SESSION_SECRET): string | null {
  if (!secret) return null;
  return createHmac("sha256", secret).update(`lane-barrier-agent:${lotId}`).digest("base64url").slice(0, 32);
}

export function barrierAgentKeyMatches(lotId: number, key: unknown, secret = process.env.SESSION_SECRET): boolean {
  const expected = barrierAgentKey(lotId, secret);
  if (!expected || typeof key !== "string" || key.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(key));
}

export function barrierAgentPath(lotId: number): string | null {
  const key = barrierAgentKey(lotId);
  return key ? `/api/lane-equipment/barrier-agent/${lotId}/${key}` : null;
}

export function barrierAgentOnline(lastSeenAt: Date | null | undefined, now = Date.now()): boolean {
  return Boolean(lastSeenAt && now - new Date(lastSeenAt).getTime() <= BARRIER_AGENT_ONLINE_MS);
}

/** Camera brand guessed from the stream path the lane screen found, so the agent sends the right relay command. */
export function cameraBrandOf(url: string | null | undefined): "hikvision" | "dahua" | "unknown" {
  if (!url) return "unknown";
  if (/\/Streaming\/Channels|\/ISAPI\//i.test(url)) return "hikvision";
  if (/\/cam\/realmonitor|\/cgi-bin\//i.test(url)) return "dahua";
  return "unknown";
}

/** Host and login of a camera, read from its stored stream address. */
export function cameraLoginOf(url: string | null | undefined): { host: string; username: string; password: string } | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!parsed.hostname) return null;
    return { host: parsed.hostname, username: decodeURIComponent(parsed.username), password: decodeURIComponent(parsed.password) };
  } catch {
    return null;
  }
}

/** Accepts an IP/host (optionally with port) or a full http(s) link of a relay controller. */
export function parseControllerAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const address = value.trim();
  if (/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(address)) return address;
  try {
    const url = new URL(address);
    if ((url.protocol === "http:" || url.protocol === "https:") && url.hostname && address.length <= 500) return address;
  } catch { /* not a link */ }
  return null;
}

const MESSAGES: Record<BarrierOpenStatus, string> = {
  queued: "Đã gửi lệnh mở barie.",
  disabled: "Bãi đang tắt tự mở barie; mở barie tại chốt.",
  manual: "Barie làn này mở bằng tay; mở barie tại chốt.",
  no_barrier: "Làn chưa gắn barie.",
  unsupported: "Barie nối máy tính qua RS485/USB chưa nhận lệnh tự động; mở barie tại chốt.",
  no_lane: "Không tìm thấy làn.",
};

/** Queues an open command for the barrier of a lane, if that lane's barrier can take commands. */
export async function requestBarrierOpen(input: {
  lotId: number; laneKey?: string; gateId?: number; reason: BarrierOpenReason; referenceId?: string | null; requestedBy?: number | null;
}): Promise<BarrierOpenResult> {
  const result = (status: BarrierOpenStatus, extra: Partial<BarrierOpenResult> = {}): BarrierOpenResult => ({ status, message: MESSAGES[status], ...extra });
  const [gate] = await db.select().from(parkingGatesTable).where(and(
    eq(parkingGatesTable.lotId, input.lotId),
    input.gateId ? eq(parkingGatesTable.id, input.gateId) : eq(parkingGatesTable.laneKey, input.laneKey ?? ""),
  )).limit(1);
  if (!gate) return result("no_lane");
  const [lot] = await db.select({ barrierAutoOpen: parkingLotsTable.barrierAutoOpen, agentSeen: parkingLotsTable.barrierAgentLastSeenAt })
    .from(parkingLotsTable).where(eq(parkingLotsTable.id, input.lotId)).limit(1);
  if (!lot) return result("no_lane");
  if (input.reason !== "test" && !lot.barrierAutoOpen) return result("disabled");
  const [barrier] = gate.deviceId
    ? await db.select().from(devicesTable).where(and(eq(devicesTable.id, gate.deviceId), eq(devicesTable.type, "barrier"))).limit(1)
    : [];
  if (!barrier) return result("no_barrier");
  const method = barrier.connectionType ?? "manual";
  if (method === "local_core") return result("unsupported");
  if (!COMMAND_METHODS.has(method)) return result("manual");
  const now = new Date();
  const [command] = await db.insert(barrierCommandsTable).values({
    lotId: input.lotId, gateId: gate.id, laneKey: gate.laneKey ?? input.laneKey ?? "", barrierDeviceId: barrier.id, openMethod: method,
    reason: input.reason, referenceId: input.referenceId ?? null, requestedBy: input.requestedBy ?? null,
    expiresAt: new Date(now.getTime() + BARRIER_COMMAND_TTL_MS),
  }).returning();
  const agentOnline = barrierAgentOnline(lot.agentSeen, now.getTime());
  return result("queued", {
    commandId: command.id,
    agentOnline,
    message: agentOnline ? MESSAGES.queued : "Đã gửi lệnh mở barie, nhưng chương trình mở barie tại bãi đang không kết nối.",
  });
}

/** What the agent needs to open the barrier of one command. Camera logins only go to the agent of the same lot. */
export async function agentCommandView(command: BarrierCommand) {
  const base = { id: command.id, laneKey: command.laneKey, reason: command.reason, openMethod: command.openMethod, expiresAt: command.expiresAt };
  if (command.openMethod === "network_controller") {
    const [barrier] = command.barrierDeviceId
      ? await db.select({ ipAddress: devicesTable.ipAddress }).from(devicesTable).where(eq(devicesTable.id, command.barrierDeviceId)).limit(1)
      : [];
    const address = barrier?.ipAddress ?? "";
    return { ...base, target: /^https?:\/\//i.test(address) ? { url: address } : { host: address } };
  }
  const [gate] = await db.select().from(parkingGatesTable).where(eq(parkingGatesTable.id, command.gateId)).limit(1);
  const cameras = await db.select().from(camerasTable).where(and(eq(camerasTable.lotId, command.lotId), eq(camerasTable.lprEnabled, true),
    gate?.cameraId ? or(eq(camerasTable.gateId, command.gateId), eq(camerasTable.id, gate.cameraId)) : eq(camerasTable.gateId, command.gateId)));
  const camera = cameras[0];
  const url = camera?.rtspUrl || camera?.streamUrl || null;
  const login = cameraLoginOf(url);
  return { ...base, target: { host: login?.host ?? camera?.ipAddress ?? "", username: login?.username ?? "", password: login?.password ?? "", brand: cameraBrandOf(url) } };
}

/** Marks the lot's agent as seen, expires stale commands and hands out the ones still valid (each only once). */
export async function claimBarrierCommands(lotId: number, now = new Date()): Promise<BarrierCommand[]> {
  await db.update(barrierCommandsTable).set({ status: "expired", completedAt: now })
    .where(and(eq(barrierCommandsTable.lotId, lotId), eq(barrierCommandsTable.status, "pending"), lt(barrierCommandsTable.expiresAt, now)));
  return db.update(barrierCommandsTable).set({ status: "sent", sentAt: now })
    .where(and(eq(barrierCommandsTable.lotId, lotId), eq(barrierCommandsTable.status, "pending"), gte(barrierCommandsTable.expiresAt, now)))
    .returning();
}

export async function markBarrierAgentSeen(lotId: number, now = new Date()) {
  await db.update(parkingLotsTable).set({ barrierAgentLastSeenAt: now }).where(eq(parkingLotsTable.id, lotId));
}

export async function completeBarrierCommand(lotId: number, commandId: number, ok: boolean, error?: string | null) {
  const [command] = await db.update(barrierCommandsTable)
    .set({ status: ok ? "opened" : "failed", error: ok ? null : (error ?? "Không mở được barie.").slice(0, 300), completedAt: new Date() })
    .where(and(eq(barrierCommandsTable.id, commandId), eq(barrierCommandsTable.lotId, lotId), eq(barrierCommandsTable.status, "sent")))
    .returning();
  return command ?? null;
}

/** A command as the lane screens see it; a pending command past its expiry reads as expired. */
export function barrierCommandStatus(command: BarrierCommand, now = Date.now()) {
  const status = command.status === "pending" && new Date(command.expiresAt).getTime() < now ? "expired"
    : command.status === "sent" && command.sentAt && now - new Date(command.sentAt).getTime() > 20_000 ? "unknown"
      : command.status;
  const labels: Record<string, string> = {
    pending: "Đang chờ chương trình tại bãi nhận lệnh…",
    sent: "Chương trình tại bãi đang mở barie…",
    opened: "Barie đã mở.",
    failed: `Không mở được barie: ${command.error ?? "lỗi không rõ"}. Mở barie tại chốt.`,
    expired: "Chương trình tại bãi không nhận lệnh kịp. Mở barie tại chốt.",
    unknown: "Chưa nhận kết quả từ chương trình tại bãi. Kiểm tra barie tại chốt.",
  };
  return { id: command.id, status, error: command.error, laneKey: command.laneKey, lotId: command.lotId, message: labels[status] ?? status };
}
