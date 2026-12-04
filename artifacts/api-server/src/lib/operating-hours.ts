export type OperatingHoursDay = { dayOfWeek: number; isOpen: boolean; openTime: string | null; closeTime: string | null };
export type OperatingHoursException = { date: string; label: string; isOpen: boolean; openTime: string | null; closeTime: string | null };

export function resolveOperatingStatus(input: {
  now: Date;
  weeklySchedule: OperatingHoursDay[];
  exceptions: OperatingHoursException[];
  legacyDefaults: boolean;
}) {
  const vietnam = new Date(input.now.getTime() + 7 * 60 * 60 * 1000);
  const date = vietnam.toISOString().slice(0, 10);
  const dayOfWeek = (vietnam.getUTCDay() + 6) % 7;
  const time = `${String(vietnam.getUTCHours()).padStart(2, "0")}:${String(vietnam.getUTCMinutes()).padStart(2, "0")}`;
  const exception = input.exceptions.find((item) => item.date === date);
  const weekly = input.weeklySchedule.find((item) => item.dayOfWeek === dayOfWeek);
  const selected = exception ?? weekly;
  if (!selected) return null;
  const openTime = selected.openTime?.slice(0, 5) ?? null;
  const closeTime = selected.closeTime?.slice(0, 5) ?? null;
  const isOpen = selected.isOpen && Boolean(openTime && closeTime && time >= openTime && time < closeTime);
  return {
    date, dayOfWeek, checkedAt: input.now.toISOString(), isOpen,
    status: isOpen ? "open" as const : "closed" as const,
    openTime, closeTime,
    label: exception?.label ?? null,
    source: exception ? "date_exception" as const : input.legacyDefaults ? "legacy_hours" as const : "weekly_schedule" as const,
  };
}
