import { Router, type IRouter, type Request, type Response } from "express";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import {
  db,
  agentsTable,
  auditLogsTable,
  bankingCommissionSlabsTable,
  bankingMerchantPermissionsTable,
  bankingProviderConfigTable,
  bankingTransactionsTable,
  merchantPlansTable,
  merchantWalletsTable,
  merchantsTable,
  plansTable,
  type BankingProviderConfig,
  type BankingTransaction,
} from "@workspace/db";
import {
  requireAdminPermission,
  requireAuth,
  requireSuperAdmin,
} from "../middlewares/auth";
import { encryptSecret, decryptSecret } from "../helpers/cryptoUtils";
import {
  calculateBankingCharges,
  detectServerOutgoingIp,
  executeAepsPayout,
  executeRecharge,
  fetchRechargeOperator,
  fetchRechargePlans,
  fmt2,
  generateBankingTxnId,
  getAepsPayoutBanks,
  getBbpsBillersByCategory,
  getBbpsCategories,
  getRechargeOperators,
  payBbpsBill,
  resolveCodeCraftsContext,
  round2,
  testCodeCraftsConnection,
  viewBbpsBill,
  type BankingServiceType,
} from "../services/codecraftsClient";
import {
  reconcileSingleBankingTransaction,
  reserveMerchantWalletAndCreateBankingTxn,
  settleAepsCashWithdrawalStatus,
  settleBankingTransactionStatus,
} from "../services/bankingSettlement";
import { logger } from "../lib/logger";
import { validateManualBankingResolution } from "../helpers/bankingManualResolveGuard";

const router: IRouter = Router();
router.use(requireAuth);

const requireBankingOpsAdmin = requireAdminPermission(["admin_transactions", "admin_payouts"], "OR");

const VALID_SERVICES: readonly BankingServiceType[] = [
  "recharge",
  "bbps",
  "aeps_payout",
  "dmt",
  "aeps",
] as const;

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const MOBILE_RE = /^[0-9]{10,15}$/;
const ACCOUNT_RE = /^[0-9A-Za-z]{6,26}$/;
const RESERVED_BBPS_KEYS = new Set(["service_id", "opcode", "orderid", "amt", "service_type"]);

function num(v: string | number | null | undefined): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

async function getOrCreateProviderConfig(): Promise<BankingProviderConfig> {
  const [existing] = await db
    .select()
    .from(bankingProviderConfigTable)
    .where(eq(bankingProviderConfigTable.singletonKey, "default"))
    .limit(1);
  if (existing) return existing;

  const secretEnc = encryptSecret(randomBytes(24).toString("hex"));
  const [inserted] = await db
    .insert(bankingProviderConfigTable)
    .values({
      singletonKey: "default",
      providerKey: "codecrafts",
      displayName: "CodeCrafts DigiSoft",
      baseUrl: "https://partner.codecraftsdigisoft.com",
      environment: "sandbox",
      webhookSecretEncrypted: secretEnc,
      callbackBaseUrl: "https://rasokart.com",
      masterEnabled: true,
      rechargeEnabled: true,
      bbpsEnabled: true,
      aepsPayoutEnabled: true,
      dmtEnabled: false,
      aepsEnabled: false,
    })
    .onConflictDoNothing()
    .returning();
  if (inserted) return inserted;

  const [refetched] = await db
    .select()
    .from(bankingProviderConfigTable)
    .where(eq(bankingProviderConfigTable.singletonKey, "default"))
    .limit(1);
  return refetched!;
}

function serializeAdminConfig(cfg: BankingProviderConfig) {
  const base = (cfg.callbackBaseUrl || "https://rasokart.com").replace(/\/+$/, "");
  const secRes = cfg.webhookSecretEncrypted ? decryptSecret(cfg.webhookSecretEncrypted) : { ok: true as const, value: "" };
  const token = secRes.ok ? secRes.value.trim() : "";
  const tokenMasked = token ? `${token.slice(0, 6)}...${token.slice(-4)}` : null;

  return {
    id: cfg.id,
    providerKey: cfg.providerKey,
    displayName: cfg.displayName,
    baseUrl: cfg.baseUrl,
    environment: cfg.environment,
    hasApiKey: Boolean(cfg.apiKeyEncrypted),
    hasWebhookSecret: Boolean(cfg.webhookSecretEncrypted && token),
    webhookTokenPreview: tokenMasked,
    callbackBaseUrl: cfg.callbackBaseUrl,
    callbackUrls: {
      recharge: token ? `${base}/api/banking/webhooks/recharge?token=${encodeURIComponent(token)}` : `${base}/api/banking/webhooks/recharge`,
      aepsPayout: token ? `${base}/api/banking/webhooks/aeps-payout?token=${encodeURIComponent(token)}` : `${base}/api/banking/webhooks/aeps-payout`,
    },
    masterEnabled: cfg.masterEnabled,
    rechargeEnabled: cfg.rechargeEnabled,
    bbpsEnabled: cfg.bbpsEnabled,
    aepsPayoutEnabled: cfg.aepsPayoutEnabled,
    dmtEnabled: cfg.dmtEnabled,
    aepsEnabled: cfg.aepsEnabled,
    lastTestedAt: cfg.lastTestedAt,
    lastTestStatus: cfg.lastTestStatus,
    lastTestMessage: cfg.lastTestMessage,
    updatedAt: cfg.updatedAt,
  };
}

/** White-label safe transaction projection for merchants (NEVER leaks raw provider payload). */
function serializeMerchantTxn(t: BankingTransaction) {
  return {
    id: t.id,
    txnId: t.txnId,
    serviceType: t.serviceType,
    subType: t.subType,
    environment: t.environment,
    amountInr: t.amountInr,
    chargeInr: t.chargeInr,
    commissionInr: t.commissionInr,
    netDebitInr: t.netDebitInr,
    recipientIdentifier: t.recipientIdentifier,
    operatorName: t.operatorName,
    operatorCode: t.operatorCode,
    referenceNo: t.providerRefId,
    status: t.status,
    statusMessage: t.statusMessage,
    meta: t.requestMetaJson ?? null,
    walletRefunded: t.walletRefunded,
    commissionCredited: t.commissionCredited,
    reconciledAt: t.reconciledAt,
    createdAt: t.createdAt,
  };
}

function isServiceGloballyEnabled(cfg: BankingProviderConfig, service: BankingServiceType): boolean {
  if (!cfg.masterEnabled) return false;
  switch (service) {
    case "recharge":
      return cfg.rechargeEnabled;
    case "bbps":
      return cfg.bbpsEnabled;
    case "aeps_payout":
      return cfg.aepsPayoutEnabled;
    case "dmt":
      return cfg.dmtEnabled;
    case "aeps":
      return cfg.aepsEnabled;
  }
}

