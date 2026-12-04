# OpenAPI compatibility checks

Every pull request compares `openapi.yaml` with the target branch using `oasdiff`.
Changes at warning or error severity fail CI; compatible additions are reported as
non-breaking changes and do not block the pull request.
An independent fixture job also exercises the compatibility action against
removed operations, incompatible fields, optional field additions, and new
operations without replacing the target-branch comparison.

## Approving an intentional breaking change

Only document an exception when the breaking change is intentional and its
migration or rollout has been reviewed. Add a record to
`breaking-change-approvals.json` with:

- a unique `id`;
- an `ERR` or `WARN` severity and a narrow `pattern` matching only the approved
  finding;
- a concrete `reason`;
- `approvedBy`, `approvedAt`, and an `approvalReference` to the review or decision;
- an `expiresAt` date in `YYYY-MM-DD` format, through which the exception remains
  valid. CI rejects the exception after that date and identifies it by `id`.

The PR must also receive the `api-breaking-approved` label from an authorized
maintainer. Adding or editing an exception without that label fails CI. Keep the
pattern specific; broad patterns can hide unrelated future breaking changes.

After rollout, remove the exception from `breaking-change-approvals.json` if it
is no longer needed. If the migration still needs more time, review the reason
and pattern, update `expiresAt` to a new, explicit date, and obtain the required
maintainer approval label on the PR. Do not extend an exception without
re-evaluating whether the pattern is still narrow and necessary.

The CI action runs with external review upload disabled. The OpenAPI specs stay
inside the GitHub runner.
