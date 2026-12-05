import { and, eq, lt, sql } from "drizzle-orm";
import {
  db,
  bankingProviderConfigTable,
  bankingTransactionsTable,
  merchantWalletsTable,
  merchantsTable,
  walletLedgerTable,
  type BankingTransaction,
} from "@workspace/db";
import { logger } from "../lib/logger";
import {
  checkAepsPayoutStatus,
  checkBbpsStatus,
  checkRechargeStatus,
  fmt2,
  resolveCodeCraftsContext,
  round2,
} from "./codecraftsClient";

function num(v: string | number | null | undefined): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Atomically debits merchant available wallet and creates a PENDING banking transaction
 * inside a single DB transaction using `FOR UPDATE` row locking.
 */
export async function reserveMerchantWalletAndCreateBankingTxn(input: {
  txnId: string;
  idempotencyKey?: string | null;
  merchantId: number;
  agentId?: number | null;
  serviceType: "recharge" | "bbps" | "aeps_payout" | "dmt" | "aeps";
  subType: string;
  environment: "sandbox" | "live";
  amountInr: number;
  chargeInr: number;
  commissionInr: number;
  agentCommissionInr: number;
  netDebitInr: number;
  recipientIdentifier: string;
  operatorName: string;
  operatorCode: string;
  requestMetaJson: Record<string, unknown>;
  dailyLimitInr: number;
  singleTxnLimitInr: number;
}): Promise<
  | { ok: true; txn: BankingTransaction; deduplicated: boolean }
  | { ok: false; statusCode: number; error: string }
> {
  if (input.amountInr > input.singleTxnLimitInr) {
    return {
      ok: false,
      statusCode: 400,
      error: `Transaction amount ₹${fmt2(input.amountInr)} exceeds your single transaction limit of ₹${fmt2(input.singleTxnLimitInr)}.`,
    };
  }

  return db.transaction(async (tx) => {
    // 1. Idempotency check if key provided
    if (input.idempotencyKey) {
      const [existing] = await tx
        .select()
        .from(bankingTransactionsTable)
        .where(
          and(
            eq(bankingTransactionsTable.merchantId, input.merchantId),
            eq(bankingTransactionsTable.idempotencyKey, input.idempotencyKey),
          ),
        )
        .limit(1);
      if (existing) {
        return { ok: true as const, txn: existing, deduplicated: true };
      }
    }

    // 2. Ensure wallet row exists and acquire FOR UPDATE row lock
    await tx.insert(merchantWalletsTable).values({ merchantId: input.merchantId }).onConflictDoNothing();
    const walletRows = await tx.execute(
      sql`SELECT id, available_balance, pending_balance FROM merchant_wallets WHERE merchant_id = ${input.merchantId} FOR UPDATE`,
    );
    const w = (walletRows.rows?.[0] ?? null) as
      | { id: number; available_balance: string; pending_balance: string }
      | null;
    if (!w) {
      return { ok: false as const, statusCode: 404, error: "Merchant wallet not found." };
    }

    // 3. Enforce merchant daily banking volume limit (excluding FAILED / REFUNDED)
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const dailyRows = await tx.execute(
      sql`SELECT COALESCE(SUM(amount_inr), 0) AS total_today
          FROM banking_transactions
          WHERE merchant_id = ${input.merchantId}
            AND status IN ('PENDING', 'SUCCESS')
            AND created_at >= ${startOfDay}`,
    );
    const usedToday = num((dailyRows.rows?.[0] as any)?.total_today);
    if (round2(usedToday + input.amountInr) > input.dailyLimitInr) {
      return {
        ok: false as const,
        statusCode: 400,
        error: `Daily limit of ₹${fmt2(input.dailyLimitInr)} exceeded (used today: ₹${fmt2(usedToday)}).`,
      };
    }

    // 4. Verify sufficient available balance
    const availBefore = num(w.available_balance);
    const pendingBefore = num(w.pending_balance);
    if (availBefore < input.netDebitInr) {
      return {
        ok: false as const,
        statusCode: 400,
        error: `Insufficient wallet balance. Available: ₹${fmt2(availBefore)}, Required: ₹${fmt2(input.netDebitInr)}.`,
      };
    }

    const availAfter = round2(availBefore - input.netDebitInr);

    // 5. Insert banking transaction row
    const [created] = await tx
      .insert(bankingTransactionsTable)
      .values({
        txnId: input.txnId,
        idempotencyKey: input.idempotencyKey ?? null,
        merchantId: input.merchantId,
        agentId: input.agentId ?? null,
        serviceType: input.serviceType,
        subType: input.subType,
        environment: input.environment,
        amountInr: fmt2(input.amountInr),
        chargeInr: fmt2(input.chargeInr),
        commissionInr: fmt2(input.commissionInr),
        agentCommissionInr: fmt2(input.agentCommissionInr),
        netDebitInr: fmt2(input.netDebitInr),
        recipientIdentifier: input.recipientIdentifier,
        operatorName: input.operatorName,
        operatorCode: input.operatorCode,
        status: "PENDING",
        statusMessage: "Initiated",
        requestMetaJson: input.requestMetaJson,
        walletDebited: true,
        walletRefunded: false,
        commissionCredited: false,
      })
      .returning();

    // 6. Debit merchant wallet + mirror merchants.balance + append wallet ledger
    await tx
      .update(merchantWalletsTable)
      .set({
        availableBalance: fmt2(availAfter),
        totalPayout: sql`total_payout + ${fmt2(input.amountInr)}::numeric`,
        totalCharges: sql`total_charges + ${fmt2(input.chargeInr)}::numeric`,
      })
      .where(eq(merchantWalletsTable.merchantId, input.merchantId));

    await tx
      .update(merchantsTable)
      .set({ balance: fmt2(availAfter) })
      .where(eq(merchantsTable.id, input.merchantId));

    await tx.insert(walletLedgerTable).values({
      merchantId: input.merchantId,
      txnType: "banking_debit",
      bucket: "available",
      amount: fmt2(-input.netDebitInr),
      availableBefore: fmt2(availBefore),
      availableAfter: fmt2(availAfter),
      pendingBefore: fmt2(pendingBefore),
      pendingAfter: fmt2(pendingBefore),
      referenceType: "banking_transaction",
      referenceId: created.id,
      description: `RasoKart ${input.serviceType.toUpperCase()} (${input.operatorName}) — ${input.txnId}`,
    });

    return { ok: true as const, txn: created, deduplicated: false };
  });
}

