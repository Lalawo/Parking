import assert from "node:assert/strict";
import test from "node:test";
import {
  ReceiveLocalCoreSyncBatchBody,
  ReceiveLocalCoreSyncBatchResponse,
} from "../api-zod/src/generated/api.ts";

test("generated Local Core batch schema accepts vehicle and credential-access events", () => {
  const shared = {
    eventId: "d5f89b8b-66c5-4fb9-a16c-b728b57f2274",
    localSessionId: "e5f89b8b-66c5-4fb9-a16c-b728b57f2275",
    lotId: 24,
    occurredAt: "2026-10-21T09:00:00.000Z",
  };
  const vehicleEntry = {
    ...shared,
    eventType: "vehicle_entry",
    plateNumber: "51A12345",
    vehicleType: "car",
  };
  const vehicleExit = {
    ...shared,
    eventType: "vehicle_exit",
    plateNumber: "51A12345",
    paymentMethod: "qr",
  };
  const credentialAccess = {
    ...shared,
    eventType: "credential_access",
    laneKey: "24:exit:1",
    credentialFingerprint: "a".repeat(64),
    passId: 81,
    decision: "allow",
    decisionReason: "Pass is active",
  };

  assert.equal(
    ReceiveLocalCoreSyncBatchBody.safeParse({ events: [vehicleEntry] }).success,
    true,
  );
  assert.equal(
    ReceiveLocalCoreSyncBatchBody.safeParse({ events: [vehicleExit] }).success,
    true,
  );
  assert.equal(
    ReceiveLocalCoreSyncBatchBody.safeParse({ events: [credentialAccess] })
      .success,
    true,
  );
  const credentialAccessWithoutPass = { ...credentialAccess };
  delete credentialAccessWithoutPass.passId;
  assert.equal(
    ReceiveLocalCoreSyncBatchBody.safeParse({
      events: [credentialAccessWithoutPass],
    }).success,
    true,
  );
});

test("generated Local Core sync response accepts acknowledgement statuses and optional fields", () => {
  const result = {
    acknowledgements: [
      {
        eventId: "d5f89b8b-66c5-4fb9-a16c-b728b57f2274",
        status: "accepted",
        cloudSessionId: 301,
      },
      {
        eventId: "e5f89b8b-66c5-4fb9-a16c-b728b57f2275",
        status: "duplicate",
      },
      {
        eventId: "f5f89b8b-66c5-4fb9-a16c-b728b57f2276",
        status: "conflict",
        cloudSessionId: null,
        reason: "Idempotency key was reused with a different payload.",
      },
    ],
  };

  assert.equal(ReceiveLocalCoreSyncBatchResponse.safeParse(result).success, true);
});
