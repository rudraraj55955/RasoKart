import { Router, type IRouter } from "express";
import { randomBytes } from "node:crypto";
import { and, asc, count, desc, eq, ilike, ne, or, sql, sum } from "drizzle-orm";
import {
  db,
  cryptoAssetsTable,
  cryptoProviderSettingsTable,
  cryptoPaymentLinksTable,
  cryptoTransactionsTable,
  merchantsTable,
  merchantWalletsTable,
  walletLedgerTable,
  auditLogsTable,
} from "@workspace/db";
import { requireAuth, requireAdmin, requireSuperAdmin, requireAdminPermission } from "../middlewares/auth";
import { resolveUserPermissions, checkPermission } from "../services/permissionResolver";
import { encryptSecret } from "../helpers/cryptoUtils";
import { syncCryptoAssetRates } from "../services/cryptoRateSync";
import { createProviderDepositOrder } from "../services/cryptoProviderClient";
import { createNowPaymentsOrder } from "../services/cryptoProviderClient";

const router: IRouter = Router();
router.use(requireAuth);

const VALID_MODES = ["hybrid", "direct_wallet", "provider_api"] as const;
const VALID_PROVIDERS = ["direct_wallet", "nowpayments", "coinpayments"] as const;
const VALID_ENVIRONMENTS = ["sandbox", "live"] as const;
const DEPOSIT_QUOTE_TTL_MS = 30 * 60 * 1000; // 30-minute rate lock window
const requireCryptoAdmin = requireAdminPermission(["admin_transactions", "admin_payouts"], "OR");

export function normalizeTxHash(raw: string): string {
  return raw.trim().toLowerCase();
}

