/**
 * Fail-closed validation guard for Super Admin manual resolution of PENDING
 * banking transactions (especially DMT transfers and AEPS Cash Withdrawals,
 * which lack an upstream automated status_check endpoint).
 *
 * Ensures a pending transaction can NEVER be marked SUCCESS (crediting AEPS CW)
 * or FAILED/REFUNDED (refunding DMT debit) without explicit bank/provider
 * verification proof recorded for the audit trail.
 */

export interface ManualBankingResolveInput {
  targetStatus: unknown;
  bankConfirmed: unknown;
  bankRrn: unknown;
  reason: unknown;
}

export type ManualBankingResolveValidation =
  | {
      ok: true;
      targetStatus: "SUCCESS" | "FAILED";
      bankConfirmed: true;
      bankRrn: string | undefined;
      reason: string;
    }
  | {
      ok: false;
      error: string;
    };

export function validateManualBankingResolution(
  input: ManualBankingResolveInput,
): ManualBankingResolveValidation {
  const targetStatus = String(input.targetStatus ?? "").trim().toUpperCase();
  if (targetStatus !== "SUCCESS" && targetStatus !== "FAILED") {
    return { ok: false, error: "targetStatus must be SUCCESS or FAILED" };
  }

  if (input.bankConfirmed !== true) {
    return {
      ok: false,
      error:
        "Explicit bank/provider confirmation (bankConfirmed: true) is required before resolving a pending transaction.",
    };
  }

  const bankRrn = typeof input.bankRrn === "string" ? input.bankRrn.trim().slice(0, 64) : "";
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 240) : "";

  if (targetStatus === "SUCCESS") {
    if (bankRrn.length < 6) {
      return {
        ok: false,
        error:
          "Verified Bank RRN / UTR (minimum 6 characters) is required before marking a pending transaction SUCCESS.",
      };
    }
    return {
      ok: true,
      targetStatus: "SUCCESS",
      bankConfirmed: true,
      bankRrn,
      reason: reason || `Verified bank confirmation (RRN: ${bankRrn})`,
    };
  }

  if (reason.length < 8) {
    return {
      ok: false,
      error:
        "Bank failure / reversal confirmation note (minimum 8 characters) is required before marking a pending transaction FAILED/REFUNDED.",
    };
  }

  return {
    ok: true,
    targetStatus: "FAILED",
    bankConfirmed: true,
    bankRrn: bankRrn || undefined,
    reason,
  };
}
