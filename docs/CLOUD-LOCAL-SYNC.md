# Cloud–Local Synchronization

## Current state

The API has `/api/local-core` routes for status, sessions, event lookup, entry/exit and batch sync, and the database includes Local Installation and sync receipt records. These are cloud-side building blocks. The repository does not yet prove a standalone Local Core process, a local database, durable offline outbox, retry worker, conflict-resolution workflow or measured heartbeat.

## Target event lifecycle

1. Local Operator submits an event to Local Core.
2. Local Core persists the event and parking session in the local database before device action is acknowledged.
3. A durable outbox stores unsynchronized records with a stable event ID and schema version.
4. Sync sends bounded batches over an authenticated channel with retry/backoff.
5. Cloud validates installation/site scope and processes each event idempotently.
6. Local records the acknowledgement; failures stay queued with diagnostics.
7. Conflicts become explicit review states; they must not silently overwrite newer or financial records.
8. Reconciliation compares local and cloud event identities/counts and exposes lag/failed records.

## Acceptance checks

- Replaying the same event ID does not duplicate a session or transaction.
- Local records survive process restart and network loss.
- A failed cloud request retains the local outbox item and retries safely.
- Installation credentials can be revoked/rotated without exposing secrets in UI or logs.
- Scope tampering is rejected.
- Clock drift, event schema version and reconciliation outcomes are observable.

Until those checks pass, describe the current API only as sync scaffolding; do not promise offline operation.
