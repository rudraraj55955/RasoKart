/**
 * Fail-closed validation & execution guard for Super Admin manual resolution
 * of PENDING banking transactions.
 *
 * Strict policy:
 * 1. ONLY `dmt` and `aeps` Cash Withdrawal (`subType === "cw"`) are eligible
 *    for manual resolution (all other services have automated upstream
 *    status_check / reconcile APIs).
 * 2. Requires explicit `bankConfirmed === true` plus verified Bank RRN / UTR
 *    (for SUCCESS) or bank failure/reversal confirmation note (for FAILED).
 * 3. Rejects non-PENDING transactions (`409 Conflict`) so replaying the same
 *    manual resolution NEVER creates a duplicate credit or duplicate refund.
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

export function isManualResolveEligibleService(
  serviceType: unknown,
  subType: unknown,
): boolean {
  const svc = String(serviceType ?? "").trim().toLowerCase();
  const sub = String(subType ?? "").trim().toLowerCase();
  if (svc === "dmt") return true;
  if (svc === "aeps" && sub === "cw") return true;
  return false;
}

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

export interface ManualResolveTxnSnapshot {
  id: number;
  txnId: string;
  serviceType: string;
  subType: string;
  environment: string;
  status: string;
}

export interface ManualResolveDeps<TSettled extends { status: string }> {
  findByTxnId: (txnId: string) => Promise<ManualResolveTxnSnapshot | null>;
  settleAepsCashWithdrawal: (params: {
    txnId: string;
    targetStatus: "SUCCESS" | "FAILED";
    providerRefId?: string;
    statusMessage: string;
  }) => Promise<TSettled | null>;
  settleDmt: (params: {
    txnId: string;
    targetStatus: "SUCCESS" | "FAILED";
    providerRefId?: string;
    statusMessage: string;
  }) => Promise<TSettled | null>;
  writeAuditLog: (entry: {
    targetId: number;
    details: Record<string, unknown>;
  }) => Promise<void>;
}

export type ManualResolveExecutionResult<TSettled> =
  | { ok: true; statusCode: 200; message: string; transaction: TSettled | null }
  | { ok: false; statusCode: 400 | 404 | 409; error: string };

/**
 * Shared server-side manual resolution orchestrator used by
 * `POST /api/banking/admin/transactions/:txnId/manual-resolve`.
 */
export async function executeManualBankingResolution<TSettled extends { status: string }>(
  txnId: string,
  body: ManualBankingResolveInput,
  deps: ManualResolveDeps<TSettled>,
): Promise<ManualResolveExecutionResult<TSettled>> {
  const validation = validateManualBankingResolution(body);
  if (!validation.ok) {
    return { ok: false, statusCode: 400, error: validation.error };
  }

  const existing = await deps.findByTxnId(txnId);
  if (!existing) {
    return { ok: false, statusCode: 404, error: "Transaction not found" };
  }

  if (!isManualResolveEligibleService(existing.serviceType, existing.subType)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Manual resolution is restricted to DMT and AEPS Cash Withdrawal transactions (received ${existing.serviceType}/${existing.subType}). Use automated reconcile instead.`,
    };
  }

  if (existing.status !== "PENDING") {
    return {
      ok: false,
      statusCode: 409,
      error: `Transaction is already finalized (${existing.status})`,
    };
  }

  const { targetStatus, bankRrn, reason } = validation;
  const settled =
    existing.serviceType === "aeps" && existing.subType === "cw"
      ? await deps.settleAepsCashWithdrawal({
          txnId: existing.txnId,
          targetStatus,
          providerRefId: bankRrn,
          statusMessage: reason,
        })
      : await deps.settleDmt({
          txnId: existing.txnId,
          targetStatus,
          providerRefId: bankRrn,
          statusMessage: reason,
        });

  if (!settled || settled.status === "PENDING") {
    return {
      ok: false,
      statusCode: 409,
      error: "Transaction was already finalized concurrently; no duplicate settlement applied.",
    };
  }

  await deps.writeAuditLog({
    targetId: existing.id,
    details: {
      txnId: existing.txnId,
      environment: existing.environment,
      serviceType: existing.serviceType,
      subType: existing.subType,
      targetStatus,
      bankConfirmed: true,
      bankRrn,
      reason,
    },
  });

  return {
    ok: true,
    statusCode: 200,
    message: `Transaction marked ${settled.status}`,
    transaction: settled,
  };
}
