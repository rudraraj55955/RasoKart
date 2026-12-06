import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq } from "drizzle-orm";
import {
  db,
  bankingCommissionSlabsTable,
  bankingMerchantPermissionsTable,
  bankingProviderConfigTable,
  merchantPlansTable,
  merchantsTable,
  plansTable,
  type BankingTransaction,
} from "@workspace/db";
import { requireAuth } from "../middlewares/auth";
import { logger } from "../lib/logger";
import {
  calculateBankingCharges,
  generateBankingTxnId,
  resolveCodeCraftsContext,
  round2,
  type BankingServiceType,
} from "../services/codecraftsClient";
import {
  aepsBalanceEnquiry,
  aepsBankList,
  aepsCashWithdrawal,
  aepsDoBioEkyc,
  aepsDoEkyc,
  aepsLoginStatus,
  aepsMiniStatement,
  aepsOnboard,
  aepsTransactionOtp,
  aepsVerify2FA,
  buildSandboxBiometricPayload,
  dmtAddBeneficiary,
  dmtBankList,
  dmtDeleteBeneficiary,
  dmtDeleteBeneficiaryOtp,
  dmtDoKyc,
  dmtDoTransaction,
  dmtFetchBeneficiary,
  dmtInitiateEkyc,
  dmtInitiateTransaction,
  dmtLoginRemitter,
  dmtMerchantRegister,
  dmtRegisterRemitter,
  dmtRemitterEkyc,
  dmtVerifyBeneficiary,
  dmtVerifyRemitterOtp,
  validateBiometricParams,
  type BiometricDeviceParams,
} from "../services/codecraftsBankingPhase2";
import {
  recordAepsEnquiryTransaction,
  reserveAepsCashWithdrawalTxn,
  reserveMerchantWalletAndCreateBankingTxn,
  settleAepsCashWithdrawalStatus,
  settleBankingTransactionStatus,
} from "../services/bankingSettlement";

const router: IRouter = Router();
router.use(requireAuth);

const MOBILE_10_RE = /^[0-9]{10}$/;
const AADHAAR_12_RE = /^[0-9]{12}$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const PINCODE_RE = /^[0-9]{6}$/;
const DOB_RE = /^\d{4}-\d{2}-\d{2}$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const OTP_RE = /^[0-9]{4,8}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** UIDAI compliance: never store or log raw 12-digit Aadhaar numbers. */
export function maskAadhaar(aadhaar: string): string {
  const digits = aadhaar.replace(/\D/g, "");
  if (digits.length < 4) return "XXXX-XXXX-XXXX";
  return `XXXX-XXXX-${digits.slice(-4)}`;
}

function getIdempKey(req: Request): string | null {
  const raw = String(req.headers["x-idempotency-key"] ?? req.body?.idempotencyKey ?? "").trim();
  if (!raw || !/^[A-Za-z0-9_.:-]{8,80}$/.test(raw)) return null;
  return raw;
}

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

function effectiveOutletForEnv(outletId: string | null | undefined, env: "sandbox" | "live"): string | null {
  if (!outletId) return null;
  const isSbx = outletId.startsWith("SBX");
  if (env === "live" && isSbx) return null;
  if (env === "sandbox" && !isSbx) return null;
  return outletId;
}

async function resolvePhase2MerchantAccess(req: Request, service: Extract<BankingServiceType, "aeps" | "dmt">) {
  const user = (req as any).user as { role?: string; merchantId?: number | null };
  if (user.role !== "merchant" || !user.merchantId) {
    return { ok: false as const, statusCode: 403, error: "Merchant access only" };
  }

  const [[cfg], [merchant], [perm], activePlanRows] = await Promise.all([
    db
      .select()
      .from(bankingProviderConfigTable)
      .where(eq(bankingProviderConfigTable.singletonKey, "default"))
      .limit(1),
    db.select().from(merchantsTable).where(eq(merchantsTable.id, user.merchantId)).limit(1),
    db
      .select()
      .from(bankingMerchantPermissionsTable)
      .where(eq(bankingMerchantPermissionsTable.merchantId, user.merchantId))
      .limit(1),
    db
      .select({ planName: plansTable.name })
      .from(merchantPlansTable)
      .innerJoin(plansTable, eq(merchantPlansTable.planId, plansTable.id))
      .where(and(eq(merchantPlansTable.merchantId, user.merchantId), eq(merchantPlansTable.status, "active")))
      .orderBy(desc(merchantPlansTable.assignedAt))
      .limit(1),
  ]);

  if (!merchant || merchant.status !== "approved") {
    return { ok: false as const, statusCode: 403, error: "Merchant account must be approved." };
  }
  if (!cfg || !cfg.masterEnabled || (service === "aeps" ? !cfg.aepsEnabled : !cfg.dmtEnabled)) {
    return { ok: false as const, statusCode: 403, error: "This banking service is currently paused at platform level." };
  }
  if (!perm || (service === "aeps" ? !perm.aepsEnabled : !perm.dmtEnabled)) {
    return {
      ok: false as const,
      statusCode: 403,
      error: "This service is not enabled for your account. Contact Super Admin to request access.",
    };
  }

  const ctx = resolveCodeCraftsContext(cfg);
  return {
    ok: true as const,
    merchantId: user.merchantId,
    merchant,
    perm,
    aepsOutletId: effectiveOutletForEnv(perm.aepsOutletId, ctx.environment),
    dmtOutletId: effectiveOutletForEnv(perm.dmtOutletId, ctx.environment),
    ctx,
    planName: activePlanRows[0]?.planName ?? null,
    dailyLimitInr: num(perm.dailyLimitInr) || 200_000,
    singleTxnLimitInr: num(perm.singleTxnLimitInr) || 50_000,
  };
}

