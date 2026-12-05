import { randomBytes } from "node:crypto";
import type { BankingCommissionSlab, BankingProviderConfig } from "@workspace/db";
import { decryptSecret } from "../helpers/cryptoUtils";

export type BankingServiceType = "recharge" | "bbps" | "aeps_payout" | "dmt" | "aeps";

export interface BankingChargeBreakdown {
  amountInr: number;
  chargeInr: number;
  commissionInr: number;
  agentCommissionInr: number;
  netDebitInr: number;
  matchedSlabId: number | null;
  matchedSlabLabel: string | null;
}

export interface CodeCraftsClientContext {
  baseUrl: string;
  environment: "sandbox" | "live";
  apiKey: string;
  callbackBaseUrl: string;
  webhookSecret: string;
}

export interface CodeCraftsResult<T = unknown> {
  ok: boolean;
  httpStatus: number;
  status: "SUCCESS" | "PENDING" | "FAILED" | "REFUND" | "ERROR";
  /** True ONLY when upstream definitively rejected the request before executing (400/401/403/422 or missing key). False for 5xx/timeouts/network resets. */
  safeToRefund?: boolean;
  message: string;
  data?: T;
  ipWhitelistBlocked?: boolean;
  raw?: unknown;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function fmt2(n: number): string {
  return round2(n).toFixed(2);
}

/**
 * Generates strictly alphanumeric transaction IDs (20 chars) compatible with:
 * - Recharge txn_id (<= 40 chars)
 * - BBPS orderid (alphanumeric, min 10, max 50 chars)
 * - AEPS Payout txn_id (unique per request)
 */
export function generateBankingTxnId(prefix: "RKR" | "RKB" | "RKP" | "RKD" | "RKA"): string {
  const ts = Date.now().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const rnd = randomBytes(5).toString("hex").toUpperCase();
  return `${prefix}${ts}${rnd}`.slice(0, 26);
}

/**
 * Pure deterministic commission/surcharge resolver.
 * Priority: exact merchant planScope slab first, falling back to planScope === "ALL".
 */
export function calculateBankingCharges(
  amountInr: number,
  slabs: BankingCommissionSlab[],
  serviceType: BankingServiceType,
  merchantPlanName?: string | null,
): BankingChargeBreakdown {
  const safeAmt = round2(Math.max(0, amountInr));
  const active = slabs.filter((s) => s.isActive && s.serviceType === serviceType);
  const normPlan = (merchantPlanName || "").trim().toLowerCase();

  const matchesAmount = (s: BankingCommissionSlab) => {
    const min = Number(s.minAmount ?? 0);
    const max = Number(s.maxAmount ?? 0);
    return safeAmt >= min && (max <= 0 || safeAmt <= max);
  };

  const planMatch = normPlan
    ? active.find((s) => s.planScope.trim().toLowerCase() === normPlan && matchesAmount(s))
    : undefined;
  const fallbackMatch = active.find((s) => s.planScope.trim().toUpperCase() === "ALL" && matchesAmount(s));
  const matched = planMatch ?? fallbackMatch ?? null;

  if (!matched) {
    return {
      amountInr: safeAmt,
      chargeInr: 0,
      commissionInr: 0,
      agentCommissionInr: 0,
      netDebitInr: safeAmt,
      matchedSlabId: null,
      matchedSlabLabel: null,
    };
  }

  const val = Number(matched.value ?? 0);
  const rawFee = matched.calcMode === "percent" ? round2((safeAmt * val) / 100) : round2(val);
  const safeFee = Math.max(0, rawFee);
  const agentSharePct = Math.min(100, Math.max(0, Number(matched.agentSharePct ?? 0)));

  if (matched.chargeKind === "surcharge") {
    const agentCommissionInr = round2((safeFee * agentSharePct) / 100);
    return {
      amountInr: safeAmt,
      chargeInr: safeFee,
      commissionInr: 0,
      agentCommissionInr,
      netDebitInr: round2(safeAmt + safeFee),
      matchedSlabId: matched.id,
      matchedSlabLabel: matched.label,
    };
  }

  // commission (credited to merchant on SUCCESS)
  const agentCommissionInr = round2((safeFee * agentSharePct) / 100);
  return {
    amountInr: safeAmt,
    chargeInr: 0,
    commissionInr: safeFee,
    agentCommissionInr,
    netDebitInr: safeAmt,
    matchedSlabId: matched.id,
    matchedSlabLabel: matched.label,
  };
}

export function resolveCodeCraftsContext(config: BankingProviderConfig): CodeCraftsClientContext {
  const apiKeyRes = config.apiKeyEncrypted ? decryptSecret(config.apiKeyEncrypted) : { ok: true as const, value: "" };
  const secretRes = config.webhookSecretEncrypted
    ? decryptSecret(config.webhookSecretEncrypted)
    : { ok: true as const, value: "" };

  return {
    baseUrl: (config.baseUrl || "https://partner.codecraftsdigisoft.com").replace(/\/+$/, ""),
    environment: config.environment === "live" ? "live" : "sandbox",
    apiKey: apiKeyRes.ok ? apiKeyRes.value.trim() : "",
    callbackBaseUrl: (config.callbackBaseUrl || "https://rasokart.com").replace(/\/+$/, ""),
    webhookSecret: secretRes.ok ? secretRes.value.trim() : "",
  };
}

export function buildCallbackUrl(
  ctx: CodeCraftsClientContext,
  channel: "recharge" | "aeps-payout",
): string | undefined {
  if (!ctx.callbackBaseUrl || !ctx.webhookSecret) return undefined;
  return `${ctx.callbackBaseUrl}/api/banking/webhooks/${channel}?token=${encodeURIComponent(ctx.webhookSecret)}`;
}

export function normalizeUpstreamStatus(
  rawStatus: unknown,
  httpStatus: number,
  parsedStatusFlag?: unknown,
): { status: "SUCCESS" | "PENDING" | "FAILED" | "REFUND" | "ERROR"; safeToRefund: boolean } {
  const s = String(rawStatus ?? "").trim().toUpperCase();
  if (s === "SUCCESS" || s === "SUCCESSFUL" || s === "COMPLETED") {
    return { status: "SUCCESS", safeToRefund: false };
  }
  if (s === "FAILED" || s === "FAILURE" || s === "REJECTED") {
    return { status: "FAILED", safeToRefund: true };
  }
  if (s === "REFUND" || s === "REFUNDED" || s === "REVERSED") {
    return { status: "REFUND", safeToRefund: true };
  }
  if (s === "PENDING" || s === "PROCESSING" || s === "INITIATED") {
    return { status: "PENDING", safeToRefund: false };
  }
  // No explicit transaction status returned:
  // - 5xx / 429 / 408 are indeterminate — NEVER settle as FAILED or refund automatically.
  if (httpStatus >= 500 || httpStatus === 429 || httpStatus === 408) {
    return { status: "ERROR", safeToRefund: false };
  }
  // - Definitive 4xx pre-execution rejections (e.g. 400/401/403/422) are safe to refund.
  if (httpStatus === 400 || httpStatus === 401 || httpStatus === 403 || httpStatus === 422) {
    return { status: "ERROR", safeToRefund: true };
  }
  // - HTTP 2xx with explicit status: false (e.g. validation rejection without data.status)
  if (httpStatus >= 200 && httpStatus < 300 && parsedStatusFlag === false) {
    return { status: "FAILED", safeToRefund: true };
  }
  return { status: "ERROR", safeToRefund: false };
}

async function callUpstreamJson<T>(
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
  const timer = setTimeout(() => controller.abort(), 25_000);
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
          "Access denied (403). Please ensure this server's static IPv4 is whitelisted and the service is active.",
        raw: parsed,
      };
    }

    const upstreamStatus = parsed?.data?.status;
    const okFlag = res.ok && parsed?.status !== false;
    const normalized = normalizeUpstreamStatus(upstreamStatus, res.status, parsed?.status);
    return {
      ok: okFlag,
      httpStatus: res.status,
      status: normalized.status,
      safeToRefund: normalized.safeToRefund,
      message: parsed?.message || parsed?.data?.message || (res.ok ? "OK" : `HTTP ${res.status}`),
      data: parsed?.data as T,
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
        ? "Upstream gateway timed out — please run status check before retrying."
        : `Upstream network error: ${err?.message ?? "unknown"}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callUpstreamForm<T>(
  ctx: CodeCraftsClientContext,
  path: string,
  fields: Record<string, string>,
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

  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && v !== null) form.append(k, String(v));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch(`${ctx.baseUrl}${path}`, {
      method: "POST",
      headers: {
        "X-API-KEY": ctx.apiKey,
        Accept: "application/json",
      },
      body: form,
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
          "Access denied (403). Please ensure this server's static IPv4 is whitelisted and BBPS is active.",
        raw: parsed,
      };
    }

    const upstreamStatus = parsed?.data?.status;
    const okFlag = res.ok && parsed?.status !== false;
    const normalized = normalizeUpstreamStatus(upstreamStatus, res.status, parsed?.status);
    return {
      ok: okFlag,
      httpStatus: res.status,
      status: normalized.status,
      safeToRefund: normalized.safeToRefund,
      message: parsed?.message || parsed?.data?.message || (res.ok ? "OK" : `HTTP ${res.status}`),
      data: parsed?.data as T,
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
        ? "Upstream gateway timed out — please run status check before retrying."
        : `Upstream network error: ${err?.message ?? "unknown"}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ── Sandbox Fixtures (used ONLY when environment === "sandbox") ──────────────

const SANDBOX_OPERATORS = [
  { id: 1, operator_name: "AIRTEL", type: "prepaid" },
  { id: 6, operator_name: "RELIANCE JIO", type: "prepaid" },
  { id: 4, operator_name: "VI (VODAFONE IDEA)", type: "prepaid" },
  { id: 5, operator_name: "BSNL TOPUP", type: "prepaid" },
  { id: 12, operator_name: "AIRTEL DIGITAL TV", type: "dth" },
  { id: 13, operator_name: "TATA PLAY", type: "dth" },
  { id: 14, operator_name: "DISH TV", type: "dth" },
  { id: 15, operator_name: "SUN DIRECT", type: "dth" },
  { id: 16, operator_name: "D2H", type: "dth" },
];

const SANDBOX_BBPS_CATEGORIES = [
  { cat_id: 1, category_name: "ELECTRICITY", icon: "electricity" },
  { cat_id: 2, category_name: "WATER", icon: "water" },
  { cat_id: 3, category_name: "GAS", icon: "gas" },
  { cat_id: 4, category_name: "FASTAG", icon: "fastag" },
  { cat_id: 5, category_name: "MOBILE POSTPAID", icon: "postpaid" },
  { cat_id: 6, category_name: "BROADBAND POSTPAID", icon: "broadband" },
  { cat_id: 7, category_name: "LOAN REPAYMENT", icon: "loan" },
  { cat_id: 8, category_name: "CREDIT CARD", icon: "creditcard" },
];

const SANDBOX_BBPS_BILLERS: Record<number, Array<{ id: number; name: string; opcode: string; fields: string[] }>> = {
  1: [
    { id: 103, name: "Tata Power Delhi Distribution", opcode: "213", fields: ["CUSTNO", "REFMOBILENO"] },
    { id: 104, name: "BSES Rajdhani Power Ltd", opcode: "214", fields: ["CUSTNO", "REFMOBILENO"] },
    { id: 105, name: "UPPCL Urban Electricity", opcode: "UPPCL", fields: ["CUSTNO", "REFMOBILENO"] },
    { id: 106, name: "JVVNL Jaipur Vidyut", opcode: "JVVNL", fields: ["CUSTNO", "REFMOBILENO"] },
  ],
  2: [{ id: 201, name: "Delhi Jal Board", opcode: "DJB", fields: ["CUSTNO", "REFMOBILENO"] }],
  3: [{ id: 301, name: "Indraprastha Gas Limited (IGL)", opcode: "IGL", fields: ["CUSTNO", "REFMOBILENO"] }],
  4: [
    { id: 401, name: "HDFC Bank FASTag", opcode: "HDFCFT", fields: ["CUSTNO", "REFMOBILENO"] },
    { id: 402, name: "ICICI Bank FASTag", opcode: "ICICIFT", fields: ["CUSTNO", "REFMOBILENO"] },
  ],
  5: [
    { id: 501, name: "Airtel Postpaid", opcode: "AIRPOST", fields: ["CUSTNO"] },
    { id: 502, name: "Jio Postpaid", opcode: "JIOPOST", fields: ["CUSTNO"] },
  ],
  6: [{ id: 601, name: "Airtel Xstream Fiber", opcode: "AIRBB", fields: ["CUSTNO"] }],
  7: [{ id: 701, name: "Bajaj Finance EMI", opcode: "BAJAJEMI", fields: ["CUSTNO", "REFMOBILENO"] }],
  8: [{ id: 801, name: "HDFC Bank Credit Card", opcode: "HDFCCC", fields: ["CUSTNO", "REFMOBILENO"] }],
};

const SANDBOX_PAYOUT_BANKS = [
  { code: "013", name: "HDFC Bank" },
  { code: "001", name: "Axis Bank" },
  { code: "016", name: "IDFC FIRST Bank" },
  { code: "002", name: "State Bank of India" },
  { code: "003", name: "ICICI Bank" },
  { code: "004", name: "Kotak Mahindra Bank" },
  { code: "005", name: "Punjab National Bank" },
  { code: "006", name: "Bank of Baroda" },
  { code: "007", name: "Canara Bank" },
  { code: "008", name: "Yes Bank" },
];

// ── Public API Methods ───────────────────────────────────────────────────────

export async function detectServerOutgoingIp(): Promise<{ ip: string | null; source: string }> {
  const sources: Array<{ url: string; parse: (txt: string) => string | null }> = [
    {
      url: "https://api.ipify.org?format=json",
      parse: (txt) => {
        const j = JSON.parse(txt);
        return typeof j?.ip === "string" ? j.ip.trim() : null;
      },
    },
    {
      url: "https://ifconfig.me/ip",
      parse: (txt) => txt.trim() || null,
    },
  ];
  for (const s of sources) {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(s.url, { signal: controller.signal });
      if (res.ok) {
        const ip = s.parse(await res.text());
        if (ip && /^[0-9a-fA-F:.]{7,45}$/.test(ip)) {
          return { ip, source: s.url };
        }
      }
    } catch {
      // fall through to next provider
    } finally {
      clearTimeout(t);
    }
  }
  return { ip: null, source: "unavailable" };
}