async function resolveMerchantBankingContext(merchantId: number, service: BankingServiceType) {
  const [cfg, [merchant], [perm], activePlanRows] = await Promise.all([
    getOrCreateProviderConfig(),
    db.select().from(merchantsTable).where(eq(merchantsTable.id, merchantId)).limit(1),
    db
      .select()
      .from(bankingMerchantPermissionsTable)
      .where(eq(bankingMerchantPermissionsTable.merchantId, merchantId))
      .limit(1),
    db
      .select({ planName: plansTable.name })
      .from(merchantPlansTable)
      .innerJoin(plansTable, eq(merchantPlansTable.planId, plansTable.id))
      .where(and(eq(merchantPlansTable.merchantId, merchantId), eq(merchantPlansTable.status, "active")))
      .orderBy(desc(merchantPlansTable.assignedAt))
      .limit(1),
  ]);

  if (!merchant || merchant.status !== "approved") {
    return { ok: false as const, statusCode: 403, error: "Your merchant account must be approved to use Banking Services." };
  }

  if (!isServiceGloballyEnabled(cfg, service)) {
    return {
      ok: false as const,
      statusCode: 403,
      error: "This service is currently paused at the platform level. Please try again later.",
    };
  }

  // Strict top-down fail-closed check: Super Admin must explicitly grant this service to this merchant.
  const granted =
    perm &&
    ((service === "recharge" && perm.rechargeEnabled) ||
      (service === "bbps" && perm.bbpsEnabled) ||
      (service === "aeps_payout" && perm.aepsPayoutEnabled) ||
      (service === "dmt" && perm.dmtEnabled) ||
      (service === "aeps" && perm.aepsEnabled));

  if (!granted) {
    return {
      ok: false as const,
      statusCode: 403,
      error: "This banking service is not enabled for your account. Contact Super Admin to request access.",
    };
  }

  return {
    ok: true as const,
    cfg,
    ctx: resolveCodeCraftsContext(cfg),
    merchant,
    perm,
    planName: activePlanRows[0]?.planName ?? null,
    dailyLimitInr: num(perm.dailyLimitInr) || 200_000,
    singleTxnLimitInr: num(perm.singleTxnLimitInr) || 50_000,
  };
}

function getClientIdempotencyKey(req: Request): string | null {
  const raw = String(req.headers["x-idempotency-key"] ?? req.body?.idempotencyKey ?? "").trim();
  if (!raw) return null;
  if (!/^[A-Za-z0-9_.:-]{8,80}$/.test(raw)) return null;
  return raw;
}

// ============================================================================
// SUPER ADMIN CONFIG & HIERARCHY MANAGEMENT (strictly requireSuperAdmin)
// ============================================================================

router.get("/admin/config", requireSuperAdmin, async (_req: Request, res: Response) => {
  try {
    const cfg = await getOrCreateProviderConfig();
    res.json({ config: serializeAdminConfig(cfg) });
  } catch (err) {
    logger.error({ err }, "banking_admin_get_config_error");
    res.status(500).json({ error: "Failed to load banking provider configuration" });
  }
});

router.put("/admin/config", requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { id: number; email?: string };
    const existing = await getOrCreateProviderConfig();
    const b = req.body ?? {};

    const environment = b.environment === "live" ? "live" : b.environment === "sandbox" ? "sandbox" : existing.environment;
    const baseUrl =
      typeof b.baseUrl === "string" && b.baseUrl.trim()
        ? b.baseUrl.trim().replace(/\/+$/, "")
        : existing.baseUrl;
    if (!/^https:\/\/[a-zA-Z0-9.-]+/.test(baseUrl)) {
      res.status(400).json({ error: "Base URL must start with https://" });
      return;
    }

    const callbackBaseUrl =
      typeof b.callbackBaseUrl === "string" && b.callbackBaseUrl.trim()
        ? b.callbackBaseUrl.trim().replace(/\/+$/, "")
        : existing.callbackBaseUrl;
    if (!/^https:\/\/[a-zA-Z0-9.-]+/.test(callbackBaseUrl)) {
      res.status(400).json({ error: "Callback Base URL must start with https://" });
      return;
    }

    let apiKeyEncrypted = existing.apiKeyEncrypted;
    if (typeof b.apiKey === "string" && b.apiKey.trim().length > 0) {
      if (b.apiKey.trim().length < 8) {
        res.status(400).json({ error: "API Key looks too short (minimum 8 characters)." });
        return;
      }
      apiKeyEncrypted = encryptSecret(b.apiKey.trim());
    } else if (b.clearApiKey === true) {
      apiKeyEncrypted = null;
    }

    let webhookSecretEncrypted = existing.webhookSecretEncrypted;
    if (!webhookSecretEncrypted || b.regenerateWebhookSecret === true) {
      webhookSecretEncrypted = encryptSecret(randomBytes(24).toString("hex"));
    }

    if (environment === "live" && !apiKeyEncrypted) {
      res.status(400).json({ error: "Cannot switch to Live mode without saving an X-API-KEY first." });
      return;
    }

    const [updated] = await db
      .update(bankingProviderConfigTable)
      .set({
        baseUrl,
        environment,
        apiKeyEncrypted,
        webhookSecretEncrypted,
        callbackBaseUrl,
        masterEnabled: typeof b.masterEnabled === "boolean" ? b.masterEnabled : existing.masterEnabled,
        rechargeEnabled: typeof b.rechargeEnabled === "boolean" ? b.rechargeEnabled : existing.rechargeEnabled,
        bbpsEnabled: typeof b.bbpsEnabled === "boolean" ? b.bbpsEnabled : existing.bbpsEnabled,
        aepsPayoutEnabled: typeof b.aepsPayoutEnabled === "boolean" ? b.aepsPayoutEnabled : existing.aepsPayoutEnabled,
        dmtEnabled: typeof b.dmtEnabled === "boolean" ? b.dmtEnabled : existing.dmtEnabled,
        aepsEnabled: typeof b.aepsEnabled === "boolean" ? b.aepsEnabled : existing.aepsEnabled,
        updatedBy: user.id,
      })
      .where(eq(bankingProviderConfigTable.id, existing.id))
      .returning();

    await db.insert(auditLogsTable).values({
      adminId: user.id,
      adminEmail: user.email || "superadmin",
      action: "banking_provider_config_updated",
      targetType: "banking_provider_config",
      targetId: updated.id,
      details: JSON.stringify({
        environment: updated.environment,
        masterEnabled: updated.masterEnabled,
        rechargeEnabled: updated.rechargeEnabled,
        bbpsEnabled: updated.bbpsEnabled,
        aepsPayoutEnabled: updated.aepsPayoutEnabled,
        dmtEnabled: updated.dmtEnabled,
        aepsEnabled: updated.aepsEnabled,
        apiKeyUpdated: Boolean(typeof b.apiKey === "string" && b.apiKey.trim().length > 0),
        webhookSecretRotated: b.regenerateWebhookSecret === true,
      }),
    });

    res.json({ config: serializeAdminConfig(updated) });
  } catch (err) {
    logger.error({ err }, "banking_admin_update_config_error");
    res.status(500).json({ error: "Failed to save banking provider configuration" });
  }
});

router.get("/admin/server-ip", requireSuperAdmin, async (_req: Request, res: Response) => {
  try {
    const detected = await detectServerOutgoingIp();
    res.json(detected);
  } catch (err) {
    logger.error({ err }, "banking_server_ip_detect_error");
    res.status(500).json({ ip: null, source: "error", error: "Failed to detect server outgoing IP" });
  }
});

router.post("/admin/test-connection", requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { id: number; email?: string };
    const cfg = await getOrCreateProviderConfig();
    const ctx = resolveCodeCraftsContext(cfg);
    const result = await testCodeCraftsConnection(ctx);

    await db
      .update(bankingProviderConfigTable)
      .set({
        lastTestedAt: new Date(),
        lastTestStatus: result.ok ? "ok" : result.ipWhitelistBlocked ? "ip_blocked" : "failed",
        lastTestMessage: result.message,
        updatedBy: user.id,
      })
      .where(eq(bankingProviderConfigTable.id, cfg.id));

    res.json(result);
  } catch (err) {
    logger.error({ err }, "banking_test_connection_error");
    res.status(500).json({ ok: false, message: "Connection test failed" });
  }
});

// ── Top-Down Merchant Permission Matrix (Super Admin ONLY) ───────────────────

