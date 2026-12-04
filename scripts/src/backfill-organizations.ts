import { eq } from "drizzle-orm";
import { buildOrganizationBackfillPlan } from "./organization-backfill-plan";

if (process.env.NODE_ENV !== "development") {
  throw new Error(
    "Organization backfill requires NODE_ENV=development. Run: NODE_ENV=development pnpm --filter @workspace/scripts run backfill-organizations",
  );
}

const { db, organizationsTable, partnersTable, pool } = await import("@workspace/db");

async function readBackfillPlan(executor: Pick<typeof db, "select">) {
  const partners = await executor.select({
    id: partnersTable.id,
    partnerCode: partnersTable.partnerCode,
    companyName: partnersTable.companyName,
    organizationId: partnersTable.organizationId,
    partnerType: partnersTable.partnerType,
    taxCode: partnersTable.taxCode,
    email: partnersTable.email,
    phone: partnersTable.phone,
    address: partnersTable.address,
    status: partnersTable.status,
    createdAt: partnersTable.createdAt,
  }).from(partnersTable);
  const organizations = await executor.select({
    id: organizationsTable.id,
    organizationCode: organizationsTable.organizationCode,
  }).from(organizationsTable);
  return { partners, plan: buildOrganizationBackfillPlan(partners, organizations) };
}

function printPlan(plan: ReturnType<typeof buildOrganizationBackfillPlan>, dryRun: boolean) {
  const summary = {
    mode: dryRun ? "dry-run" : "apply",
    partners: plan.length,
    organizationsToCreate: plan.filter((entry) => entry.status === "ready" && entry.action === "create_and_link").length,
    existingOrganizationsToLink: plan.filter((entry) => entry.status === "ready" && entry.action === "link_existing").length,
    alreadyLinked: plan.filter((entry) => entry.status === "already_linked").length,
    conflicts: plan.filter((entry) => entry.status === "conflict").length,
    entries: plan,
  };
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

const dryRun = process.argv.includes("--dry-run");

async function backfillPartnerOrganizations() {
  if (dryRun) {
    const { plan } = await readBackfillPlan(db);
    printPlan(plan, true);
    if (plan.some((entry) => entry.status === "conflict")) process.exitCode = 1;
    return;
  }

  await db.transaction(async (tx) => {
    const { partners, plan } = await readBackfillPlan(tx);
    printPlan(plan, false);
    if (plan.some((entry) => entry.status === "conflict")) {
      throw new Error("Organization backfill stopped because the plan contains conflicting mappings. Review the dry-run output.");
    }

    const partnersById = new Map(partners.map((partner) => [partner.id, partner]));
    for (const entry of plan) {
      if (entry.status !== "ready") continue;
      let organizationId = entry.organizationId;
      if (entry.action === "create_and_link") {
        const partner = partnersById.get(entry.partnerId);
        if (!partner) throw new Error(`Partner ${entry.partnerId} disappeared while applying the backfill.`);
        const [created] = await tx.insert(organizationsTable).values({
          organizationCode: entry.organizationCode,
          organizationName: partner.companyName,
          organizationType: partner.partnerType || "operator",
          taxCode: partner.taxCode,
          contactEmail: partner.email,
          contactPhone: partner.phone,
          address: partner.address,
          status: partner.status,
          createdAt: partner.createdAt,
          updatedAt: partner.createdAt,
        }).returning({ id: organizationsTable.id });
        organizationId = created?.id ?? null;
      }
      if (entry.action !== "already_linked" && organizationId !== null) {
        await tx.update(partnersTable)
          .set({ organizationId })
          .where(eq(partnersTable.id, entry.partnerId));
      }
    }
  });
}

try {
  await backfillPartnerOrganizations();
  if (!dryRun) process.stdout.write("Partner-to-organization backfill completed.\n");
} finally {
  await pool.end();
}
