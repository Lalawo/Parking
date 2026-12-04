# Development-only sample seeds

All commands that create sample parking data must run with `NODE_ENV=development`; they refuse other environments before loading the database client. Never point these commands at production.

```sh
NODE_ENV=development pnpm --filter @workspace/scripts run seed-parking
NODE_ENV=development pnpm --filter @workspace/scripts run seed-enterprise
NODE_ENV=development pnpm --filter @workspace/scripts run seed-simulated-network
```

The API-server copy of the enterprise seed is also development-only and can be run from the scripts package with:

```sh
NODE_ENV=development pnpm --filter @workspace/scripts exec tsx ../artifacts/api-server/src/seed-enterprise.ts
```

Production guard checks can be run without a database using:

```sh
pnpm --filter @workspace/scripts run test:seed-production-guard
```

## Partner-to-organization backfill

The partner-to-organization backfill is a development-only data migration. It requires `NODE_ENV=development` and refuses all other environments before importing the database client. Both preview and apply commands use the same mapping plan. The preview reports new organizations, existing organizations to link, already-linked partners, and conflicts without writing; the apply command stops before writes if the plan contains conflicts. Confirm that `DATABASE_URL` points to the intended development database:

```sh
NODE_ENV=development pnpm --filter @workspace/scripts run preview-organization-backfill
NODE_ENV=development pnpm --filter @workspace/scripts run backfill-organizations
```

Never run this command against production. The backfill creates missing organization records and links existing partners to them.

## Simulated parking-network seed

Run the repeatable simulated-network seed only against the development database:

```sh
NODE_ENV=development pnpm --filter @workspace/scripts run seed-simulated-network
```

The command runs in one PostgreSQL transaction and takes a transaction-scoped advisory lock. It accepts the expected five original sample partners and five original sites, creates only missing simulated rows, and can be run again to verify the completed network. It finishes only when there are exactly 10 partners and 200 sites, including 195 lots with stable simulation codes and one matching active primary-manager relationship per site.

The existing sample sites and all their manager-history rows are checked before and after seeding and are never updated. Existing simulated lots are identified by their explicit simulation note and receive stable codes once; later runs use those codes rather than names. The command aborts and rolls back if the original counts, partner distribution, provenance, or primary-manager relationships differ from the expected preconditions.

After seeding, run `pnpm --filter @workspace/scripts run validate:parking-dataset` to check the dataset's geographic, site-type, parking-mode, and manager coverage.
