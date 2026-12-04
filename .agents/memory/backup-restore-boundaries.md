---
name: Backup and restore boundaries
description: Replit-managed backup visibility and safe application-level restore testing.
---

Replit-managed backup availability is not exposed to the application API. Verify provider backup points in the Replit Database pane, and record the human check with time, reference, actor, and result. Never claim that an in-app check confirmed provider availability.

Production restore is an operator action in the Database pane, not an application endpoint. Application restore tests must run only in Development, be previewed, explicitly confirmed, approved by a different Super Admin, and leave source data unchanged.

**Why:** Provider-managed backup operations are outside the app's database credentials and runtime API; an in-app restore endpoint could overwrite production data without the platform's safeguards.

**How to apply:** For backup governance, separate provider backup evidence from Development-only logical restore tests and keep Production restore instructions/manual approval explicit.