export async function testCodeCraftsConnection(ctx: CodeCraftsClientContext): Promise<{
  ok: boolean;
  environment: "sandbox" | "live";
  ipWhitelistBlocked?: boolean;
  message: string;
  operatorsCount?: number;
  categoriesCount?: number;
}> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      environment: "sandbox",
      message: "Sandbox simulator ready. Switch to Live mode after CodeCrafts whitelists your VPS IP and saves X-API-KEY.",
      operatorsCount: SANDBOX_OPERATORS.length,
      categoriesCount: SANDBOX_BBPS_CATEGORIES.length,
    };
  }
  const [ops, cats] = await Promise.all([
    callUpstreamJson<any[]>(ctx, "GET", "/api/v1/recharge/operators"),
    callUpstreamJson<any[]>(ctx, "GET", "/api/v1/bbps2/biller_categories"),
  ]);
  if (ops.ipWhitelistBlocked || cats.ipWhitelistBlocked) {
    return {
      ok: false,
      environment: "live",
      ipWhitelistBlocked: true,
      message: ops.message || cats.message,
    };
  }
  if (!ops.ok && !cats.ok) {
    return {
      ok: false,
      environment: "live",
      message: ops.message || cats.message || "Connection test failed.",
    };
  }
  return {
    ok: true,
    environment: "live",
    message: "Live CodeCrafts DigiSoft API connected successfully.",
    operatorsCount: Array.isArray(ops.data) ? ops.data.length : 0,
    categoriesCount: Array.isArray(cats.data) ? cats.data.length : 0,
  };
}

