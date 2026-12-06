import {
  normalizeUpstreamStatus,
  round2,
  type CodeCraftsClientContext,
  type CodeCraftsResult,
} from "./codecraftsClient";

/**
 * Standard UIDAI RD Service biometric capture payload required by
 * CodeCrafts AEPS Bank 5 (Bio eKYC, 2FA, BE, MS, CW) and DMT (Do KYC, Remitter eKYC).
 */
export interface BiometricDeviceParams {
  latitude: number;
  longitude: number;
  dc: string;
  ci: string;
  hmac: string;
  mc: string;
  dpId: string;
  PidDatatype: string;
  Piddata: string;
  rdsId: string;
  rdsVer: string;
  sessionKey: string;
  mi: string;
  errInfo: string;
  errCode: string;
  fCount: string;
  fType: string;
  iCount?: string;
  iType?: string;
  pCount?: string;
  pType?: string;
  srno: string;
  qScore: string;
  nmPoints: string;
  sysid: string;
  ts: string;
}

const REQUIRED_BIO_KEYS: Array<keyof BiometricDeviceParams> = [
  "dc",
  "ci",
  "hmac",
  "mc",
  "dpId",
  "PidDatatype",
  "Piddata",
  "rdsId",
  "rdsVer",
  "sessionKey",
  "mi",
  "errCode",
  "fCount",
  "fType",
  "srno",
  "qScore",
  "nmPoints",
  "sysid",
  "ts",
];

/**
 * Validates and normalizes incoming biometric capture fields before calling CodeCrafts.
 */
export function validateBiometricParams(
  raw: unknown,
  opts?: { requireCoords?: boolean },
): { ok: true; bio: BiometricDeviceParams } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Biometric capture data is required. Please scan fingerprint using RD Service." };
  }
  const obj = raw as Record<string, unknown>;
  const lat = Number(obj["latitude"]);
  const lng = Number(obj["longitude"]);
  if (opts?.requireCoords && (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0))) {
    return { ok: false, error: "Valid GPS latitude & longitude are required for AEPS biometric transactions." };
  }

  for (const key of REQUIRED_BIO_KEYS) {
    const val = obj[key];
    if (val === undefined || val === null || String(val).trim() === "") {
      return { ok: false, error: `Missing biometric device field: ${key}` };
    }
  }

  const errCode = String(obj["errCode"]).trim();
  if (errCode !== "0") {
    return {
      ok: false,
      error: `Biometric device capture error (${errCode}): ${String(obj["errInfo"] || "Scan failed")}`,
    };
  }

  return {
    ok: true,
    bio: {
      latitude: Number.isFinite(lat) ? lat : 28.6139,
      longitude: Number.isFinite(lng) ? lng : 77.209,
      dc: String(obj["dc"]).trim(),
      ci: String(obj["ci"]).trim(),
      hmac: String(obj["hmac"]).trim(),
      mc: String(obj["mc"]).trim(),
      dpId: String(obj["dpId"]).trim(),
      PidDatatype: String(obj["PidDatatype"]).trim(),
      Piddata: String(obj["Piddata"]).trim(),
      rdsId: String(obj["rdsId"]).trim(),
      rdsVer: String(obj["rdsVer"]).trim(),
      sessionKey: String(obj["sessionKey"]).trim(),
      mi: String(obj["mi"]).trim(),
      errInfo: String(obj["errInfo"] ?? "").trim() || "Success",
      errCode,
      fCount: String(obj["fCount"]).trim(),
      fType: String(obj["fType"]).trim(),
      iCount: String(obj["iCount"] ?? "0").trim(),
      iType: String(obj["iType"] ?? "0").trim(),
      pCount: String(obj["pCount"] ?? "0").trim(),
      pType: String(obj["pType"] ?? "0").trim(),
      srno: String(obj["srno"]).trim(),
      qScore: String(obj["qScore"]).trim(),
      nmPoints: String(obj["nmPoints"]).trim(),
      sysid: String(obj["sysid"]).trim(),
      ts: String(obj["ts"]).trim(),
    },
  };
}

/**
 * Generates a realistic sandbox biometric payload for sandbox simulator testing.
 */
