---
name: QR payment and exit safety
description: ParkOS payment orders and exit control must remain separate, verifiable operational states.
---

Keep payment orders separate from parking sessions and device commands. A QR scan, customer-reported transfer, or successful payment alone must never close a parking session or open a barrier. Only trusted provider verification may mark payment succeeded; exit authorization and physical exit confirmation are separate steps. If no QR provider is configured, do not generate a fake QR or create a successful payment state.

**Why:** The user specified that ParkOS must verify a payment against the exact session and amount, then separately authorize and confirm the barrier/vehicle exit; offline mode must not assume online QR payment succeeded.

**How to apply:** Link each order and provider transaction to the same parking session and site, use idempotent webhook processing, retain the session after payment success until exit confirmation, and fail closed when provider or device verification is unavailable.

Parking-lot setup also carries one of three accepted payment modes: cash only, QR only, or cash and QR. The lot's configured mode must constrain payment attempts.

**Why:** The user specified these three payment modes as part of each parking lot's deployment configuration.

**How to apply:** Keep the mode persisted at lot scope, and reject payment methods that are not enabled for that lot before creating a payment attempt.

For MoMo, use a fresh request ID for each status query; verify the HTTPS response's partner, order, request, and exact amount before applying it. Treat signed IPNs as idempotent events and never let payment confirmation itself authorize exit.

**Why:** MoMo uses distinct request IDs per API request, and a payment-status check must not be confused with the original order request.

**How to apply:** Generate query IDs server-side, compare every returned identifier and VND amount with the stored order/session, and keep barrier/session completion as a separate workflow.

The user confirmed on 16 Oct 2026 that no Device Gateway is available yet; use a manual-review queue and never send or simulate a hardware command until a gateway is connected.

**Why:** The user selected a queue/manual approval as the interim exit-control mode.

**How to apply:** Clearly label manual attestations as manual, require role/reason/audit, and keep the parking session active until a separate vehicle-passed confirmation.
