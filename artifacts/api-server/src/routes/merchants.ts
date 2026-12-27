import { Router } from "express";
import { db, merchantsTable, merchantWalletsTable, usersTable, merchantPlansTable, plansTable, planHistoryTable, auditLogsTable, invoicesTable, apiKeysTable, credentialEventsTable, webhooksTable, webhookFailureAlertLogsTable, merchantKycTable, merchantKycVerificationsTable, merchantConnectionsTable, callbackLogsTable, transactionsTable, demoAccountRemovalsTable } from "@workspace/db";
import { eq, ilike, and, or, count, sql, desc, lt, lte, gte, isNotNull, inArray, notInArray } from "drizzle-orm";
import { maskIp } from "../helpers/apiKeyEmail";
import { loadWebhookRetryConfig } from "../helpers/callbackRetry";
import { requireAuth, requireAdmin, requireSuperAdmin, requirePermission } from "../middlewares/auth";
import { canChangeMerchantTimezone } from "../helpers/payinDailyLimit";
import { PERMISSIONS } from "../permissions";
import { getMerchantPlanUsage } from "../helpers/planLimits";
import { sendRejectionEmail } from "../helpers/rejectionEmail";
import { sendCallbackSecretResetEmail } from "../helpers/callbackSecretResetEmail";
import { notifyMerchantOfPlanChange, buildPlanAssignedHtml, buildPlanSuspendedHtml, buildPlanReinstatedHtml } from "../helpers/merchantNotifyEmail";
import { ObjectStorageService, ObjectNotFoundError, InvalidImageError } from "../lib/objectStorage";
import { consumeUploadIntent } from "../lib/uploadIntentStore";
import { calculateMerchantReadiness, selectReadyProvider } from "../helpers/merchantReadiness";

const objectStorageService = new ObjectStorageService();

const router = Router();

router.use(requireAuth);

function serializeMerchant(m: typeof merchantsTable.$inferSelect) {
  return {
    ...m,
    totalDeposits: Number(m.totalDeposits),
    totalWithdrawals: Number(m.totalWithdrawals),
    balance: Number(m.balance),
  };
}

// Demo merchant accounts documented in replit.md's "Demo Credentials" table.
// Only these emails are eligible for the admin-portal "Remove demo account"
// action — this route must never be usable to deactivate a real merchant.
const DEMO_MERCHANT_EMAILS = ["merchant@demo.com", "merchant2@demo.com", "merchant3@demo.com"];

async function getDemoRemovalMap(emails: string[]): Promise<Map<string, Date>> {
  const relevant = emails.filter(e => DEMO_MERCHANT_EMAILS.includes(e));
  if (relevant.length === 0) return new Map();
  const rows = await db
    .select({ email: demoAccountRemovalsTable.email, createdAt: demoAccountRemovalsTable.createdAt })
    .from(demoAccountRemovalsTable)
    .where(inArray(demoAccountRemovalsTable.email, relevant));
  return new Map(rows.map(r => [r.email, r.createdAt]));
}

