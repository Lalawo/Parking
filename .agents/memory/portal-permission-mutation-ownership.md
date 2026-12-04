---
name: Portal permission mutation ownership
description: Account-scoped behavior for asynchronous portal permission writes and delayed responses.
---

Carry the initiating account identity through every awaited permission mutation. After an account switch, a completed response must not update the new account's screen, snapshot, audit history, loading state, or busy state; a multi-step create-then-publish flow must stop before submitting the next write. Keep any late outcome message scoped to its initiating account so it is available when that account returns without leaking into the current account.

**Why:** A permission write can already be committed by the server while the browser is waiting for its response. Treating the response as cancelled can hide the outcome, while continuing the async handler can publish or refresh under the wrong visible identity. Component state alone may not survive portal remounts, and consuming an account notice during a replayed layout effect can drop it before it is displayed.

**How to apply:** Capture the initiating user ID and token at the start of each write; verify both after every `await` before applying state or starting another request. Guard `finally` blocks too. Test both a late update to an existing record and a late first-save draft, and confirm the original account sees the outcome while another account's screen, snapshot, and audit data remain unchanged.
