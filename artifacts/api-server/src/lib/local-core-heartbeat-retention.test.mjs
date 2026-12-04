import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLocalCoreHeartbeatRetentionStatus,
  cleanupLocalCoreHeartbeatHistory,
  LOCAL_CORE_HEARTBEAT_RETENTION_DAYS,
  LOCAL_CORE_HEARTBEAT_RETENTION_FAILURE_ALERT_THRESHOLD,
  LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR,
  LOCAL_CORE_HEARTBEAT_RETENTION_STALE_AFTER_MINUTES,
  projectLocalCoreHeartbeatRetentionRunHistory,
  runLocalCoreHeartbeatRetentionSweep,
  syncLocalCoreHeartbeatRetentionRecoveryAlert,
} from "./local-core-heartbeat-retention.ts";

test("retention run history defaults recovery counts for rows created before recovery tracking", () => {
  const now = new Date("2026-10-20T12:00:00.000Z");
  const projected = projectLocalCoreHeartbeatRetentionRunHistory([
    { id: 1, status: "error", startedAt: now, completedAt: now, deletedRows: 0, error: "private details" },
    { id: 2, status: "completed", startedAt: now, completedAt: now, deletedRows: 3, error: null },
  ], now);

  assert.equal(projected[0].recoveredAbandonedRuns, 0);
  assert.equal(projected[0].status, "error");
  assert.equal(projected[0].error, LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR);
  assert.equal(projected[1].recoveredAbandonedRuns, 0);
  assert.equal(projected[1].status, "completed");
  assert.equal(projected[1].error, null);
});

test("retention run history projects stale running sweeps as safe errors without changing recent runs", () => {
  const now = new Date("2026-10-20T12:00:00.000Z");
  const staleAt = new Date(now.getTime() - LOCAL_CORE_HEARTBEAT_RETENTION_STALE_AFTER_MINUTES * 60_000 - 1);
  const boundaryAt = new Date(now.getTime() - LOCAL_CORE_HEARTBEAT_RETENTION_STALE_AFTER_MINUTES * 60_000);
  const recentAt = new Date(now.getTime() - 5 * 60_000);
  const runs = [
    { id: 1, status: "running", startedAt: staleAt, completedAt: null, error: null },
    { id: 2, status: "running", startedAt: boundaryAt, completedAt: null, error: null },
    { id: 3, status: "running", startedAt: recentAt, completedAt: null, error: null },
    { id: 4, status: "completed", startedAt: staleAt, completedAt: now, error: null },
  ];

  const projected = projectLocalCoreHeartbeatRetentionRunHistory(runs, now);

  assert.equal(projected[0].status, "error");
  assert.equal(projected[0].error, LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR);
  assert.equal(projected[0].completedAt, null, "an unresolved run stays visibly unresolved");
  assert.equal(projected[1].status, "running", "exactly at the grace threshold is not stale");
  assert.equal(projected[1].error, null);
  assert.equal(projected[2].status, "running", "a genuinely recent run remains running");
  assert.equal(projected[2].error, null);
  assert.equal(projected[3].status, "completed", "settled success remains unchanged");
  assert.equal(projected[3].error, null);
  assert.equal(runs[0].status, "running", "projection does not mutate stored history rows");
});