function resolveBiometricForEnv(
  env: "sandbox" | "live",
  body: Record<string, unknown>,
  requireCoords: boolean,
): { ok: true; bio: BiometricDeviceParams } | { ok: false; error: string } {
  if (env === "sandbox" && body["useSandboxBio"] === true) {
    return {
      ok: true,
      bio: buildSandboxBiometricPayload(
        Number.isFinite(Number(body["latitude"])) ? Number(body["latitude"]) : 28.6139,
        Number.isFinite(Number(body["longitude"])) ? Number(body["longitude"]) : 77.209,
      ),
    };
  }
  return validateBiometricParams(body["biometric"] ?? body, { requireCoords });
}

// ============================================================================
// AEPS BANK 5 ROUTES (10 ENDPOINTS — /api/banking/merchant/aeps/*)
// ============================================================================

// 1. Onboard AEPS Outlet
router.post("/merchant/aeps/onboard", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "aeps");
    if (!access.ok) {
      res.status(access.statusCode).json({ error: access.error });
      return;
    }

    const b = req.body ?? {};
    const mobile = String(b.mobile ?? "").replace(/\D/g, "");
    const name = String(b.name ?? "").trim();
    const gender = b.gender === "F" ? "F" : "M";
    const pan = String(b.pan ?? "").trim().toUpperCase();
    const email = String(b.email ?? "").trim();
    const aadhaar = String(b.aadhaar ?? "").replace(/\D/g, "");
    const fulladdress = String(b.fulladdress ?? "").trim();
    const pincode = String(b.pincode ?? "").replace(/\D/g, "");
    const city = String(b.city ?? "").trim();
    const dob = String(b.dob ?? "").trim();
    const latitude = Number(b.latitude ?? 28.6139);
    const longitude = Number(b.longitude ?? 77.209);

    if (!MOBILE_10_RE.test(mobile)) { res.status(400).json({ error: "Valid 10-digit mobile required" }); return; }
    if (name.length < 2) { res.status(400).json({ error: "Full name is required" }); return; }
    if (!PAN_RE.test(pan)) { res.status(400).json({ error: "Valid 10-character PAN required (e.g. ABCDE1234F)" }); return; }
    if (!EMAIL_RE.test(email)) { res.status(400).json({ error: "Valid email is required" }); return; }
    if (!AADHAAR_12_RE.test(aadhaar)) { res.status(400).json({ error: "Valid 12-digit Aadhaar required" }); return; }
    if (fulladdress.length < 5) { res.status(400).json({ error: "Full address is required" }); return; }
    if (!PINCODE_RE.test(pincode)) { res.status(400).json({ error: "Valid 6-digit pincode required" }); return; }
    if (city.length < 2) { res.status(400).json({ error: "City is required" }); return; }
    if (!DOB_RE.test(dob)) { res.status(400).json({ error: "Date of birth must be YYYY-MM-DD" }); return; }

    const upstream = await aepsOnboard(access.ctx, {
      mobile, name, gender, pan, email, aadhaar, fulladdress, pincode, city, dob, latitude, longitude,
    });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({
        error: upstream.ipWhitelistBlocked ? "Service temporarily unavailable — contact Super Admin." : upstream.message,
      });
      return;
    }

    const outletId = String(upstream.data?.outletId ?? upstream.data?.outlet_id ?? "").trim();
    const existingIsLive = Boolean(access.perm.aepsOutletId && !access.perm.aepsOutletId.startsWith("SBX"));
    if (outletId && !(access.ctx.environment === "sandbox" && existingIsLive)) {
      await db
        .update(bankingMerchantPermissionsTable)
        .set({ aepsOutletId: outletId, aepsEkycStatus: "pending", ekycStatus: "pending" })
        .where(eq(bankingMerchantPermissionsTable.merchantId, access.merchantId));
    }

    res.json({ ok: true, outletId, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_aeps_onboard_error");
    res.status(500).json({ error: "AEPS outlet onboarding failed" });
  }
});

// 2. Do eKYC (Start eKYC)
router.post("/merchant/aeps/do-ekyc", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "aeps");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.aepsOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete AEPS Outlet Onboarding first." }); return; }

    const upstream = await aepsDoEkyc(access.ctx, outletId);
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, data: upstream.data, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_aeps_doekyc_error");
    res.status(500).json({ error: "Failed to initiate AEPS eKYC" });
  }
});

// 3. Bio eKYC
router.post("/merchant/aeps/bio-ekyc", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "aeps");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.aepsOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete AEPS Outlet Onboarding first." }); return; }

    const bioRes = resolveBiometricForEnv(access.ctx.environment, req.body ?? {}, true);
    if (!bioRes.ok) { res.status(400).json({ error: bioRes.error }); return; }

    const referenceKey = typeof req.body?.referenceKey === "string" ? req.body.referenceKey.trim() : undefined;
    const upstream = await aepsDoBioEkyc(access.ctx, { outletId, referenceKey, bio: bioRes.bio });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }

    await db
      .update(bankingMerchantPermissionsTable)
      .set({ aepsEkycStatus: "verified", ekycStatus: "verified" })
      .where(eq(bankingMerchantPermissionsTable.merchantId, access.merchantId));

    res.json({ ok: true, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_aeps_bioekyc_error");
    res.status(500).json({ error: "AEPS Biometric eKYC failed" });
  }
});

