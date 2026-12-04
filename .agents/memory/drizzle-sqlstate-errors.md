---
name: Drizzle SQLSTATE errors
description: Map PostgreSQL constraint errors through Drizzle's error wrapping.
---

When an API needs to translate a PostgreSQL SQLSTATE into an HTTP response, inspect the error and its nested `cause` chain; Drizzle may wrap the driver error instead of copying its `code` to the outer error.

**Why:** A duplicate-key operation can otherwise become a generic 500 response even though PostgreSQL correctly rejected it with a unique-constraint error.

**How to apply:** Use a bounded cause-chain check for the SQLSTATE before returning the route's conflict response.