router.get("/admin/merchants", requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const search = String(req.query["search"] ?? "").trim();
    const rows = await db
      .select({
        merchantId: merchantsTable.id,
        businessName: merchantsTable.businessName,
        contactName: merchantsTable.contactName,
        email: merchantsTable.email,
        phone: merchantsTable.phone,
        status: merchantsTable.status,
        agentId: merchantsTable.agentId,
        agentName: agentsTable.name,
        agentCode: agentsTable.agentCode,
        walletBalance: merchantWalletsTable.availableBalance,
        rechargeEnabled: bankingMerchantPermissionsTable.rechargeEnabled,
        bbpsEnabled: bankingMerchantPermissionsTable.bbpsEnabled,
        aepsPayoutEnabled: bankingMerchantPermissionsTable.aepsPayoutEnabled,
        dmtEnabled: bankingMerchantPermissionsTable.dmtEnabled,
        aepsEnabled: bankingMerchantPermissionsTable.aepsEnabled,
        dailyLimitInr: bankingMerchantPermissionsTable.dailyLimitInr,
        singleTxnLimitInr: bankingMerchantPermissionsTable.singleTxnLimitInr,
        aepsOutletId: bankingMerchantPermissionsTable.aepsOutletId,
        dmtOutletId: bankingMerchantPermissionsTable.dmtOutletId,
        ekycStatus: bankingMerchantPermissionsTable.ekycStatus,
        aepsEkycStatus: bankingMerchantPermissionsTable.aepsEkycStatus,
        dmtEkycStatus: bankingMerchantPermissionsTable.dmtEkycStatus,
        aepsLastTfaAt: bankingMerchantPermissionsTable.aepsLastTfaAt,
        notes: bankingMerchantPermissionsTable.notes,
        grantedAt: bankingMerchantPermissionsTable.grantedAt,
      })
      .from(merchantsTable)
      .leftJoin(bankingMerchantPermissionsTable, eq(merchantsTable.id, bankingMerchantPermissionsTable.merchantId))
      .leftJoin(merchantWalletsTable, eq(merchantsTable.id, merchantWalletsTable.merchantId))
      .leftJoin(agentsTable, eq(merchantsTable.agentId, agentsTable.id))
      .where(
        search
          ? or(
              ilike(merchantsTable.businessName, `%${search}%`),
              ilike(merchantsTable.email, `%${search}%`),
              ilike(merchantsTable.contactName, `%${search}%`),
            )
          : undefined,
      )
      .orderBy(asc(merchantsTable.id))
      .limit(200);

    res.json({
      merchants: rows.map((r) => ({
        merchantId: r.merchantId,
        businessName: r.businessName,
        contactName: r.contactName,
        email: r.email,
        phone: r.phone,
        status: r.status,
        agentId: r.agentId,
        agentName: r.agentName,
        agentCode: r.agentCode,
        walletBalance: r.walletBalance ?? "0.00",
        permissions: {
          rechargeEnabled: Boolean(r.rechargeEnabled),
          bbpsEnabled: Boolean(r.bbpsEnabled),
          aepsPayoutEnabled: Boolean(r.aepsPayoutEnabled),
          dmtEnabled: Boolean(r.dmtEnabled),
          aepsEnabled: Boolean(r.aepsEnabled),
          dailyLimitInr: r.dailyLimitInr ?? "200000.00",
          singleTxnLimitInr: r.singleTxnLimitInr ?? "50000.00",
          aepsOutletId: r.aepsOutletId ?? null,
          dmtOutletId: r.dmtOutletId ?? null,
          ekycStatus: r.ekycStatus ?? "not_started",
          aepsEkycStatus: r.aepsEkycStatus ?? "not_started",
          dmtEkycStatus: r.dmtEkycStatus ?? "not_started",
          aepsLastTfaAt: r.aepsLastTfaAt ?? null,
          notes: r.notes ?? "",
          grantedAt: r.grantedAt ?? null,
        },
      })),
    });
  } catch (err) {
    logger.error({ err }, "banking_admin_list_merchants_error");
    res.status(500).json({ error: "Failed to load merchant banking permissions" });
  }
});

router.put("/admin/merchants/:merchantId/permissions", requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { id: number; email?: string };
    const merchantId = Number(req.params["merchantId"]);
    if (!Number.isInteger(merchantId) || merchantId <= 0) {
      res.status(400).json({ error: "Invalid merchantId" });
      return;
    }

    const [merchant] = await db
      .select({ id: merchantsTable.id, businessName: merchantsTable.businessName })
      .from(merchantsTable)
      .where(eq(merchantsTable.id, merchantId))
      .limit(1);
    if (!merchant) {
      res.status(404).json({ error: "Merchant not found" });
      return;
    }

    const b = req.body ?? {};
    const dailyLimitInr = num(b.dailyLimitInr);
    const singleTxnLimitInr = num(b.singleTxnLimitInr);
    if (b.dailyLimitInr !== undefined && (dailyLimitInr < 100 || dailyLimitInr > 100_000_000)) {
      res.status(400).json({ error: "dailyLimitInr must be between ₹100 and ₹10,00,00,000" });
      return;
    }
    if (b.singleTxnLimitInr !== undefined && (singleTxnLimitInr < 10 || singleTxnLimitInr > 10_000_000)) {
      res.status(400).json({ error: "singleTxnLimitInr must be between ₹10 and ₹1,00,00,000" });
      return;
    }

    const [existing] = await db
      .select()
      .from(bankingMerchantPermissionsTable)
      .where(eq(bankingMerchantPermissionsTable.merchantId, merchantId))
      .limit(1);

    const nextValues = {
      rechargeEnabled: typeof b.rechargeEnabled === "boolean" ? b.rechargeEnabled : Boolean(existing?.rechargeEnabled),
      bbpsEnabled: typeof b.bbpsEnabled === "boolean" ? b.bbpsEnabled : Boolean(existing?.bbpsEnabled),
      aepsPayoutEnabled:
        typeof b.aepsPayoutEnabled === "boolean" ? b.aepsPayoutEnabled : Boolean(existing?.aepsPayoutEnabled),
      dmtEnabled: typeof b.dmtEnabled === "boolean" ? b.dmtEnabled : Boolean(existing?.dmtEnabled),
      aepsEnabled: typeof b.aepsEnabled === "boolean" ? b.aepsEnabled : Boolean(existing?.aepsEnabled),
      dailyLimitInr:
        b.dailyLimitInr !== undefined ? fmt2(dailyLimitInr) : (existing?.dailyLimitInr ?? "200000.00"),
      singleTxnLimitInr:
        b.singleTxnLimitInr !== undefined ? fmt2(singleTxnLimitInr) : (existing?.singleTxnLimitInr ?? "50000.00"),
      notes: typeof b.notes === "string" ? b.notes.trim().slice(0, 400) : (existing?.notes ?? null),
      grantedBy: user.id,
      grantedAt: new Date(),
    };

    const [saved] = existing
      ? await db
          .update(bankingMerchantPermissionsTable)
          .set(nextValues)
          .where(eq(bankingMerchantPermissionsTable.merchantId, merchantId))
          .returning()
      : await db
          .insert(bankingMerchantPermissionsTable)
          .values({ merchantId, ...nextValues })
          .returning();

    await db.insert(auditLogsTable).values({
      adminId: user.id,
      adminEmail: user.email || "superadmin",
      action: "banking_merchant_permissions_updated",
      targetType: "merchant",
      targetId: merchantId,
      details: JSON.stringify({ businessName: merchant.businessName, ...nextValues }),
    });

    res.json({ permissions: saved });
  } catch (err) {
    logger.error({ err }, "banking_admin_update_merchant_perms_error");
    res.status(500).json({ error: "Failed to update merchant banking permissions" });
  }
});

// ── Commission & Surcharge Slabs (Super Admin ONLY) ──────────────────────────