function buildPlanResponse(mp: typeof merchantPlansTable.$inferSelect, plan: typeof plansTable.$inferSelect) {
  const isExpired = mp.expiresAt ? new Date() > mp.expiresAt : false;
  const daysUntilExpiry = mp.expiresAt
    ? Math.max(0, Math.ceil((mp.expiresAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
    : null;
  return {
    id: mp.id, merchantId: mp.merchantId, planId: mp.planId,
    planName: plan.name, description: plan.description ?? null,
    price: plan.price, monthlyFee: plan.monthlyFee, yearlyFee: plan.yearlyFee, setupFee: plan.setupFee,
    pricing: plan.pricing, features: plan.features, customFeatures: plan.customFeatures,
    dynamicQrLimit: plan.dynamicQrLimit, staticQrLimit: plan.staticQrLimit,
    virtualAccountLimit: plan.virtualAccountLimit, paymentLinkLimit: plan.paymentLinkLimit,
    payoutLimit: plan.payoutLimit, dailyTransactionLimit: plan.dailyTransactionLimit,
    monthlyTransactionLimit: plan.monthlyTransactionLimit,
    settlementFee: plan.settlementFee, depositFee: plan.depositFee,
    apiAccess: plan.apiAccess, webhookAccess: plan.webhookAccess, providerAccess: plan.providerAccess,
    status: mp.status,
    assignedAt: mp.assignedAt, expiresAt: mp.expiresAt ?? null, isExpired,
    scheduledRenewalAt: mp.scheduledRenewalAt?.toISOString() ?? null,
    daysUntilExpiry, notes: mp.notes ?? null,
  };
}

async function logPlanHistory(opts: {
  merchantId: number; fromPlanId: number | null; toPlanId: number | null;
  action: string; adminId?: number; adminEmail?: string; notes?: string; expiresAt?: Date | null;
}) {
  await db.insert(planHistoryTable).values({
    merchantId: opts.merchantId, fromPlanId: opts.fromPlanId ?? null,
    toPlanId: opts.toPlanId ?? null, action: opts.action,
    assignedBy: opts.adminId ?? null, adminEmail: opts.adminEmail ?? null, notes: opts.notes ?? null,
    expiresAt: opts.expiresAt ?? null,
  });
}

// GET /api/merchants
router.get("/", requireAdmin, async (req, res) => {
  const { status, search, page = "1", limit = "20", expiryStatus, rejectionReason, callbackSecretSet, loginAlertEmails, securityEmailsDisabled, settlementStateEmails, reportScheduleEmails, planExpiryAlertEmails } = req.query as Record<string, string>;
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;

  const now = new Date();
  const sevenDaysLater = new Date(now.getTime() + 7 * 86400000);

  const trimmedSearch = (search ?? "").trim();
  const conditions = [];
  if (status && status !== "all") conditions.push(eq(merchantsTable.status, status));
  if (trimmedSearch) {
    conditions.push(or(
      ilike(merchantsTable.businessName, `%${trimmedSearch}%`),
      ilike(merchantsTable.contactName, `%${trimmedSearch}%`),
      ilike(merchantsTable.email, `%${trimmedSearch}%`),
      ilike(merchantsTable.phone, `%${trimmedSearch}%`),
    )!);
  }
  if (rejectionReason) {
    conditions.push(ilike(merchantsTable.rejectionReason, `%${rejectionReason}%`));
  }
  if (callbackSecretSet === "true") {
    conditions.push(isNotNull(merchantsTable.callbackSecret));
  } else if (callbackSecretSet === "false") {
    conditions.push(sql`${merchantsTable.callbackSecret} IS NULL`);
  }
  if (loginAlertEmails === "false") {
    conditions.push(eq(usersTable.loginAlertEmails, false));
  } else if (loginAlertEmails === "true") {
    conditions.push(eq(usersTable.loginAlertEmails, true));
  }
  if (securityEmailsDisabled === "true") {
    conditions.push(or(
      eq(usersTable.signatureFailureAlertEmails, false),
      eq(usersTable.webhookFailureEmails, false),
      eq(usersTable.apiKeyGeneratedEmails, false),
      eq(usersTable.apiKeyRevokedEmails, false),
    )!);
  }
  if (settlementStateEmails === "false") {
    conditions.push(eq(usersTable.settlementStateChangedEmails, false));
  }
  if (reportScheduleEmails === "false") {
    conditions.push(eq(usersTable.reportScheduleChangedEmails, false));
  }
  if (planExpiryAlertEmails === "false") {
    conditions.push(eq(usersTable.planExpiryAlertEmails, false));
  }

  const planConditions = [];
  if (expiryStatus === "expired") {
    planConditions.push(isNotNull(merchantPlansTable.expiresAt));
    planConditions.push(lt(merchantPlansTable.expiresAt, now));
  } else if (expiryStatus === "expiring") {
    planConditions.push(isNotNull(merchantPlansTable.expiresAt));
    planConditions.push(gte(merchantPlansTable.expiresAt, now));
    planConditions.push(lte(merchantPlansTable.expiresAt, sevenDaysLater));
  }

  const allConditions = [...conditions, ...planConditions];
  const where = allConditions.length > 0 ? and(...allConditions) : undefined;

  const needsUserJoin = loginAlertEmails === "true" || loginAlertEmails === "false" || securityEmailsDisabled === "true" || settlementStateEmails === "false" || reportScheduleEmails === "false" || planExpiryAlertEmails === "false";

  let total: number;
  if (planConditions.length > 0 || needsUserJoin) {
    const q = db
      .select({ total: count() })
      .from(merchantsTable)
      .leftJoin(usersTable, eq(usersTable.merchantId, merchantsTable.id))
      .leftJoin(merchantPlansTable, eq(merchantPlansTable.merchantId, merchantsTable.id));
    const [{ total: t }] = await q.where(where);
    total = t;
  } else {
    const [{ total: t }] = await db.select({ total: count() }).from(merchantsTable).where(where);
    total = t;
  }

  const prefixPattern = `${trimmedSearch}%`;
  const wordPrefixPattern = `% ${trimmedSearch}%`;

  const rows = await db
    .select({
      merchant: merchantsTable,
      currentPlanName: plansTable.name,
      currentPlanStatus: merchantPlansTable.status,
      currentPlanExpiresAt: merchantPlansTable.expiresAt,
      loginAlertEmails: usersTable.loginAlertEmails,
      signatureFailureAlertEmails: usersTable.signatureFailureAlertEmails,
      webhookFailureEmails: usersTable.webhookFailureEmails,
      apiKeyGeneratedEmails: usersTable.apiKeyGeneratedEmails,
      apiKeyRevokedEmails: usersTable.apiKeyRevokedEmails,
      reportScheduleChangedEmails: usersTable.reportScheduleChangedEmails,
      settlementStateChangedEmails: usersTable.settlementStateChangedEmails,
      planExpiryAlertEmails: usersTable.planExpiryAlertEmails,
    })
    .from(merchantsTable)
    .leftJoin(usersTable, eq(usersTable.merchantId, merchantsTable.id))
    .leftJoin(merchantPlansTable, eq(merchantPlansTable.merchantId, merchantsTable.id))
    .leftJoin(plansTable, eq(plansTable.id, merchantPlansTable.planId))
    .where(where)
    .limit(limitNum).offset(offset)
    .orderBy(
      ...(trimmedSearch
        ? [
            sql`CASE
              WHEN ${merchantsTable.businessName} ILIKE ${prefixPattern} OR ${merchantsTable.contactName} ILIKE ${prefixPattern} THEN 0
              WHEN ${merchantsTable.businessName} ILIKE ${wordPrefixPattern} OR ${merchantsTable.contactName} ILIKE ${wordPrefixPattern} THEN 1
              ELSE 2
            END ASC`,
            sql`LOWER(${merchantsTable.businessName}) ASC`,
          ]
        : []),
      sql`${merchantsTable.createdAt} DESC`,
    );

  const demoRemovalMap = await getDemoRemovalMap(rows.map(r => r.merchant.email));

  res.json({
    data: rows.map(r => {
      const expiresAt = r.currentPlanExpiresAt ?? null;
      const isExpired = expiresAt ? now > expiresAt : null;
      const demoRemovedAt = demoRemovalMap.get(r.merchant.email) ?? null;
      return {
        ...serializeMerchant(r.merchant),
        callbackSecretSet: r.merchant.callbackSecret != null,
        currentPlanName: r.currentPlanName ?? null,
        currentPlanStatus: r.currentPlanStatus ?? null,
        currentPlanExpiresAt: expiresAt ? expiresAt.toISOString() : null,
        currentPlanIsExpired: isExpired,
        loginAlertEmails: r.loginAlertEmails ?? true,
        signatureFailureAlertEmails: r.signatureFailureAlertEmails ?? true,
        webhookFailureEmails: r.webhookFailureEmails ?? true,
        apiKeyGeneratedEmails: r.apiKeyGeneratedEmails ?? true,
        apiKeyRevokedEmails: r.apiKeyRevokedEmails ?? true,
        reportScheduleChangedEmails: r.reportScheduleChangedEmails ?? true,
        settlementStateChangedEmails: r.settlementStateChangedEmails ?? true,
        planExpiryAlertEmails: r.planExpiryAlertEmails ?? true,
        isDemoAccount: DEMO_MERCHANT_EMAILS.includes(r.merchant.email),
        demoRemovedAt: demoRemovedAt ? demoRemovedAt.toISOString() : null,
      };
    }),
    total,
    page: pageNum,
    limit: limitNum,
  });
});

// GET /api/merchants/export/csv  (admin only)
router.get("/export/csv", requireAdmin, async (req, res) => {
  const { status, search, expiryStatus, rejectionReason, callbackSecretSet, loginAlertEmails, securityEmailsDisabled, settlementStateEmails, reportScheduleEmails, planExpiryAlertEmails } = req.query as Record<string, string>;

  const now = new Date();
  const sevenDaysLater = new Date(now.getTime() + 7 * 86400000);

  const trimmedSearch = (search ?? "").trim();
  const conditions = [];
  if (status && status !== "all") conditions.push(eq(merchantsTable.status, status));
  if (trimmedSearch) {
    conditions.push(or(
      ilike(merchantsTable.businessName, `%${trimmedSearch}%`),
      ilike(merchantsTable.contactName, `%${trimmedSearch}%`),
      ilike(merchantsTable.email, `%${trimmedSearch}%`),
      ilike(merchantsTable.phone, `%${trimmedSearch}%`),
    )!);
  }
  if (rejectionReason) {
    conditions.push(ilike(merchantsTable.rejectionReason, `%${rejectionReason}%`));
  }
  if (callbackSecretSet === "true") {
    conditions.push(isNotNull(merchantsTable.callbackSecret));
  } else if (callbackSecretSet === "false") {
    conditions.push(sql`${merchantsTable.callbackSecret} IS NULL`);
  }
  if (loginAlertEmails === "false") {
    conditions.push(eq(usersTable.loginAlertEmails, false));
  } else if (loginAlertEmails === "true") {
    conditions.push(eq(usersTable.loginAlertEmails, true));
  }
  if (securityEmailsDisabled === "true") {
    conditions.push(or(
      eq(usersTable.signatureFailureAlertEmails, false),
      eq(usersTable.webhookFailureEmails, false),
      eq(usersTable.apiKeyGeneratedEmails, false),
      eq(usersTable.apiKeyRevokedEmails, false),
    )!);
  }
  if (settlementStateEmails === "false") {
    conditions.push(eq(usersTable.settlementStateChangedEmails, false));
  }
  if (reportScheduleEmails === "false") {
    conditions.push(eq(usersTable.reportScheduleChangedEmails, false));
  }
  if (planExpiryAlertEmails === "false") {
    conditions.push(eq(usersTable.planExpiryAlertEmails, false));
  }

  const planConditions = [];
  if (expiryStatus === "expired") {
    planConditions.push(isNotNull(merchantPlansTable.expiresAt));
    planConditions.push(lt(merchantPlansTable.expiresAt, now));
  } else if (expiryStatus === "expiring") {
    planConditions.push(isNotNull(merchantPlansTable.expiresAt));
    planConditions.push(gte(merchantPlansTable.expiresAt, now));
    planConditions.push(lte(merchantPlansTable.expiresAt, sevenDaysLater));
  }

  const allConditions = [...conditions, ...planConditions];
  const where = allConditions.length > 0 ? and(...allConditions) : undefined;

  const rows = await db
    .select({
      merchant: merchantsTable,
      currentPlanName: plansTable.name,
      loginAlertEmails: usersTable.loginAlertEmails,
      signatureFailureAlertEmails: usersTable.signatureFailureAlertEmails,
      webhookFailureEmails: usersTable.webhookFailureEmails,
      apiKeyGeneratedEmails: usersTable.apiKeyGeneratedEmails,
      apiKeyRevokedEmails: usersTable.apiKeyRevokedEmails,
      reportScheduleChangedEmails: usersTable.reportScheduleChangedEmails,
      settlementStateChangedEmails: usersTable.settlementStateChangedEmails,
      planExpiryAlertEmails: usersTable.planExpiryAlertEmails,
    })
    .from(merchantsTable)
    .leftJoin(usersTable, eq(usersTable.merchantId, merchantsTable.id))
    .leftJoin(merchantPlansTable, eq(merchantPlansTable.merchantId, merchantsTable.id))
    .leftJoin(plansTable, eq(plansTable.id, merchantPlansTable.planId))
    .where(where)
    .orderBy(sql`${merchantsTable.createdAt} DESC`);

  const escapeCell = (v: string | number | boolean | null | undefined) => `"${String(v ?? "").replace(/"/g, '""')}"`;

  const headers = [
    "ID", "Business Name", "Contact Name", "Email", "Phone", "Status", "Plan",
    "Login Alert Emails", "Security Emails Disabled", "Settlement State Emails",
    "Report Schedule Emails", "Plan Expiry Alert Emails",
    "Balance", "Total Deposits", "Total Withdrawals", "Created At",
  ];

  const csvRows = rows.map(r => {
    const m = r.merchant;
    const securityDisabled = (r.signatureFailureAlertEmails === false || r.webhookFailureEmails === false || r.apiKeyGeneratedEmails === false || r.apiKeyRevokedEmails === false) ? "true" : "false";
    return [
      escapeCell(m.id),
      escapeCell(m.businessName),
      escapeCell(m.contactName),
      escapeCell(m.email),
      escapeCell(m.phone),
      escapeCell(m.status),
      escapeCell(r.currentPlanName ?? ""),
      escapeCell(r.loginAlertEmails !== false ? "true" : "false"),
      escapeCell(securityDisabled),
      escapeCell(r.settlementStateChangedEmails !== false ? "true" : "false"),
      escapeCell(r.reportScheduleChangedEmails !== false ? "true" : "false"),
      escapeCell(r.planExpiryAlertEmails !== false ? "true" : "false"),
      escapeCell(Number(m.balance).toFixed(2)),
      escapeCell(Number(m.totalDeposits).toFixed(2)),
      escapeCell(Number(m.totalWithdrawals).toFixed(2)),
      escapeCell(m.createdAt instanceof Date ? m.createdAt.toISOString() : String(m.createdAt)),
    ].join(",");
  });

  const csv = [headers.map(h => escapeCell(h)).join(","), ...csvRows].join("\n");

  const filename = `merchants-${now.toISOString().slice(0, 10)}.csv`;
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(csv);
});

// GET /api/merchants/webhook-failure-counts  (admin only)
// Returns total webhook failure alert counts per merchant for a given list of merchant IDs
router.get("/webhook-failure-counts", requireAdmin, async (req, res, next) => {
  try {
    const raw = (req.query['merchantIds'] as string) ?? "";
    const ids = raw
      .split(",")
      .map(s => parseInt(s.trim()))
      .filter(n => !isNaN(n) && n > 0);

    if (ids.length === 0) {
      res.json({ counts: {} });
      return;
    }

    const rows = await db
      .select({
        merchantId: webhookFailureAlertLogsTable.merchantId,
        total: count(),
      })
      .from(webhookFailureAlertLogsTable)
      .where(inArray(webhookFailureAlertLogsTable.merchantId, ids))
      .groupBy(webhookFailureAlertLogsTable.merchantId);

    const counts: Record<number, number> = {};
    for (const row of rows) {
      counts[row.merchantId] = row.total;
    }

    res.json({ counts });
  } catch (err) {
    next(err);
  }
});

/** Seed/demo merchant IDs — must stay in sync with dashboard.ts DEMO_MERCHANT_IDS */
const DEMO_MERCHANT_IDS = [1, 2, 3, 80];

// GET /api/merchants/email-opt-out-stats  (admin only)
// Returns per-email-type opt-out counts scoped to the same environment (demo vs production)
// as the main dashboard Total Merchants KPI.
router.get("/email-opt-out-stats", requireAdmin, async (req, res, next) => {
  try {
    // Determine environment: same logic as dashboard.ts totalMerchants
    const [tmRow] = await db
      .select({ count: count() })
      .from(merchantsTable)
      .where(notInArray(merchantsTable.id, DEMO_MERCHANT_IDS));
    const totalNonDemoMerchants = Number(tmRow?.count ?? 0);
    const demoDataOnly = totalNonDemoMerchants === 0;
    const environment: "demo" | "production" = demoDataOnly ? "demo" : "production";

    // Filter merchant users to match environment
    const merchantIdFilter = demoDataOnly
      ? inArray(merchantsTable.id, DEMO_MERCHANT_IDS)
      : notInArray(merchantsTable.id, DEMO_MERCHANT_IDS);

    const [row] = await db
      .select({
        settlementEmails: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.settlementStateChangedEmails} = false)`,
        loginAlertEmails: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.loginAlertEmails} = false)`,
        reportScheduleEmails: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.reportScheduleChangedEmails} = false)`,
        planExpiryAlertEmails: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.planExpiryAlertEmails} = false)`,
        securityEmails: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.signatureFailureAlertEmails} = false OR ${usersTable.webhookFailureEmails} = false OR ${usersTable.apiKeyGeneratedEmails} = false OR ${usersTable.apiKeyRevokedEmails} = false)`,
        reconciliationAlertEmails: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.reconciliationAlertEmails} = false)`,
        weeklyDigestEmails: sql<number>`COUNT(*) FILTER (WHERE ${usersTable.weeklyDeliveryDigestEmails} = false)`,
        total: count(),
      })
      .from(usersTable)
      .innerJoin(merchantsTable, eq(usersTable.merchantId, merchantsTable.id))
      .where(and(eq(usersTable.role, "merchant"), merchantIdFilter));

    res.json({
      settlementEmails: Number(row.settlementEmails),
      loginAlertEmails: Number(row.loginAlertEmails),
      reportScheduleEmails: Number(row.reportScheduleEmails),
      planExpiryAlertEmails: Number(row.planExpiryAlertEmails),
      securityEmails: Number(row.securityEmails),
      reconciliationAlertEmails: Number(row.reconciliationAlertEmails),
      weeklyDigestEmails: Number(row.weeklyDigestEmails),
      totalMerchantUsers: Number(row.total),
      demoDataOnly,
      environment,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/merchants/me  (merchant updates own editable profile fields)
router.patch("/me", async (req, res) => {
  const user = (req as any).user;
  if (user.role !== "merchant") {
    res.status(403).json({ error: "Merchant access only" });
    return;
  }
  const { businessName, contactName, phone, website, timezone } = req.body ?? {};

  const updates: Partial<typeof merchantsTable.$inferInsert> = {};
  if (typeof businessName === "string") {
    const trimmed = businessName.trim();
    if (!trimmed) { res.status(400).json({ error: "Business name cannot be empty" }); return; }
    updates.businessName = trimmed.slice(0, 200);
  }
  if (typeof contactName === "string") {
    const trimmed = contactName.trim();
    if (!trimmed) { res.status(400).json({ error: "Contact name cannot be empty" }); return; }
    updates.contactName = trimmed.slice(0, 200);
  }
  if (typeof phone === "string") {
    const trimmed = phone.trim();
    if (!trimmed) { res.status(400).json({ error: "Phone cannot be empty" }); return; }
    if (!/\d/.test(trimmed)) { res.status(400).json({ error: "Phone number must contain at least one digit" }); return; }
    updates.phone = trimmed.slice(0, 50);
  }
  if ("website" in (req.body ?? {})) {
    const w = typeof website === "string" ? website.trim().slice(0, 500) : null;
    if (w) {
      try {
        const parsed = new URL(w);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          res.status(400).json({ error: "Website must start with http:// or https://" }); return;
        }
      } catch {
        res.status(400).json({ error: "Website must be a valid URL (e.g. https://yourbusiness.com)" }); return;
      }
    }
    updates.website = w || null;
  }
  if ("timezone" in (req.body ?? {})) {
    let newTimezone: string | null = null;
    if (timezone === null || timezone === undefined || timezone === "") {
      newTimezone = null;
    } else if (typeof timezone === "string") {
      const tz = timezone.trim().slice(0, 100);
      try {
        Intl.DateTimeFormat(undefined, { timeZone: tz });
      } catch {
        res.status(400).json({ error: `'${tz}' is not a valid IANA timezone (e.g. "Asia/Kolkata", "America/New_York")` });
        return;
      }
      newTimezone = tz;
    } else {
      res.status(400).json({ error: "timezone must be an IANA timezone string or null" });
      return;
    }

    // Security guard: moving the window boundary while there are already paid
    // deposits in the current local window would allow a merchant to exclude
    // those deposits from the daily count by switching to a timezone whose
    // local midnight starts later.  We block the change when the current
    // window has any paid deposits — if the total is 0 there is nothing to
    // exclude and the change is safe.
    const [currentMerchant] = await db
      .select({ timezone: merchantsTable.timezone })
      .from(merchantsTable)
      .where(eq(merchantsTable.id, user.merchantId!))
      .limit(1);
    const currentTimezone = currentMerchant?.timezone ?? null;

    if (newTimezone !== currentTimezone) {
      const safe = await canChangeMerchantTimezone(user.merchantId!, currentTimezone);
      if (!safe) {
        res.status(409).json({
          error:
            "You have deposits in the current local day. Your timezone preference can only be " +
            "changed once the current local day has no deposits (i.e. after your local midnight).",
        });
        return;
      }
    }

    updates.timezone = newTimezone;
  }

  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "No updatable fields provided" });
    return;
  }

  const [updated] = await db
    .update(merchantsTable)
    .set(updates)
    .where(eq(merchantsTable.id, user.merchantId!))
    .returning();

  if (!updated) {
    res.status(404).json({ error: "Merchant not found" });
    return;
  }

  res.json(serializeMerchant(updated));
});

