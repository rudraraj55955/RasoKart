/**
 * Pure financial validation & escrow state-machine helpers for
 * RasoKart P2P Merchant-to-Merchant Transfers & Escrow Holds.
 */

import crypto from "node:crypto";

export type P2pMode = "instant" | "escrow";
export type P2pStatus = "completed" | "held" | "released" | "refunded" | "disputed";
export type EscrowAction = "release" | "refund" | "dispute";
export type EscrowActor = "sender" | "recipient" | "admin";

export const P2P_MIN_AMOUNT = 1;
export const P2P_MAX_AMOUNT = 1_000_000; // ₹10,00,000 per single P2P/Escrow transfer

export interface ValidateTransferInput {
  mode: string;
  senderMerchantId: number;
  recipientMerchantId: number;
  senderStatus: string;
  recipientStatus: string;
  amount: number;
  senderAvailableBalance: number;
}

export type TransferValidationResult =
  | { ok: true; mode: P2pMode; amount: number; feeAmount: number; netAmount: number }
  | { ok: false; statusCode: number; error: string };

export function roundInr(value: number): number {
  return Math.round(value * 100) / 100;
}

export function validateP2pTransferRequest(input: ValidateTransferInput): TransferValidationResult {
  if (input.mode !== "instant" && input.mode !== "escrow") {
    return { ok: false, statusCode: 400, error: "mode must be 'instant' or 'escrow'" };
  }
  if (!Number.isInteger(input.recipientMerchantId) || input.recipientMerchantId <= 0) {
    return { ok: false, statusCode: 400, error: "Valid recipient merchant is required" };
  }
  if (input.senderMerchantId === input.recipientMerchantId) {
    return { ok: false, statusCode: 400, error: "Cannot transfer funds to your own merchant account" };
  }
  if (input.senderStatus !== "approved") {
    return { ok: false, statusCode: 403, error: "Your merchant account must be approved to initiate P2P transfers" };
  }
  if (input.recipientStatus !== "approved") {
    return { ok: false, statusCode: 400, error: "Recipient merchant is not active/approved" };
  }
  if (!Number.isFinite(input.amount) || input.amount < P2P_MIN_AMOUNT) {
    return { ok: false, statusCode: 400, error: `Minimum transfer amount is ₹${P2P_MIN_AMOUNT}` };
  }
  if (input.amount > P2P_MAX_AMOUNT) {
    return { ok: false, statusCode: 400, error: `Maximum single transfer amount is ₹${P2P_MAX_AMOUNT.toLocaleString("en-IN")}` };
  }
  const amount = roundInr(input.amount);
  if (roundInr(input.senderAvailableBalance) < amount) {
    return { ok: false, statusCode: 400, error: "Insufficient available wallet balance" };
  }

  return {
    ok: true,
    mode: input.mode,
    amount,
    feeAmount: 0,
    netAmount: amount,
  };
}

export type EscrowTransitionResult =
  | { ok: true; nextStatus: P2pStatus }
  | { ok: false; statusCode: number; error: string };

/**
 * Enforces strict escrow state transitions so terminal escrows can never be
 * double-released or double-refunded, and disputed escrows can only be
 * settled by an Admin / Super Admin.
 */
export function validateEscrowTransition(
  mode: string,
  currentStatus: string,
  action: EscrowAction,
  actor: EscrowActor,
): EscrowTransitionResult {
  if (mode !== "escrow") {
    return { ok: false, statusCode: 400, error: "This transfer is an instant P2P transfer, not an escrow hold" };
  }

  if (currentStatus === "released" || currentStatus === "refunded" || currentStatus === "completed") {
    return { ok: false, statusCode: 409, error: `Escrow is already finalized (${currentStatus})` };
  }

  if (action === "dispute") {
    if (currentStatus !== "held") {
      return { ok: false, statusCode: 409, error: `Only held escrows can be disputed (current: ${currentStatus})` };
    }
    if (actor !== "sender" && actor !== "recipient") {
      return { ok: false, statusCode: 403, error: "Only the sender or recipient can raise a dispute" };
    }
    return { ok: true, nextStatus: "disputed" };
  }

  if (action === "release") {
    if (currentStatus === "held") {
      if (actor !== "sender" && actor !== "admin") {
        return { ok: false, statusCode: 403, error: "Only the sender or an admin can release held escrow funds" };
      }
      return { ok: true, nextStatus: "released" };
    }
    if (currentStatus === "disputed") {
      if (actor !== "admin") {
        return { ok: false, statusCode: 403, error: "Disputed escrows can only be resolved by an admin" };
      }
      return { ok: true, nextStatus: "released" };
    }
  }

  if (action === "refund") {
    if (currentStatus === "held") {
      if (actor !== "recipient" && actor !== "admin") {
        return { ok: false, statusCode: 403, error: "Only the recipient or an admin can refund a held escrow" };
      }
      return { ok: true, nextStatus: "refunded" };
    }
    if (currentStatus === "disputed") {
      if (actor !== "admin") {
        return { ok: false, statusCode: 403, error: "Disputed escrows can only be resolved by an admin" };
      }
      return { ok: true, nextStatus: "refunded" };
    }
  }

  return { ok: false, statusCode: 400, error: `Unsupported transition ${currentStatus} -> ${action}` };
}

export function generateP2pReferenceCode(mode: P2pMode, now: Date = new Date()): string {
  const prefix = mode === "escrow" ? "ESC" : "P2P";
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

export function maskRecipientEmail(email: string | null | undefined): string | null {
  if (!email || !email.includes("@")) return null;
  const [local, domain] = email.split("@");
  if (!local || !domain) return null;
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}
