import type {
  LocalCoreClockDiagnosticCheck,
  LocalCoreDiagnosticsChecks,
} from "./generated/api.schemas";

const validClockResult: LocalCoreClockDiagnosticCheck = {
  status: "error",
  checkedAt: new Date().toISOString(),
  durationMs: 10,
};

const validUnavailableClock: LocalCoreClockDiagnosticCheck = {
  status: "unavailable",
  checkedAt: new Date().toISOString(),
  durationMs: 10,
  unavailableReason: "cloud_time_unavailable",
};

const conflictingClockReport: LocalCoreClockDiagnosticCheck = {
  status: "error",
  checkedAt: new Date().toISOString(),
  durationMs: 10,
  // @ts-expect-error unavailableReason is only allowed with status "unavailable".
  unavailableReason: "cloud_time_unavailable",
};

const conflictingOkClock: LocalCoreClockDiagnosticCheck = {
  status: "ok",
  checkedAt: new Date().toISOString(),
  durationMs: 10,
  // @ts-expect-error unavailableReason is only allowed when status is "unavailable".
  unavailableReason: "cloud_health_failed",
};

const clockReasonOnDns: LocalCoreDiagnosticsChecks["dns"] = {
  status: "unavailable",
  checkedAt: new Date().toISOString(),
  durationMs: 10,
  // @ts-expect-error clock-only reasons are not allowed on DNS checks.
  unavailableReason: "cloud_time_unavailable",
};

const clockReasonOnResources: LocalCoreDiagnosticsChecks["resources"] = {
  status: "unavailable",
  checkedAt: new Date().toISOString(),
  durationMs: 10,
  // @ts-expect-error clock-only reasons are not allowed on resource checks.
  unavailableReason: "cloud_time_unavailable",
};

const clockReasonOnAdapters: LocalCoreDiagnosticsChecks["adapters"] = {
  status: "unavailable",
  checkedAt: new Date().toISOString(),
  durationMs: 10,
  // @ts-expect-error clock-only reasons are not allowed on adapter checks.
  unavailableReason: "cloud_time_unavailable",
};

void [
  validClockResult,
  validUnavailableClock,
  conflictingClockReport,
  conflictingOkClock,
  clockReasonOnDns,
  clockReasonOnResources,
  clockReasonOnAdapters,
];
