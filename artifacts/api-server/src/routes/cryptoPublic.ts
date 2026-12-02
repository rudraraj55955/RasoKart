import { Router, type IRouter } from "express";
import { randomBytes } from "node:crypto";
import { and, asc, eq, ne, or, sql } from "drizzle-orm";
import {
  db,
  cryptoAssetsTable,
  cryptoPaymentLinksTable,
  cryptoProviderSettingsTable,
  cryptoTransactionsTable,
  merchantsTable,
} from "@workspace/db";
import { makeRateLimiter, safeIpKey } from "../helpers/makeRateLimiter";
import { DbRateLimitStore } from "../lib/rateLimitStore";
import { createNowPaymentsOrder } from "../services/cryptoProviderClient";
import {
  calculateCryptoOrder,
  generateCryptoReference,
  isValidTxHash,
  normalizeTxHash,
} from "./crypto";

const router: IRouter = Router();
const DEPOSIT_QUOTE_TTL_MS = 30 * 60 * 1000;

const publicCryptoOrderLimiter = makeRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  store: new DbRateLimitStore(),
  keyGenerator: (req) => `crypto-public-order:${safeIpKey(req)}`,
  message: { error: "Too many checkout requests from this IP. Please try again in 15 minutes." },
});

const publicCryptoSubmitLimiter = makeRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  store: new DbRateLimitStore(),
  keyGenerator: (req) => `crypto-public-submit:${safeIpKey(req)}`,
  message: { error: "Too many TXID submission attempts. Please try again shortly." },
});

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