// GET /api/merchants/me/readiness — canonical, server-derived merchant readiness.
// The merchant identity is always taken from the authenticated session; no
// merchant-supplied identifier is accepted. Secrets, credentials, and UTRs are
// deliberately excluded from the response.
router.get("/me/readiness", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const merchantId = user.merchantId as number;
    const [[merchant], [verification], [planRow], providerRows, [apiKey], [webhook], [callback], [historical]] = await Promise.all([
      db.select({
        id: merchantsTable.id, businessName: merchantsTable.businessName, contactName: merchantsTable.contactName, phone: merchantsTable.phone,
        status: merchantsTable.status, forceApprovedAt: merchantsTable.forceApprovedAt,
        verificationStatus: merchantsTable.verificationStatus, payinServiceEnabled: merchantsTable.payinServiceEnabled,
        collectionServiceEnabled: merchantsTable.collectionServiceEnabled, callbackSecretConfigured: isNotNull(merchantsTable.callbackSecret),
      }).from(merchantsTable).where(eq(merchantsTable.id, merchantId)).limit(1),
      db.select({ emailVerified: merchantKycVerificationsTable.emailVerified, mobileVerified: merchantKycVerificationsTable.mobileVerified, verificationStatus: merchantKycVerificationsTable.verificationStatus })
        .from(merchantKycVerificationsTable).where(eq(merchantKycVerificationsTable.merchantId, merchantId)).limit(1),
      db.select({ mp: merchantPlansTable, planName: plansTable.name, apiAccess: plansTable.apiAccess, webhookAccess: plansTable.webhookAccess, providerAccess: plansTable.providerAccess })
        .from(merchantPlansTable).leftJoin(plansTable, eq(plansTable.id, merchantPlansTable.planId))
        .where(eq(merchantPlansTable.merchantId, merchantId)).limit(1),
      db.select({ configured: merchantConnectionsTable.id, active: merchantConnectionsTable.isActive, connectionStatus: merchantConnectionsTable.connectionStatus, lastTestResult: merchantConnectionsTable.lastTestResult, lastTestedAt: merchantConnectionsTable.lastTestedAt, capabilityPayin: merchantConnectionsTable.capabilityPayin, updatedAt: merchantConnectionsTable.updatedAt })
        .from(merchantConnectionsTable).where(eq(merchantConnectionsTable.merchantId, merchantId)).orderBy(desc(merchantConnectionsTable.updatedAt)),
      db.select({ count: count(), lastUsedAt: sql<Date | null>`max(${apiKeysTable.lastUsedAt})` }).from(apiKeysTable)
        .where(and(eq(apiKeysTable.merchantId, merchantId), eq(apiKeysTable.isActive, true))),
      db.select({ configured: webhooksTable.id, active: webhooksTable.isActive }).from(webhooksTable).where(eq(webhooksTable.merchantId, merchantId)).limit(1),
      db.select({ lastVerifiedAt: sql<Date | null>`max(${callbackLogsTable.createdAt})` }).from(callbackLogsTable)
        .where(and(eq(callbackLogsTable.merchantId, merchantId), eq(callbackLogsTable.isTest, true), eq(callbackLogsTable.status, "success"), eq(callbackLogsTable.signatureVerified, true))),
      db.select({ count: count(), totalAmount: sql<string>`coalesce(sum(${transactionsTable.amount}), 0)` }).from(transactionsTable)
        .where(and(eq(transactionsTable.merchantId, merchantId), eq(transactionsTable.type, "deposit"), eq(transactionsTable.status, "success"))),
    ]);
    if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }
    const docs = await db.select({ docType: merchantKycTable.docType, status: merchantKycTable.status }).from(merchantKycTable).where(eq(merchantKycTable.merchantId, merchantId));
    const plan = planRow ? {
      assigned: true, status: planRow.mp.status, planId: planRow.mp.planId, planName: planRow.planName,
      expiresAt: planRow.mp.expiresAt, apiAccess: planRow.apiAccess ?? false, webhookAccess: planRow.webhookAccess ?? false, providerAccess: planRow.providerAccess ?? false,
    } : null;
    const result = calculateMerchantReadiness({
      merchant: { ...merchant, forceApproved: merchant.forceApprovedAt != null, callbackSecretConfigured: Boolean(merchant.callbackSecretConfigured) },
      contact: { emailVerified: verification?.emailVerified === true, mobileVerified: verification?.mobileVerified === true },
      kycDocuments: docs, requiredKycDocTypes: ["pan", "gst", "bank_details", "business_proof"],
      kycVerificationStatus: verification?.verificationStatus ?? null, plan,
      provider: (() => {
        const selected = selectReadyProvider(providerRows.map(row => ({ ...row, configured: row.configured != null })));
        return selected ? { configured: selected.configured, active: selected.active, connectionStatus: selected.connectionStatus, lastTestResult: selected.lastTestResult, lastTestedAt: selected.lastTestedAt, capabilityPayin: selected.capabilityPayin } : null;
      })(),
      apiKey: { active: Number(apiKey?.count ?? 0) > 0, count: Number(apiKey?.count ?? 0), lastUsedAt: apiKey?.lastUsedAt ?? null },
      callback: { configured: Boolean(webhook?.configured) || Boolean(merchant.callbackSecretConfigured), verified: callback?.lastVerifiedAt != null, lastVerifiedAt: callback?.lastVerifiedAt ?? null },
      historicalDeposits: { count: Number(historical?.count ?? 0), totalAmount: String(historical?.totalAmount ?? "0") },
      // There is no persisted merchant test-payment/go-live evidence in the current schema.
      // Keep this explicitly incomplete rather than inferring success from a live transaction.
      testPayment: { supported: false, successful: false, lastStatus: null, lastAt: null },
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// GET /api/merchants/:id  (admin, or the merchant viewing their own profile)
router.get("/:id", async (req, res) => {
  const user = (req as any).user;
  const id = parseInt(req.params.id as string);
  if (user.role !== "admin" && user.merchantId !== id) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const [row] = await db
    .select({
      merchant: merchantsTable,
      loginAlertEmails: usersTable.loginAlertEmails,
      signatureFailureAlertEmails: usersTable.signatureFailureAlertEmails,
      webhookFailureEmails: usersTable.webhookFailureEmails,
      apiKeyGeneratedEmails: usersTable.apiKeyGeneratedEmails,
      apiKeyRevokedEmails: usersTable.apiKeyRevokedEmails,
      reportScheduleChangedEmails: usersTable.reportScheduleChangedEmails,
      settlementStateChangedEmails: usersTable.settlementStateChangedEmails,
      planExpiryAlertEmails: usersTable.planExpiryAlertEmails,
      reconciliationAlertNotifs: usersTable.reconciliationAlertNotifs,
      planExpiryAlertNotifs: usersTable.planExpiryAlertNotifs,
      settlementStateNotifs: usersTable.settlementStateNotifs,
      signatureFailureAlertNotifs: usersTable.signatureFailureAlertNotifs,
      webhookFailureNotifs: usersTable.webhookFailureNotifs,
      reportFailureAlertNotifs: usersTable.reportFailureAlertNotifs,
      weeklyDeliveryDigestNotifs: usersTable.weeklyDeliveryDigestNotifs,
      apiKeyGeneratedNotifs: usersTable.apiKeyGeneratedNotifs,
      apiKeyRevokedNotifs: usersTable.apiKeyRevokedNotifs,
      loginAlertNotifs: usersTable.loginAlertNotifs,
      reportScheduleChangedNotifs: usersTable.reportScheduleChangedNotifs,
      settlementStateChangedNotifs: usersTable.settlementStateChangedNotifs,
      planChangeNotifs: usersTable.planChangeNotifs,
    })
    .from(merchantsTable)
    .leftJoin(usersTable, eq(usersTable.merchantId, merchantsTable.id))
    .where(eq(merchantsTable.id, id))
    .limit(1);
  if (!row) { res.status(404).json({ error: "Merchant not found" }); return; }
  const demoRemovalMap = await getDemoRemovalMap([row.merchant.email]);
  const demoRemovedAt = demoRemovalMap.get(row.merchant.email) ?? null;
  res.json({
    ...serializeMerchant(row.merchant),
    isDemoAccount: DEMO_MERCHANT_EMAILS.includes(row.merchant.email),
    demoRemovedAt: demoRemovedAt ? demoRemovedAt.toISOString() : null,
    loginAlertEmails: row.loginAlertEmails ?? true,
    signatureFailureAlertEmails: row.signatureFailureAlertEmails ?? true,
    webhookFailureEmails: row.webhookFailureEmails ?? true,
    apiKeyGeneratedEmails: row.apiKeyGeneratedEmails ?? true,
    apiKeyRevokedEmails: row.apiKeyRevokedEmails ?? true,
    reportScheduleChangedEmails: row.reportScheduleChangedEmails ?? true,
    settlementStateChangedEmails: row.settlementStateChangedEmails ?? true,
    planExpiryAlertEmails: row.planExpiryAlertEmails ?? true,
    reconciliationAlertNotifs: row.reconciliationAlertNotifs ?? true,
    planExpiryAlertNotifs: row.planExpiryAlertNotifs ?? true,
    settlementStateNotifs: row.settlementStateNotifs ?? true,
    signatureFailureAlertNotifs: row.signatureFailureAlertNotifs ?? true,
    webhookFailureNotifs: row.webhookFailureNotifs ?? true,
    reportFailureAlertNotifs: row.reportFailureAlertNotifs ?? true,
    weeklyDeliveryDigestNotifs: row.weeklyDeliveryDigestNotifs ?? true,
    apiKeyGeneratedNotifs: row.apiKeyGeneratedNotifs ?? true,
    apiKeyRevokedNotifs: row.apiKeyRevokedNotifs ?? true,
    loginAlertNotifs: row.loginAlertNotifs ?? true,
    reportScheduleChangedNotifs: row.reportScheduleChangedNotifs ?? true,
    settlementStateChangedNotifs: row.settlementStateChangedNotifs ?? true,
    planChangeNotifs: row.planChangeNotifs ?? true,
  });
});

// PATCH /api/merchants/:id/branding  (merchant updates own, admin updates any)
router.patch("/:id/branding", async (req, res) => {
  const user = (req as any).user;
  const id = parseInt(req.params['id'] as string);
  if (user.role !== "admin" && user.merchantId !== id) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const { logoUrl, brandColor } = req.body;

  // Validate magic bytes for newly uploaded object-storage logos before
  // persisting the path.  External URLs and explicit null (removing logo) are
  // left untouched.
  // We look up the trusted declared content type from the server-side upload-
  // intent record (stored when the presigned URL was issued) — not from any
  // client-supplied value in this request.
  if (logoUrl != null && typeof logoUrl === "string" && logoUrl.startsWith("/objects/")) {
    const intent = consumeUploadIntent(logoUrl);
    const trustedContentType = intent?.contentType;
    try {
      const objectFile = await objectStorageService.getObjectEntityFile(logoUrl);
      await objectStorageService.validateImageMagicBytes(objectFile, trustedContentType);
    } catch (err) {
      if (err instanceof InvalidImageError) {
        // Best-effort cleanup — delete the malicious/invalid file from storage.
        try {
          await objectStorageService.deleteObjectEntity(logoUrl);
        } catch (deleteErr) {
          req.log.warn({ err: deleteErr }, "Failed to delete invalid logo object");
        }
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof ObjectNotFoundError) {
        res.status(400).json({ error: "Logo file not found in storage" });
        return;
      }
      req.log.error({ err }, "Unexpected error validating logo image");
      res.status(500).json({ error: "Failed to validate logo file" });
      return;
    }
  }

  const update: Record<string, unknown> = {};
  if (logoUrl !== undefined) update.logoUrl = logoUrl ?? null;
  if (brandColor !== undefined) update.brandColor = brandColor ?? null;

  const [merchant] = await db.update(merchantsTable).set(update).where(eq(merchantsTable.id, id)).returning();
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }
  res.json(serializeMerchant(merchant));
});

// GET /api/merchants/:id/callback-secret  (admin only)
router.get("/:id/callback-secret", requireAdmin, async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const [merchant] = await db
    .select({ callbackSecret: merchantsTable.callbackSecret, callbackSecretUpdatedAt: merchantsTable.callbackSecretUpdatedAt })
    .from(merchantsTable).where(eq(merchantsTable.id, id)).limit(1);
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }
  const secret = merchant.callbackSecret;
  res.json({
    isSet: !!secret,
    secretPrefix: secret ? secret.slice(0, 8) + "..." : null,
    lastRotatedAt: merchant.callbackSecretUpdatedAt?.toISOString() ?? null,
  });
});

