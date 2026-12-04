---
name: Cashier shift attribution
description: ParkOS cash reconciliation follows each operator's own shift, while QR is kept outside the cash drawer.
---

Cashier shifts are opened and closed by each staff member for their assigned lot. Attribute only successfully confirmed cash payments to the operator shift that confirmed them. Expected drawer cash is opening float plus those successful cash payments; counted cash minus expected cash is the recorded variance. Require a note when cash does not reconcile. QR totals are lot-wide reference data, not individual operator revenue, and must never be added to expected cash.

**Why:** the user chose per-operator opening and closing and requested a separate QR report so QR funds are not mixed into cash reconciliation.

**How to apply:** use this rule for Local Operator cash confirmation, shift closing, audit history, and any future shift reports or exports.
