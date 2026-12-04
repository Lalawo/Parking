import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { startAlertChangeListener, subscribeAlertChanges } from "./alert-change-notifications.ts";

function fakePool() {
  const clients = [];
  const queries = [];
  return {
    clients,
    queries,
    async connect() {
      const client = new EventEmitter();
      client.query = async (query) => {
        queries.push(query);
        return { rows: [] };
      };
      client.release = () => {};
      clients.push(client);
      return client;
    },
  };
}

test("alert changes use database notifications for every API instance without polling snapshots", async () => {
  const poolA = fakePool();
  const poolB = fakePool();
  const logger = { info() {}, warn() {}, error() {} };
  const received = [];
  const unsubscribe = subscribeAlertChanges((event) => received.push(event));
  const stopA = startAlertChangeListener(poolA, logger);
  const stopB = startAlertChangeListener(poolB, logger);

  const deadline = Date.now() + 1_000;
  while (Date.now() < deadline
    && (!poolA.clients.some((client) => poolA.queries.includes(`LISTEN parkos_alert_changes`))
      || !poolB.clients.some((client) => poolB.queries.includes(`LISTEN parkos_alert_changes`)))) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  try {
    assert.ok(poolA.queries.some((query) => query.includes("CREATE TRIGGER alerts_notify_insert")));
    assert.ok(poolA.queries.some((query) => query.includes("CREATE TRIGGER alerts_notify_status")));
    assert.ok(poolA.queries.includes("LISTEN parkos_alert_changes"));
    assert.ok(poolB.queries.includes("LISTEN parkos_alert_changes"));
    received.length = 0;
    const listenerA = poolA.clients.at(-1);
    const listenerB = poolB.clients.at(-1);
    listenerA.emit("notification", { channel: "parkos_alert_changes", payload: '{"id":1}' });
    listenerB.emit("notification", { channel: "parkos_alert_changes", payload: '{"id":2}' });
    assert.deepEqual(received, ["alerts_changed", "alerts_changed"]);
    assert.equal(poolA.queries.some((query) => /count\s*\(|max\s*\(/i.test(query)), false,
      "the live listener does not query full-history aggregates");
  } finally {
    stopA();
    stopB();
    unsubscribe();
  }
});
