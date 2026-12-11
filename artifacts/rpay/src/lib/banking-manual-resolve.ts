/**
 * Pure frontend helpers for Super Admin's Manual Banking Resolution Dialog.
 * Kept pure so Cancel-safety, eligibility, and bank-confirmation gates are
 * directly unit-tested in `@workspace/rpay`.
 */

export interface ManualResolveDraft {
  txnId: string;
  targetStatus: "SUCCESS" | "FAILED";
  bankConfirmed: boolean;
  bankRrn: string;
  reason: string;
  isPending: boolean;
}

export interface ManualResolvePayload {
  txnId: string;
  targetStatus: "SUCCESS" | "FAILED";
  bankConfirmed: true;
  bankRrn?: string;
  reason?: string;
}

export function isEligibleForManualResolveUi(serviceType: string, subType?: string | null): boolean {
  if (serviceType === "dmt") return true;
  if (serviceType === "aeps" && subType === "cw") return true;
  return false;
}

export function canSubmitManualResolve(draft: ManualResolveDraft | null): boolean {
  if (!draft || draft.isPending || !draft.bankConfirmed) return false;
  if (draft.targetStatus === "SUCCESS") {
    return draft.bankRrn.trim().length >= 6;
  }
  return draft.reason.trim().length >= 8;
}

export function buildManualResolvePayload(
  draft: ManualResolveDraft | null,
): ManualResolvePayload | null {
  if (!draft || !canSubmitManualResolve(draft)) return null;
  return {
    txnId: draft.txnId,
    targetStatus: draft.targetStatus,
    bankConfirmed: true,
    bankRrn: draft.bankRrn.trim() || undefined,
    reason: draft.reason.trim() || undefined,
  };
}

export function handleManualResolveDialogAction(
  action: "cancel" | "confirm",
  draft: ManualResolveDraft | null,
  callbacks: {
    onMutate: (payload: ManualResolvePayload) => void;
    onCloseAndReset: () => void;
  },
): boolean {
  if (action === "cancel") {
    if (!draft?.isPending) {
      callbacks.onCloseAndReset();
    }
    return false;
  }

  const payload = buildManualResolvePayload(draft);
  if (!payload) return false;
  callbacks.onMutate(payload);
  return true;
}
