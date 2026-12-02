import { Router, type IRouter } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  db,
  cryptoProviderSettingsTable,
  cryptoTransactionsTable,
  cryptoPaymentLinksTable,
  merchantWalletsTable,
  walletLedgerTable,
  auditLogsTable,
} from "@workspace/db";
import { decryptSecret } from "../helpers/cryptoUtils";
import { isValidTxHash, normalizeTxHash } from "./crypto";

const router: IRouter = Router();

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

/**
 * Recursively sort object keys to reproduce NOWPayments canonical IPN JSON payload.
 */
export function canonicalizeNowPaymentsPayload(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeNowPaymentsPayload);
  }
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[k] = canonicalizeNowPaymentsPayload((value as Record<string, unknown>)[k]);
    }
    return sorted;
  }
  return value;
}

function safeHexEqual(a: string, b: string): boolean {
  const cleanA = a.trim().toLowerCase();
  const cleanB = b.trim().toLowerCase();
  if (!cleanA || cleanA.length !== cleanB.length) return false;
  try {
    return timingSafeEqual(Buffer.from(cleanA, "utf8"), Buffer.from(cleanB, "utf8"));
  } catch {
    return false;
  }
}

export function verifyNowPaymentsSignature(payload: unknown, signatureHeader: string, ipnSecret: string): boolean {
  if (!signatureHeader || !ipnSecret) return false;
  const canonical = JSON.stringify(canonicalizeNowPaymentsPayload(payload));
  const expected = createHmac("sha512", ipnSecret).update(canonical, "utf8").digest("hex");
  return safeHexEqual(expected, signatureHeader);
}

export function verifyCoinPaymentsSignature(rawBody: Buffer | string, hmacHeader: string, ipnSecret: string): boolean {
  if (!hmacHeader || !ipnSecret || !rawBody) return false;
  const expected = createHmac("sha512", ipnSecret).update(rawBody).digest("hex");
  return safeHexEqual(expected, hmacHeader);
}