// DELETE /api/merchants/:id/callback-secret  (admin only — force-reset/clear)
router.delete("/:id/callback-secret", requireAdmin, async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const admin = (req as any).user;
  const [merchant] = await db
    .update(merchantsTable)
    .set({ callbackSecret: null, callbackSecretUpdatedAt: null, updatedAt: new Date() })
    .where(eq(merchantsTable.id, id))
    .returning();
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }
  await db.insert(auditLogsTable).values({
    adminId: admin.id,
    adminEmail: admin.email,
    action: "callback_secret_reset",
    targetType: "merchant",
    targetId: merchant.id,
    details: JSON.stringify({ businessName: merchant.businessName, email: merchant.email }),
    ipAddress: req.ip ?? null,
  });
  req.log.info({ adminId: admin.id, merchantId: id }, "Admin force-reset callback secret");
  sendCallbackSecretResetEmail({
    to: merchant.email,
    businessName: merchant.businessName,
    adminEmail: admin.email,
    resetAt: new Date(),
  }).catch((err) => req.log.error({ err, merchantId: id }, "Failed to send callback secret reset email"));
  res.json({ isSet: false, secretPrefix: null, lastRotatedAt: null });
});

// PATCH /api/merchants/:id/callback-window  (admin only)
router.patch("/:id/callback-window", requireAdmin, async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const admin = (req as any).user;
  const { windowSeconds } = req.body as { windowSeconds?: number | null };

  if (windowSeconds !== null && windowSeconds !== undefined) {
    if (!Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > 86400) {
      res.status(400).json({ error: "windowSeconds must be an integer between 1 and 86400, or null to reset to default" });
      return;
    }
  }

  const [merchant] = await db
    .update(merchantsTable)
    .set({ callbackTimestampWindowSeconds: windowSeconds ?? null, updatedAt: new Date() })
    .where(eq(merchantsTable.id, id))
    .returning();
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }

  await db.insert(auditLogsTable).values({
    adminId: admin.id,
    adminEmail: admin.email,
    action: "callback_window_updated",
    targetType: "merchant",
    targetId: merchant.id,
    details: JSON.stringify({ businessName: merchant.businessName, email: merchant.email, callbackTimestampWindowSeconds: merchant.callbackTimestampWindowSeconds }),
    ipAddress: req.ip ?? null,
  });
  req.log.info({ adminId: admin.id, merchantId: id, windowSeconds: merchant.callbackTimestampWindowSeconds }, "Admin updated callback timestamp window");
  res.json(serializeMerchant(merchant));
});

// GET /api/merchants/:id/webhook-config  (admin only)
router.get("/:id/webhook-config", requireAdmin, async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const [globalConfig, webhook] = await Promise.all([
    loadWebhookRetryConfig(),
    db.select().from(webhooksTable).where(eq(webhooksTable.merchantId, id)).then(r => r[0]),
  ]);
  if (!webhook) { res.status(404).json({ error: "Webhook config not found for this merchant" }); return; }
  res.json({ ...webhook, globalMaxRetries: globalConfig.maxAttempts - 1 });
});

// PATCH /api/merchants/:id/email-preferences  (admin only)
router.patch("/:id/email-preferences", requireAdmin, async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const admin = (req as any).user;

  const allowed = [
    "loginAlertEmails",
    "signatureFailureAlertEmails",
    "webhookFailureEmails",
    "apiKeyGeneratedEmails",
    "apiKeyRevokedEmails",
    "reportScheduleChangedEmails",
    "settlementStateChangedEmails",
    "planExpiryAlertEmails",
  ] as const;

  const body = req.body as Record<string, unknown>;
  const update: Partial<Record<typeof allowed[number], boolean>> = {};
  for (const field of allowed) {
    if (field in body) {
      if (typeof body[field] !== "boolean") {
        res.status(400).json({ error: `Field '${field}' must be a boolean` });
        return;
      }
      update[field] = body[field] as boolean;
    }
  }

  if (Object.keys(update).length === 0) {
    res.status(400).json({ error: "No valid fields provided" });
    return;
  }

  const [merchant] = await db
    .select({ id: merchantsTable.id, businessName: merchantsTable.businessName })
    .from(merchantsTable)
    .where(eq(merchantsTable.id, id));
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }

  const [updatedUser] = await db
    .update(usersTable)
    .set(update)
    .where(eq(usersTable.merchantId, id))
    .returning({
      loginAlertEmails: usersTable.loginAlertEmails,
      signatureFailureAlertEmails: usersTable.signatureFailureAlertEmails,
      webhookFailureEmails: usersTable.webhookFailureEmails,
      apiKeyGeneratedEmails: usersTable.apiKeyGeneratedEmails,
      apiKeyRevokedEmails: usersTable.apiKeyRevokedEmails,
      reportScheduleChangedEmails: usersTable.reportScheduleChangedEmails,
      settlementStateChangedEmails: usersTable.settlementStateChangedEmails,
      planExpiryAlertEmails: usersTable.planExpiryAlertEmails,
    });

  if (!updatedUser) { res.status(404).json({ error: "Merchant user account not found" }); return; }

  await db.insert(auditLogsTable).values({
    adminId: admin.id,
    adminEmail: admin.email,
    action: "merchant_email_preferences_updated",
    targetType: "merchant",
    targetId: id,
    details: JSON.stringify({ businessName: merchant.businessName, changes: update }),
    ipAddress: req.ip ?? null,
  });

  req.log.info({ adminId: admin.id, merchantId: id, changes: update }, "Admin updated merchant email preferences");
  res.json(updatedUser);
});

// PATCH /api/merchants/:id/webhook-max-retries  (admin only)
router.patch("/:id/webhook-max-retries", requireAdmin, async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const admin = (req as any).user;
  const { maxRetries } = req.body as { maxRetries?: number };

  if (!Number.isInteger(maxRetries) || (maxRetries as number) < 1 || (maxRetries as number) > 10) {
    res.status(400).json({ error: "maxRetries must be an integer between 1 and 10" });
    return;
  }

  const globalConfig = await loadWebhookRetryConfig();
  const globalMaxRetries = globalConfig.maxAttempts - 1;
  if ((maxRetries as number) > globalMaxRetries) {
    res.status(422).json({ error: `maxRetries cannot exceed the global cap of ${globalMaxRetries}` });
    return;
  }

  const [merchant] = await db
    .select({ id: merchantsTable.id, businessName: merchantsTable.businessName, email: merchantsTable.email })
    .from(merchantsTable)
    .where(eq(merchantsTable.id, id));
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }

  const [webhook] = await db
    .update(webhooksTable)
    .set({ maxRetries, updatedAt: new Date() })
    .where(eq(webhooksTable.merchantId, id))
    .returning();
  if (!webhook) { res.status(404).json({ error: "Webhook config not found for this merchant" }); return; }

  await db.insert(auditLogsTable).values({
    adminId: admin.id,
    adminEmail: admin.email,
    action: "webhook_max_retries_updated",
    targetType: "merchant",
    targetId: merchant.id,
    details: JSON.stringify({ businessName: merchant.businessName, email: merchant.email, maxRetries }),
    ipAddress: req.ip ?? null,
  });
  req.log.info({ adminId: admin.id, merchantId: id, maxRetries }, "Admin updated webhook max retries");
  res.json(webhook);
});

const KYC_REQUIRED_DOC_TYPES = ["pan", "gst", "bank_details", "business_proof"];

async function checkKycApproved(merchantId: number): Promise<{ passed: boolean; missing: string[] }> {
  const docs = await db
    .select({ docType: merchantKycTable.docType, status: merchantKycTable.status })
    .from(merchantKycTable)
    .where(eq(merchantKycTable.merchantId, merchantId));
  const missing = KYC_REQUIRED_DOC_TYPES.filter(
    dt => !docs.some(d => d.docType === dt && d.status === "approved")
  );
  return { passed: missing.length === 0, missing };
}