test("heartbeat retention preserves the exact cutoff, removes older rows across batches, and leaves other tables alone", async () => {
  const now = new Date("2026-10-20T12:00:00.000Z");
  const cutoff = new Date(now.getTime() - LOCAL_CORE_HEARTBEAT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const expiredAt = new Date(cutoff.getTime() - 1);
  const heartbeats = Array.from({ length: 5_001 }, (_, index) => ({
    id: index + 1,
    occurredAt: expiredAt,
  }));
  heartbeats.push(
    { id: 5_002, occurredAt: cutoff },
    { id: 5_003, occurredAt: new Date(cutoff.getTime() + 1) },
  );
  const unrelatedSyncReceipts = [{ id: "receipt-old", occurredAt: expiredAt }];
  const sqlCalls = [];
  const database = {
    async query(sql, values) {
      sqlCalls.push(sql);
      assert.match(sql, /DELETE FROM local_core_heartbeat_history/);
      assert.doesNotMatch(sql, /DELETE FROM local_sync_receipts/);
      const [queryCutoff, limit] = values;
      const expired = heartbeats
        .filter((row) => row.occurredAt < queryCutoff)
        .sort((a, b) => a.occurredAt - b.occurredAt || a.id - b.id)
        .slice(0, limit);
      const deletedIds = new Set(expired.map((row) => row.id));
      for (let index = heartbeats.length - 1; index >= 0; index -= 1) {
        if (deletedIds.has(heartbeats[index].id)) heartbeats.splice(index, 1);
      }
      return { rows: expired.map(({ id }) => ({ id })) };
    },
  };

  const result = await cleanupLocalCoreHeartbeatHistory(database, now);

  assert.equal(result.cutoff.toISOString(), cutoff.toISOString());
  assert.equal(result.deletedRows, 5_001, "the count includes rows deleted from both batches");
  assert.equal(sqlCalls.length, 2, "the second query drains the final partial batch");
  assert.equal(heartbeats.length, 2);
  assert.ok(heartbeats.some((row) => row.occurredAt.getTime() === cutoff.getTime()), "the exact 180-day boundary is retained");
  assert.ok(heartbeats.some((row) => row.occurredAt.getTime() === cutoff.getTime() + 1), "newer incident context is retained");
  assert.equal(unrelatedSyncReceipts.length, 1, "unrelated table data remains untouched");
});

test("a failed sweep preserves the most recent successful completion and count while exposing only a safe error", async () => {
  const state = {
    lastStartedAt: null,
    lastCompletedAt: null,
    lastDeletedRows: 0,
    lastError: null,
  };
  const runRecords = [];
  const activeAlerts = [];
  const historyPruneCalls = [];
  let configuredFailureThreshold = 3;
  let failNextDelete = false;
  let failNextRunErrorWrite = false;
  let failNextStatusErrorWrite = false;
  const database = {
    async query(sql, values) {
      if (sql.includes("SELECT failure_alert_threshold")) {
        return { rows: [{ failure_alert_threshold: configuredFailureThreshold }] };
      }
      if (sql.includes("INSERT INTO local_core_heartbeat_retention_status") && sql.includes("lease_owner")) {
        return { rows: [{ id: 1 }] };
      }
      if (sql.includes("UPDATE local_core_heartbeat_retention_status") && sql.includes("lease_expires_at")) {
        return { rows: [{ id: 1 }] };
      }
      if (sql.includes("UPDATE local_core_heartbeat_retention_status") && sql.includes("lease_owner=NULL")) {
        return { rows: [] };
      }
      if (sql.includes("SELECT status") && sql.includes("local_core_heartbeat_retention_runs")) {
        const limit = values[0];
        return {
          rows: runRecords
            .filter((run) => run.status !== "running")
            .sort((a, b) => b.startedAt - a.startedAt || b.id - a.id)
            .slice(0, limit)
            .map(({ status }) => ({ status })),
        };
      }
      if (sql.includes("SELECT id") && sql.includes("FROM alerts")) {
        return { rows: activeAlerts.filter((alert) => ["open", "acknowledged"].includes(alert.status)).slice(0, 1).map(({ id }) => ({ id })) };
      }
      if (sql.includes("INSERT INTO alerts")) {
        activeAlerts.push({ id: activeAlerts.length + 1, status: "open", message: values[1], details: values[2] });
        return { rows: [] };
      }
      if (sql.includes("UPDATE alerts") && sql.includes("SET status='resolved'")) {
        for (const alert of activeAlerts) {
          if (["open", "acknowledged"].includes(alert.status)) alert.status = "resolved";
        }
        return { rows: [] };
      }
      if (sql.includes("UPDATE alerts") && sql.includes("SET message=")) {
        const alert = activeAlerts.find((item) => item.id === values[2]);
        Object.assign(alert, { message: values[0], details: values[1] });
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO local_core_heartbeat_retention_runs")) {
        runRecords.push({ id: runRecords.length + 1, startedAt: values[0], status: "running", deletedRows: 0, recoveredAbandonedRuns: 0, error: null });
        return { rows: [{ id: runRecords.length }] };
      }
      if (sql.includes("INSERT INTO local_core_heartbeat_retention_status")) {
        state.lastStartedAt = values[0];
        state.lastError = null;
        return { rows: [] };
      }
      if (sql.includes("DELETE FROM local_core_heartbeat_history")) {
        if (failNextDelete) {
          failNextDelete = false;
          throw new Error("database password=private");
        }
        return { rows: [{ id: 41 }, { id: 42 }, { id: 43 }] };
      }
      if (sql.includes("SET last_completed_at")) {
        [state.lastCompletedAt, state.lastDeletedRows] = values;
        state.lastError = null;
        return { rows: [] };
      }
      if (sql.includes("WITH recovered AS (")) {
        const abandonedRuns = runRecords.filter((run) => run.id < values[2] && run.status === "running");
        for (const run of abandonedRuns) {
          Object.assign(run, { completedAt: values[0], status: "error", error: values[1] });
        }
        const run = runRecords.find((item) => item.id === values[2]);
        Object.assign(run, {
          completedAt: values[0],
          status: "completed",
          deletedRows: values[3],
          recoveredAbandonedRuns: abandonedRuns.length,
        });
        return { rows: [{ recovered_abandoned_runs: abandonedRuns.length }] };
      }
      if (sql.includes("DELETE FROM local_core_heartbeat_retention_runs")) {
        historyPruneCalls.push({ sql, values });
        return { rows: [] };
      }
      if (sql.includes("UPDATE local_core_heartbeat_retention_runs") && sql.includes("AND id<$3")) {
        for (const run of runRecords) {
          if (run.id < values[2] && run.status === "running") {
            Object.assign(run, { completedAt: values[0], status: "error", error: values[1] });
          }
        }
        return { rows: [] };
      }
      if (sql.includes("UPDATE local_core_heartbeat_retention_runs") && sql.includes("status='error'")) {
        if (failNextRunErrorWrite) {
          failNextRunErrorWrite = false;
          throw new Error("simulated run failure-state write error");
        }
        const run = runRecords.find((item) => item.id === values[2]);
        Object.assign(run, { completedAt: values[0], status: "error", error: values[1] });
        return { rows: [] };
      }
      if (sql.includes("SET last_error")) {
        if (failNextStatusErrorWrite) {
          failNextStatusErrorWrite = false;
          throw new Error("simulated overall status failure-state write error");
        }
        [state.lastError] = values;
        return { rows: [] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  const logger = { info() {}, error() {} };

  const first = await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date("2026-10-19T12:00:00Z"));
  assert.deepEqual(first, { status: "completed", deletedRows: 3 });
  const lastSuccessAt = state.lastCompletedAt;
  failNextDelete = true;
  const second = await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date("2026-10-20T12:00:00Z"));

  assert.deepEqual(second, { status: "error" });
  assert.equal(state.lastCompletedAt, lastSuccessAt, "failure leaves last successful completion timestamp intact");
  assert.equal(state.lastDeletedRows, 3, "failure leaves last successful deletion count intact");
  const apiStatus = buildLocalCoreHeartbeatRetentionStatus(state);
  assert.equal(apiStatus.status, "error");
  assert.equal(apiStatus.lastCompletedAt, lastSuccessAt);
  assert.equal(apiStatus.lastDeletedRows, 3);
  assert.equal(apiStatus.lastError, "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.");
  assert.doesNotMatch(apiStatus.lastError, /password|private/);
  assert.deepEqual(runRecords.map(({ status, deletedRows }) => ({ status, deletedRows })), [
    { status: "completed", deletedRows: 3 },
    { status: "error", deletedRows: 0 },
  ]);
  assert.equal(runRecords[1].error, apiStatus.lastError);
  assert.equal(historyPruneCalls[0].values[0].getTime(), lastSuccessAt.getTime() - 90 * 24 * 60 * 60 * 1000);
  assert.match(historyPruneCalls[1].sql, /OFFSET \$1/);
  assert.equal(historyPruneCalls[1].values[0], 5_000, "history is also bounded by a maximum row count");

  failNextDelete = true;
  await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date("2026-10-21T12:00:00Z"));
  assert.equal(activeAlerts.length, 0, "the alert does not open before the configured threshold");
  failNextDelete = true;
  await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date("2026-10-22T12:00:00Z"));
  assert.equal(activeAlerts.length, 1, "crossing the threshold creates one operational alert");
  assert.equal(activeAlerts[0].status, "open");
  assert.match(activeAlerts[0].message, /3 lượt liên tiếp/);
  failNextDelete = true;
  await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date("2026-10-23T12:00:00Z"));
  assert.equal(activeAlerts.length, 1, "additional failures update the active incident rather than duplicating it");
  assert.match(activeAlerts[0].message, /4 lượt liên tiếp/);

  const recovery = await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date("2026-10-24T12:00:00Z"));
  assert.equal(recovery.status, "completed");
  assert.equal(activeAlerts[0].status, "resolved", "a successful cleanup clears the active warning");

  const faultTime = new Date(Date.now() - 10 * 60_000);
  failNextDelete = true;
  failNextRunErrorWrite = true;
  const failedRunWrite = await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date(faultTime.getTime()));
  assert.deepEqual(failedRunWrite, { status: "error" });
  assert.equal(state.lastError, LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR, "overall status is persisted even when the run-row update fails");
  const orphanedRun = runRecords.at(-1);
  assert.equal(orphanedRun.status, "running", "the simulated failed write leaves the run row unresolved");
  assert.equal(buildLocalCoreHeartbeatRetentionStatus(state, [orphanedRun]).status, "error");
  const recoveredOrphan = await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date(faultTime.getTime() + 60_000));
  assert.equal(recoveredOrphan.status, "completed");
  assert.equal(orphanedRun.status, "error", "a later successful sweep settles the abandoned run as failed");
  assert.equal(runRecords.at(-1).recoveredAbandonedRuns, 1, "the successful retry records that it recovered the abandoned run");
  assert.equal(buildLocalCoreHeartbeatRetentionStatus(state, [runRecords.at(-1)]).status, "completed");

  failNextDelete = true;
  failNextStatusErrorWrite = true;
  const failedStatusWrite = await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date(faultTime.getTime() + 120_000));
  assert.deepEqual(failedStatusWrite, { status: "error" });
  const failedRun = runRecords.at(-1);
  assert.equal(failedRun.status, "error", "the run row is persisted even when the overall status update fails");
  assert.equal(state.lastError, null, "the simulated status-write failure leaves the prior status row unchanged");
  assert.equal(buildLocalCoreHeartbeatRetentionStatus(state, [failedRun]).status, "error");
  assert.equal(
    (await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date(faultTime.getTime() + 180_000))).status,
    "completed",
  );
  assert.equal(buildLocalCoreHeartbeatRetentionStatus(state, [runRecords.at(-1)]).status, "completed");

  configuredFailureThreshold = 2;
  failNextDelete = true;
  await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date("2026-10-25T12:00:00Z"));
  assert.equal(activeAlerts.length, 1, "the saved threshold of two is used instead of the default");
  failNextDelete = true;
  await runLocalCoreHeartbeatRetentionSweep(database, logger, new Date("2026-10-26T12:00:00Z"));
  assert.equal(activeAlerts.length, 2, "the adjusted threshold opens a new incident after two failures");
  assert.match(activeAlerts[1].message, /2 lượt liên tiếp \(ngưỡng 2\)/);
});

