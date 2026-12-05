import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { and, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { DEMO_CREDENTIALS } from "@workspace/demo-credentials";
import { logger } from "./lib/logger";
import { ensureSchemaGuard } from "./lib/schemaGuard";
import {
  getBootstrapAdminPassword,
  isBootstrapAdminEmail,
  isValidBcryptHash,
  shouldPreserveCustomAdminPassword,
} from "./lib/adminPasswordPolicy";
import {
  db,
  usersTable,
  merchantsTable,
  transactionsTable,
  withdrawalsTable,
  callbackLogsTable,
  settlementsTable,
  apiKeysTable,
  webhooksTable,
  qrCodesTable,
  virtualAccountsTable,
  accountDetailsTable,
  plansTable,
  merchantPlansTable,
  ledgerEntriesTable,
  providersTable,
  providerIntegrationsTable,
  merchantConnectionsTable,
  notificationsTable,
  reconciliationRunsTable,
  reconciliationItemsTable,
  systemConfigTable,
  SYSTEM_CONFIG_KEYS,
  SYSTEM_CONFIG_DEFAULTS,
  systemSettingsTable,
  scheduledAuditReportLogsTable,
  credentialEventsTable,
  demoAccountRemovalsTable,
  merchantWalletsTable,
  policyVersionsTable,
  walletLedgerTable,
  merchantVerificationsTable,
  reportSchedulesTable,
  reportDeliveryLogsTable,
  iamMigrationLogTable,
  permissionsTable,
  rolePermissionsTable,
  userPermissionsTable,
  promotionalCampaignsTable,
  providerProductsTable,
  supportTicketsTable,
  ticketRepliesTable,
  cryptoAssetsTable,
  cryptoProviderSettingsTable,
  bankingProviderConfigTable,
  bankingCommissionSlabsTable,
} from "@workspace/db";
import { ALL_PERMISSION_KEYS, LEGACY_KEY_MAP, ROLE_DEFAULT_PERMISSIONS, SUPER_ADMIN_ONLY_PERMISSIONS } from "./permissions";

const PLAN_TIERS = [
  {
    name: "Starter",
    description: "Free trial plan for individuals getting started.",
    price: "0", monthlyFee: "0", yearlyFee: "0", setupFee: "0",
    pricing: JSON.stringify({ qr: { monthly: 0, perTx: 2 }, va: { monthly: 0, perTx: 5 } }),
    features: JSON.stringify(["5 Dynamic QR Codes", "2 Virtual Accounts", "Email Support"]),
    customFeatures: JSON.stringify([]),
    dynamicQrLimit: 5, staticQrLimit: 5, virtualAccountLimit: 2, paymentLinkLimit: 3, payoutLimit: 5,
    dailyTransactionLimit: 50, monthlyTransactionLimit: 500,
    settlementFee: "3.0", depositFee: "1.0",
    apiAccess: false, webhookAccess: false, providerAccess: false, isActive: true,
  },
  {
    name: "Silver",
    description: "For growing businesses that need more capacity and API access.",
    price: "999", monthlyFee: "999", yearlyFee: "9990", setupFee: "0",
    pricing: JSON.stringify({ qr: { monthly: 999, perTx: 1.5 }, va: { monthly: 999, perTx: 3 } }),
    features: JSON.stringify(["25 Dynamic QR Codes", "10 Virtual Accounts", "API Access", "Priority Support"]),
    customFeatures: JSON.stringify([]),
    dynamicQrLimit: 25, staticQrLimit: 25, virtualAccountLimit: 10, paymentLinkLimit: 15, payoutLimit: 50,
    dailyTransactionLimit: 200, monthlyTransactionLimit: 3000,
    settlementFee: "2.0", depositFee: "0.5",
    apiAccess: true, webhookAccess: true, providerAccess: false, isActive: true,
  },
  {
    name: "Gold",
    description: "Built for established businesses with high transaction volumes.",
    price: "2499", monthlyFee: "2499", yearlyFee: "24990", setupFee: "999",
    pricing: JSON.stringify({ qr: { monthly: 2499, perTx: 1 }, va: { monthly: 2499, perTx: 2 } }),
    features: JSON.stringify(["100 Dynamic QR Codes", "30 Virtual Accounts", "API Access", "Webhooks", "Dedicated Support", "Advanced Analytics"]),
    customFeatures: JSON.stringify(["Priority settlement", "Custom webhook retry policy"]),
    dynamicQrLimit: 100, staticQrLimit: 100, virtualAccountLimit: 30, paymentLinkLimit: 50, payoutLimit: 200,
    dailyTransactionLimit: 1000, monthlyTransactionLimit: 15000,
    settlementFee: "1.5", depositFee: "0.25",
    apiAccess: true, webhookAccess: true, providerAccess: false, isActive: true,
  },
  {
    name: "Platinum",
    description: "High-volume plan with priority limits and lowest fees.",
    price: "4999", monthlyFee: "4999", yearlyFee: "49990", setupFee: "1999",
    pricing: JSON.stringify({ qr: { monthly: 4999, perTx: 0.75 }, va: { monthly: 4999, perTx: 1.5 } }),
    features: JSON.stringify(["500 Dynamic QR Codes", "100 Virtual Accounts", "API Access", "Webhooks", "SLA Support", "Custom Integration"]),
    customFeatures: JSON.stringify(["T+1 settlement", "Dedicated account manager", "Custom SLA"]),
    dynamicQrLimit: 500, staticQrLimit: 500, virtualAccountLimit: 100, paymentLinkLimit: 200, payoutLimit: 999,
    dailyTransactionLimit: 5000, monthlyTransactionLimit: 75000,
    settlementFee: "1.0", depositFee: "0.1",
    apiAccess: true, webhookAccess: true, providerAccess: true, isActive: true,
  },
  {
    name: "Enterprise",
    description: "Multi-provider access with dedicated infrastructure for large enterprises.",
    price: "9999", monthlyFee: "9999", yearlyFee: "99990", setupFee: "4999",
    pricing: JSON.stringify({ qr: { monthly: 9999, perTx: 0.5 }, va: { monthly: 9999, perTx: 1 } }),
    features: JSON.stringify(["Unlimited Dynamic QR Codes", "Unlimited Virtual Accounts", "Full API Access", "Multi-Provider Support", "24/7 SLA", "Dedicated Infrastructure"]),
    customFeatures: JSON.stringify(["Same-day settlement", "Multi-provider failover", "Custom integration support", "White-label option"]),
    dynamicQrLimit: 999, staticQrLimit: 999, virtualAccountLimit: 999, paymentLinkLimit: 999, payoutLimit: 999,
    dailyTransactionLimit: 50000, monthlyTransactionLimit: 999999,
    settlementFee: "0.75", depositFee: "0.05",
    apiAccess: true, webhookAccess: true, providerAccess: true, isActive: true,
  },
  {
    name: "Custom",
    description: "Unlimited scale for large enterprises with negotiated terms.",
    price: "0", monthlyFee: "0", yearlyFee: "0", setupFee: "0",
    pricing: JSON.stringify({ qr: { monthly: 0, perTx: 0.5 }, va: { monthly: 0, perTx: 1 } }),
    features: JSON.stringify(["Unlimited QR Codes", "Unlimited Virtual Accounts", "Full API Access", "24/7 Support", "Custom SLA", "Dedicated Manager"]),
    customFeatures: JSON.stringify(["Fully negotiated terms", "Any feature on request"]),
    dynamicQrLimit: 999, staticQrLimit: 999, virtualAccountLimit: 999, paymentLinkLimit: 999, payoutLimit: 999,
    dailyTransactionLimit: 999, monthlyTransactionLimit: 999,
    settlementFee: "0.5", depositFee: "0.0",
    apiAccess: true, webhookAccess: true, providerAccess: true, isActive: true,
  },
];

// DEMO_CREDENTIALS is imported from @workspace/demo-credentials — the single
// source of truth. To add, remove, or change a documented demo account, update
// lib/demo-credentials/src/index.ts and the "Demo Credentials" table in
// replit.md. seed.ts, routes/health.ts, and scripts/verify-demo-credentials.ts
// all import from there automatically.

// ── Deliberate demo-account exclusion ─────────────────────────────────────
// SEED_EXCLUDE_DEMO_EMAILS: optional comma-separated list of demo merchant
// emails that this environment's seed should NOT (re)create. This is the
// supported way to permanently remove a demo account from a given
// environment (e.g. a hardened production deploy) without reintroducing the
// old bug where documented demo logins silently 401 in dev/staging because
// the seed was made SELECT-only globally.
//
// How to actually remove a demo account from a live environment:
//   1. Set SEED_EXCLUDE_DEMO_EMAILS=merchant@demo.com,merchant2@demo.com in
//      that environment's secrets (comma-separated, case-insensitive).
//   2. Manually delete the account's rows (merchants + users + dependents)
//      from that environment's DB, e.g. via `scripts/src/fix-credentials.ts`
//      pattern or a one-off SQL delete.
//   3. Restart the server. The seed will skip upserting the excluded
//      email(s) going forward, so they will NOT be recreated on next start.
//   Only merchant demo accounts may be excluded — admin@rasokart.com is
//   never excludable, since it is the only way into the admin portal.
// Leaving this env var unset (the default everywhere, including production)
// preserves current behavior: all documented demo accounts always exist.
const SEED_EXCLUDE_DEMO_EMAILS = new Set(
  (process.env.SEED_EXCLUDE_DEMO_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
);

// Admin-portal removals (see routes/merchants.ts POST /:id/remove-demo-account)
// are persisted in demo_account_removals so they survive restarts without
// touching env vars. Loaded once per seed() run and merged with the env-var
// set above, which remains supported for scripted/ops use.
let dbExcludedDemoEmails = new Set<string>();

async function loadDbExcludedDemoEmails(): Promise<void> {
  const rows = await db.select({ email: demoAccountRemovalsTable.email }).from(demoAccountRemovalsTable);
  dbExcludedDemoEmails = new Set(rows.map((r) => r.email.toLowerCase()));
}

function isDemoAccountExcluded(email: string): boolean {
  const normalized = email.toLowerCase();
  return SEED_EXCLUDE_DEMO_EMAILS.has(normalized) || dbExcludedDemoEmails.has(normalized);
}

async function verifyDemoCredentials() {
  const emails = DEMO_CREDENTIALS.map((c) => c.email).filter(
    (email) => !isDemoAccountExcluded(email),
  );

  if (emails.length === 0) {
    logger.info("Demo credential check skipped: all documented demo accounts are excluded via SEED_EXCLUDE_DEMO_EMAILS");
    return true;
  }
  const rows = await db
    .select({
      email: usersTable.email,
      passwordHash: usersTable.passwordHash,
      passwordUpdatedAt: usersTable.passwordUpdatedAt,
      role: usersTable.role,
      isActive: usersTable.isActive,
    })
    .from(usersTable)
    .where(inArray(usersTable.email, emails));

  const byEmail = new Map(rows.map((r) => [r.email, r]));
  let allOk = true;

  for (const cred of DEMO_CREDENTIALS) {
    const row = byEmail.get(cred.email);

    if (!row) {
      allOk = false;
      logger.error(
        { email: cred.email },
        "Demo credential check FAILED: account documented in replit.md does not exist in the database",
      );
      continue;
    }

    const customAdminRotated =
      isBootstrapAdminEmail(cred.email) && shouldPreserveCustomAdminPassword(row);
    const expectedPassword = isBootstrapAdminEmail(cred.email)
      ? getBootstrapAdminPassword()
      : cred.password;
    const passwordOk = customAdminRotated
      ? true
      : row.passwordHash
      ? await bcrypt.compare(expectedPassword, row.passwordHash)
      : false;
    const roleOk = row.role === cred.role;
    const activeOk = row.isActive;

    if (!passwordOk || !roleOk || !activeOk) {
      allOk = false;
      logger.error(
        {
          email: cred.email,
          passwordMatches: passwordOk,
          expectedRole: cred.role,
          actualRole: row.role,
          isActive: row.isActive,
        },
        "Demo credential check FAILED: documented demo account cannot authenticate as expected",
      );
    }
  }

  if (allOk) {
    logger.info(
      { accounts: emails },
      "Demo credential check passed: all documented demo/test accounts can authenticate",
    );
  } else {
    logger.error(
      "One or more documented demo accounts (see replit.md 'Demo Credentials') are broken — fix seed.ts or the DB before relying on those logins",
    );
  }

  return allOk;
}

export async function seed() {
  console.log("Seeding database...");

  await ensureSchemaGuard();
  await loadDbExcludedDemoEmails();

  // ── Plan tiers ────────────────────────────────────────────────────────────
  for (const tier of PLAN_TIERS) {
    await db.insert(plansTable).values(tier)
      .onConflictDoUpdate({ target: plansTable.name, set: tier });
  }
  console.log("Plans seeded");

  // ── Users & Merchants ────────────────────────────────────────────────────
  const bootstrapAdminPassword = getBootstrapAdminPassword();
  const adminHash = await bcrypt.hash(bootstrapAdminPassword, 10);
  // Pre-compute once so the same hash is used in both insert and upsert update
  const merchantHash = await bcrypt.hash("Merchant@123456", 10);

  const [existingAdmin] = await db
    .select({
      id: usersTable.id,
      passwordHash: usersTable.passwordHash,
      passwordUpdatedAt: usersTable.passwordUpdatedAt,
    })
    .from(usersTable)
    .where(eq(usersTable.email, "admin@rasokart.com"))
    .limit(1);

  const existingMatchesBootstrap =
    existingAdmin?.passwordHash && isValidBcryptHash(existingAdmin.passwordHash)
      ? await bcrypt.compare(bootstrapAdminPassword, existingAdmin.passwordHash)
      : false;
  // If an existing unrotated admin's stored hash no longer matches the configured
  // bootstrap password (e.g., ADMIN_BOOTSTRAP_PASSWORD was rotated), bump
  // passwordUpdatedAt so previously issued Super Admin JWTs are invalidated.
  const shouldInvalidateOldBootstrapTokens =
    Boolean(existingAdmin) &&
    !shouldPreserveCustomAdminPassword(existingAdmin) &&
    !existingMatchesBootstrap;

  const [admin] = await db
    .insert(usersTable)
    .values({ email: "admin@rasokart.com", passwordHash: adminHash, name: "Super Admin", role: "admin", isActive: true, isSuperAdmin: true })
    .onConflictDoUpdate({
      target: usersTable.email,
      set: {
        passwordHash: sql`CASE WHEN (${usersTable.passwordUpdatedAt} IS NOT NULL AND ${usersTable.passwordHash} ~ '^\\$2[aby]\\$[0-9]{2}\\$[./A-Za-z0-9]{53}$') OR ${existingMatchesBootstrap} THEN ${usersTable.passwordHash} ELSE ${adminHash} END`,
        passwordUpdatedAt: shouldInvalidateOldBootstrapTokens
          ? sql`COALESCE(${usersTable.passwordUpdatedAt}, NOW())`
          : sql`${usersTable.passwordUpdatedAt}`,
        name: "Super Admin",
        role: "admin",
        isActive: true,
        isSuperAdmin: true,
      },
    })
    .returning();
  if (shouldPreserveCustomAdminPassword(admin)) {
    logger.info({ email: admin.email }, "Preserved custom Super Admin password (passwordUpdatedAt is set)");
  }
  console.log("Admin:", admin.email);

  // Demo merchant accounts (merchant@demo.com / merchant2@demo.com) are
  // documented in replit.md and relied on by onboarding demos, sales demos,
  // and the pre-filled "Try it" panel — they must exist and be active in
  // every environment BY DEFAULT. Upserted the same way as merchant3 below
  // so a fresh or previously-cleaned DB always has working demo logins.
  // An environment can opt out of recreating a specific account via
  // SEED_EXCLUDE_DEMO_EMAILS (see block above) — in that case the upsert is
  // skipped entirely so a manual deletion in that environment sticks.
  let merchant1, merchant2, merchant3;

  if (!isDemoAccountExcluded("merchant@demo.com")) {
    [merchant1] = await db
      .insert(usersTable)
      .values({ email: "merchant@demo.com", passwordHash: merchantHash, name: "Demo Merchant", role: "merchant", isActive: true })
      .onConflictDoUpdate({ target: usersTable.email, set: { passwordHash: merchantHash, name: "Demo Merchant", role: "merchant", isActive: true } })
      .returning();
  } else {
    logger.info({ email: "merchant@demo.com" }, "Demo account excluded via SEED_EXCLUDE_DEMO_EMAILS — not recreating");
  }

  if (!isDemoAccountExcluded("merchant2@demo.com")) {
    [merchant2] = await db
      .insert(usersTable)
      .values({ email: "merchant2@demo.com", passwordHash: merchantHash, name: "Merchant Two", role: "merchant", isActive: true })
      .onConflictDoUpdate({ target: usersTable.email, set: { passwordHash: merchantHash, name: "Merchant Two", role: "merchant", isActive: true } })
      .returning();
  } else {
    logger.info({ email: "merchant2@demo.com" }, "Demo account excluded via SEED_EXCLUDE_DEMO_EMAILS — not recreating");
  }

  // Demo merchant 3 account
  if (!isDemoAccountExcluded("merchant3@demo.com")) {
    [merchant3] = await db
      .insert(usersTable)
      .values({ email: "merchant3@demo.com", passwordHash: merchantHash, name: "Demo Merchant 3", role: "merchant", isActive: true })
      .onConflictDoUpdate({ target: usersTable.email, set: { passwordHash: merchantHash, name: "Demo Merchant 3", role: "merchant", isActive: true } })
      .returning();
  } else {
    logger.info({ email: "merchant3@demo.com" }, "Demo account excluded via SEED_EXCLUDE_DEMO_EMAILS — not recreating");
  }

  let m1, m2, m3;

  if (merchant1) {
    [m1] = await db.insert(merchantsTable).values({
      businessName: "Demo Business Pvt Ltd",
      contactName: "Demo Merchant",
      email: "merchant@demo.com",
      phone: "+91-9876543210",
      status: "approved",
      balance: "0",
      totalDeposits: "0",
      totalWithdrawals: "0",
      environment: "demo",
    }).onConflictDoUpdate({ target: merchantsTable.email, set: { status: "approved", contactName: "Demo Merchant", environment: "demo" } }).returning();
  }

  if (merchant2) {
    [m2] = await db.insert(merchantsTable).values({
      businessName: "TechPay Solutions",
      contactName: "Merchant Two",
      email: "merchant2@demo.com",
      phone: "+91-9876543211",
      status: "approved",
      balance: "0",
      totalDeposits: "0",
      totalWithdrawals: "0",
      environment: "demo",
    }).onConflictDoUpdate({ target: merchantsTable.email, set: { status: "approved", contactName: "Merchant Two", environment: "demo" } }).returning();
  }

  if (merchant3) {
    [m3] = await db.insert(merchantsTable).values({
      businessName: "Demo Enterprises",
      contactName: "Demo Merchant 3",
      email: "merchant3@demo.com",
      phone: "+91-9000000003",
      status: "approved",
      balance: "0",
      totalDeposits: "0",
      totalWithdrawals: "0",
      environment: "demo",
    }).onConflictDoUpdate({ target: merchantsTable.email, set: { status: "approved", contactName: "Demo Merchant 3", environment: "demo" } }).returning();
  }

  // Link user accounts to their merchant rows so merchant-facing routes work
  if (m1) await db.update(usersTable).set({ merchantId: m1.id }).where(eq(usersTable.email, "merchant@demo.com"));
  if (m2) await db.update(usersTable).set({ merchantId: m2.id }).where(eq(usersTable.email, "merchant2@demo.com"));
  if (m3) await db.update(usersTable).set({ merchantId: m3.id }).where(eq(usersTable.email, "merchant3@demo.com"));

  // ── Callback secrets for demo merchants ─────────────────────────────────────
  // Set a callback signing secret for each demo merchant that doesn't already
  // have one. This removes the "Callback Secret Not Configured" dashboard banner.
  // - Only writes when callbackSecret IS NULL — never overwrites an existing key.
  // - Secret is encrypted at rest (AES-256-GCM, same as provider credentials).
  // - The generated secret is intentionally NOT logged.
  try {
    const { encryptSecret } = await import("./helpers/cryptoUtils");
    for (const m of [m1, m2, m3]) {
      if (!m) continue;
      await db
        .update(merchantsTable)
        .set({
          callbackSecret: encryptSecret(randomBytes(32).toString("hex")),
          callbackSecretUpdatedAt: new Date(),
        })
        .where(and(eq(merchantsTable.id, m.id), isNull(merchantsTable.callbackSecret)));
    }
    console.log("Demo callback secrets seeded");
  } catch (err) {
    // SESSION_SECRET may not be set in some CI environments — warn and move on.
    logger.warn({ err }, "Could not seed demo callback secrets (SESSION_SECRET may be unset)");
  }

  console.log("Merchants seeded");

  // assign plans
  const [starterPlan] = await db.select({ id: plansTable.id }).from(plansTable).where(eq(plansTable.name, "Starter")).limit(1);
  const [goldPlan] = await db.select({ id: plansTable.id }).from(plansTable).where(eq(plansTable.name, "Gold")).limit(1);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  if (starterPlan && m1) {
    await db.insert(merchantPlansTable).values({ merchantId: m1.id, planId: starterPlan.id, expiresAt })
      .onConflictDoUpdate({ target: merchantPlansTable.merchantId, set: { planId: starterPlan.id, expiresAt, status: "active" } });
  }
  if (goldPlan && m2) {
    await db.insert(merchantPlansTable).values({ merchantId: m2.id, planId: goldPlan.id, expiresAt })
      .onConflictDoUpdate({ target: merchantPlansTable.merchantId, set: { planId: goldPlan.id, expiresAt, status: "active" } });
  }
  if (starterPlan && m3) {
    await db.insert(merchantPlansTable).values({ merchantId: m3.id, planId: starterPlan.id, expiresAt })
      .onConflictDoUpdate({ target: merchantPlansTable.merchantId, set: { planId: starterPlan.id, expiresAt, status: "active" } });
  }
  console.log("Merchants seeded");

  // ── Demo data — only seeded when demo merchants exist in this environment ──
  if (m1 && m2) {
  // ── Transactions ────────────────────────────────────────────────────────
  const txCount = await db.select({ c: count() }).from(transactionsTable);
  if (txCount[0].c === 0) {
    const statuses = ["success", "success", "success", "success", "failed", "pending"] as const;
    for (let i = 0; i < 50; i++) {
      const merchantId = i % 3 === 0 ? m2.id : m1.id;
      const type = i % 3 === 0 ? "withdrawal" : "deposit";
      const amount = (Math.random() * 9000 + 1000).toFixed(2);
      const status = statuses[Math.floor(Math.random() * statuses.length)];
      const daysAgo = Math.floor(Math.random() * 30);
      const createdAt = new Date(Date.now() - daysAgo * 86400000 - Math.random() * 86400000);
      await db.insert(transactionsTable).values({
        merchantId, type, status, amount, currency: "INR",
        utr: `UTR${Date.now()}${i}`, createdAt,
      });
    }
  }
  console.log("Transactions seeded");

  const wCount = await db.select({ c: count() }).from(withdrawalsTable);
  if (wCount[0].c === 0) {
    for (let i = 0; i < 10; i++) {
      const merchantId = i % 2 === 0 ? m1.id : m2.id;
      const statuses = ["pending", "approved", "approved", "rejected"] as const;
      await db.insert(withdrawalsTable).values({
        merchantId, amount: (Math.random() * 5000 + 500).toFixed(2),
        bankAccount: "XXXX1234", bankName: "HDFC Bank",
        ifscCode: "HDFC0001234", accountHolder: "Demo Merchant",
        status: statuses[Math.floor(Math.random() * statuses.length)],
      });
    }
  }
  console.log("Withdrawals seeded");

  const cbCount = await db.select({ c: count() }).from(callbackLogsTable);
  if (cbCount[0].c === 0) {
    const methods = ["GET", "POST"] as const;
    const statuses = [200, 200, 200, 404, 500] as const;
    for (let i = 0; i < 20; i++) {
      const httpStatus = statuses[Math.floor(Math.random() * statuses.length)];
      await db.insert(callbackLogsTable).values({
        merchantId: i % 2 === 0 ? m1.id : m2.id,
        url: `https://api.merchant${i % 2 + 1}.com/callback`,
        status: httpStatus === 200 ? "success" : "failed",
        httpStatus,
        requestBody: JSON.stringify({ event: "payment.success", amount: 1000 }),
        responseBody: JSON.stringify({ ok: true }),
      });
    }
  }
  console.log("Callback logs seeded");

  const settCount = await db.select({ c: count() }).from(settlementsTable);
  if (settCount[0].c === 0) {
    const settlementSamples = [
      { merchantId: m1.id, status: "paid", amount: "12500.00", requestedAmount: "12500.00", adminRemark: "Approved and transferred", referenceNumber: "REF20240601001", paidAt: new Date(Date.now() - 20 * 86400000), processedBy: admin.id },
      { merchantId: m2.id, status: "paid", amount: "8200.00", requestedAmount: "8200.00", adminRemark: "Bank transfer completed", referenceNumber: "REF20240602001", paidAt: new Date(Date.now() - 15 * 86400000), processedBy: admin.id },
      { merchantId: m1.id, status: "paid", amount: "5000.00", requestedAmount: "5000.00", adminRemark: "Processed successfully", referenceNumber: "REF20240605001", paidAt: new Date(Date.now() - 5 * 86400000), processedBy: admin.id },
      { merchantId: m2.id, status: "paid", amount: "9750.00", requestedAmount: "9750.00", adminRemark: "NEFT transfer done", referenceNumber: "REF20240607001", paidAt: new Date(Date.now() - 1 * 86400000), processedBy: admin.id },
      { merchantId: m1.id, status: "approved", amount: "7300.00", requestedAmount: "7300.00", adminRemark: "Approved — awaiting disbursement", processedBy: admin.id },
      { merchantId: m2.id, status: "approved", amount: "3800.00", requestedAmount: "3800.00", adminRemark: "Verified and approved", processedBy: admin.id },
      { merchantId: m1.id, status: "processing", amount: "6100.00", requestedAmount: "6100.00", adminRemark: "Under review", processedBy: admin.id, processedAt: new Date(Date.now() - 2 * 3600000) },
      { merchantId: m2.id, status: "processing", amount: "4500.00", requestedAmount: "4500.00", adminRemark: "Verifying bank details", processedBy: admin.id, processedAt: new Date(Date.now() - 1 * 3600000) },
      { merchantId: m1.id, status: "rejected", amount: "2000.00", requestedAmount: "2000.00", adminRemark: "Insufficient supporting documents", processedBy: admin.id, processedAt: new Date(Date.now() - 10 * 86400000) },
      { merchantId: m2.id, status: "rejected", amount: "1500.00", requestedAmount: "1500.00", adminRemark: "Invalid bank account details", processedBy: admin.id, processedAt: new Date(Date.now() - 8 * 86400000) },
      { merchantId: m1.id, status: "pending", amount: "4200.00", requestedAmount: "4200.00", requestedNote: "Monthly settlement request" },
      { merchantId: m2.id, status: "pending", amount: "3100.00", requestedAmount: "3100.00", requestedNote: "Urgent — need funds for operations" },
    ] as const;

    for (const s of settlementSamples) {
      await db.insert(settlementsTable).values({
        ...s,
        currency: "INR",
        transactionCount: Math.floor(Math.random() * 30 + 5),
        processedAt: "processedAt" in s ? (s as any).processedAt : undefined,
        paidAt: "paidAt" in s ? (s as any).paidAt : undefined,
        referenceNumber: "referenceNumber" in s ? (s as any).referenceNumber : undefined,
      });
    }
  }
  console.log("Settlements seeded");

  // ── QR codes — merchant-scoped guard to survive re-seeding on existing DBs ──
  const [m1QrCount] = await db.select({ c: count() }).from(qrCodesTable).where(eq(qrCodesTable.merchantId, m1.id));
  if (m1QrCount.c === 0) {
    const qrSamples = [
      { merchantId: m1.id, type: "dynamic" as const, label: "Checkout QR",       payload: "upi://pay?pa=demo@hdfc&pn=Demo+Business&cu=INR",              amount: null,      status: "active" as const },
      { merchantId: m1.id, type: "dynamic" as const, label: "Invoice #1001",     payload: "upi://pay?pa=demo@hdfc&pn=Demo+Business&cu=INR&am=2500",      amount: "2500",    status: "active" as const },
      { merchantId: m1.id, type: "static" as const,  label: "Reception Counter", payload: "upi://pay?pa=demo@hdfc&pn=Demo+Business&cu=INR",              amount: null,      status: "active" as const },
      { merchantId: m1.id, type: "dynamic" as const, label: "Product Bundle",    payload: "upi://pay?pa=demo@hdfc&pn=Demo+Business&cu=INR&am=1299",      amount: "1299",    status: "active" as const },
      { merchantId: m1.id, type: "dynamic" as const, label: "Event Ticket",      payload: "upi://pay?pa=demo@hdfc&pn=Demo+Business&cu=INR&am=500",       amount: "500",     status: "inactive" as const },
      { merchantId: m2.id, type: "dynamic" as const, label: "TechPay Checkout",  payload: "upi://pay?pa=techpay@axis&pn=TechPay+Solutions&cu=INR",       amount: null,      status: "active" as const },
      { merchantId: m2.id, type: "static" as const,  label: "TechPay Counter",   payload: "upi://pay?pa=techpay@axis&pn=TechPay+Solutions&cu=INR",       amount: null,      status: "active" as const },
      { merchantId: m2.id, type: "dynamic" as const, label: "Monthly Sub",       payload: "upi://pay?pa=techpay@axis&pn=TechPay+Solutions&cu=INR&am=999", amount: "999",    status: "active" as const },
    ];
    for (let i = 0; i < qrSamples.length; i++) {
      await db.insert(qrCodesTable).values({
        ...qrSamples[i],
        createdAt: new Date(Date.now() - (qrSamples.length - i) * 3 * 86400000),
      });
    }
  }
  console.log("QR codes seeded");

  // ── Virtual accounts — merchant-scoped guard ─────────────────────────────
  const [m1VaCount] = await db.select({ c: count() }).from(virtualAccountsTable).where(eq(virtualAccountsTable.merchantId, m1.id));
  if (m1VaCount.c === 0) {
    const vaSamples = [
      { merchantId: m1.id, label: "Primary Collection", ifsc: "RASO0001", accountNumber: "99000068001", bankName: "RasoKart Virtual Bank", accountHolder: "Demo Business Pvt Ltd", status: "active" as const },
      { merchantId: m1.id, label: "Secondary Reserve",  ifsc: "RASO0001", accountNumber: "99000068002", bankName: "RasoKart Virtual Bank", accountHolder: "Demo Business Pvt Ltd", status: "active" as const },
      { merchantId: m2.id, label: "TechPay Collection", ifsc: "RASO0001", accountNumber: "99000069001", bankName: "RasoKart Virtual Bank", accountHolder: "TechPay Solutions",       status: "active" as const },
      { merchantId: m2.id, label: "TechPay Reserve",    ifsc: "RASO0001", accountNumber: "99000069002", bankName: "RasoKart Virtual Bank", accountHolder: "TechPay Solutions",       status: "active" as const },
    ];
    for (let i = 0; i < vaSamples.length; i++) {
      await db.insert(virtualAccountsTable).values({
        ...vaSamples[i],
        createdAt: new Date(Date.now() - (vaSamples.length - i) * 5 * 86400000),
      });
    }
  }
  console.log("Virtual accounts seeded");

  // ── VA-linked transactions ────────────────────────────────────────────────
  // Seed demo transactions explicitly tagged with virtualAccountId so the
  // VA payment history drawer shows real data in the demo environment.
  const m1VAs = await db.select({ id: virtualAccountsTable.id }).from(virtualAccountsTable)
    .where(eq(virtualAccountsTable.merchantId, m1.id)).limit(2);
  const m2VAs = await db.select({ id: virtualAccountsTable.id }).from(virtualAccountsTable)
    .where(eq(virtualAccountsTable.merchantId, m2.id)).limit(2);

  if (m1VAs.length > 0) {
    const [vaLinked] = await db.select({ c: count() }).from(transactionsTable)
      .where(and(eq(transactionsTable.merchantId, m1.id), isNotNull(transactionsTable.virtualAccountId)));
    if (vaLinked.c === 0) {
      const va1 = m1VAs[0].id;
      const va2 = m1VAs[1]?.id ?? va1;
      const vaDeposits = [
        { vaId: va1, amount: "15000.00", status: "success", hoursAgo: 5 * 24 },
        { vaId: va1, amount: "8500.50",  status: "success", hoursAgo: 3 * 24 },
        { vaId: va1, amount: "3200.00",  status: "failed",  hoursAgo: 2 * 24 },
        { vaId: va1, amount: "12000.00", status: "success", hoursAgo: 1 * 24 },
        { vaId: va2, amount: "25000.00", status: "success", hoursAgo: 4 * 24 },
        { vaId: va2, amount: "9800.00",  status: "success", hoursAgo: 2 * 24 + 3 },
        { vaId: va2, amount: "4500.00",  status: "pending", hoursAgo: 6 },
      ];
      for (const d of vaDeposits) {
        const utrSuffix = Math.random().toString(36).slice(2, 8).toUpperCase();
        await db.insert(transactionsTable).values({
          merchantId: m1.id,
          virtualAccountId: d.vaId,
          type: "deposit",
          status: d.status as "success" | "failed" | "pending",
          amount: d.amount,
          currency: "INR",
          utr: `VAUTR${Date.now()}${utrSuffix}`,
          description: `Deposit via Virtual Account`,
          createdAt: new Date(Date.now() - d.hoursAgo * 3600000),
        });
      }
    }
  }

  if (m2VAs.length > 0) {
    const [vaLinked2] = await db.select({ c: count() }).from(transactionsTable)
      .where(and(eq(transactionsTable.merchantId, m2.id), isNotNull(transactionsTable.virtualAccountId)));
    if (vaLinked2.c === 0) {
      const va3 = m2VAs[0].id;
      const va4 = m2VAs[1]?.id ?? va3;
      const vaDeposits2 = [
        { vaId: va3, amount: "30000.00", status: "success", hoursAgo: 6 * 24 },
        { vaId: va3, amount: "11200.00", status: "success", hoursAgo: 2 * 24 },
        { vaId: va4, amount: "18500.00", status: "success", hoursAgo: 3 * 24 },
        { vaId: va4, amount: "6750.00",  status: "failed",  hoursAgo: 1 * 24 },
      ];
      for (const d of vaDeposits2) {
        const utrSuffix = Math.random().toString(36).slice(2, 8).toUpperCase();
        await db.insert(transactionsTable).values({
          merchantId: m2.id,
          virtualAccountId: d.vaId,
          type: "deposit",
          status: d.status as "success" | "failed" | "pending",
          amount: d.amount,
          currency: "INR",
          utr: `VAUTR${Date.now()}${utrSuffix}`,
          description: `Deposit via Virtual Account`,
          createdAt: new Date(Date.now() - d.hoursAgo * 3600000),
        });
      }
    }
  }
  console.log("VA-linked transactions seeded");

  // ── Provider-linked demo transactions — merchant-scoped guard ────────────
  // Seeds transactions with a `provider` field set so the "Volume by Provider"
  // dashboard widget has data to display in the demo environment.
  {
    const [provTxCount] = await db
      .select({ c: count() })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.merchantId, m1.id), sql`${transactionsTable.provider} IS NOT NULL`));

    if (provTxCount.c === 0) {
      const DEMO_PROVIDERS = ["google_pay", "phonepe", "paytm", "bharat_pe", "upi_id"];
      const statuses: Array<"success" | "failed" | "pending"> = ["success", "success", "success", "failed", "pending"];
      for (let i = 0; i < 40; i++) {
        const merchantId = i % 3 === 0 ? m2.id : m1.id;
        const provider = DEMO_PROVIDERS[i % DEMO_PROVIDERS.length];
        const status = statuses[Math.floor(Math.random() * statuses.length)];
        const amount = (Math.random() * 18000 + 500).toFixed(2);
        const daysAgo = Math.floor(Math.random() * 30);
        const utrSuffix = Math.random().toString(36).slice(2, 10).toUpperCase();
        await db.insert(transactionsTable).values({
          merchantId,
          type: "deposit",
          status,
          amount,
          currency: "INR",
          provider,
          utr: `PVRUTR${Date.now()}${utrSuffix}`,
          description: `Deposit via ${provider.replace(/_/g, " ")}`,
          createdAt: new Date(Date.now() - daysAgo * 86400000 - Math.random() * 86400000),
        });
      }
    }
  }
  console.log("Provider-linked transactions seeded");

  // ── API Keys — merchant-scoped guard ────────────────────────────────────
  const [m1KeyCount] = await db.select({ c: count() }).from(apiKeysTable).where(eq(apiKeysTable.merchantId, m1.id));
  if (m1KeyCount.c === 0) {
    await db.insert(apiKeysTable).values([
      {
        merchantId: m1.id,
        apiKey: "rasokart_live_demo_key_m1_0001",
        secretKey: "rasokart_secret_demo_m1_live_xK9mP2nQ7rL",
        keyPrefix: "rasokart_live_demo",
        isActive: true,
        lastUsedAt: new Date(Date.now() - 2 * 86400000),
      },
      {
        merchantId: m1.id,
        apiKey: "rasokart_test_demo_key_m1_0002",
        secretKey: "rasokart_secret_demo_m1_test_yR3wS8vT1uE",
        keyPrefix: "rasokart_test_demo",
        isActive: true,
        lastUsedAt: null,
      },
      {
        merchantId: m2.id,
        apiKey: "rasokart_live_demo_key_m2_0001",
        secretKey: "rasokart_secret_demo_m2_live_zF5hJ6kM4nC",
        keyPrefix: "rasokart_live_demo",
        isActive: true,
        lastUsedAt: new Date(Date.now() - 5 * 86400000),
      },
    ]);
  }

  // ── Webhooks — upsert config for demo merchants ──────────────────────────
  await db.insert(webhooksTable).values({
    merchantId: m1.id,
    url: "https://demo-business.example.com/webhooks/rasokart",
    isActive: true,
    events: ["payment.success", "payment.failed", "settlement.paid", "settlement.approved"],
    secret: "whsec_demo_m1_rasokart_xK9mP2nQ7rL3wS8",
    secretRotatedAt: new Date(Date.now() - 45 * 86400000),
  }).onConflictDoUpdate({
    target: webhooksTable.merchantId,
    set: {
      url: "https://demo-business.example.com/webhooks/rasokart",
      isActive: true,
      events: ["payment.success", "payment.failed", "settlement.paid", "settlement.approved"],
    },
  });

  const txToday = await db.select({ c: count() }).from(transactionsTable)
    .where(and(eq(transactionsTable.merchantId, m1.id), eq(transactionsTable.type, "deposit")));
  if (txToday[0].c < 5) {
    for (let i = 0; i < 3; i++) {
      await db.insert(transactionsTable).values({
        merchantId: m1.id, type: "deposit", status: "success",
        amount: (Math.random() * 2000 + 200).toFixed(2), currency: "INR",
        utr: `TODAY${Date.now()}${i}`, createdAt: new Date(),
      });
    }
  }
  console.log("Today's deposits seeded");
  } // end demo-data guard (m1 && m2)

  const adCount = await db.select({ c: count() }).from(accountDetailsTable);
  if (adCount[0].c === 0) {
    await db.insert(accountDetailsTable).values({
      type: "bank_account",
      label: "HDFC Collection Account",
      bankName: "HDFC Bank",
      accountNumber: "50200012345678",
      ifsc: "HDFC0001234",
      upiId: "rasokart.collection@hdfc",
      isActive: true,
    });
    console.log("Account details seeded");
  }

  // ── Ledger Entries ────────────────────────────────────────────────────────
  const ledgerCount = await db.select({ c: count() }).from(ledgerEntriesTable);
  if (ledgerCount[0].c === 0 && m1 && m2) {
    // m1 balance = 15000: sequence must close at exactly 15000
    // 0 → +50000 → 50000 → -20000 → 30000 → +25000 → 55000 → -30000 → 25000 → +2000 → 27000 → -12000 → 15000
    const m1Entries = [
      { type: "deposit",    amount:  50000, desc: "Deposit via QR Code: QR-1",                          ref: "transaction" },
      { type: "settlement", amount: -20000, desc: "Settlement approved — Approved and transferred",      ref: "settlement"  },
      { type: "deposit",    amount:  25000, desc: "Deposit via Virtual Account: VA-1",                  ref: "transaction" },
      { type: "settlement", amount: -30000, desc: "Settlement approved — Processed successfully",        ref: "settlement"  },
      { type: "adjustment", amount:   2000, desc: "Credit adjustment — Reversal of duplicate charge",   ref: "manual", createdBy: admin.id },
      { type: "settlement", amount: -12000, desc: "Settlement approved — Verified and approved",         ref: "settlement"  },
    ] as const;

    let bal = 0;
    for (let i = 0; i < m1Entries.length; i++) {
      const e = m1Entries[i];
      const before = bal;
      bal = bal + e.amount;
      const daysAgo = m1Entries.length - i + 2;
      await db.insert(ledgerEntriesTable).values({
        merchantId: m1.id,
        type: e.type,
        amount: e.amount.toFixed(2),
        balanceBefore: before.toFixed(2),
        balanceAfter: bal.toFixed(2),
        referenceType: e.ref,
        description: e.desc,
        createdBy: "createdBy" in e ? (e as any).createdBy : null,
        createdAt: new Date(Date.now() - daysAgo * 86400000),
      });
    }

    // m2 balance = 8500: 0 → +30000 → 30000 → -12500 → 17500 → +15000 → 32500 → -24000 → 8500
    const m2Entries = [
      { type: "deposit",    amount:  30000, desc: "Deposit via QR Code: QR-2",                     ref: "transaction" },
      { type: "settlement", amount: -12500, desc: "Settlement approved — Bank transfer completed",  ref: "settlement"  },
      { type: "deposit",    amount:  15000, desc: "Deposit via Virtual Account: VA-2",             ref: "transaction" },
      { type: "settlement", amount: -24000, desc: "Settlement approved — NEFT transfer done",       ref: "settlement"  },
    ] as const;

    let bal2 = 0;
    for (let i = 0; i < m2Entries.length; i++) {
      const e = m2Entries[i];
      const before = bal2;
      bal2 = bal2 + e.amount;
      const daysAgo = m2Entries.length - i + 2;
      await db.insert(ledgerEntriesTable).values({
        merchantId: m2.id,
        type: e.type,
        amount: e.amount.toFixed(2),
        balanceBefore: before.toFixed(2),
        balanceAfter: bal2.toFixed(2),
        referenceType: e.ref,
        description: e.desc,
        createdBy: null,
        createdAt: new Date(Date.now() - daysAgo * 86400000),
      });
    }
    console.log("Ledger entries seeded");
  }

  // ── Providers ────────────────────────────────────────────────────────────
  const provCount = await db.select({ c: count() }).from(providersTable);
  if (provCount[0].c === 0) {
    const PROVIDERS = [
      { name: "UPI ID",               slug: "upi_id",          category: "upi",     status: "sandbox",     description: "Collect payments via any UPI virtual payment address",        sortOrder: 1  },
      { name: "Google Pay Business",  slug: "google_pay",      category: "upi",     status: "sandbox",     description: "Google Pay for Business — fast UPI collections",             sortOrder: 2  },
      { name: "PhonePe Business",     slug: "phonepe",         category: "upi",     status: "sandbox",     description: "PhonePe Business UPI merchant payments",                     sortOrder: 3  },
      { name: "Paytm Business",       slug: "paytm",           category: "upi",     status: "sandbox",     description: "Paytm for Business — UPI, wallet, and net banking",          sortOrder: 4  },
      { name: "BharatPe",             slug: "bharatpe",        category: "upi",     status: "sandbox",     description: "BharatPe QR — zero MDR UPI collections",                    sortOrder: 5  },
      { name: "Freecharge",           slug: "freecharge",      category: "upi",     status: "sandbox",     description: "Freecharge Business UPI — launching soon",                  sortOrder: 6  },
      { name: "Amazon Pay",           slug: "amazon_pay",      category: "upi",     status: "sandbox",     description: "Amazon Pay UPI merchant checkout — launching soon",          sortOrder: 7  },
      { name: "MobiKwik",             slug: "mobikwik",        category: "upi",     status: "sandbox",     description: "MobiKwik merchant payment gateway — launching soon",         sortOrder: 8  },
      { name: "SBI YONO",             slug: "sbi_yono",        category: "bank",    status: "sandbox",     description: "State Bank of India YONO merchant collection account",       sortOrder: 9  },
      { name: "HDFC SmartHub Vyapar", slug: "hdfc_smarthub",   category: "bank",    status: "sandbox",     description: "HDFC SmartHub Vyapar all-in-one merchant solution",          sortOrder: 10 },
      { name: "ICICI Eazypay",        slug: "icici_eazypay",   category: "bank",    status: "sandbox",     description: "ICICI Bank Eazypay merchant collection gateway",             sortOrder: 11 },
      { name: "Axis Bank Pay",        slug: "axis_pay",        category: "bank",    status: "sandbox",     description: "Axis Bank merchant payment gateway",                         sortOrder: 12 },
      { name: "Kotak Smart Collect",  slug: "kotak_smart",     category: "bank",    status: "sandbox",     description: "Kotak Mahindra Smart Collect merchant digital payments",     sortOrder: 13 },
      { name: "Razorpay",             slug: "razorpay",        category: "gateway", status: "coming_soon", description: "Razorpay full-stack payment gateway (cards, UPI, wallets)", sortOrder: 14 },
      { name: "Cashfree Payments",    slug: "cashfree",        category: "gateway", status: "live",        description: "Cashfree multi-mode payment gateway",                        sortOrder: 15 },
      { name: "PayU",                 slug: "payu",            category: "gateway", status: "live",        description: "PayU merchant payment gateway",                              sortOrder: 16 },
      { name: "EKQR / UPI Gateway",   slug: "ekqr",            category: "gateway", status: "sandbox",     description: "EKQR UPI payment gateway — dynamic QR & auto-credit deposits", sortOrder: 17 },
      { name: "Pine Labs Plural",      slug: "pinelabs",        category: "gateway", status: "sandbox",     description: "Pine Labs Plural payment gateway — cards, UPI, wallets, EMI",  sortOrder: 18 },
      { name: "Pine Labs ONE",         slug: "pinelabs_one",    category: "gateway", status: "live",        description: "Connect your Pine Labs ONE POS/QR merchant account to sync transactions and monitor settlement status", sortOrder: 19 },
      { name: "Paytm Business",        slug: "paytm_merchant",  category: "upi",     status: "sandbox",     description: "Paytm Business portal — mobile OTP portal session connector (read-only transaction sync)", sortOrder: 20 },
    ];
    for (const p of PROVIDERS) {
      await db.insert(providersTable).values(p).onConflictDoUpdate({ target: providersTable.slug, set: { name: p.name, status: p.status, sortOrder: p.sortOrder } });
    }
    console.log("Providers seeded");
  }


  // ── Idempotent upsert for EKQR (ensures it exists even on already-seeded DBs) ─
  await db.insert(providersTable).values({
    name: "EKQR / UPI Gateway", slug: "ekqr", category: "gateway", status: "sandbox",
    description: "EKQR UPI payment gateway — dynamic QR & auto-credit deposits", sortOrder: 17,
  }).onConflictDoUpdate({ target: providersTable.slug, set: { name: "EKQR / UPI Gateway", status: "sandbox", sortOrder: 17 } });

  // ── Idempotent upsert for Pine Labs Plural PG ────────────────────────────────
  // Renamed from "Pine Labs" to "Pine Labs Plural" to clearly distinguish from
  // the separate Pine Labs ONE POS/QR merchant product (pinelabs_one).
  await db.insert(providersTable).values({
    name: "Pine Labs Plural", slug: "pinelabs", category: "gateway", status: "sandbox",
    description: "Pine Labs Plural payment gateway — cards, UPI, wallets, EMI", sortOrder: 18,
  }).onConflictDoUpdate({ target: providersTable.slug, set: { name: "Pine Labs Plural", sortOrder: 18 } });

  // ── Idempotent upsert for Pine Labs ONE (POS/QR merchant account) ────────────
  // Pine Labs ONE (one.pinelabs.com) is a separate product from Pine Labs Plural PG.
  // Authentication uses the portal_session_connector (Playwright browser automation),
  // NOT partner API credentials. Status: "live" so resolveVisible() returns true for
  // all merchants by default — merchants can connect their own Pine Labs ONE accounts.
  await db.insert(providersTable).values({
    name: "Pine Labs ONE", slug: "pinelabs_one", category: "gateway", status: "live",
    description: "Connect your Pine Labs ONE POS/QR merchant account to sync transactions and monitor settlement status",
    sortOrder: 19,
  }).onConflictDoUpdate({ target: providersTable.slug, set: {
    name: "Pine Labs ONE", category: "gateway", status: "live",
    description: "Connect your Pine Labs ONE POS/QR merchant account to sync transactions and monitor settlement status",
    sortOrder: 19,
  } });

  // ── Idempotent upsert for Paytm Business (portal session connector) ─────────
  // Paytm Business (business.paytm.com) — portal_session_connector using
  // registered mobile + OTP login via browser automation. Status: live so that
  // merchants can see the "Paytm Business Merchant Connector" card on the Connect
  // page. The adapter is fully operational; dry_run=true and auto_credited=false
  // are enforced at all times. Changing status to "live" makes resolveVisible()
  // return true for all merchants (no per-merchant visibility override needed).
  await db.insert(providersTable).values({
    name: "Paytm Business Merchant Connector", slug: "paytm_merchant", category: "upi", status: "live",
    description: "Connect your Paytm Business account with Mobile Number + OTP to sync transaction history (read-only)", sortOrder: 20,
  }).onConflictDoUpdate({ target: providersTable.slug, set: { name: "Paytm Business Merchant Connector", category: "upi", status: "live", description: "Connect your Paytm Business account with Mobile Number + OTP to sync transaction history (read-only)", sortOrder: 20 } });

  // ── Idempotent upsert for Pine Labs provider_integrations row ─────────────
  // Pine Labs is a gateway-category platform integration; it is not UPI/bank so
  // it is NOT included in the UPI backfill loop below. Seed it here so admins
  // can enable/configure it from the payment-gateways admin panel immediately.
  {
    const [existingPinelabs] = await db.select({ id: providerIntegrationsTable.id })
      .from(providerIntegrationsTable)
      .where(eq(providerIntegrationsTable.providerKey, "pinelabs"))
      .limit(1);
    if (!existingPinelabs) {
      await db.insert(providerIntegrationsTable).values({
        providerKey: "pinelabs",
        providerNameInternal: "Pine Labs Plural",
        displayNamePublic: "Pine Labs",
        environment: "test",
        isEnabled: false,
        isCustom: false,
        productType: "payin",
        supportsDynamicQr: false,
        supportsStaticQr: false,
        supportsPaymentLinks: false,
        supportsWebhooks: false,
      }).onConflictDoNothing();
    }
  }

  // Note: provider_integrations UPI columns (is_custom, *_encrypted, etc) are
  // now guaranteed by ensureSchemaGuard() above — see lib/schemaGuard.ts.

  // ── UPI Gateways consolidation: ensure every UPI/Bank UPI provider has a matching
  // provider_integrations row so it's fully configurable from the UPI Gateways admin page.
  // Merchant-scoped guard pattern doesn't apply here (global catalog); use per-key existence
  // check so this is safe to re-run and never overwrites admin-entered config.
  const upiProviderRows = await db.select().from(providersTable)
    .where(inArray(providersTable.category, ["upi", "bank"]));
  const ekqrRow = await db.select().from(providersTable).where(eq(providersTable.slug, "ekqr")).limit(1);
  for (const p of [...upiProviderRows, ...ekqrRow]) {
    const [existingIntegration] = await db.select({ id: providerIntegrationsTable.id })
      .from(providerIntegrationsTable).where(eq(providerIntegrationsTable.providerKey, p.slug)).limit(1);
    if (!existingIntegration) {
      await db.insert(providerIntegrationsTable).values({
        providerKey: p.slug,
        providerNameInternal: p.name,
        displayNamePublic: "RasoKart UPI Collection",
        environment: "test",
        isEnabled: p.status === "live",
        isCustom: false,
        supportsDynamicQr: true,
        supportsStaticQr: true,
        supportsPaymentLinks: p.category === "upi",
        supportsWebhooks: false,
      }).onConflictDoNothing();
    }
  }
  console.log("UPI gateway integrations backfilled");

  // ── Merchant Connections (demo data) ──────────────────────────────────────
  const [connSeedMerchant] = await db.select({ id: merchantsTable.id }).from(merchantsTable).where(eq(merchantsTable.email, "merchant2@demo.com")).limit(1);
  if (connSeedMerchant) {
    const existingConns = await db.select({ c: count() }).from(merchantConnectionsTable).where(eq(merchantConnectionsTable.merchantId, connSeedMerchant.id));
    if (existingConns[0].c === 0) {
      await db.insert(merchantConnectionsTable).values([
        { merchantId: connSeedMerchant.id, provider: "google_pay", credentials: JSON.stringify({ vpa: "merchant2@okaxis" }), monthlyLimit: "500000", isActive: true },
        { merchantId: connSeedMerchant.id, provider: "phonepe",    credentials: JSON.stringify({ vpa: "merchant2@ybl" }),   monthlyLimit: "300000", isActive: true },
        { merchantId: connSeedMerchant.id, provider: "upi_id",     credentials: "merchant2@hdfc",                           monthlyLimit: "0",      isActive: false },
      ]);
      console.log("Merchant connections seeded");
    }
  }

  // ── Connection-linked demo deposits — merchant-scoped guard ───────────────
  // Seeds deposits that have a non-null connectionId so the "Payment Gateway"
  // badge on the deposit detail panel and the gateway column on the deposits
  // table resolve to a real label (payinGatewayLabel) end-to-end.
  //
  // This cannot be handled by the connectionId backfill above because the
  // backfill's temporal guard (connection.created_at <= transaction.created_at)
  // never matches seed data: connections are inserted at "now" but transactions
  // are backdated up to 30 days, so the backfill always skips them.
  if (m2) {
    const [connLinkedCount] = await db
      .select({ c: count() })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.merchantId, m2.id), sql`${transactionsTable.connectionId} IS NOT NULL`));

    if (connLinkedCount.c === 0) {
      const connRows = await db
        .select({ id: merchantConnectionsTable.id, provider: merchantConnectionsTable.provider })
        .from(merchantConnectionsTable)
        .where(and(
          eq(merchantConnectionsTable.merchantId, m2.id),
          eq(merchantConnectionsTable.isActive, true),
        ));

      const gpConn = connRows.find(c => c.provider === "google_pay");
      const ppConn = connRows.find(c => c.provider === "phonepe");

      const CONN_LINKED_DEPOSITS: Array<{
        connectionId: number;
        amount: string;
        status: "success" | "failed" | "pending";
        utr: string;
        description: string;
        daysAgo: number;
      }> = [];

      if (gpConn) {
        CONN_LINKED_DEPOSITS.push(
          { connectionId: gpConn.id, amount: "4750.00", status: "success", utr: `GPDEMO${Date.now()}1`, description: "Deposit via Google Pay", daysAgo: 3 },
          { connectionId: gpConn.id, amount: "1200.50", status: "success", utr: `GPDEMO${Date.now()}2`, description: "Deposit via Google Pay", daysAgo: 1 },
        );
      }
      if (ppConn) {
        CONN_LINKED_DEPOSITS.push(
          { connectionId: ppConn.id, amount: "8900.00", status: "success", utr: `PPDEMO${Date.now()}1`, description: "Deposit via PhonePe", daysAgo: 7 },
          { connectionId: ppConn.id, amount: "320.75", status: "failed",  utr: `PPDEMO${Date.now()}2`, description: "Deposit via PhonePe", daysAgo: 2 },
        );
      }

      for (const d of CONN_LINKED_DEPOSITS) {
        await db.insert(transactionsTable).values({
          merchantId: m2.id,
          type: "deposit",
          status: d.status,
          amount: d.amount,
          currency: "INR",
          connectionId: d.connectionId,
          utr: d.utr,
          description: d.description,
          createdAt: new Date(Date.now() - d.daysAgo * 86400000),
        });
      }
      logger.info("Connection-linked demo deposits seeded");
    }
  }

  // ── Notifications ─────────────────────────────────────────────────────────
  const notifCount = await db.select({ c: count() }).from(notificationsTable);
  if (notifCount[0].c === 0) {
    // Seed a few sample notifications for merchant1 (user ID will be merchant1's user)
    const [m1User] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, "merchant@demo.com")).limit(1);
    const [m2User] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, "merchant2@demo.com")).limit(1);
    if (m1User && m2User) {
      const NOTIF_SAMPLES = [
        {
          userId: m1User.id,
          type: "settlement_paid",
          title: "Settlement Paid",
          body: "Your settlement of ₹12,500 has been paid. Reference: REF20240601001",
          metadata: { settlementId: 1, referenceNumber: "REF20240601001" },
          isRead: true,
          createdAt: new Date(Date.now() - 20 * 86400000),
        },
        {
          userId: m1User.id,
          type: "settlement_approved",
          title: "Settlement Approved",
          body: "Your settlement of ₹7,300 has been approved. Disbursement will be initiated shortly.",
          metadata: { settlementId: 5, amount: 7300 },
          isRead: true,
          createdAt: new Date(Date.now() - 5 * 86400000),
        },
        {
          userId: m1User.id,
          type: "plan_expiring",
          title: "Plan Expiring in 7 Days",
          body: "Your Starter plan expires soon. Contact support to renew before your access is interrupted.",
          metadata: { planName: "Starter", daysLeft: 7 },
          isRead: false,
          createdAt: new Date(Date.now() - 1 * 86400000),
        },
        {
          userId: m1User.id,
          type: "system_notice",
          title: "Scheduled Maintenance",
          body: "RasoKart will undergo scheduled maintenance on June 15, 2026 between 2:00 AM – 4:00 AM IST. Payments will be unaffected.",
          metadata: { broadcastBy: "admin@rasokart.com" },
          isRead: false,
          createdAt: new Date(Date.now() - 3 * 3600000),
        },
        {
          userId: m2User.id,
          type: "settlement_paid",
          title: "Settlement Paid",
          body: "Your settlement of ₹9,750 has been paid. Reference: REF20240607001",
          metadata: { referenceNumber: "REF20240607001" },
          isRead: false,
          createdAt: new Date(Date.now() - 1 * 86400000),
        },
        {
          userId: m2User.id,
          type: "system_notice",
          title: "Scheduled Maintenance",
          body: "RasoKart will undergo scheduled maintenance on June 15, 2026 between 2:00 AM – 4:00 AM IST. Payments will be unaffected.",
          metadata: { broadcastBy: "admin@rasokart.com" },
          isRead: false,
          createdAt: new Date(Date.now() - 3 * 3600000),
        },
      ];
      for (const n of NOTIF_SAMPLES) {
        await db.insert(notificationsTable).values(n);
      }
      console.log("Notifications seeded");
    }
  }

  // ── Reconciliation demo run ──────────────────────────────────────────────────
  {
    const [existing] = await db
      .select({ id: reconciliationRunsTable.id })
      .from(reconciliationRunsTable)
      .limit(1);

    if (!existing) {
      const [m1] = await db.select({ id: merchantsTable.id }).from(merchantsTable).limit(1);
      if (m1) {
        const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
        const today = new Date().toISOString().slice(0, 10);

        const [run] = await db.insert(reconciliationRunsTable).values({
          merchantId: null,
          dateFrom: thirtyDaysAgo,
          dateTo: today,
          totalDeposits: 8,
          totalSettlements: 6,
          totalMatched: 5,
          totalUnmatched: 4,
          matchedAmount: "87500.00",
          unmatchedAmount: "22300.00",
          status: "complete",
          triggeredBy: "auto",
          createdBy: null,
          notes: "Demo seed run",
        }).returning();

        // Fetch real transactions and settlements to link in seed items
        const txns = await db
          .select({ id: transactionsTable.id, amount: transactionsTable.amount, utr: transactionsTable.utr, merchantId: transactionsTable.merchantId })
          .from(transactionsTable)
          .limit(8);
        const setts = await db
          .select({ id: settlementsTable.id, amount: settlementsTable.requestedAmount, merchantId: settlementsTable.merchantId })
          .from(settlementsTable)
          .limit(6);

        const items = [];
        // 5 matched pairs
        for (let i = 0; i < Math.min(5, txns.length, setts.length); i++) {
          items.push({
            runId: run.id,
            transactionId: txns[i].id,
            settlementId: setts[i].id,
            merchantId: txns[i].merchantId,
            status: "matched",
            amount: Number(txns[i].amount).toFixed(2),
            matchedAt: new Date(),
            notes: `Deposit UTR: ${txns[i].utr}`,
          });
        }
        // 3 unmatched deposits
        for (let i = 5; i < Math.min(8, txns.length); i++) {
          items.push({
            runId: run.id,
            transactionId: txns[i].id,
            settlementId: null,
            merchantId: txns[i].merchantId,
            status: "unmatched_deposit",
            amount: Number(txns[i].amount).toFixed(2),
            matchedAt: null,
            notes: `No matching settlement found for UTR: ${txns[i].utr}`,
          });
        }
        // 1 unmatched settlement
        if (setts.length >= 6) {
          items.push({
            runId: run.id,
            transactionId: null,
            settlementId: setts[5].id,
            merchantId: setts[5].merchantId,
            status: "unmatched_settlement",
            amount: Number(setts[5].amount ?? "5000").toFixed(2),
            matchedAt: null,
            notes: `No matching deposit found for settlement #${setts[5].id}`,
          });
        }

        if (items.length > 0) {
          await db.insert(reconciliationItemsTable).values(items);
        }
        console.log("Reconciliation run seeded");
      }
    }
  }

  // System config defaults — idempotent: only insert if key doesn't exist
  for (const [key, value] of Object.entries(SYSTEM_CONFIG_DEFAULTS)) {
    await db
      .insert(systemConfigTable)
      .values({ key, value })
      .onConflictDoNothing();
  }
  console.log("System config defaults seeded");

  // Backfill attribution on legacy EKQR config rows that predate the
  // updatedByEmail column (they were seeded before "last changed by" tracking
  // was added, so the admin UI would otherwise never show a "last changed by"
  // line for them). Only touches rows still missing attribution — once an
  // admin performs a real save, updatedByEmail is overwritten with their
  // email and this backfill no longer matches that row.
  const ekqrConfigKeys = [
    SYSTEM_CONFIG_KEYS.EKQR_API_KEY,
    SYSTEM_CONFIG_KEYS.EKQR_ENABLED,
    SYSTEM_CONFIG_KEYS.EKQR_WEBHOOK_SECRET,
    SYSTEM_CONFIG_KEYS.EKQR_ENV,
  ];
  await db
    .update(systemConfigTable)
    .set({
      updatedByEmail: "system (legacy config)",
      // Preserve the original updatedAt instead of letting $onUpdate bump it
      // to "now" for a row we didn't actually just edit.
      updatedAt: sql`${systemConfigTable.updatedAt}`,
    })
    .where(and(inArray(systemConfigTable.key, ekqrConfigKeys), isNull(systemConfigTable.updatedByEmail)));

  // Seed system settings defaults (idempotent)
  await db
    .insert(systemSettingsTable)
    .values({ key: "finance_report_email", value: null })
    .onConflictDoNothing();

  await db
    .insert(systemSettingsTable)
    .values({ key: "reconciliation_schedule", value: "daily" })
    .onConflictDoNothing();

  // Seed delivery success-rate alert threshold (default 50 %).
  // Admins can change this value in Admin → Settings → System Settings.
  await db
    .insert(systemSettingsTable)
    .values({ key: "delivery_success_rate_alert_threshold", value: "50" })
    .onConflictDoNothing();

  // Partial unique index for provider limit notification deduplication.
  // Enforces at most one provider_limit_warning and one provider_limit_reached
  // per (userId, provider, calendar month), making onConflictDoNothing() reliable.
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS notifications_provider_limit_dedup_idx
      ON notifications(user_id, type, (metadata->>'provider'), (metadata->>'monthKey'))
      WHERE type IN ('provider_limit_warning', 'provider_limit_reached')
  `);

  // Deduplication index for provider_limit_reset: one reset notification per
  // provider per calendar month (keyed by currentMonthKey in metadata).
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS notifications_provider_limit_reset_dedup_idx
      ON notifications(user_id, (metadata->>'provider'), (metadata->>'currentMonthKey'))
      WHERE type = 'provider_limit_reset'
  `);

  // Dedup index: at most one report_delivery_low_success_rate alert per admin user
  // per schedule per calendar day (dedupeKey = "rate_alert_<scheduleId>_<YYYY-MM-DD>").
  // Enforces the ~24 h cool-down window for the delivery success-rate alert scheduler.
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS notifications_delivery_rate_alert_dedup_idx
      ON notifications(user_id, type, (metadata->>'dedupeKey'))
      WHERE type = 'report_delivery_low_success_rate'
  `);

  // Backfill connectionId on historical transactions that have a provider but no connectionId.
  // Idempotent: WHERE clause limits to rows where connection_id IS NULL AND provider IS NOT NULL.
  //
  // Tie-break rationale: when a merchant has multiple connections for the same provider
  // (e.g. after rotating credentials), we prefer the connection that was *active at the time
  // the transaction was recorded*: filter to connections created before the transaction and
  // not yet deactivated at that time (deactivated_at IS NULL OR deactivated_at > transactions.created_at).
  // Among eligible connections we ORDER BY created_at ASC so the oldest qualifying connection
  // is chosen, matching the most likely provider in use at that moment.
  await db.execute(sql`
    UPDATE transactions
    SET connection_id = (
      SELECT id
      FROM merchant_connections
      WHERE merchant_id    = transactions.merchant_id
        AND provider       = transactions.provider
        AND created_at    <= transactions.created_at
        AND (deactivated_at IS NULL OR deactivated_at > transactions.created_at)
      ORDER BY created_at ASC
      LIMIT 1
    )
    WHERE connection_id IS NULL
      AND provider IS NOT NULL
  `);
  console.log("Connection ID backfill complete.");

  // Backfill secret_rotated_at on webhooks rows for merchants who rotated their
  // callback secret before the secret_rotated_at column was added.
  await db.execute(sql`
    UPDATE webhooks
    SET secret_rotated_at = merchants.callback_secret_updated_at
    FROM merchants
    WHERE webhooks.merchant_id = merchants.id
      AND webhooks.secret_rotated_at IS NULL
      AND merchants.callback_secret_updated_at IS NOT NULL
  `);
  console.log("Webhook secret_rotated_at backfill complete.");

  // Backfill delivery_cycle_id on historical scheduled_audit_report_logs rows.
  // Idempotent: only touches rows WHERE delivery_cycle_id IS NULL.
  //
  // Strategy:
  //   - Non-retry rows each get a fresh UUID via gen_random_uuid().
  //   - Retry rows inherit the UUID of the nearest preceding non-retry row
  //     for the same schedule_id (by sent_at), first looking among rows
  //     being assigned in this run, then among already-assigned rows.
  //     If no preceding non-retry row exists at all, a fresh UUID is used
  //     as a fallback so the row never stays null.
  await db.execute(sql`
    WITH non_retry_assignments AS (
      SELECT
        id,
        schedule_id,
        sent_at,
        gen_random_uuid()::text AS cycle_id
      FROM "scheduled_audit_report_logs"
      WHERE delivery_cycle_id IS NULL
        AND is_retry = false
    ),
    retry_assignments AS (
      SELECT
        r.id,
        COALESCE(
          -- Inherit from a non-retry row being assigned in this run
          (
            SELECT n.cycle_id
            FROM non_retry_assignments n
            WHERE n.schedule_id = r.schedule_id
              AND n.sent_at <= r.sent_at
            ORDER BY n.sent_at DESC
            LIMIT 1
          ),
          -- Fall back to an already-assigned non-retry row in the same schedule
          (
            SELECT existing.delivery_cycle_id
            FROM "scheduled_audit_report_logs" existing
            WHERE existing.schedule_id = r.schedule_id
              AND existing.is_retry = false
              AND existing.delivery_cycle_id IS NOT NULL
              AND existing.sent_at <= r.sent_at
            ORDER BY existing.sent_at DESC
            LIMIT 1
          ),
          -- Last resort: give the orphan retry its own fresh UUID
          gen_random_uuid()::text
        ) AS cycle_id
      FROM "scheduled_audit_report_logs" r
      WHERE r.delivery_cycle_id IS NULL
        AND r.is_retry = true
    ),
    all_assignments AS (
      SELECT id, cycle_id FROM non_retry_assignments
      UNION ALL
      SELECT id, cycle_id FROM retry_assignments
    )
    UPDATE "scheduled_audit_report_logs"
    SET delivery_cycle_id = all_assignments.cycle_id
    FROM all_assignments
    WHERE "scheduled_audit_report_logs".id = all_assignments.id
  `);
  console.log("Delivery cycle ID backfill complete.");

  // ── Credential-event backfill for pre-audit API keys ─────────────────────
  // API keys created before audit logging was introduced have no entries in
  // credential_events. Idempotent: NOT EXISTS guards prevent duplicate rows.
  // Actor is set to (0, 'system/migration') because the original actor is unknown.
  await db.execute(sql`
    INSERT INTO credential_events
      (merchant_id, event_type, actor_id, actor_email, key_prefix, ip_address, created_at)
    SELECT
      ak.merchant_id,
      'api_key_generated',
      0,
      'system/migration',
      ak.key_prefix,
      NULL,
      ak.created_at
    FROM api_keys ak
    WHERE NOT EXISTS (
      SELECT 1 FROM credential_events ce
      WHERE ce.merchant_id = ak.merchant_id
        AND ce.event_type  = 'api_key_generated'
        AND ce.key_prefix  = ak.key_prefix
    )
  `);

  await db.execute(sql`
    INSERT INTO credential_events
      (merchant_id, event_type, actor_id, actor_email, key_prefix, ip_address, created_at)
    SELECT
      ak.merchant_id,
      'api_key_revoked',
      0,
      'system/migration',
      ak.key_prefix,
      NULL,
      ak.revoked_at
    FROM api_keys ak
    WHERE ak.revoked_at IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM credential_events ce
        WHERE ce.merchant_id = ak.merchant_id
          AND ce.event_type  = 'api_key_revoked'
          AND ce.key_prefix  = ak.key_prefix
      )
  `);
  console.log("Credential events backfill complete.");

  // ── Credential Events — demo history for admin view ──────────────────────
  const credEvRows = m1
    ? await db.select({ c: count() }).from(credentialEventsTable).where(eq(credentialEventsTable.merchantId, m1.id))
    : [{ c: 1 }];
  const [credEvCount] = credEvRows;
  if (credEvCount.c === 0 && m1 && m2) {
    const adminUser = admin;
    const merchantUser = await db.select().from(usersTable)
      .where(eq(usersTable.email, "merchant@demo.com")).limit(1).then(r => r[0]);
    const merchantUser2 = await db.select().from(usersTable)
      .where(eq(usersTable.email, "merchant2@demo.com")).limit(1).then(r => r[0]);

    if (adminUser && merchantUser && merchantUser2) {
      await db.insert(credentialEventsTable).values([
        // m1 events — oldest first (newest first is query ordering)
        {
          merchantId: m1.id,
          eventType: "api_key_generated",
          actorId: merchantUser.id,
          actorEmail: merchantUser.email,
          keyPrefix: "rasokart_live_demo",
          ipAddress: "103.21.44.x",
          createdAt: new Date(Date.now() - 90 * 86400000),
        },
        {
          merchantId: m1.id,
          eventType: "callback_secret_rotated",
          actorId: merchantUser.id,
          actorEmail: merchantUser.email,
          keyPrefix: null,
          ipAddress: "103.21.44.x",
          createdAt: new Date(Date.now() - 75 * 86400000),
        },
        {
          merchantId: m1.id,
          eventType: "api_key_generated",
          actorId: merchantUser.id,
          actorEmail: merchantUser.email,
          keyPrefix: "rasokart_test_demo",
          ipAddress: "103.21.44.x",
          createdAt: new Date(Date.now() - 60 * 86400000),
        },
        {
          merchantId: m1.id,
          eventType: "api_key_revoked",
          actorId: adminUser.id,
          actorEmail: adminUser.email,
          keyPrefix: "rasokart_live_demo",
          ipAddress: "45.33.32.x",
          createdAt: new Date(Date.now() - 30 * 86400000),
        },
        {
          merchantId: m1.id,
          eventType: "api_key_generated",
          actorId: merchantUser.id,
          actorEmail: merchantUser.email,
          keyPrefix: "rasokart_live_demo",
          ipAddress: "103.21.44.x",
          createdAt: new Date(Date.now() - 15 * 86400000),
        },
        {
          merchantId: m1.id,
          eventType: "callback_secret_rotated",
          actorId: adminUser.id,
          actorEmail: adminUser.email,
          keyPrefix: null,
          ipAddress: "45.33.32.x",
          createdAt: new Date(Date.now() - 5 * 86400000),
        },
        // m2 events
        {
          merchantId: m2.id,
          eventType: "api_key_generated",
          actorId: merchantUser2.id,
          actorEmail: merchantUser2.email,
          keyPrefix: "rasokart_live_demo",
          ipAddress: "198.51.100.x",
          createdAt: new Date(Date.now() - 45 * 86400000),
        },
        {
          merchantId: m2.id,
          eventType: "api_key_revoked",
          actorId: adminUser.id,
          actorEmail: adminUser.email,
          keyPrefix: "rasokart_live_demo",
          ipAddress: "45.33.32.x",
          createdAt: new Date(Date.now() - 20 * 86400000),
        },
        {
          merchantId: m2.id,
          eventType: "api_key_generated",
          actorId: merchantUser2.id,
          actorEmail: merchantUser2.email,
          keyPrefix: "rasokart_live_demo",
          ipAddress: "198.51.100.x",
          createdAt: new Date(Date.now() - 10 * 86400000),
        },
      ]);
    }
    console.log("Credential events seeded");
  }

  // ── Merchant Wallets — seeded with realistic demo balances ───────────────
  if (m1 && m2) {
    const walletsData = [
      {
        merchantId: m1.id,
        availableBalance: "15420.50",
        pendingBalance:   "8300.00",
        holdBalance:      "2000.00",
        settlementBalance: "0.00",
        payoutBalance:    "0.00",
        totalCollection:  "85200.00",
        totalPayout:      "60000.00",
        totalCharges:     "2550.00",
        totalRefunds:     "1200.00",
        totalReversals:   "500.00",
      },
      {
        merchantId: m2.id,
        availableBalance: "28750.00",
        pendingBalance:   "12100.00",
        holdBalance:      "5000.00",
        settlementBalance: "0.00",
        payoutBalance:    "0.00",
        totalCollection:  "182500.00",
        totalPayout:      "135000.00",
        totalCharges:     "6200.00",
        totalRefunds:     "3400.00",
        totalReversals:   "1100.00",
      },
    ];

    for (const w of walletsData) {
      const existing = await db.select({ id: merchantWalletsTable.id })
        .from(merchantWalletsTable)
        .where(eq(merchantWalletsTable.merchantId, w.merchantId))
        .limit(1);

      if (existing.length === 0) {
        await db.insert(merchantWalletsTable).values(w);

        // Seed a few representative ledger entries
        const ledgerEntries = [
          { txnType: "pending_credit",      bucket: "pending",    amount: "5000.00", desc: "Payment received via UPI" },
          { txnType: "settlement_transfer", bucket: "available",  amount: "12000.00", desc: "Settlement approved — funds moved to available" },
          { txnType: "withdrawal_debit",    bucket: "available",  amount: "-8000.00", desc: "Withdrawal processed to bank account" },
          { txnType: "charge",              bucket: "available",  amount: "-250.00",  desc: "Platform fee (monthly)" },
          { txnType: "refund",              bucket: "available",  amount: "1200.00",  desc: "Refund credited to wallet" },
        ];
        for (let i = 0; i < ledgerEntries.length; i++) {
          const le = ledgerEntries[i];
          const dayOffset = (ledgerEntries.length - i) * 3;
          await db.insert(walletLedgerTable).values({
            merchantId: w.merchantId,
            txnType: le.txnType,
            bucket: le.bucket,
            amount: le.amount,
            availableBefore: "0.00",
            availableAfter:  "0.00",
            pendingBefore:   "0.00",
            pendingAfter:    "0.00",
            description: le.desc,
            createdBy: null,
            createdAt: new Date(Date.now() - dayOffset * 86400000),
          });
        }
      }
    }
    console.log("Merchant wallets seeded");
  }

  // ── Merchant Verifications (demo data) ─────────────────────────────────────
  if (m1) {
    const [existingV1] = await db
      .select({ id: merchantVerificationsTable.id })
      .from(merchantVerificationsTable)
      .where(eq(merchantVerificationsTable.merchantId, m1.id))
      .limit(1);
    if (!existingV1) {
      const now = new Date();
      await db.insert(merchantVerificationsTable).values({
        merchantId: m1.id,
        status: "approved",
        businessName: "Demo Business Pvt Ltd",
        ownerName: "Demo Owner",
        mobile: "+91 9876543210",
        email: "merchant@demo.com",
        pan: "ABCDE1234F",
        gst: "07ABCDE1234F1Z5",
        businessType: "private_limited",
        websiteUrl: "https://demo.example.com",
        address: "123, Demo Street, Mumbai, Maharashtra - 400001",
        expectedMonthlyVolume: "10L-1Cr",
        useCase: "Online retail payments and subscription billing for SaaS products",
        bankAccountName: "Demo Business Pvt Ltd",
        bankAccountNumber: "1234567890123456",
        ifscCode: "HDFC0001234",
        upiId: "demo@hdfc",
        adminNote: "Verified on onboarding",
        submittedAt: now,
        reviewedAt: now,
      });
      await db.update(merchantsTable).set({ verificationStatus: "approved" }).where(eq(merchantsTable.id, m1.id));
      console.log("Demo merchant 1 verification seeded");
    }
  }

  if (m2) {
    const [existingV2] = await db
      .select({ id: merchantVerificationsTable.id })
      .from(merchantVerificationsTable)
      .where(eq(merchantVerificationsTable.merchantId, m2.id))
      .limit(1);
    if (!existingV2) {
      const now = new Date();
      await db.insert(merchantVerificationsTable).values({
        merchantId: m2.id,
        status: "approved",
        businessName: "Merchant Two Enterprises",
        ownerName: "Merchant Two",
        mobile: "+91 9988776655",
        email: "merchant2@demo.com",
        pan: "XYZAB9876G",
        gst: "27XYZAB9876G1Z1",
        businessType: "sole_proprietorship",
        websiteUrl: "https://merchant2.example.com",
        address: "456, Business Park, Pune, Maharashtra - 411001",
        expectedMonthlyVolume: "1L-10L",
        useCase: "E-commerce platform payments and vendor payouts",
        bankAccountName: "Merchant Two Enterprises",
        bankAccountNumber: "9876543210987654",
        ifscCode: "ICIC0005678",
        upiId: "merchant2@icici",
        adminNote: "Verified on onboarding",
        submittedAt: now,
        reviewedAt: now,
      });
      await db.update(merchantsTable).set({ verificationStatus: "approved" }).where(eq(merchantsTable.id, m2.id));
      console.log("Demo merchant 2 verification seeded");
    }
  }

  // ── Report Schedules & Delivery Logs — merchant-scoped guard ────────────
  // Seeds one schedule per demo merchant plus 3–5 realistic delivery log
  // entries (mix of success, failure, and auto-pause) so the Scheduled
  // Reports feature is demostrable on a fresh install.
  if (m1 && m2) {
    const now = Date.now();

    const scheduleSeeds = [
      {
        merchantId: m1.id,
        frequency: "weekly" as const,
        format: "xlsx" as const,
        isActive: true,
        dayOfWeek: 1, // Monday
        dayOfMonth: null,
        consecutiveFailures: 0,
        autoPauseAfterFailures: 3,
        lastSentAt: new Date(now - 7 * 86400000),
        nextRunAt: new Date(now + 7 * 86400000),
      },
      {
        merchantId: m2.id,
        frequency: "monthly" as const,
        format: "pdf" as const,
        isActive: true,
        dayOfWeek: null,
        dayOfMonth: 1,
        consecutiveFailures: 0,
        autoPauseAfterFailures: 3,
        lastSentAt: new Date(now - 30 * 86400000),
        nextRunAt: new Date(now + 1 * 86400000),
      },
    ];

    for (const sched of scheduleSeeds) {
      const [existing] = await db
        .select({ id: reportSchedulesTable.id })
        .from(reportSchedulesTable)
        .where(eq(reportSchedulesTable.merchantId, sched.merchantId))
        .limit(1);

      if (existing) continue;

      const [inserted] = await db
        .insert(reportSchedulesTable)
        .values(sched)
        .returning();

      if (!inserted) continue;

      // Seed 3–5 delivery log entries per schedule
      const deliveryLogs: Array<{
        scheduleId: number;
        merchantId: number;
        attemptedAt: Date;
        success: boolean;
        failureReason: string | null;
        isAutoPause: boolean;
        frequency: string;
        format: string;
      }> = [];

      if (sched.frequency === "weekly") {
        // 5 entries: 4 success + 1 failure
        deliveryLogs.push(
          { scheduleId: inserted.id, merchantId: sched.merchantId, attemptedAt: new Date(now - 35 * 86400000), success: true,  failureReason: null, isAutoPause: false, frequency: sched.frequency, format: sched.format },
          { scheduleId: inserted.id, merchantId: sched.merchantId, attemptedAt: new Date(now - 28 * 86400000), success: true,  failureReason: null, isAutoPause: false, frequency: sched.frequency, format: sched.format },
          { scheduleId: inserted.id, merchantId: sched.merchantId, attemptedAt: new Date(now - 21 * 86400000), success: false, failureReason: "SMTP connection timeout", isAutoPause: false, frequency: sched.frequency, format: sched.format },
          { scheduleId: inserted.id, merchantId: sched.merchantId, attemptedAt: new Date(now - 14 * 86400000), success: true,  failureReason: null, isAutoPause: false, frequency: sched.frequency, format: sched.format },
          { scheduleId: inserted.id, merchantId: sched.merchantId, attemptedAt: new Date(now - 7  * 86400000), success: true,  failureReason: null, isAutoPause: false, frequency: sched.frequency, format: sched.format },
        );
      } else {
        // 4 entries: 2 success + 1 failure + 1 auto-pause
        deliveryLogs.push(
          { scheduleId: inserted.id, merchantId: sched.merchantId, attemptedAt: new Date(now - 90 * 86400000), success: true,  failureReason: null,                           isAutoPause: false, frequency: sched.frequency, format: sched.format },
          { scheduleId: inserted.id, merchantId: sched.merchantId, attemptedAt: new Date(now - 60 * 86400000), success: false, failureReason: "Invalid recipient email",       isAutoPause: false, frequency: sched.frequency, format: sched.format },
          { scheduleId: inserted.id, merchantId: sched.merchantId, attemptedAt: new Date(now - 60 * 86400000 + 3600000), success: false, failureReason: "Delivery failed after 3 retries", isAutoPause: true, frequency: sched.frequency, format: sched.format },
          { scheduleId: inserted.id, merchantId: sched.merchantId, attemptedAt: new Date(now - 30 * 86400000), success: true,  failureReason: null,                           isAutoPause: false, frequency: sched.frequency, format: sched.format },
        );
      }

      await db.insert(reportDeliveryLogsTable).values(deliveryLogs);
    }
    console.log("Report schedules and delivery logs seeded");
  }

  // Backfill frequency/format on legacy delivery log rows that pre-date these columns
  const backfillResult = await db.execute(sql`
    UPDATE ${reportDeliveryLogsTable}
    SET
      frequency = ${reportSchedulesTable}.frequency,
      format    = ${reportSchedulesTable}.format
    FROM ${reportSchedulesTable}
    WHERE ${reportDeliveryLogsTable}.schedule_id = ${reportSchedulesTable}.id
      AND (${reportDeliveryLogsTable}.frequency IS NULL OR ${reportDeliveryLogsTable}.format IS NULL)
  `);
  if ((backfillResult.rowCount ?? 0) > 0) {
    console.log(`Backfilled frequency/format on ${backfillResult.rowCount} delivery log row(s).`);
  }

  // ── Policy versions — seed initial v1.0 "published" entries for all 15 policies
  const POLICY_SEEDS = [
    { slug: "privacy-policy",                   title: "Privacy Policy" },
    { slug: "terms-and-conditions",             title: "Terms and Conditions" },
    { slug: "refund-cancellation-policy",       title: "Refund & Cancellation Policy" },
    { slug: "service-delivery-policy",         title: "Service Delivery Policy" },
    { slug: "contact-us",                       title: "Contact Us" },
    { slug: "grievance-redressal-policy",       title: "Grievance Redressal Policy" },
    { slug: "pricing-fees-settlement-policy",  title: "Pricing, Fees & Settlement Policy" },
    { slug: "merchant-agreement",              title: "Merchant Agreement" },
    { slug: "prohibited-businesses",           title: "Prohibited Businesses" },
    { slug: "kyc-aml-policy",                  title: "KYC & AML Policy" },
    { slug: "payment-payout-settlement-policy", title: "Payment, Payout & Settlement Policy" },
    { slug: "chargeback-dispute-policy",       title: "Chargeback & Dispute Policy" },
    { slug: "cookie-policy",                   title: "Cookie Policy" },
    { slug: "security-policy",                 title: "Security & Responsible Disclosure Policy" },
    { slug: "disclaimer",                      title: "Disclaimer" },
  ];
  for (const policy of POLICY_SEEDS) {
    const existing = await db
      .select({ id: policyVersionsTable.id })
      .from(policyVersionsTable)
      .where(eq(policyVersionsTable.slug, policy.slug))
      .limit(1);
    if (existing.length === 0) {
      await db.insert(policyVersionsTable).values({
        slug: policy.slug,
        versionTag: "1.0",
        title: policy.title,
        status: "published",
        effectiveDate: "16 July 2026",
        changelogNotes: "Initial policy publication.",
        updatedByEmail: "admin@rasokart.com",
        publishedAt: new Date("2026-07-16T00:00:00.000Z"),
      });
    }
  }
  console.log("Policy versions seeded");

  // ── IAM migration auto-activation ─────────────────────────────────────────
  // On first startup (no iam_migration_log row), automatically activate RBAC
  // enforcement — no manual admin trigger required. This ensures permissions
  // are enforced from the very first request on every fresh environment.
  //
  // Steps: (1) seed permissions catalog, (2) seed role templates from
  // ROLE_DEFAULT_PERMISSIONS (onConflictDoNothing to preserve future admin
  // edits), (3) backfill any legacy permissionsJson overrides into
  // user_permissions, (4) write the migration log row.
  //
  // On subsequent starts, the iam_migration_log row already exists so this
  // block is skipped — only the reconciliation block below runs to pick up
  // new permission keys added since the initial migration.
  const KNOWN_ROLES_LIST = ["admin", "merchant", "payout_merchant", "payout_admin", "payout_super_admin", "agent", "customer"];
  let [iamMigRow] = await db.select({ id: iamMigrationLogTable.id }).from(iamMigrationLogTable).limit(1);
  if (!iamMigRow) {
    // 1. Seed permissions catalog
    for (const key of ALL_PERMISSION_KEYS) {
      const category = key.split("_")[0] ?? "unknown";
      const isSuperAdminOnly = SUPER_ADMIN_ONLY_PERMISSIONS.has(key);
      await db
        .insert(permissionsTable)
        .values({ key, category, isSuperAdminOnly, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: permissionsTable.key,
          set: { category, isSuperAdminOnly, updatedAt: new Date() },
        });
    }

    // 2. Seed role_permissions from code defaults (onConflictDoNothing = admin edits survive)
    for (const role of KNOWN_ROLES_LIST) {
      const defaults = ROLE_DEFAULT_PERMISSIONS[role] ?? {};
      for (const key of ALL_PERMISSION_KEYS) {
        const isEnabled = (defaults[key] ?? false) === true;
        await db
          .insert(rolePermissionsTable)
          .values({ role, permissionKey: key, isEnabled, updatedByUserId: null })
          .onConflictDoNothing();
      }
    }

    // 3. Backfill legacy permissionsJson overrides → user_permissions
    // Preserves effective access for users whose permissions_json deviated
    // from the role default before the IAM system was introduced.
    const allUsers = await db
      .select({ id: usersTable.id, role: usersTable.role, isSuperAdmin: usersTable.isSuperAdmin, permissionsJson: usersTable.permissionsJson })
      .from(usersTable);
    let backfilledUsers = 0;
    let backfilledOverrides = 0;
    for (const u of allUsers) {
      if (u.isSuperAdmin) continue;
      const legacyMap = u.permissionsJson as Record<string, boolean> | null;
      if (!legacyMap || typeof legacyMap !== "object") continue;
      const roleDefaults = ROLE_DEFAULT_PERMISSIONS[u.role] ?? {};
      let userHadOverride = false;
      for (const [rawKey, legacyValue] of Object.entries(legacyMap)) {
        let key: string = rawKey;
        if (!ALL_PERMISSION_KEYS.includes(rawKey as any)) {
          const mapped = LEGACY_KEY_MAP[rawKey];
          if (!mapped) continue; // truly unknown — skip silently in auto-migration
          key = mapped;
        }
        const roleDefault = roleDefaults[key] ?? false;
        if (legacyValue === roleDefault) continue;
        const effect = legacyValue ? "ALLOW" : "DENY";
        if (effect === "ALLOW" && SUPER_ADMIN_ONLY_PERMISSIONS.has(key)) continue;
        await db
          .insert(userPermissionsTable)
          .values({ userId: u.id, permissionKey: key, effect, updatedByUserId: null })
          .onConflictDoUpdate({
            target: [userPermissionsTable.userId, userPermissionsTable.permissionKey],
            set: { effect, updatedByUserId: null, updatedAt: new Date() },
          });
        backfilledOverrides++;
        userHadOverride = true;
      }
      if (userHadOverride) backfilledUsers++;
    }

    // 4. Write migration log (system-initiated; executedByUserId = null)
    const [userCountRow] = await db.select({ c: count() }).from(usersTable);
    const now = new Date();
    await db.insert(iamMigrationLogTable).values({
      cutoffAt: now,
      executedByUserId: null,
      totalUsers: Number(userCountRow.c),
      snapshotJson: {
        source: "seed_auto_activation",
        roles: KNOWN_ROLES_LIST,
        permissionCount: ALL_PERMISSION_KEYS.length,
        catalogSynced: true,
        backfilledUsers,
        backfilledOverrides,
      },
    });

    logger.info(
      { roles: KNOWN_ROLES_LIST.length, keys: ALL_PERMISSION_KEYS.length, backfilledUsers, backfilledOverrides },
      "iam_auto_activated_on_startup",
    );

    // Refresh iamMigRow so the reconciliation block below runs this start too
    const [freshRow] = await db.select({ id: iamMigrationLogTable.id }).from(iamMigrationLogTable).limit(1);
    iamMigRow = freshRow!;
  }

  // ── IAM catalog auto-sync ──────────────────────────────────────────────────
  // Runs on every start: upserts all ALL_PERMISSION_KEYS into the permissions
  // table and fills any missing role_permissions rows.  The upsert is fully
  // idempotent; new keys added after the initial migration are covered without
  // a re-migration.  The role_permissions insert uses onConflictDoNothing so
  // admin-customised role templates are never overwritten.
  if (iamMigRow) {
    // ── 1. Sync permissions catalog (always — idempotent upsert) ────────────
    for (const key of ALL_PERMISSION_KEYS) {
      const category = key.split("_")[0] ?? "unknown";
      const isSuperAdminOnly = SUPER_ADMIN_ONLY_PERMISSIONS.has(key);
      await db
        .insert(permissionsTable)
        .values({ key, category, isSuperAdminOnly, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: permissionsTable.key,
          set: { category, isSuperAdminOnly, updatedAt: new Date() },
        });
    }
    logger.info({ keyCount: ALL_PERMISSION_KEYS.length }, "iam_catalog_auto_synced_on_start");

    // ── 2. Insert any role_permissions rows that are MISSING ────────────────
    // This handles keys added to ALL_PERMISSION_KEYS after the original migration
    // ran — without this, new keys would be absent from role_permissions and
    // requirePermission would silently deny legitimate users.
    //
    // IMPORTANT: We use onConflictDoNothing() here, never onConflictDoUpdate().
    // Admin-edited role templates (via PUT /api/iam/roles/:role/:key) must
    // survive restarts and deploys. Overwriting existing rows would wipe those
    // deliberate customisations silently on every server start.
    const KNOWN_ROLES = ["admin", "merchant", "payout_merchant", "payout_admin", "payout_super_admin", "agent", "customer"];
    for (const role of KNOWN_ROLES) {
      const defaults = ROLE_DEFAULT_PERMISSIONS[role] ?? {};
      for (const key of ALL_PERMISSION_KEYS) {
        const isEnabled = (defaults[key] ?? false) === true;
        await db
          .insert(rolePermissionsTable)
          .values({ role, permissionKey: key, isEnabled, updatedByUserId: null })
          .onConflictDoNothing();
      }
    }
    logger.info({ roles: KNOWN_ROLES.length, keys: ALL_PERMISSION_KEYS.length }, "iam_role_permissions_reconciled_on_start");

    // ── 3b. Apply targeted role permission corrections ────────────────────────
    // These use onConflictDoUpdate (not DoNothing) to enforce specific security-
    // policy corrections that override any previous DB state for the named key.
    // Each entry represents a deliberate, documented policy decision — not an
    // accidental omission. Add entries here when ROLE_DEFAULT_PERMISSIONS changes
    // and the existing DB row must also be corrected.
    //
    // Governance note: if a Super Admin intentionally grants a corrected key via
    // the IAM UI, this block will reset it on the next restart. To make such a
    // grant permanent, remove or adjust the correction entry below and redeploy.
    const ROLE_PERMISSION_CORRECTIONS: Array<{ role: string; permissionKey: string; isEnabled: boolean; reason: string }> = [
      {
        role: "payout_admin",
        permissionKey: "payout_admin_settings",
        isEnabled: false,
        reason: "payout_admin_settings is payout_super_admin territory only; payout_admin is operational-only (dashboard, merchants, audit_logs). This enforces the payout hierarchy: payout_super_admin > payout_admin.",
      },
    ];
    let correctionsApplied = 0;
    for (const c of ROLE_PERMISSION_CORRECTIONS) {
      await db
        .insert(rolePermissionsTable)
        .values({ role: c.role, permissionKey: c.permissionKey, isEnabled: c.isEnabled, updatedByUserId: null })
        .onConflictDoUpdate({
          target: [rolePermissionsTable.role, rolePermissionsTable.permissionKey],
          set: { isEnabled: c.isEnabled, updatedAt: new Date() },
        });
      correctionsApplied++;
    }
    if (correctionsApplied > 0) {
      logger.info({ corrections: correctionsApplied }, "iam_role_permission_corrections_applied");
    }

    // ── 3. Prune stale user_permissions ALLOW overrides that are now identical
    //       to the LIVE role template — they add no value and confuse audits.
    //       We compare against the live role_permissions DB rows (not the static
    //       ROLE_DEFAULT_PERMISSIONS code map) so that admin-customised role
    //       templates are respected: a user ALLOW override is only redundant when
    //       the live template *currently* grants that key.
    //       DENY overrides are always preserved (they represent deliberate
    //       per-user restrictions the admin may have set).
    //
    // Load live role_permissions template into a fast lookup: role → key → bool
    const liveTemplateRows = await db
      .select({ role: rolePermissionsTable.role, permissionKey: rolePermissionsTable.permissionKey, isEnabled: rolePermissionsTable.isEnabled })
      .from(rolePermissionsTable);
    const liveTemplate: Record<string, Record<string, boolean>> = {};
    for (const row of liveTemplateRows) {
      if (!liveTemplate[row.role]) liveTemplate[row.role] = {};
      liveTemplate[row.role][row.permissionKey] = row.isEnabled;
    }

    const usersWithOverrides = await db
      .select({ id: usersTable.id, role: usersTable.role, isSuperAdmin: usersTable.isSuperAdmin })
      .from(usersTable);
    let pruned = 0;
    for (const u of usersWithOverrides) {
      if (u.isSuperAdmin) continue;
      const roleMap = liveTemplate[u.role] ?? {};
      const overrides = await db
        .select({ permissionKey: userPermissionsTable.permissionKey, effect: userPermissionsTable.effect })
        .from(userPermissionsTable)
        .where(eq(userPermissionsTable.userId, u.id));
      for (const o of overrides) {
        // Use the LIVE role_permissions state, not code defaults.
        // This prevents pruning user overrides that remain meaningful after
        // an admin has customised the role template.
        const liveRoleGrant = (roleMap[o.permissionKey] ?? false) === true;
        if (o.effect === "ALLOW" && liveRoleGrant) {
          // Live role template already grants this key — the ALLOW override is redundant
          await db
            .delete(userPermissionsTable)
            .where(and(
              eq(userPermissionsTable.userId, u.id),
              eq(userPermissionsTable.permissionKey, o.permissionKey),
            ));
          pruned++;
        }
      }
    }
    if (pruned > 0) {
      logger.info({ pruned }, "iam_stale_allow_overrides_pruned_on_start");
    }
  }

  // ── Razorpay capability audit products seed ───────────────────────────────
  // Idempotent — uses productKey as conflict target.
  // Only updates fields that drive the capability matrix UI;
  // never overwrites admin-entered implNotes or docsUrl.
  try {
    const RAZORPAY_CAPABILITY_PRODUCTS: Array<typeof providerProductsTable.$inferInsert> = [
      {
        providerKey: "razorpay",
        productKey: "razorpay_payin",
        publicName: "Payment Collection (Payin)",
        description: "Accept card, UPI, netbanking, wallet, EMI, and Pay Later payments from customers.",
        isEnabled: true,
        status: "live",
        sortOrder: 1,
        capabilityStatus: "ALREADY_LIVE_IN_RASOKART",
        officialApiAvailable: true,
        officialSdkAvailable: true,
        testModeStatus: "configured",
        liveModeStatus: "configured",
        webhookSupport: true,
        webhookEvents: ["payment.captured", "payment.failed", "order.paid"],
        approvalRequired: false,
        merchantAccess: true,
        customerFacingModule: true,
        implNotes: "Fully implemented in RasoKart. Orders, HMAC signature verification, and webhook processing all working. Razorpay Checkout JS SDK integrated.",
        docsUrl: "https://razorpay.com/docs/payment-gateway/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_refunds",
        publicName: "Refunds",
        description: "Initiate full or partial refunds for captured Razorpay payments.",
        isEnabled: true,
        status: "live",
        sortOrder: 2,
        capabilityStatus: "ALREADY_IMPLEMENTED_NEEDS_TESTING",
        officialApiAvailable: true,
        officialSdkAvailable: true,
        testModeStatus: "configured",
        liveModeStatus: "configured",
        webhookSupport: true,
        webhookEvents: ["refund.created", "refund.processed", "refund.failed", "refund.speed_changed"],
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: false,
        implNotes: "Admin-initiated refund management implemented. Refunds stored in razorpay_refunds table. Normal and Optimum speed supported. Needs live-credential end-to-end test.",
        docsUrl: "https://razorpay.com/docs/api/refunds/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_orders",
        publicName: "Orders API",
        description: "Create and manage Razorpay orders used to track payment sessions end-to-end.",
        isEnabled: true,
        status: "live",
        sortOrder: 3,
        capabilityStatus: "ALREADY_LIVE_IN_RASOKART",
        officialApiAvailable: true,
        officialSdkAvailable: true,
        testModeStatus: "configured",
        liveModeStatus: "configured",
        webhookSupport: true,
        webhookEvents: ["order.paid"],
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: false,
        implNotes: "Orders are created server-side before each Checkout session and tracked in razorpay_payment_orders table.",
        docsUrl: "https://razorpay.com/docs/api/orders/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_payment_links",
        publicName: "Payment Links",
        description: "Create shareable payment links — no custom checkout required.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 4,
        capabilityStatus: "NEW_INTEGRATION_REQUIRED",
        officialApiAvailable: true,
        officialSdkAvailable: false,
        testModeStatus: "not_configured",
        liveModeStatus: "not_configured",
        webhookSupport: true,
        webhookEvents: ["payment_link.paid", "payment_link.expired", "payment_link.cancelled"],
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: true,
        implNotes: "Razorpay Payment Links API is fully public. Not yet built into RasoKart — planned for merchant self-serve portal.",
        docsUrl: "https://razorpay.com/docs/payment-links/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_settlements",
        publicName: "Settlements",
        description: "Fetch settlement details, UTR, and bank transfer records from Razorpay.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 5,
        capabilityStatus: "PARTIALLY_IMPLEMENTED",
        officialApiAvailable: true,
        officialSdkAvailable: false,
        testModeStatus: "not_configured",
        liveModeStatus: "verification_required",
        webhookSupport: true,
        webhookEvents: ["settlement.processed"],
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: false,
        implNotes: "Admin settlement overview panel exists (manual cache in system_config). Razorpay Settlements API (GET /v1/settlements) not yet auto-synced. No settlement.processed webhook handler.",
        docsUrl: "https://razorpay.com/docs/api/settlements/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_subscriptions",
        publicName: "Subscriptions",
        description: "Recurring billing — automated charge on a fixed schedule with plan management.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 6,
        capabilityStatus: "RAZORPAY_APPROVAL_REQUIRED",
        officialApiAvailable: true,
        officialSdkAvailable: true,
        testModeStatus: "not_configured",
        liveModeStatus: "approval_required",
        webhookSupport: true,
        webhookEvents: ["subscription.activated", "subscription.charged", "subscription.completed", "subscription.updated", "subscription.cancelled", "subscription.paused"],
        approvalRequired: true,
        approvalReason: "Razorpay Subscriptions requires account activation via Razorpay Support. Submit a request at razorpay.com/support.",
        merchantAccess: false,
        customerFacingModule: true,
        implNotes: "API available post-approval. Not yet implemented in RasoKart.",
        docsUrl: "https://razorpay.com/docs/subscriptions/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_qr_codes",
        publicName: "QR Codes (Smart Collect)",
        description: "Generate static or dynamic QR codes for UPI payments via Smart Collect.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 7,
        capabilityStatus: "NEW_INTEGRATION_REQUIRED",
        officialApiAvailable: true,
        officialSdkAvailable: false,
        testModeStatus: "not_configured",
        liveModeStatus: "not_configured",
        webhookSupport: true,
        webhookEvents: ["qr_code.credited", "qr_code.closed"],
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: false,
        implNotes: "Smart Collect QR Codes API available. Not yet implemented in RasoKart (RasoKart uses EKQR/Cashfree for QR). Planned integration.",
        docsUrl: "https://razorpay.com/docs/payments/qr-codes/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_virtual_accounts",
        publicName: "Virtual Accounts (Smart Collect)",
        description: "Create bank account numbers for receiving bulk transfers — reconciled automatically.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 8,
        capabilityStatus: "NEW_INTEGRATION_REQUIRED",
        officialApiAvailable: true,
        officialSdkAvailable: false,
        testModeStatus: "not_configured",
        liveModeStatus: "verification_required",
        webhookSupport: true,
        webhookEvents: ["virtual_account.credited", "virtual_account.closed"],
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: false,
        implNotes: "Smart Collect Virtual Accounts require a banking partner agreement (ICICI/Yes Bank). Additional verification needed. Not yet implemented in RasoKart.",
        docsUrl: "https://razorpay.com/docs/payments/smart-collect/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_customers",
        publicName: "Customers API",
        description: "Create and manage customer records, attach saved payment methods.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 9,
        capabilityStatus: "NEW_INTEGRATION_REQUIRED",
        officialApiAvailable: true,
        officialSdkAvailable: true,
        testModeStatus: "not_configured",
        liveModeStatus: "not_configured",
        webhookSupport: false,
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: false,
        implNotes: "Customer management API is fully public. Not yet implemented in RasoKart merchant portal.",
        docsUrl: "https://razorpay.com/docs/api/customers/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_invoices",
        publicName: "Invoices",
        description: "Send invoices with payment links to customers — limited programmatic API.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 10,
        capabilityStatus: "DASHBOARD_ONLY",
        officialApiAvailable: true,
        officialSdkAvailable: false,
        testModeStatus: "not_configured",
        liveModeStatus: "not_configured",
        webhookSupport: true,
        webhookEvents: ["invoice.paid", "invoice.expired"],
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: true,
        implNotes: "Invoice API exists but primary management is via Razorpay Dashboard. Not yet integrated into RasoKart — use DASHBOARD_ONLY until merchant-facing invoice flow is built.",
        docsUrl: "https://razorpay.com/docs/invoices/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_payment_pages",
        publicName: "Payment Pages",
        description: "No-code hosted payment pages built via Razorpay Dashboard.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 11,
        capabilityStatus: "DASHBOARD_ONLY",
        officialApiAvailable: false,
        officialSdkAvailable: false,
        testModeStatus: "dashboard_only",
        liveModeStatus: "dashboard_only",
        webhookSupport: false,
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: true,
        implNotes: "Razorpay Payment Pages are created exclusively via the Razorpay Dashboard. No public REST API exists for programmatic creation or management.",
        docsUrl: "https://razorpay.com/docs/payment-pages/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_payment_button",
        publicName: "Payment Button",
        description: "Embeddable JS widget for one-click checkout on external websites.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 12,
        capabilityStatus: "DASHBOARD_ONLY",
        officialApiAvailable: false,
        officialSdkAvailable: true,
        testModeStatus: "dashboard_only",
        liveModeStatus: "dashboard_only",
        webhookSupport: false,
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: true,
        implNotes: "Embed code generated in Dashboard only. JS SDK integration is copy-paste. No REST API for button management.",
        docsUrl: "https://razorpay.com/docs/payment-button/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_optimizer",
        publicName: "Razorpay Optimizer",
        description: "Smart routing that dynamically selects the best payment gateway per transaction.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 13,
        capabilityStatus: "DASHBOARD_ONLY",
        officialApiAvailable: false,
        officialSdkAvailable: false,
        testModeStatus: "dashboard_only",
        liveModeStatus: "dashboard_only",
        webhookSupport: false,
        approvalRequired: true,
        approvalReason: "Requires Razorpay Optimizer activation on the account.",
        merchantAccess: false,
        customerFacingModule: false,
        implNotes: "Optimizer routing rules are configured only via the Razorpay Dashboard. No public API. RasoKart uses its own smart routing engine.",
        docsUrl: "https://razorpay.com/docs/optimizer/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_affordability",
        publicName: "Affordability Suite (EMI / BNPL)",
        description: "No-cost EMI, Pay Later, and cardless EMI options at checkout.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 14,
        capabilityStatus: "RAZORPAY_APPROVAL_REQUIRED",
        officialApiAvailable: true,
        officialSdkAvailable: true,
        testModeStatus: "not_configured",
        liveModeStatus: "approval_required",
        webhookSupport: true,
        webhookEvents: ["payment.captured", "payment.failed"],
        approvalRequired: true,
        approvalReason: "Requires Razorpay Affordability Suite activation. Merchant eligibility check required.",
        merchantAccess: true,
        customerFacingModule: true,
        implNotes: "EMI and BNPL presented at Checkout automatically once enabled. Requires account approval and eligible merchant category.",
        docsUrl: "https://razorpay.com/docs/affordability/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_offers",
        publicName: "Offers & Discounts",
        description: "Create bank-level offers, cashbacks, and discounts applied at checkout.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 15,
        capabilityStatus: "NEW_INTEGRATION_REQUIRED",
        officialApiAvailable: true,
        officialSdkAvailable: false,
        testModeStatus: "not_configured",
        liveModeStatus: "not_configured",
        webhookSupport: false,
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: true,
        implNotes: "Offers API available. Not yet implemented in RasoKart. Offers are applied automatically at Checkout once created via API or Dashboard.",
        docsUrl: "https://razorpay.com/docs/offers/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_route",
        publicName: "Route (Marketplace Split)",
        description: "Split payments among multiple sub-merchants or accounts in real time.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 16,
        capabilityStatus: "RAZORPAY_APPROVAL_REQUIRED",
        officialApiAvailable: true,
        officialSdkAvailable: false,
        testModeStatus: "approval_required",
        liveModeStatus: "approval_required",
        webhookSupport: true,
        webhookEvents: ["transfer.processed", "transfer.failed", "reversal.created"],
        approvalRequired: true,
        approvalReason: "Razorpay Route activation required. Submit Marketplace onboarding documents to Razorpay.",
        merchantAccess: false,
        customerFacingModule: false,
        implNotes: "Marketplace split-payment Route API. Requires separate activation. Not yet planned for RasoKart.",
        docsUrl: "https://razorpay.com/docs/route/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_checkout",
        publicName: "Standard Checkout (JS SDK)",
        description: "Embedded payment modal — the primary Razorpay customer-facing checkout experience.",
        isEnabled: true,
        status: "live",
        sortOrder: 17,
        capabilityStatus: "ALREADY_LIVE_IN_RASOKART",
        officialApiAvailable: false,
        officialSdkAvailable: true,
        testModeStatus: "configured",
        liveModeStatus: "configured",
        webhookSupport: false,
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: true,
        implNotes: "Razorpay Checkout JS loaded from checkout.razorpay.com on the merchant deposits page. All payment methods (card, UPI, netbanking, wallet) handled by the modal.",
        docsUrl: "https://razorpay.com/docs/payment-gateway/web-integration/standard/",
      },
      {
        providerKey: "razorpayx",
        productKey: "razorpayx_payouts",
        publicName: "RazorpayX Payouts",
        description: "Programmatic bank transfers, UPI payouts, and wallet credits via RazorpayX.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 18,
        capabilityStatus: "PARTIALLY_IMPLEMENTED",
        officialApiAvailable: true,
        officialSdkAvailable: false,
        testModeStatus: "not_configured",
        liveModeStatus: "verification_required",
        webhookSupport: true,
        webhookEvents: ["payout.created", "payout.updated", "payout.pending", "payout.processed", "payout.reversed", "payout.rejected", "payout.failed"],
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: false,
        implNotes: "RazorpayX activation probe implemented (verifyRazorpayXActivation). Actual payout disbursement flow not yet built. Requires separate RAZORPAY_X_KEY_ID + RAZORPAY_X_SECRET env vars.",
        docsUrl: "https://razorpay.com/docs/razorpayx/payouts/",
      },
      {
        providerKey: "razorpayx",
        productKey: "razorpayx_fund_accounts",
        publicName: "RazorpayX Fund Accounts",
        description: "Manage beneficiary fund accounts (bank, UPI, wallet) for payout workflows.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 19,
        capabilityStatus: "PARTIALLY_IMPLEMENTED",
        officialApiAvailable: true,
        officialSdkAvailable: false,
        testModeStatus: "not_configured",
        liveModeStatus: "verification_required",
        webhookSupport: false,
        approvalRequired: false,
        merchantAccess: false,
        customerFacingModule: false,
        implNotes: "Fund Accounts (beneficiaries) are prerequisites for RazorpayX Payouts. Activation probe in place; CRUD for fund accounts not yet implemented. Requires same RazorpayX activation as razorpayx_payouts.",
        docsUrl: "https://razorpay.com/docs/razorpayx/fund-accounts/",
      },
      {
        providerKey: "razorpay",
        productKey: "razorpay_razorpayme",
        publicName: "Razorpay.me (Profile Page)",
        description: "Public payment profile page at razorpay.me/<username> — no API required.",
        isEnabled: false,
        status: "coming_soon",
        sortOrder: 20,
        capabilityStatus: "NOT_SUPPORTED_BY_API",
        officialApiAvailable: false,
        officialSdkAvailable: false,
        testModeStatus: "dashboard_only",
        liveModeStatus: "dashboard_only",
        webhookSupport: false,
        approvalRequired: false,
        merchantAccess: true,
        customerFacingModule: true,
        implNotes: "Razorpay.me profile pages are managed exclusively through the Razorpay Dashboard. No REST API exists. Not applicable to RasoKart.",
        docsUrl: "https://razorpay.com/payment-buttons/razorpay-payment-link",
      },
    ];

    for (const product of RAZORPAY_CAPABILITY_PRODUCTS) {
      await db
        .insert(providerProductsTable)
        .values(product)
        .onConflictDoUpdate({
          target: providerProductsTable.productKey,
          set: {
            providerKey: product.providerKey,
            publicName: product.publicName,
            description: product.description,
            isEnabled: product.isEnabled,
            status: product.status,
            sortOrder: product.sortOrder,
            capabilityStatus: product.capabilityStatus,
            officialApiAvailable: product.officialApiAvailable,
            officialSdkAvailable: product.officialSdkAvailable,
            testModeStatus: product.testModeStatus,
            liveModeStatus: product.liveModeStatus,
            webhookSupport: product.webhookSupport,
            webhookEvents: product.webhookEvents,
            approvalRequired: product.approvalRequired,
            approvalReason: product.approvalReason,
            merchantAccess: product.merchantAccess,
            customerFacingModule: product.customerFacingModule,
            docsUrl: product.docsUrl,
          },
        });
    }
    logger.info({ count: RAZORPAY_CAPABILITY_PRODUCTS.length }, "razorpay_capability_products_seeded");
  } catch (capErr) {
    logger.warn({ err: capErr }, "razorpay_capability_seed_skipped — schema guard may not have run yet");
  }

  // ── Promotional CMS seed ─────────────────────────────────────────────────
  // Wrapped in its own try-catch so CMS seed failures never abort the wider seed.
  try {
  const RETIRED_CMS_PLACEMENTS = [
    "services_bottom",
    "features_bottom",
    "settlement_bottom",
    "api_bottom",
    "payout_bottom",
    "trust_bottom",
    "contact_bottom",
  ];
  const cmsCampaignCount = await db.select({ c: count() }).from(promotionalCampaignsTable);
  if ((cmsCampaignCount[0]?.c ?? 0) === 0) {
    await db.insert(promotionalCampaignsTable).values([
      {
        internalName: "Zero Setup Fee Promo",
        publicTitle: "Get Started for ₹0",
        subtitle: "Zero setup fee for Starter & Silver plans — transparent pricing with no long-term lock-in.",
        badge: "New Merchant",
        ctaText: "Apply Now",
        ctaUrl: "/merchant/apply",
        secondaryCtaText: "See Plans",
        secondaryCtaUrl: "#plans",
        type: "text_banner",
        theme: "cyan",
        placement: "hero_bottom",
        priority: 0,
        displayOrder: 0,
        status: "published",
        audience: "all",
        deviceTargeting: "all",
        language: "en",
        autoplay: true,
        slideSpeedMs: 5000,
        infiniteLoop: true,
        showNavArrows: true,
        showDots: true,
        pauseOnHover: true,
        isSlotEnabled: true,
      },
      {
        internalName: "Silver Plan Upgrade Banner",
        publicTitle: "Unlock the Full Silver Plan",
        subtitle: "API access, webhooks, and auto-reconciliation — everything you need to scale.",
        badge: "Full Access",
        ctaText: "View Plans",
        ctaUrl: "#plans",
        type: "merchant_offer",
        theme: "amber",
        placement: "plans_bottom",
        priority: 0,
        displayOrder: 0,
        status: "published",
        audience: "all",
        deviceTargeting: "all",
        language: "en",
        autoplay: true,
        slideSpeedMs: 5000,
        infiniteLoop: true,
        showNavArrows: true,
        showDots: true,
        pauseOnHover: true,
        isSlotEnabled: true,
      },
      {
        internalName: "Pre-Footer — Apply Today CTA",
        publicTitle: "Start Collecting Payments Today",
        subtitle: "Join businesses across India who trust RasoKart for reliable, fast payment collection.",
        badge: "Get Started",
        ctaText: "Apply Now — It's Free",
        ctaUrl: "#contact",
        secondaryCtaText: "View All Plans",
        secondaryCtaUrl: "#plans",
        type: "full_width",
        theme: "gradient",
        placement: "pre_footer",
        priority: 0,
        displayOrder: 0,
        status: "published",
        audience: "all",
        deviceTargeting: "all",
        language: "en",
        autoplay: true,
        slideSpeedMs: 5000,
        infiniteLoop: true,
        showNavArrows: true,
        showDots: true,
        pauseOnHover: true,
        isSlotEnabled: true,
      },
      {
        internalName: "Announcement Bar — Platform Status",
        publicTitle: "🎉 RasoKart 2.2 is Live — Transparent plans, multi-language API docs & unified portal",
        ctaText: "What's New",
        ctaUrl: "#plans",
        type: "announcement_bar",
        theme: "cyan",
        placement: "announcement_bar",
        priority: 0,
        displayOrder: 0,
        status: "published",
        audience: "all",
        deviceTargeting: "all",
        language: "en",
        autoplay: false,
        slideSpeedMs: 5000,
        infiniteLoop: false,
        showNavArrows: false,
        showDots: false,
        pauseOnHover: false,
        isSlotEnabled: true,
      },
    ]);
    logger.info("cms_campaigns_seeded");
  } else {
    // Pause any previously seeded/published campaigns targeting retired landing placements
    // so no published campaign exists on an unrendered slot.
    await db
      .update(promotionalCampaignsTable)
      .set({ status: "paused", isSlotEnabled: false, updatedAt: new Date() })
      .where(
        and(
          inArray(promotionalCampaignsTable.placement, RETIRED_CMS_PLACEMENTS),
          eq(promotionalCampaignsTable.status, "published"),
        ),
      );
  }
  } catch (cmsErr) {
    logger.warn({ err: cmsErr }, "cms_campaigns_seed_skipped — table may not exist yet, will retry on next start");
  }

  // ── Crypto Payments seed (default coins/networks + hybrid provider settings) ──
  try {
    const [assetCount] = await db.select({ c: count() }).from(cryptoAssetsTable);
    if ((assetCount?.c ?? 0) === 0) {
      await db.insert(cryptoAssetsTable).values([
        {
          symbol: "USDT", network: "TRC-20", name: "Tether USDT (TRON TRC-20)",
          walletAddress: "", inrRate: "86.5000", minDeposit: "500", maxDeposit: "1000000",
          minPayout: "500", maxPayout: "1000000", depositFeePct: "0.500", payoutFeePct: "0.750",
          confirmationsRequired: 19, isEnabled: true, depositEnabled: true, payoutEnabled: true, sortOrder: 1,
        },
        {
          symbol: "USDT", network: "BEP-20", name: "Tether USDT (BNB Smart Chain BEP-20)",
          walletAddress: "", inrRate: "86.5000", minDeposit: "500", maxDeposit: "1000000",
          minPayout: "500", maxPayout: "1000000", depositFeePct: "0.500", payoutFeePct: "0.750",
          confirmationsRequired: 15, isEnabled: true, depositEnabled: true, payoutEnabled: true, sortOrder: 2,
        },
        {
          symbol: "USDT", network: "ERC-20", name: "Tether USDT (Ethereum ERC-20)",
          walletAddress: "", inrRate: "86.5000", minDeposit: "1000", maxDeposit: "1000000",
          minPayout: "1000", maxPayout: "1000000", depositFeePct: "0.500", payoutFeePct: "1.000",
          confirmationsRequired: 12, isEnabled: true, depositEnabled: true, payoutEnabled: true, sortOrder: 3,
        },
        {
          symbol: "USDC", network: "ERC-20", name: "USD Coin (ERC-20)",
          walletAddress: "", inrRate: "86.4000", minDeposit: "1000", maxDeposit: "1000000",
          minPayout: "1000", maxPayout: "1000000", depositFeePct: "0.500", payoutFeePct: "1.000",
          confirmationsRequired: 12, isEnabled: true, depositEnabled: true, payoutEnabled: true, sortOrder: 4,
        },
        {
          symbol: "BTC", network: "Bitcoin", name: "Bitcoin (BTC)",
          walletAddress: "", inrRate: "8200000.0000", minDeposit: "1000", maxDeposit: "2500000",
          minPayout: "1000", maxPayout: "2500000", depositFeePct: "0.750", payoutFeePct: "1.000",
          confirmationsRequired: 2, isEnabled: true, depositEnabled: true, payoutEnabled: true, sortOrder: 5,
        },
        {
          symbol: "ETH", network: "Ethereum", name: "Ethereum (ETH)",
          walletAddress: "", inrRate: "295000.0000", minDeposit: "1000", maxDeposit: "2500000",
          minPayout: "1000", maxPayout: "2500000", depositFeePct: "0.750", payoutFeePct: "1.000",
          confirmationsRequired: 12, isEnabled: true, depositEnabled: true, payoutEnabled: true, sortOrder: 6,
        },
      ]).onConflictDoNothing();
      logger.info("crypto_assets_seeded");
    }

    await db.insert(cryptoProviderSettingsTable).values({
      singletonKey: "default",
      mode: "hybrid",
      provider: "direct_wallet",
      environment: "sandbox",
      isEnabled: true,
      autoCreditEnabled: false,
    }).onConflictDoNothing();
  } catch (cryptoErr) {
    logger.warn({ err: cryptoErr }, "crypto_seed_skipped — table may not exist yet, will retry on next start");
  }

  // ── Banking & Utility Services seed (Super Admin provider config + default slabs) ──
  try {
    await db.insert(bankingProviderConfigTable).values({
      singletonKey: "default",
      providerKey: "codecrafts",
      displayName: "CodeCrafts DigiSoft",
      baseUrl: "https://partner.codecraftsdigisoft.com",
      environment: "sandbox",
      callbackBaseUrl: "https://rasokart.com",
      masterEnabled: true,
      rechargeEnabled: true,
      bbpsEnabled: true,
      aepsPayoutEnabled: true,
      dmtEnabled: false,
      aepsEnabled: false,
    }).onConflictDoNothing();

    const [slabCount] = await db.select({ c: count() }).from(bankingCommissionSlabsTable);
    if ((slabCount?.c ?? 0) === 0) {
      await db.insert(bankingCommissionSlabsTable).values([
        {
          serviceType: "recharge",
          planScope: "ALL",
          label: "Mobile & DTH Recharge Cashback",
          minAmount: "10",
          maxAmount: "10000",
          chargeKind: "commission",
          calcMode: "percent",
          value: "1.5000",
          agentSharePct: "20.00",
          isActive: true,
        },
        {
          serviceType: "bbps",
          planScope: "ALL",
          label: "BBPS Utility Bill Pay Commission",
          minAmount: "10",
          maxAmount: "200000",
          chargeKind: "commission",
          calcMode: "flat",
          value: "2.0000",
          agentSharePct: "20.00",
          isActive: true,
        },
        {
          serviceType: "aeps_payout",
          planScope: "ALL",
          label: "Instant Bank Settlement (₹300 – ₹25,000)",
          minAmount: "300",
          maxAmount: "25000",
          chargeKind: "surcharge",
          calcMode: "flat",
          value: "5.0000",
          agentSharePct: "15.00",
          isActive: true,
        },
        {
          serviceType: "aeps_payout",
          planScope: "ALL",
          label: "Instant Bank Settlement (₹25,000.01 – ₹2,00,000)",
          minAmount: "25000.01",
          maxAmount: "200000",
          chargeKind: "surcharge",
          calcMode: "flat",
          value: "10.0000",
          agentSharePct: "15.00",
          isActive: true,
        },
        {
          serviceType: "dmt",
          planScope: "ALL",
          label: "DMT Money Transfer Surcharge (1%)",
          minAmount: "100",
          maxAmount: "50000",
          chargeKind: "surcharge",
          calcMode: "percent",
          value: "1.0000",
          agentSharePct: "20.00",
          isActive: true,
        },
        {
          serviceType: "aeps",
          planScope: "ALL",
          label: "AEPS Cash Withdrawal (₹3,000 – ₹10,000)",
          minAmount: "3000",
          maxAmount: "10000",
          chargeKind: "commission",
          calcMode: "flat",
          value: "10.0000",
          agentSharePct: "20.00",
          isActive: true,
        },
      ]);
      logger.info("banking_commission_slabs_seeded");
    }
  } catch (bankingErr) {
    logger.warn({ err: bankingErr }, "banking_services_seed_skipped — table may not exist yet, will retry on next start");
  }

  // ── Support Tickets — demo tickets so the Support module isn't empty ────────
  if (m1 && m2 && merchant1 && merchant2) {
    const [stCount] = await db.select({ c: count() }).from(supportTicketsTable);
    if (stCount.c === 0) {
      // Ticket 1: payments — open, normal priority (m1)
      const [t1] = await db.insert(supportTicketsTable).values({
        merchantId: m1.id,
        userId: merchant1.id,
        category: "payments",
        subject: "Payment not reflecting in dashboard",
        message: "I received a UPI confirmation from my customer but the transaction is not showing up in my RasoKart dashboard. Transaction UTR: UTR2024060100123. Amount: ₹4,500. Please help resolve this urgently.",
        status: "open",
        priority: "high",
        createdAt: new Date(Date.now() - 2 * 86400000),
        updatedAt: new Date(Date.now() - 2 * 86400000),
      }).returning();

      // Ticket 2: account — in-progress, has admin reply (m1)
      const [t2] = await db.insert(supportTicketsTable).values({
        merchantId: m1.id,
        userId: merchant1.id,
        category: "account",
        subject: "Unable to update bank account details",
        message: "I am trying to update my settlement bank account but the form keeps showing an error: 'IFSC code invalid'. The IFSC is HDFC0001234 which is correct. I have verified it multiple times. Please assist.",
        status: "in-progress",
        priority: "normal",
        createdAt: new Date(Date.now() - 5 * 86400000),
        updatedAt: new Date(Date.now() - 4 * 86400000),
      }).returning();

      // Ticket 3: technical — resolved (m2)
      const [t3] = await db.insert(supportTicketsTable).values({
        merchantId: m2.id,
        userId: merchant2.id,
        category: "technical",
        subject: "Webhook not firing for failed payments",
        message: "Our webhook endpoint is receiving events for successful payments but we are not getting any events when a payment fails. We need this for our reconciliation system. Endpoint: https://api.techpay.example.com/webhooks/rasokart",
        status: "resolved",
        priority: "high",
        resolvedAt: new Date(Date.now() - 1 * 86400000),
        createdAt: new Date(Date.now() - 7 * 86400000),
        updatedAt: new Date(Date.now() - 1 * 86400000),
      }).returning();

      // Ticket 4: billing — open, urgent priority (m2)
      await db.insert(supportTicketsTable).values({
        merchantId: m2.id,
        userId: merchant2.id,
        category: "billing",
        subject: "Incorrect settlement fee deducted",
        message: "According to my Gold plan, the settlement fee should be 1.5% but I am being charged 3.0% on my last three settlements (REF20240601001, REF20240602001, REF20240605001). Please review and refund the difference. Total overcharge: ₹2,340.",
        status: "open",
        priority: "urgent",
        createdAt: new Date(Date.now() - 1 * 86400000),
        updatedAt: new Date(Date.now() - 1 * 86400000),
      });

      // Ticket 5: technical — open, low priority (m1)
      await db.insert(supportTicketsTable).values({
        merchantId: m1.id,
        userId: merchant1.id,
        category: "technical",
        subject: "QR code scanner slow to respond on mobile",
        message: "Several of our customers have reported that scanning the dynamic QR codes takes 5-10 seconds to load the payment page on Android phones. This is causing abandoned payments. QR label: 'Checkout QR'. Please investigate.",
        status: "open",
        priority: "low",
        createdAt: new Date(Date.now() - 10 * 86400000),
        updatedAt: new Date(Date.now() - 10 * 86400000),
      });

      // Ticket 6: payments — resolved (m2)
      const [t6] = await db.insert(supportTicketsTable).values({
        merchantId: m2.id,
        userId: merchant2.id,
        category: "payments",
        subject: "Refund not processed for order ORD-20240580",
        message: "A customer requested a refund 8 days ago for order ORD-20240580 (₹1,299). The refund status still shows as pending in our dashboard. The customer is getting impatient. Please process this immediately.",
        status: "resolved",
        priority: "normal",
        resolvedAt: new Date(Date.now() - 3 * 86400000),
        createdAt: new Date(Date.now() - 8 * 86400000),
        updatedAt: new Date(Date.now() - 3 * 86400000),
      }).returning();

      // Reply thread on ticket 2 (account — in-progress): admin replied
      if (t2) {
        await db.insert(ticketRepliesTable).values({
          ticketId: t2.id,
          authorId: admin.id,
          authorRole: "admin",
          message: "Thank you for reaching out. I have checked your account and the IFSC code HDFC0001234 is valid. The issue appears to be a temporary validation bug on our end. Our engineering team is working on a fix. As a workaround, please try clearing your browser cache and re-entering the details. I will update you once the fix is deployed.",
          createdAt: new Date(Date.now() - 4 * 86400000),
        });

        // Merchant follow-up reply
        await db.insert(ticketRepliesTable).values({
          ticketId: t2.id,
          authorId: merchant1.id,
          authorRole: "merchant",
          message: "Thank you for the quick response. I tried clearing cache and re-entering the details but the same error appears. Waiting for the fix to be deployed.",
          createdAt: new Date(Date.now() - 3 * 86400000),
        });
      }

      // Reply thread on ticket 3 (technical — resolved): admin resolved it
      if (t3) {
        await db.insert(ticketRepliesTable).values({
          ticketId: t3.id,
          authorId: admin.id,
          authorRole: "admin",
          message: "I have identified the issue. Your webhook was configured to only receive 'payment.success' events. The 'payment.failed' event type was not selected. I have updated your webhook configuration to include both success and failure events. You should now receive callbacks for all payment outcomes. Please test and confirm.",
          createdAt: new Date(Date.now() - 5 * 86400000),
        });

        await db.insert(ticketRepliesTable).values({
          ticketId: t3.id,
          authorId: merchant2.id,
          authorRole: "merchant",
          message: "Confirmed — we are now receiving webhook events for failed payments as well. Thank you for the quick resolution!",
          createdAt: new Date(Date.now() - 4 * 86400000),
        });

        await db.insert(ticketRepliesTable).values({
          ticketId: t3.id,
          authorId: admin.id,
          authorRole: "admin",
          message: "Great, glad it is resolved! Marking this ticket as resolved. Feel free to open a new ticket if you face any further issues.",
          createdAt: new Date(Date.now() - 4 * 86400000 + 3600000),
        });
      }

      // Reply thread on ticket 6 (payments — resolved)
      if (t6) {
        await db.insert(ticketRepliesTable).values({
          ticketId: t6.id,
          authorId: admin.id,
          authorRole: "admin",
          message: "I have reviewed order ORD-20240580. The refund was initiated on our end but got stuck in a processing queue due to a batch job delay. I have manually triggered the refund — it should reflect in the customer's account within 2-3 business days. Marking this as resolved.",
          createdAt: new Date(Date.now() - 3 * 86400000),
        });
      }

      // Reply on ticket 1 (payments — still open, admin asked for more info)
      if (t1) {
        await db.insert(ticketRepliesTable).values({
          ticketId: t1.id,
          authorId: admin.id,
          authorRole: "admin",
          message: "Thank you for reporting this. Could you please share the exact time of the transaction and the customer's UPI app used (Google Pay, PhonePe, Paytm, etc.)? This will help us trace the payment on our end.",
          createdAt: new Date(Date.now() - 1 * 86400000),
        });
      }

      console.log("Support tickets seeded");
    }
  }

  console.log("Seed complete.");

  await verifyDemoCredentials();
}

// Standalone runner (pnpm --filter @workspace/api-server run seed)
if (process.argv[1] && process.argv[1].includes("seed")) {
  seed()
    .then(() => process.exit(0))
    .catch(err => { console.error(err); process.exit(1); });
}