// POST /api/merchants/:id/approve
router.post("/:id/approve", requireAdmin, requirePermission(PERMISSIONS.ADMIN_MERCHANTS), async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const admin = (req as any).user;

  try {
    const [existing] = await db.select().from(merchantsTable).where(eq(merchantsTable.id, id)).limit(1);
    if (!existing) { res.status(404).json({ error: "Merchant not found" }); return; }

    const kyc = await checkKycApproved(id);
    if (!kyc.passed) {
      req.log.warn({ adminId: admin.id, merchantId: id, missingDocTypes: kyc.missing }, "Merchant approve blocked — KYC incomplete");
      res.status(422).json({
        error: "KYC verification incomplete. All required documents must be approved before the merchant can be activated.",
        missingDocTypes: kyc.missing,
      });
      return;
    }

    const [merchant] = await db.update(merchantsTable)
      .set({ status: "approved", verificationStatus: "approved", rejectionReason: null })
      .where(eq(merchantsTable.id, id)).returning();
    if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }

    await db.update(usersTable).set({ isActive: true }).where(eq(usersTable.email, merchant.email));

    await db.insert(auditLogsTable).values({
      adminId: admin.id,
      adminEmail: admin.email,
      action: "merchant_approved",
      targetType: "merchant",
      targetId: merchant.id,
      details: JSON.stringify({ businessName: merchant.businessName, email: merchant.email }),
      ipAddress: req.ip ?? null,
    });
    res.json(serializeMerchant(merchant));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    req.log.error({ adminId: admin?.id, merchantId: id, reason }, "Merchant approve failed");
    res.status(500).json({ error: "Failed to approve merchant. Please try again or check server logs." });
  }
});

// GET /api/merchants/:id/kyc-check
// Returns which required KYC documents are missing or unapproved. Admin only.
router.get("/:id/kyc-check", requireAdmin, async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const [existing] = await db.select({ id: merchantsTable.id }).from(merchantsTable).where(eq(merchantsTable.id, id)).limit(1);
  if (!existing) { res.status(404).json({ error: "Merchant not found" }); return; }
  const kyc = await checkKycApproved(id);
  res.json({ passed: kyc.passed, missing: kyc.missing });
});

// POST /api/merchants/:id/force-approve
// Super Admin only — bypasses KYC validation gate and approves the merchant.
// Records override reason, missing KYC docs, and full audit trail.
router.post("/:id/force-approve", requireAdmin, requirePermission(PERMISSIONS.ADMIN_MERCHANTS), async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const admin = (req as any).user;

  if (!admin.isSuperAdmin) {
    res.status(403).json({ error: "Only Super Admin can force-approve merchants." });
    return;
  }

  const { overrideReason } = req.body as { overrideReason?: string };
  if (!overrideReason || overrideReason.trim().length < 10) {
    res.status(422).json({ error: "overrideReason is required and must be at least 10 characters." });
    return;
  }

  try {
    const [existing] = await db.select().from(merchantsTable).where(eq(merchantsTable.id, id)).limit(1);
    if (!existing) { res.status(404).json({ error: "Merchant not found" }); return; }

    const kyc = await checkKycApproved(id);

    const now = new Date();
    const [merchant] = await db.update(merchantsTable)
      .set({
        status: "approved",
        verificationStatus: "approved",
        rejectionReason: null,
        forceApprovedAt: now,
        forceApprovedByAdminId: admin.id,
        forceApprovedByEmail: admin.email,
        forceApproveReason: overrideReason.trim(),
        forceApproveKycStatus: JSON.stringify(kyc.missing),
      })
      .where(eq(merchantsTable.id, id))
      .returning();
    if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }

    await db.update(usersTable).set({ isActive: true }).where(eq(usersTable.email, merchant.email));

    await db.insert(auditLogsTable).values({
      adminId: admin.id,
      adminEmail: admin.email,
      action: "merchant_force_approved",
      targetType: "merchant",
      targetId: merchant.id,
      details: JSON.stringify({
        businessName: merchant.businessName,
        email: merchant.email,
        overrideReason: overrideReason.trim(),
        missingKycDocTypes: kyc.missing,
        kycWasPassed: kyc.passed,
      }),
      ipAddress: req.ip ?? null,
    });

    req.log.info({ adminId: admin.id, merchantId: id, missingKyc: kyc.missing, kycPassed: kyc.passed }, "Super Admin force-approved merchant");
    res.json(serializeMerchant(merchant));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    req.log.error({ adminId: admin?.id, merchantId: id, reason }, "Merchant force-approve failed");
    res.status(500).json({ error: "Failed to force-approve merchant. Please try again or check server logs." });
  }
});

// POST /api/merchants/:id/suspend
router.post("/:id/suspend", requireAdmin, requirePermission(PERMISSIONS.ADMIN_MERCHANTS), async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const [merchant] = await db
    .update(merchantsTable)
    .set({ status: "suspended" })
    .where(eq(merchantsTable.id, id))
    .returning();
  if (!merchant) {
    res.status(404).json({ error: "Merchant not found" });
    return;
  }
  res.json({
    ...merchant,
    totalDeposits: Number(merchant.totalDeposits),
    totalWithdrawals: Number(merchant.totalWithdrawals),
    balance: Number(merchant.balance),
  });
});

// POST /api/merchants/:id/unsuspend
router.post("/:id/unsuspend", requireAdmin, requirePermission(PERMISSIONS.ADMIN_MERCHANTS), async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const [merchant] = await db
    .update(merchantsTable)
    .set({ status: "approved" })
    .where(eq(merchantsTable.id, id))
    .returning();
  if (!merchant) {
    res.status(404).json({ error: "Merchant not found" });
    return;
  }
  res.json({
    ...merchant,
    totalDeposits: Number(merchant.totalDeposits),
    totalWithdrawals: Number(merchant.totalWithdrawals),
    balance: Number(merchant.balance),
  });
});

// POST /api/merchants/bulk-cleanup-inactive
// Super Admin only: safely archives/suspends zero-balance dummy, dormant, and
// test merchants outside `keepMerchantIds`, and records documented demo accounts
// in `demo_account_removals` so they are never recreated on restart.
// Preserves financial/audit FK integrity (never hard-deletes ledger rows) and
// automatically skips non-demo accounts that hold any positive balance.
router.post("/bulk-cleanup-inactive", requireAdmin, requireSuperAdmin, async (req, res, next) => {
  try {
    const admin = (req as any).user;
    const body = (req.body ?? {}) as {
      keepMerchantIds?: unknown;
      dryRun?: boolean;
      confirm?: string;
    };

    const keepIds = Array.isArray(body.keepMerchantIds)
      ? Array.from(
          new Set(
            body.keepMerchantIds
              .map((v) => Number(v))
              .filter((n) => Number.isInteger(n) && n > 0),
          ),
        )
      : [];

    if (keepIds.length === 0) {
      res.status(400).json({ error: "Provide at least one active merchant ID in keepMerchantIds to preserve." });
      return;
    }

    const dryRun = body.dryRun !== false;
    if (!dryRun && body.confirm !== "CLEAN_INACTIVE_MERCHANTS") {
      res.status(400).json({ error: 'Confirmation required: send { dryRun: false, confirm: "CLEAN_INACTIVE_MERCHANTS" }.' });
      return;
    }

    const allMerchants = await db.select().from(merchantsTable);
    const keepSet = new Set(keepIds);
    const wallets = await db.select().from(merchantWalletsTable);
    const walletByMerchant = new Map(wallets.map((w) => [w.merchantId, w]));
    const demoRemovalMap = await getDemoRemovalMap(allMerchants.map((m) => m.email));

    const kept: Array<{ id: number; businessName: string; email: string; status: string }> = [];
    const toArchive: Array<{ id: number; businessName: string; email: string; status: string; isDemo: boolean }> = [];
    const alreadySuspended: Array<{ id: number; businessName: string; email: string }> = [];
    const skippedWithBalance: Array<{ id: number; businessName: string; email: string; balance: number; availableBalance: number; holdBalance: number }> = [];

    for (const m of allMerchants) {
      if (keepSet.has(m.id)) {
        kept.push({ id: m.id, businessName: m.businessName, email: m.email, status: m.status });
        continue;
      }

      const isDemo = DEMO_MERCHANT_EMAILS.includes(m.email);
      const needsDemoRemoval = isDemo && !demoRemovalMap.has(m.email);

      if (m.status === "suspended" && !needsDemoRemoval) {
        alreadySuspended.push({ id: m.id, businessName: m.businessName, email: m.email });
        continue;
      }

      const w = walletByMerchant.get(m.id);
      const legacyBalance = Number(m.balance ?? 0);
      const availBal = Number(w?.availableBalance ?? 0);
      const holdBal = Number(w?.holdBalance ?? 0);

      if (!isDemo && (legacyBalance > 0 || availBal > 0 || holdBal > 0)) {
        skippedWithBalance.push({
          id: m.id,
          businessName: m.businessName,
          email: m.email,
          balance: legacyBalance,
          availableBalance: availBal,
          holdBalance: holdBal,
        });
        continue;
      }

      toArchive.push({
        id: m.id,
        businessName: m.businessName,
        email: m.email,
        status: m.status,
        isDemo,
      });
    }

    if (dryRun) {
      res.json({
        dryRun: true,
        kept,
        toArchive,
        alreadySuspendedCount: alreadySuspended.length,
        skippedWithBalance,
      });
      return;
    }

    const archiveIds = toArchive.map((m) => m.id);
    const archiveEmails = toArchive.map((m) => m.email);
    const demoToRecord = toArchive.filter((m) => m.isDemo && !demoRemovalMap.has(m.email));

    for (const dm of demoToRecord) {
      await db
        .insert(demoAccountRemovalsTable)
        .values({
          email: dm.email,
          removedByAdminId: admin.id,
          removedByEmail: admin.email,
        })
        .onConflictDoNothing();
    }

    if (archiveEmails.length > 0) {
      await db.update(usersTable).set({ isActive: false }).where(inArray(usersTable.email, archiveEmails));
    }
    if (archiveIds.length > 0) {
      await db
        .update(merchantsTable)
        .set({ status: "suspended" })
        .where(inArray(merchantsTable.id, archiveIds));
    }

    await db.insert(auditLogsTable).values({
      adminId: admin.id,
      adminEmail: admin.email,
      action: "bulk_cleanup_inactive_merchants",
      targetType: "merchant",
      targetId: null,
      details: JSON.stringify({
        keepMerchantIds: keepIds,
        archivedCount: archiveIds.length,
        archivedIds: archiveIds,
        demoRemovedEmails: demoToRecord.map((d) => d.email),
        skippedWithBalanceIds: skippedWithBalance.map((s) => s.id),
      }),
      ipAddress: req.ip ?? null,
    });

    res.json({
      dryRun: false,
      kept,
      archivedCount: archiveIds.length,
      archived: toArchive,
      demoRemovedCount: demoToRecord.length,
      skippedWithBalance,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/merchants/:id/remove-demo-account
// Permanently deactivates a documented demo merchant account from the admin
// portal — the DB-backed replacement for manually setting
// SEED_EXCLUDE_DEMO_EMAILS + deleting rows via SQL. The removal is recorded
// in demo_account_removals so seed.ts will never recreate/reactivate it,
// surviving server restarts with no shell/DB access required.
router.post("/:id/remove-demo-account", requireAdmin, async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const admin = (req as any).user;

  const [merchant] = await db.select().from(merchantsTable).where(eq(merchantsTable.id, id)).limit(1);
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }

  if (!DEMO_MERCHANT_EMAILS.includes(merchant.email)) {
    res.status(400).json({ error: "Only documented demo merchant accounts can be removed here" });
    return;
  }

  const [existing] = await db.select().from(demoAccountRemovalsTable).where(eq(demoAccountRemovalsTable.email, merchant.email)).limit(1);
  if (existing) {
    res.status(400).json({ error: "This demo account has already been removed" });
    return;
  }

  await db.insert(demoAccountRemovalsTable).values({
    email: merchant.email,
    removedByAdminId: admin.id,
    removedByEmail: admin.email,
  });

  await db.update(usersTable).set({ isActive: false }).where(eq(usersTable.email, merchant.email));
  const [updatedMerchant] = await db.update(merchantsTable)
    .set({ status: "suspended" })
    .where(eq(merchantsTable.id, id))
    .returning();

  await db.insert(auditLogsTable).values({
    adminId: admin.id,
    adminEmail: admin.email,
    action: "demo_account_removed",
    targetType: "merchant",
    targetId: merchant.id,
    details: JSON.stringify({ businessName: merchant.businessName, email: merchant.email }),
    ipAddress: req.ip ?? null,
  });

  res.json({
    ...serializeMerchant(updatedMerchant),
    isDemoAccount: true,
    demoRemovedAt: new Date().toISOString(),
  });
});

// POST /api/merchants/:id/reject
router.post("/:id/reject", requireAdmin, requirePermission(PERMISSIONS.ADMIN_MERCHANTS), async (req, res) => {
  const id = parseInt(req.params['id'] as string);
  const admin = (req as any).user;
  const { reason } = req.body;
  if (!reason) { res.status(400).json({ error: "Rejection reason required" }); return; }
  const [merchant] = await db.update(merchantsTable)
    .set({ status: "rejected", rejectionReason: reason })
    .where(eq(merchantsTable.id, id)).returning();
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }
  await db.insert(auditLogsTable).values({
    adminId: admin.id,
    adminEmail: admin.email,
    action: "merchant_rejected",
    targetType: "merchant",
    targetId: merchant.id,
    details: JSON.stringify({ businessName: merchant.businessName, email: merchant.email, reason }),
    ipAddress: req.ip ?? null,
  });
  sendRejectionEmail({ to: merchant.email, businessName: merchant.businessName, reason }).catch(() => {});
  res.json(serializeMerchant(merchant));
});

// GET /api/merchants/:id/plan
router.get("/:id/plan", requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id as string);
  const rows = await db.select({ mp: merchantPlansTable, plan: plansTable })
    .from(merchantPlansTable)
    .leftJoin(plansTable, eq(merchantPlansTable.planId, plansTable.id))
    .where(eq(merchantPlansTable.merchantId, id)).limit(1);
  if (rows.length === 0 || !rows[0].plan) { res.status(404).json({ error: "No plan assigned" }); return; }
  res.json(buildPlanResponse(rows[0].mp, rows[0].plan!));
});

