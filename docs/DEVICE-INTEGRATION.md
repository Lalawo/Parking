# Device Integration

## Current state

The cloud API has inventory/monitoring route groups for devices, cameras, gateways and parking gates. The UI contains configuration and monitoring pages, some of which have used mock records or simulated status. No camera/barrier vendor protocol has been confirmed in the supplied requirements, so physical control must not be claimed.

## Adapter boundary

Use server-side interfaces owned by Local Core/Device Gateway:

- **ANPR adapter:** vendor event ID, camera/lane, capture time, normalized plate, confidence and optional image reference.
- **Barrier adapter:** authenticated command, timeout, command ID, result/feedback and operator/audit context.
- **Device health adapter:** last real heartbeat, connection state, firmware/version when supported, and errors.
- **Simulator:** deterministic test-only implementation visibly labeled `DEMO`; never mix its events with production data.

Never call hardware directly from a browser. Enforce Local Installation and site scope for every equipment operation. Require permission and confirmation for control actions, and persist the actor, reason, request and verified outcome.

## Missing vendor inputs

Camera/barrier brand, model, protocol, LAN topology and credential/pairing mechanism are not in the supplied files. Keep adapters unconfigured until verified rather than guessing a protocol or fabricating device state.
