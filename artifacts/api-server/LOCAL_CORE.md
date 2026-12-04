# ParkOS Local Core deployment

The Local Core API must run on a durable computer inside the parking site's LAN. The Replit-hosted API alone cannot serve the site during an internet outage.

Requirements:

- Node.js 24 or newer (`node:sqlite` is used for the local persistent outbox).
- Run `artifacts/api-server` on a host with a durable disk and bind the service to the LAN interface.
- Set `LOCAL_CORE_DB_PATH` to a durable location such as `/var/lib/parkos/local-core.sqlite`.
- Set `LOCAL_CORE_LOT_ID` to the installation's assigned parking-lot ID and `LOCAL_CORE_VERSION` to the version actually running.
- Set `PARKOS_CLOUD_BASE_URL` to the Cloud API origin. The worker retries pending events with backoff and sends batches to `/api/local-core/sync/batch`.
- Configure the same `LOCAL_CORE_SYNC_TOKEN` in the Local Core and Cloud environments using the workspace secret manager. Production sync is rejected unless this secret is configured.
- Set `LOCAL_CORE_RELEASE_PUBLIC_KEY` to the trusted Ed25519 public key in PEM format. Releases are signed over the UTF-8 bytes of `JSON.stringify([version, downloadUrl, sha256.toLowerCase()])`; store the base64 Ed25519 signature with the manifest.
- Set `LOCAL_CORE_INSTALL_COMMAND` to the approved installer executable and arguments. It must include `{package}`; `{version}` and `{kind}` are optional argument placeholders. The agent executes the program directly without a shell, verifies the package signature and SHA-256 first, then removes the temporary package after the installer exits.
- The installer must update `LOCAL_CORE_VERSION` to the version actually installed before restarting Local Core. The restarted agent resumes the active operation with heartbeat and cloud-sync checks; it does not treat the installer exit alone as success.
- Build the staff portal with `VITE_API_BASE_URL` set to the Local Core origin, and serve the portal over HTTPS on the site's LAN (browsers block insecure local API requests from HTTPS pages).

Local entry and exit writes commit to SQLite before returning success. Event IDs are idempotency keys. Cloud stores event receipts atomically with session/transaction updates; repeated batches receive duplicate acknowledgements, while semantic conflicts are retained for operator review and are not retried as if they succeeded.

Signed software rollouts require a registered package for every target and current rollback version. An independent Super Admin must approve each rollout; the agent works through one installation at a time within staged waves. Missing health confirmation times out after 20 minutes, stops later waves, and queues an automatic rollback only when the prior version's signature still verifies.

The development workspace can exercise the same routes, but it is not itself a parking site's LAN deployment.
