export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export interface IfscLookupResult {
  valid: boolean;
  ifsc: string;
  bank?: string;
  branch?: string;
  city?: string;
  state?: string;
  address?: string;
  imps?: boolean;
  neft?: boolean;
  rtgs?: boolean;
  upi?: boolean;
  error?: string;
}

export function normalizeIfsc(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (cleaned.length === 11 && cleaned[4] === "O") {
    return `${cleaned.slice(0, 4)}0${cleaned.slice(5)}`;
  }
  return cleaned;
}

export function isValidIfsc(raw: string | null | undefined): boolean {
  return IFSC_REGEX.test(normalizeIfsc(raw));
}

export function mapRazorpayIfscPayload(ifsc: string, payload: Record<string, unknown>): IfscLookupResult {
  return {
    valid: true,
    ifsc: String(payload["IFSC"] ?? ifsc).toUpperCase(),
    bank: typeof payload["BANK"] === "string" ? payload["BANK"] : undefined,
    branch: typeof payload["BRANCH"] === "string" ? payload["BRANCH"] : undefined,
    city: typeof payload["CITY"] === "string" ? payload["CITY"] : undefined,
    state: typeof payload["STATE"] === "string" ? payload["STATE"] : undefined,
    address: typeof payload["ADDRESS"] === "string" ? payload["ADDRESS"] : undefined,
    imps: Boolean(payload["IMPS"]),
    neft: Boolean(payload["NEFT"]),
    rtgs: Boolean(payload["RTGS"]),
    upi: Boolean(payload["UPI"]),
  };
}

export function extractJsonFromVisionText(rawText: string): Record<string, string | null> | null {
  const trimmed = (rawText ?? "").trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, string | null> = {};
    for (const key of ["beneficiaryName", "accountNumber", "ifsc", "bankName", "upiId", "mobile", "amount", "rawText"]) {
      const val = (parsed as Record<string, unknown>)[key];
      if (typeof val === "string" && val.trim()) {
        out[key] = val.trim();
      } else if (typeof val === "number" && Number.isFinite(val)) {
        out[key] = String(val);
      } else {
        out[key] = null;
      }
    }
    if (out["ifsc"]) {
      out["ifsc"] = normalizeIfsc(out["ifsc"]);
    }
    return out;
  } catch {
    return null;
  }
}