async function settleVerifiedWebhookDeposit(params: {
  provider: "nowpayments" | "coinpayments";
  referenceId: string;
  providerOrderId: string | null;
  paidSymbol: string;
  paidCryptoAmount: number;
  txHash: string;
  ipAddress: string | null;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const cleanRef = params.referenceId.trim();
  if (!cleanRef) {
    return { statusCode: 400, body: { error: "Missing order referenceId" } };
  }
  if (!isValidTxHash(params.txHash)) {
    return { statusCode: 400, body: { error: "Missing or invalid blockchain TXID in IPN payload" } };
  }
  const normalizedHash = normalizeTxHash(params.txHash);

  try {
    return await db.transaction(async (tx) => {
      const locked = await tx.execute(
        sql`SELECT * FROM crypto_transactions WHERE reference_id = ${cleanRef} FOR UPDATE`,
      );
      const raw = locked.rows?.[0] as Record<string, any> | undefined;
      if (!raw) {
        return { statusCode: 404, body: { error: "Crypto deposit order not found" } };
      }

      if (raw.direction !== "deposit") {
        return { statusCode: 400, body: { error: "Webhook only settles deposit orders" } };
      }

      if (raw.status === "completed" || raw.wallet_credited) {
        return { statusCode: 200, body: { ok: true, idempotent: true, referenceId: cleanRef } };
      }

      if (raw.status === "rejected" || raw.status === "expired") {
        return { statusCode: 409, body: { error: `Order is already ${raw.status}` } };
      }

      // Guard against currency mismatch (e.g. USDT vs BTC)
      const expectedSymbol = String(raw.symbol).toUpperCase();
      const incomingSymbol = params.paidSymbol.toUpperCase();
      if (incomingSymbol && !incomingSymbol.startsWith(expectedSymbol)) {
        return {
          statusCode: 422,
          body: { error: `Currency mismatch: expected ${expectedSymbol}, received ${incomingSymbol}` },
        };
      }

      // Guard against underpayment (>1% tolerance shortfall rejected)
      const expectedCrypto = num(raw.crypto_amount);
      if (params.paidCryptoAmount < expectedCrypto * 0.99) {
        return {
          statusCode: 422,
          body: { error: `Underpayment detected: received ${params.paidCryptoAmount}, expected ${expectedCrypto}` },
        };
      }

      // Guard against expired unsubmitted quotes
      if (raw.status === "pending" && raw.expires_at && new Date(raw.expires_at).getTime() < Date.now()) {
        await tx
          .update(cryptoTransactionsTable)
          .set({ status: "expired", updatedAt: new Date() })
          .where(eq(cryptoTransactionsTable.id, Number(raw.id)));
        return { statusCode: 410, body: { error: "Deposit quote expired before confirmation" } };
      }

      if (raw.payment_link_id) {
        const linkId = Number(raw.payment_link_id);
        const lockedLinks = await tx.execute(
          sql`SELECT id, is_single_use, usage_count, status FROM crypto_payment_links WHERE id = ${linkId} FOR UPDATE`,
        );
        const lockedLink = lockedLinks.rows?.[0] as Record<string, any> | undefined;
        if (lockedLink && lockedLink.is_single_use && Number(lockedLink.usage_count ?? 0) >= 1) {
          return { statusCode: 409, body: { error: "Single-use payment link has already been settled" } };
        }
      }

      const id = Number(raw.id);
      const merchantId = Number(raw.merchant_id);
      const inrAmount = num(raw.inr_amount);
      const feeInr = num(raw.fee_inr);
      const netInrAmount = num(raw.net_inr_amount);
      const network = String(raw.network);

      // Atomically guard single-use payment links against double-settlement
      if (raw.payment_link_id) {
        const linkId = Number(raw.payment_link_id);
        const linkLocked = await tx.execute(
          sql`SELECT id, is_single_use, status, usage_count FROM crypto_payment_links WHERE id = ${linkId} FOR UPDATE`,
        );
        const lnk = linkLocked.rows?.[0] as Record<string, any> | undefined;
        if (lnk && lnk.is_single_use && (lnk.status === "paid" || Number(lnk.usage_count) > 0)) {
          return { statusCode: 409, body: { error: "Single-use payment link has already been settled" } };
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
        description: `Auto-credited crypto deposit ${cleanRef} via ${params.provider} — ${fmt8(expectedCrypto)} ${expectedSymbol} (${network})`,
        createdBy: null,
      });

      await tx
        .update(cryptoTransactionsTable)
        .set({
          status: "completed",
          txHash: normalizedHash,
          provider: params.provider,
          providerOrderId: params.providerOrderId ?? raw.provider_order_id,
          walletCredited: true,
          adminNotes: `Auto-credited via verified ${params.provider} IPN webhook`,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(cryptoTransactionsTable.id, id));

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
        adminId: 0,
        adminEmail: `webhook:${params.provider}`,
        action: "crypto_deposit_auto_credited",
        targetType: "crypto_transaction",
        targetId: id,
        details: JSON.stringify({
          referenceId: cleanRef,
          provider: params.provider,
          providerOrderId: params.providerOrderId,
          symbol: expectedSymbol,
          inrAmount,
          netInrAmount,
          txHash: normalizedHash,
        }),
        ipAddress: params.ipAddress,
      });

      return { statusCode: 200, body: { ok: true, credited: true, referenceId: cleanRef, netInrAmount } };
    });
  } catch (err: any) {
    if (err?.code === "23505") {
      return { statusCode: 409, body: { error: "Duplicate TXID already credited on another order" } };
    }
    throw err;
  }
}

async function loadVerifiedIpnSecret(expectedProvider: "nowpayments" | "coinpayments"): Promise<
  | { ok: true; ipnSecret: string }
  | { ok: false; statusCode: number; error: string }