router.get("/admin/slabs", requireSuperAdmin, async (_req: Request, res: Response) => {
  try {
    const slabs = await db
      .select()
      .from(bankingCommissionSlabsTable)
      .orderBy(asc(bankingCommissionSlabsTable.serviceType), asc(bankingCommissionSlabsTable.minAmount));
    res.json({ slabs });
  } catch (err) {
    logger.error({ err }, "banking_admin_list_slabs_error");
    res.status(500).json({ error: "Failed to load commission slabs" });
  }
});

router.post("/admin/slabs", requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { id: number; email?: string };
    const b = req.body ?? {};
    const serviceType = String(b.serviceType ?? "").trim() as BankingServiceType;
    if (!VALID_SERVICES.includes(serviceType)) {
      res.status(400).json({ error: "Invalid serviceType" });
      return;
    }
    const label = String(b.label ?? "").trim();
    if (!label || label.length > 120) {
      res.status(400).json({ error: "Label is required (max 120 chars)" });
      return;
    }
    const minAmount = num(b.minAmount);
    const maxAmount = num(b.maxAmount);
    if (minAmount < 0 || maxAmount <= minAmount) {
      res.status(400).json({ error: "maxAmount must be greater than minAmount" });
      return;
    }
    const chargeKind = b.chargeKind === "surcharge" ? "surcharge" : "commission";
    const calcMode = b.calcMode === "flat" ? "flat" : "percent";
    const value = num(b.value);
    if (value < 0 || (calcMode === "percent" && value > 25)) {
      res.status(400).json({ error: "Invalid slab value (percent must be 0–25%)" });
      return;
    }
    const agentSharePct = Math.min(100, Math.max(0, num(b.agentSharePct)));
    const planScope = String(b.planScope ?? "ALL").trim() || "ALL";

    const [created] = await db
      .insert(bankingCommissionSlabsTable)
      .values({
        serviceType,
        planScope,
        label,
        minAmount: fmt2(minAmount),
        maxAmount: fmt2(maxAmount),
        chargeKind,
        calcMode,
        value: value.toFixed(4),
        agentSharePct: fmt2(agentSharePct),
        isActive: b.isActive !== false,
        updatedBy: user.id,
      })
      .returning();

    res.status(201).json({ slab: created });
  } catch (err) {
    logger.error({ err }, "banking_admin_create_slab_error");
    res.status(500).json({ error: "Failed to create commission slab" });
  }
});

router.put("/admin/slabs/:id", requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { id: number };
    const id = Number(req.params["id"]);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid slab id" });
      return;
    }
    const [existing] = await db
      .select()
      .from(bankingCommissionSlabsTable)
      .where(eq(bankingCommissionSlabsTable.id, id))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: "Slab not found" });
      return;
    }
    const b = req.body ?? {};
    const calcMode = b.calcMode === "flat" || b.calcMode === "percent" ? b.calcMode : existing.calcMode;
    const value = b.value !== undefined ? num(b.value) : num(existing.value);
    if (value < 0 || (calcMode === "percent" && value > 25)) {
      res.status(400).json({ error: "Invalid slab value" });
      return;
    }
    const minAmount = b.minAmount !== undefined ? num(b.minAmount) : num(existing.minAmount);
    const maxAmount = b.maxAmount !== undefined ? num(b.maxAmount) : num(existing.maxAmount);
    if (minAmount < 0 || maxAmount <= minAmount) {
      res.status(400).json({ error: "maxAmount must be greater than minAmount" });
      return;
    }

    const [updated] = await db
      .update(bankingCommissionSlabsTable)
      .set({
        label: typeof b.label === "string" && b.label.trim() ? b.label.trim().slice(0, 120) : existing.label,
        planScope: typeof b.planScope === "string" && b.planScope.trim() ? b.planScope.trim() : existing.planScope,
        minAmount: fmt2(minAmount),
        maxAmount: fmt2(maxAmount),
        chargeKind: b.chargeKind === "surcharge" || b.chargeKind === "commission" ? b.chargeKind : existing.chargeKind,
        calcMode,
        value: value.toFixed(4),
        agentSharePct:
          b.agentSharePct !== undefined ? fmt2(Math.min(100, Math.max(0, num(b.agentSharePct)))) : existing.agentSharePct,
        isActive: typeof b.isActive === "boolean" ? b.isActive : existing.isActive,
        updatedBy: user.id,
      })
      .where(eq(bankingCommissionSlabsTable.id, id))
      .returning();

    res.json({ slab: updated });
  } catch (err) {
    logger.error({ err }, "banking_admin_update_slab_error");
    res.status(500).json({ error: "Failed to update slab" });
  }
});

router.delete("/admin/slabs/:id", requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const id = Number(req.params["id"]);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid slab id" });
      return;
    }
    await db.delete(bankingCommissionSlabsTable).where(eq(bankingCommissionSlabsTable.id, id));
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "banking_admin_delete_slab_error");
    res.status(500).json({ error: "Failed to delete slab" });
  }
});

// ── Admin Operations Overview & Transactions (Super Admin + Authorized Sub-Admin) ──

router.get("/admin/overview", ...requireBankingOpsAdmin, async (_req: Request, res: Response) => {
  try {
    const [cfg, aggRows, enabledMerchantsRows] = await Promise.all([
      getOrCreateProviderConfig(),
      db.execute(sql`
        SELECT
          environment,
          COUNT(*)::int AS total_count,
          COUNT(*) FILTER (WHERE status = 'SUCCESS')::int AS success_count,
          COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending_count,
          COUNT(*) FILTER (WHERE status IN ('FAILED', 'REFUNDED'))::int AS failed_count,
          COALESCE(SUM(amount_inr) FILTER (WHERE status = 'SUCCESS'), 0) AS success_volume_inr,
          COALESCE(SUM(commission_inr) FILTER (WHERE status = 'SUCCESS'), 0) AS total_commission_inr,
          COALESCE(SUM(charge_inr) FILTER (WHERE status = 'SUCCESS'), 0) AS total_surcharge_inr
        FROM banking_transactions
        GROUP BY environment
      `),
      db.execute(sql`
        SELECT COUNT(*)::int AS enabled_merchants
        FROM banking_merchant_permissions
        WHERE recharge_enabled OR bbps_enabled OR aeps_payout_enabled OR dmt_enabled OR aeps_enabled
      `),
    ]);

    const rows = (aggRows.rows ?? []) as Array<Record<string, unknown>>;
    const em = (enabledMerchantsRows.rows?.[0] ?? {}) as Record<string, unknown>;
    const enabledMerchants = Number(em["enabled_merchants"] ?? 0);

    const buildEnvStats = (envName: "live" | "sandbox") => {
      const row = rows.find((r) => String(r["environment"] ?? "") === envName) ?? {};
      return {
        totalCount: Number(row["total_count"] ?? 0),
        successCount: Number(row["success_count"] ?? 0),
        pendingCount: Number(row["pending_count"] ?? 0),
        failedCount: Number(row["failed_count"] ?? 0),
        successVolumeInr: fmt2(num(row["success_volume_inr"] as any)),
        totalCommissionInr: fmt2(num(row["total_commission_inr"] as any)),
        totalSurchargeInr: fmt2(num(row["total_surcharge_inr"] as any)),
        enabledMerchants,
      };
    };

    const liveStats = buildEnvStats("live");
    const sandboxStats = buildEnvStats("sandbox");
    const activeEnv: "live" | "sandbox" = cfg.environment === "live" ? "live" : "sandbox";

    res.json({
      environment: activeEnv,
      masterEnabled: cfg.masterEnabled,
      hasApiKey: Boolean(cfg.apiKeyEncrypted),
      stats: activeEnv === "live" ? liveStats : sandboxStats,
      statsByEnvironment: {
        live: liveStats,
        sandbox: sandboxStats,
      },
    });
  } catch (err) {
    logger.error({ err }, "banking_admin_overview_error");
    res.status(500).json({ error: "Failed to load banking overview" });
  }
});

