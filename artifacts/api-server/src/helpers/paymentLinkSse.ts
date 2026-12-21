/**
 * Pure Server-Sent Events (SSE) helpers for real-time public checkout updates.
 */

export const SSE_POLL_INTERVAL_MS = 2_000;
export const SSE_HEARTBEAT_MS = 15_000;
export const SSE_MAX_DURATION_MS = 5 * 60 * 1_000; // 5 minutes hard ceiling

export interface CheckoutSsePayload {
  slug: string;
  txnId?: number;
  status: string;
  linkStatus: string;
  amount: string | null;
  utr: string | null;
  updatedAt: string | null;
}

const TERMINAL_TXN_STATUSES = new Set(["success", "rejected", "failed"]);
const TERMINAL_LINK_STATUSES = new Set(["completed", "expired", "inactive"]);

export function isTerminalCheckoutState(
  txnStatus: string | null | undefined,
  linkStatus: string | null | undefined,
): boolean {
  if (txnStatus && TERMINAL_TXN_STATUSES.has(txnStatus)) return true;
  if (!txnStatus && linkStatus && TERMINAL_LINK_STATUSES.has(linkStatus)) return true;
  return false;
}

export function formatSseEvent(eventName: string, data: unknown): string {
  const safeName = eventName.replace(/[\r\n]/g, "");
  return `event: ${safeName}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function buildStatusFingerprint(payload: CheckoutSsePayload): string {
  return [
    payload.txnId ?? "",
    payload.status,
    payload.linkStatus,
    payload.amount ?? "",
    payload.utr ?? "",
    payload.updatedAt ?? "",
  ].join("|");
}