test("consecutive failure alerts count failures through an in-progress run and clear after success", () => {
  const now = new Date("2026-10-20T12:00:00.000Z");
  const status = {
    lastStartedAt: now,
    lastCompletedAt: new Date(now.getTime() - 60_000),
    lastDeletedRows: 0,
    lastError: null,
  };
  const failedRuns = [
    { status: "running", startedAt: now, completedAt: null },
    ...[3, 2, 1].map((minutesAgo) => ({
      status: "error",
      startedAt: new Date(now.getTime() - minutesAgo * 60_000),
      completedAt: new Date(now.getTime() - minutesAgo * 60_000 + 1_000),
    })),
    { status: "completed", startedAt: new Date(now.getTime() - 4 * 60_000), completedAt: new Date(now.getTime() - 4 * 60_000 + 1_000) },
  ];
  const alerted = buildLocalCoreHeartbeatRetentionStatus(status, failedRuns);
  assert.equal(alerted.consecutiveFailures, LOCAL_CORE_HEARTBEAT_RETENTION_FAILURE_ALERT_THRESHOLD);
  assert.equal(alerted.failureAlertThreshold, 3);
  assert.equal(buildLocalCoreHeartbeatRetentionStatus({
    ...status,
    failureAlertThreshold: 6,
  }, failedRuns).failureAlertThreshold, 6);
  assert.equal(alerted.lastFailureAt.toISOString(), failedRuns[1].completedAt.toISOString());

  const recovered = buildLocalCoreHeartbeatRetentionStatus(status, [
    { status: "completed", startedAt: now, completedAt: now, recoveredAbandonedRuns: 1 },
    ...failedRuns.slice(1),
  ]);
  assert.equal(recovered.consecutiveFailures, 0);
  assert.equal(recovered.lastFailureAt, null);
  assert.equal(recovered.recentRecoveryRuns, 1);
  assert.equal(recovered.recoveryAlertThreshold, 2);
  assert.equal(recovered.recoveryWindowSize, 10);
  assert.equal(recovered.lastRecoveryAt, now);
});

