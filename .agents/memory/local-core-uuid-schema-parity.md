---
name: Local Core UUID schema parity
description: Keep manual Local Core identifier validation aligned with the generated API schema.
---

When validating Local Core sync identifiers outside the generated schema, mirror the generated Zod UUID validator's accepted format rather than imposing stricter UUID version or variant-bit rules.

**Why:** The generated `z.string().uuid()` schema accepts canonical 8-4-4-4-12 hexadecimal UUID strings without requiring specific version or variant nibbles; a stricter RFC-focused regex would reject values the published contract accepts.

**How to apply:** If the sync route duplicates generated UUID validation, compare edge cases against `ReceiveLocalCoreSyncBatchBody` and keep route validation in parity with the schema.