// 4. Bank List (IIN)
router.get("/merchant/aeps/banks", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "aeps");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const upstream = await aepsBankList(access.ctx);
    res.json({ banks: upstream.data ?? [], environment: access.ctx.environment });
  } catch (err) {
    logger.error({ err }, "banking_aeps_banks_error");
    res.status(500).json({ error: "Failed to load AEPS bank list" });
  }
});

// 5. Login Status (Check Daily 2FA)
router.post("/merchant/aeps/login-status", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "aeps");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.aepsOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete AEPS Outlet Onboarding first." }); return; }

    const upstream = await aepsLoginStatus(access.ctx, outletId);
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({
      ok: true,
      loginRequired: Boolean(upstream.data?.loginRequired),
      actcode: upstream.data?.actcode ?? null,
      lastTfaAt: access.perm.aepsLastTfaAt,
      message: upstream.message,
    });
  } catch (err) {
    logger.error({ err }, "banking_aeps_login_status_error");
    res.status(500).json({ error: "Failed to check AEPS daily 2FA status" });
  }
});

// 6. Verify 2FA (Daily Merchant Fingerprint Auth)
router.post("/merchant/aeps/verify-tfa", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "aeps");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.aepsOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete AEPS Outlet Onboarding first." }); return; }

    const aadhaar = String(req.body?.aadhaar ?? "").replace(/\D/g, "");
    if (!AADHAAR_12_RE.test(aadhaar)) { res.status(400).json({ error: "Valid 12-digit Aadhaar required for 2FA" }); return; }

    const bioRes = resolveBiometricForEnv(access.ctx.environment, req.body ?? {}, true);
    if (!bioRes.ok) { res.status(400).json({ error: bioRes.error }); return; }

    const upstream = await aepsVerify2FA(access.ctx, { outletId, aadhaar, bio: bioRes.bio });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }

    const now = new Date();
    await db
      .update(bankingMerchantPermissionsTable)
      .set({ aepsLastTfaAt: now })
      .where(eq(bankingMerchantPermissionsTable.merchantId, access.merchantId));

    res.json({ ok: true, verifiedAt: now.toISOString(), message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_aeps_verify_tfa_error");
    res.status(500).json({ error: "Daily 2FA verification failed" });
  }
});

// 7. Balance Enquiry (BE)
router.post("/merchant/aeps/balance-enquiry", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "aeps");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.aepsOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete AEPS Outlet Onboarding first." }); return; }

    const aadhaar = String(req.body?.aadhaar ?? "").replace(/\D/g, "");
    const mobile = String(req.body?.mobile ?? "").replace(/\D/g, "");
    const bankiin = String(req.body?.bankiin ?? "").trim();
    const bankName = String(req.body?.bankName ?? bankiin).trim().slice(0, 80);

    if (!AADHAAR_12_RE.test(aadhaar)) { res.status(400).json({ error: "Valid 12-digit Aadhaar required" }); return; }
    if (!MOBILE_10_RE.test(mobile)) { res.status(400).json({ error: "Valid 10-digit customer mobile required" }); return; }
    if (!bankiin) { res.status(400).json({ error: "Select customer bank" }); return; }

    const bioRes = resolveBiometricForEnv(access.ctx.environment, req.body ?? {}, true);
    if (!bioRes.ok) { res.status(400).json({ error: bioRes.error }); return; }

    const upstream = await aepsBalanceEnquiry(access.ctx, { outletId, aadhaar, mobile, bankiin, bio: bioRes.bio });
    const txnId = generateBankingTxnId("RKA");
    const maskedAadhaar = maskAadhaar(aadhaar);

    const txn = await recordAepsEnquiryTransaction({
      txnId,
      merchantId: access.merchantId,
      agentId: access.merchant.agentId,
      subType: "be",
      environment: access.ctx.environment,
      recipientIdentifier: `${maskedAadhaar} (${mobile})`,
      operatorName: bankName,
      operatorCode: bankiin,
      status: upstream.ok ? "SUCCESS" : "FAILED",
      providerRefId: upstream.data?.bankrrn ? String(upstream.data.bankrrn) : null,
      statusMessage: upstream.message,
      requestMetaJson: { maskedAadhaar, mobile, bankName, bankiin, availableBalance: upstream.data?.avlamnt ?? upstream.data?.balance ?? null },
      providerResponseJson: upstream.raw ?? upstream.data,
    });

    res.status(upstream.ok ? 200 : 400).json({
      ok: upstream.ok,
      availableBalance: upstream.data?.avlamnt ?? upstream.data?.balance ?? null,
      bankrrn: upstream.data?.bankrrn ?? null,
      message: upstream.message,
      transaction: serializeMerchantTxn(txn),
    });
  } catch (err) {
    logger.error({ err }, "banking_aeps_be_error");
    res.status(500).json({ error: "Balance enquiry failed" });
  }
});

