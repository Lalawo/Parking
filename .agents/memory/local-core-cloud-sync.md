---
name: Local Core cloud-sync boundary
description: Event ACK, retry and payment-proof constraints for standalone Local Core synchronization.
---

Do not mark a local event synced until Cloud returns an accepted or duplicate ACK. Retry transient transport/server failures with bounded backoff; keep Cloud conflicts separate and visible. Standalone Local Core sends an installation-scoped credential in a dedicated header; Cloud stores only its hash and allows Super Admin to rotate or revoke it. Legacy system bearer authentication remains for existing embedded Cloud workflows and should not be copied to new station PCs. The Cloud sync endpoint accepts vehicle-entry events but deliberately rejects local vehicle-exit records as proof of payment; keep exits local-only until trusted payment/reconciliation evidence exists.

**Why:** A local record cannot independently prove a QR/card provider settlement, and marking it complete in Cloud could bypass verified payment rules. A system-wide secret on every station would also let one compromised PC impersonate other installations.

**How to apply:** Preserve ACK-driven outbox transitions and the local-only exit state. Issue one-time installation-scoped credentials for standalone PCs, keep legacy bearer use limited to existing Cloud-side workflows, and require an explicit cash/provider reconciliation design before syncing exits.
