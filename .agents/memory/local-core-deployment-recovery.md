---
name: Local Core deployment recovery
description: Windows station target and safe install/rollback behavior for Local Core.
---

When an installer can restart the Local Core process, do not treat its exit or the command dispatch as successful deployment. Keep the installation step active, let the restarted agent resume it as a health-check-only command, and require its actual reported version plus a fresh heartbeat and cloud sync confirmation before marking the step healthy.

The target operating system for parking-station PCs is Windows 10/11. Do not describe a logon startup task as a native Windows Service; use a service-aware host if native service control is required.

**Why:** Installing or rolling back the local service can terminate the agent before it reports the package result. The user specified Windows 10/11 for station PCs, and a plain Node process does not implement the Windows Service Control Manager protocol.

**How to apply:** Preserve the heartbeat/version recovery path whenever changing releases or rollback. Keep Windows packaging explicit about whether it uses a scheduled task or a native service.