> {
  const [settings] = await db
    .select()
    .from(cryptoProviderSettingsTable)
    .where(eq(cryptoProviderSettingsTable.singletonKey, "default"))
    .limit(1);

  if (!settings || !settings.isEnabled) {
    return { ok: false, statusCode: 403, error: "Crypto payments are disabled" };
  }
  if (settings.environment !== "live") {
    return { ok: false, statusCode: 403, error: "Automatic wallet credit via IPN webhook is restricted to the live environment" };
  }
  if (!settings.autoCreditEnabled) {
    return { ok: false, statusCode: 403, error: "Auto-credit webhook is disabled in Gateway Settings" };
  }
  if (settings.environment !== "live") {
    return {
      ok: false,
      statusCode: 403,
      error: "Auto-credit webhook settlement is only permitted in live environment; sandbox callbacks cannot credit real wallets",
    };
  }
  if (settings.provider !== expectedProvider) {
    return { ok: false, statusCode: 403, error: `Active crypto provider is "${settings.provider}", not "${expectedProvider}"` };
  }
  if (!settings.ipnSecretEncrypted) {
    return { ok: false, statusCode: 403, error: "IPN secret is not configured" };
  }
  const decrypted = decryptSecret(settings.ipnSecretEncrypted);
  if (!decrypted.ok || !decrypted.value) {
    return { ok: false, statusCode: 500, error: "Unable to decrypt configured IPN secret" };
  }
  return { ok: true, ipnSecret: decrypted.value };
}

// POST /api/crypto/webhooks/nowpayments — HMAC-SHA512 verified IPN auto-credit
router.post("/nowpayments", async (req, res, next) => {
  try {
    const cfg = await loadVerifiedIpnSecret("nowpayments");
    if (!cfg.ok) {
      res.status(cfg.statusCode).json({ error: cfg.error });
      return;
    }

    const sig = String(req.header("x-nowpayments-sig") ?? "").trim();
    if (!verifyNowPaymentsSignature(req.body, sig, cfg.ipnSecret)) {
      req.log.warn("crypto_nowpayments_ipn_invalid_signature");
      res.status(401).json({ error: "Invalid NOWPayments IPN signature" });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const paymentStatus = String(body.payment_status ?? "").toLowerCase();
    if (paymentStatus !== "finished") {
      res.status(200).json({ ok: true, ignored: true, status: paymentStatus });
      return;
    }

    const result = await settleVerifiedWebhookDeposit({
      provider: "nowpayments",
      referenceId: String(body.order_id ?? ""),
      providerOrderId: body.payment_id ? String(body.payment_id) : null,
      paidSymbol: String(body.pay_currency ?? ""),
      paidCryptoAmount: num(body.actually_paid as string | number | undefined),
      txHash: String(body.payin_hash ?? body.tx_hash ?? body.payment_id ?? ""),
      ipAddress: req.ip ?? null,
    });
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    next(err);
  }
});

// POST /api/crypto/webhooks/coinpayments — HMAC-SHA512 verified IPN auto-credit
router.post("/coinpayments", async (req, res, next) => {
  try {
    const cfg = await loadVerifiedIpnSecret("coinpayments");
    if (!cfg.ok) {
      res.status(cfg.statusCode).json({ error: cfg.error });
      return;
    }

    const hmac = String(req.header("hmac") ?? "").trim();
    const rawBody = (req as any).rawBody as Buffer | undefined;
    if (!rawBody || !verifyCoinPaymentsSignature(rawBody, hmac, cfg.ipnSecret)) {
      req.log.warn("crypto_coinpayments_ipn_invalid_signature");
      res.status(401).json({ error: "Invalid CoinPayments HMAC signature" });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const statusNum = Number(body.status ?? 0);
    // CoinPayments: status >= 100 or status === 2 means payment is complete & confirmed
    if (!(statusNum >= 100 || statusNum === 2)) {
      res.status(200).json({ ok: true, ignored: true, status: statusNum });
      return;
    }

    const result = await settleVerifiedWebhookDeposit({
      provider: "coinpayments",
      referenceId: String(body.invoice ?? body.custom ?? ""),
      providerOrderId: body.txn_id ? String(body.txn_id) : null,
      paidSymbol: String(body.currency2 ?? ""),
      paidCryptoAmount: num(body.received_amount as string | number | undefined),
      txHash: String(body.txn_id ?? ""),
      ipAddress: req.ip ?? null,
    });
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    next(err);
  }
});

export default router;