// 8. Mini Statement (MS)
router.post("/merchant/aeps/mini-statement", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "aeps");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.aepsOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete AEPS Outlet Onboarding first." }); return; }

    const aadhaar = String(req.body?.aadhaar ?? "").replace(/\D/g, "");
    const mobile = String(req.body?.mobile ?? "").replace(/\D/g, "");
    const bankiin = String(req.body?.bankiin ?? "").trim();
    const bankName = String(req.body?.bankName ?? bankiin).trim().slice(0, 80);

    if (!AADHAAR_12_RE.test(aadhaar)) { res.status(400).json({ error: "Valid 12-digit Aadhaar required" }); return; }
    if (!MOBILE_10_RE.test(mobile)) { res.status(400).json({ error: "Valid 10-digit customer mobile required" }); return; }
    if (!bankiin) { res.status(400).json({ error: "Select customer bank" }); return; }

    const bioRes = resolveBiometricForEnv(access.ctx.environment, req.body ?? {}, true);
    if (!bioRes.ok) { res.status(400).json({ error: bioRes.error }); return; }

    const upstream = await aepsMiniStatement(access.ctx, { outletId, aadhaar, mobile, bankiin, bio: bioRes.bio });
    const txnId = generateBankingTxnId("RKA");
    const maskedAadhaar = maskAadhaar(aadhaar);
    const rows = upstream.data?.ministatement ?? upstream.data?.statement ?? [];

    const txn = await recordAepsEnquiryTransaction({
      txnId,
      merchantId: access.merchantId,
      agentId: access.merchant.agentId,
      subType: "ms",
      environment: access.ctx.environment,
      recipientIdentifier: `${maskedAadhaar} (${mobile})`,
      operatorName: bankName,
      operatorCode: bankiin,
      status: upstream.ok ? "SUCCESS" : "FAILED",
      providerRefId: upstream.data?.bankrrn ? String(upstream.data.bankrrn) : null,
      statusMessage: upstream.message,
      requestMetaJson: { maskedAadhaar, mobile, bankName, bankiin, availableBalance: upstream.data?.avlamnt ?? null },
      providerResponseJson: upstream.raw ?? upstream.data,
    });

    res.status(upstream.ok ? 200 : 400).json({
      ok: upstream.ok,
      availableBalance: upstream.data?.avlamnt ?? null,
      bankrrn: upstream.data?.bankrrn ?? null,
      statement: Array.isArray(rows) ? rows : [],
      message: upstream.message,
      transaction: serializeMerchantTxn(txn),
    });
  } catch (err) {
    logger.error({ err }, "banking_aeps_ms_error");
    res.status(500).json({ error: "Mini statement failed" });
  }
});

// 9. Transaction OTP (Mandatory before Cash Withdrawal >= ₹5,000)
router.post("/merchant/aeps/txn-otp", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "aeps");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.aepsOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete AEPS Outlet Onboarding first." }); return; }

    const aadhaar = String(req.body?.aadhaar ?? "").replace(/\D/g, "");
    const mobile = String(req.body?.mobile ?? "").replace(/\D/g, "");
    const bankiin = String(req.body?.bankiin ?? "").trim();
    const amount = round2(num(req.body?.amount));
    const latitude = Number(req.body?.latitude ?? 28.6139);
    const longitude = Number(req.body?.longitude ?? 77.209);

    if (!AADHAAR_12_RE.test(aadhaar)) { res.status(400).json({ error: "Valid 12-digit Aadhaar required" }); return; }
    if (!MOBILE_10_RE.test(mobile)) { res.status(400).json({ error: "Valid 10-digit customer mobile required" }); return; }
    if (!bankiin) { res.status(400).json({ error: "Bank IIN required" }); return; }
    if (amount < 5000 || amount > 100_000) {
      res.status(400).json({ error: "Transaction OTP is only for cash withdrawals between ₹5,000 and ₹1,00,000" });
      return;
    }

    const upstream = await aepsTransactionOtp(access.ctx, {
      outletId, aadhaar, amount, mobile, bankiin, latitude, longitude,
    });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    const referenceKey = String(upstream.data?.reference_key ?? upstream.data?.referenceKey ?? "");
    res.json({ ok: true, referenceKey, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_aeps_txn_otp_error");
    res.status(500).json({ error: "Failed to send AEPS transaction OTP" });
  }
});

