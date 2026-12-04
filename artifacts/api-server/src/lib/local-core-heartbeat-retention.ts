import { randomUUID } from "node:crypto";

export const LOCAL_CORE_HEARTBEAT_RETENTION_DAYS = 180;
export const LOCAL_CORE_HEARTBEAT_RUN_HISTORY_DAYS = 90;
export const LOCAL_CORE_HEARTBEAT_RUN_HISTORY_MAX_ROWS = 5_000;
export const LOCAL_CORE_HEARTBEAT_RETENTION_FAILURE_ALERT_THRESHOLD = 3;
export const LOCAL_CORE_HEARTBEAT_RETENTION_RECOVERY_ALERT_THRESHOLD = 2;
export const LOCAL_CORE_HEARTBEAT_RETENTION_RECOVERY_WINDOW_SIZE = 10;
export const LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR = "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.";
const CLEANUP_BATCH_SIZE = 5_000;
const MAX_BATCHES_PER_SWEEP = 20;
const SWEEP_INTERVAL_MS = 30 * 60 * 1000;
const LEASE_ACQUISITION_LOCK_TIMEOUT_MS = 250;
export const LOCAL_CORE_HEARTBEAT_RETENTION_STALE_AFTER_MINUTES = 60;
const STALE_AFTER_MS = LOCAL_CORE_HEARTBEAT_RETENTION_STALE_AFTER_MINUTES * 60 * 1000;
const SWEEP_LEASE_MS = STALE_AFTER_MS;
export const LOCAL_CORE_HEARTBEAT_RETENTION_QUERY_TIMEOUT_MS = 5 * 60 * 1000;

type SqlExecutor = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
  connect?: () => Promise<SqlConnection>;
};
type SqlConnection = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
  release: () => void;
};
type RetentionSweepOptions = {
  leaseMs?: number;
  queryTimeoutMs?: number;
};
type RetentionLogger = {
  info: (fields: Record<string, unknown>, message: string) => void;
  error: (fields: Record<string, unknown>, message: string) => void;
};

type RetentionStatusRow = {
  lastStartedAt: Date | null;
  lastCompletedAt: Date | null;
  lastDeletedRows: number;
  lastError: string | null;
  failureAlertThreshold?: number;
};

type RetentionRunSummary = {
  status: string;
  startedAt: Date;
  completedAt: Date | null;
  recoveredAbandonedRuns?: number;
};

export function projectLocalCoreHeartbeatRetentionRunHistory<T extends RetentionRunSummary>(
  runs: T[],
  now = new Date(),
) {
  return runs.map((run) => {
    const staleRunning = run.status === "running" && now.getTime() - run.startedAt.getTime() > STALE_AFTER_MS;
    const status = staleRunning ? "error" : run.status;
    return {
      ...run,
      status,
      completedAt: staleRunning ? null : run.completedAt,
      recoveredAbandonedRuns: run.recoveredAbandonedRuns ?? 0,
      error: status === "error" ? LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR : null,
    };
  });
}