router.get("/admin/transactions", ...requireBankingOpsAdmin, async (req: Request, res: Response) => {
  try {
    const serviceType = String(req.query["serviceType"] ?? "").trim();
    const status = String(req.query["status"] ?? "").trim().toUpperCase();
    const environment = String(req.query["environment"] ?? "").trim().toLowerCase();
    const search = String(req.query["search"] ?? "").trim();

    const conditions = [];
    if (serviceType && VALID_SERVICES.includes(serviceType as BankingServiceType)) {
      conditions.push(eq(bankingTransactionsTable.serviceType, serviceType));
    }
    if (status && ["PENDING", "SUCCESS", "FAILED", "REFUNDED"].includes(status)) {
      conditions.push(eq(bankingTransactionsTable.status, status));
    }
    if (environment === "live" || environment === "sandbox") {
      conditions.push(eq(bankingTransactionsTable.environment, environment));
    }
    if (search) {
      conditions.push(
        or(
          ilike(bankingTransactionsTable.txnId, `%${search}%`),
          ilike(bankingTransactionsTable.recipientIdentifier, `%${search}%`),
          ilike(bankingTransactionsTable.operatorName, `%${search}%`),
          ilike(bankingTransactionsTable.providerRefId, `%${search}%`),
        ),
      );
    }

    const rows = await db
      .select({
        txn: bankingTransactionsTable,
        merchantName: merchantsTable.businessName,
        merchantEmail: merchantsTable.email,
        agentName: agentsTable.name,
      })
      .from(bankingTransactionsTable)
      .leftJoin(merchantsTable, eq(bankingTransactionsTable.merchantId, merchantsTable.id))
      .leftJoin(agentsTable, eq(bankingTransactionsTable.agentId, agentsTable.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(bankingTransactionsTable.createdAt))
      .limit(100);

    res.json({
      transactions: rows.map((r) => ({
        ...r.txn,
        merchantName: r.merchantName ?? `Merchant #${r.txn.merchantId}`,
        merchantEmail: r.merchantEmail ?? "",
        agentName: r.agentName ?? null,
      })),
    });
  } catch (err) {
    logger.error({ err }, "banking_admin_list_txns_error");
    res.status(500).json({ error: "Failed to load banking transactions" });
  }
});

router.post("/admin/transactions/:txnId/reconcile", ...requireBankingOpsAdmin, async (req: Request, res: Response) => {
  try {
    const txnId = String(req.params["txnId"] ?? "").trim();
    const result = await reconcileSingleBankingTransaction(txnId);
    if (!result.ok && !result.txn) {
      res.status(404).json({ error: result.message });
      return;
    }
    res.json({ ok: result.ok, message: result.message, transaction: result.txn });
  } catch (err) {
    logger.error({ err }, "banking_admin_reconcile_error");
    res.status(500).json({ error: "Reconciliation failed" });
  }
});

/**
 * Super Admin authoritative manual resolution for PENDING DMT / AEPS Cash Withdrawal
 * transactions (where CodeCrafts has no automated upstream status_check endpoint).
 */
router.post("/admin/transactions/:txnId/manual-resolve", requireSuperAdmin, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { id: number; email?: string };
    const txnId = String(req.params["txnId"] ?? "").trim();

    const validation = validateManualBankingResolution({
      targetStatus: req.body?.targetStatus,
      bankConfirmed: req.body?.bankConfirmed,
      bankRrn: req.body?.bankRrn,
      reason: req.body?.reason,
    });
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const { targetStatus, bankRrn, reason } = validation;

    const [existing] = await db
      .select()
      .from(bankingTransactionsTable)
      .where(eq(bankingTransactionsTable.txnId, txnId))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: "Transaction not found" });
      return;
    }
    if (existing.status !== "PENDING") {
      res.status(409).json({ error: `Transaction is already finalized (${existing.status})` });
      return;
    }

    const settled =
      existing.serviceType === "aeps" && existing.subType === "cw"
        ? await settleAepsCashWithdrawalStatus({
            txnId: existing.txnId,
            targetStatus,
            providerRefId: bankRrn,
            statusMessage: reason,
          })
        : await settleBankingTransactionStatus({
            txnId: existing.txnId,
            targetStatus,
            providerRefId: bankRrn,
            statusMessage: reason,
          });

    await db.insert(auditLogsTable).values({
      adminId: user.id,
      adminEmail: user.email || "superadmin",
      action: "banking_txn_manual_resolved",
      targetType: "banking_transaction",
      targetId: existing.id,
      details: JSON.stringify({
        txnId,
        environment: existing.environment,
        serviceType: existing.serviceType,
        targetStatus,
        bankConfirmed: true,
        bankRrn,
        reason,
      }),
    });

    res.json({ ok: true, message: `Transaction marked ${settled?.status ?? targetStatus}`, transaction: settled });
  } catch (err) {
    logger.error({ err }, "banking_admin_manual_resolve_error");
    res.status(500).json({ error: "Manual resolution failed" });
  }
});

// ============================================================================
// MERCHANT PORTAL ROUTES (strict top-down permission check + white-label safe)
// ============================================================================

router.get("/merchant/access", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const [cfg, [perm], [wallet], slabs, dailyRows, summaryRows] = await Promise.all([
      getOrCreateProviderConfig(),
      db
        .select()
        .from(bankingMerchantPermissionsTable)
        .where(eq(bankingMerchantPermissionsTable.merchantId, user.merchantId))
        .limit(1),
      db
        .select()
        .from(merchantWalletsTable)
        .where(eq(merchantWalletsTable.merchantId, user.merchantId))
        .limit(1),
      db
        .select()
        .from(bankingCommissionSlabsTable)
        .where(eq(bankingCommissionSlabsTable.isActive, true)),
      db.execute(sql`
        SELECT COALESCE(SUM(amount_inr), 0) AS used_today
        FROM banking_transactions
        WHERE merchant_id = ${user.merchantId}
          AND environment = 'live'
          AND status IN ('PENDING', 'SUCCESS')
          AND created_at >= DATE_TRUNC('day', NOW())
      `),
      db.execute(sql`
        SELECT
          environment,
          COALESCE(SUM(commission_inr), 0) AS total_commission_inr,
          COUNT(*)::int AS success_txn_count
        FROM banking_transactions
        WHERE merchant_id = ${user.merchantId}
          AND status = 'SUCCESS'
        GROUP BY environment
      `),
    ]);

    const envSummary = (
      summaryRows.rows as Array<{
        environment?: string;
        total_commission_inr?: string | number;
        success_txn_count?: string | number;
      }> | undefined
    )?.find((r) => r.environment === cfg.environment);

    const services = {
      recharge: Boolean(cfg.masterEnabled && cfg.rechargeEnabled && perm?.rechargeEnabled),
      bbps: Boolean(cfg.masterEnabled && cfg.bbpsEnabled && perm?.bbpsEnabled),
      aepsPayout: Boolean(cfg.masterEnabled && cfg.aepsPayoutEnabled && perm?.aepsPayoutEnabled),
      dmt: Boolean(cfg.masterEnabled && cfg.dmtEnabled && perm?.dmtEnabled),
      aeps: Boolean(cfg.masterEnabled && cfg.aepsEnabled && perm?.aepsEnabled),
    };

    const anyEnabled = Object.values(services).some(Boolean);

    res.json({
      anyEnabled,
      environment: cfg.environment,
      services,
      walletAvailableInr: wallet?.availableBalance ?? "0.00",
      dailyLimitInr: perm?.dailyLimitInr ?? "200000.00",
      singleTxnLimitInr: perm?.singleTxnLimitInr ?? "50000.00",
      usedTodayInr: fmt2(num((dailyRows.rows?.[0] as any)?.used_today)),
      totalCommissionEarnedInr: fmt2(num(envSummary?.total_commission_inr)),
      successTxnCount: Number(envSummary?.success_txn_count ?? 0),
      outlets: {
        aepsOutletId:
          perm?.aepsOutletId &&
          ((cfg.environment === "live" && !perm.aepsOutletId.startsWith("SBX")) ||
            (cfg.environment === "sandbox" && perm.aepsOutletId.startsWith("SBX")))
            ? perm.aepsOutletId
            : null,
        aepsEkycStatus:
          perm?.aepsOutletId &&
          ((cfg.environment === "live" && !perm.aepsOutletId.startsWith("SBX")) ||
            (cfg.environment === "sandbox" && perm.aepsOutletId.startsWith("SBX")))
            ? perm.aepsEkycStatus
            : "not_started",
        aepsLastTfaAt: perm?.aepsLastTfaAt ?? null,
        dmtOutletId:
          perm?.dmtOutletId &&
          ((cfg.environment === "live" && !perm.dmtOutletId.startsWith("SBX")) ||
            (cfg.environment === "sandbox" && perm.dmtOutletId.startsWith("SBX")))
            ? perm.dmtOutletId
            : null,
        dmtEkycStatus:
          perm?.dmtOutletId &&
          ((cfg.environment === "live" && !perm.dmtOutletId.startsWith("SBX")) ||
            (cfg.environment === "sandbox" && perm.dmtOutletId.startsWith("SBX")))
            ? perm.dmtEkycStatus
            : "not_started",
      },
      slabs: slabs.map((s) => ({
        id: s.id,
        serviceType: s.serviceType,
        label: s.label,
        minAmount: s.minAmount,
        maxAmount: s.maxAmount,
        chargeKind: s.chargeKind,
        calcMode: s.calcMode,
        value: s.value,
      })),
    });
  } catch (err) {
    logger.error({ err }, "banking_merchant_access_error");
    res.status(500).json({ error: "Failed to load banking service access" });
  }
});

