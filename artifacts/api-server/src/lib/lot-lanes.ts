import { db, parkingLotsTable, parkingGatesTable, devicesTable } from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";

type Executor = Pick<typeof db, "select" | "insert" | "update">;

export function lotSiteCode(lotId: number) {
  return `LOT-${String(lotId).padStart(6, "0")}`;
}

/**
 * Make sure every configured entry/exit lane of a lot has an operable gate:
 *  - one parking_gate per lane with laneKey `${lotId}:entry:n` / `${lotId}:exit:n`;
 *  - every exit gate is linked to a barrier controller record (manual until a Device Gateway is connected),
 *    which the exit-authorization flow requires.
 * Gates of lanes that no longer exist are put into maintenance instead of being deleted (history is kept).
 * Idempotent: safe to call after create, update, approval and at start-up.
 */
export async function ensureLotLanes(executor: Executor, lotId: number) {
  const [lot] = await executor.select({
    id: parkingLotsTable.id, entryLaneCount: parkingLotsTable.entryLaneCount, exitLaneCount: parkingLotsTable.exitLaneCount,
  }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  if (!lot) return { createdGates: 0, createdBarriers: 0 };
  const gates = await executor.select().from(parkingGatesTable).where(eq(parkingGatesTable.lotId, lotId));
  const wanted = [
    ...Array.from({ length: Math.max(0, lot.entryLaneCount) }, (_, i) => ({ direction: "entry" as const, index: i + 1 })),
    ...Array.from({ length: Math.max(0, lot.exitLaneCount) }, (_, i) => ({ direction: "exit" as const, index: i + 1 })),
  ];
  const wantedKeys = new Set(wanted.map(({ direction, index }) => `${lotId}:${direction}:${index}`));
  let createdGates = 0;
  let createdBarriers = 0;
  for (const { direction, index } of wanted) {
    const laneKey = `${lotId}:${direction}:${index}`;
    let gate = gates.find((row) => row.laneKey === laneKey);
    if (!gate) {
      [gate] = await executor.insert(parkingGatesTable).values({
        lotId, laneKey, gateType: direction, status: "open",
        name: direction === "entry" ? `Làn vào ${index}` : `Làn ra ${index}`,
        notes: "Tự tạo theo cấu hình số làn của bãi.",
      }).returning();
      createdGates += 1;
    } else if (gate.status === "maintenance" && gate.notes?.includes("Làn đã bỏ khỏi cấu hình")) {
      await executor.update(parkingGatesTable).set({ status: "open", notes: "Tự tạo theo cấu hình số làn của bãi." }).where(eq(parkingGatesTable.id, gate.id));
    }
    if (direction === "exit" && !gate.deviceId) {
      const code = `LOT-${lotId}-BARRIER-OUT-${index}`;
      let [barrier] = await executor.select().from(devicesTable).where(eq(devicesTable.deviceId, code)).limit(1);
      if (!barrier) {
        [barrier] = await executor.insert(devicesTable).values({
          deviceId: code, name: `Barie làn ra ${index} (vận hành thủ công)`, type: "barrier", lotId,
          laneCode: laneKey, laneDirection: "exit", connectionType: "manual", protocol: "manual", status: "offline",
        }).returning();
        createdBarriers += 1;
      }
      await executor.update(parkingGatesTable).set({ deviceId: barrier.id }).where(eq(parkingGatesTable.id, gate.id));
    }
  }
  const stale = gates.filter((row) => row.laneKey && /^\d+:(entry|exit):\d+$/.test(row.laneKey) && !wantedKeys.has(row.laneKey) && row.status !== "maintenance");
  if (stale.length) {
    await executor.update(parkingGatesTable).set({ status: "maintenance", notes: "Làn đã bỏ khỏi cấu hình số làn của bãi." })
      .where(and(eq(parkingGatesTable.lotId, lotId), inArray(parkingGatesTable.id, stale.map((row) => row.id))));
  }
  return { createdGates, createdBarriers };
}