export function buildLocalCoreHeartbeatRetentionStatus(
  row?: RetentionStatusRow | null,
  recentRuns: RetentionRunSummary[] = [],
  now = new Date(),
) {
  let consecutiveFailures = 0;
  let lastFailureAt: Date | null = null;
  let foundSettledRun = false;
  for (const run of recentRuns) {
    const runIsStale = run.status === "running" && now.getTime() - run.startedAt.getTime() > STALE_AFTER_MS;
    if (run.status === "running" && !runIsStale && !foundSettledRun) continue;
    foundSettledRun = true;
    if (run.status !== "error" && !runIsStale) break;
    consecutiveFailures += 1;
    lastFailureAt ??= run.completedAt ?? run.startedAt;
  }
  const unresolvedSweep = Boolean(
    row?.lastStartedAt
      && (!row.lastCompletedAt || row.lastStartedAt > row.lastCompletedAt),
  );
  const unresolvedSweepIsStale = Boolean(
    unresolvedSweep
      && row?.lastStartedAt
      && now.getTime() - row.lastStartedAt.getTime() > STALE_AFTER_MS,
  );
  const latestRunFailed = Boolean(
    row?.lastStartedAt
      && recentRuns[0]?.status === "error"
      && recentRuns[0].startedAt.getTime() >= row.lastStartedAt.getTime(),
  );
  const status = !row?.lastStartedAt
    ? "not_run"
    : row.lastError || latestRunFailed || unresolvedSweepIsStale
      ? "error"
      : !row.lastCompletedAt || row.lastStartedAt > row.lastCompletedAt
        ? "running"
        : "completed";
  const lastCompletedAt = row?.lastCompletedAt ?? null;
  const schedulerStale = !lastCompletedAt || now.getTime() - lastCompletedAt.getTime() > STALE_AFTER_MS;
  const recentSuccessfulRuns = recentRuns
    .filter((run) => run.status === "completed")
    .slice(0, LOCAL_CORE_HEARTBEAT_RETENTION_RECOVERY_WINDOW_SIZE);
  const recoveredRuns = recentSuccessfulRuns.filter((run) => (run.recoveredAbandonedRuns ?? 0) > 0);
  return {
    retentionDays: LOCAL_CORE_HEARTBEAT_RETENTION_DAYS,
    lastStartedAt: row?.lastStartedAt ?? null,
    lastCompletedAt,
    lastDeletedRows: row?.lastDeletedRows ?? 0,
    status,
    lastError: row?.lastError || unresolvedSweepIsStale ? LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR : null,
    consecutiveFailures,
    failureAlertThreshold: row?.failureAlertThreshold ?? LOCAL_CORE_HEARTBEAT_RETENTION_FAILURE_ALERT_THRESHOLD,
    lastFailureAt,
    schedulerStale,
    schedulerStaleAfterMinutes: LOCAL_CORE_HEARTBEAT_RETENTION_STALE_AFTER_MINUTES,
    schedulerStaleReason: schedulerStale
      ? lastCompletedAt ? "no_recent_completion" as const : "never_completed" as const
      : null,
    recentRecoveryRuns: recoveredRuns.length,
    recoveryAlertThreshold: LOCAL_CORE_HEARTBEAT_RETENTION_RECOVERY_ALERT_THRESHOLD,
    recoveryWindowSize: LOCAL_CORE_HEARTBEAT_RETENTION_RECOVERY_WINDOW_SIZE,
    lastRecoveryAt: recoveredRuns[0]?.completedAt ?? recoveredRuns[0]?.startedAt ?? null,
  };
}