router.get("/merchant/transactions", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const serviceType = String(req.query["serviceType"] ?? "").trim();
    const conditions = [eq(bankingTransactionsTable.merchantId, user.merchantId)];
    if (serviceType && VALID_SERVICES.includes(serviceType as BankingServiceType)) {
      conditions.push(eq(bankingTransactionsTable.serviceType, serviceType));
    }

    const rows = await db
      .select()
      .from(bankingTransactionsTable)
      .where(and(...conditions))
      .orderBy(desc(bankingTransactionsTable.createdAt))
      .limit(100);

    res.json({ transactions: rows.map(serializeMerchantTxn) });
  } catch (err) {
    logger.error({ err }, "banking_merchant_txns_error");
    res.status(500).json({ error: "Failed to load transactions" });
  }
});

router.post("/merchant/transactions/:txnId/status", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const txnId = String(req.params["txnId"] ?? "").trim();
    const [existing] = await db
      .select()
      .from(bankingTransactionsTable)
      .where(and(eq(bankingTransactionsTable.txnId, txnId), eq(bankingTransactionsTable.merchantId, user.merchantId)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: "Transaction not found" });
      return;
    }

    const result = await reconcileSingleBankingTransaction(txnId);
    res.json({
      ok: result.ok,
      message: result.message,
      transaction: result.txn ? serializeMerchantTxn(result.txn) : serializeMerchantTxn(existing),
    });
  } catch (err) {
    logger.error({ err }, "banking_merchant_status_check_error");
    res.status(500).json({ error: "Failed to check transaction status" });
  }
});

// ── 1. Recharge & DTH Endpoints ──────────────────────────────────────────────

router.get("/merchant/recharge/operators", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const access = await resolveMerchantBankingContext(user.merchantId, "recharge");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }
    const result = await getRechargeOperators(access.ctx);
    if (!result.ok) {
      res.status(502).json({ error: "Unable to load operators right now. Please try again." });
      return;
    }
    res.json({ operators: result.data ?? [], environment: access.ctx.environment });
  } catch (err) {
    logger.error({ err }, "banking_recharge_operators_error");
    res.status(500).json({ error: "Failed to fetch operators" });
  }
});

router.post("/merchant/recharge/fetch-operator", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const access = await resolveMerchantBankingContext(user.merchantId, "recharge");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }
    const mobile = String(req.body?.mobile ?? "").replace(/\D/g, "");
    if (!MOBILE_RE.test(mobile)) {
      res.status(400).json({ error: "Enter a valid 10–15 digit mobile number" });
      return;
    }
    const result = await fetchRechargeOperator(access.ctx, mobile);
    if (!result.ok || !result.data) {
      res.status(404).json({ error: "Could not auto-detect operator. Please choose manually." });
      return;
    }
    res.json({ detected: result.data });
  } catch (err) {
    logger.error({ err }, "banking_recharge_detect_error");
    res.status(500).json({ error: "Operator detection failed" });
  }
});

router.post("/merchant/recharge/fetch-plans", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const access = await resolveMerchantBankingContext(user.merchantId, "recharge");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }
    const operatorId = Number(req.body?.operator);
    const circle = String(req.body?.circle ?? "").trim();
    if (!Number.isInteger(operatorId) || operatorId <= 0 || !circle) {
      res.status(400).json({ error: "operator (numeric id) and circle are required" });
      return;
    }
    const result = await fetchRechargePlans(access.ctx, operatorId, circle);
    if (!result.ok || !result.data) {
      res.status(404).json({ plans: {}, message: "No plans found for this operator & circle. Enter amount directly." });
      return;
    }
    res.json({ plans: result.data });
  } catch (err) {
    logger.error({ err }, "banking_recharge_plans_error");
    res.status(500).json({ error: "Failed to load recharge plans" });
  }
});