// GET /api/public/crypto/links/:slug — public hosted checkout metadata
router.get("/links/:slug", async (req, res, next) => {
  try {
    const slug = String(req.params["slug"] ?? "").trim();
    if (!slug || slug.length > 80) {
      res.status(400).json({ error: "Invalid payment link slug" });
      return;
    }

    const [row] = await db
      .select({
        link: cryptoPaymentLinksTable,
        merchantName: merchantsTable.businessName,
        merchantStatus: merchantsTable.status,
      })
      .from(cryptoPaymentLinksTable)
      .innerJoin(merchantsTable, eq(cryptoPaymentLinksTable.merchantId, merchantsTable.id))
      .where(eq(cryptoPaymentLinksTable.slug, slug))
      .limit(1);

    if (!row || row.merchantStatus !== "approved") {
      res.status(404).json({ error: "Crypto payment link not found" });
      return;
    }

    const link = row.link;
    const isExpired = Boolean(link.expiresAt && new Date(link.expiresAt).getTime() < Date.now());
    const effectiveStatus = isExpired && link.status === "active" ? "expired" : link.status;

    const [settings] = await db
      .select()
      .from(cryptoProviderSettingsTable)
      .where(eq(cryptoProviderSettingsTable.singletonKey, "default"))
      .limit(1);

    const useNowPayments = Boolean(
      settings &&
      settings.provider === "nowpayments" &&
      settings.apiKeyEncrypted &&
      (settings.mode === "provider_api" || settings.autoCreditEnabled),
    );
    const enabled = Boolean(
      !settings ||
      (settings.isEnabled && (settings.mode !== "provider_api" || useNowPayments)),
    );

    const allowedSet = link.allowedSymbols
      ? new Set(
          link.allowedSymbols
            .split(",")
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean),
        )
      : null;

    const allAssets = await db
      .select()
      .from(cryptoAssetsTable)
      .where(and(eq(cryptoAssetsTable.isEnabled, true), eq(cryptoAssetsTable.depositEnabled, true)))
      .orderBy(asc(cryptoAssetsTable.sortOrder), asc(cryptoAssetsTable.id));

    const assets = allAssets
      .filter((a) => useNowPayments || a.walletAddress.trim().length > 0)
      .filter((a) => !allowedSet || allowedSet.has(a.symbol.toUpperCase()))
      .map((a) => ({
        id: a.id,
        symbol: a.symbol,
        network: a.network,
        name: a.name,
        inrRate: num(a.inrRate),
        minDeposit: num(a.minDeposit),
        maxDeposit: num(a.maxDeposit),
        depositFeePct: num(a.depositFeePct),
        confirmationsRequired: a.confirmationsRequired,
      }));

    res.json({
      link: {
        slug: link.slug,
        title: link.title,
        description: link.description,
        merchantName: row.merchantName,
        amountInr: link.amountInr != null ? num(link.amountInr) : null,
        isSingleUse: link.isSingleUse,
        status: effectiveStatus,
        expiresAt: link.expiresAt,
      },
      enabled,
      assets,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/public/crypto/links/:slug/orders — customer creates a rate-locked crypto order
router.post("/links/:slug/orders", publicCryptoOrderLimiter, async (req, res, next) => {
  try {
    const slug = String(req.params["slug"] ?? "").trim();
    const { assetId, inrAmount, customerName, customerEmail } = req.body as {
      assetId?: number;
      inrAmount?: number;
      customerName?: string;
      customerEmail?: string;
    };

    const [settings] = await db
      .select()
      .from(cryptoProviderSettingsTable)
      .where(eq(cryptoProviderSettingsTable.singletonKey, "default"))
      .limit(1);

    if (settings && !settings.isEnabled) {
      res.status(403).json({ error: "Crypto payments are currently paused" });
      return;
    }

    const useNowPayments = Boolean(
      settings &&
      settings.provider === "nowpayments" &&
      settings.apiKeyEncrypted &&
      (settings.mode === "provider_api" || settings.autoCreditEnabled),
    );
    if (settings && settings.mode === "provider_api" && !useNowPayments) {
      res.status(503).json({ error: "Provider-API-only mode requires NOWPayments API configuration" });
      return;
    }

    const parsedAssetId = Number(assetId);
    if (!Number.isInteger(parsedAssetId) || parsedAssetId <= 0) {
      res.status(400).json({ error: "Valid cryptocurrency selection is required" });
      return;
    }

    const [asset] = await db
      .select()
      .from(cryptoAssetsTable)
      .where(
        and(
          eq(cryptoAssetsTable.id, parsedAssetId),
          eq(cryptoAssetsTable.isEnabled, true),
          eq(cryptoAssetsTable.depositEnabled, true),
        ),
      )
      .limit(1);

    if (!asset || (!useNowPayments && !asset.walletAddress.trim())) {
      res.status(400).json({ error: "Selected coin/network is not available for payment" });
      return;
    }

    // Validate link + compute quote + atomically reserve single-use links
    const prep = await db.transaction(async (tx) => {
      const linkLocked = await tx.execute(
        sql`SELECT l.*, m.status AS merchant_status
            FROM crypto_payment_links l
            INNER JOIN merchants m ON m.id = l.merchant_id
            WHERE l.slug = ${slug}
            FOR UPDATE OF l`,
      );
      const raw = linkLocked.rows?.[0] as Record<string, any> | undefined;
      if (!raw || raw.merchant_status !== "approved") {
        return { statusCode: 404 as const, error: "Crypto payment link not found" };
      }

      if (raw.status !== "active") {
        return { statusCode: 409 as const, error: `This crypto payment link is ${raw.status}` };
      }
      if (raw.expires_at && new Date(raw.expires_at).getTime() < Date.now()) {
        return { statusCode: 410 as const, error: "This crypto payment link has expired" };
      }

      const linkId = Number(raw.id);
      if (raw.is_single_use) {
        if (Number(raw.usage_count ?? 0) > 0) {
          return { statusCode: 409 as const, error: "This single-use crypto payment link has already been paid" };
        }
        const activeQuote = await tx.execute(
          sql`SELECT id FROM crypto_transactions
              WHERE payment_link_id = ${linkId}
                AND (
                  status = 'completed'
                  OR (status IN ('pending', 'submitted') AND (expires_at IS NULL OR expires_at > NOW()))
                )
              LIMIT 1`,
        );
        if ((activeQuote.rows?.length ?? 0) > 0) {
          return {
            statusCode: 409 as const,
            error: "A payment is already in progress or completed for this single-use link",
          };
        }
      }

      if (raw.allowed_symbols) {
        const allowed = new Set(
          String(raw.allowed_symbols)
            .split(",")
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean),
        );
        if (!allowed.has(asset.symbol.toUpperCase())) {
          return { statusCode: 400 as const, error: `${asset.symbol} is not enabled on this payment link` };
        }
      }

      const effectiveInr = raw.amount_inr != null ? num(raw.amount_inr) : Number(inrAmount);
      let calc;
      try {
        calc = calculateCryptoOrder({
          direction: "deposit",
          inrAmount: effectiveInr,
          inrRate: num(asset.inrRate),
          feePct: num(asset.depositFeePct),
        });
      } catch (e: any) {
        return { statusCode: 400 as const, error: e?.message ?? "Invalid payment amount" };
      }

      const minDep = num(asset.minDeposit);
      const maxDep = num(asset.maxDeposit);
      if (calc.inrAmount < minDep || calc.inrAmount > maxDep) {
        return {
          statusCode: 400 as const,
          error: `Amount must be between ₹${minDep.toLocaleString("en-IN")} and ₹${maxDep.toLocaleString("en-IN")}`,
        };
      }

      const referenceId = generateCryptoReference("deposit");
      const publicToken = randomBytes(24).toString("hex");
      const expiresAt = new Date(Date.now() + DEPOSIT_QUOTE_TTL_MS);
      const payerMeta = [
        typeof customerName === "string" && customerName.trim() ? `Payer: ${customerName.trim().slice(0, 80)}` : "",
        typeof customerEmail === "string" && customerEmail.trim() ? customerEmail.trim().slice(0, 120) : "",
      ]
        .filter(Boolean)
        .join(" · ");

      const [created] = await tx
        .insert(cryptoTransactionsTable)
        .values({
          referenceId,
          merchantId: Number(raw.merchant_id),
          paymentLinkId: linkId,
          publicToken,
          direction: "deposit",
          assetId: asset.id,
          symbol: asset.symbol,
          network: asset.network,
          cryptoAmount: fmt8(calc.cryptoAmount),
          inrRate: asset.inrRate,
          inrAmount: fmt2(calc.inrAmount),
          feeInr: fmt2(calc.feeInr),
          netInrAmount: fmt2(calc.netInrAmount),
          destinationAddress: useNowPayments ? "pending_provider_invoice" : asset.walletAddress.trim(),
          provider: useNowPayments ? "nowpayments" : "direct_wallet",
          status: "pending",
          expiresAt,
          remarks: payerMeta ? `Payment Link (${slug}) · ${payerMeta}` : `Payment Link (${slug})`,
        })
        .returning();

      return { statusCode: 201 as const, created: created!, inrAmount: calc.inrAmount };
    });

    if ("error" in prep) {
      res.status(prep.statusCode).json({ error: prep.error });
      return;
    }

    let finalRow = prep.created;
    if (useNowPayments && settings?.apiKeyEncrypted) {
      try {
        const inv = await createNowPaymentsOrder({
          environment: settings.environment === "live" ? "live" : "sandbox",
          apiKeyEncrypted: settings.apiKeyEncrypted,
          referenceId: prep.created.referenceId,
          inrAmount: prep.inrAmount,
          symbol: asset.symbol,
          network: asset.network,
          ipnCallbackUrl: settings.webhookUrl ?? undefined,
        });
        const [updated] = await db
          .update(cryptoTransactionsTable)
          .set({
            destinationAddress: inv.payAddress,
            cryptoAmount: fmt8(inv.payAmount),
            providerOrderId: inv.providerOrderId,
            updatedAt: new Date(),
          })
          .where(eq(cryptoTransactionsTable.id, prep.created.id))
          .returning();
        if (updated) finalRow = updated;
      } catch (err: any) {
        // Release single-use reservation cleanly if provider invoice creation fails
        await db
          .update(cryptoTransactionsTable)
          .set({ status: "expired", adminNotes: "Provider invoice creation failed", updatedAt: new Date() })
          .where(eq(cryptoTransactionsTable.id, prep.created.id));
        res.status(502).json({ error: err?.message ?? "Failed to create external provider crypto invoice" });
        return;
      }
    }

    res.status(201).json({
      order: {
        publicToken: finalRow.publicToken,
        referenceId: finalRow.referenceId,
        symbol: finalRow.symbol,
        network: finalRow.network,
        cryptoAmount: num(finalRow.cryptoAmount),
        inrRate: num(finalRow.inrRate),
        inrAmount: num(finalRow.inrAmount),
        destinationAddress: finalRow.destinationAddress,
        status: finalRow.status,
        txHash: finalRow.txHash,
        expiresAt: finalRow.expiresAt,
        createdAt: finalRow.createdAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/public/crypto/orders/:publicToken/submit-tx — customer submits TXID
router.post("/orders/:publicToken/submit-tx", publicCryptoSubmitLimiter, async (req, res, next) => {
  try {
    const publicToken = String(req.params["publicToken"] ?? "").trim();
    if (!/^[a-f0-9]{48}$/.test(publicToken)) {
      res.status(400).json({ error: "Invalid order token" });
      return;
    }

    const { txHash, senderAddress } = req.body as { txHash?: string; senderAddress?: string };
    const rawHash = typeof txHash === "string" ? txHash.trim() : "";
    if (!isValidTxHash(rawHash)) {
      res.status(400).json({ error: "Valid blockchain TXID (16–128 characters) is required" });
      return;
    }
    const cleanHash = normalizeTxHash(rawHash);

    const [existing] = await db
      .select()
      .from(cryptoTransactionsTable)
      .where(eq(cryptoTransactionsTable.publicToken, publicToken))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    if (existing.status !== "pending" && existing.status !== "submitted") {
      res.status(409).json({ error: `Order is already ${existing.status}` });
      return;
    }
    if (existing.expiresAt && new Date(existing.expiresAt).getTime() < Date.now()) {
      await db
        .update(cryptoTransactionsTable)
        .set({ status: "expired", updatedAt: new Date() })
        .where(and(eq(cryptoTransactionsTable.id, existing.id), eq(cryptoTransactionsTable.status, "pending")));
      res.status(410).json({ error: "Payment quote expired. Please start a fresh payment." });
      return;
    }

    const [dup] = await db
      .select({ id: cryptoTransactionsTable.id })
      .from(cryptoTransactionsTable)
      .where(
        and(
          sql`LOWER(${cryptoTransactionsTable.txHash}) = ${cleanHash}`,
          ne(cryptoTransactionsTable.id, existing.id),
          ne(cryptoTransactionsTable.status, "rejected"),
          ne(cryptoTransactionsTable.status, "expired"),
        ),
      )
      .limit(1);
    if (dup) {
      res.status(409).json({ error: "This blockchain TXID has already been used on another order" });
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
            eq(cryptoTransactionsTable.id, existing.id),
            or(eq(cryptoTransactionsTable.status, "pending"), eq(cryptoTransactionsTable.status, "submitted")),
          ),
        )
        .returning();
      updated = row;
    } catch (err: any) {
      if (err?.code === "23505") {
        res.status(409).json({ error: "This blockchain TXID has already been used on another order" });
        return;
      }
      throw err;
    }

    if (!updated) {
      res.status(409).json({ error: "Order can no longer be updated" });
      return;
    }

    res.json({
      order: {
        publicToken: updated.publicToken,
        referenceId: updated.referenceId,
        symbol: updated.symbol,
        network: updated.network,
        cryptoAmount: num(updated.cryptoAmount),
        inrAmount: num(updated.inrAmount),
        destinationAddress: updated.destinationAddress,
        status: updated.status,
        txHash: updated.txHash,
        expiresAt: updated.expiresAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/public/crypto/orders/:publicToken — customer polls payment verification status
router.get("/orders/:publicToken", async (req, res, next) => {
  try {
    const publicToken = String(req.params["publicToken"] ?? "").trim();
    if (!/^[a-f0-9]{48}$/.test(publicToken)) {
      res.status(400).json({ error: "Invalid order token" });
      return;
    }

    const [row] = await db
      .select()
      .from(cryptoTransactionsTable)
      .where(eq(cryptoTransactionsTable.publicToken, publicToken))
      .limit(1);

    if (!row) {
      res.status(404).json({ error: "Order not found" });
      return;
    }

    const isExpired =
      row.status === "pending" && Boolean(row.expiresAt && new Date(row.expiresAt).getTime() < Date.now());

    res.json({
      order: {
        publicToken: row.publicToken,
        referenceId: row.referenceId,
        symbol: row.symbol,
        network: row.network,
        cryptoAmount: num(row.cryptoAmount),
        inrRate: num(row.inrRate),
        inrAmount: num(row.inrAmount),
        destinationAddress: row.destinationAddress,
        status: isExpired ? "expired" : row.status,
        txHash: row.txHash,
        expiresAt: row.expiresAt,
        reviewedAt: row.reviewedAt,
        createdAt: row.createdAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