// GET /api/merchants/:id/plan/usage
router.get("/:id/plan/usage", requireAdmin, async (req, res) => {
  const id = parseInt(req.params["id"] as string);
  const usage = await getMerchantPlanUsage(id);
  if (!usage) { res.status(404).json({ error: "No plan assigned" }); return; }
  res.json(usage);
});

// GET /api/merchants/:id/plan/history
router.get("/:id/plan/history", requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id as string);
  const rows = await db
    .select({ h: planHistoryTable, toPlan: { id: plansTable.id, name: plansTable.name } })
    .from(planHistoryTable)
    .leftJoin(plansTable, eq(planHistoryTable.toPlanId, plansTable.id))
    .where(eq(planHistoryTable.merchantId, id))
    .orderBy(desc(planHistoryTable.createdAt)).limit(50);
  res.json(rows.map(r => ({ ...r.h, toPlanName: r.toPlan?.name ?? null, createdAt: r.h.createdAt.toISOString(), expiresAt: r.h.expiresAt?.toISOString() ?? null })));
});

// POST /api/merchants/bulk-reject
router.post("/bulk-reject", requireAdmin, requirePermission(PERMISSIONS.ADMIN_MERCHANTS), async (req, res) => {
  const user = (req as any).user;
  const { merchantIds, reason } = req.body;
  if (!Array.isArray(merchantIds) || merchantIds.length === 0) {
    res.status(400).json({ error: "merchantIds[] required" });
    return;
  }
  if (!reason || typeof reason !== "string" || !reason.trim()) {
    res.status(400).json({ error: "reason is required" });
    return;
  }

  let updated = 0;
  let failed = 0;

  const emailQueue: { to: string; businessName: string; reason: string }[] = [];

  for (const merchantId of merchantIds as number[]) {
    try {
      const [merchant] = await db.update(merchantsTable)
        .set({ status: "rejected", rejectionReason: reason.trim() })
        .where(eq(merchantsTable.id, merchantId))
        .returning();
      if (!merchant) { failed++; continue; }
      await db.insert(auditLogsTable).values({
        adminId: user.id, adminEmail: user.email, action: "merchant_rejected",
        targetType: "merchant", targetId: merchantId,
        details: JSON.stringify({ reason: reason.trim(), bulk: true }),
        ipAddress: (req as any).ip ?? null,
      });
      emailQueue.push({ to: merchant.email, businessName: merchant.businessName, reason: reason.trim() });
      updated++;
    } catch {
      failed++;
    }
  }

  for (const mail of emailQueue) {
    sendRejectionEmail(mail).catch(() => {});
  }

  res.json({ updated, failed });
});

// POST /api/merchants/bulk-approve
router.post("/bulk-approve", requireAdmin, requirePermission(PERMISSIONS.ADMIN_MERCHANTS), async (req, res) => {
  const user = (req as any).user;
  const { merchantIds } = req.body;
  if (!Array.isArray(merchantIds) || merchantIds.length === 0) {
    res.status(400).json({ error: "merchantIds[] required" });
    return;
  }

  let updated = 0;
  let failed = 0;
  const results: { id: number; name: string; success: boolean; reason: string | null }[] = [];

  for (const merchantId of merchantIds as number[]) {
    const [existing] = await db.select({ id: merchantsTable.id, businessName: merchantsTable.businessName, status: merchantsTable.status })
      .from(merchantsTable).where(eq(merchantsTable.id, merchantId)).limit(1);
    const name = existing?.businessName ?? `Merchant #${merchantId}`;
    try {
      if (!existing) {
        results.push({ id: merchantId, name, success: false, reason: "Not found" });
        failed++;
        continue;
      }
      if (existing.status === "approved") {
        results.push({ id: merchantId, name, success: false, reason: "Already approved" });
        failed++;
        continue;
      }
      const kyc = await checkKycApproved(merchantId);
      if (!kyc.passed) {
        results.push({ id: merchantId, name, success: false, reason: `KYC incomplete: missing approved docs for ${kyc.missing.join(", ")}` });
        failed++;
        continue;
      }
      await db.update(merchantsTable)
        .set({ status: "approved", rejectionReason: null })
        .where(eq(merchantsTable.id, merchantId));
      await db.insert(auditLogsTable).values({
        adminId: user.id, adminEmail: user.email, action: "merchant_approved",
        targetType: "merchant", targetId: merchantId,
        details: JSON.stringify({ bulk: true }),
        ipAddress: (req as any).ip ?? null,
      });
      results.push({ id: merchantId, name, success: true, reason: null });
      updated++;
    } catch {
      results.push({ id: merchantId, name, success: false, reason: "Unexpected error" });
      failed++;
    }
  }

  await db.insert(auditLogsTable).values({
    adminId: user.id, adminEmail: user.email, action: "bulk_approve",
    targetType: "merchant", targetId: null,
    details: JSON.stringify({ merchantIds, count: updated, failed, results }),
    ipAddress: (req as any).ip ?? null,
  });

  res.json({ updated, failed, results });
});

// POST /api/merchants/bulk-suspend
router.post("/bulk-suspend", requireAdmin, requirePermission(PERMISSIONS.ADMIN_MERCHANTS), async (req, res) => {
  const user = (req as any).user;
  const { merchantIds, action } = req.body;
  if (!Array.isArray(merchantIds) || merchantIds.length === 0 || !["suspend", "reinstate"].includes(action)) {
    res.status(400).json({ error: "merchantIds[] and action (suspend|reinstate) required" });
    return;
  }

  const newStatus = action === "suspend" ? "suspended" : "approved";
  let updated = 0;
  let failed = 0;
  const results: { id: number; name: string; success: boolean; reason: string | null }[] = [];

  for (const merchantId of merchantIds as number[]) {
    const [existing] = await db.select({ id: merchantsTable.id, businessName: merchantsTable.businessName, status: merchantsTable.status })
      .from(merchantsTable).where(eq(merchantsTable.id, merchantId)).limit(1);
    const name = existing?.businessName ?? `Merchant #${merchantId}`;
    try {
      if (!existing) {
        results.push({ id: merchantId, name, success: false, reason: "Not found" });
        failed++;
        continue;
      }
      if (existing.status === newStatus) {
        const alreadyMsg = action === "suspend" ? "Already suspended" : "Already active";
        results.push({ id: merchantId, name, success: false, reason: alreadyMsg });
        failed++;
        continue;
      }
      await db.update(merchantsTable).set({ status: newStatus }).where(eq(merchantsTable.id, merchantId));
      await db.insert(auditLogsTable).values({
        adminId: user.id, adminEmail: user.email,
        action: action === "suspend" ? "merchant_suspended" : "merchant_reinstated",
        targetType: "merchant", targetId: merchantId,
        details: JSON.stringify({ bulk: true }),
        ipAddress: (req as any).ip ?? null,
      });
      results.push({ id: merchantId, name, success: true, reason: null });
      updated++;
    } catch {
      results.push({ id: merchantId, name, success: false, reason: "Unexpected error" });
      failed++;
    }
  }

  await db.insert(auditLogsTable).values({
    adminId: user.id, adminEmail: user.email,
    action: action === "suspend" ? "bulk_suspend" : "bulk_reinstate",
    targetType: "merchant", targetId: null,
    details: JSON.stringify({ merchantIds, count: updated, failed, results }),
    ipAddress: (req as any).ip ?? null,
  });

  res.json({ updated, failed, results });
});

// POST /api/merchants/bulk-assign-plan
router.post("/bulk-assign-plan", requireAdmin, async (req, res) => {
  const user = (req as any).user;
  const { merchantIds, planId, expiresAt, notes } = req.body;
  if (!planId || !Array.isArray(merchantIds) || merchantIds.length === 0) {
    res.status(400).json({ error: "planId and merchantIds[] required" });
    return;
  }

  const [plan] = await db.select().from(plansTable).where(eq(plansTable.id, planId)).limit(1);
  if (!plan) { res.status(404).json({ error: "Plan not found" }); return; }

  const expiresAtDate = expiresAt ? new Date(expiresAt) : null;
  let updated = 0;
  let failed = 0;
  const results: { id: number; name: string; success: boolean; reason: string | null; previousPlanId: number | null }[] = [];

  for (const merchantId of merchantIds as number[]) {
    const [merchantRow] = await db.select({ id: merchantsTable.id, businessName: merchantsTable.businessName })
      .from(merchantsTable).where(eq(merchantsTable.id, merchantId)).limit(1);
    const name = merchantRow?.businessName ?? `Merchant #${merchantId}`;
    try {
      if (!merchantRow) {
        results.push({ id: merchantId, name, success: false, reason: "Not found", previousPlanId: null });
        failed++;
        continue;
      }
      const existing = await db.select().from(merchantPlansTable).where(eq(merchantPlansTable.merchantId, merchantId)).limit(1);
      const fromPlanId = existing.length > 0 ? existing[0].planId : null;
      const updateSet: Record<string, unknown> = { planId, assignedBy: user.id, notes: notes ?? null, status: "active" };
      if (expiresAtDate) updateSet.expiresAt = expiresAtDate;

      if (existing.length > 0) {
        await db.update(merchantPlansTable).set(updateSet).where(eq(merchantPlansTable.merchantId, merchantId));
      } else {
        await db.insert(merchantPlansTable).values({
          merchantId, planId, assignedBy: user.id,
          expiresAt: expiresAtDate ?? undefined, notes: notes ?? null,
        });
      }

      const action = fromPlanId === null ? "assigned" : fromPlanId === planId ? "renewed" : planId > fromPlanId ? "upgraded" : "downgraded";
      await logPlanHistory({ merchantId, fromPlanId, toPlanId: planId, action, adminId: user.id, adminEmail: user.email, notes });
      await db.insert(auditLogsTable).values({
        adminId: user.id, adminEmail: user.email, action: `plan_${action}`,
        targetType: "merchant", targetId: merchantId,
        details: JSON.stringify({ planName: plan.name, fromPlanId, toPlanId: planId, bulk: true }),
        ipAddress: (req as any).ip ?? null,
      });
      results.push({ id: merchantId, name, success: true, reason: null, previousPlanId: fromPlanId });
      updated++;
    } catch {
      results.push({ id: merchantId, name, success: false, reason: "Unexpected error", previousPlanId: null });
      failed++;
    }
  }

  await db.insert(auditLogsTable).values({
    adminId: user.id, adminEmail: user.email, action: "bulk_assign_plan",
    targetType: "merchant", targetId: null,
    details: JSON.stringify({ merchantIds, planId, planName: plan.name, count: updated, failed, results }),
    ipAddress: (req as any).ip ?? null,
  });

  res.json({ updated, failed, results });
});

