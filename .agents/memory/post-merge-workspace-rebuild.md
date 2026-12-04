---
name: Post-merge workspace rebuild
description: Keep managed merge setup in sync with generated API contracts and composite library declarations.
---

Post-merge setup must run API code generation and `typecheck:libs` before the development database push, and must filter workspace commands by the exact package name (for the database, `@workspace/db`).

**Why:** A merged task can add OpenAPI contracts or schema exports while consuming packages still resolve stale generated files or declarations. The configured post-merge script also runs non-interactively and needs enough timeout for install, codegen, declaration rebuild, and schema push.

**How to apply:** When fixing post-merge failures, check the configured script and the package names in `package.json`; run the full managed setup after changing it, and confirm both setup and workflow reconciliation succeed.
