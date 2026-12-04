import app from "./app";
import { logger } from "./lib/logger";
import { pool } from "@workspace/db";
import { syncOverdueSupportAccessAlerts } from "./lib/support-access-overdue-alerts";
import { startDeviceDocumentationCheckScheduler } from "./lib/device-documentation-check-scheduler";
import { startLocalCoreHeartbeatRetentionScheduler } from "./lib/local-core-heartbeat-retention";
import { startLocalCoreDiagnosticRetentionScheduler } from "./lib/local-core-diagnostic-retention";
import { startWebhookDeliveryWorker } from "./lib/webhook-delivery";
import { startAlertChangeListener } from "./lib/alert-change-notifications";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  startAlertChangeListener(pool, logger);
  startWebhookDeliveryWorker(logger);
  startDeviceDocumentationCheckScheduler();
  startLocalCoreHeartbeatRetentionScheduler({
    query: pool.query.bind(pool),
    connect: pool.connect.bind(pool),
  }, logger);
  startLocalCoreDiagnosticRetentionScheduler({
    query: pool.query.bind(pool),
  }, logger);
  const overdueAlertTimer = setInterval(() => {
    void syncOverdueSupportAccessAlerts().catch((error) =>
      logger.error({ error }, "support access overdue alert sweep failed"),
    );
  }, 60_000);
  overdueAlertTimer.unref();
});
