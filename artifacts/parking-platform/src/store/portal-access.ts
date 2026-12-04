import type { User } from "@workspace/api-client-react";
import { PORTAL_ROUTE_ACCESS, type PortalRoutePath } from "@/store/portal-routes";

type ScopedUser = Pick<User, "role" | "partnerId" | "parkingLotId"> & {
  assignedProvinces?: string[];
  assignedLanes?: string[];
  assignedInstallationIds?: number[];
};

export type ConfiguredLaneGate = {
  id: number;
  lotId: number;
  name: string;
  gateType: "entry" | "exit" | "both";
  laneKey: string | null;
};

export function configuredLaneLabel(lane: ConfiguredLaneGate) {
  const configuredNumber = lane.laneKey?.split(":").at(-1);
  return configuredNumber ? `${lane.name} · Làn ${configuredNumber}` : lane.name;
}

export function getAssignedLaneGates(
  gates: ConfiguredLaneGate[],
  user: Pick<ScopedUser, "assignedLanes"> | null | undefined,
  direction: "entry" | "exit",
) {
  const assigned = new Set(user?.assignedLanes ?? []);
  // The API already returns only gates inside the account's effective lane scope. An account
  // without explicit lane assignments may work every lane of its lot (same rule as the server).
  return gates
    .filter((gate) => gate.laneKey && (!assigned.size || assigned.has(gate.laneKey)))
    .filter((gate) => (gate as { status?: string }).status !== "maintenance")
    .filter((gate) => gate.gateType === direction || gate.gateType === "both");
}

export function hasAssignedPortalScope(user: ScopedUser) {
  if (user.role === "partner_admin") return Number.isSafeInteger(user.partnerId) && Number(user.partnerId) > 0;
  if (user.role === "technical_admin") {
    return Boolean(user.assignedInstallationIds?.length);
  }
  if (user.role === "support_noc") return Boolean(user.assignedProvinces?.length);
  if (user.role === "lot_admin" || user.role === "staff") {
    return Number.isSafeInteger(user.parkingLotId) && Number(user.parkingLotId) > 0;
  }
  return true;
}

export function canAccessPortalPath(user: ScopedUser, path: PortalRoutePath) {
  if (!hasAssignedPortalScope(user)) return false;
  if (user.role === "support_noc") return path === "/support/operations-center" || path === "/support/requests";
  const lanes = user.assignedLanes ?? [];
  const isLaneRoute = path === "/lot/entry" || path === "/staff/entry" || path === "/lot/exit" || path === "/staff/exit";
  // Lane assignments only narrow the lane screens. Site Admins assign lanes without
  // provinces, so a lane-only assignment must not lock the operator out of the portal.
  if (!isLaneRoute || !lanes.length) return true;
  if (path === "/lot/entry" || path === "/staff/entry") return lanes.some((lane) => /:entry:\d+$/.test(lane));
  if (path === "/lot/exit" || path === "/staff/exit") return lanes.some((lane) => /:exit:\d+$/.test(lane));
  return true;
}

export function canAccessPortalRoute(user: ScopedUser, path: PortalRoutePath) {
  const allowedRoles: readonly string[] = PORTAL_ROUTE_ACCESS[path];
  return allowedRoles.includes(user.role) && canAccessPortalPath(user, path);
}
