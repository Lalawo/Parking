import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanupLocalCoreDiagnosticHistory,
  LOCAL_CORE_DIAGNOSTIC_RETENTION_DAYS,
} from "./local-core-diagnostic-retention.ts";

test("diagnostic retention deletes expired history in bounded, lock-safe batches", async () => {
  const now = new Date("2026-10-21T12:00:00.000Z");
  const statements = [];
  const database = {
    async query(text, values) {
      statements.push({ text, values });
      return { rows: [{ id: 1 }, { id: 2 }] };
    },
  };

  const result = await cleanupLocalCoreDiagnosticHistory(database, now);

  assert.equal(result.deletedRows, 2);
  assert.equal(result.cutoff.toISOString(), new Date(now.getTime() - LOCAL_CORE_DIAGNOSTIC_RETENTION_DAYS * 86_400_000).toISOString());
  assert.equal(statements.length, 1);
  assert.match(statements[0].text, /FOR UPDATE SKIP LOCKED/);
  assert.match(statements[0].text, /local_core_diagnostic_history/);
  assert.equal(statements[0].values[0], result.cutoff);
  assert.equal(statements[0].values[1], 5_000);
});
