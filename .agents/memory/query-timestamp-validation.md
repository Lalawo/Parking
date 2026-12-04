---
name: Query timestamp validation
description: Keep generated API query schemas compatible with string values from Express query parameters.
---

For timestamps received in URL query parameters, expose plain strings in OpenAPI and validate them as ISO timestamps in the route before converting to `Date`. Orval generates `zod.date()` for a query parameter marked `format: date-time`, but Express supplies query values as strings. For date-only query filters, use a string with a `YYYY-MM-DD` pattern instead of `format: date`; generated clients also type `format: date` as `Date`, which does not match the API's calendar-string input.

**Why:** Generated query types/schemas can convert or reject values before route-level validation, while date-only inputs need to preserve the user's calendar date and be interpreted in the product's timezone.

**How to apply:** Keep GET query timestamps and date-only filters as strings, validate the exact format and calendar value at the route boundary, then convert using the intended timezone. Response fields can continue using `format: date-time` so generated response schemas coerce serialized dates.
