# Deployment and Operations

## Current artifact services

- Web: `artifacts/parking-platform`, managed Vite service.
- API: `artifacts/api-server`, managed Express service, local port supplied as `PORT` (currently routed on 8080).
- Component preview: `artifacts/mockup-sandbox`; design-only service.

The API artifact health check is `/api/healthz`. Keep its managed workflow as the sole owner of its API port. A live listener left behind after workflow restart can cause `EADDRINUSE`; stop the managed service cleanly and verify the port before starting it again.

## Environment and secrets

Use Replit's environment/secrets management for database connection and signing/session secrets. Never copy values into source, UI, logs or this document. The API requires a valid injected `PORT`. Production configuration must be tested independently from development.

## Database lifecycle

- Apply reviewed, versioned migrations; do not use schema push as a production migration plan.
- Back up before destructive or constraint-changing migrations.
- Verify restoration from backup, not only backup creation.
- Do not seed sample operational records into production.

## Pre-release checklist

- Run typecheck, API security integration tests and relevant feature tests.
- Verify health endpoint and logs after the managed workflow starts.
- Confirm authentication, tenant/site/installation scope and rate limits.
- Check backup/restore, migration rollback and data retention.
- Verify no demo records or unverified device/payment integrations are presented as live.
- Publish only after explicit release approval and environment review.