// ── Recharge API ─────────────────────────────────────────────────────────────

export async function getRechargeOperators(
  ctx: CodeCraftsClientContext,
): Promise<CodeCraftsResult<Array<{ id: number; operator_name: string; type: string }>>> {
  if (ctx.environment === "sandbox") {
    return { ok: true, httpStatus: 200, status: "SUCCESS" as const, message: "Sandbox operators", data: SANDBOX_OPERATORS };
  }
  return callUpstreamJson<Array<{ id: number; operator_name: string; type: string }>>(
    ctx,
    "GET",
    "/api/v1/recharge/operators",
  );
}

export async function fetchRechargeOperator(
  ctx: CodeCraftsClientContext,
  mobile: string,
): Promise<CodeCraftsResult<{ id: number; operator_name: string; circle: string; type: string }>> {
  if (ctx.environment === "sandbox") {
    const first = mobile.charAt(0);
    const detected =
      first === "9"
        ? { id: 1, operator_name: "AIRTEL", circle: "Delhi NCR", type: "prepaid" }
        : first === "8"
          ? { id: 6, operator_name: "RELIANCE JIO", circle: "Maharashtra", type: "prepaid" }
          : { id: 4, operator_name: "VI (VODAFONE IDEA)", circle: "Rajasthan", type: "prepaid" };
    return { ok: true, httpStatus: 200, status: "SUCCESS" as const, message: "Sandbox operator detected", data: detected };
  }
  return callUpstreamJson<{ id: number; operator_name: string; circle: string; type: string }>(
    ctx,
    "POST",
    "/api/v1/recharge/fetch_operator",
    { mobile },
  );
}