// 10. Cash Withdrawal (CW — credits merchant wallet + commission on LIVE SUCCESS)
router.post("/merchant/aeps/cash-withdrawal", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "aeps");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.aepsOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete AEPS Outlet Onboarding first." }); return; }

    const aadhaar = String(req.body?.aadhaar ?? "").replace(/\D/g, "");
    const mobile = String(req.body?.mobile ?? "").replace(/\D/g, "");
    const bankiin = String(req.body?.bankiin ?? "").trim();
    const bankName = String(req.body?.bankName ?? bankiin).trim().slice(0, 80);
    const amount = round2(num(req.body?.amount));
    const referenceKey = typeof req.body?.referenceKey === "string" ? req.body.referenceKey.trim() : undefined;

    if (!AADHAAR_12_RE.test(aadhaar)) { res.status(400).json({ error: "Valid 12-digit Aadhaar required" }); return; }
    if (!MOBILE_10_RE.test(mobile)) { res.status(400).json({ error: "Valid 10-digit customer mobile required" }); return; }
    if (!bankiin) { res.status(400).json({ error: "Select customer bank" }); return; }
    if (!Number.isFinite(amount) || amount < 100 || amount > 100_000) {
      res.status(400).json({ error: "Cash withdrawal amount must be between ₹100 and ₹1,00,000" });
      return;
    }
    if (amount >= 5000 && !referenceKey) {
      res.status(400).json({ error: "For withdrawals ≥ ₹5,000, send Transaction OTP first and pass referenceKey." });
      return;
    }

    const bioRes = resolveBiometricForEnv(access.ctx.environment, req.body ?? {}, true);
    if (!bioRes.ok) { res.status(400).json({ error: bioRes.error }); return; }

    const slabs = await db
      .select()
      .from(bankingCommissionSlabsTable)
      .where(and(eq(bankingCommissionSlabsTable.serviceType, "aeps"), eq(bankingCommissionSlabsTable.isActive, true)));

    const charges = calculateBankingCharges(amount, slabs, "aeps", access.planName);
    const txnId = generateBankingTxnId("RKA");
    const maskedAadhaar = maskAadhaar(aadhaar);

    const reserved = await reserveAepsCashWithdrawalTxn({
      txnId,
      idempotencyKey: getIdempKey(req),
      merchantId: access.merchantId,
      agentId: access.merchant.agentId,
      environment: access.ctx.environment,
      amountInr: charges.amountInr,
      chargeInr: charges.chargeInr,
      commissionInr: charges.commissionInr,
      agentCommissionInr: charges.agentCommissionInr,
      recipientIdentifier: `${maskedAadhaar} (${mobile})`,
      operatorName: bankName,
      operatorCode: bankiin,
      requestMetaJson: { maskedAadhaar, mobile, bankName, bankiin },
      dailyLimitInr: access.dailyLimitInr,
      singleTxnLimitInr: access.singleTxnLimitInr,
    });

    if (!reserved.ok) { res.status(reserved.statusCode).json({ error: reserved.error }); return; }
    if (reserved.deduplicated) {
      res.json({ transaction: serializeMerchantTxn(reserved.txn), deduplicated: true });
      return;
    }

    const upstream = await aepsCashWithdrawal(access.ctx, {
      outletId,
      txnId: reserved.txn.txnId,
      amount,
      aadhaar,
      mobile,
      bankiin,
      referenceKey,
      bio: bioRes.bio,
    });

    const targetStatus: "SUCCESS" | "PENDING" | "FAILED" =
      upstream.status === "SUCCESS"
        ? "SUCCESS"
        : upstream.status === "FAILED" || upstream.status === "REFUND" || (upstream.status === "ERROR" && upstream.safeToRefund)
          ? "FAILED"
          : "PENDING";

    const settled = await settleAepsCashWithdrawalStatus({
      txnId: reserved.txn.txnId,
      targetStatus,
      providerRefId: upstream.data?.bankrrn ? String(upstream.data.bankrrn) : undefined,
      statusMessage: upstream.ipWhitelistBlocked
        ? "Service temporarily unavailable — contact Super Admin."
        : upstream.message,
      providerResponseJson: upstream.raw ?? upstream.data,
    });

    res.status(targetStatus === "FAILED" && upstream.status === "ERROR" ? 502 : 200).json({
      ok: targetStatus === "SUCCESS",
      availableBalance: upstream.data?.avlamnt ?? null,
      bankrrn: upstream.data?.bankrrn ?? null,
      message: upstream.message,
      transaction: serializeMerchantTxn(settled ?? reserved.txn),
    });
  } catch (err) {
    logger.error({ err }, "banking_aeps_cw_error");
    res.status(500).json({ error: "AEPS cash withdrawal failed" });
  }
});

// ============================================================================
// DMT ROUTES (15 ENDPOINTS — /api/banking/merchant/dmt/*)
// ============================================================================

// 1. Merchant Register
router.post("/merchant/dmt/merchant-register", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }

    const b = req.body ?? {};
    const mobile = String(b.mobile ?? "").replace(/\D/g, "");
    const name = String(b.name ?? "").trim();
    const gender: "M" | "F" | "O" = b.gender === "F" ? "F" : b.gender === "O" ? "O" : "M";
    const pan_number = String(b.pan_number ?? b.pan ?? "").trim().toUpperCase();
    const aadhaar_number = String(b.aadhaar_number ?? b.aadhaar ?? "").replace(/\D/g, "");
    const email = String(b.email ?? "").trim();
    const fulladdress = String(b.fulladdress ?? "").trim();
    const pincode = String(b.pincode ?? "").replace(/\D/g, "");
    const city = String(b.city ?? "").trim();
    const dob = String(b.dob ?? "").trim();

    if (!MOBILE_10_RE.test(mobile)) { res.status(400).json({ error: "Valid 10-digit mobile required" }); return; }
    if (name.length < 2) { res.status(400).json({ error: "Full name required" }); return; }
    if (!PAN_RE.test(pan_number)) { res.status(400).json({ error: "Valid 10-character PAN required" }); return; }
    if (!AADHAAR_12_RE.test(aadhaar_number)) { res.status(400).json({ error: "Valid 12-digit Aadhaar required" }); return; }
    if (!EMAIL_RE.test(email)) { res.status(400).json({ error: "Valid email required" }); return; }
    if (fulladdress.length < 5 || !PINCODE_RE.test(pincode) || city.length < 2 || !DOB_RE.test(dob)) {
      res.status(400).json({ error: "Address, 6-digit pincode, city, and YYYY-MM-DD DOB are required" });
      return;
    }

    const upstream = await dmtMerchantRegister(access.ctx, {
      mobile, name, gender, pan_number, aadhaar_number, email, fulladdress, pincode, city, dob,
      latitude: Number.isFinite(Number(b.latitude)) ? Number(b.latitude) : undefined,
      longitude: Number.isFinite(Number(b.longitude)) ? Number(b.longitude) : undefined,
    });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }

    const outletId = upstream.data?.outlet_id != null ? String(upstream.data.outlet_id) : "";
    const existingIsLive = Boolean(access.perm.dmtOutletId && !access.perm.dmtOutletId.startsWith("SBX"));
    if (outletId && !(access.ctx.environment === "sandbox" && existingIsLive)) {
      await db
        .update(bankingMerchantPermissionsTable)
        .set({ dmtOutletId: outletId, dmtEkycStatus: "pending" })
        .where(eq(bankingMerchantPermissionsTable.merchantId, access.merchantId));
    }

    res.json({ ok: true, outletId, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_register_error");
    res.status(500).json({ error: "DMT outlet registration failed" });
  }
});

