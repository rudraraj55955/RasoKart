export interface StatusCountRow {
  status: string | null;
  cnt: number | string;
}

export interface PaymentLinkAccountSummary {
  totalLinks: number;
  activeLinks: number;
  inactiveLinks: number;
  completedLinks: number;
  expiredLinks: number;
  pendingVerificationLinks: number;
  /** Strictly confirmed successful payments (`transactions.status = 'success'`) across the entire account */
  successfulPayments: number;
  /** Pending or pending_verification payment attempts across the entire account */
  pendingPayments: number;
  /** Failed/rejected payment attempts across the entire account */
  failedPayments: number;
  /** All transaction attempts across every status */
  totalAttempts: number;
}

export interface LinkPaymentBreakdown {
  successfulPaymentCount: number;
  pendingPaymentCount: number;
  failedPaymentCount: number;
  totalAttemptsCount: number;
}

function toCount(val: number | string | null | undefined): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

/**
 * Aggregates account-wide payment link counts and separates confirmed successful
 * payments from pending/failed attempts.
 */
export function buildPaymentLinkSummary(
  linkStatusRows: StatusCountRow[],
  txnStatusRows: StatusCountRow[],
): PaymentLinkAccountSummary {
  const summary: PaymentLinkAccountSummary = {
    totalLinks: 0,
    activeLinks: 0,
    inactiveLinks: 0,
    completedLinks: 0,
    expiredLinks: 0,
    pendingVerificationLinks: 0,
    successfulPayments: 0,
    pendingPayments: 0,
    failedPayments: 0,
    totalAttempts: 0,
  };

  for (const row of linkStatusRows) {
    const cnt = toCount(row.cnt);
    summary.totalLinks += cnt;
    const status = (row.status ?? "").toLowerCase();
    if (status === "active") summary.activeLinks += cnt;
    else if (status === "inactive") summary.inactiveLinks += cnt;
    else if (status === "completed") summary.completedLinks += cnt;
    else if (status === "expired") summary.expiredLinks += cnt;
    else if (status === "pending_verification") summary.pendingVerificationLinks += cnt;
  }

  for (const row of txnStatusRows) {
    const cnt = toCount(row.cnt);
    summary.totalAttempts += cnt;
    const status = (row.status ?? "").toLowerCase();
    if (status === "success" || status === "completed" || status === "paid") {
      summary.successfulPayments += cnt;
    } else if (status === "pending" || status === "pending_verification" || status === "initiated") {
      summary.pendingPayments += cnt;
    } else if (status === "failed" || status === "rejected" || status === "expired" || status === "cancelled") {
      summary.failedPayments += cnt;
    }
  }

  return summary;
}

export function normalizeLinkPaymentBreakdown(input: {
  successful?: number | string | null;
  pending?: number | string | null;
  failed?: number | string | null;
  total?: number | string | null;
}): LinkPaymentBreakdown {
  const successfulPaymentCount = toCount(input.successful);
  const pendingPaymentCount = toCount(input.pending);
  const failedPaymentCount = toCount(input.failed);
  const sum = successfulPaymentCount + pendingPaymentCount + failedPaymentCount;
  const totalAttemptsCount = Math.max(toCount(input.total), sum);
  return {
    successfulPaymentCount,
    pendingPaymentCount,
    failedPaymentCount,
    totalAttemptsCount,
  };
}
