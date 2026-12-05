import { Router, type IRouter, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, auditLogsTable, bankingProviderConfigTable, bankingTransactionsTable } from "@workspace/db";
import { decryptSecret } from "../helpers/cryptoUtils";
import { reconcileSingleBankingTransaction } from "../services/bankingSettlement";
import { logger } from "../lib/logger";

const router: IRouter = Router();

function safeTokenMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Zero-trust callback handler for CodeCrafts Recharge & AEPS Payout webhooks:
 * 1. Verifies per-installation webhook secret token using constant-time comparison.
 * 2. Requires live environment for live transactions.
 * 3. NEVER trusts callback status query/body directly — calls authoritative upstream
 *    status_check via reconcileSingleBankingTransaction() before settling wallet.
 */
async function handleBankingCallback(
  req: Request,
  res: Response,
  expectedService: "recharge" | "aeps_payout",
) {
  try {
    const token = String(req.query["token"] ?? req.headers["x-webhook-token"] ?? "").trim();
    const [cfg] = await db
      .select()
      .from(bankingProviderConfigTable)
      .where(eq(bankingProviderConfigTable.singletonKey, "default"))
      .limit(1);

    if (!cfg || !cfg.webhookSecretEncrypted) {
      res.status(401).json({ status: false, message: "Webhook secret not configured" });
      return;
    }
    const dec = decryptSecret(cfg.webhookSecretEncrypted);
    if (!dec.ok || !safeTokenMatch(token, dec.value.trim())) {
      res.status(401).json({ status: false, message: "Invalid webhook token" });
      return;
    }

    if (cfg.environment !== "live") {
      res.status(409).json({ status: false, message: "Callbacks are only accepted in live mode" });
      return;
    }

    const txnId = String(
      req.query["txn_id"] ??
        (req.body && typeof req.body === "object" ? (req.body as any).txn_id : "") ??
        "",
    ).trim();

    if (!txnId || !/^[A-Za-z0-9_-]{6,50}$/.test(txnId)) {
      res.status(400).json({ status: false, message: "Invalid txn_id" });
      return;
    }

    const [txn] = await db
      .select()
      .from(bankingTransactionsTable)
      .where(eq(bankingTransactionsTable.txnId, txnId))
      .limit(1);

    if (!txn || txn.serviceType !== expectedService || txn.environment !== "live") {
      res.status(404).json({ status: false, message: "Matching live transaction not found" });
      return;
    }

    // Authoritative upstream status verification before any wallet mutation
    const result = await reconcileSingleBankingTransaction(txnId);

    await db.insert(auditLogsTable).values({
      adminId: 0,
      adminEmail: `webhook:banking_${expectedService}`,
      action: "banking_webhook_reconciled",
      targetType: "banking_transaction",
      targetId: txn.id,
      details: JSON.stringify({
        txnId,
        reconciledOk: result.ok,
        finalStatus: result.txn?.status ?? txn.status,
      }),
    });

    res.status(200).json({ status: true, message: "Callback processed" });
  } catch (err) {
    logger.error({ err, expectedService }, "banking_webhook_error");
    res.status(500).json({ status: false, message: "Webhook processing failed" });
  }
}

router.get("/recharge", (req, res) => {
  void handleBankingCallback(req, res, "recharge");
});
router.post("/recharge", (req, res) => {
  void handleBankingCallback(req, res, "recharge");
});
router.get("/aeps-payout", (req, res) => {
  void handleBankingCallback(req, res, "aeps_payout");
});
router.post("/aeps-payout", (req, res) => {
  void handleBankingCallback(req, res, "aeps_payout");
});

export default router;