export function buildSandboxBiometricPayload(lat = 28.6139, lng = 77.209): BiometricDeviceParams {
  return {
    latitude: lat,
    longitude: lng,
    dc: "SANDBOX-DC-001",
    ci: "20281231",
    hmac: "SANDBOX_HMAC_BASE64",
    mc: "SANDBOX_MC_CERT",
    dpId: "MANTRA.MSIPL",
    PidDatatype: "X",
    Piddata: "SANDBOX_PID_XML_CAPTURE",
    rdsId: "MANTRA.WIN.001",
    rdsVer: "1.0.8",
    sessionKey: "SANDBOX_SKEY_BASE64",
    mi: "MFS110",
    errInfo: "Success",
    errCode: "0",
    fCount: "1",
    fType: "2",
    iCount: "0",
    iType: "0",
    pCount: "0",
    pType: "0",
    srno: "SBX99887766",
    qScore: "88",
    nmPoints: "42",
    sysid: "RASOKART-SANDBOX",
    ts: new Date().toISOString(),
  };
}

async function callJson<T>(
  ctx: CodeCraftsClientContext,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
): Promise<CodeCraftsResult<T>> {
  if (!ctx.apiKey) {
    return {
      ok: false,
      httpStatus: 400,
      status: "ERROR",
      safeToRefund: true,
      message: "Live API key is not configured. Save X-API-KEY in Super Admin Banking Settings first.",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(`${ctx.baseUrl}${path}`, {
      method,
      headers: {
        "X-API-KEY": ctx.apiKey,
        Accept: "application/json",
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      ...(method === "POST" && body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });

    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { rawText: text.slice(0, 500) };
    }

    if (res.status === 403) {
      return {
        ok: false,
        httpStatus: 403,
        status: "ERROR",
        safeToRefund: true,
        ipWhitelistBlocked: true,
        message:
          parsed?.message ||
          "Access denied (403). Ensure server IP is whitelisted and service is active on your partner account.",
        raw: parsed,
      };
    }

    const isValidJsonObj = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) && !("rawText" in parsed);
    const affirmativeOk = res.ok && isValidJsonObj && parsed.status === true;
    const explicitFailureFlag = isValidJsonObj && parsed.status === false;
    const explicitStatus = isValidJsonObj ? parsed?.data?.status : undefined;

    // Require affirmative upstream confirmation (`status: true` in valid JSON) before settling as SUCCESS.
    // Empty bodies, HTML/non-JSON responses, or `{}` on HTTP 200 remain indeterminate ERROR (safeToRefund: false).
    let normalized: { status: "SUCCESS" | "PENDING" | "FAILED" | "REFUND" | "ERROR"; safeToRefund: boolean };
    if (explicitStatus !== undefined) {
      normalized = normalizeUpstreamStatus(explicitStatus, res.status, parsed?.status);
    } else if (affirmativeOk) {
      normalized = { status: "SUCCESS", safeToRefund: false };
    } else if (explicitFailureFlag) {
      normalized = normalizeUpstreamStatus(undefined, res.status, false);
    } else {
      normalized = { status: "ERROR", safeToRefund: false };
    }

    return {
      ok: affirmativeOk,
      httpStatus: res.status,
      status: normalized.status,
      safeToRefund: normalized.safeToRefund,
      message:
        (isValidJsonObj && (parsed?.message || parsed?.data?.message)) ||
        (res.ok ? "Indeterminate upstream response" : `HTTP ${res.status}`),
      data: isValidJsonObj ? (parsed?.data as T) : undefined,
      raw: parsed,
    };
  } catch (err: any) {
    const isTimeout = err?.name === "AbortError";
    return {
      ok: false,
      httpStatus: isTimeout ? 504 : 502,
      status: isTimeout ? "PENDING" : "ERROR",
      safeToRefund: false,
      message: isTimeout
        ? "Upstream gateway timed out — please verify status before retrying."
        : `Upstream network error: ${err?.message ?? "unknown"}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// AEPS BANK 5 API (10 ENDPOINTS — /api/v1/aeps/bank5/*)
// ============================================================================

const SANDBOX_AEPS_BANKS = [
  { bankName: "STATE BANK OF INDIA", iin: "607094" },
  { bankName: "HDFC BANK", iin: "607152" },
  { bankName: "ICICI BANK", iin: "508534" },
  { bankName: "PUNJAB NATIONAL BANK", iin: "607027" },
  { bankName: "BANK OF BARODA", iin: "606985" },
  { bankName: "AXIS BANK", iin: "607153" },
  { bankName: "CANARA BANK", iin: "607396" },
  { bankName: "UNION BANK OF INDIA", iin: "607161" },
  { bankName: "KOTAK MAHINDRA BANK", iin: "607422" },
  { bankName: "INDIAN BANK", iin: "607105" },
];

export async function aepsOnboard(
  ctx: CodeCraftsClientContext,
  input: {
    mobile: string;
    name: string;
    gender: "M" | "F";
    pan: string;
    email: string;
    aadhaar: string;
    fulladdress: string;
    pincode: string;
    city: string;
    dob: string;
    latitude: number;
    longitude: number;
  },
): Promise<CodeCraftsResult<{ outletId?: string; outlet_id?: string }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox AEPS outlet onboarded",
      data: { outletId: `SBXAEPS${input.mobile.slice(-6)}` },
    };
  }
  return callJson(ctx, "POST", "/api/v1/aeps/bank5/onboard", {
    ...input,
    pan: input.pan.trim().toUpperCase(),
  });
}

export async function aepsDoEkyc(
  ctx: CodeCraftsClientContext,
  outletId: string,
): Promise<CodeCraftsResult<{ referenceKey?: string; action?: string; status?: string }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox eKYC initiated — proceed with biometric capture",
      data: { referenceKey: `SBXEKYC_${outletId}_${Date.now().toString(36)}`, action: "ACTION-REQUIRED" },
    };
  }
  return callJson(ctx, "POST", "/api/v1/aeps/bank5/doekyc", { outlet_id: outletId });
}

export async function aepsDoBioEkyc(
  ctx: CodeCraftsClientContext,
  input: { outletId: string; referenceKey?: string; bio: BiometricDeviceParams },
): Promise<CodeCraftsResult<Record<string, unknown>>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox AEPS Biometric eKYC completed",
      data: { outlet_id: input.outletId, ekyc: "VERIFIED" },
    };
  }
  return callJson(ctx, "POST", "/api/v1/aeps/bank5/dobioekyc", {
    outlet_id: input.outletId,
    ...(input.referenceKey ? { referenceKey: input.referenceKey } : {}),
    ...input.bio,
  });
}

export async function aepsBankList(
  ctx: CodeCraftsClientContext,
): Promise<CodeCraftsResult<Array<{ bankName: string; iin: string }>>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox AEPS banks fetched",
      data: SANDBOX_AEPS_BANKS,
    };
  }
  const res = await callJson<Array<Record<string, unknown>>>(ctx, "GET", "/api/v1/aeps/bank5/banks");
  if (!res.ok || !Array.isArray(res.data)) {
    return { ...res, data: SANDBOX_AEPS_BANKS };
  }
  const normalized = res.data
    .map((b) => ({
      bankName: String(b["bankName"] ?? b["name"] ?? b["bank_name"] ?? "").trim(),
      iin: String(b["iin"] ?? b["bankiin"] ?? b["iinno"] ?? b["code"] ?? "").trim(),
    }))
    .filter((b) => b.bankName && b.iin);
  return { ...res, data: normalized.length ? normalized : SANDBOX_AEPS_BANKS };
}

export async function aepsLoginStatus(
  ctx: CodeCraftsClientContext,
  outletId: string,
): Promise<CodeCraftsResult<{ actcode?: string; loginRequired?: boolean; [k: string]: unknown }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox daily 2FA status fetched",
      data: { actcode: "LOGINREQUIRED", loginRequired: true },
    };
  }
  const res = await callJson<Record<string, unknown>>(ctx, "POST", "/api/v1/aeps/bank5/login_status", {
    outlet_id: outletId,
  });
  const topAct = (res.raw as any)?.actcode ?? res.data?.["actcode"];
  return {
    ...res,
    data: {
      ...(res.data ?? {}),
      actcode: topAct ? String(topAct) : undefined,
      loginRequired: String(topAct ?? "").toUpperCase() === "LOGINREQUIRED",
    },
  };
}

export async function aepsVerify2FA(
  ctx: CodeCraftsClientContext,
  input: { outletId: string; aadhaar: string; bio: BiometricDeviceParams },
): Promise<CodeCraftsResult<Record<string, unknown>>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox Daily 2FA verified",
      data: { verified: true, outlet_id: input.outletId },
    };
  }
  return callJson(ctx, "POST", "/api/v1/aeps/bank5/verify_tfa", {
    outlet_id: input.outletId,
    aadhaar: input.aadhaar,
    ...input.bio,
  });
}

export async function aepsBalanceEnquiry(
  ctx: CodeCraftsClientContext,
  input: { outletId: string; aadhaar: string; mobile: string; bankiin: string; bio: BiometricDeviceParams },
): Promise<CodeCraftsResult<{ avlamnt?: string; balance?: string; bankrrn?: string; [k: string]: unknown }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox Balance Enquiry successful",
      data: { avlamnt: "24850.75", bankrrn: `SBXBE${Date.now().toString().slice(-8)}` },
    };
  }
  return callJson(ctx, "POST", "/api/v1/aeps/bank5/be", {
    outlet_id: input.outletId,
    aadhaar: input.aadhaar,
    mobile: input.mobile,
    bankiin: input.bankiin,
    ...input.bio,
  });
}

export async function aepsMiniStatement(
  ctx: CodeCraftsClientContext,
  input: { outletId: string; aadhaar: string; mobile: string; bankiin: string; bio: BiometricDeviceParams },
): Promise<
  CodeCraftsResult<{
    avlamnt?: string;
    bankrrn?: string;
    ministatement?: Array<Record<string, unknown>>;
    statement?: Array<Record<string, unknown>>;
    [k: string]: unknown;
  }>
> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox Mini Statement fetched",
      data: {
        avlamnt: "24850.75",
        bankrrn: `SBXMS${Date.now().toString().slice(-8)}`,
        ministatement: [
          { date: "05/12/2026", txnType: "Cr", amount: "5000.00", narration: "UPI/SALARY/CR" },
          { date: "04/12/2026", txnType: "Dr", amount: "1200.00", narration: "ATM/WDL/JAIPUR" },
          { date: "02/12/2026", txnType: "Cr", amount: "2500.00", narration: "IMPS/INWARD" },
          { date: "01/12/2026", txnType: "Dr", amount: "499.00", narration: "BBPS/ELECTRICITY" },
        ],
      },
    };
  }
  return callJson(ctx, "POST", "/api/v1/aeps/bank5/ms", {
    outlet_id: input.outletId,
    aadhaar: input.aadhaar,
    mobile: input.mobile,
    bankiin: input.bankiin,
    ...input.bio,
  });
}

export async function aepsTransactionOtp(
  ctx: CodeCraftsClientContext,
  input: {
    outletId: string;
    aadhaar: string;
    amount: number;
    mobile: string;
    bankiin: string;
    latitude: number;
    longitude: number;
  },
): Promise<CodeCraftsResult<{ reference_key?: string; referenceKey?: string }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox OTP sent (use 123456 in PidOptions)",
      data: { reference_key: `SBXOTP_${Date.now().toString(36)}` },
    };
  }
  return callJson(ctx, "POST", "/api/v1/aeps/bank5/txn_otp", {
    outlet_id: input.outletId,
    aadhaar: input.aadhaar,
    amount: round2(input.amount),
    MobileNumber: input.mobile,
    bankiin: input.bankiin,
    latitude: input.latitude,
    longitude: input.longitude,
  });
}

export async function aepsCashWithdrawal(
  ctx: CodeCraftsClientContext,
  input: {
    outletId: string;
    txnId: string;
    amount: number;
    aadhaar: string;
    mobile: string;
    bankiin: string;
    referenceKey?: string;
    bio: BiometricDeviceParams;
  },
): Promise<CodeCraftsResult<{ amount?: string; avlamnt?: string; bankrrn?: string; txnid?: string }>> {
  if (ctx.environment === "sandbox") {
    const simFail = input.mobile.endsWith("0000");
    return {
      ok: !simFail,
      httpStatus: 200,
      status: simFail ? "FAILED" : "SUCCESS",
      safeToRefund: simFail,
      message: simFail ? "Sandbox simulated bank decline" : "Sandbox Cash Withdrawal Successful",
      data: {
        amount: round2(input.amount).toFixed(2),
        avlamnt: "14850.75",
        bankrrn: simFail ? undefined : `SBXCW${Date.now().toString().slice(-8)}`,
        txnid: input.txnId,
      },
    };
  }
  return callJson(ctx, "POST", "/api/v1/aeps/bank5/cw", {
    outlet_id: input.outletId,
    txnid: input.txnId,
    amount: round2(input.amount),
    aadhaar: input.aadhaar,
    mobile: input.mobile,
    bankiin: input.bankiin,
    ...(input.referenceKey ? { referenceKey: input.referenceKey } : {}),
    ...input.bio,
  });
}

// ============================================================================
// DMT API (15 ENDPOINTS — /api/v1/dmt/*)
// ============================================================================

const SANDBOX_DMT_BANKS = [
  { id: 1, bank_id: "1", name: "State Bank of India", ifsc_alias: "SBIN" },
  { id: 2, bank_id: "2", name: "HDFC Bank", ifsc_alias: "HDFC" },
  { id: 3, bank_id: "3", name: "ICICI Bank", ifsc_alias: "ICIC" },
  { id: 4, bank_id: "4", name: "Axis Bank", ifsc_alias: "UTIB" },
  { id: 5, bank_id: "5", name: "Punjab National Bank", ifsc_alias: "PUNB" },
  { id: 6, bank_id: "6", name: "Bank of Baroda", ifsc_alias: "BARB" },
  { id: 7, bank_id: "7", name: "Kotak Mahindra Bank", ifsc_alias: "KKBK" },
  { id: 8, bank_id: "8", name: "Canara Bank", ifsc_alias: "CNRB" },
];

export async function dmtMerchantRegister(
  ctx: CodeCraftsClientContext,
  input: {
    mobile: string;
    name: string;
    gender: "M" | "F" | "O";
    pan_number: string;
    aadhaar_number: string;
    email: string;
    fulladdress: string;
    pincode: string;
    city: string;
    dob: string;
    latitude?: number;
    longitude?: number;
  },
): Promise<CodeCraftsResult<{ outlet_id?: string | number }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox DMT outlet registered",
      data: { outlet_id: `SBXDMT${input.mobile.slice(-6)}` },
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/merchant_register", {
    ...input,
    pan_number: input.pan_number.trim().toUpperCase(),
  });
}

export async function dmtInitiateEkyc(
  ctx: CodeCraftsClientContext,
  outletId: string | number,
): Promise<CodeCraftsResult<{ action?: string; referenceKey?: string; status?: string }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox DMT eKYC initiated — proceed with biometric capture",
      data: { action: "ACTION-REQUIRED", referenceKey: `SBXDMTKYC_${Date.now().toString(36)}`, status: "PENDING" },
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/initiate_ekyc", { outlet_id: outletId });
}

export async function dmtDoKyc(
  ctx: CodeCraftsClientContext,
  input: { outletId: string | number; referenceKey: string; bio: BiometricDeviceParams },
): Promise<CodeCraftsResult<unknown>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox DMT Merchant eKYC Completed Successfully",
      data: [],
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/do_kyc", {
    outlet_id: input.outletId,
    referenceKey: input.referenceKey,
    ...input.bio,
  });
}

export async function dmtBankList(
  ctx: CodeCraftsClientContext,
): Promise<CodeCraftsResult<Array<{ id?: number; bank_id: string; name: string; ifsc_alias?: string }>>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox DMT banks fetched",
      data: SANDBOX_DMT_BANKS,
    };
  }
  const res = await callJson<Array<{ id?: number; bank_id: string; name: string; ifsc_alias?: string }>>(
    ctx,
    "GET",
    "/api/v1/dmt/bank_list",
  );
  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) {
    return { ...res, data: SANDBOX_DMT_BANKS };
  }
  return res;
}

export async function dmtLoginRemitter(
  ctx: CodeCraftsClientContext,
  input: { outletId: string | number; remitterMobile: string },
): Promise<
  CodeCraftsResult<{
    remitter_found: boolean;
    firstName?: string;
    lastName?: string;
    limitTotal?: string;
    limitUsed?: string;
    referenceKey?: string;
    Wadhvalue?: string;
  }>
> {
  if (ctx.environment === "sandbox") {
    const isNew = input.remitterMobile.endsWith("1111");
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: isNew ? "Sandbox remitter not found — register new remitter" : "Sandbox remitter logged in",
      data: isNew
        ? { remitter_found: false, referenceKey: `SBXREMNEW_${Date.now().toString(36)}` }
        : {
            remitter_found: true,
            firstName: "Sandbox",
            lastName: "Customer",
            limitTotal: "25000.00",
            limitUsed: "2500.00",
            referenceKey: `SBXREM_${Date.now().toString(36)}`,
          },
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/login_remitter", {
    outlet_id: input.outletId,
    remitter_mobile: input.remitterMobile,
  });
}

export async function dmtRegisterRemitter(
  ctx: CodeCraftsClientContext,
  input: { outletId: string | number; referenceKey: string; remitterMobile: string; remitterAadhaar: string },
): Promise<CodeCraftsResult<{ referenceKey?: string }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox OTP sent (use 123456)",
      data: { referenceKey: `SBXREMOTP_${Date.now().toString(36)}` },
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/register_remitter", {
    outlet_id: input.outletId,
    referenceKey: input.referenceKey,
    remitter_mobile: input.remitterMobile,
    remitter_aadhaar: input.remitterAadhaar,
  });
}

export async function dmtVerifyRemitterOtp(
  ctx: CodeCraftsClientContext,
  input: { outletId: string | number; remitterMobile: string; referenceKey: string; otp: string },
): Promise<CodeCraftsResult<{ referenceKey?: string }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox Remitter OTP Verified — complete Remitter eKYC",
      data: { referenceKey: input.referenceKey },
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/register_remitter_verify", {
    outlet_id: input.outletId,
    remitter_mobile: input.remitterMobile,
    referenceKey: input.referenceKey,
    otp: input.otp,
  });
}

export async function dmtRemitterEkyc(
  ctx: CodeCraftsClientContext,
  input: { outletId: string | number; remitterMobile: string; referenceKey: string; bio: BiometricDeviceParams },
): Promise<CodeCraftsResult<unknown>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox Remitter eKYC completed",
      data: [],
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/remitter_ekyc", {
    outlet_id: input.outletId,
    remitter_mobile: input.remitterMobile,
    referenceKey: input.referenceKey,
    ...input.bio,
  });
}

export async function dmtAddBeneficiary(
  ctx: CodeCraftsClientContext,
  input: {
    outletId: string | number;
    remitterMobile: string;
    beneficiaryMobile: string;
    name: string;
    accountNumber: string;
    ifsc: string;
    bankId: string;
  },
): Promise<
  CodeCraftsResult<{
    referenceKey?: string;
    beneficiaryId?: string;
    beneficiary_mobile?: string;
    name?: string;
    account_number?: string;
    ifsc?: string;
  }>
> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox beneficiary OTP sent (use 123456)",
      data: {
        referenceKey: `SBXBENE_${Date.now().toString(36)}`,
        beneficiaryId: `BENE${Date.now().toString().slice(-6)}`,
        beneficiary_mobile: input.beneficiaryMobile,
        name: input.name,
        account_number: input.accountNumber,
        ifsc: input.ifsc.toUpperCase(),
      },
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/add_beneficiary", {
    outlet_id: input.outletId,
    remitter_mobile: input.remitterMobile,
    beneficiary_mobile: input.beneficiaryMobile,
    name: input.name,
    account_number: input.accountNumber,
    ifsc: input.ifsc.trim().toUpperCase(),
    bank_id: String(input.bankId),
  });
}

export async function dmtVerifyBeneficiary(
  ctx: CodeCraftsClientContext,
  input: {
    outletId: string | number;
    remitterMobile: string;
    beneficiaryId: string;
    referenceKey: string;
    otp: string;
  },
): Promise<CodeCraftsResult<unknown>> {
  if (ctx.environment === "sandbox") {
    return { ok: true, httpStatus: 200, status: "SUCCESS", message: "Sandbox beneficiary verified", data: [] };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/verify_beneficiary", {
    outlet_id: input.outletId,
    remitter_mobile: input.remitterMobile,
    beneficiaryId: input.beneficiaryId,
    referenceKey: input.referenceKey,
    otp: input.otp,
  });
}

export async function dmtFetchBeneficiary(
  ctx: CodeCraftsClientContext,
  input: { outletId: string | number; beneficiaryMobile: string },
): Promise<CodeCraftsResult<unknown>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox beneficiary fetched",
      data: [
        {
          beneficiaryId: `BENE${input.beneficiaryMobile.slice(-6)}`,
          name: "Sandbox Beneficiary",
          beneficiary_mobile: input.beneficiaryMobile,
          account_number: "123456789012",
          ifsc: "SBIN0001234",
          bank_name: "State Bank of India",
        },
      ],
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/fetch_beneficiary", {
    outlet_id: input.outletId,
    beneficiary_mobile: input.beneficiaryMobile,
  });
}

export async function dmtDeleteBeneficiaryOtp(
  ctx: CodeCraftsClientContext,
  input: { outletId: string | number; remitterMobile: string; beneficiaryId: string },
): Promise<CodeCraftsResult<{ referenceKey?: string }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox delete OTP sent (use 123456)",
      data: { referenceKey: `SBXDEL_${Date.now().toString(36)}` },
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/delete_beneficiary_otp", {
    outlet_id: input.outletId,
    remitter_mobile: input.remitterMobile,
    beneficiaryId: input.beneficiaryId,
  });
}

export async function dmtDeleteBeneficiary(
  ctx: CodeCraftsClientContext,
  input: {
    outletId: string | number;
    remitterMobile: string;
    beneficiaryId: string;
    referenceKey: string;
    otp: string;
  },
): Promise<CodeCraftsResult<unknown>> {
  if (ctx.environment === "sandbox") {
    return { ok: true, httpStatus: 200, status: "SUCCESS", message: "Sandbox beneficiary deleted", data: [] };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/delete_beneficiary", {
    outlet_id: input.outletId,
    remitter_mobile: input.remitterMobile,
    beneficiaryId: input.beneficiaryId,
    referenceKey: input.referenceKey,
    otp: input.otp,
  });
}

export async function dmtInitiateTransaction(
  ctx: CodeCraftsClientContext,
  input: {
    outletId: string | number;
    remitterMobile: string;
    beneficiaryId: string;
    amount: number;
    referenceKey: string;
  },
): Promise<CodeCraftsResult<{ referenceKey?: string }>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS",
      message: "Sandbox transfer OTP sent (use 123456)",
      data: { referenceKey: `SBXTXN_${Date.now().toString(36)}` },
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/initiate_transaction", {
    outlet_id: input.outletId,
    remitter_mobile: input.remitterMobile,
    beneficiaryId: input.beneficiaryId,
    amount: round2(input.amount),
    referenceKey: input.referenceKey,
  });
}

export async function dmtDoTransaction(
  ctx: CodeCraftsClientContext,
  input: {
    outletId: string | number;
    remitterMobile: string;
    beneficiaryId: string;
    amount: number;
    referenceKey: string;
    otp: string;
    mode: "IMPS" | "NEFT" | "RTGS";
    accountNumber: string;
    ifsc: string;
    latitude?: number;
    longitude?: number;
  },
): Promise<CodeCraftsResult<{ txn_id?: string; rrn?: string }>> {
  if (ctx.environment === "sandbox") {
    const simFail = input.accountNumber.endsWith("0000");
    return {
      ok: !simFail,
      httpStatus: simFail ? 400 : 200,
      status: simFail ? "FAILED" : "SUCCESS",
      safeToRefund: simFail,
      message: simFail ? "Sandbox simulated DMT failure" : "Sandbox DMT Transfer Completed",
      data: {
        txn_id: `SBXDMT${Date.now().toString().slice(-10)}`,
        rrn: simFail ? undefined : `RRN${Date.now().toString().slice(-10)}`,
      },
    };
  }
  return callJson(ctx, "POST", "/api/v1/dmt/do_transaction", {
    outlet_id: input.outletId,
    remitter_mobile: input.remitterMobile,
    beneficiaryId: input.beneficiaryId,
    amount: round2(input.amount),
    referenceKey: input.referenceKey,
    otp: input.otp,
    mode: input.mode,
    account_number: input.accountNumber.trim(),
    ifsc: input.ifsc.trim().toUpperCase(),
    ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
    ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
  });
}