export async function fetchRechargePlans(
  ctx: CodeCraftsClientContext,
  operatorId: number,
  circle: string,
): Promise<CodeCraftsResult<Record<string, Array<{ rs: string; desc: string; validity: string; last_update?: string }>>>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS" as const,
      message: "Sandbox plans fetched",
      data: {
        UNLIMITED: [
          { rs: "299", desc: "Unlimited Calls + 1.5GB/day + 100 SMS/day", validity: "28 days", last_update: "2026-12-06" },
          { rs: "349", desc: "Unlimited 5G + 2GB/day + 100 SMS/day", validity: "28 days", last_update: "2026-12-06" },
          { rs: "666", desc: "Unlimited Calls + 1.5GB/day + 100 SMS/day", validity: "77 days", last_update: "2026-12-06" },
          { rs: "859", desc: "Unlimited 5G + 2GB/day + 100 SMS/day", validity: "84 days", last_update: "2026-12-06" },
        ],
        DATA: [
          { rs: "19", desc: "1GB High Speed Data Add-on", validity: "1 day", last_update: "2026-12-06" },
          { rs: "49", desc: "Unlimited Data Pack (FUP 20GB)", validity: "1 day", last_update: "2026-12-06" },
          { rs: "148", desc: "10GB Data + OTT Bundle", validity: "28 days", last_update: "2026-12-06" },
        ],
        TOPUP: [
          { rs: "10", desc: "Talktime Rs. 7.47", validity: "N/A", last_update: "2026-12-06" },
          { rs: "100", desc: "Talktime Rs. 81.75", validity: "N/A", last_update: "2026-12-06" },
        ],
      },
    };
  }
  return callUpstreamJson<Record<string, Array<{ rs: string; desc: string; validity: string; last_update?: string }>>>(
    ctx,
    "POST",
    "/api/v1/recharge/fetch_plans",
    { operator: operatorId, circle },
  );
}

