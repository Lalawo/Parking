export const LOCAL_CORE_DIAGNOSTIC_RETENTION_DAYS = 90;
const BATCH_SIZE = 5_000;
const MAX_BATCHES_PER_SWEEP = 20;
const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

type SqlExecutor = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
};

type RetentionLogger = {
  info: (fields: Record<string, unknown>, message: string) => void;
  error: (fields: Record<string, unknown>, message: string) => void;
};

export async function cleanupLocalCoreDiagnosticHistory(database: SqlExecutor, now = new Date()) {
  const cutoff = new Date(now.getTime() - LOCAL_CORE_DIAGNOSTIC_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  let deletedRows = 0;

  for (let batch = 0; batch < MAX_BATCHES_PER_SWEEP; batch += 1) {
    const deleted = await database.query(
      `WITH expired AS (
         SELECT id
         FROM local_core_diagnostic_history
         WHERE received_at < $1
         ORDER BY received_at, id
         LIMIT $2
         FOR UPDATE SKIP LOCKED
       )
       DELETE FROM local_core_diagnostic_history AS diagnostic
       USING expired
       WHERE diagnostic.id = expired.id
       RETURNING diagnostic.id`,
      [cutoff, BATCH_SIZE],
    );
    deletedRows += deleted.rows.length;
    if (deleted.rows.length < BATCH_SIZE) break;
  }

  return { cutoff, deletedRows };
}

export function startLocalCoreDiagnosticRetentionScheduler(database: SqlExecutor, logger: RetentionLogger) {
  const run = async () => {
    try {
      const result = await cleanupLocalCoreDiagnosticHistory(database);
      logger.info({ deletedRows: result.deletedRows, retentionDays: LOCAL_CORE_DIAGNOSTIC_RETENTION_DAYS }, "Local Core diagnostic history retention sweep completed");
    } catch (error) {
      logger.error({ error }, "Local Core diagnostic history retention sweep failed");
    }
  };

  void run();
  const timer = setInterval(() => void run(), SWEEP_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