/**
 * Atomically transitions a PENDING banking transaction to SUCCESS or FAILED/REFUNDED:
 * - On SUCCESS: credits merchant commission (if > 0 and not yet credited).
 * - On FAILED / REFUND: refunds netDebitInr back to merchant available balance (if debited and not yet refunded).
 * - Strictly idempotent under FOR UPDATE locks.
 */
export async function settleBankingTransactionStatus(input: {
  txnId: string;
  targetStatus: "SUCCESS" | "PENDING" | "FAILED" | "REFUND";
  providerRefId?: string | null;
  providerVendorId?: string | null;
  statusMessage?: string | null;
  providerResponseJson?: unknown;
}): Promise<BankingTransaction | null> {
  return db.transaction(async (tx) => {
    const lockedRows = await tx.execute(
      sql`SELECT id, txn_id, merchant_id, service_type, operator_name, status,
                 net_debit_inr, commission_inr, wallet_debited, wallet_refunded, commission_credited
          FROM banking_transactions
          WHERE txn_id = ${input.txnId}
          FOR UPDATE`,
    );
    const row = (lockedRows.rows?.[0] ?? null) as
      | {
          id: number;
          txn_id: string;
          merchant_id: number;
          service_type: string;
          operator_name: string;
          status: string;
          net_debit_inr: string;
          commission_inr: string;
          wallet_debited: boolean;
          wallet_refunded: boolean;
          commission_credited: boolean;
        }
      | null;
    if (!row) return null;

    // Never overwrite an already-finalized transaction
    if (row.status === "SUCCESS" || row.status === "FAILED" || row.status === "REFUNDED") {
      const [existing] = await tx
        .select()
        .from(bankingTransactionsTable)
        .where(eq(bankingTransactionsTable.id, row.id))
        .limit(1);
      return existing ?? null;
    }

    if (input.targetStatus === "PENDING") {
      const [updated] = await tx
        .update(bankingTransactionsTable)
        .set({
          ...(input.providerRefId ? { providerRefId: input.providerRefId } : {}),
          ...(input.providerVendorId ? { providerVendorId: input.providerVendorId } : {}),
          ...(input.statusMessage ? { statusMessage: input.statusMessage } : {}),
          ...(input.providerResponseJson !== undefined ? { providerResponseJson: input.providerResponseJson } : {}),
        })
        .where(eq(bankingTransactionsTable.id, row.id))
        .returning();
      return updated ?? null;
    }

    // Lock merchant wallet before crediting commission or issuing refund
    await tx.insert(merchantWalletsTable).values({ merchantId: row.merchant_id }).onConflictDoNothing();
    const walletRows = await tx.execute(
      sql`SELECT available_balance, pending_balance FROM merchant_wallets WHERE merchant_id = ${row.merchant_id} FOR UPDATE`,
    );
    const w = (walletRows.rows?.[0] ?? null) as { available_balance: string; pending_balance: string } | null;
    const availBefore = num(w?.available_balance);
    const pendingBefore = num(w?.pending_balance);

    if (input.targetStatus === "SUCCESS") {
      const commission = num(row.commission_inr);
      let creditedNow = false;
      if (commission > 0 && !row.commission_credited) {
        const availAfter = round2(availBefore + commission);
        await tx
          .update(merchantWalletsTable)
          .set({ availableBalance: fmt2(availAfter) })
          .where(eq(merchantWalletsTable.merchantId, row.merchant_id));
        await tx
          .update(merchantsTable)
          .set({ balance: fmt2(availAfter) })
          .where(eq(merchantsTable.id, row.merchant_id));
        await tx.insert(walletLedgerTable).values({
          merchantId: row.merchant_id,
          txnType: "banking_commission",
          bucket: "available",
          amount: fmt2(commission),
          availableBefore: fmt2(availBefore),
          availableAfter: fmt2(availAfter),
          pendingBefore: fmt2(pendingBefore),
          pendingAfter: fmt2(pendingBefore),
          referenceType: "banking_transaction",
          referenceId: row.id,
          description: `Commission for ${row.service_type.toUpperCase()} (${row.operator_name}) — ${row.txn_id}`,
        });
        creditedNow = true;
      }

      const [updated] = await tx
        .update(bankingTransactionsTable)
        .set({
          status: "SUCCESS",
          providerRefId: input.providerRefId ?? undefined,
          providerVendorId: input.providerVendorId ?? undefined,
          statusMessage: input.statusMessage ?? "Completed",
          ...(input.providerResponseJson !== undefined ? { providerResponseJson: input.providerResponseJson } : {}),
          commissionCredited: row.commission_credited || creditedNow,
          reconciledAt: new Date(),
        })
        .where(eq(bankingTransactionsTable.id, row.id))
        .returning();
      return updated ?? null;
    }

    // FAILED or REFUND -> atomic wallet refund
    const refundAmt = num(row.net_debit_inr);
    let refundedNow = false;
    if (row.wallet_debited && !row.wallet_refunded && refundAmt > 0) {
      const availAfter = round2(availBefore + refundAmt);
      await tx
        .update(merchantWalletsTable)
        .set({
          availableBalance: fmt2(availAfter),
          totalRefunds: sql`total_refunds + ${fmt2(refundAmt)}::numeric`,
        })
        .where(eq(merchantWalletsTable.merchantId, row.merchant_id));
      await tx
        .update(merchantsTable)
        .set({ balance: fmt2(availAfter) })
        .where(eq(merchantsTable.id, row.merchant_id));
      await tx.insert(walletLedgerTable).values({
        merchantId: row.merchant_id,
        txnType: "banking_refund",
        bucket: "available",
        amount: fmt2(refundAmt),
        availableBefore: fmt2(availBefore),
        availableAfter: fmt2(availAfter),
        pendingBefore: fmt2(pendingBefore),
        pendingAfter: fmt2(pendingBefore),
        referenceType: "banking_transaction",
        referenceId: row.id,
        description: `Auto-refund for failed ${row.service_type.toUpperCase()} — ${row.txn_id}`,
      });
      refundedNow = true;
    }

    const [updated] = await tx
      .update(bankingTransactionsTable)
      .set({
        status: refundedNow || row.wallet_refunded ? "REFUNDED" : "FAILED",
        providerRefId: input.providerRefId ?? undefined,
        providerVendorId: input.providerVendorId ?? undefined,
        statusMessage: input.statusMessage ?? "Transaction failed — amount refunded",
        ...(input.providerResponseJson !== undefined ? { providerResponseJson: input.providerResponseJson } : {}),
        walletRefunded: row.wallet_refunded || refundedNow,
        reconciledAt: new Date(),
      })
      .where(eq(bankingTransactionsTable.id, row.id))
      .returning();
    return updated ?? null;
  });
}