router.post("/merchant/recharge/execute", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const access = await resolveMerchantBankingContext(user.merchantId, "recharge");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }

    const mobile = String(req.body?.mobile ?? "").replace(/\D/g, "");
    const amount = round2(num(req.body?.amount));
    const operatorCode = String(req.body?.operatorCode ?? "").trim();
    const operatorName = String(req.body?.operatorName ?? "Recharge Operator").trim().slice(0, 80);
    const subType = req.body?.type === "dth" ? "dth" : "prepaid";

    if (!MOBILE_RE.test(mobile)) {
      res.status(400).json({ error: "Enter a valid 10–15 digit mobile or subscriber number" });
      return;
    }
    if (!Number.isFinite(amount) || amount < 1 || amount > 100_000) {
      res.status(400).json({ error: "Amount must be between ₹1 and ₹1,00,000" });
      return;
    }
    if (!/^[0-9]{1,8}$/.test(operatorCode)) {
      res.status(400).json({ error: "Select a valid operator" });
      return;
    }

    const slabs = await db
      .select()
      .from(bankingCommissionSlabsTable)
      .where(and(eq(bankingCommissionSlabsTable.serviceType, "recharge"), eq(bankingCommissionSlabsTable.isActive, true)));

    const charges = calculateBankingCharges(amount, slabs, "recharge", access.planName);
    const txnId = generateBankingTxnId("RKR");
    const idempotencyKey = getClientIdempotencyKey(req);

    const reserved = await reserveMerchantWalletAndCreateBankingTxn({
      txnId,
      idempotencyKey,
      merchantId: user.merchantId,
      agentId: access.merchant.agentId,
      serviceType: "recharge",
      subType,
      environment: access.ctx.environment,
      amountInr: charges.amountInr,
      chargeInr: charges.chargeInr,
      commissionInr: charges.commissionInr,
      agentCommissionInr: charges.agentCommissionInr,
      netDebitInr: charges.netDebitInr,
      recipientIdentifier: mobile,
      operatorName,
      operatorCode,
      requestMetaJson: { mobile, operatorName, operatorCode, type: subType },
      dailyLimitInr: access.dailyLimitInr,
      singleTxnLimitInr: access.singleTxnLimitInr,
    });

    if (!reserved.ok) {
      res.status(reserved.statusCode).json({ error: reserved.error });
      return;
    }
    if (reserved.deduplicated) {
      res.json({ transaction: serializeMerchantTxn(reserved.txn), deduplicated: true });
      return;
    }

    const upstream = await executeRecharge(access.ctx, {
      mobile,
      amount,
      operatorCode,
      txnId: reserved.txn.txnId,
    });

    const rechargeTargetStatus =
      upstream.status === "ERROR" ? (upstream.safeToRefund ? "FAILED" : "PENDING") : upstream.status;

    const settled = await settleBankingTransactionStatus({
      txnId: reserved.txn.txnId,
      targetStatus: rechargeTargetStatus,
      providerRefId: upstream.data?.operator_txn_id ?? undefined,
      statusMessage: upstream.ipWhitelistBlocked
        ? "Service temporarily unavailable — please contact Super Admin."
        : upstream.status === "ERROR" && !upstream.safeToRefund
          ? "Status uncertain — auto-reconciling with gateway. Please check status before retrying."
          : upstream.message,
      providerResponseJson: upstream.raw ?? upstream.data ?? { message: upstream.message },
    });

    res.status(upstream.status === "ERROR" && upstream.safeToRefund ? 502 : 200).json({
      transaction: serializeMerchantTxn(settled ?? reserved.txn),
      message: upstream.ipWhitelistBlocked
        ? "Gateway access not activated yet. Amount refunded to wallet."
        : rechargeTargetStatus === "PENDING"
          ? "Recharge is processing. Check status in History before retrying."
          : upstream.message,
    });
  } catch (err) {
    logger.error({ err }, "banking_recharge_execute_error");
    res.status(500).json({ error: "Recharge execution failed" });
  }
});

// ── 2. BBPS Bill Payment Endpoints ───────────────────────────────────────────

router.get("/merchant/bbps/categories", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const access = await resolveMerchantBankingContext(user.merchantId, "bbps");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }
    const result = await getBbpsCategories(access.ctx);
    if (!result.ok) {
      res.status(502).json({ error: "Unable to load BBPS categories right now." });
      return;
    }
    res.json({ categories: result.data ?? [], environment: access.ctx.environment });
  } catch (err) {
    logger.error({ err }, "banking_bbps_categories_error");
    res.status(500).json({ error: "Failed to fetch BBPS categories" });
  }
});

router.post("/merchant/bbps/billers", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const access = await resolveMerchantBankingContext(user.merchantId, "bbps");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }
    const catId = Number(req.body?.catId);
    if (!Number.isInteger(catId) || catId <= 0) {
      res.status(400).json({ error: "Valid catId is required" });
      return;
    }
    const result = await getBbpsBillersByCategory(access.ctx, catId);
    if (!result.ok) {
      res.status(502).json({ error: "Unable to load billers for this category." });
      return;
    }
    res.json({ billers: result.data ?? [] });
  } catch (err) {
    logger.error({ err }, "banking_bbps_billers_error");
    res.status(500).json({ error: "Failed to fetch billers" });
  }
});

function sanitizeBbpsCustomerFields(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 10)) {
    const cleanKey = k.trim();
    if (!cleanKey || !/^[A-Za-z0-9_]{1,40}$/.test(cleanKey)) continue;
    if (RESERVED_BBPS_KEYS.has(cleanKey.toLowerCase())) continue;
    const strVal = String(v ?? "").trim();
    if (strVal.length > 0 && strVal.length <= 120) {
      out[cleanKey] = strVal;
    }
  }
  return out;
}

router.post("/merchant/bbps/view-bill", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const access = await resolveMerchantBankingContext(user.merchantId, "bbps");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }
    const serviceId = String(req.body?.serviceId ?? "").trim();
    const opcode = String(req.body?.opcode ?? "").trim();
    const customerFields = sanitizeBbpsCustomerFields(req.body?.customerFields);
    if (!serviceId || !opcode || Object.keys(customerFields).length === 0) {
      res.status(400).json({ error: "serviceId, opcode, and consumer details are required" });
      return;
    }
    const orderId = generateBankingTxnId("RKB");
    const result = await viewBbpsBill(access.ctx, { serviceId, opcode, orderId, customerFields });
    if (!result.ok || !result.data) {
      res.status(400).json({ error: result.message || "Unable to fetch bill details for this consumer number." });
      return;
    }
    res.json({ bill: result.data, fetchOrderId: orderId });
  } catch (err) {
    logger.error({ err }, "banking_bbps_view_bill_error");
    res.status(500).json({ error: "Failed to fetch bill details" });
  }
});

router.post("/merchant/bbps/pay-bill", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const access = await resolveMerchantBankingContext(user.merchantId, "bbps");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }

    const serviceId = String(req.body?.serviceId ?? "").trim();
    const opcode = String(req.body?.opcode ?? "").trim();
    const billerName = String(req.body?.billerName ?? opcode).trim().slice(0, 100);
    const categoryName = String(req.body?.categoryName ?? "BBPS").trim().slice(0, 60);
    const amount = round2(num(req.body?.amount));
    const customerFields = sanitizeBbpsCustomerFields(req.body?.customerFields);

    if (!serviceId || !opcode || Object.keys(customerFields).length === 0) {
      res.status(400).json({ error: "Biller and consumer details are required" });
      return;
    }
    if (!Number.isFinite(amount) || amount < 1 || amount > 500_000) {
      res.status(400).json({ error: "Bill amount must be between ₹1 and ₹5,00,000" });
      return;
    }

    const slabs = await db
      .select()
      .from(bankingCommissionSlabsTable)
      .where(and(eq(bankingCommissionSlabsTable.serviceType, "bbps"), eq(bankingCommissionSlabsTable.isActive, true)));

    const charges = calculateBankingCharges(amount, slabs, "bbps", access.planName);
    const orderId = generateBankingTxnId("RKB"); // strictly alphanumeric 10-50 chars
    const recipient = customerFields["CUSTNO"] || Object.values(customerFields)[0] || "CONSUMER";

    const reserved = await reserveMerchantWalletAndCreateBankingTxn({
      txnId: orderId,
      idempotencyKey: getClientIdempotencyKey(req),
      merchantId: user.merchantId,
      agentId: access.merchant.agentId,
      serviceType: "bbps",
      subType: categoryName.toLowerCase().replace(/\s+/g, "_").slice(0, 32) || "bill_pay",
      environment: access.ctx.environment,
      amountInr: charges.amountInr,
      chargeInr: charges.chargeInr,
      commissionInr: charges.commissionInr,
      agentCommissionInr: charges.agentCommissionInr,
      netDebitInr: charges.netDebitInr,
      recipientIdentifier: recipient,
      operatorName: billerName,
      operatorCode: opcode,
      requestMetaJson: { serviceId, opcode, billerName, categoryName, consumer: recipient },
      dailyLimitInr: access.dailyLimitInr,
      singleTxnLimitInr: access.singleTxnLimitInr,
    });

    if (!reserved.ok) {
      res.status(reserved.statusCode).json({ error: reserved.error });
      return;
    }
    if (reserved.deduplicated) {
      res.json({ transaction: serializeMerchantTxn(reserved.txn), deduplicated: true });
      return;
    }

    const upstream = await payBbpsBill(access.ctx, {
      orderId: reserved.txn.txnId,
      serviceId,
      opcode,
      amount,
      serviceType: categoryName,
      customerFields,
    });

    const bbpsTargetStatus =
      upstream.status === "ERROR" ? (upstream.safeToRefund ? "FAILED" : "PENDING") : upstream.status;

    const settled = await settleBankingTransactionStatus({
      txnId: reserved.txn.txnId,
      targetStatus: bbpsTargetStatus,
      providerRefId: upstream.data?.OPRID ?? undefined,
      providerVendorId: upstream.data?.TRNID ?? undefined,
      statusMessage: upstream.ipWhitelistBlocked
        ? "Service temporarily unavailable — please contact Super Admin."
        : upstream.status === "ERROR" && !upstream.safeToRefund
          ? "Bill payment status uncertain — auto-reconciling. Please check status before retrying."
          : upstream.message,
      providerResponseJson: upstream.raw ?? upstream.data ?? { message: upstream.message },
    });

    res.status(upstream.status === "ERROR" && upstream.safeToRefund ? 502 : 200).json({
      transaction: serializeMerchantTxn(settled ?? reserved.txn),
      message: upstream.ipWhitelistBlocked
        ? "Gateway access not activated yet. Amount refunded to wallet."
        : bbpsTargetStatus === "PENDING"
          ? "Bill payment is processing. Check status in History before retrying."
          : upstream.message,
    });
  } catch (err) {
    logger.error({ err }, "banking_bbps_pay_bill_error");
    res.status(500).json({ error: "Bill payment failed" });
  }
});