// 2. Initiate eKYC
router.post("/merchant/dmt/initiate-ekyc", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const upstream = await dmtInitiateEkyc(access.ctx, outletId);
    if (upstream.httpStatus === 409 || upstream.data?.action === "NO-ACTION-REQUIRED") {
      await db
        .update(bankingMerchantPermissionsTable)
        .set({ dmtEkycStatus: "verified" })
        .where(eq(bankingMerchantPermissionsTable.merchantId, access.merchantId));
      res.json({ ok: true, action: "NO-ACTION-REQUIRED", message: upstream.message });
      return;
    }
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, data: upstream.data, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_init_ekyc_error");
    res.status(500).json({ error: "Failed to initiate DMT eKYC" });
  }
});

// 3. Do KYC (Biometric)
router.post("/merchant/dmt/do-kyc", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const referenceKey = String(req.body?.referenceKey ?? "").trim();
    if (!referenceKey) { res.status(400).json({ error: "referenceKey from Initiate eKYC is required" }); return; }

    const bioRes = resolveBiometricForEnv(access.ctx.environment, req.body ?? {}, false);
    if (!bioRes.ok) { res.status(400).json({ error: bioRes.error }); return; }

    const upstream = await dmtDoKyc(access.ctx, { outletId, referenceKey, bio: bioRes.bio });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }

    await db
      .update(bankingMerchantPermissionsTable)
      .set({ dmtEkycStatus: "verified" })
      .where(eq(bankingMerchantPermissionsTable.merchantId, access.merchantId));

    res.json({ ok: true, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_dokyc_error");
    res.status(500).json({ error: "DMT biometric eKYC failed" });
  }
});

// 4. Bank List
router.get("/merchant/dmt/banks", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const upstream = await dmtBankList(access.ctx);
    res.json({ banks: upstream.data ?? [], environment: access.ctx.environment });
  } catch (err) {
    logger.error({ err }, "banking_dmt_banks_error");
    res.status(500).json({ error: "Failed to load DMT banks" });
  }
});

// 5. Login Remitter
router.post("/merchant/dmt/login-remitter", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration & eKYC first." }); return; }

    const remitterMobile = String(req.body?.remitterMobile ?? "").replace(/\D/g, "");
    if (!MOBILE_10_RE.test(remitterMobile)) { res.status(400).json({ error: "Valid 10-digit remitter mobile required" }); return; }

    const upstream = await dmtLoginRemitter(access.ctx, { outletId, remitterMobile });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, remitter: upstream.data, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_login_remitter_error");
    res.status(500).json({ error: "Remitter lookup failed" });
  }
});

// 6. Register Remitter
router.post("/merchant/dmt/register-remitter", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const remitterMobile = String(req.body?.remitterMobile ?? "").replace(/\D/g, "");
    const remitterAadhaar = String(req.body?.remitterAadhaar ?? "").replace(/\D/g, "");
    const referenceKey = String(req.body?.referenceKey ?? "").trim();
    if (!MOBILE_10_RE.test(remitterMobile) || !AADHAAR_12_RE.test(remitterAadhaar) || !referenceKey) {
      res.status(400).json({ error: "remitterMobile (10 digits), remitterAadhaar (12 digits), and referenceKey are required" });
      return;
    }

    const upstream = await dmtRegisterRemitter(access.ctx, { outletId, referenceKey, remitterMobile, remitterAadhaar });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, data: upstream.data, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_register_remitter_error");
    res.status(500).json({ error: "Remitter registration failed" });
  }
});

// 7. Verify Remitter OTP
router.post("/merchant/dmt/verify-remitter-otp", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const remitterMobile = String(req.body?.remitterMobile ?? "").replace(/\D/g, "");
    const referenceKey = String(req.body?.referenceKey ?? "").trim();
    const otp = String(req.body?.otp ?? "").trim();
    if (!MOBILE_10_RE.test(remitterMobile) || !referenceKey || !OTP_RE.test(otp)) {
      res.status(400).json({ error: "Valid remitterMobile, referenceKey, and OTP are required" });
      return;
    }

    const upstream = await dmtVerifyRemitterOtp(access.ctx, { outletId, remitterMobile, referenceKey, otp });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, data: upstream.data, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_verify_remitter_otp_error");
    res.status(500).json({ error: "OTP verification failed" });
  }
});

// 8. Remitter eKYC (Biometric)
router.post("/merchant/dmt/remitter-ekyc", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const remitterMobile = String(req.body?.remitterMobile ?? "").replace(/\D/g, "");
    const referenceKey = String(req.body?.referenceKey ?? "").trim();
    if (!MOBILE_10_RE.test(remitterMobile) || !referenceKey) {
      res.status(400).json({ error: "remitterMobile and referenceKey are required" });
      return;
    }

    const bioRes = resolveBiometricForEnv(access.ctx.environment, req.body ?? {}, false);
    if (!bioRes.ok) { res.status(400).json({ error: bioRes.error }); return; }

    const upstream = await dmtRemitterEkyc(access.ctx, { outletId, remitterMobile, referenceKey, bio: bioRes.bio });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_remitter_ekyc_error");
    res.status(500).json({ error: "Remitter biometric eKYC failed" });
  }
});

