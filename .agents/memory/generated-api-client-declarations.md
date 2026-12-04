---
name: Generated API client declarations
description: Refreshing generated client declarations before dependent TypeScript checks
---

After regenerating the API client, rebuild the `@workspace/api-client-react` TypeScript project references before trusting downstream typechecks.

**Why:** The package exports generated source but dependent project-reference checks can resolve older declaration files from `dist`, reporting schema properties as missing even when the generated source is correct.

**How to apply:** After API codegen, run the API client package's TypeScript build before typechecking dependent app packages.