test("recurring recovery warning counts successful recoveries within the latest ten completed sweeps", () => {
  const now = new Date("2026-10-20T12:00:00.000Z");
  const successfulRuns = Array.from({ length: 12 }, (_, index) => ({
    status: "completed",
    startedAt: new Date(now.getTime() - index * 60_000),
    completedAt: new Date(now.getTime() - index * 60_000 + 30_000),
    recoveredAbandonedRuns: index === 1 || index === 5 || index === 10 ? 1 : 0,
  }));
  const result = buildLocalCoreHeartbeatRetentionStatus({
    lastStartedAt: successfulRuns[0].startedAt,
    lastCompletedAt: successfulRuns[0].completedAt,
    lastDeletedRows: 0,
    lastError: null,
  }, [
    { status: "running", startedAt: now, completedAt: null, recoveredAbandonedRuns: 0 },
    { status: "error", startedAt: successfulRuns[0].startedAt, completedAt: successfulRuns[0].completedAt, recoveredAbandonedRuns: 9 },
    ...successfulRuns,
  ], now);

  assert.equal(result.recentRecoveryRuns, 2, "only recoveries among the ten most recent successful sweeps count");
  assert.equal(result.lastRecoveryAt, successfulRuns[1].completedAt, "the most recent recovery timestamp is returned");
});