// 9. Add Beneficiary
router.post("/merchant/dmt/add-beneficiary", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const b = req.body ?? {};
    const remitterMobile = String(b.remitterMobile ?? "").replace(/\D/g, "");
    const beneficiaryMobile = String(b.beneficiaryMobile ?? "").replace(/\D/g, "");
    const name = String(b.name ?? "").trim();
    const accountNumber = String(b.accountNumber ?? "").trim();
    const ifsc = String(b.ifsc ?? "").trim().toUpperCase();
    const bankId = String(b.bankId ?? "").trim();

    if (!MOBILE_10_RE.test(remitterMobile) || !MOBILE_10_RE.test(beneficiaryMobile)) {
      res.status(400).json({ error: "Valid 10-digit remitter & beneficiary mobile numbers required" });
      return;
    }
    if (name.length < 2 || !/^[0-9A-Za-z]{6,26}$/.test(accountNumber) || !IFSC_RE.test(ifsc) || !bankId) {
      res.status(400).json({ error: "Valid beneficiary name, account number, 11-char IFSC, and bank are required" });
      return;
    }

    const upstream = await dmtAddBeneficiary(access.ctx, {
      outletId, remitterMobile, beneficiaryMobile, name, accountNumber, ifsc, bankId,
    });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, data: upstream.data, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_add_bene_error");
    res.status(500).json({ error: "Failed to add beneficiary" });
  }
});

// 10. Verify Beneficiary OTP
router.post("/merchant/dmt/verify-beneficiary", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const remitterMobile = String(req.body?.remitterMobile ?? "").replace(/\D/g, "");
    const beneficiaryId = String(req.body?.beneficiaryId ?? "").trim();
    const referenceKey = String(req.body?.referenceKey ?? "").trim();
    const otp = String(req.body?.otp ?? "").trim();
    if (!MOBILE_10_RE.test(remitterMobile) || !beneficiaryId || !referenceKey || !OTP_RE.test(otp)) {
      res.status(400).json({ error: "remitterMobile, beneficiaryId, referenceKey, and OTP are required" });
      return;
    }

    const upstream = await dmtVerifyBeneficiary(access.ctx, {
      outletId, remitterMobile, beneficiaryId, referenceKey, otp,
    });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_verify_bene_error");
    res.status(500).json({ error: "Beneficiary verification failed" });
  }
});

// 11. Fetch Beneficiary
router.post("/merchant/dmt/fetch-beneficiary", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const beneficiaryMobile = String(req.body?.beneficiaryMobile ?? "").replace(/\D/g, "");
    if (!MOBILE_10_RE.test(beneficiaryMobile)) { res.status(400).json({ error: "Valid 10-digit beneficiary mobile required" }); return; }

    const upstream = await dmtFetchBeneficiary(access.ctx, { outletId, beneficiaryMobile });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    const list = Array.isArray(upstream.data) ? upstream.data : upstream.data ? [upstream.data] : [];
    res.json({ ok: true, beneficiaries: list, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_fetch_bene_error");
    res.status(500).json({ error: "Failed to fetch beneficiary" });
  }
});

// 12. Delete Beneficiary OTP
router.post("/merchant/dmt/delete-beneficiary-otp", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const remitterMobile = String(req.body?.remitterMobile ?? "").replace(/\D/g, "");
    const beneficiaryId = String(req.body?.beneficiaryId ?? "").trim();
    if (!MOBILE_10_RE.test(remitterMobile) || !beneficiaryId) {
      res.status(400).json({ error: "remitterMobile and beneficiaryId are required" });
      return;
    }

    const upstream = await dmtDeleteBeneficiaryOtp(access.ctx, { outletId, remitterMobile, beneficiaryId });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, data: upstream.data, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_del_bene_otp_error");
    res.status(500).json({ error: "Failed to request beneficiary deletion OTP" });
  }
});

// 13. Delete Beneficiary Confirm
router.post("/merchant/dmt/delete-beneficiary", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const remitterMobile = String(req.body?.remitterMobile ?? "").replace(/\D/g, "");
    const beneficiaryId = String(req.body?.beneficiaryId ?? "").trim();
    const referenceKey = String(req.body?.referenceKey ?? "").trim();
    const otp = String(req.body?.otp ?? "").trim();
    if (!MOBILE_10_RE.test(remitterMobile) || !beneficiaryId || !referenceKey || !OTP_RE.test(otp)) {
      res.status(400).json({ error: "remitterMobile, beneficiaryId, referenceKey, and OTP are required" });
      return;
    }

    const upstream = await dmtDeleteBeneficiary(access.ctx, {
      outletId, remitterMobile, beneficiaryId, referenceKey, otp,
    });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_del_bene_error");
    res.status(500).json({ error: "Failed to delete beneficiary" });
  }
});

// 14. Initiate Transaction (Sends Transfer OTP)
router.post("/merchant/dmt/initiate-transaction", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const remitterMobile = String(req.body?.remitterMobile ?? "").replace(/\D/g, "");
    const beneficiaryId = String(req.body?.beneficiaryId ?? "").trim();
    const referenceKey = String(req.body?.referenceKey ?? "").trim();
    const amount = round2(num(req.body?.amount));
    if (!MOBILE_10_RE.test(remitterMobile) || !beneficiaryId || !referenceKey || amount < 1 || amount > 50_000) {
      res.status(400).json({ error: "Valid remitterMobile, beneficiaryId, referenceKey, and amount (₹1–₹50,000) required" });
      return;
    }

    const upstream = await dmtInitiateTransaction(access.ctx, {
      outletId, remitterMobile, beneficiaryId, amount, referenceKey,
    });
    if (!upstream.ok) {
      res.status(upstream.httpStatus >= 400 ? upstream.httpStatus : 502).json({ error: upstream.message });
      return;
    }
    res.json({ ok: true, data: upstream.data, message: upstream.message });
  } catch (err) {
    logger.error({ err }, "banking_dmt_init_txn_error");
    res.status(500).json({ error: "Failed to initiate DMT transfer" });
  }
});

