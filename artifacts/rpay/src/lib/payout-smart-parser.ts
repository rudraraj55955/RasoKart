export interface ParsedPayoutDetails {
  beneficiaryName?: string;
  accountNumber?: string;
  ifsc?: string;
  bankName?: string;
  upiId?: string;
  mobile?: string;
  amount?: string;
  remark?: string;
  suggestedMode?: "UPI" | "IMPS";
  matchedFields: string[];
}

const IFSC_STRICT_RE = /\b([A-Z]{4}[0O][A-Z0-9]{6})\b/i;
const UPI_ID_RE = /\b([a-zA-Z0-9][a-zA-Z0-9._-]{1,64}@[a-zA-Z][a-zA-Z0-9.-]{1,32})\b/;
const EMAIL_DOMAIN_TLDS = new Set([
  "com", "in", "org", "net", "co", "io", "ai", "edu", "gov", "biz", "info", "me", "dev", "app", "xyz",
]);

function isLikelyEmail(handle: string): boolean {
  const parts = handle.toLowerCase().split("@");
  if (parts.length !== 2) return false;
  const domain = parts[1]!;
  if (!domain.includes(".")) return false;
  const tld = domain.split(".").pop() ?? "";
  return EMAIL_DOMAIN_TLDS.has(tld);
}

export function normalizeIfscCode(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (cleaned.length === 11 && cleaned[4] === "O") {
    return `${cleaned.slice(0, 4)}0${cleaned.slice(5)}`;
  }
  return cleaned;
}

function cleanNameCandidate(raw: string): string | undefined {
  const cleaned = raw
    .replace(/^[\s:.\-–—|]+|[\s:.\-–—|]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 2 || cleaned.length > 80) return undefined;
  if (/^\d+$/.test(cleaned)) return undefined;
  return cleaned;
}

function parseUpiUri(raw: string): ParsedPayoutDetails | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/upi:\/\/pay\?[^\s]+/i);
  if (!match) return null;
  try {
    const url = new URL(match[0]);
    const pa = url.searchParams.get("pa")?.trim();
    const pn = url.searchParams.get("pn")?.trim();
    const am = url.searchParams.get("am")?.trim();
    const tn = url.searchParams.get("tn")?.trim();
    const res: ParsedPayoutDetails = { matchedFields: [] };
    if (pa && UPI_ID_RE.test(pa)) {
      res.upiId = pa;
      res.matchedFields.push("UPI ID");
    }
    if (pn) {
      const name = cleanNameCandidate(pn);
      if (name) {
        res.beneficiaryName = name;
        res.matchedFields.push("Name");
      }
    }
    if (am && !isNaN(Number(am)) && Number(am) > 0) {
      res.amount = String(Number(am));
      res.matchedFields.push("Amount");
    }
    if (tn) {
      res.remark = tn.slice(0, 120);
      res.matchedFields.push("Remark");
    }
    if (res.upiId) res.suggestedMode = "UPI";
    return res.matchedFields.length > 0 ? res : null;
  } catch {
    return null;
  }
}

/**
 * Extracts Indian bank account, IFSC, UPI ID, beneficiary name, mobile number,
 * amount, and remark from free-form pasted text (WhatsApp messages, SMS, emails,
 * single-line strings, or UPI QR links).
 */
