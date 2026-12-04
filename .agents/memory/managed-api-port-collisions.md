---
name: Managed API port collisions
description: Stale listeners can keep an artifact port occupied after a managed workflow restart.
---

When a managed artifact workflow reports `EADDRINUSE` or silently selects a different port while the configured port still responds, the responder may be an orphaned/stale listener rather than the current workflow instance. This applies to frontend dev servers as well as the API.

**Why:** Restarting the managed workflow alone did not replace an old process already bound to its configured port; the replacement server silently moved to another port and the preview could route to the wrong listener.

**How to apply:** Compare the artifact's configured port with workflow logs and actual listeners. Identify and stop only the stale process group holding the configured port, restart the named managed workflow once, and confirm it binds the configured port.
