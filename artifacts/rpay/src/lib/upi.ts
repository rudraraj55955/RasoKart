/**
 * UPI payment address helpers for virtual accounts.
 *
 * UPI VPA (Virtual Payment Address) format for bank virtual accounts:
 *   {accountNumber}@{bankHandle}
 *
 * where bankHandle is the bank's NPCI-registered UPI PSP handle
 * (e.g. "hdfc", "icici", "sbi", "axisbank").
 * It is derived from the first 4 characters of the IFSC code via a
 * well-known mapping — NOT the full IFSC (which is a routing code,
 * not a UPI handle).
 *
 * UPI deep-link format:
 *   upi://pay?pa=<VPA>&pn=<payeeName>&cu=INR
 */

const IFSC_TO_UPI_HANDLE: Record<string, string> = {
  HDFC: "hdfc",
  ICIC: "icici",
  SBIN: "sbi",
  UTIB: "axisbank",
  KKBK: "kotak",
  YESB: "yesbank",
  IDFB: "idfcbank",
  PUNB: "pnb",
  BARB: "barodampay",
  CNRB: "canarabank",
  UBIN: "unionbank",
  IDIB: "indianbank",
  BKID: "boi",
  CORP: "corporationbank",
  RATN: "rblbank",
  FDRL: "federalbank",
  KARB: "kbl",
  SIBL: "southindian",
  KVBL: "kvb",
  TMBL: "tmb",
  DLXB: "dlxb",
  MAHB: "mahb",
  ALLA: "allahabadbank",
  VIJB: "vijayabank",
  DENA: "denabank",
  ORBC: "pnb",
};

export function getBankHandle(ifsc: string): string {
  const prefix = ifsc.substring(0, 4).toUpperCase();
  return IFSC_TO_UPI_HANDLE[prefix] ?? prefix.toLowerCase();
}

export function buildUpiId(accountNumber: string, ifsc: string): string {
  return `${accountNumber}@${getBankHandle(ifsc)}`;
}

export function buildUpiUrl(
  accountNumber: string,
  ifsc: string,
  accountHolder: string,
): string {
  const pa = encodeURIComponent(buildUpiId(accountNumber, ifsc));
  const pn = encodeURIComponent(accountHolder);
  return `upi://pay?pa=${pa}&pn=${pn}&cu=INR`;
}

export interface StaticUpiPayloadInput {
  upiId: string;
  amount?: string | number | null;
  payeeName?: string | null;
  note?: string | null;
  txnRef?: string | null;
}

export function buildStaticUpiPayload(input: StaticUpiPayloadInput): string | null {
  const pa = input.upiId?.trim();
  if (!pa || !pa.includes("@")) return null;

  const params = new URLSearchParams();
  params.set("pa", pa);
  if (input.payeeName?.trim()) params.set("pn", input.payeeName.trim());

  if (input.amount != null && String(input.amount).trim() !== "") {
    const num = Number(input.amount);
    if (Number.isFinite(num) && num > 0) {
      params.set("am", num.toFixed(2).replace(/\.00$/, ""));
    }
  }
  if (input.note?.trim()) params.set("tn", input.note.trim().slice(0, 80));
  if (input.txnRef?.trim()) params.set("tr", input.txnRef.trim().slice(0, 35));
  params.set("cu", "INR");

  return `upi://pay?${params.toString()}`;
}

export interface ParsedUpiParams {
  pa: string;
  pn?: string;
  am?: string;
  cu: string;
  tn?: string;
  tr?: string;
  mc?: string;
  queryString: string;
}

/**
 * Safely parses a `upi://pay?...` URI and strips any non-UPI schemes to prevent
 * XSS or unsafe protocol injection when rendering deep-link buttons.
 */
export function parseUpiPayload(rawPayload: string | null | undefined): ParsedUpiParams | null {
  if (!rawPayload) return null;
  const trimmed = rawPayload.trim();
  if (!/^upi:\/\/pay\?/i.test(trimmed)) return null;

  const qIdx = trimmed.indexOf("?");
  if (qIdx < 0) return null;
  const rawQuery = trimmed.slice(qIdx + 1);
  const sp = new URLSearchParams(rawQuery);
  const pa = sp.get("pa")?.trim();
  if (!pa || !pa.includes("@")) return null;

  const safeParams = new URLSearchParams();
  safeParams.set("pa", pa);
  const pn = sp.get("pn")?.trim();
  if (pn) safeParams.set("pn", pn);
  const am = sp.get("am")?.trim();
  if (am && Number.isFinite(Number(am)) && Number(am) > 0) safeParams.set("am", am);
  const cu = sp.get("cu")?.trim() || "INR";
  safeParams.set("cu", cu);
  const tn = sp.get("tn")?.trim();
  if (tn) safeParams.set("tn", tn);
  const tr = sp.get("tr")?.trim();
  if (tr) safeParams.set("tr", tr);
  const mc = sp.get("mc")?.trim();
  if (mc) safeParams.set("mc", mc);

  return {
    pa,
    pn: pn || undefined,
    am: safeParams.get("am") || undefined,
    cu,
    tn: tn || undefined,
    tr: tr || undefined,
    mc: mc || undefined,
    queryString: safeParams.toString(),
  };
}

export interface UpiAppIntent {
  id: "gpay" | "phonepe" | "paytm" | "bhim" | "generic";
  name: string;
  shortLabel: string;
  href: string;
  accentHex: string;
}

/**
 * Generates NPCI-compatible one-tap deep-link intents for India's major UPI apps
 * (Google Pay, PhonePe, Paytm, BHIM) plus the universal `upi://pay` fallback.
 */
export function buildUpiAppIntents(rawPayload: string | null | undefined): UpiAppIntent[] {
  const parsed = parseUpiPayload(rawPayload);
  if (!parsed) return [];
  const q = parsed.queryString;
  return [
    {
      id: "gpay",
      name: "Google Pay",
      shortLabel: "GPay",
      href: `tez://upi/pay?${q}`,
      accentHex: "#4285F4",
    },
    {
      id: "phonepe",
      name: "PhonePe",
      shortLabel: "PhonePe",
      href: `phonepe://pay?${q}`,
      accentHex: "#5F259F",
    },
    {
      id: "paytm",
      name: "Paytm",
      shortLabel: "Paytm",
      href: `paytmmp://pay?${q}`,
      accentHex: "#00BAF2",
    },
    {
      id: "bhim",
      name: "BHIM UPI",
      shortLabel: "BHIM",
      href: `bhim://pay?${q}`,
      accentHex: "#00897B",
    },
    {
      id: "generic",
      name: "Any UPI App",
      shortLabel: "Other UPI",
      href: `upi://pay?${q}`,
      accentHex: "#06B6D4",
    },
  ];
}

export interface CountdownState {
  expired: boolean;
  label: string;
  urgent: boolean;
}

export function formatCheckoutCountdown(
  expiresAtIso: string | null | undefined,
  nowMs: number = Date.now(),
): CountdownState | null {
  if (!expiresAtIso) return null;
  const targetMs = new Date(expiresAtIso).getTime();
  if (!Number.isFinite(targetMs)) return null;

  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  if (diffSec <= 0) {
    return { expired: true, label: "Expired", urgent: true };
  }

  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;

  if (days > 0) {
    return { expired: false, label: `${days}d ${hours}h left`, urgent: false };
  }
  if (hours > 0) {
    return { expired: false, label: `${hours}h ${mins}m left`, urgent: false };
  }
  return {
    expired: false,
    label: `${mins}m ${String(secs).padStart(2, "0")}s left`,
    urgent: diffSec <= 300,
  };
}
