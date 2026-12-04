const CHANNEL = "parkos_alert_changes";
const TRIGGER_LOCK_ID = 7_310_240;
const subscribers = new Set<(event: "alerts_changed" | "recovered") => void>();

type AlertChangeLogger = {
  warn: (fields: Record<string, unknown>, message: string) => void;
  error: (fields: Record<string, unknown>, message: string) => void;
  info: (fields: Record<string, unknown>, message: string) => void;
};
type AlertListenerClient = {
  query: (query: string, values?: unknown[]) => Promise<unknown>;
  on: (event: string, listener: (value?: any) => void) => unknown;
  release: (destroy?: boolean) => void;
};
type AlertDatabasePool = { connect: () => Promise<unknown> };

export function subscribeAlertChanges(listener: (event: "alerts_changed" | "recovered") => void) {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

async function ensureAlertChangeTriggers(pool: AlertDatabasePool) {
  const client = await pool.connect() as AlertListenerClient;
  try {
    await client.query("SELECT pg_advisory_lock($1)", [TRIGGER_LOCK_ID]);
    await client.query(`
      CREATE OR REPLACE FUNCTION public.parkos_notify_alert_change() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM pg_notify(
          '${CHANNEL}',
          json_build_object('id', NEW.id, 'operation', TG_OP)::text
        );
        RETURN NEW;
      END;
      $$
    `);
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_trigger
          WHERE tgname = 'alerts_notify_insert' AND tgrelid = 'public.alerts'::regclass AND NOT tgisinternal
        ) THEN
          CREATE TRIGGER alerts_notify_insert AFTER INSERT ON public.alerts
          FOR EACH ROW EXECUTE FUNCTION public.parkos_notify_alert_change();
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_trigger
          WHERE tgname = 'alerts_notify_status' AND tgrelid = 'public.alerts'::regclass AND NOT tgisinternal
        ) THEN
          CREATE TRIGGER alerts_notify_status AFTER UPDATE OF status ON public.alerts
          FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
          EXECUTE FUNCTION public.parkos_notify_alert_change();
        END IF;
      END;
      $$
    `);
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock($1)", [TRIGGER_LOCK_ID]);
    } finally {
      client.release();
    }
  }
}

export function startAlertChangeListener(pool: AlertDatabasePool, logger: AlertChangeLogger) {
  let stopped = false;
  let activeClient: AlertListenerClient | null = null;
  let reconnectTimer: NodeJS.Timeout | undefined;
  let connecting = false;
  let reconnectAttempt = 0;

  const broadcast = (event: "alerts_changed" | "recovered") => {
    for (const listener of subscribers) listener(event);
  };
  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) return;
    const delayMs = Math.min(1_000 * 2 ** reconnectAttempt, 30_000);
    reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      void connect();
    }, delayMs);
    reconnectTimer.unref();
  };
  const connect = async () => {
    if (stopped || connecting) return;
    connecting = true;
    let client: AlertListenerClient | undefined;
    try {
      await ensureAlertChangeTriggers(pool);
      client = await pool.connect() as AlertListenerClient;
      activeClient = client;
      client.on("notification", (message) => {
        if (message.channel === CHANNEL) broadcast("alerts_changed");
      });
      const disconnected = (error?: Error) => {
        if (activeClient !== client) return;
        activeClient = null;
        client?.release(true);
        logger.warn({ error }, "alert change listener disconnected; reconnecting");
        scheduleReconnect();
      };
      client.on("error", disconnected);
      client.on("end", () => disconnected());
      await client.query(`LISTEN ${CHANNEL}`);
      broadcast("recovered");
      reconnectAttempt = 0;
      logger.info({}, "alert change listener connected");
    } catch (error) {
      if (client) {
        if (activeClient === client) activeClient = null;
        client.release(true);
      }
      logger.warn({ error }, "alert change listener setup failed; reconnecting");
      scheduleReconnect();
    } finally {
      connecting = false;
    }
  };

  void connect();
  return () => {
    stopped = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (activeClient) {
      const client = activeClient;
      activeClient = null;
      void client.query(`UNLISTEN ${CHANNEL}`).finally(() => client.release());
    }
  };
}