/**
 * Authoritatively checks upstream status for a single transaction and settles it.
 */
export async function reconcileSingleBankingTransaction(txnId: string): Promise<{
  ok: boolean;
  txn: BankingTransaction | null;
  message: string;
}> {
  const [txn] = await db
    .select()
    .from(bankingTransactionsTable)
    .where(eq(bankingTransactionsTable.txnId, txnId))
    .limit(1);
  if (!txn) return { ok: false, txn: null, message: "Transaction not found" };

  if (txn.status === "SUCCESS" || txn.status === "FAILED" || txn.status === "REFUNDED") {
    return { ok: true, txn, message: `Already finalized (${txn.status})` };
  }

  const [cfg] = await db
    .select()
    .from(bankingProviderConfigTable)
    .where(eq(bankingProviderConfigTable.singletonKey, "default"))
    .limit(1);
  if (!cfg) return { ok: false, txn, message: "Banking provider configuration not found" };

  const ctx = resolveCodeCraftsContext(cfg);
  // Respect the environment the transaction was created in
  if (txn.environment !== ctx.environment) {
    return {
      ok: false,
      txn,
      message: `Cannot reconcile ${txn.environment} transaction while provider is in ${ctx.environment} mode.`,
    };
  }

  if (txn.serviceType === "recharge") {
    const res = await checkRechargeStatus(ctx, txn.txnId);
    if (res.status === "ERROR") {
      return { ok: false, txn, message: res.message };
    }
    const settled = await settleBankingTransactionStatus({
      txnId: txn.txnId,
      targetStatus: res.status,
      providerRefId: res.data?.operator_txn_id ?? undefined,
      statusMessage: res.message,
      providerResponseJson: res.raw ?? res.data,
    });
    return { ok: true, txn: settled, message: res.message };
  }

  if (txn.serviceType === "bbps") {
    const res = await checkBbpsStatus(ctx, txn.txnId);
    if (res.status === "ERROR") {
      return { ok: false, txn, message: res.message };
    }
    const settled = await settleBankingTransactionStatus({
      txnId: txn.txnId,
      targetStatus: res.status,
      providerRefId: res.data?.bbps_ref ?? undefined,
      providerVendorId: res.data?.trnid ?? undefined,
      statusMessage: res.message,
      providerResponseJson: res.raw ?? res.data,
    });
    return { ok: true, txn: settled, message: res.message };
  }

  if (txn.serviceType === "aeps_payout") {
    const res = await checkAepsPayoutStatus(ctx, txn.txnId);
    if (res.status === "ERROR") {
      return { ok: false, txn, message: res.message };
    }
    const settled = await settleBankingTransactionStatus({
      txnId: txn.txnId,
      targetStatus: res.status,
      providerRefId: res.data?.operator_id ?? undefined,
      providerVendorId: res.data?.vendor_id ?? undefined,
      statusMessage: res.message,
      providerResponseJson: res.raw ?? res.data,
    });
    return { ok: true, txn: settled, message: res.message };
  }

  return { ok: false, txn, message: `Status reconciliation not yet enabled for ${txn.serviceType}` };
}

let reconcilerTimer: ReturnType<typeof setInterval> | null = null;

export async function runPendingBankingReconcileSweep(): Promise<number> {
  const cutoff = new Date(Date.now() - 20_000);
  const pending = await db
    .select({ txnId: bankingTransactionsTable.txnId })
    .from(bankingTransactionsTable)
    .where(and(eq(bankingTransactionsTable.status, "PENDING"), lt(bankingTransactionsTable.createdAt, cutoff)))
    .limit(20);

  let settledCount = 0;
  for (const p of pending) {
    try {
      const r = await reconcileSingleBankingTransaction(p.txnId);
      if (r.ok && r.txn && r.txn.status !== "PENDING") settledCount++;
    } catch (err) {
      logger.warn({ err, txnId: p.txnId }, "banking_reconcile_item_failed");
    }
  }
  return settledCount;
}

export function startBankingReconcilerScheduler(): void {
  if (reconcilerTimer) return;
  reconcilerTimer = setInterval(() => {
    runPendingBankingReconcileSweep().catch((err) => {
      logger.warn({ err }, "banking_reconcile_sweep_failed");
    });
  }, 120_000);
  reconcilerTimer.unref?.();
}