export function parseSmartPayoutText(rawInput: string | null | undefined): ParsedPayoutDetails {
  const raw = (rawInput ?? "").trim();
  if (!raw) return { matchedFields: [] };

  const upiUriParsed = parseUpiUri(raw);
  if (upiUriParsed) return upiUriParsed;

  const result: ParsedPayoutDetails = { matchedFields: [] };
  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  // 1. Extract IFSC (labeled or anywhere)
  const ifscMatch = raw.match(IFSC_STRICT_RE);
  if (ifscMatch) {
    const normalized = normalizeIfscCode(ifscMatch[1]);
    if (/^[A-Z]{4}0[A-Z0-9]{6}$/.test(normalized)) {
      result.ifsc = normalized;
      result.matchedFields.push("IFSC");
    }
  }

  // 2. Extract UPI ID (skip regular emails like foo@gmail.com)
  for (const token of raw.split(/[\s,;()]+/)) {
    const cleanTok = token.replace(/^['"<]+|['">.,;]+$/g, "");
    const m = cleanTok.match(UPI_ID_RE);
    if (m && !isLikelyEmail(m[1]!)) {
      result.upiId = m[1]!;
      result.matchedFields.push("UPI ID");
      break;
    }
  }

  // 3. Extract labeled fields line by line
  for (const line of lines) {
    const acctLabeled = line.match(
      /^(?:a\/?c|acc(?:ount)?(?:\s*(?:no|num|number))?|bank\s*a\/?c)\s*[:=\-#]?\s*([0-9][0-9\s\-]{7,22}[0-9])\b/i,
    );
    if (acctLabeled && !result.accountNumber) {
      const digits = acctLabeled[1]!.replace(/\D/g, "");
      if (digits.length >= 9 && digits.length <= 18) {
        result.accountNumber = digits;
        result.matchedFields.push("Account No");
      }
      continue;
    }

    const mobLabeled = line.match(
      /^(?:mob(?:ile)?|phone|ph|contact|whatsapp|tel)(?:\s*(?:no|num|number))?\s*[:=\-#]?\s*(?:\+?91[\s\-]?)?([6-9]\d{9})\b/i,
    );
    if (mobLabeled && !result.mobile) {
      result.mobile = mobLabeled[1]!;
      result.matchedFields.push("Mobile");
      continue;
    }

    const nameLabeled = line.match(
      /^(?:name|beneficiary(?:\s*name)?|account\s*holder(?:\s*name)?|holder(?:\s*name)?|a\/?c\s*holder|pay\s*to|party(?:\s*name)?)\s*[:=\-]\s*(.+)$/i,
    );
    if (nameLabeled && !result.beneficiaryName) {
      const cand = cleanNameCandidate(nameLabeled[1]!);
      if (cand) {
        result.beneficiaryName = cand;
        result.matchedFields.push("Name");
      }
      continue;
    }

    const bankLabeled = line.match(/^bank(?:\s*name)?\s*[:=\-]\s*(.+)$/i);
    if (bankLabeled && !result.bankName) {
      const cand = cleanNameCandidate(bankLabeled[1]!);
      if (cand) {
        result.bankName = cand;
        result.matchedFields.push("Bank");
      }
      continue;
    }

    const amtLabeled = line.match(
      /^(?:amount|amt|rs\.?|inr|₹|pay)\s*[:=\-]?\s*(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)\b/i,
    );
    if (amtLabeled && !result.amount) {
      const num = Number(amtLabeled[1]!.replace(/,/g, ""));
      if (!isNaN(num) && num > 0 && num <= 100_000_000) {
        result.amount = String(num);
        result.matchedFields.push("Amount");
      }
      continue;
    }

    const remarkLabeled = line.match(/^(?:remark|remarks|note|notes|ref|purpose)\s*[:=\-]\s*(.+)$/i);
    if (remarkLabeled && !result.remark) {
      result.remark = remarkLabeled[1]!.trim().slice(0, 120);
      result.matchedFields.push("Remark");
    }
  }

  // 4. Fallback extraction from unlabeled tokens (single-line dumps like "Rajkumar 50100428910234 HDFC0001234 9876543210")
  const textWithoutIfsc = result.ifsc ? raw.replace(new RegExp(result.ifsc, "gi"), " ") : raw;
  const digitCandidates: string[] = [];
  for (const m of textWithoutIfsc.matchAll(/(?:\+?91[\s\-]?)?\b(\d[\d\s\-]{7,20}\d)\b/g)) {
    const digits = m[1]!.replace(/\D/g, "");
    if (digits.length >= 9 && digits.length <= 18) {
      digitCandidates.push(digits);
    }
  }

  // Separate Indian mobile numbers vs longer account numbers
  if (!result.accountNumber) {
    const nonMobileAcct = digitCandidates.find(d => d !== result.mobile && (d.length !== 10 || !/^[6-9]/.test(d)));
    if (nonMobileAcct) {
      result.accountNumber = nonMobileAcct;
      result.matchedFields.push("Account No");
    } else {
      const remaining = digitCandidates.filter(d => d !== result.mobile);
      if (remaining.length >= 2) {
        result.accountNumber = remaining[0]!;
        result.matchedFields.push("Account No");
      } else if (remaining.length === 1 && result.ifsc) {
        // 10-digit account number accompanied by an IFSC
        result.accountNumber = remaining[0]!;
        result.matchedFields.push("Account No");
      }
    }
  }

  if (!result.mobile) {
    const mobCand = digitCandidates.find(d => d !== result.accountNumber && d.length === 10 && /^[6-9]/.test(d));
    if (mobCand) {
      result.mobile = mobCand;
      result.matchedFields.push("Mobile");
    }
  }

  // Inline currency amount fallback (e.g. "₹25,000" or "Rs 1500")
  if (!result.amount) {
    const currencyMatch = raw.match(/(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.\d{1,2})?)\b/i);
    if (currencyMatch) {
      const num = Number(currencyMatch[1]!.replace(/,/g, ""));
      if (!isNaN(num) && num > 0 && num <= 100_000_000) {
        result.amount = String(num);
        result.matchedFields.push("Amount");
      }
    }
  }

  // Fallback beneficiary name from leftover plain alphabetic line / prefix
  if (!result.beneficiaryName) {
    for (const line of lines) {
      if (
        IFSC_STRICT_RE.test(line) ||
        UPI_ID_RE.test(line) ||
        /\d{6,}/.test(line) ||
        /^(?:ifsc|bank|a\/?c|acc|mob|phone|amount|amt|upi|remark)/i.test(line)
      ) {
        continue;
      }
      if (/^[a-zA-Z][a-zA-Z.\s&'-]{2,60}$/.test(line)) {
        result.beneficiaryName = cleanNameCandidate(line);
        if (result.beneficiaryName) {
          result.matchedFields.push("Name");
          break;
        }
      }
    }
  }

  if (!result.beneficiaryName && lines.length === 1) {
    // Try leading words before first number / IFSC / UPI on a single-line paste
    const leading = raw.split(/\d{5,}|[A-Z]{4}[0O][A-Z0-9]{6}|[a-zA-Z0-9._-]+@[a-zA-Z]+/i)[0]?.trim() ?? "";
    if (/^[a-zA-Z][a-zA-Z.\s&'-]{2,50}$/.test(leading)) {
      result.beneficiaryName = cleanNameCandidate(leading);
      if (result.beneficiaryName) result.matchedFields.push("Name");
    }
  }

  // Suggested mode
  if (result.accountNumber && result.ifsc) {
    result.suggestedMode = "IMPS";
  } else if (result.upiId) {
    result.suggestedMode = "UPI";
  }

  return result;
}

export interface DuplicatePayoutCandidate {
  id: number;
  transferId?: string | null;
  accountNumber?: string | null;
  upiId?: string | null;
  amount: string | number;
  status: string;
  createdAt: string;
}

/**
 * Checks whether a recent non-failed payout in the last `windowMs` (default 10 min)
 * matches the exact same destination (accountNumber or upiId) and amount.
 */
export function findRecentDuplicatePayout(
  recentRows: DuplicatePayoutCandidate[],
  target: { accountNumber?: string; upiId?: string; amount: number },
  nowMs = Date.now(),
  windowMs = 10 * 60 * 1000,
): { row: DuplicatePayoutCandidate; ageMinutes: number } | null {
  if (!Number.isFinite(target.amount) || target.amount <= 0) return null;
  const normAcct = (target.accountNumber ?? "").replace(/\D/g, "");
  const normUpi = (target.upiId ?? "").trim().toLowerCase();
  if (!normAcct && !normUpi) return null;

  for (const row of recentRows) {
    const st = (row.status ?? "").toUpperCase();
    if (st === "FAILED" || st === "REVERSED" || st === "REJECTED") continue;

    const createdMs = new Date(row.createdAt).getTime();
    if (isNaN(createdMs)) continue;
    const diffMs = nowMs - createdMs;
    if (diffMs < 0 || diffMs > windowMs) continue;

    const rowAmt = Number(row.amount);
    if (Math.abs(rowAmt - target.amount) > 0.01) continue;

    const rowAcct = (row.accountNumber ?? "").replace(/\D/g, "");
    const rowUpi = (row.upiId ?? "").trim().toLowerCase();

    const destMatch =
      (normAcct && rowAcct && normAcct === rowAcct) ||
      (normUpi && rowUpi && normUpi === rowUpi);

    if (destMatch) {
      return { row, ageMinutes: Math.max(1, Math.round(diffMs / 60_000)) };
    }
  }
  return null;
}