function num(v: string | number | null | undefined): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function fmt2(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

function fmt8(n: number): string {
  return (Math.round(n * 1e8) / 1e8).toFixed(8);
}

export function generateCryptoReference(direction: "deposit" | "payout"): string {
  const prefix = direction === "deposit" ? "CRKD" : "CRKP";
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

export function isValidTxHash(raw: string): boolean {
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9_-]{16,128}$/.test(trimmed);
}

export function isValidWalletAddress(raw: string, network: string): boolean {
  const addr = raw.trim();
  if (!addr) return false;
  const net = network.trim().toUpperCase();
  if (net === "TRC-20" || net === "TRC20" || net === "TRON") {
    return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(addr);
  }
  if (net === "ERC-20" || net === "ERC20" || net === "BEP-20" || net === "BEP20" || net === "ETHEREUM" || net === "BSC" || net === "POLYGON") {
    return /^0x[a-fA-F0-9]{40}$/.test(addr);
  }
  if (net === "BITCOIN" || net === "BTC") {
    return /^(bc1[a-z0-9]{25,62}|BC1[A-Z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(addr);
  }
  return /^[a-zA-Z0-9:._-]{20,128}$/.test(addr);
}

export function calculateCryptoOrder(input: {
  direction: "deposit" | "payout";
  inrAmount?: number;
  cryptoAmount?: number;
  inrRate: number;
  feePct: number;
}): {
  cryptoAmount: number;
  inrAmount: number;
  feeInr: number;
  netInrAmount: number;
} {
  if (!Number.isFinite(input.inrRate) || input.inrRate <= 0) {
    throw new Error("Exchange rate must be greater than zero");
  }
  if (!Number.isFinite(input.feePct) || input.feePct < 0 || input.feePct >= 100) {
    throw new Error("Fee percentage is out of range");
  }

  let inr = 0;
  let crypto = 0;

  if (input.inrAmount != null && Number.isFinite(input.inrAmount) && input.inrAmount > 0) {
    inr = Math.round(input.inrAmount * 100) / 100;
    crypto = Math.round((inr / input.inrRate) * 1e8) / 1e8;
  } else if (input.cryptoAmount != null && Number.isFinite(input.cryptoAmount) && input.cryptoAmount > 0) {
    crypto = Math.round(input.cryptoAmount * 1e8) / 1e8;
    inr = Math.round(crypto * input.inrRate * 100) / 100;
  } else {
    throw new Error("Provide a positive inrAmount or cryptoAmount");
  }

  if (inr <= 0 || crypto <= 0) {
    throw new Error("Calculated amount must be greater than zero");
  }

  const feeInr = Math.round(((inr * input.feePct) / 100) * 100) / 100;
  const netInrAmount =
    input.direction === "deposit"
      ? Math.max(0, Math.round((inr - feeInr) * 100) / 100)
      : Math.round((inr + feeInr) * 100) / 100;

  return { cryptoAmount: crypto, inrAmount: inr, feeInr, netInrAmount };
}

function serializeAsset(a: typeof cryptoAssetsTable.$inferSelect) {
  return {
    id: a.id,
    symbol: a.symbol,
    network: a.network,
    name: a.name,
    walletAddress: a.walletAddress,
    qrImageUrl: a.qrImageUrl,
    inrRate: num(a.inrRate),
    autoRateEnabled: a.autoRateEnabled,
    rateMarkupPct: num(a.rateMarkupPct),
    lastRateSyncedAt: a.lastRateSyncedAt,
    rateSource: a.rateSource,
    minDeposit: num(a.minDeposit),
    maxDeposit: num(a.maxDeposit),
    minPayout: num(a.minPayout),
    maxPayout: num(a.maxPayout),
    depositFeePct: num(a.depositFeePct),
    payoutFeePct: num(a.payoutFeePct),
    confirmationsRequired: a.confirmationsRequired,
    isEnabled: a.isEnabled,
    depositEnabled: a.depositEnabled,
    payoutEnabled: a.payoutEnabled,
    sortOrder: a.sortOrder,
    updatedAt: a.updatedAt,
  };
}

function serializeTx(
  t: typeof cryptoTransactionsTable.$inferSelect,
  merchantName?: string | null,
) {
  return {
    id: t.id,
    referenceId: t.referenceId,
    merchantId: t.merchantId,
    merchantName: merchantName ?? null,
    direction: t.direction,
    assetId: t.assetId,
    symbol: t.symbol,
    network: t.network,
    cryptoAmount: num(t.cryptoAmount),
    inrRate: num(t.inrRate),
    inrAmount: num(t.inrAmount),
    feeInr: num(t.feeInr),
    netInrAmount: num(t.netInrAmount),
    destinationAddress: t.destinationAddress,
    senderAddress: t.senderAddress,
    txHash: t.txHash,
    provider: t.provider,
    providerOrderId: t.providerOrderId,
    status: t.status,
    expiresAt: t.expiresAt,
    remarks: t.remarks,
    adminNotes: t.adminNotes,
    reviewedBy: t.reviewedBy,
    reviewedAt: t.reviewedAt,
    walletCredited: t.walletCredited,
    walletDebited: t.walletDebited,
    walletRefunded: t.walletRefunded,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

async function getOrCreateProviderSettings() {
  const [existing] = await db
    .select()
    .from(cryptoProviderSettingsTable)
    .where(eq(cryptoProviderSettingsTable.singletonKey, "default"))
    .limit(1);
  if (existing) return existing;

  await db
    .insert(cryptoProviderSettingsTable)
    .values({
      singletonKey: "default",
      mode: "hybrid",
      provider: "direct_wallet",
      environment: "sandbox",
      isEnabled: true,
      autoCreditEnabled: false,
    })
    .onConflictDoNothing();

  const [created] = await db
    .select()
    .from(cryptoProviderSettingsTable)
    .where(eq(cryptoProviderSettingsTable.singletonKey, "default"))
    .limit(1);
  return created!;
}

// ═══════════════════════════════════════════════════════════════════════════════
// MERCHANT ROUTES
// ═══════════════════════════════════════════════════════════════════════════════

// GET /api/crypto/assets — enabled coins & networks for merchant deposits/payouts
router.get("/assets", async (_req, res, next) => {
  try {
    const [settings, rows] = await Promise.all([
      getOrCreateProviderSettings(),
      db
        .select()
        .from(cryptoAssetsTable)
        .where(eq(cryptoAssetsTable.isEnabled, true))
        .orderBy(asc(cryptoAssetsTable.sortOrder), asc(cryptoAssetsTable.id)),
    ]);

    res.json({
      enabled: settings.isEnabled,
      mode: settings.mode,
      provider: settings.provider,
      environment: settings.environment,
      assets: rows.map(serializeAsset),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/crypto/summary — clickable KPI summary for logged-in merchant
router.get("/summary", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const [agg] = await db
      .select({
        totalCount: count(),
        depositVolumeInr: sum(
          sql`CASE WHEN ${cryptoTransactionsTable.direction} = 'deposit' AND ${cryptoTransactionsTable.status} = 'completed' THEN ${cryptoTransactionsTable.netInrAmount} ELSE 0 END`
        ),
        payoutVolumeInr: sum(
          sql`CASE WHEN ${cryptoTransactionsTable.direction} = 'payout' AND ${cryptoTransactionsTable.status} = 'completed' THEN ${cryptoTransactionsTable.inrAmount} ELSE 0 END`
        ),
        pendingDeposits: count(
          sql`CASE WHEN ${cryptoTransactionsTable.direction} = 'deposit' AND ${cryptoTransactionsTable.status} IN ('pending', 'submitted') THEN 1 END`
        ),
        pendingPayouts: count(
          sql`CASE WHEN ${cryptoTransactionsTable.direction} = 'payout' AND ${cryptoTransactionsTable.status} IN ('pending', 'submitted') THEN 1 END`
        ),
        completedCount: count(
          sql`CASE WHEN ${cryptoTransactionsTable.status} = 'completed' THEN 1 END`
        ),
        rejectedCount: count(
          sql`CASE WHEN ${cryptoTransactionsTable.status} = 'rejected' THEN 1 END`
        ),
      })
      .from(cryptoTransactionsTable)
      .where(eq(cryptoTransactionsTable.merchantId, user.merchantId));

    res.json({
      totalCount: Number(agg?.totalCount ?? 0),
      depositVolumeInr: num(agg?.depositVolumeInr),
      payoutVolumeInr: num(agg?.payoutVolumeInr),
      pendingDeposits: Number(agg?.pendingDeposits ?? 0),
      pendingPayouts: Number(agg?.pendingPayouts ?? 0),
      completedCount: Number(agg?.completedCount ?? 0),
      rejectedCount: Number(agg?.rejectedCount ?? 0),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/crypto/transactions — merchant's crypto transaction history
router.get("/transactions", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const { direction, status, symbol, search, page = "1", limit = "20" } =
      req.query as Record<string, string>;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    const conditions = [eq(cryptoTransactionsTable.merchantId, user.merchantId)];
    if (direction && direction !== "all") conditions.push(eq(cryptoTransactionsTable.direction, direction));
    if (status && status !== "all") {
      if (status === "pending_any") {
        conditions.push(or(eq(cryptoTransactionsTable.status, "pending"), eq(cryptoTransactionsTable.status, "submitted"))!);
      } else {
        conditions.push(eq(cryptoTransactionsTable.status, status));
      }
    }
    if (symbol && symbol !== "all") conditions.push(eq(cryptoTransactionsTable.symbol, symbol.toUpperCase()));
    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      conditions.push(
        or(
          ilike(cryptoTransactionsTable.referenceId, q),
          ilike(cryptoTransactionsTable.txHash, q),
          ilike(cryptoTransactionsTable.destinationAddress, q),
        )!,
      );
    }

    const where = and(...conditions);
    const [[{ total }], rows] = await Promise.all([
      db.select({ total: count() }).from(cryptoTransactionsTable).where(where),
      db
        .select()
        .from(cryptoTransactionsTable)
        .where(where)
        .orderBy(desc(cryptoTransactionsTable.createdAt))
        .limit(limitNum)
        .offset(offset),
    ]);

    res.json({
      data: rows.map(r => serializeTx(r)),
      total: Number(total ?? 0),
      page: pageNum,
      limit: limitNum,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/crypto/deposits — create a crypto deposit order
router.post("/deposits", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const [merchant] = await db
      .select({ id: merchantsTable.id, status: merchantsTable.status })
      .from(merchantsTable)
      .where(eq(merchantsTable.id, user.merchantId))
      .limit(1);
    if (!merchant || merchant.status !== "approved") {
      res.status(403).json({ error: "Merchant account must be approved to create crypto deposits" });
      return;
    }

    const settings = await getOrCreateProviderSettings();
    if (!settings.isEnabled) {
      res.status(403).json({ error: "Crypto payments are currently disabled by platform administrator" });
      return;
    }

    const useNowPayments = Boolean(
      settings.provider === "nowpayments" &&
      settings.apiKeyEncrypted &&
      (settings.mode === "provider_api" || settings.autoCreditEnabled),
    );
    if (settings.mode === "provider_api" && !useNowPayments) {
      res.status(503).json({
        error: "Provider-API-only mode requires NOWPayments API key configuration. Configure API key or switch Operating Mode to Hybrid / Direct Wallets.",
      });
      return;
    }

    const { assetId, inrAmount, cryptoAmount, remarks } = req.body as {
      assetId?: number;
      inrAmount?: number;
      cryptoAmount?: number;
      remarks?: string;
    };

    const parsedAssetId = Number(assetId);
    if (!Number.isInteger(parsedAssetId) || parsedAssetId <= 0) {
      res.status(400).json({ error: "Valid assetId is required" });
      return;
    }

    const [asset] = await db
      .select()
      .from(cryptoAssetsTable)
      .where(and(eq(cryptoAssetsTable.id, parsedAssetId), eq(cryptoAssetsTable.isEnabled, true)))
      .limit(1);

    if (!asset || !asset.depositEnabled) {
      res.status(400).json({ error: "Selected cryptocurrency is not available for deposits" });
      return;
    }

    if (!useNowPayments && !asset.walletAddress.trim()) {
      res.status(400).json({
        error: `Company deposit wallet for ${asset.symbol} (${asset.network}) is not configured yet. Please ask Admin to configure the deposit address.`,
      });
      return;
    }

    let calc;
    try {
      calc = calculateCryptoOrder({
        direction: "deposit",
        inrAmount: inrAmount != null ? Number(inrAmount) : undefined,
        cryptoAmount: cryptoAmount != null ? Number(cryptoAmount) : undefined,
        inrRate: num(asset.inrRate),
        feePct: num(asset.depositFeePct),
      });
    } catch (e: any) {
      res.status(400).json({ error: e?.message ?? "Invalid amount" });
      return;
    }

    const minDep = num(asset.minDeposit);
    const maxDep = num(asset.maxDeposit);
    if (calc.inrAmount < minDep || calc.inrAmount > maxDep) {
      res.status(400).json({
        error: `Deposit amount must be between ₹${minDep.toLocaleString("en-IN")} and ₹${maxDep.toLocaleString("en-IN")}`,
      });
      return;
    }

    const referenceId = generateCryptoReference("deposit");
    const expiresAt = new Date(Date.now() + DEPOSIT_QUOTE_TTL_MS);

    let destAddress = asset.walletAddress.trim();
    let finalCryptoAmount = calc.cryptoAmount;
    let providerName = "direct_wallet";
    let providerOrderId: string | null = null;

    if (useNowPayments && settings.apiKeyEncrypted) {
      try {
        const inv = await createNowPaymentsOrder({
          environment: settings.environment === "live" ? "live" : "sandbox",
          apiKeyEncrypted: settings.apiKeyEncrypted,
          referenceId,
          inrAmount: calc.inrAmount,
          symbol: asset.symbol,
          network: asset.network,
          ipnCallbackUrl: settings.webhookUrl ?? undefined,
        });
        destAddress = inv.payAddress;
        finalCryptoAmount = inv.payAmount;
        providerName = "nowpayments";
        providerOrderId = inv.providerOrderId;
      } catch (err: any) {
        res.status(502).json({ error: err?.message ?? "Failed to create external provider crypto invoice" });
        return;
      }
    }

    const [created] = await db
      .insert(cryptoTransactionsTable)
      .values({
        referenceId,
        merchantId: user.merchantId,
        direction: "deposit",
        assetId: asset.id,
        symbol: asset.symbol,
        network: asset.network,
        cryptoAmount: fmt8(finalCryptoAmount),
        inrRate: asset.inrRate,
        inrAmount: fmt2(calc.inrAmount),
        feeInr: fmt2(calc.feeInr),
        netInrAmount: fmt2(calc.netInrAmount),
        destinationAddress: destAddress,
        provider: providerName,
        providerOrderId,
        status: "pending",
        expiresAt,
        remarks: typeof remarks === "string" ? remarks.trim().slice(0, 500) || null : null,
      })
      .returning();

    req.log.info(
      { merchantId: user.merchantId, cryptoTxId: created!.id, symbol: asset.symbol, network: asset.network, inrAmount: calc.inrAmount },
      "crypto_deposit_created",
    );

    res.status(201).json({ transaction: serializeTx(created!) });
  } catch (err) {
    next(err);
  }
});

// POST /api/crypto/deposits/:id/submit-tx — submit blockchain TXID for verification
router.post("/deposits/:id/submit-tx", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const id = parseInt(req.params["id"] as string, 10);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid transaction id" });
      return;
    }

    const { txHash, senderAddress } = req.body as { txHash?: string; senderAddress?: string };
    const rawHash = typeof txHash === "string" ? txHash.trim() : "";
    if (!isValidTxHash(rawHash)) {
      res.status(400).json({ error: "Valid blockchain TXID / transaction hash (16–128 characters) is required" });
      return;
    }
    const cleanHash = normalizeTxHash(rawHash);

    const [existing] = await db
      .select()
      .from(cryptoTransactionsTable)
      .where(and(eq(cryptoTransactionsTable.id, id), eq(cryptoTransactionsTable.merchantId, user.merchantId)))
      .limit(1);

    if (!existing || existing.direction !== "deposit") {
      res.status(404).json({ error: "Deposit order not found" });
      return;
    }

    if (existing.status !== "pending" && existing.status !== "submitted") {
      res.status(409).json({ error: `Cannot submit TXID for a deposit in status "${existing.status}"` });
      return;
    }

    if (existing.expiresAt && new Date(existing.expiresAt).getTime() < Date.now()) {
      await db
        .update(cryptoTransactionsTable)
        .set({ status: "expired", updatedAt: new Date() })
        .where(and(eq(cryptoTransactionsTable.id, id), eq(cryptoTransactionsTable.status, "pending")));
      res.status(410).json({
        error: "This deposit rate quote has expired. Please create a fresh deposit order at the current exchange rate.",
      });
      return;
    }

    // Prevent TXID reuse across non-rejected/non-expired orders (case-insensitive + backed by DB partial unique index)
    const [duplicate] = await db
      .select({ id: cryptoTransactionsTable.id })
      .from(cryptoTransactionsTable)
      .where(
        and(
          sql`LOWER(${cryptoTransactionsTable.txHash}) = ${cleanHash}`,
          ne(cryptoTransactionsTable.id, id),
          ne(cryptoTransactionsTable.status, "rejected"),
          ne(cryptoTransactionsTable.status, "expired"),
        ),
      )
      .limit(1);

    if (duplicate) {
      res.status(409).json({ error: "This blockchain TXID has already been submitted on another order" });
      return;
    }

    let updated;
    try {
      const [row] = await db
        .update(cryptoTransactionsTable)
        .set({
          txHash: cleanHash,
          senderAddress: typeof senderAddress === "string" ? senderAddress.trim().slice(0, 150) || null : existing.senderAddress,
          status: "submitted",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(cryptoTransactionsTable.id, id),
            eq(cryptoTransactionsTable.merchantId, user.merchantId),
            or(eq(cryptoTransactionsTable.status, "pending"), eq(cryptoTransactionsTable.status, "submitted")),
          ),
        )
        .returning();
      updated = row;
    } catch (err: any) {
      if (err?.code === "23505") {
        res.status(409).json({ error: "This blockchain TXID has already been submitted on another order" });
        return;
      }
      throw err;
    }

    if (!updated) {
      res.status(409).json({ error: "Deposit order can no longer be updated" });
      return;
    }

    req.log.info({ merchantId: user.merchantId, cryptoTxId: id, txHash: cleanHash }, "crypto_deposit_tx_submitted");
    res.json({ transaction: serializeTx(updated) });
  } catch (err) {
    next(err);
  }
});

// POST /api/crypto/payouts — merchant requests a crypto payout (holds INR from available wallet atomically)
router.post("/payouts", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const [merchant] = await db
      .select({ id: merchantsTable.id, status: merchantsTable.status })
      .from(merchantsTable)
      .where(eq(merchantsTable.id, user.merchantId))
      .limit(1);
    if (!merchant || merchant.status !== "approved") {
      res.status(403).json({ error: "Merchant account must be approved to request crypto payouts" });
      return;
    }

    const settings = await getOrCreateProviderSettings();
    if (!settings.isEnabled) {
      res.status(403).json({ error: "Crypto payments are currently disabled by platform administrator" });
      return;
    }

    const { assetId, inrAmount, cryptoAmount, destinationAddress, remarks, idempotencyKey: bodyIdempKey } = req.body as {
      assetId?: number;
      inrAmount?: number;
      cryptoAmount?: number;
      destinationAddress?: string;
      remarks?: string;
      idempotencyKey?: string;
    };
    const headerIdempKey = req.header("idempotency-key") ?? req.header("x-idempotency-key");
    const rawIdempKey = typeof headerIdempKey === "string" && headerIdempKey.trim()
      ? headerIdempKey.trim()
      : typeof bodyIdempKey === "string" && bodyIdempKey.trim()
      ? bodyIdempKey.trim()
      : "";
    const idempotencyKey = rawIdempKey ? rawIdempKey.slice(0, 128) : null;

    if (idempotencyKey) {
      const [existingByIdemp] = await db
        .select()
        .from(cryptoTransactionsTable)
        .where(
          and(
            eq(cryptoTransactionsTable.merchantId, user.merchantId),
            eq(cryptoTransactionsTable.idempotencyKey, idempotencyKey),
          ),
        )
        .limit(1);
      if (existingByIdemp) {
        res.status(200).json({ transaction: serializeTx(existingByIdemp), idempotentReplay: true });
        return;
      }
    }

    const parsedAssetId = Number(assetId);
    if (!Number.isInteger(parsedAssetId) || parsedAssetId <= 0) {
      res.status(400).json({ error: "Valid assetId is required" });
      return;
    }

    const [asset] = await db
      .select()
      .from(cryptoAssetsTable)
      .where(and(eq(cryptoAssetsTable.id, parsedAssetId), eq(cryptoAssetsTable.isEnabled, true)))
      .limit(1);

    if (!asset || !asset.payoutEnabled) {
      res.status(400).json({ error: "Selected cryptocurrency is not available for payouts" });
      return;
    }

    const cleanDest = typeof destinationAddress === "string" ? destinationAddress.trim() : "";
    if (!isValidWalletAddress(cleanDest, asset.network)) {
      res.status(400).json({ error: `Invalid ${asset.network} destination wallet address` });
      return;
    }

    let calc;
    try {
      calc = calculateCryptoOrder({
        direction: "payout",
        inrAmount: inrAmount != null ? Number(inrAmount) : undefined,
        cryptoAmount: cryptoAmount != null ? Number(cryptoAmount) : undefined,
        inrRate: num(asset.inrRate),
        feePct: num(asset.payoutFeePct),
      });
    } catch (e: any) {
      res.status(400).json({ error: e?.message ?? "Invalid amount" });
      return;
    }

    const minPay = num(asset.minPayout);
    const maxPay = num(asset.maxPayout);
    if (calc.inrAmount < minPay || calc.inrAmount > maxPay) {
      res.status(400).json({
        error: `Payout amount must be between ₹${minPay.toLocaleString("en-IN")} and ₹${maxPay.toLocaleString("en-IN")}`,
      });
      return;
    }

    const refId = generateCryptoReference("payout");

    let result;
    try {
      result = await db.transaction(async (tx) => {
        if (idempotencyKey) {
          const [existingByIdemp] = await tx
            .select()
            .from(cryptoTransactionsTable)
            .where(
              and(
                eq(cryptoTransactionsTable.merchantId, user.merchantId),
                eq(cryptoTransactionsTable.idempotencyKey, idempotencyKey),
              ),
            )
            .limit(1);
          if (existingByIdemp) {
            return { transaction: existingByIdemp, idempotentReplay: true as const };
          }
        }

        await tx
          .insert(merchantWalletsTable)
          .values({ merchantId: user.merchantId })
          .onConflictDoNothing();

        const walletRows = await tx.execute(
          sql`SELECT id, available_balance, pending_balance, hold_balance FROM merchant_wallets WHERE merchant_id = ${user.merchantId} FOR UPDATE`,
        );
        const w = (walletRows.rows?.[0] ?? null) as {
          id: number;
          available_balance: string;
          pending_balance: string;
          hold_balance: string;
        } | null;

        const availBefore = num(w?.available_balance);
        const pendingBefore = num(w?.pending_balance);
        const holdBefore = num(w?.hold_balance);

        if (availBefore < calc.netInrAmount) {
          return { error: `Insufficient available wallet balance. Required ₹${calc.netInrAmount.toLocaleString("en-IN")} (incl. fee), available ₹${availBefore.toLocaleString("en-IN")}.` as const };
        }

        const availAfter = Math.round((availBefore - calc.netInrAmount) * 100) / 100;
        const holdAfter = Math.round((holdBefore + calc.netInrAmount) * 100) / 100;

        await tx
          .update(merchantWalletsTable)
          .set({
            availableBalance: fmt2(availAfter),
            holdBalance: fmt2(holdAfter),
            updatedAt: new Date(),
          })
          .where(eq(merchantWalletsTable.merchantId, user.merchantId));

        const [created] = await tx
          .insert(cryptoTransactionsTable)
          .values({
            referenceId: refId,
            idempotencyKey,
            merchantId: user.merchantId,
            direction: "payout",
            assetId: asset.id,
            symbol: asset.symbol,
            network: asset.network,
            cryptoAmount: fmt8(calc.cryptoAmount),
            inrRate: asset.inrRate,
            inrAmount: fmt2(calc.inrAmount),
            feeInr: fmt2(calc.feeInr),
            netInrAmount: fmt2(calc.netInrAmount),
            destinationAddress: cleanDest,
            provider: settings.provider,
            status: "pending",
            remarks: typeof remarks === "string" ? remarks.trim().slice(0, 500) || null : null,
            walletDebited: true,
          })
          .returning();

        await tx.insert(walletLedgerTable).values({
          merchantId: user.merchantId,
          txnType: "hold_created",
          bucket: "available",
          amount: fmt2(-calc.netInrAmount),
          availableBefore: fmt2(availBefore),
          availableAfter: fmt2(availAfter),
          pendingBefore: fmt2(pendingBefore),
          pendingAfter: fmt2(pendingBefore),
          referenceType: "crypto_payout",
          referenceId: created!.id,
          description: `Crypto payout hold ${refId} — ${fmt8(calc.cryptoAmount)} ${asset.symbol} (${asset.network})`,
          createdBy: user.id ?? null,
        });

        return { transaction: created!, idempotentReplay: false as const };
      });
    } catch (err: any) {
      if (err?.code === "23505" && idempotencyKey) {
        const [existingByIdemp] = await db
          .select()
          .from(cryptoTransactionsTable)
          .where(
            and(
              eq(cryptoTransactionsTable.merchantId, user.merchantId),
              eq(cryptoTransactionsTable.idempotencyKey, idempotencyKey),
            ),
          )
          .limit(1);
        if (existingByIdemp) {
          res.status(200).json({ transaction: serializeTx(existingByIdemp), idempotentReplay: true });
          return;
        }
      }
      throw err;
    }

    if ("error" in result) {
      res.status(400).json({ error: result.error });
      return;
    }

    if (result.idempotentReplay) {
      res.status(200).json({ transaction: serializeTx(result.transaction), idempotentReplay: true });
      return;
    }

    req.log.info(
      { merchantId: user.merchantId, cryptoTxId: result.transaction.id, symbol: asset.symbol, network: asset.network, netInrAmount: calc.netInrAmount },
      "crypto_payout_requested",
    );

    res.status(201).json({ transaction: serializeTx(result.transaction) });
  } catch (err) {
    next(err);
  }
});

// ── Merchant Crypto Payment Links ───────────────────────────────────────────

function serializePaymentLink(l: typeof cryptoPaymentLinksTable.$inferSelect) {
  const isExpired =
    l.status === "active" && Boolean(l.expiresAt && new Date(l.expiresAt).getTime() < Date.now());
  return {
    id: l.id,
    slug: l.slug,
    merchantId: l.merchantId,
    title: l.title,
    description: l.description,
    amountInr: l.amountInr != null ? num(l.amountInr) : null,
    customerName: l.customerName,
    customerEmail: l.customerEmail,
    allowedSymbols: l.allowedSymbols,
    isSingleUse: l.isSingleUse,
    status: isExpired ? "expired" : l.status,
    usageCount: l.usageCount,
    totalCollectedInr: num(l.totalCollectedInr),
    expiresAt: l.expiresAt,
    createdAt: l.createdAt,
    updatedAt: l.updatedAt,
  };
}

// GET /api/crypto/payment-links — merchant's shareable crypto checkout links
router.get("/payment-links", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const rows = await db
      .select()
      .from(cryptoPaymentLinksTable)
      .where(eq(cryptoPaymentLinksTable.merchantId, user.merchantId))
      .orderBy(desc(cryptoPaymentLinksTable.createdAt))
      .limit(100);

    res.json({ links: rows.map(serializePaymentLink) });
  } catch (err) {
    next(err);
  }
});

// POST /api/crypto/payment-links — create a hosted crypto checkout link
router.post("/payment-links", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const [merchant] = await db
      .select({ id: merchantsTable.id, status: merchantsTable.status })
      .from(merchantsTable)
      .where(eq(merchantsTable.id, user.merchantId))
      .limit(1);
    if (!merchant || merchant.status !== "approved") {
      res.status(403).json({ error: "Merchant account must be approved to create crypto payment links" });
      return;
    }

    const { title, description, amountInr, allowedSymbols, isSingleUse, expiresInHours } = req.body as {
      title?: string;
      description?: string;
      amountInr?: number | string | null;
      allowedSymbols?: string;
      isSingleUse?: boolean;
      expiresInHours?: number | null;
    };

    const cleanTitle = typeof title === "string" ? title.trim().slice(0, 120) : "";
    if (!cleanTitle) {
      res.status(400).json({ error: "Link title is required" });
      return;
    }

    const cleanSymbols =
      typeof allowedSymbols === "string" && allowedSymbols.trim()
        ? allowedSymbols
            .split(",")
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
            .slice(0, 20)
            .join(",")
        : null;

    let fixedAmount: string | null = null;
    if (amountInr !== undefined && amountInr !== null && String(amountInr).trim() !== "") {
      const parsed = Number(amountInr);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        res.status(400).json({ error: "Fixed INR amount must be a positive number" });
        return;
      }
      const eligibleAssets = await db
        .select({
          symbol: cryptoAssetsTable.symbol,
          minDeposit: cryptoAssetsTable.minDeposit,
          maxDeposit: cryptoAssetsTable.maxDeposit,
        })
        .from(cryptoAssetsTable)
        .where(and(eq(cryptoAssetsTable.isEnabled, true), eq(cryptoAssetsTable.depositEnabled, true)));

      const allowedSet = cleanSymbols ? new Set(cleanSymbols.split(",")) : null;
      const filteredAssets = eligibleAssets.filter(
        (a) => !allowedSet || allowedSet.has(a.symbol.toUpperCase()),
      );
      const minAccepted =
        filteredAssets.length > 0
          ? Math.min(...filteredAssets.map((a) => num(a.minDeposit)))
          : 500;
      const maxAccepted =
        filteredAssets.length > 0
          ? Math.max(...filteredAssets.map((a) => num(a.maxDeposit)))
          : 1000000;
      const matchesAny = filteredAssets.some(
        (a) => parsed >= num(a.minDeposit) && parsed <= num(a.maxDeposit),
      );
      if (filteredAssets.length === 0 || !matchesAny) {
        res.status(400).json({
          error: `Fixed INR amount must fall within at least one enabled cryptocurrency's deposit limits (₹${minAccepted.toLocaleString("en-IN")} – ₹${maxAccepted.toLocaleString("en-IN")})`,
        });
        return;
      }
      fixedAmount = fmt2(parsed);
    }

    let expiresAt: Date | null = null;
    if (expiresInHours !== undefined && expiresInHours !== null && Number(expiresInHours) > 0) {
      const hrs = Math.min(24 * 365, Math.max(1, Number(expiresInHours)));
      expiresAt = new Date(Date.now() + hrs * 3600 * 1000);
    }

    const slug = `rkc-${randomBytes(5).toString("hex")}`;

    const [created] = await db
      .insert(cryptoPaymentLinksTable)
      .values({
        slug,
        merchantId: user.merchantId,
        title: cleanTitle,
        description: typeof description === "string" ? description.trim().slice(0, 500) || null : null,
        amountInr: fixedAmount,
        allowedSymbols: cleanSymbols,
        isSingleUse: Boolean(isSingleUse),
        status: "active",
        expiresAt,
      })
      .returning();

    req.log.info({ merchantId: user.merchantId, slug }, "crypto_payment_link_created");
    res.status(201).json({ link: serializePaymentLink(created!) });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/crypto/payment-links/:id — pause or reactivate link
router.patch("/payment-links/:id", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const id = parseInt(req.params["id"] as string, 10);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid link id" });
      return;
    }

    const { status } = req.body as { status?: string };
    if (status !== "active" && status !== "paused") {
      res.status(400).json({ error: "Status must be 'active' or 'paused'" });
      return;
    }

    const [updated] = await db
      .update(cryptoPaymentLinksTable)
      .set({ status, updatedAt: new Date() })
      .where(
        and(
          eq(cryptoPaymentLinksTable.id, id),
          eq(cryptoPaymentLinksTable.merchantId, user.merchantId),
          ne(cryptoPaymentLinksTable.status, "paid"),
        ),
      )
      .returning();

    if (!updated) {
      res.status(404).json({ error: "Crypto payment link not found or already completed" });
      return;
    }

    res.json({ link: serializePaymentLink(updated) });
  } catch (err) {
    next(err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// ADMIN / SUPER ADMIN ROUTES
// ═══════════════════════════════════════════════════════════════════════════════

// GET /api/crypto/admin/summary — platform-wide clickable KPIs
router.get("/admin/summary", ...requireCryptoAdmin, async (_req, res, next) => {
  try {
    const [[agg], [assetAgg]] = await Promise.all([
      db
        .select({
          totalCount: count(),
          depositVolumeInr: sum(
            sql`CASE WHEN ${cryptoTransactionsTable.direction} = 'deposit' AND ${cryptoTransactionsTable.status} = 'completed' THEN ${cryptoTransactionsTable.inrAmount} ELSE 0 END`
          ),
          payoutVolumeInr: sum(
            sql`CASE WHEN ${cryptoTransactionsTable.direction} = 'payout' AND ${cryptoTransactionsTable.status} = 'completed' THEN ${cryptoTransactionsTable.inrAmount} ELSE 0 END`
          ),
          totalFeesInr: sum(
            sql`CASE WHEN ${cryptoTransactionsTable.status} = 'completed' THEN ${cryptoTransactionsTable.feeInr} ELSE 0 END`
          ),
          pendingDeposits: count(
            sql`CASE WHEN ${cryptoTransactionsTable.direction} = 'deposit' AND ${cryptoTransactionsTable.status} IN ('pending', 'submitted') THEN 1 END`
          ),
          pendingPayouts: count(
            sql`CASE WHEN ${cryptoTransactionsTable.direction} = 'payout' AND ${cryptoTransactionsTable.status} IN ('pending', 'submitted') THEN 1 END`
          ),
          completedCount: count(
            sql`CASE WHEN ${cryptoTransactionsTable.status} = 'completed' THEN 1 END`
          ),
          rejectedCount: count(
            sql`CASE WHEN ${cryptoTransactionsTable.status} = 'rejected' THEN 1 END`
          ),
        })
        .from(cryptoTransactionsTable),
      db
        .select({
          totalAssets: count(),
          activeAssets: count(sql`CASE WHEN ${cryptoAssetsTable.isEnabled} = true THEN 1 END`),
        })
        .from(cryptoAssetsTable),
    ]);

    res.json({
      totalCount: Number(agg?.totalCount ?? 0),
      depositVolumeInr: num(agg?.depositVolumeInr),
      payoutVolumeInr: num(agg?.payoutVolumeInr),
      totalFeesInr: num(agg?.totalFeesInr),
      pendingDeposits: Number(agg?.pendingDeposits ?? 0),
      pendingPayouts: Number(agg?.pendingPayouts ?? 0),
      completedCount: Number(agg?.completedCount ?? 0),
      rejectedCount: Number(agg?.rejectedCount ?? 0),
      totalAssets: Number(assetAgg?.totalAssets ?? 0),
      activeAssets: Number(assetAgg?.activeAssets ?? 0),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/crypto/admin/assets — all coins & networks
router.get("/admin/assets", ...requireCryptoAdmin, async (_req, res, next) => {
  try {
    const rows = await db
      .select()
      .from(cryptoAssetsTable)
      .orderBy(asc(cryptoAssetsTable.sortOrder), asc(cryptoAssetsTable.id));
    res.json({ assets: rows.map(serializeAsset) });
  } catch (err) {
    next(err);
  }
});

// POST /api/crypto/admin/assets — add a coin/network (Super Admin only)
router.post("/admin/assets", requireAdmin, requireSuperAdmin, async (req, res, next) => {
  try {
    const actor = (req as any).user;
    const body = req.body as Record<string, unknown>;
    const symbol = typeof body.symbol === "string" ? body.symbol.trim().toUpperCase().slice(0, 20) : "";
    const network = typeof body.network === "string" ? body.network.trim().slice(0, 40) : "";
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    const walletAddress = typeof body.walletAddress === "string" ? body.walletAddress.trim().slice(0, 150) : "";

    if (!symbol || !network || !name) {
      res.status(400).json({ error: "symbol, network, and name are required" });
      return;
    }
    if (walletAddress && !isValidWalletAddress(walletAddress, network)) {
      res.status(400).json({ error: `Invalid ${network} wallet address format` });
      return;
    }

    const inrRate = Number(body.inrRate ?? 0);
    if (!Number.isFinite(inrRate) || inrRate <= 0) {
      res.status(400).json({ error: "Positive inrRate is required" });
      return;
    }

    const minDeposit = Number(body.minDeposit ?? 500);
    const maxDeposit = Number(body.maxDeposit ?? 1000000);
    const minPayout = Number(body.minPayout ?? 500);
    const maxPayout = Number(body.maxPayout ?? 1000000);
    const depositFeePct = Number(body.depositFeePct ?? 0.5);
    const payoutFeePct = Number(body.payoutFeePct ?? 0.75);
    const rateMarkupPct = Number(body.rateMarkupPct ?? 1.0);
    const autoRateEnabled = body.autoRateEnabled !== false;
    const confirmationsRequired = parseInt(String(body.confirmationsRequired ?? 1), 10);

    if (!Number.isFinite(minDeposit) || !Number.isFinite(maxDeposit) || minDeposit < 1 || maxDeposit < minDeposit) {
      res.status(400).json({ error: "minDeposit must be >= 1 and <= maxDeposit" });
      return;
    }
    if (!Number.isFinite(minPayout) || !Number.isFinite(maxPayout) || minPayout < 1 || maxPayout < minPayout) {
      res.status(400).json({ error: "minPayout must be >= 1 and <= maxPayout" });
      return;
    }
    if (!Number.isFinite(depositFeePct) || depositFeePct < 0 || depositFeePct > 25) {
      res.status(400).json({ error: "depositFeePct must be between 0 and 25" });
      return;
    }
    if (!Number.isFinite(payoutFeePct) || payoutFeePct < 0 || payoutFeePct > 25) {
      res.status(400).json({ error: "payoutFeePct must be between 0 and 25" });
      return;
    }
    if (!Number.isFinite(rateMarkupPct) || rateMarkupPct < -10 || rateMarkupPct > 25) {
      res.status(400).json({ error: "rateMarkupPct must be between -10 and 25" });
      return;
    }

    const [created] = await db
      .insert(cryptoAssetsTable)
      .values({
        symbol,
        network,
        name,
        walletAddress,
        inrRate: inrRate.toFixed(4),
        autoRateEnabled,
        rateMarkupPct: rateMarkupPct.toFixed(3),
        rateSource: "manual",
        minDeposit: fmt2(minDeposit),
        maxDeposit: fmt2(maxDeposit),
        minPayout: fmt2(minPayout),
        maxPayout: fmt2(maxPayout),
        depositFeePct: depositFeePct.toFixed(3),
        payoutFeePct: payoutFeePct.toFixed(3),
        confirmationsRequired: Number.isInteger(confirmationsRequired) && confirmationsRequired >= 1 ? confirmationsRequired : 1,
        isEnabled: body.isEnabled !== false,
        depositEnabled: body.depositEnabled !== false,
        payoutEnabled: body.payoutEnabled !== false,
        updatedBy: actor?.id ?? null,
      })
      .returning();

    await db.insert(auditLogsTable).values({
      adminId: actor?.id ?? null,
      adminEmail: actor?.email ?? null,
      action: "crypto_asset_created",
      targetType: "crypto_asset",
      targetId: created!.id,
      details: JSON.stringify({ symbol, network, inrRate }),
      ipAddress: req.ip ?? null,
    });

    res.status(201).json({ asset: serializeAsset(created!) });
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ error: "This coin and network combination already exists" });
      return;
    }
    next(err);
  }
});

// PUT /api/crypto/admin/assets/:id — update coin rate, wallet address, fees, toggles (Super Admin only)
router.put("/admin/assets/:id", requireAdmin, requireSuperAdmin, async (req, res, next) => {
  try {
    const actor = (req as any).user;
    const id = parseInt(req.params["id"] as string, 10);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid asset id" });
      return;
    }

    const [existing] = await db.select().from(cryptoAssetsTable).where(eq(cryptoAssetsTable.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: "Crypto asset not found" });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const update: Record<string, unknown> = {
      updatedBy: actor?.id ?? null,
      updatedAt: new Date(),
    };

    if (typeof body.name === "string" && body.name.trim()) update.name = body.name.trim().slice(0, 120);
    if (typeof body.walletAddress === "string") {
      const addr = body.walletAddress.trim().slice(0, 150);
      if (addr && !isValidWalletAddress(addr, existing.network)) {
        res.status(400).json({ error: `Invalid ${existing.network} wallet address format` });
        return;
      }
      update.walletAddress = addr;
    }
    if (body.inrRate !== undefined) {
      const rate = Number(body.inrRate);
      if (!Number.isFinite(rate) || rate <= 0) {
        res.status(400).json({ error: "inrRate must be greater than zero" });
        return;
      }
      update.inrRate = rate.toFixed(4);
      update.rateSource = "manual";
    }
    if (typeof body.autoRateEnabled === "boolean") {
      update.autoRateEnabled = body.autoRateEnabled;
    }
    if (body.rateMarkupPct !== undefined) {
      const markup = Number(body.rateMarkupPct);
      if (!Number.isFinite(markup) || markup < -10 || markup > 25) {
        res.status(400).json({ error: "rateMarkupPct must be between -10 and 25" });
        return;
      }
      update.rateMarkupPct = markup.toFixed(3);
    }
    const nextMinDeposit = body.minDeposit !== undefined ? Number(body.minDeposit) : num(existing.minDeposit);
    const nextMaxDeposit = body.maxDeposit !== undefined ? Number(body.maxDeposit) : num(existing.maxDeposit);
    if (!Number.isFinite(nextMinDeposit) || !Number.isFinite(nextMaxDeposit) || nextMinDeposit < 1 || nextMaxDeposit < nextMinDeposit) {
      res.status(400).json({ error: "minDeposit must be >= 1 and <= maxDeposit" });
      return;
    }
    const nextMinPayout = body.minPayout !== undefined ? Number(body.minPayout) : num(existing.minPayout);
    const nextMaxPayout = body.maxPayout !== undefined ? Number(body.maxPayout) : num(existing.maxPayout);
    if (!Number.isFinite(nextMinPayout) || !Number.isFinite(nextMaxPayout) || nextMinPayout < 1 || nextMaxPayout < nextMinPayout) {
      res.status(400).json({ error: "minPayout must be >= 1 and <= maxPayout" });
      return;
    }
    if (body.minDeposit !== undefined) update.minDeposit = fmt2(nextMinDeposit);
    if (body.maxDeposit !== undefined) update.maxDeposit = fmt2(nextMaxDeposit);
    if (body.minPayout !== undefined) update.minPayout = fmt2(nextMinPayout);
    if (body.maxPayout !== undefined) update.maxPayout = fmt2(nextMaxPayout);
    if (body.depositFeePct !== undefined) {
      const fee = Number(body.depositFeePct);
      if (!Number.isFinite(fee) || fee < 0 || fee > 25) {
        res.status(400).json({ error: "depositFeePct must be between 0 and 25" });
        return;
      }
      update.depositFeePct = fee.toFixed(3);
    }
    if (body.payoutFeePct !== undefined) {
      const fee = Number(body.payoutFeePct);
      if (!Number.isFinite(fee) || fee < 0 || fee > 25) {
        res.status(400).json({ error: "payoutFeePct must be between 0 and 25" });
        return;
      }
      update.payoutFeePct = fee.toFixed(3);
    }
    if (body.confirmationsRequired !== undefined) {
      const conf = parseInt(String(body.confirmationsRequired), 10);
      if (!Number.isInteger(conf) || conf < 1 || conf > 100) {
        res.status(400).json({ error: "confirmationsRequired must be between 1 and 100" });
        return;
      }
      update.confirmationsRequired = conf;
    }
    if (typeof body.isEnabled === "boolean") update.isEnabled = body.isEnabled;
    if (typeof body.depositEnabled === "boolean") update.depositEnabled = body.depositEnabled;
    if (typeof body.payoutEnabled === "boolean") update.payoutEnabled = body.payoutEnabled;

    const [updated] = await db
      .update(cryptoAssetsTable)
      .set(update as any)
      .where(eq(cryptoAssetsTable.id, id))
      .returning();

    await db.insert(auditLogsTable).values({
      adminId: actor?.id ?? null,
      adminEmail: actor?.email ?? null,
      action: "crypto_asset_updated",
      targetType: "crypto_asset",
      targetId: id,
      details: JSON.stringify({ symbol: existing.symbol, network: existing.network, isEnabled: updated!.isEnabled, inrRate: updated!.inrRate }),
      ipAddress: req.ip ?? null,
    });

    res.json({ asset: serializeAsset(updated!) });
  } catch (err) {
    next(err);
  }
});

// GET /api/crypto/admin/provider-settings — masked provider config
router.get("/admin/provider-settings", ...requireCryptoAdmin, async (_req, res, next) => {
  try {
    const s = await getOrCreateProviderSettings();
    res.json({
      settings: {
        id: s.id,
        mode: s.mode,
        provider: s.provider,
        environment: s.environment,
        hasApiKey: Boolean(s.apiKeyEncrypted),
        hasIpnSecret: Boolean(s.ipnSecretEncrypted),
        webhookUrl: s.webhookUrl ?? "",
        isEnabled: s.isEnabled,
        autoCreditEnabled: s.autoCreditEnabled,
        updatedAt: s.updatedAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/crypto/admin/provider-settings — Super Admin only
router.put("/admin/provider-settings", requireAdmin, requireSuperAdmin, async (req, res, next) => {
  try {
    const actor = (req as any).user;
    const current = await getOrCreateProviderSettings();
    const body = req.body as Record<string, unknown>;

    const update: Record<string, unknown> = {
      updatedBy: actor?.id ?? null,
      updatedAt: new Date(),
    };

    if (typeof body.mode === "string" && (VALID_MODES as readonly string[]).includes(body.mode)) {
      update.mode = body.mode;
    }
    if (typeof body.provider === "string" && (VALID_PROVIDERS as readonly string[]).includes(body.provider)) {
      update.provider = body.provider;
    }
    if (typeof body.environment === "string" && (VALID_ENVIRONMENTS as readonly string[]).includes(body.environment)) {
      update.environment = body.environment;
    }
    if (typeof body.webhookUrl === "string") {
      update.webhookUrl = body.webhookUrl.trim().slice(0, 500) || null;
    }
    const nextProvider =
      typeof update.provider === "string" ? update.provider : current.provider;
    const nextEnvironment =
      typeof update.environment === "string" ? update.environment : current.environment;
    const providerChanged = nextProvider !== current.provider;
    const suppliedApiKey = typeof body.apiKey === "string" && body.apiKey.trim().length > 0;
    const suppliedIpnSecret = typeof body.ipnSecret === "string" && body.ipnSecret.trim().length > 0;

    // Switching providers invalidates stale credentials unless replacements are supplied
    if (providerChanged) {
      if (!suppliedApiKey) update.apiKeyEncrypted = null;
      if (!suppliedIpnSecret) update.ipnSecretEncrypted = null;
    }

    const hasEffectiveApiKey = suppliedApiKey || (!providerChanged && Boolean(current.apiKeyEncrypted));
    const hasEffectiveIpnSecret = suppliedIpnSecret || (!providerChanged && Boolean(current.ipnSecretEncrypted));

    if (typeof body.isEnabled === "boolean") update.isEnabled = body.isEnabled;
    if (body.autoCreditEnabled === true) {
      if (nextProvider !== "nowpayments") {
        res.status(400).json({
          error: "Automatic IPN webhook credit is currently supported for NOWPayments live orders. Select NOWPayments to enable auto-credit.",
        });
        return;
      }
      if (nextEnvironment !== "live") {
        res.status(400).json({
          error: "Auto-credit webhook settlement is restricted to the live environment so sandbox callbacks never credit real merchant wallets.",
        });
        return;
      }
      if (!hasEffectiveApiKey || !hasEffectiveIpnSecret) {
        res.status(400).json({
          error: "Configure both the NOWPayments API Key and IPN Secret before enabling automatic webhook credit.",
        });
        return;
      }
      update.autoCreditEnabled = true;
    } else if (
      body.autoCreditEnabled === false ||
      nextProvider !== "nowpayments" ||
      nextEnvironment !== "live" ||
      (providerChanged && (!suppliedApiKey || !suppliedIpnSecret))
    ) {
      update.autoCreditEnabled = false;
    }

    if (typeof body.apiKey === "string" && body.apiKey.trim()) {
      update.apiKeyEncrypted = encryptSecret(body.apiKey.trim());
    }
    if (typeof body.ipnSecret === "string" && body.ipnSecret.trim()) {
      update.ipnSecretEncrypted = encryptSecret(body.ipnSecret.trim());
    }

    const [updated] = await db
      .update(cryptoProviderSettingsTable)
      .set(update as any)
      .where(eq(cryptoProviderSettingsTable.id, current.id))
      .returning();

    await db.insert(auditLogsTable).values({
      adminId: actor?.id ?? null,
      adminEmail: actor?.email ?? null,
      action: "crypto_provider_settings_updated",
      targetType: "crypto_provider_settings",
      targetId: current.id,
      details: JSON.stringify({ mode: updated!.mode, provider: updated!.provider, environment: updated!.environment, isEnabled: updated!.isEnabled }),
      ipAddress: req.ip ?? null,
    });

    res.json({
      settings: {
        id: updated!.id,
        mode: updated!.mode,
        provider: updated!.provider,
        environment: updated!.environment,
        hasApiKey: Boolean(updated!.apiKeyEncrypted),
        hasIpnSecret: Boolean(updated!.ipnSecretEncrypted),
        webhookUrl: updated!.webhookUrl ?? "",
        isEnabled: updated!.isEnabled,
        autoCreditEnabled: updated!.autoCreditEnabled,
        updatedAt: updated!.updatedAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/crypto/admin/sync-rates — Super Admin manual trigger for live CoinGecko/Binance INR rates
router.post("/admin/sync-rates", requireAdmin, requireSuperAdmin, async (req, res, next) => {
  try {
    const actor = (req as any).user;
    const result = await syncCryptoAssetRates({
      actorId: actor?.id ?? null,
      actorEmail: actor?.email ?? null,
      ipAddress: req.ip ?? null,
      recordAudit: true,
    });
    res.json(result);
  } catch (err: any) {
    req.log.warn({ err }, "crypto_manual_rate_sync_failed");
    res.status(502).json({ error: err?.message ?? "Failed to sync live market rates" });
  }
});

// GET /api/crypto/admin/transactions — all merchant crypto deposits & payouts
router.get("/admin/transactions", ...requireCryptoAdmin, async (req, res, next) => {
  try {
    const { direction, status, symbol, search, page = "1", limit = "20" } =
      req.query as Record<string, string>;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    const conditions = [];
    if (direction && direction !== "all") conditions.push(eq(cryptoTransactionsTable.direction, direction));
    if (status && status !== "all") {
      if (status === "pending_any") {
        conditions.push(or(eq(cryptoTransactionsTable.status, "pending"), eq(cryptoTransactionsTable.status, "submitted"))!);
      } else {
        conditions.push(eq(cryptoTransactionsTable.status, status));
      }
    }
    if (symbol && symbol !== "all") conditions.push(eq(cryptoTransactionsTable.symbol, symbol.toUpperCase()));
    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      conditions.push(
        or(
          ilike(cryptoTransactionsTable.referenceId, q),
          ilike(cryptoTransactionsTable.txHash, q),
          ilike(cryptoTransactionsTable.destinationAddress, q),
          ilike(merchantsTable.businessName, q),
        )!,
      );
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [[{ total }], rows] = await Promise.all([
      db
        .select({ total: count() })
        .from(cryptoTransactionsTable)
        .leftJoin(merchantsTable, eq(cryptoTransactionsTable.merchantId, merchantsTable.id))
        .where(where),
      db
        .select({
          tx: cryptoTransactionsTable,
          merchantName: merchantsTable.businessName,
        })
        .from(cryptoTransactionsTable)
        .leftJoin(merchantsTable, eq(cryptoTransactionsTable.merchantId, merchantsTable.id))
        .where(where)
        .orderBy(desc(cryptoTransactionsTable.createdAt))
        .limit(limitNum)
        .offset(offset),
    ]);

    res.json({
      data: rows.map(r => serializeTx(r.tx, r.merchantName)),
      total: Number(total ?? 0),
      page: pageNum,
      limit: limitNum,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/crypto/admin/transactions/:id/approve — approve & settle deposit or payout atomically
router.post("/admin/transactions/:id/approve", ...requireCryptoAdmin, async (req, res, next) => {
  try {
    const actor = (req as any).user;
    const id = parseInt(req.params["id"] as string, 10);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid transaction id" });
      return;
    }

    const { txHash, adminNotes } = req.body as { txHash?: string; adminNotes?: string };
    const cleanHash = typeof txHash === "string" ? txHash.trim() : "";
    const cleanNotes = typeof adminNotes === "string" ? adminNotes.trim().slice(0, 500) || null : null;
    const actorPerms = actor?.isSuperAdmin ? null : await resolveUserPermissions(actor, res);

    let outcome;
    try {
      outcome = await db.transaction(async (tx) => {
        const locked = await tx.execute(
          sql`SELECT * FROM crypto_transactions WHERE id = ${id} FOR UPDATE`,
        );
        const raw = locked.rows?.[0] as Record<string, any> | undefined;
        if (!raw) return { statusCode: 404 as const, error: "Crypto transaction not found" };

        const direction = raw.direction as "deposit" | "payout";
        const requiredPerm = direction === "payout" ? "admin_payouts" : "admin_transactions";
        if (!actor?.isSuperAdmin && !checkPermission(actorPerms!, requiredPerm)) {
          return { statusCode: 403 as const, error: `Permission denied: ${requiredPerm} required` };
        }

        if (raw.status === "completed" || raw.status === "rejected" || raw.status === "expired") {
          return { statusCode: 409 as const, error: `Transaction is already ${raw.status}` };
        }

        const merchantId = Number(raw.merchant_id);
        const inrAmount = num(raw.inr_amount);
        const feeInr = num(raw.fee_inr);
        const netInrAmount = num(raw.net_inr_amount);
        const refId = String(raw.reference_id);
        const symbol = String(raw.symbol);
        const network = String(raw.network);
        const cryptoAmount = num(raw.crypto_amount);

        if (direction === "payout") {
          const rawFinalHash = cleanHash || (typeof raw.tx_hash === "string" ? raw.tx_hash.trim() : "");
          if (!isValidTxHash(rawFinalHash)) {
            return { statusCode: 400 as const, error: "Valid outbound blockchain TXID is required to complete a crypto payout" };
          }
          const finalHash = normalizeTxHash(rawFinalHash);
          const [dupPayoutTx] = await tx
            .select({ id: cryptoTransactionsTable.id })
            .from(cryptoTransactionsTable)
            .where(
              and(
                sql`LOWER(${cryptoTransactionsTable.txHash}) = ${finalHash}`,
                ne(cryptoTransactionsTable.id, id),
                ne(cryptoTransactionsTable.status, "rejected"),
                ne(cryptoTransactionsTable.status, "expired"),
              ),
            )
            .limit(1);
          if (dupPayoutTx) {
            return { statusCode: 409 as const, error: "This blockchain TXID is already linked to another transaction" };
          }

          const wRows = await tx.execute(
            sql`SELECT available_balance, pending_balance, hold_balance, total_payout, total_charges FROM merchant_wallets WHERE merchant_id = ${merchantId} FOR UPDATE`,
          );
          const w = wRows.rows?.[0] as Record<string, any> | undefined;
          const avail = num(w?.available_balance);
          const pending = num(w?.pending_balance);
          const holdBefore = num(w?.hold_balance);
          const holdAfter = Math.max(0, Math.round((holdBefore - netInrAmount) * 100) / 100);
          const totalPayoutAfter = Math.round((num(w?.total_payout) + inrAmount) * 100) / 100;
          const totalChargesAfter = Math.round((num(w?.total_charges) + feeInr) * 100) / 100;

          await tx
            .update(merchantWalletsTable)
            .set({
              holdBalance: fmt2(holdAfter),
              totalPayout: fmt2(totalPayoutAfter),
              totalCharges: fmt2(totalChargesAfter),
              updatedAt: new Date(),
            })
            .where(eq(merchantWalletsTable.merchantId, merchantId));

          await tx.insert(walletLedgerTable).values({
            merchantId,
            txnType: "payout_success",
            bucket: "hold",
            amount: fmt2(-netInrAmount),
            availableBefore: fmt2(avail),
            availableAfter: fmt2(avail),
            pendingBefore: fmt2(pending),
            pendingAfter: fmt2(pending),
            referenceType: "crypto_payout",
            referenceId: id,
            description: `Crypto payout completed ${refId} — ${fmt8(cryptoAmount)} ${symbol} (${network}) TX: ${finalHash.slice(0, 16)}…`,
            createdBy: actor?.id ?? null,
          });

          const [updated] = await tx
            .update(cryptoTransactionsTable)
            .set({
              status: "completed",
              txHash: finalHash,
              adminNotes: cleanNotes ?? raw.admin_notes,
              reviewedBy: actor?.id ?? null,
              reviewedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(cryptoTransactionsTable.id, id))
            .returning();

          await tx.insert(auditLogsTable).values({
            adminId: actor?.id ?? null,
            adminEmail: actor?.email ?? null,
            action: "crypto_payout_approved",
            targetType: "crypto_transaction",
            targetId: id,
            details: JSON.stringify({ referenceId: refId, symbol, network, inrAmount, txHash: finalHash }),
            ipAddress: req.ip ?? null,
          });

          return { statusCode: 200 as const, transaction: updated! };
        }

        // Deposit approval — enforce quote expiry for unsubmitted deposits and credit merchant wallet atomically
        if (raw.status === "pending" && raw.expires_at && new Date(raw.expires_at).getTime() < Date.now()) {
          await tx
            .update(cryptoTransactionsTable)
            .set({ status: "expired", updatedAt: new Date() })
            .where(eq(cryptoTransactionsTable.id, id));
          return { statusCode: 410 as const, error: "Deposit rate quote expired before payment was submitted and cannot be approved" };
        }
        if (raw.wallet_credited) {
          return { statusCode: 409 as const, error: "Deposit has already been credited to merchant wallet" };
        }
        const rawFinalHash = cleanHash || (typeof raw.tx_hash === "string" ? raw.tx_hash.trim() : "");
        if (!isValidTxHash(rawFinalHash)) {
          return { statusCode: 400 as const, error: "Valid blockchain TXID is required to approve a crypto deposit" };
        }
        const finalHash = normalizeTxHash(rawFinalHash);
        const [dupDepositTx] = await tx
          .select({ id: cryptoTransactionsTable.id })
          .from(cryptoTransactionsTable)
          .where(
            and(
              sql`LOWER(${cryptoTransactionsTable.txHash}) = ${finalHash}`,
              ne(cryptoTransactionsTable.id, id),
              ne(cryptoTransactionsTable.status, "rejected"),
              ne(cryptoTransactionsTable.status, "expired"),
            ),
          )
          .limit(1);
        if (dupDepositTx) {
          return { statusCode: 409 as const, error: "This blockchain TXID is already linked to another transaction" };
        }

        if (raw.payment_link_id) {
          const linkId = Number(raw.payment_link_id);
          const lockedLinks = await tx.execute(
            sql`SELECT id, is_single_use, usage_count, status FROM crypto_payment_links WHERE id = ${linkId} FOR UPDATE`,
          );
          const lockedLink = lockedLinks.rows?.[0] as Record<string, any> | undefined;
          if (lockedLink && lockedLink.is_single_use && Number(lockedLink.usage_count ?? 0) >= 1) {
            return { statusCode: 409 as const, error: "Single-use payment link has already been settled" };
          }
        }

        await tx.insert(merchantWalletsTable).values({ merchantId }).onConflictDoNothing();
        const wRows = await tx.execute(
          sql`SELECT available_balance, pending_balance, total_collection, total_charges FROM merchant_wallets WHERE merchant_id = ${merchantId} FOR UPDATE`,
        );
        const w = wRows.rows?.[0] as Record<string, any> | undefined;
        const availBefore = num(w?.available_balance);
        const pendingBefore = num(w?.pending_balance);
        const availAfter = Math.round((availBefore + netInrAmount) * 100) / 100;
        const totalCollAfter = Math.round((num(w?.total_collection) + inrAmount) * 100) / 100;
        const totalChargesAfter = Math.round((num(w?.total_charges) + feeInr) * 100) / 100;

        await tx
          .update(merchantWalletsTable)
          .set({
            availableBalance: fmt2(availAfter),
            totalCollection: fmt2(totalCollAfter),
            totalCharges: fmt2(totalChargesAfter),
            updatedAt: new Date(),
          })
          .where(eq(merchantWalletsTable.merchantId, merchantId));

        await tx.insert(walletLedgerTable).values({
          merchantId,
          txnType: "manual_credit",
          bucket: "available",
          amount: fmt2(netInrAmount),
          availableBefore: fmt2(availBefore),
          availableAfter: fmt2(availAfter),
          pendingBefore: fmt2(pendingBefore),
          pendingAfter: fmt2(pendingBefore),
          referenceType: "crypto_deposit",
          referenceId: id,
          description: `Crypto deposit credited ${refId} — ${fmt8(cryptoAmount)} ${symbol} (${network})`,
          createdBy: actor?.id ?? null,
        });

        const [updated] = await tx
          .update(cryptoTransactionsTable)
          .set({
            status: "completed",
            txHash: finalHash,
            walletCredited: true,
            adminNotes: cleanNotes ?? raw.admin_notes,
            reviewedBy: actor?.id ?? null,
            reviewedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(cryptoTransactionsTable.id, id))
          .returning();

        if (raw.payment_link_id) {
          const linkId = Number(raw.payment_link_id);
          await tx
            .update(cryptoPaymentLinksTable)
            .set({
              usageCount: sql`${cryptoPaymentLinksTable.usageCount} + 1`,
              totalCollectedInr: sql`${cryptoPaymentLinksTable.totalCollectedInr} + ${fmt2(inrAmount)}::numeric`,
              status: sql`CASE WHEN ${cryptoPaymentLinksTable.isSingleUse} = true THEN 'paid' ELSE ${cryptoPaymentLinksTable.status} END`,
              updatedAt: new Date(),
            })
            .where(eq(cryptoPaymentLinksTable.id, linkId));
        }

        await tx.insert(auditLogsTable).values({
          adminId: actor?.id ?? null,
          adminEmail: actor?.email ?? null,
          action: "crypto_deposit_approved",
          targetType: "crypto_transaction",
          targetId: id,
          details: JSON.stringify({ referenceId: refId, symbol, network, inrAmount, netInrAmount, txHash: finalHash }),
          ipAddress: req.ip ?? null,
        });

        return { statusCode: 200 as const, transaction: updated! };
      });
    } catch (err: any) {
      if (err?.code === "23505") {
        res.status(409).json({ error: "This blockchain TXID is already linked to another active transaction" });
        return;
      }
      throw err;
    }

    if ("error" in outcome) {
      res.status(outcome.statusCode).json({ error: outcome.error });
      return;
    }

    res.json({ transaction: serializeTx(outcome.transaction) });
  } catch (err) {
    next(err);
  }
});

// POST /api/crypto/admin/transactions/:id/reject — reject deposit or refund payout atomically
router.post("/admin/transactions/:id/reject", ...requireCryptoAdmin, async (req, res, next) => {
  try {
    const actor = (req as any).user;
    const id = parseInt(req.params["id"] as string, 10);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid transaction id" });
      return;
    }

    const { reason } = req.body as { reason?: string };
    const cleanReason = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
    if (!cleanReason) {
      res.status(400).json({ error: "Rejection reason is required" });
      return;
    }
    const actorPerms = actor?.isSuperAdmin ? null : await resolveUserPermissions(actor, res);

    const outcome = await db.transaction(async (tx) => {
      const locked = await tx.execute(
        sql`SELECT * FROM crypto_transactions WHERE id = ${id} FOR UPDATE`,
      );
      const raw = locked.rows?.[0] as Record<string, any> | undefined;
      if (!raw) return { statusCode: 404 as const, error: "Crypto transaction not found" };

      const direction = raw.direction as "deposit" | "payout";
      const requiredPerm = direction === "payout" ? "admin_payouts" : "admin_transactions";
      if (!actor?.isSuperAdmin && !checkPermission(actorPerms!, requiredPerm)) {
        return { statusCode: 403 as const, error: `Permission denied: ${requiredPerm} required` };
      }

      if (raw.status === "completed" || raw.status === "rejected" || raw.status === "expired") {
        return { statusCode: 409 as const, error: `Transaction is already ${raw.status}` };
      }
      const merchantId = Number(raw.merchant_id);
      const netInrAmount = num(raw.net_inr_amount);
      const refId = String(raw.reference_id);
      let refunded = Boolean(raw.wallet_refunded);

      if (direction === "payout" && raw.wallet_debited && !refunded) {
        const wRows = await tx.execute(
          sql`SELECT available_balance, pending_balance, hold_balance, total_reversals FROM merchant_wallets WHERE merchant_id = ${merchantId} FOR UPDATE`,
        );
        const w = wRows.rows?.[0] as Record<string, any> | undefined;
        const availBefore = num(w?.available_balance);
        const pendingBefore = num(w?.pending_balance);
        const holdBefore = num(w?.hold_balance);
        const availAfter = Math.round((availBefore + netInrAmount) * 100) / 100;
        const holdAfter = Math.max(0, Math.round((holdBefore - netInrAmount) * 100) / 100);
        const totalRevAfter = Math.round((num(w?.total_reversals) + netInrAmount) * 100) / 100;

        await tx
          .update(merchantWalletsTable)
          .set({
            availableBalance: fmt2(availAfter),
            holdBalance: fmt2(holdAfter),
            totalReversals: fmt2(totalRevAfter),
            updatedAt: new Date(),
          })
          .where(eq(merchantWalletsTable.merchantId, merchantId));

        await tx.insert(walletLedgerTable).values({
          merchantId,
          txnType: "reversal",
          bucket: "available",
          amount: fmt2(netInrAmount),
          availableBefore: fmt2(availBefore),
          availableAfter: fmt2(availAfter),
          pendingBefore: fmt2(pendingBefore),
          pendingAfter: fmt2(pendingBefore),
          referenceType: "crypto_payout",
          referenceId: id,
          description: `Crypto payout rejected & refunded ${refId} — ${cleanReason}`,
          createdBy: actor?.id ?? null,
        });
        refunded = true;
      }

      const [updated] = await tx
        .update(cryptoTransactionsTable)
        .set({
          status: "rejected",
          adminNotes: cleanReason,
          walletRefunded: refunded,
          reviewedBy: actor?.id ?? null,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(cryptoTransactionsTable.id, id))
        .returning();

      await tx.insert(auditLogsTable).values({
        adminId: actor?.id ?? null,
        adminEmail: actor?.email ?? null,
        action: direction === "payout" ? "crypto_payout_rejected" : "crypto_deposit_rejected",
        targetType: "crypto_transaction",
        targetId: id,
        details: JSON.stringify({ referenceId: refId, reason: cleanReason, refunded }),
        ipAddress: req.ip ?? null,
      });

      return { statusCode: 200 as const, transaction: updated! };
    });

    if ("error" in outcome) {
      res.status(outcome.statusCode).json({ error: outcome.error });
      return;
    }

    res.json({ transaction: serializeTx(outcome.transaction) });
  } catch (err) {
    next(err);
  }
});

export default router;