// POST /api/merchants/bulk-unassign-plan
router.post("/bulk-unassign-plan", requireAdmin, async (req, res) => {
  const user = (req as any).user;
  const { merchantIds } = req.body;
  if (!Array.isArray(merchantIds) || merchantIds.length === 0) {
    res.status(400).json({ error: "merchantIds[] required" });
    return;
  }

  let updated = 0;
  let failed = 0;
  const results: { id: number; name: string; success: boolean; reason: string | null; previousPlanId: number | null }[] = [];

  for (const merchantId of merchantIds as number[]) {
    const [merchantRow] = await db.select({ id: merchantsTable.id, businessName: merchantsTable.businessName })
      .from(merchantsTable).where(eq(merchantsTable.id, merchantId)).limit(1);
    const name = merchantRow?.businessName ?? `Merchant #${merchantId}`;
    try {
      if (!merchantRow) {
        results.push({ id: merchantId, name, success: false, reason: "Not found", previousPlanId: null });
        failed++;
        continue;
      }
      const [existing] = await db.select().from(merchantPlansTable).where(eq(merchantPlansTable.merchantId, merchantId)).limit(1);
      if (!existing) {
        results.push({ id: merchantId, name, success: false, reason: "No plan assigned", previousPlanId: null });
        failed++;
        continue;
      }
      const previousPlanId = existing.planId;
      await db.delete(merchantPlansTable).where(eq(merchantPlansTable.merchantId, merchantId));
      await logPlanHistory({ merchantId, fromPlanId: previousPlanId, toPlanId: null, action: "removed", adminId: user.id, adminEmail: user.email });
      await db.insert(auditLogsTable).values({
        adminId: user.id, adminEmail: user.email, action: "plan_removed",
        targetType: "merchant", targetId: merchantId,
        details: JSON.stringify({ fromPlanId: previousPlanId, bulk: true }),
        ipAddress: (req as any).ip ?? null,
      });
      results.push({ id: merchantId, name, success: true, reason: null, previousPlanId });
      updated++;
    } catch {
      results.push({ id: merchantId, name, success: false, reason: "Unexpected error", previousPlanId: null });
      failed++;
    }
  }

  await db.insert(auditLogsTable).values({
    adminId: user.id, adminEmail: user.email, action: "bulk_unassign_plan",
    targetType: "merchant", targetId: null,
    details: JSON.stringify({ merchantIds, count: updated, failed }),
    ipAddress: (req as any).ip ?? null,
  });

  res.json({ updated, failed, results });
});

// POST /api/merchants/:id/assign-plan
router.post("/:id/assign-plan", requireAdmin, async (req, res) => {
  const user = (req as any).user;
  const id = parseInt(req.params.id as string);
  const { planId, expiresAt, notes, scheduledRenewalAt } = req.body;
  if (!planId) { res.status(400).json({ error: "planId required" }); return; }

  const [plan] = await db.select().from(plansTable).where(eq(plansTable.id, planId)).limit(1);
  if (!plan) { res.status(404).json({ error: "Plan not found" }); return; }
  const [merchant] = await db.select().from(merchantsTable).where(eq(merchantsTable.id, id)).limit(1);
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }

  const existing = await db.select().from(merchantPlansTable).where(eq(merchantPlansTable.merchantId, id)).limit(1);
  const fromPlanId = existing.length > 0 ? existing[0].planId : null;
  const expiresAtDate = expiresAt ? new Date(expiresAt) : null;
  const scheduledRenewalAtDate = scheduledRenewalAt ? new Date(scheduledRenewalAt) : null;
  const updateSet: Record<string, unknown> = { planId, assignedBy: user.id, notes: notes ?? null, status: "active", scheduledRenewalAt: scheduledRenewalAtDate };
  if (expiresAtDate) updateSet.expiresAt = expiresAtDate;

  let result;
  if (existing.length > 0) {
    [result] = await db.update(merchantPlansTable).set(updateSet).where(eq(merchantPlansTable.merchantId, id)).returning();
  } else {
    [result] = await db.insert(merchantPlansTable).values({
      merchantId: id, planId, assignedBy: user.id,
      expiresAt: expiresAtDate ?? undefined, notes: notes ?? null,
      scheduledRenewalAt: scheduledRenewalAtDate ?? undefined,
    }).returning();
  }

  const action = fromPlanId === null ? "assigned" : fromPlanId === planId ? "renewed" : planId > fromPlanId ? "upgraded" : "downgraded";
  await logPlanHistory({ merchantId: id, fromPlanId, toPlanId: planId, action, adminId: user.id, adminEmail: user.email, notes, expiresAt: expiresAtDate });
  await db.insert(auditLogsTable).values({
    adminId: user.id, adminEmail: user.email, action: `plan_${action}`,
    targetType: "merchant", targetId: id,
    details: JSON.stringify({ planName: plan.name, fromPlanId, toPlanId: planId, scheduledRenewalAt: scheduledRenewalAtDate?.toISOString() ?? null }),
    ipAddress: (req as any).ip ?? null,
  });

  void notifyMerchantOfPlanChange({
    merchantId: id,
    merchantEmail: merchant.email,
    businessName: merchant.businessName,
    planName: plan.name,
    action: "assigned",
    expiresAt: result.expiresAt?.toISOString() ?? null,
    notes: notes ?? null,
  });

  res.json({ ...result, planName: plan.name, expiresAt: result.expiresAt ?? null, scheduledRenewalAt: result.scheduledRenewalAt?.toISOString() ?? null });
});

// POST /api/merchants/:id/plan/upgrade
router.post("/:id/plan/upgrade", requireAdmin, async (req, res) => {
  const user = (req as any).user;
  const id = parseInt(req.params.id as string);
  const { planId, expiresAt, notes } = req.body;
  if (!planId) { res.status(400).json({ error: "planId required" }); return; }

  const [plan] = await db.select().from(plansTable).where(eq(plansTable.id, planId)).limit(1);
  if (!plan) { res.status(404).json({ error: "Plan not found" }); return; }
  const [merchant] = await db.select().from(merchantsTable).where(eq(merchantsTable.id, id)).limit(1);
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }
  const existing = await db.select().from(merchantPlansTable).where(eq(merchantPlansTable.merchantId, id)).limit(1);
  const fromPlanId = existing.length > 0 ? existing[0].planId : null;
  const expiresAtDate = expiresAt ? new Date(expiresAt) : null;
  const set: Record<string, unknown> = { planId, assignedBy: user.id, notes: notes ?? null, status: "active" };
  if (expiresAtDate) set.expiresAt = expiresAtDate;

  let result;
  if (existing.length > 0) {
    [result] = await db.update(merchantPlansTable).set(set).where(eq(merchantPlansTable.merchantId, id)).returning();
  } else {
    [result] = await db.insert(merchantPlansTable).values({ merchantId: id, planId, assignedBy: user.id, expiresAt: expiresAtDate ?? undefined }).returning();
  }
  const [fromPlan] = fromPlanId ? await db.select({ name: plansTable.name }).from(plansTable).where(eq(plansTable.id, fromPlanId)).limit(1) : [];
  await logPlanHistory({ merchantId: id, fromPlanId, toPlanId: planId, action: "upgraded", adminId: user.id, adminEmail: user.email, notes, expiresAt: expiresAtDate });

  void notifyMerchantOfPlanChange({
    merchantId: id,
    merchantEmail: merchant.email,
    businessName: merchant.businessName,
    planName: plan.name,
    action: "upgraded",
    previousPlanName: fromPlan?.name ?? null,
    expiresAt: result.expiresAt?.toISOString() ?? null,
    notes: notes ?? null,
  });

  res.json({ ...result, planName: plan.name, expiresAt: result.expiresAt ?? null });
});

// POST /api/merchants/:id/plan/downgrade
router.post("/:id/plan/downgrade", requireAdmin, async (req, res) => {
  const user = (req as any).user;
  const id = parseInt(req.params.id as string);
  const { planId, expiresAt, notes } = req.body;
  if (!planId) { res.status(400).json({ error: "planId required" }); return; }

  const [plan] = await db.select().from(plansTable).where(eq(plansTable.id, planId)).limit(1);
  if (!plan) { res.status(404).json({ error: "Plan not found" }); return; }
  const [merchant] = await db.select().from(merchantsTable).where(eq(merchantsTable.id, id)).limit(1);
  if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }
  const existing = await db.select().from(merchantPlansTable).where(eq(merchantPlansTable.merchantId, id)).limit(1);
  const fromPlanId = existing.length > 0 ? existing[0].planId : null;
  const expiresAtDate = expiresAt ? new Date(expiresAt) : null;
  const set: Record<string, unknown> = { planId, assignedBy: user.id, notes: notes ?? null, status: "active" };
  if (expiresAtDate) set.expiresAt = expiresAtDate;

  let result;
  if (existing.length > 0) {
    [result] = await db.update(merchantPlansTable).set(set).where(eq(merchantPlansTable.merchantId, id)).returning();
  } else {
    [result] = await db.insert(merchantPlansTable).values({ merchantId: id, planId, assignedBy: user.id, expiresAt: expiresAtDate ?? undefined }).returning();
  }
  const [fromPlan] = fromPlanId ? await db.select({ name: plansTable.name }).from(plansTable).where(eq(plansTable.id, fromPlanId)).limit(1) : [];
  await logPlanHistory({ merchantId: id, fromPlanId, toPlanId: planId, action: "downgraded", adminId: user.id, adminEmail: user.email, notes, expiresAt: expiresAtDate });

  void notifyMerchantOfPlanChange({
    merchantId: id,
    merchantEmail: merchant.email,
    businessName: merchant.businessName,
    planName: plan.name,
    action: "downgraded",
    previousPlanName: fromPlan?.name ?? null,
    expiresAt: result.expiresAt?.toISOString() ?? null,
    notes: notes ?? null,
  });

  res.json({ ...result, planName: plan.name, expiresAt: result.expiresAt ?? null });
});