// 15. Do Transaction (Atomic Wallet Debit + IMPS/NEFT/RTGS + Auto-Refund on failure)
router.post("/merchant/dmt/do-transaction", async (req: Request, res: Response) => {
  try {
    const access = await resolvePhase2MerchantAccess(req, "dmt");
    if (!access.ok) { res.status(access.statusCode).json({ error: access.error }); return; }
    const outletId = access.dmtOutletId;
    if (!outletId) { res.status(400).json({ error: "Complete DMT Merchant Registration first." }); return; }

    const b = req.body ?? {};
    const remitterMobile = String(b.remitterMobile ?? "").replace(/\D/g, "");
    const beneficiaryId = String(b.beneficiaryId ?? "").trim();
    const beneficiaryName = String(b.beneficiaryName ?? "Beneficiary").trim().slice(0, 80);
    const referenceKey = String(b.referenceKey ?? "").trim();
    const otp = String(b.otp ?? "").trim();
    const mode = b.mode === "NEFT" ? "NEFT" : b.mode === "RTGS" ? "RTGS" : "IMPS";
    const accountNumber = String(b.accountNumber ?? "").trim();
    const ifsc = String(b.ifsc ?? "").trim().toUpperCase();
    const amount = round2(num(b.amount));

    if (!MOBILE_10_RE.test(remitterMobile) || !beneficiaryId || !referenceKey || !OTP_RE.test(otp)) {
      res.status(400).json({ error: "remitterMobile, beneficiaryId, referenceKey, and OTP are required" });
      return;
    }
    if (!/^[0-9A-Za-z]{6,26}$/.test(accountNumber) || !IFSC_RE.test(ifsc)) {
      res.status(400).json({ error: "Valid beneficiary account number and 11-char IFSC are required" });
      return;
    }
    if (!Number.isFinite(amount) || amount < 1 || amount > 50_000) {
      res.status(400).json({ error: "DMT amount must be between ₹1 and ₹50,000" });
      return;
    }

    const slabs = await db
      .select()
      .from(bankingCommissionSlabsTable)
      .where(and(eq(bankingCommissionSlabsTable.serviceType, "dmt"), eq(bankingCommissionSlabsTable.isActive, true)));

    const charges = calculateBankingCharges(amount, slabs, "dmt", access.planName);
    const txnId = generateBankingTxnId("RKD");
    const maskedAcc = accountNumber.length > 4 ? `${"•".repeat(accountNumber.length - 4)}${accountNumber.slice(-4)}` : accountNumber;

    const reserved = await reserveMerchantWalletAndCreateBankingTxn({
      txnId,
      idempotencyKey: getIdempKey(req),
      merchantId: access.merchantId,
      agentId: access.merchant.agentId,
      serviceType: "dmt",
      subType: mode.toLowerCase(),
      environment: access.ctx.environment,
      amountInr: charges.amountInr,
      chargeInr: charges.chargeInr,
      commissionInr: charges.commissionInr,
      agentCommissionInr: charges.agentCommissionInr,
      netDebitInr: charges.netDebitInr,
      recipientIdentifier: `${beneficiaryName} (${maskedAcc})`,
      operatorName: `DMT ${mode}`,
      operatorCode: ifsc,
      requestMetaJson: { remitterMobile, beneficiaryId, beneficiaryName, maskedAccount: maskedAcc, ifsc, mode },
      dailyLimitInr: access.dailyLimitInr,
      singleTxnLimitInr: access.singleTxnLimitInr,
    });

    if (!reserved.ok) { res.status(reserved.statusCode).json({ error: reserved.error }); return; }
    if (reserved.deduplicated) {
      res.json({ transaction: serializeMerchantTxn(reserved.txn), deduplicated: true });
      return;
    }

    const upstream = await dmtDoTransaction(access.ctx, {
      outletId,
      remitterMobile,
      beneficiaryId,
      amount,
      referenceKey,
      otp,
      mode,
      accountNumber,
      ifsc,
      latitude: Number.isFinite(Number(b.latitude)) ? Number(b.latitude) : undefined,
      longitude: Number.isFinite(Number(b.longitude)) ? Number(b.longitude) : undefined,
    });

    const targetStatus =
      upstream.status === "ERROR" ? (upstream.safeToRefund ? "FAILED" : "PENDING") : upstream.status;

    const settled = await settleBankingTransactionStatus({
      txnId: reserved.txn.txnId,
      targetStatus,
      providerRefId: upstream.data?.rrn ? String(upstream.data.rrn) : undefined,
      providerVendorId: upstream.data?.txn_id ? String(upstream.data.txn_id) : undefined,
      statusMessage: upstream.ipWhitelistBlocked
        ? "Service temporarily unavailable — contact Super Admin."
        : upstream.status === "ERROR" && !upstream.safeToRefund
          ? "Transfer status uncertain — verify before retrying."
          : upstream.message,
      providerResponseJson: upstream.raw ?? upstream.data,
    });

    res.status(upstream.status === "ERROR" && upstream.safeToRefund ? 502 : 200).json({
      ok: targetStatus === "SUCCESS",
      rrn: upstream.data?.rrn ?? null,
      message: upstream.message,
      transaction: serializeMerchantTxn(settled ?? reserved.txn),
    });
  } catch (err) {
    logger.error({ err }, "banking_dmt_do_txn_error");
    res.status(500).json({ error: "DMT transfer failed" });
  }
});

export default router;