export async function executeRecharge(
  ctx: CodeCraftsClientContext,
  input: { mobile: string; amount: number; operatorCode: string; txnId: string },
): Promise<
  CodeCraftsResult<{
    status: string;
    txn_id: string;
    operator_txn_id?: string | null;
    message?: string;
    mobile?: string;
    amount?: number;
    operator?: string;
  }>
> {
  if (ctx.environment === "sandbox") {
    const simulatedFail = input.mobile.endsWith("0000");
    return {
      ok: !simulatedFail,
      httpStatus: 200,
      status: simulatedFail ? ("FAILED" as const) : ("SUCCESS" as const),
      message: simulatedFail ? "Sandbox simulated operator rejection" : "Sandbox Recharge Successful",
      data: {
        status: simulatedFail ? "FAILED" : "SUCCESS",
        txn_id: input.txnId,
        operator_txn_id: simulatedFail ? null : `SBXRCH${Date.now().toString().slice(-8)}`,
        mobile: input.mobile,
        amount: input.amount,
      },
    };
  }
  const callbackUrl = buildCallbackUrl(ctx, "recharge");
  return callUpstreamJson<{
    status: string;
    txn_id: string;
    operator_txn_id?: string | null;
    message?: string;
    mobile?: string;
    amount?: number;
    operator?: string;
  }>(ctx, "POST", "/api/v1/recharge/do_recharge", {
    mobile: input.mobile,
    amount: input.amount,
    operator_code: String(input.operatorCode),
    txn_id: input.txnId,
    ...(callbackUrl ? { callback_url: callbackUrl } : {}),
  });
}

export async function checkRechargeStatus(
  ctx: CodeCraftsClientContext,
  txnId: string,
): Promise<
  CodeCraftsResult<{
    status: string;
    txn_id: string;
    operator_txn_id?: string | null;
    message?: string;
  }>
> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS" as const,
      message: "Sandbox status confirmed",
      data: { status: "SUCCESS", txn_id: txnId, operator_txn_id: `SBXRCH${txnId.slice(-6)}` },
    };
  }
  return callUpstreamJson<{
    status: string;
    txn_id: string;
    operator_txn_id?: string | null;
    message?: string;
  }>(ctx, "POST", "/api/v1/recharge/status_check", { txn_id: txnId });
}

// ── BBPS API (multipart/form-data on POST) ───────────────────────────────────

export async function getBbpsCategories(
  ctx: CodeCraftsClientContext,
): Promise<CodeCraftsResult<Array<{ cat_id: number; category_name: string; icon?: string | null }>>> {
  if (ctx.environment === "sandbox") {
    return { ok: true, httpStatus: 200, status: "SUCCESS" as const, message: "Sandbox BBPS categories", data: SANDBOX_BBPS_CATEGORIES };
  }
  return callUpstreamJson<Array<{ cat_id: number; category_name: string; icon?: string | null }>>(
    ctx,
    "GET",
    "/api/v1/bbps2/biller_categories",
  );
}

export async function getBbpsBillersByCategory(
  ctx: CodeCraftsClientContext,
  catId: number,
): Promise<CodeCraftsResult<Array<Record<string, unknown>>>> {
  if (ctx.environment === "sandbox") {
    const list = SANDBOX_BBPS_BILLERS[catId] ?? [];
    return { ok: true, httpStatus: 200, status: "SUCCESS" as const, message: "Sandbox billers", data: list };
  }
  return callUpstreamForm<Array<Record<string, unknown>>>(ctx, "/api/v1/bbps2/billers_by_catid", {
    catid: String(catId),
  });
}

export async function viewBbpsBill(
  ctx: CodeCraftsClientContext,
  input: { serviceId: string; opcode: string; orderId: string; customerFields: Record<string, string> },
): Promise<CodeCraftsResult<Record<string, unknown>>> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS" as const,
      message: "Sandbox bill fetched",
      data: {
        consumer_name: "SANDBOX CONSUMER",
        bill_amount: "1250.00",
        due_date: new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10),
        bill_number: `INV${Date.now().toString().slice(-6)}`,
      },
    };
  }
  return callUpstreamForm<Record<string, unknown>>(ctx, "/api/v1/bbps2/viewbill", {
    ...input.customerFields,
    service_id: input.serviceId,
    opcode: input.opcode,
    orderid: input.orderId,
    AMT: "0",
  });
}

export async function payBbpsBill(
  ctx: CodeCraftsClientContext,
  input: {
    orderId: string;
    serviceId: string;
    opcode: string;
    amount: number;
    serviceType?: string;
    customerFields: Record<string, string>;
  },
): Promise<CodeCraftsResult<{ TRNID?: string; OPRID?: string | null; status?: string }>> {
  if (ctx.environment === "sandbox") {
    const cust = Object.values(input.customerFields).join("");
    const simulatedFail = cust.endsWith("0000");
    return {
      ok: !simulatedFail,
      httpStatus: 200,
      status: simulatedFail ? ("FAILED" as const) : ("SUCCESS" as const),
      message: simulatedFail ? "Sandbox simulated biller failure" : "Sandbox Bill Paid Successfully",
      data: {
        TRNID: `SBXTRN${Date.now().toString().slice(-7)}`,
        OPRID: simulatedFail ? null : `BBPS${Date.now().toString().slice(-8)}`,
        status: simulatedFail ? "FAILED" : "SUCCESS",
      },
    };
  }
  return callUpstreamForm<{ TRNID?: string; OPRID?: string; status?: string }>(ctx, "/api/v1/bbps2/paybill", {
    ...input.customerFields,
    orderid: input.orderId,
    service_id: input.serviceId,
    opcode: input.opcode,
    AMT: fmt2(input.amount),
    ...(input.serviceType ? { service_type: input.serviceType } : {}),
  });
}

export async function checkBbpsStatus(
  ctx: CodeCraftsClientContext,
  orderId: string,
): Promise<
  CodeCraftsResult<{
    orderid: string;
    opcode?: string;
    amount?: string;
    status: string;
    trnid?: string;
    bbps_ref?: string;
  }>
> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS" as const,
      message: "Sandbox BBPS status confirmed",
      data: { orderid: orderId, status: "SUCCESS", trnid: `SBXTRN${orderId.slice(-6)}`, bbps_ref: `BBPS${orderId.slice(-6)}` },
    };
  }
  return callUpstreamForm<{
    orderid: string;
    opcode?: string;
    amount?: string;
    status: string;
    trnid?: string;
    bbps_ref?: string;
  }>(ctx, "/api/v1/bbps2/status", { orderid: orderId });
}

// ── AEPS Payout / Settlement API ─────────────────────────────────────────────

export async function getAepsPayoutBanks(
  ctx: CodeCraftsClientContext,
): Promise<CodeCraftsResult<Array<{ code: string; name: string }>>> {
  if (ctx.environment === "sandbox") {
    return { ok: true, httpStatus: 200, status: "SUCCESS" as const, message: "Sandbox banks", data: SANDBOX_PAYOUT_BANKS };
  }
  const res = await callUpstreamJson<Array<{ code: string; name: string }>>(ctx, "GET", "/api/v1/aeps/bank_list");
  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) {
    // Per CodeCrafts docs: Bank List is optional; fallback to common Indian banks if unavailable
    return { ok: true, httpStatus: 200, status: "SUCCESS" as const, message: "Default bank list", data: SANDBOX_PAYOUT_BANKS };
  }
  return res;
}

export async function executeAepsPayout(
  ctx: CodeCraftsClientContext,
  input: {
    txnId: string;
    benIFSC: string;
    benAccount: string;
    benName: string;
    amount: number;
    benMobile: string;
    bankName: string;
    dmtMode: 1 | 2 | 3;
    accountType?: "saving" | "current";
  },
): Promise<
  CodeCraftsResult<{
    txn_id: string;
    status: string;
    amount?: number;
    operator_id?: string | null;
    vendor_id?: string | null;
  }>
> {
  if (ctx.environment === "sandbox") {
    const simulatedFail = input.benAccount.endsWith("0000");
    return {
      ok: !simulatedFail,
      httpStatus: 200,
      status: simulatedFail ? ("FAILED" as const) : ("SUCCESS" as const),
      message: simulatedFail ? "Sandbox simulated bank rejection" : "Sandbox Settlement Completed",
      data: {
        txn_id: input.txnId,
        status: simulatedFail ? "FAILED" : "SUCCESS",
        amount: input.amount,
        operator_id: simulatedFail ? null : `UTR${Date.now().toString().slice(-10)}`,
        vendor_id: `SBXSET${Date.now().toString().slice(-8)}`,
      },
    };
  }
  const callbackUrl = buildCallbackUrl(ctx, "aeps-payout");
  return callUpstreamJson<{
    txn_id: string;
    status: string;
    amount?: number;
    operator_id?: string | null;
    vendor_id?: string | null;
  }>(ctx, "POST", "/api/v1/aeps/do_settlement", {
    txn_id: input.txnId,
    benIFSC: input.benIFSC.trim().toUpperCase(),
    benAccount: input.benAccount.trim(),
    benName: input.benName.trim(),
    amount: round2(input.amount),
    benMobile: input.benMobile.trim(),
    bankName: input.bankName.trim(),
    dmtMode: input.dmtMode,
    accountType: input.accountType ?? "saving",
    ...(callbackUrl ? { callback_url: callbackUrl } : {}),
  });
}

export async function checkAepsPayoutStatus(
  ctx: CodeCraftsClientContext,
  txnId: string,
): Promise<
  CodeCraftsResult<{
    txn_id: string;
    status: string;
    amount?: number;
    operator_id?: string | null;
    vendor_id?: string | null;
  }>
> {
  if (ctx.environment === "sandbox") {
    return {
      ok: true,
      httpStatus: 200,
      status: "SUCCESS" as const,
      message: "Sandbox payout status confirmed",
      data: {
        txn_id: txnId,
        status: "SUCCESS",
        operator_id: `UTR${txnId.slice(-8)}`,
        vendor_id: `SBXSET${txnId.slice(-6)}`,
      },
    };
  }
  return callUpstreamJson<{
    txn_id: string;
    status: string;
    amount?: number;
    operator_id?: string | null;
    vendor_id?: string | null;
  }>(ctx, "POST", "/api/v1/aeps/status_check", { txn_id: txnId });
}
