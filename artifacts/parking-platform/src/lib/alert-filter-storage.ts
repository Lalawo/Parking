export type AlertFilterState = {
  status: string;
  alertType: string;
  severity: string;
  operator: string;
  createdFrom: string;
  createdTo: string;
  acknowledgedFrom: string;
  acknowledgedTo: string;
};

const validStatuses = new Set(["all", "open", "acknowledged", "resolved"]);
const validSeverities = new Set(["all", "low", "medium", "high", "critical"]);

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function readAlertFilterState(key: string, defaults: AlertFilterState): AlertFilterState {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return { ...defaults };
    const stored = value as Record<string, unknown>;
    return {
      status: typeof stored.status === "string" && validStatuses.has(stored.status) ? stored.status : defaults.status,
      alertType: typeof stored.alertType === "string" ? stored.alertType.slice(0, 120) : defaults.alertType,
      severity: typeof stored.severity === "string" && validSeverities.has(stored.severity) ? stored.severity : defaults.severity,
      operator: typeof stored.operator === "string" ? stored.operator.slice(0, 120) : defaults.operator,
      createdFrom: stored.createdFrom === "" || validDate(stored.createdFrom)
        ? stored.createdFrom as string : defaults.createdFrom,
      createdTo: stored.createdTo === "" || validDate(stored.createdTo)
        ? stored.createdTo as string : defaults.createdTo,
      acknowledgedFrom: stored.acknowledgedFrom === "" || validDate(stored.acknowledgedFrom)
        ? stored.acknowledgedFrom as string : defaults.acknowledgedFrom,
      acknowledgedTo: stored.acknowledgedTo === "" || validDate(stored.acknowledgedTo)
        ? stored.acknowledgedTo as string : defaults.acknowledgedTo,
    };
  } catch {
    return { ...defaults };
  }
}

export function writeAlertFilterState(key: string, filters: AlertFilterState, defaults: AlertFilterState) {
  try {
    if (Object.keys(defaults).every((field) =>
      filters[field as keyof AlertFilterState] === defaults[field as keyof AlertFilterState])) {
      window.localStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(key, JSON.stringify(filters));
  } catch {
    // Storage may be disabled; active filters still work for the current page.
  }
}
