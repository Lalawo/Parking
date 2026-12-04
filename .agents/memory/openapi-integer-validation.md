---
name: OpenAPI integer validation
description: Keep direct API requests from bypassing integer constraints when generated Zod schemas omit them.
---

OpenAPI `type: integer` request properties can generate Zod number schemas with range checks but no integer-only check. Routes must explicitly reject non-integer numeric values with `Number.isInteger` before persisting.

**Why:** Generated validation can accept decimals even when the API contract says integer, allowing direct clients to bypass browser input constraints.

**How to apply:** When a mutation contract requires integer values, inspect generated Zod validation and retain a route-level integer check; cover decimals through direct HTTP tests.