export async function cleanupLocalCoreHeartbeatHistory(database: SqlExecutor, now = new Date()) {
  const cutoff = new Date(now.getTime() - LOCAL_CORE_HEARTBEAT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  let deletedRows = 0;

  for (let batch = 0; batch < MAX_BATCHES_PER_SWEEP; batch += 1) {
    const deleted = await database.query(
      `WITH expired AS (
         SELECT id
         FROM local_core_heartbeat_history
         WHERE occurred_at < $1
         ORDER BY occurred_at, id
         LIMIT $2
         FOR UPDATE SKIP LOCKED
       )
       DELETE FROM local_core_heartbeat_history AS heartbeat
       USING expired
       WHERE heartbeat.id = expired.id
       RETURNING heartbeat.id`,
      [cutoff, CLEANUP_BATCH_SIZE],
    );
    deletedRows += deleted.rows.length;
    if (deleted.rows.length < CLEANUP_BATCH_SIZE) break;
  }

  return { cutoff, deletedRows };
}

export async function runLocalCoreHeartbeatRetentionSweep(
  database: SqlExecutor,
  logger: RetentionLogger,
  now = new Date(),
  options: RetentionSweepOptions = {},
) {
  const leaseOwner = randomUUID();
  const leaseMs = Math.max(1, Math.min(options.leaseMs ?? SWEEP_LEASE_MS, SWEEP_LEASE_MS));
  const queryTimeoutMs = Math.max(
    1,
    Math.min(options.queryTimeoutMs ?? LOCAL_CORE_HEARTBEAT_RETENTION_QUERY_TIMEOUT_MS, LOCAL_CORE_HEARTBEAT_RETENTION_QUERY_TIMEOUT_MS),
  );
  try {
    const lease = await acquireLocalCoreHeartbeatRetentionLease(database, leaseOwner, leaseMs);
    if (!lease.rows.length) return { status: "skipped" as const };
  } catch (error) {
    logger.error({ error }, "Local Core heartbeat retention sweep lease could not be acquired");
    return { status: "error" as const };
  }

  const leasedDatabase: SqlExecutor = {
    async query(text, values) {
      const lease = await database.query(
        `UPDATE local_core_heartbeat_retention_status
         SET lease_expires_at=now()+($2 * interval '1 millisecond')
         WHERE id=1 AND lease_owner=$1 AND lease_expires_at > now()
         RETURNING id`,
        [leaseOwner, leaseMs],
      );
      if (!lease.rows.length) throw new RetentionLeaseLostError();
      if (!database.connect) return database.query(text, values);

      const connection = await database.connect();
      let transactionOpen = false;
      try {
        await connection.query("BEGIN");
        transactionOpen = true;
        await connection.query("SELECT set_config('statement_timeout',$1,true)", [`${queryTimeoutMs}ms`]);
        const ownership = await connection.query(
          `SELECT id
           FROM local_core_heartbeat_retention_status
           WHERE id=1 AND lease_owner=$1 AND lease_expires_at > now()
           FOR UPDATE`,
          [leaseOwner],
        );
        if (!ownership.rows.length) throw new RetentionLeaseLostError();
        const result = await connection.query(text, values);
        await connection.query("COMMIT");
        transactionOpen = false;
        return result;
      } catch (error) {
        if (transactionOpen) {
          try {
            await connection.query("ROLLBACK");
          } catch (rollbackError) {
            logger.error({ error: rollbackError }, "Local Core heartbeat retention query rollback failed");
          }
        }
        throw error;
      } finally {
        connection.release();
      }
    },
  };
  try {
    return await runLocalCoreHeartbeatRetentionSweepWithLease(leasedDatabase, logger, now);
  } finally {
    try {
      await database.query(
        `UPDATE local_core_heartbeat_retention_status
         SET lease_owner=NULL,lease_expires_at=NULL
         WHERE id=1 AND lease_owner=$1`,
        [leaseOwner],
      );
    } catch (error) {
      logger.error({ error }, "Local Core heartbeat retention sweep lease release failed");
    }
  }
}

async function acquireLocalCoreHeartbeatRetentionLease(
  database: SqlExecutor,
  leaseOwner: string,
  leaseMs: number,
) {
  const sql = `INSERT INTO local_core_heartbeat_retention_status (id,lease_owner,lease_expires_at,updated_at)
       VALUES (1,$1,now()+($2 * interval '1 millisecond'),now())
       ON CONFLICT (id) DO UPDATE SET
         lease_owner=EXCLUDED.lease_owner,
         lease_expires_at=EXCLUDED.lease_expires_at,
         updated_at=EXCLUDED.updated_at
       WHERE local_core_heartbeat_retention_status.lease_expires_at IS NULL
          OR local_core_heartbeat_retention_status.lease_expires_at <= now()
       RETURNING id`;
  if (!database.connect) return database.query(sql, [leaseOwner, leaseMs]);

  const connection = await database.connect();
  let transactionOpen = false;
  try {
    await connection.query("BEGIN");
    transactionOpen = true;
    await connection.query(
      "SELECT set_config('lock_timeout',$1,true)",
      [`${LEASE_ACQUISITION_LOCK_TIMEOUT_MS}ms`],
    );
    const result = await connection.query(sql, [leaseOwner, leaseMs]);
    await connection.query("COMMIT");
    transactionOpen = false;
    return result;
  } catch (error) {
    if (transactionOpen) {
      try {
        await connection.query("ROLLBACK");
      } catch {
        // The connection is released below; a failed rollback cannot grant the lease.
      }
    }
    if ((error as { code?: string })?.code === "55P03") return { rows: [] };
    throw error;
  } finally {
    connection.release();
  }
}

class RetentionLeaseLostError extends Error {
  constructor() {
    super("Local Core heartbeat retention sweep lease expired or was replaced");
  }
}

async function runLocalCoreHeartbeatRetentionSweepWithLease(database: SqlExecutor, logger: RetentionLogger, now = new Date()) {
  let runId: number | undefined;
  try {
    const run = await database.query(
      `INSERT INTO local_core_heartbeat_retention_runs (started_at,status)
       VALUES ($1,'running')
       RETURNING id`,
      [now],
    );
    const insertedRunId = run.rows[0]?.id;
    if (typeof insertedRunId === "number") runId = insertedRunId;
    await database.query(
      `INSERT INTO local_core_heartbeat_retention_status
         (id,last_started_at,last_deleted_rows,last_error,updated_at)
       VALUES (1,$1,0,NULL,$1)
       ON CONFLICT (id) DO UPDATE SET
         last_started_at=EXCLUDED.last_started_at,
         last_error=NULL,
         updated_at=EXCLUDED.updated_at`,
      [now],
    );
    const result = await cleanupLocalCoreHeartbeatHistory(database, now);
    const completedAt = new Date();
    await database.query(
      `UPDATE local_core_heartbeat_retention_status
       SET last_completed_at=$1,last_deleted_rows=$2,last_error=NULL,updated_at=$1
       WHERE id=1`,
      [completedAt, result.deletedRows],
    );
    if (runId !== undefined) {
      await database.query(
        `WITH recovered AS (
           UPDATE local_core_heartbeat_retention_runs
           SET completed_at=COALESCE(completed_at,$1),status='error',error=$2
           WHERE status='running' AND id<$3
           RETURNING id
         )
         UPDATE local_core_heartbeat_retention_runs
         SET completed_at=$1,status='completed',deleted_rows=$4,error=NULL,
             recovered_abandoned_runs=(SELECT count(*)::integer FROM recovered)
         WHERE id=$3`,
        [completedAt, LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR, runId, result.deletedRows],
      );
    }
    try {
      await syncLocalCoreHeartbeatRetentionFailureAlert(database, completedAt);
    } catch (alertError) {
      if (alertError instanceof RetentionLeaseLostError) throw alertError;
      logger.error({ error: alertError }, "Local Core heartbeat retention alert recovery could not be persisted");
    }
    try {
      await syncLocalCoreHeartbeatRetentionRecoveryAlert(database, completedAt);
    } catch (alertError) {
      if (alertError instanceof RetentionLeaseLostError) throw alertError;
      logger.error({ error: alertError }, "Local Core heartbeat retention recovery alert could not be persisted");
    }
    try {
      await pruneLocalCoreHeartbeatRetentionRuns(database, completedAt);
    } catch (pruneError) {
      if (pruneError instanceof RetentionLeaseLostError) throw pruneError;
      logger.error({ error: pruneError }, "Local Core heartbeat retention run history pruning failed");
    }
    if (result.deletedRows > 0) {
      logger.info({
        deletedRows: result.deletedRows,
        cutoff: result.cutoff.toISOString(),
        retentionDays: LOCAL_CORE_HEARTBEAT_RETENTION_DAYS,
      }, "Expired Local Core heartbeat history pruned");
    }
    return { status: "completed" as const, deletedRows: result.deletedRows };
  } catch (error) {
    if (error instanceof RetentionLeaseLostError) {
      logger.info({}, "Local Core heartbeat retention sweep stopped after its lease expired");
      return { status: "skipped" as const };
    }
    logger.error({ error }, "Local Core heartbeat retention sweep failed");
    const safeError = LOCAL_CORE_HEARTBEAT_RETENTION_SAFE_ERROR;
    if (runId !== undefined) {
      try {
        await database.query(
          `UPDATE local_core_heartbeat_retention_runs
           SET completed_at=$1,status='error',error=$2
           WHERE id=$3`,
          [new Date(), safeError, runId],
        );
      } catch (runError) {
        logger.error({ error: runError }, "Local Core heartbeat retention run failure could not be persisted");
      }
    }
    try {
      await database.query(
        `UPDATE local_core_heartbeat_retention_status
         SET last_error=$1,updated_at=$2
         WHERE id=1`,
        [safeError, new Date()],
      );
    } catch (statusError) {
      logger.error({ error: statusError }, "Local Core heartbeat retention status could not be persisted");
    }
    try {
      await syncLocalCoreHeartbeatRetentionFailureAlert(database, new Date());
    } catch (alertError) {
      logger.error({ error: alertError }, "Local Core heartbeat retention failure alert could not be persisted");
    }
    if (runId !== undefined) {
      try {
        await pruneLocalCoreHeartbeatRetentionRuns(database, new Date());
      } catch (pruneError) {
        logger.error({ error: pruneError }, "Local Core heartbeat retention run history pruning failed");
      }
    }
    return { status: "error" as const };
  }
}

export async function syncLocalCoreHeartbeatRetentionFailureAlert(database: SqlExecutor, now = new Date()) {
  const settings = await database.query(
    `SELECT failure_alert_threshold
     FROM local_core_heartbeat_retention_status
     WHERE id=1`,
  );
  const threshold = Number(settings.rows[0]?.failure_alert_threshold ?? LOCAL_CORE_HEARTBEAT_RETENTION_FAILURE_ALERT_THRESHOLD);
  const recentRuns = await database.query(
    `SELECT status
     FROM local_core_heartbeat_retention_runs
     WHERE status <> 'running'
     ORDER BY started_at DESC,id DESC
     LIMIT $1`,
    [LOCAL_CORE_HEARTBEAT_RUN_HISTORY_MAX_ROWS],
  );
  let consecutiveFailures = 0;
  for (const run of recentRuns.rows) {
    if (run.status !== "error") break;
    consecutiveFailures += 1;
  }

  if (consecutiveFailures >= threshold) {
    const active = await database.query(
      `SELECT id
       FROM alerts
       WHERE alert_type=$1
         AND local_installation_id IS NULL
         AND status IN ('open','acknowledged')
       ORDER BY created_at DESC,id DESC
       LIMIT 1`,
      ["local_core_heartbeat_retention_failure"],
    );
    const message = `Dọn lịch sử heartbeat thất bại ${consecutiveFailures} lượt liên tiếp (ngưỡng ${threshold}). Kiểm tra trạng thái và log API trong Super Admin.`;
    const details = JSON.stringify({
      consecutiveFailures,
      failureAlertThreshold: threshold,
      lastFailureAt: now.toISOString(),
      action: "Kiểm tra log API và cấu hình lưu trữ heartbeat trong Super Admin.",
      linkTo: "/super-admin/local-installations",
    });
    if (active.rows[0]) {
      await database.query(
        `UPDATE alerts
         SET message=$1,details=$2,severity='high'
         WHERE id=$3`,
        [message, details, active.rows[0].id],
      );
      return { status: "active" as const, consecutiveFailures, threshold };
    }
    await database.query(
      `INSERT INTO alerts
         (alert_type,severity,message,details,status,created_at)
       VALUES ($1,'high',$2,$3,'open',$4)`,
      ["local_core_heartbeat_retention_failure", message, details, now],
    );
    return { status: "created" as const, consecutiveFailures, threshold };
  }

  await database.query(
    `UPDATE alerts
     SET status='resolved',resolved_at=$1
     WHERE alert_type=$2
       AND local_installation_id IS NULL
       AND status IN ('open','acknowledged')`,
    [now, "local_core_heartbeat_retention_failure"],
  );
  return { status: "resolved" as const, consecutiveFailures, threshold };
}

export async function syncLocalCoreHeartbeatRetentionRecoveryAlert(database: SqlExecutor, now = new Date()) {
  const recentRuns = await database.query(
    `SELECT id,status,recovered_abandoned_runs,completed_at,started_at
     FROM local_core_heartbeat_retention_runs
     WHERE status='completed'
     ORDER BY started_at DESC,id DESC
     LIMIT $1`,
    [LOCAL_CORE_HEARTBEAT_RETENTION_RECOVERY_WINDOW_SIZE],
  );
  const recoveredRuns = recentRuns.rows.filter((run) => Number(run.recovered_abandoned_runs ?? 0) > 0);
  const recoveryCount = recoveredRuns.length;
  const threshold = LOCAL_CORE_HEARTBEAT_RETENTION_RECOVERY_ALERT_THRESHOLD;
  const alertType = "local_core_heartbeat_retention_recovery";

  if (recoveryCount >= threshold) {
    const active = await database.query(
      `SELECT id
       FROM alerts
       WHERE alert_type=$1
         AND local_installation_id IS NULL
         AND status IN ('open','acknowledged')
       ORDER BY created_at DESC,id DESC
       LIMIT 1`,
      [alertType],
    );
    const message = `Trong ${LOCAL_CORE_HEARTBEAT_RETENTION_RECOVERY_WINDOW_SIZE} lượt dọn heartbeat hoàn tất gần đây, đã khôi phục ${recoveryCount} lượt bị gián đoạn (ngưỡng ${threshold}). Đây là cảnh báo về phục hồi thành công; lỗi cleanup hiện tại (nếu có) được cảnh báo riêng.`;
    const recoveryRunDetails = recoveredRuns.map((run) => {
      const completedAt = run.completed_at instanceof Date
        ? run.completed_at.toISOString()
        : new Date(String(run.completed_at ?? run.started_at)).toISOString();
      return `- Lượt #${run.id} — hoàn tất ${completedAt} — khôi phục ${Number(run.recovered_abandoned_runs ?? 0)} lượt bị gián đoạn`;
    });
    const details = [
      "Chỉ các lượt dọn đã hoàn tất được tính. Cảnh báo lỗi cleanup theo chuỗi thất bại là tín hiệu riêng.",
      "",
      "Các lượt dọn đóng góp trong cửa sổ hiện tại:",
      ...recoveryRunDetails,
    ].join("\n");
    if (active.rows[0]) {
      await database.query(
        `UPDATE alerts
         SET message=$1,details=$2,severity='medium'
         WHERE id=$3`,
        [message, details, active.rows[0].id],
      );
      return { status: "active" as const, recoveryCount, threshold };
    }
    await database.query(
      `INSERT INTO alerts
         (alert_type,severity,message,details,status,created_at)
       VALUES ($1,'medium',$2,$3,'open',$4)`,
      [alertType, message, details, now],
    );
    return { status: "created" as const, recoveryCount, threshold };
  }

  await database.query(
    `UPDATE alerts
     SET status='resolved',resolved_at=$1
     WHERE alert_type=$2
       AND local_installation_id IS NULL
       AND status IN ('open','acknowledged')`,
    [now, alertType],
  );
  return { status: "resolved" as const, recoveryCount, threshold };
}

async function pruneLocalCoreHeartbeatRetentionRuns(database: SqlExecutor, now: Date) {
  const cutoff = new Date(now.getTime() - LOCAL_CORE_HEARTBEAT_RUN_HISTORY_DAYS * 24 * 60 * 60 * 1000);
  await database.query(
    `DELETE FROM local_core_heartbeat_retention_runs WHERE started_at < $1`,
    [cutoff],
  );
  await database.query(
    `DELETE FROM local_core_heartbeat_retention_runs
     WHERE id IN (
       SELECT id
       FROM local_core_heartbeat_retention_runs
       WHERE status <> 'running'
       ORDER BY started_at DESC,id DESC
       OFFSET $1
     )`,
    [LOCAL_CORE_HEARTBEAT_RUN_HISTORY_MAX_ROWS],
  );
}

export function startLocalCoreHeartbeatRetentionScheduler(database: SqlExecutor, logger: RetentionLogger) {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      await runLocalCoreHeartbeatRetentionSweep(database, logger);
    } finally {
      running = false;
    }
  };

  void sweep();
  const timer = setInterval(() => void sweep(), SWEEP_INTERVAL_MS);
  timer.unref();
  return timer;
}
