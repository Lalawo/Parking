import { Router } from "express";
import { eq } from "drizzle-orm";
import { db, vehicleCardPortalAccessTable } from "@workspace/db";
import { ensureCardMasterData } from "../../lib/cards/master-seed";
import accessRouter from "./access";
import assignmentsRouter from "./assignments";
import cardsRouter from "./cards";
import distributionRouter from "./distribution";
import inventoryRouter from "./inventory";
import issuanceRouter from "./issuance";
import masterRouter from "./master";
import opsRouter from "./ops";

/**
 * Card & Access Management — spec docs/specs/11-the-va-quyen-ra-vao.
 * Scope (who sees which lot/warehouse) is enforced in every handler; role access in lib/role-policy.ts.
 */
const router = Router();
const GATED_ROLES = ["partner_admin", "lot_admin", "staff", "technical_admin"];

// The 8 default card types, technologies, formats, products and the national policy exist before first use (TQ-10).
router.use(async (req, res, next) => {
  try {
    await ensureCardMasterData();
    next();
  } catch (error) {
    req.log?.error({ err: error }, "card master data bootstrap failed");
    res.status(503).json({ error: "Module thẻ chưa sẵn sàng." });
  }
});

// Lane verification must never stop because the management screens were switched off (TQ-101).
router.use(accessRouter);

// Same switch as the existing Card & Pass screens: Super Admin enables the module per portal.
router.use(async (req, res, next) => {
  if (!req.auth) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }
  if (!GATED_ROLES.includes(req.auth.role)) {
    next();
    return;
  }
  try {
    const [access] = await db.select({ enabled: vehicleCardPortalAccessTable.enabled })
      .from(vehicleCardPortalAccessTable).where(eq(vehicleCardPortalAccessTable.role, req.auth.role)).limit(1);
    if (access?.enabled !== true) {
      res.status(403).json({ error: "The Card & Pass module is disabled for this portal.", code: "CARD_PASS_MODULE_DISABLED" });
      return;
    }
    next();
  } catch (error) {
    req.log?.error({ err: error, role: req.auth.role }, "Card & Pass module access check failed");
    res.status(503).json({ error: "Không kiểm tra được quyền dùng module thẻ." });
  }
});

router.use(masterRouter);
router.use(inventoryRouter);
router.use(distributionRouter);
router.use(issuanceRouter);
router.use(assignmentsRouter);
router.use(opsRouter);
// Card-level routes ("/:id…") last: every other first segment has been matched above.
router.use(cardsRouter);

export default router;
