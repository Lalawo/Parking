---
name: Orval schema naming
description: Avoid TypeScript export collisions between OpenAPI component schemas and generated operation-level Zod exports.
---

When regenerating this project's OpenAPI clients, component schemas named after operation-level symbols can produce duplicate exports through the `@workspace/api-zod` barrel. Operations that combine path and query parameters can also collide: the generated Zod path-params export and generated query-params TypeScript interface may receive the same operation-prefixed name. Avoid hand-editing generated output; choose a contract shape and names that keep both generated namespaces distinct.

**Why:** Orval emits operation-level Zod schemas as well as component-derived TypeScript types, and the shared barrel re-exports both. The collision is in different generated namespaces but still causes TS2308 at the barrel.

**How to apply:** After changing OpenAPI operations or component schemas, run codegen and `pnpm run typecheck:libs`; resolve export-name collisions in the OpenAPI contract rather than hand-editing generated files.