// ── 3. Instant Bank Settlement / AEPS Payout Endpoints ───────────────────────

router.get("/merchant/payout/banks", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const access = await resolveMerchantBankingContext(user.merchantId, "aeps_payout");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }
    const result = await getAepsPayoutBanks(access.ctx);
    res.json({ banks: result.data ?? [], environment: access.ctx.environment });
  } catch (err) {
    logger.error({ err }, "banking_payout_banks_error");
    res.status(500).json({ error: "Failed to fetch banks" });
  }
});

router.post("/merchant/payout/execute", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as { role?: string; merchantId?: number | null };
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const access = await resolveMerchantBankingContext(user.merchantId, "aeps_payout");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }

    const benIFSC = String(req.body?.benIFSC ?? "").trim().toUpperCase();
    const benAccount = String(req.body?.benAccount ?? "").trim();
    const benName = String(req.body?.benName ?? "").trim();
    const benMobile = String(req.body?.benMobile ?? "").replace(/\D/g, "");
    const bankName = String(req.body?.bankName ?? "").trim();
    const amount = round2(num(req.body?.amount));
    const dmtMode = Number(req.body?.dmtMode ?? 1);
    const accountType = req.body?.accountType === "current" ? "current" : "saving";

    if (!IFSC_RE.test(benIFSC)) {
      res.status(400).json({ error: "Enter a valid 11-character bank IFSC code (e.g. HDFC0000123)" });
      return;
    }
    if (!ACCOUNT_RE.test(benAccount)) {
      res.status(400).json({ error: "Enter a valid bank account number (6–26 characters)" });
      return;
    }
    if (!benName || benName.length < 2 || benName.length > 100) {
      res.status(400).json({ error: "Beneficiary account holder name is required" });
      return;
    }
    if (!/^[0-9]{10}$/.test(benMobile)) {
      res.status(400).json({ error: "Enter a valid 10-digit beneficiary mobile number" });
      return;
    }
    if (!bankName || bankName.length < 2) {
      res.status(400).json({ error: "Bank name is required" });
      return;
    }
    if (!Number.isFinite(amount) || amount < 300 || amount > 200_000) {
      res.status(400).json({ error: "Settlement payout amount must be between ₹300 and ₹2,00,000" });
      return;
    }
    if (![1, 2, 3].includes(dmtMode)) {
      res.status(400).json({ error: "Transfer mode must be 1 (IMPS), 2 (NEFT), or 3 (RTGS)" });
      return;
    }

    const slabs = await db
      .select()
      .from(bankingCommissionSlabsTable)
      .where(and(eq(bankingCommissionSlabsTable.serviceType, "aeps_payout"), eq(bankingCommissionSlabsTable.isActive, true)));

    const charges = calculateBankingCharges(amount, slabs, "aeps_payout", access.planName);
    const txnId = generateBankingTxnId("RKP");
    const modeLabel = dmtMode === 1 ? "imps" : dmtMode === 2 ? "neft" : "rtgs";
    const maskedAcc = benAccount.length > 4 ? `${"•".repeat(benAccount.length - 4)}${benAccount.slice(-4)}` : benAccount;

    const reserved = await reserveMerchantWalletAndCreateBankingTxn({
      txnId,
      idempotencyKey: getClientIdempotencyKey(req),
      merchantId: user.merchantId,
      agentId: access.merchant.agentId,
      serviceType: "aeps_payout",
      subType: modeLabel,
      environment: access.ctx.environment,
      amountInr: charges.amountInr,
      chargeInr: charges.chargeInr,
      commissionInr: charges.commissionInr,
      agentCommissionInr: charges.agentCommissionInr,
      netDebitInr: charges.netDebitInr,
      recipientIdentifier: `${benName} (${maskedAcc})`,
      operatorName: bankName,
      operatorCode: benIFSC,
      requestMetaJson: {
        benName,
        benIFSC,
        maskedAccount: maskedAcc,
        bankName,
        mode: modeLabel.toUpperCase(),
        accountType,
      },
      dailyLimitInr: access.dailyLimitInr,
      singleTxnLimitInr: access.singleTxnLimitInr,
    });

    if (!reserved.ok) {
      res.status(reserved.statusCode).json({ error: reserved.error });
      return;
    }
    if (reserved.deduplicated) {
      res.json({ transaction: serializeMerchantTxn(reserved.txn), deduplicated: true });
      return;
    }

    const upstream = await executeAepsPayout(access.ctx, {
      txnId: reserved.txn.txnId,
      benIFSC,
      benAccount,
      benName,
      amount,
      benMobile,
      bankName,
      dmtMode: dmtMode as 1 | 2 | 3,
      accountType,
    });

    const payoutTargetStatus =
      upstream.status === "ERROR" ? (upstream.safeToRefund ? "FAILED" : "PENDING") : upstream.status;

    const settled = await settleBankingTransactionStatus({
      txnId: reserved.txn.txnId,
      targetStatus: payoutTargetStatus,
      providerRefId: upstream.data?.operator_id ?? undefined,
      providerVendorId: upstream.data?.vendor_id ?? undefined,
      statusMessage: upstream.ipWhitelistBlocked
        ? "Service temporarily unavailable — please contact Super Admin."
        : upstream.status === "ERROR" && !upstream.safeToRefund
          ? "Settlement status uncertain — auto-reconciling. Please check status before retrying."
          : upstream.message,
      providerResponseJson: upstream.raw ?? upstream.data ?? { message: upstream.message },
    });

    res.status(upstream.status === "ERROR" && upstream.safeToRefund ? 502 : 200).json({
      transaction: serializeMerchantTxn(settled ?? reserved.txn),
      message: upstream.ipWhitelistBlocked
        ? "Gateway access not activated yet. Amount refunded to wallet."
        : payoutTargetStatus === "PENDING"
          ? "Settlement is under process. Check status in History before retrying."
          : upstream.message,
    });
  } catch (err) {
    logger.error({ err }, "banking_payout_execute_error");
    res.status(500).json({ error: "Instant bank payout failed" });
  }
});

export default router;