test("one isolated recovery does not trigger the recurring recovery warning", () => {
  const now = new Date("2026-10-20T12:00:00.000Z");
  const result = buildLocalCoreHeartbeatRetentionStatus(null, [
    { status: "completed", startedAt: now, completedAt: now, recoveredAbandonedRuns: 1 },
    ...Array.from({ length: 9 }, (_, index) => ({
      status: "completed",
      startedAt: new Date(now.getTime() - (index + 1) * 60_000),
      completedAt: new Date(now.getTime() - (index + 1) * 60_000 + 30_000),
      recoveredAbandonedRuns: 0,
    })),
  ], now);

  assert.equal(result.recentRecoveryRuns, 1);
  assert.equal(result.recentRecoveryRuns >= result.recoveryAlertThreshold, false);
  assert.equal(result.lastRecoveryAt, now);
});

test("recovery alerts identify their contributing completed sweeps and refresh active context", async () => {
  const runs = [
    {
      id: 42,
      status: "completed",
      recovered_abandoned_runs: 2,
      completed_at: new Date("2026-10-20T11:00:00.000Z"),
      started_at: new Date("2026-10-20T10:59:00.000Z"),
    },
    {
      id: 41,
      status: "completed",
      recovered_abandoned_runs: 0,
      completed_at: new Date("2026-10-20T10:00:00.000Z"),
      started_at: new Date("2026-10-20T09:59:00.000Z"),
    },
    {
      id: 40,
      status: "completed",
      recovered_abandoned_runs: 1,
      completed_at: new Date("2026-10-20T09:00:00.000Z"),
      started_at: new Date("2026-10-20T08:59:00.000Z"),
    },
  ];
  let alert = null;
  const database = {
    async query(sql, values) {
      if (sql.includes("FROM local_core_heartbeat_retention_runs")) return { rows: runs };
      if (sql.includes("FROM alerts")) return { rows: alert ? [{ id: 7 }] : [] };
      if (sql.includes("INSERT INTO alerts")) {
        alert = { message: values[1], details: values[2] };
        return { rows: [] };
      }
      if (sql.includes("UPDATE alerts") && sql.includes("SET message=")) {
        alert = { message: values[0], details: values[1] };
        return { rows: [] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };

  const created = await syncLocalCoreHeartbeatRetentionRecoveryAlert(database);
  assert.equal(created.status, "created");
  assert.ok(alert.details.includes("Lượt #42 — hoàn tất 2026-10-20T11:00:00.000Z — khôi phục 2 lượt bị gián đoạn"));
  assert.ok(alert.details.includes("Lượt #40 — hoàn tất 2026-10-20T09:00:00.000Z — khôi phục 1 lượt bị gián đoạn"));
  assert.equal(alert.details.includes("Lượt #41"), false, "completed sweeps without recovery are not listed as contributors");

  runs.splice(0, runs.length, {
    id: 50,
    status: "completed",
    recovered_abandoned_runs: 1,
    completed_at: new Date("2026-10-20T12:00:00.000Z"),
    started_at: new Date("2026-10-20T11:59:00.000Z"),
  }, runs[0], runs[2]);
  const refreshed = await syncLocalCoreHeartbeatRetentionRecoveryAlert(database);
  assert.equal(refreshed.status, "active");
  assert.ok(alert.details.includes("Lượt #50"), "an active warning includes the latest contributing run");
  assert.equal((alert.details.match(/Lượt #/g) ?? []).length, 3, "refresh replaces its contributing-run context rather than keeping stale entries");
});

test("stale scheduler detection uses a two-interval grace period and clears after success", () => {
  const now = new Date("2026-10-20T12:00:00.000Z");
  const staleAt = new Date(now.getTime() - 60 * 60_000 - 1);
  const thresholdAt = new Date(now.getTime() - 60 * 60_000);
  const base = {
    lastStartedAt: thresholdAt,
    lastCompletedAt: thresholdAt,
    lastDeletedRows: 0,
    lastError: null,
  };

  const neverCompleted = buildLocalCoreHeartbeatRetentionStatus(null, [], now);
  assert.equal(neverCompleted.schedulerStale, true);
  assert.equal(neverCompleted.schedulerStaleReason, "never_completed");
  assert.equal(neverCompleted.schedulerStaleAfterMinutes, 60);

  const atThreshold = buildLocalCoreHeartbeatRetentionStatus(base, [], now);
  assert.equal(atThreshold.schedulerStale, false, "exactly at the grace limit is not stale");

  const stalled = buildLocalCoreHeartbeatRetentionStatus({
    ...base,
    lastStartedAt: staleAt,
    lastCompletedAt: staleAt,
  }, [], now);
  assert.equal(stalled.schedulerStale, true);
  assert.equal(stalled.schedulerStaleReason, "no_recent_completion");
  assert.equal(stalled.status, "completed", "stale scheduler is distinct from a recorded cleanup failure");

  const abandonedRun = buildLocalCoreHeartbeatRetentionStatus({
    ...base,
    lastStartedAt: staleAt,
    lastCompletedAt: new Date(staleAt.getTime() - 1),
  }, [{ status: "running", startedAt: staleAt, completedAt: null }], now);
  assert.equal(abandonedRun.status, "error", "an unresolved run beyond the grace period is not presented as running forever");
  assert.equal(abandonedRun.lastError, LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR);
  assert.equal(abandonedRun.consecutiveFailures, 1);

  const failedAndStale = buildLocalCoreHeartbeatRetentionStatus({
    ...base,
    lastStartedAt: now,
    lastCompletedAt: staleAt,
    lastError: LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR,
  }, [], now);
  assert.equal(failedAndStale.schedulerStale, true);
  assert.equal(failedAndStale.status, "error", "recorded failure remains separately visible");

  const recovered = buildLocalCoreHeartbeatRetentionStatus({
    ...base,
    lastStartedAt: now,
    lastCompletedAt: now,
  }, [], now);
  assert.equal(recovered.schedulerStale, false);
  assert.equal(recovered.schedulerStaleReason, null);
});

test("concurrent workers split an expired backlog without deleting newer heartbeats or underreporting", async () => {
  const now = new Date("2026-10-20T12:00:00.000Z");
  const cutoff = new Date(now.getTime() - LOCAL_CORE_HEARTBEAT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const expiredAt = new Date(cutoff.getTime() - 1);
  const heartbeats = Array.from({ length: 5_001 }, (_, index) => ({
    id: index + 1,
    occurredAt: expiredAt,
  }));
  const lockedIds = new Set();
  const deletedIds = [];
  let firstQueries = 0;
  let releaseFirstQueries;
  const bothWorkersSelected = new Promise((resolve) => { releaseFirstQueries = resolve; });
  const database = {
    async query(sql, values) {
      assert.match(sql, /FOR UPDATE SKIP LOCKED/);
      assert.match(sql, /DELETE FROM local_core_heartbeat_history/);
      const [queryCutoff, limit] = values;
      const selected = heartbeats
        .filter((row) => row.occurredAt < queryCutoff && !lockedIds.has(row.id))
        .sort((a, b) => a.occurredAt - b.occurredAt || a.id - b.id)
        .slice(0, limit);

      for (const row of selected) lockedIds.add(row.id);
      firstQueries += 1;
      if (firstQueries === 2) releaseFirstQueries();
      if (firstQueries <= 2) await bothWorkersSelected;

      const selectedIds = new Set(selected.map((row) => row.id));
      for (let index = heartbeats.length - 1; index >= 0; index -= 1) {
        if (selectedIds.has(heartbeats[index].id)) {
          deletedIds.push(heartbeats[index].id);
          heartbeats.splice(index, 1);
        }
      }
      for (const row of selected) lockedIds.delete(row.id);
      return { rows: selected.map(({ id }) => ({ id })) };
    },
  };

  const workers = [
    cleanupLocalCoreHeartbeatHistory(database, now),
    cleanupLocalCoreHeartbeatHistory(database, now),
  ];
  await bothWorkersSelected;
  const freshHeartbeat = { id: 5_002, occurredAt: new Date(cutoff.getTime() + 1) };
  heartbeats.push(freshHeartbeat);

  const [first, second] = await Promise.all(workers);

  assert.deepEqual(
    [first.deletedRows, second.deletedRows].sort((a, b) => a - b),
    [1, 5_000],
    "each worker reports only the rows it actually deleted",
  );
  assert.equal(deletedIds.length, 5_001);
  assert.equal(new Set(deletedIds).size, 5_001, "no expired heartbeat is deleted twice");
  assert.equal(heartbeats.length, 1, "all expired records are eventually removed");
  assert.deepEqual(heartbeats[0], freshHeartbeat, "a newly received heartbeat remains intact");
});
