---
name: Super Admin device configuration
description: User's intended ownership and filtering model for device setup.
---

Configure devices centrally in Super Admin, with inventory filters for parking lot and active Local Admin assignment. A device remains attached to its parking lot; filtering by Local Admin must use that account's real assigned lot and must not move or reassign equipment. In device setup, show connection methods and port fields based on device type; protocol suggestions must be checked against the actual vendor/model manual.

**Why:** The user specified that device configuration belongs in Super Admin, requested filtering by parking lot or Local Admin setup, and asked for connection methods to depend on the device type.

**How to apply:** When extending device setup, use persisted device and account assignments. Do not invent equipment, health, or administrator associations. Treat protocol choices as technician-facing suggestions, not guarantees of hardware support.
