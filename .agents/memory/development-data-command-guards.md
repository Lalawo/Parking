---
name: Development data-command guards
description: Prevent data-changing development scripts from initializing a database client before checking the allowed environment.
---

For data-changing scripts restricted to development, check `NODE_ENV` at module startup and dynamically import the database package only after the check passes. Test rejection in a child process with database configuration absent so a future static DB import cannot silently bypass the guard.

**Why:** ESM static imports execute before the script body, so a guard written below a database import can run only after the DB package has already initialized.

**How to apply:** Use this pattern for seed, backfill, and maintenance entry points that must stop before database setup outside development.
