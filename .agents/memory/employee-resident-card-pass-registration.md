---
name: Site-specific monthly parking eligibility
description: Product rules for verified monthly parking applicants by parking-site type.
---

Monthly pass registration must use applicant categories appropriate to the parking site's type: employees/residents for residential sites; staff, faculty, students, and approved guardians for universities; airport or airline staff, contractors, and tenants for airports; and staff, tenants, and contractors for malls. Other institutional sites use their verified staff, tenant/operator, and contractor relationships. Urban and independent parking lots may also enroll verified monthly subscribers when they have a contract ID and contract end date. Casual visitors use hourly/daily parking, not monthly passes.

**Why:** The user asked for relationship-based checks across all site types, confirmed visitors should use transient parking, and separately approved contracted monthly subscribers for urban and independent lots.

**How to apply:** Use the selected lot's `siteType` to control the available categories in the UI and API. Persist the applicant's organization code/unit on the request and issued pass, enforce category eligibility server-side, require a contract end date for public-lot monthly subscribers, and apply eligibility end dates to issuance, renewal, and reactivation.