// POST /api/merchants/:id/plan/suspend
router.post("/:id/plan/suspend", requireAdmin, async (req, res) => {
  const user = (req as any).user;
  const id = parseInt(req.params.id as string);
  const { notes } = req.body ?? {};

  const existing = await db.select().from(merchantPlansTable).where(eq(merchantPlansTable.merchantId, id)).limit(1);
  if (existing.length === 0) { res.status(404).json({ error: "No plan assigned" }); return; }

  const [result] = await db.update(merchantPlansTable)
    .set({ status: "suspended", notes: notes ?? existing[0].notes })
    .where(eq(merchantPlansTable.merchantId, id)).returning();
  await logPlanHistory({ merchantId: id, fromPlanId: existing[0].planId, toPlanId: existing[0].planId, action: "suspended", adminId: user.id, adminEmail: user.email, notes });

  const [merchant, plan] = await Promise.all([
    db.select({ email: merchantsTable.email, businessName: merchantsTable.businessName }).from(merchantsTable).where(eq(merchantsTable.id, id)).limit(1),
    db.select({ name: plansTable.name }).from(plansTable).where(eq(plansTable.id, existing[0].planId)).limit(1),
  ]);
  if (merchant[0] && plan[0]) {
    void notifyMerchantOfPlanChange({
      merchantId: id,
      merchantEmail: merchant[0].email,
      businessName: merchant[0].businessName,
      planName: plan[0].name,
      action: "suspended",
      notes: notes ?? null,
    });
  }

  res.json({ ...result, expiresAt: result.expiresAt ?? null });
});

// POST /api/merchants/:id/plan/reinstate
router.post("/:id/plan/reinstate", requireAdmin, async (req, res) => {
  const user = (req as any).user;
  const id = parseInt(req.params.id as string);
  const { notes } = req.body ?? {};

  const existing = await db.select().from(merchantPlansTable).where(eq(merchantPlansTable.merchantId, id)).limit(1);
  if (existing.length === 0) { res.status(404).json({ error: "No plan assigned" }); return; }

  const [result] = await db.update(merchantPlansTable)
    .set({ status: "active", notes: notes ?? existing[0].notes })
    .where(eq(merchantPlansTable.merchantId, id)).returning();
  await logPlanHistory({ merchantId: id, fromPlanId: existing[0].planId, toPlanId: existing[0].planId, action: "reinstated", adminId: user.id, adminEmail: user.email, notes });

  const [merchant, plan] = await Promise.all([
    db.select({ email: merchantsTable.email, businessName: merchantsTable.businessName }).from(merchantsTable).where(eq(merchantsTable.id, id)).limit(1),
    db.select({ name: plansTable.name }).from(plansTable).where(eq(plansTable.id, existing[0].planId)).limit(1),
  ]);
  if (merchant[0] && plan[0]) {
    void notifyMerchantOfPlanChange({
      merchantId: id,
      merchantEmail: merchant[0].email,
      businessName: merchant[0].businessName,
      planName: plan[0].name,
      action: "reinstated",
      notes: notes ?? null,
    });
  }

  res.json({ ...result, expiresAt: result.expiresAt ?? null });
});

// POST /api/merchants/:id/plan/renew
router.post("/:id/plan/renew", requireAdmin, async (req, res) => {
  const user = (req as any).user;
  const id = parseInt(req.params.id as string);
  const { expiresAt, notes, scheduledRenewalAt } = req.body;
  if (!expiresAt) { res.status(400).json({ error: "expiresAt required" }); return; }

  const existing = await db.select().from(merchantPlansTable).where(eq(merchantPlansTable.merchantId, id)).limit(1);
  if (existing.length === 0) { res.status(404).json({ error: "No plan assigned" }); return; }

  const scheduledRenewalAtDate = scheduledRenewalAt !== undefined
    ? (scheduledRenewalAt ? new Date(scheduledRenewalAt) : null)
    : existing[0].scheduledRenewalAt;

  const [result] = await db.update(merchantPlansTable)
    .set({ expiresAt: new Date(expiresAt), status: "active", renewedAt: new Date(), notes: notes ?? existing[0].notes, scheduledRenewalAt: scheduledRenewalAtDate })
    .where(eq(merchantPlansTable.merchantId, id)).returning();
  await logPlanHistory({ merchantId: id, fromPlanId: existing[0].planId, toPlanId: existing[0].planId, action: "renewed", adminId: user.id, adminEmail: user.email, notes });
  res.json({ ...result, expiresAt: result.expiresAt ?? null, scheduledRenewalAt: result.scheduledRenewalAt?.toISOString() ?? null });
});

// POST /api/merchants/:id/plan/schedule-renewal
router.post("/:id/plan/schedule-renewal", requireAdmin, async (req, res) => {
  const user = (req as any).user;
  const id = parseInt(req.params.id as string);
  const { scheduledRenewalAt } = req.body;

  const existing = await db.select().from(merchantPlansTable).where(eq(merchantPlansTable.merchantId, id)).limit(1);
  if (existing.length === 0) { res.status(404).json({ error: "No plan assigned" }); return; }

  const scheduledRenewalAtDate = scheduledRenewalAt ? new Date(scheduledRenewalAt) : null;

  const [result] = await db.update(merchantPlansTable)
    .set({ scheduledRenewalAt: scheduledRenewalAtDate })
    .where(eq(merchantPlansTable.merchantId, id)).returning();

  await db.insert(auditLogsTable).values({
    adminId: user.id, adminEmail: user.email,
    action: scheduledRenewalAtDate ? "plan_renewal_scheduled" : "plan_renewal_cancelled",
    targetType: "merchant", targetId: id,
    details: JSON.stringify({ scheduledRenewalAt: scheduledRenewalAtDate?.toISOString() ?? null }),
    ipAddress: (req as any).ip ?? null,
  });

  res.json({ ...result, expiresAt: result.expiresAt ?? null, scheduledRenewalAt: result.scheduledRenewalAt?.toISOString() ?? null });
});

// GET /api/merchants/:id/invoices (admin only)
router.get("/:id/invoices", requireAdmin, async (req, res) => {
  const merchantId = parseInt(req.params.id as string);
  const { status, page = "1", limit = "20" } = req.query as Record<string, string>;
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;

  const conditions = [eq(invoicesTable.merchantId, merchantId)];
  if (status && status !== "all") conditions.push(eq(invoicesTable.status, status));
  const where = and(...conditions);

  const [{ total }] = await db.select({ total: count() }).from(invoicesTable).where(where);
  const rows = await db.select({
    inv: invoicesTable,
    planName: plansTable.name,
  })
    .from(invoicesTable)
    .leftJoin(plansTable, eq(invoicesTable.planId, plansTable.id))
    .where(where)
    .orderBy(desc(invoicesTable.createdAt))
    .limit(limitNum).offset(offset);

  const data = rows.map(r => ({
    ...r.inv,
    amount: r.inv.amount,
    paidAt: r.inv.paidAt?.toISOString() ?? null,
    dueDate: r.inv.dueDate?.toISOString() ?? null,
    periodFrom: r.inv.periodFrom?.toISOString() ?? null,
    periodTo: r.inv.periodTo?.toISOString() ?? null,
    createdAt: r.inv.createdAt.toISOString(),
    updatedAt: r.inv.updatedAt.toISOString(),
    planName: r.planName ?? null,
    merchantName: null,
    merchantEmail: null,
  }));

  res.json({ data, total, page: pageNum, limit: limitNum });
});

// GET /api/merchants/:id/credential-events
router.get("/:id/credential-events", requireAdmin, async (req, res) => {
  const merchantId = parseInt(req.params['id'] as string);
  const { eventType } = req.query as Record<string, string>;

  const [merchant] = await db.select({ id: merchantsTable.id, callbackSecretUpdatedAt: merchantsTable.callbackSecretUpdatedAt })
    .from(merchantsTable)
    .where(eq(merchantsTable.id, merchantId))
    .limit(1);

  if (!merchant) {
    res.status(404).json({ error: "Merchant not found" });
    return;
  }

  // Map filter param to DB event type values
  const eventTypeMap: Record<string, string[]> = {
    key_generated: ["api_key_generated"],
    key_revoked: ["api_key_revoked"],
    secret_rotated: ["callback_secret_rotated"],
  };
  const dbEventTypes = eventType && eventTypeMap[eventType] ? eventTypeMap[eventType] : null;

  const conditions = [eq(credentialEventsTable.merchantId, merchantId)];
  if (dbEventTypes) {
    conditions.push(inArray(credentialEventsTable.eventType, dbEventTypes));
  } else {
    // Exclude any future unknown event types by filtering to known ones only
    conditions.push(inArray(credentialEventsTable.eventType, ["api_key_generated", "api_key_revoked", "callback_secret_rotated"]));
  }

  const rows = await db.select({
    eventType: credentialEventsTable.eventType,
    keyPrefix: credentialEventsTable.keyPrefix,
    ipAddress: credentialEventsTable.ipAddress,
    actorEmail: credentialEventsTable.actorEmail,
    createdAt: credentialEventsTable.createdAt,
  })
    .from(credentialEventsTable)
    .where(and(...conditions))
    .orderBy(desc(credentialEventsTable.createdAt));

  const events = rows.map(r => {
    const displayType =
      r.eventType === "api_key_generated" ? "key_generated"
      : r.eventType === "api_key_revoked" ? "key_revoked"
      : "secret_rotated";
    return {
      eventType: displayType,
      keyPrefix: r.keyPrefix ?? null,
      occurredAt: r.createdAt.toISOString(),
      ipAddress: r.ipAddress ? maskIp(r.ipAddress) : null,
      actorEmail: r.actorEmail ?? null,
    };
  });

  res.json(events);
});

// GET /api/merchants/:id/plan/email-preview — admin: preview plan notification email (no email sent)
router.get("/:id/plan/email-preview", requireAdmin, async (req, res, next) => {
  try {
    const id = parseInt(req.params['id'] as string);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

    const variant = req.query["variant"] as string | undefined;
    if (!variant || !["assigned", "suspended", "reinstated"].includes(variant)) {
      res.status(400).json({ error: "variant must be one of: assigned, suspended, reinstated" });
      return;
    }

    const [merchant] = await db
      .select({ id: merchantsTable.id, businessName: merchantsTable.businessName })
      .from(merchantsTable)
      .where(eq(merchantsTable.id, id))
      .limit(1);
    if (!merchant) { res.status(404).json({ error: "Merchant not found" }); return; }

    const rawPlanId = req.query["planId"] as string | undefined;
    const planIdOverride = rawPlanId ? parseInt(rawPlanId) : null;
    const notesOverride = (req.query["notes"] as string | undefined) ?? null;
    const expiresAtOverride = (req.query["expiresAt"] as string | undefined) ?? null;

    let planName: string;

    if (planIdOverride && !isNaN(planIdOverride)) {
      const [planRow] = await db.select({ name: plansTable.name }).from(plansTable).where(eq(plansTable.id, planIdOverride)).limit(1);
      planName = planRow?.name ?? "Selected Plan";
    } else {
      const [mp] = await db
        .select({ name: plansTable.name })
        .from(merchantPlansTable)
        .innerJoin(plansTable, eq(merchantPlansTable.planId, plansTable.id))
        .where(eq(merchantPlansTable.merchantId, id))
        .limit(1);
      planName = mp?.name ?? "Your Plan";
    }

    const businessName = merchant.businessName;

    if (variant === "assigned") {
      const expiresAt = expiresAtOverride ?? null;
      const html = buildPlanAssignedHtml({ businessName, planName, expiresAt, notes: notesOverride });
      const subject = `[RasoKart] Your ${planName} plan is now active`;
      res.json({ html, subject });
    } else if (variant === "suspended") {
      const html = buildPlanSuspendedHtml({ businessName, planName, notes: notesOverride });
      const subject = `[RasoKart] Your ${planName} plan has been suspended`;
      res.json({ html, subject });
    } else {
      const html = buildPlanReinstatedHtml({ businessName, planName, notes: notesOverride });
      const subject = `[RasoKart] Your ${planName} plan has been reinstated`;
      res.json({ html, subject });
    }
  } catch (err) {
    next(err);
  }
});

export default router;
