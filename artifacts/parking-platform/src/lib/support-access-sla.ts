export const SUPPORT_ACCESS_SLA_DEFAULT_MINUTES = 30;
export const SUPPORT_ACCESS_SLA_MIN_MINUTES = 1;
export const SUPPORT_ACCESS_SLA_MAX_MINUTES = 1440;

export function isSupportAccessOverdue(waitingMs: number, thresholdMinutes: number) {
  return Number.isFinite(waitingMs) && waitingMs >= thresholdMinutes * 60_000;
}
