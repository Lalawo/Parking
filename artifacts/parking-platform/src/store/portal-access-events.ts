type PortalAccessChange = {
  type?: string;
  role?: string;
  moduleKey?: string;
  menuPaths?: string[];
  enabled?: boolean;
  eventId?: string;
  changedAt?: string;
};

const ACCESS_EVENT = "parkos:portal-access-changed";
const ACCESS_STORAGE_KEY = "parkos:portal-access-updated";
const ACCESS_CHANNEL = "parkos-portal-access";

function createEventId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function announcePortalModuleAccessChange(change: Omit<PortalAccessChange, "type" | "eventId" | "changedAt">) {
  const payload: PortalAccessChange = {
    ...change,
    type: "portal-module-access-changed",
    eventId: createEventId(),
    changedAt: new Date().toISOString(),
  };

  window.dispatchEvent(new CustomEvent(ACCESS_EVENT, { detail: payload }));
  try {
    window.localStorage.setItem(ACCESS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // BroadcastChannel remains available when storage is restricted.
  }
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(ACCESS_CHANNEL);
      channel.postMessage(payload);
      channel.close();
    }
  } catch {
    // A storage notification is already queued when BroadcastChannel is blocked.
  }
}

export function subscribePortalAccessChanges(
  role: string,
  path: string | undefined,
  onChange: () => void,
) {
  const seenEventIds = new Set<string>();
  const accept = (value: unknown) => {
    const change = value && typeof value === "object" ? value as PortalAccessChange : null;
    if (change?.role && change.role !== role) return;
    if (path && Array.isArray(change?.menuPaths) && !change.menuPaths.includes(path)) return;
    if (change?.eventId) {
      if (seenEventIds.has(change.eventId)) return;
      seenEventIds.add(change.eventId);
      if (seenEventIds.size > 30) seenEventIds.delete(seenEventIds.values().next().value!);
    }
    onChange();
  };
  const onCustomEvent = (event: Event) => accept((event as CustomEvent<PortalAccessChange>).detail);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== ACCESS_STORAGE_KEY) return;
    try {
      accept(event.newValue ? JSON.parse(event.newValue) : null);
    } catch {
      accept(null);
    }
  };
  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") channel = new BroadcastChannel(ACCESS_CHANNEL);
  } catch {
    // The storage event remains available as a cross-tab fallback.
  }
  const onMessage = (event: MessageEvent<PortalAccessChange>) => accept(event.data);

  window.addEventListener(ACCESS_EVENT, onCustomEvent);
  window.addEventListener("storage", onStorage);
  channel?.addEventListener("message", onMessage);
  return () => {
    window.removeEventListener(ACCESS_EVENT, onCustomEvent);
    window.removeEventListener("storage", onStorage);
    channel?.removeEventListener("message", onMessage);
    channel?.close();
  };
}
