import { Router } from "express";
import {
  db,
  p2pEscrowTransfersTable,
  merchantWalletsTable,
  walletLedgerTable,
  merchantsTable,
  auditLogsTable,
} from "@workspace/db";
import { eq, and, or, desc, ilike, inArray, ne, sql } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/auth";
import {
  validateP2pTransferRequest,
  validateEscrowTransition,
  generateP2pReferenceCode,
  maskRecipientEmail,
  roundInr,
  type EscrowActor,
} from "../helpers/p2pEscrowLogic";

const router = Router();
router.use(requireAuth);

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function numVal(v: string | number | null | undefined): number {
  return v == null ? 0 : Number(v);
}

function fmtInr(v: number): string {
  return roundInr(v).toFixed(2);
}

async function ensureAndLockWallets(tx: DbTx, merchantIds: number[]) {
  const uniqueSorted = [...new Set(merchantIds)].sort((a, b) => a - b);
  for (const mId of uniqueSorted) {
    await tx.insert(merchantWalletsTable).values({ merchantId: mId }).onConflictDoNothing();
  }
  // Lock in ascending merchant_id order to prevent deadlocks under concurrent P2P transfers.
  const locked = await tx.execute(
    sql`SELECT id, merchant_id, available_balance, pending_balance, hold_balance
        FROM merchant_wallets
        WHERE merchant_id IN (${sql.join(uniqueSorted.map((id) => sql`${id}`), sql`, `)})
        ORDER BY merchant_id ASC
        FOR UPDATE`,
  );
  const map = new Map<
    number,
    { id: number; merchantId: number; availableBalance: number; pendingBalance: number; holdBalance: number }
  >();
  for (const row of locked.rows as Array<Record<string, unknown>>) {
    const mId = Number(row["merchant_id"]);
    map.set(mId, {
      id: Number(row["id"]),
      merchantId: mId,
      availableBalance: numVal(row["available_balance"] as string),
      pendingBalance: numVal(row["pending_balance"] as string),
      holdBalance: numVal(row["hold_balance"] as string),
    });
  }
  return map;
}

async function mapTransfersWithMerchants(rows: (typeof p2pEscrowTransfersTable.$inferSelect)[], viewerMerchantId?: number | null) {
  if (rows.length === 0) return [];
  const mIds = [...new Set(rows.flatMap((r) => [r.senderMerchantId, r.recipientMerchantId]))];
  const merchants = await db
    .select({
      id: merchantsTable.id,
      businessName: merchantsTable.businessName,
      contactName: merchantsTable.contactName,
      email: merchantsTable.email,
    })
    .from(merchantsTable)
    .where(inArray(merchantsTable.id, mIds));
  const mMap = new Map(merchants.map((m) => [m.id, m]));

  return rows.map((r) => {
    const sender = mMap.get(r.senderMerchantId);
    const recipient = mMap.get(r.recipientMerchantId);
    return {
      id: r.id,
      referenceCode: r.referenceCode,
      mode: r.mode,
      senderMerchantId: r.senderMerchantId,
      senderBusinessName: sender?.businessName ?? `Merchant #${r.senderMerchantId}`,
      recipientMerchantId: r.recipientMerchantId,
      recipientBusinessName: recipient?.businessName ?? `Merchant #${r.recipientMerchantId}`,
      direction:
        viewerMerchantId == null
          ? null
          : r.senderMerchantId === viewerMerchantId
            ? "sent"
            : "received",
      amount: numVal(r.amount),
      feeAmount: numVal(r.feeAmount),
      netAmount: numVal(r.netAmount),
      currency: r.currency,
      status: r.status,
      note: r.note ?? null,
      releaseCondition: r.releaseCondition ?? null,
      disputeReason: r.disputeReason ?? null,
      resolutionNote: r.resolutionNote ?? null,
      expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
      settledAt: r.settledAt ? r.settledAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

// ── Merchant: Verified Recipient Directory Search ─────────────────────────────
router.get("/recipients", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const q = String(req.query["q"] ?? "").trim();
    const baseCond = and(
      eq(merchantsTable.status, "approved"),
      ne(merchantsTable.id, user.merchantId),
    );

    const whereCond = q
      ? and(
          baseCond,
          or(
            ilike(merchantsTable.businessName, `%${q}%`),
            ilike(merchantsTable.contactName, `%${q}%`),
            ilike(merchantsTable.email, `%${q}%`),
            ilike(merchantsTable.phone, `%${q}%`),
            /^\d+$/.test(q) ? eq(merchantsTable.id, Number(q)) : undefined,
          ),
        )
      : baseCond;

    const rows = await db
      .select({
        id: merchantsTable.id,
        businessName: merchantsTable.businessName,
        contactName: merchantsTable.contactName,
        email: merchantsTable.email,
      })
      .from(merchantsTable)
      .where(whereCond)
      .orderBy(merchantsTable.businessName)
      .limit(20);

    // Prefix matches float to top for crisp single-letter search UX
    const qLower = q.toLowerCase();
    const sorted = qLower
      ? [...rows].sort((a, b) => {
          const aPrefix = a.businessName.toLowerCase().startsWith(qLower) ? 0 : 1;
          const bPrefix = b.businessName.toLowerCase().startsWith(qLower) ? 0 : 1;
          return aPrefix - bPrefix || a.businessName.localeCompare(b.businessName);
        })
      : rows;

    res.json({
      recipients: sorted.map((m) => ({
        id: m.id,
        businessName: m.businessName,
        contactName: m.contactName,
        maskedEmail: maskRecipientEmail(m.email),
      })),
    });
  } catch (err) {
    next(err);
  }
});

// ── Merchant: P2P & Escrow Summary KPIs ───────────────────────────────────────
router.get("/summary", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const merchantId = Number(user.merchantId);

    const [wallet] = await db
      .select()
      .from(merchantWalletsTable)
      .where(eq(merchantWalletsTable.merchantId, merchantId))
      .limit(1);

    const rows = await db
      .select()
      .from(p2pEscrowTransfersTable)
      .where(
        or(
          eq(p2pEscrowTransfersTable.senderMerchantId, merchantId),
          eq(p2pEscrowTransfersTable.recipientMerchantId, merchantId),
        ),
      );

    let totalSentVolume = 0;
    let totalReceivedVolume = 0;
    let activeEscrowOutVolume = 0;
    let activeEscrowInVolume = 0;
    let activeEscrowCount = 0;
    let disputedCount = 0;

    for (const r of rows) {
      const amt = numVal(r.amount);
      const isSender = r.senderMerchantId === merchantId;
      if (r.status === "completed" || r.status === "released") {
        if (isSender) totalSentVolume += amt;
        else totalReceivedVolume += numVal(r.netAmount);
      } else if (r.status === "held" || r.status === "disputed") {
        activeEscrowCount += 1;
        if (isSender) activeEscrowOutVolume += amt;
        else activeEscrowInVolume += numVal(r.netAmount);
        if (r.status === "disputed") disputedCount += 1;
      }
    }

    res.json({
      availableBalance: numVal(wallet?.availableBalance),
      holdBalance: numVal(wallet?.holdBalance),
      totalSentVolume: roundInr(totalSentVolume),
      totalReceivedVolume: roundInr(totalReceivedVolume),
      activeEscrowOutVolume: roundInr(activeEscrowOutVolume),
      activeEscrowInVolume: roundInr(activeEscrowInVolume),
      activeEscrowCount,
      disputedCount,
      totalCount: rows.length,
    });
  } catch (err) {
    next(err);
  }
});

// ── Merchant: List P2P & Escrow Transfers ─────────────────────────────────────
router.get("/transfers", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const merchantId = Number(user.merchantId);
    const mode = String(req.query["mode"] ?? "all");
    const status = String(req.query["status"] ?? "all");
    const direction = String(req.query["direction"] ?? "all");

    const conds = [];
    if (direction === "sent") {
      conds.push(eq(p2pEscrowTransfersTable.senderMerchantId, merchantId));
    } else if (direction === "received") {
      conds.push(eq(p2pEscrowTransfersTable.recipientMerchantId, merchantId));
    } else {
      conds.push(
        or(
          eq(p2pEscrowTransfersTable.senderMerchantId, merchantId),
          eq(p2pEscrowTransfersTable.recipientMerchantId, merchantId),
        ),
      );
    }
    if (mode === "instant" || mode === "escrow") {
      conds.push(eq(p2pEscrowTransfersTable.mode, mode));
    }
    if (status && status !== "all") {
      conds.push(eq(p2pEscrowTransfersTable.status, status));
    }

    const rows = await db
      .select()
      .from(p2pEscrowTransfersTable)
      .where(and(...conds))
      .orderBy(desc(p2pEscrowTransfersTable.createdAt))
      .limit(100);

    const mapped = await mapTransfersWithMerchants(rows, merchantId);
    res.json({ transfers: mapped });
  } catch (err) {
    next(err);
  }
});

// ── Merchant: Create Instant P2P Transfer OR Protected Escrow Hold ────────────
router.post("/transfers", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }

    const senderMerchantId = Number(user.merchantId);
    const body = req.body as {
      mode?: string;
      recipientMerchantId?: number | string;
      amount?: number | string;
      note?: string;
      releaseCondition?: string;
      expiresInHours?: number | string;
      idempotencyKey?: string;
    };

    const mode = String(body.mode ?? "instant").toLowerCase();
    const recipientMerchantId = Number(body.recipientMerchantId);
    const amount = Number(body.amount);
    const note = body.note ? String(body.note).trim().slice(0, 280) : null;
    const releaseCondition = body.releaseCondition ? String(body.releaseCondition).trim().slice(0, 280) : null;
    const idempotencyKey = body.idempotencyKey ? String(body.idempotencyKey).trim().slice(0, 120) : null;

    let expiresAt: Date | null = null;
    if (mode === "escrow" && body.expiresInHours != null && String(body.expiresInHours).trim() !== "") {
      const hrs = Number(body.expiresInHours);
      if (Number.isFinite(hrs) && hrs >= 1 && hrs <= 720) {
        expiresAt = new Date(Date.now() + hrs * 3600 * 1000);
      }
    }

    if (idempotencyKey) {
      const [existing] = await db
        .select()
        .from(p2pEscrowTransfersTable)
        .where(
          and(
            eq(p2pEscrowTransfersTable.senderMerchantId, senderMerchantId),
            eq(p2pEscrowTransfersTable.idempotencyKey, idempotencyKey),
          ),
        )
        .limit(1);
      if (existing) {
        const [mapped] = await mapTransfersWithMerchants([existing], senderMerchantId);
        res.status(200).json({ transfer: mapped, idempotentReplay: true });
        return;
      }
    }

    const [senderMerchant] = await db
      .select({ id: merchantsTable.id, businessName: merchantsTable.businessName, status: merchantsTable.status })
      .from(merchantsTable)
      .where(eq(merchantsTable.id, senderMerchantId))
      .limit(1);
    const [recipientMerchant] = await db
      .select({ id: merchantsTable.id, businessName: merchantsTable.businessName, status: merchantsTable.status })
      .from(merchantsTable)
      .where(eq(merchantsTable.id, recipientMerchantId))
      .limit(1);

    if (!senderMerchant || !recipientMerchant) {
      res.status(404).json({ error: "Sender or recipient merchant not found" });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const wallets = await ensureAndLockWallets(tx, [senderMerchantId, recipientMerchantId]);
      const senderWallet = wallets.get(senderMerchantId)!;
      const recipientWallet = wallets.get(recipientMerchantId)!;

      const validation = validateP2pTransferRequest({
        mode,
        senderMerchantId,
        recipientMerchantId,
        senderStatus: senderMerchant.status,
        recipientStatus: recipientMerchant.status,
        amount,
        senderAvailableBalance: senderWallet.availableBalance,
      });
      if (!validation.ok) {
        const err = new Error(validation.error) as Error & { statusCode?: number };
        err.statusCode = validation.statusCode;
        throw err;
      }

      const referenceCode = generateP2pReferenceCode(validation.mode);
      const now = new Date();
      const initialStatus = validation.mode === "instant" ? "completed" : "held";

      const [transfer] = await tx
        .insert(p2pEscrowTransfersTable)
        .values({
          referenceCode,
          mode: validation.mode,
          senderMerchantId,
          recipientMerchantId,
          initiatedByUserId: Number(user.id),
          amount: fmtInr(validation.amount),
          feeAmount: fmtInr(validation.feeAmount),
          netAmount: fmtInr(validation.netAmount),
          currency: "INR",
          status: initialStatus,
          note,
          releaseCondition: validation.mode === "escrow" ? releaseCondition : null,
          expiresAt: validation.mode === "escrow" ? expiresAt : null,
          idempotencyKey,
          settledAt: validation.mode === "instant" ? now : null,
        })
        .returning();

      const senderAvailAfter = roundInr(senderWallet.availableBalance - validation.amount);

      if (validation.mode === "instant") {
        const recipientAvailAfter = roundInr(recipientWallet.availableBalance + validation.netAmount);
        await tx
          .update(merchantWalletsTable)
          .set({ availableBalance: fmtInr(senderAvailAfter) })
          .where(eq(merchantWalletsTable.merchantId, senderMerchantId));
        await tx
          .update(merchantWalletsTable)
          .set({ availableBalance: fmtInr(recipientAvailAfter) })
          .where(eq(merchantWalletsTable.merchantId, recipientMerchantId));

        await tx.insert(walletLedgerTable).values([
          {
            merchantId: senderMerchantId,
            txnType: "p2p_debit",
            bucket: "available",
            amount: fmtInr(-validation.amount),
            availableBefore: fmtInr(senderWallet.availableBalance),
            availableAfter: fmtInr(senderAvailAfter),
            pendingBefore: fmtInr(senderWallet.pendingBalance),
            pendingAfter: fmtInr(senderWallet.pendingBalance),
            referenceType: "p2p_transfer",
            referenceId: transfer.id,
            description: `Instant P2P transfer ${referenceCode} to ${recipientMerchant.businessName}`,
            createdBy: Number(user.id),
          },
          {
            merchantId: recipientMerchantId,
            txnType: "p2p_credit",
            bucket: "available",
            amount: fmtInr(validation.netAmount),
            availableBefore: fmtInr(recipientWallet.availableBalance),
            availableAfter: fmtInr(recipientAvailAfter),
            pendingBefore: fmtInr(recipientWallet.pendingBalance),
            pendingAfter: fmtInr(recipientWallet.pendingBalance),
            referenceType: "p2p_transfer",
            referenceId: transfer.id,
            description: `Instant P2P transfer ${referenceCode} from ${senderMerchant.businessName}`,
            createdBy: Number(user.id),
          },
        ]);
      } else {
        // Escrow hold: move sender's availableBalance -> holdBalance until released or refunded
        const senderHoldAfter = roundInr(senderWallet.holdBalance + validation.amount);
        await tx
          .update(merchantWalletsTable)
          .set({
            availableBalance: fmtInr(senderAvailAfter),
            holdBalance: fmtInr(senderHoldAfter),
          })
          .where(eq(merchantWalletsTable.merchantId, senderMerchantId));

        await tx.insert(walletLedgerTable).values({
          merchantId: senderMerchantId,
          txnType: "escrow_hold",
          bucket: "hold",
          amount: fmtInr(-validation.amount),
          availableBefore: fmtInr(senderWallet.availableBalance),
          availableAfter: fmtInr(senderAvailAfter),
          pendingBefore: fmtInr(senderWallet.pendingBalance),
          pendingAfter: fmtInr(senderWallet.pendingBalance),
          referenceType: "p2p_escrow",
          referenceId: transfer.id,
          description: `Escrow hold ${referenceCode} locked for ${recipientMerchant.businessName}`,
          createdBy: Number(user.id),
        });
      }

      await tx.insert(auditLogsTable).values({
        adminId: Number(user.id),
        adminEmail: user.email ?? "merchant",
        action: validation.mode === "instant" ? "p2p.instant_transfer" : "p2p.escrow_created",
        targetType: "p2p_escrow_transfer",
        targetId: transfer.id,
        details: JSON.stringify({
          referenceCode,
          mode: validation.mode,
          senderMerchantId,
          recipientMerchantId,
          amount: validation.amount,
        }),
      });

      return transfer;
    });

    const [mapped] = await mapTransfersWithMerchants([created], senderMerchantId);
    res.status(201).json({ transfer: mapped });
  } catch (err: any) {
    if (err?.statusCode) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    next(err);
  }
});

// ── Shared Atomic Escrow Settlement Engine (Release / Refund) ─────────────────
async function executeEscrowSettlement(params: {
  transferId: number;
  action: "release" | "refund";
  actor: EscrowActor;
  actorUser: { id: number; email?: string; role: string; merchantId?: number | null };
  resolutionNote?: string | null;
}) {
  return db.transaction(async (tx) => {
    const lockedRes = await tx.execute(
      sql`SELECT * FROM p2p_escrow_transfers WHERE id = ${params.transferId} FOR UPDATE`,
    );
    const raw = lockedRes.rows[0] as Record<string, unknown> | undefined;
    if (!raw) {
      const err = new Error("Escrow transfer not found") as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }

    const senderMerchantId = Number(raw["sender_merchant_id"]);
    const recipientMerchantId = Number(raw["recipient_merchant_id"]);
    const mode = String(raw["mode"]);
    const currentStatus = String(raw["status"]);
    const referenceCode = String(raw["reference_code"]);
    const amount = numVal(raw["amount"] as string);
    const netAmount = numVal(raw["net_amount"] as string);

    if (params.actor === "sender" && params.actorUser.merchantId !== senderMerchantId) {
      const err = new Error("Only the sender merchant can release this escrow") as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }
    if (params.actor === "recipient" && params.actorUser.merchantId !== recipientMerchantId) {
      const err = new Error("Only the recipient merchant can refund this escrow") as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const check = validateEscrowTransition(mode, currentStatus, params.action, params.actor);
    if (!check.ok) {
      const err = new Error(check.error) as Error & { statusCode?: number };
      err.statusCode = check.statusCode;
      throw err;
    }

    const wallets = await ensureAndLockWallets(tx, [senderMerchantId, recipientMerchantId]);
    const senderWallet = wallets.get(senderMerchantId)!;
    const recipientWallet = wallets.get(recipientMerchantId)!;

    const senderHoldAfter = roundInr(Math.max(0, senderWallet.holdBalance - amount));

    if (params.action === "release") {
      const recipientAvailAfter = roundInr(recipientWallet.availableBalance + netAmount);
      await tx
        .update(merchantWalletsTable)
        .set({ holdBalance: fmtInr(senderHoldAfter) })
        .where(eq(merchantWalletsTable.merchantId, senderMerchantId));
      await tx
        .update(merchantWalletsTable)
        .set({ availableBalance: fmtInr(recipientAvailAfter) })
        .where(eq(merchantWalletsTable.merchantId, recipientMerchantId));

      await tx.insert(walletLedgerTable).values([
        {
          merchantId: senderMerchantId,
          txnType: "escrow_release_debit",
          bucket: "hold",
          amount: fmtInr(-amount),
          availableBefore: fmtInr(senderWallet.availableBalance),
          availableAfter: fmtInr(senderWallet.availableBalance),
          pendingBefore: fmtInr(senderWallet.pendingBalance),
          pendingAfter: fmtInr(senderWallet.pendingBalance),
          referenceType: "p2p_escrow",
          referenceId: params.transferId,
          description: `Escrow ${referenceCode} released to merchant #${recipientMerchantId}`,
          createdBy: params.actorUser.id,
        },
        {
          merchantId: recipientMerchantId,
          txnType: "escrow_release_credit",
          bucket: "available",
          amount: fmtInr(netAmount),
          availableBefore: fmtInr(recipientWallet.availableBalance),
          availableAfter: fmtInr(recipientAvailAfter),
          pendingBefore: fmtInr(recipientWallet.pendingBalance),
          pendingAfter: fmtInr(recipientWallet.pendingBalance),
          referenceType: "p2p_escrow",
          referenceId: params.transferId,
          description: `Escrow ${referenceCode} released from merchant #${senderMerchantId}`,
          createdBy: params.actorUser.id,
        },
      ]);
    } else {
      // Refund back from sender's holdBalance -> sender's availableBalance
      const senderAvailAfter = roundInr(senderWallet.availableBalance + amount);
      await tx
        .update(merchantWalletsTable)
        .set({
          holdBalance: fmtInr(senderHoldAfter),
          availableBalance: fmtInr(senderAvailAfter),
        })
        .where(eq(merchantWalletsTable.merchantId, senderMerchantId));

      await tx.insert(walletLedgerTable).values({
        merchantId: senderMerchantId,
        txnType: "escrow_refund",
        bucket: "available",
        amount: fmtInr(amount),
        availableBefore: fmtInr(senderWallet.availableBalance),
        availableAfter: fmtInr(senderAvailAfter),
        pendingBefore: fmtInr(senderWallet.pendingBalance),
        pendingAfter: fmtInr(senderWallet.pendingBalance),
        referenceType: "p2p_escrow",
        referenceId: params.transferId,
        description: `Escrow ${referenceCode} refunded to available balance`,
        createdBy: params.actorUser.id,
      });
    }

    const [updated] = await tx
      .update(p2pEscrowTransfersTable)
      .set({
        status: check.nextStatus,
        resolutionNote: params.resolutionNote ?? null,
        resolvedByUserId: params.actorUser.id,
        settledAt: new Date(),
      })
      .where(eq(p2pEscrowTransfersTable.id, params.transferId))
      .returning();

    await tx.insert(auditLogsTable).values({
      adminId: params.actorUser.id,
      adminEmail: params.actorUser.email ?? params.actorUser.role,
      action: params.action === "release" ? "p2p.escrow_released" : "p2p.escrow_refunded",
      targetType: "p2p_escrow_transfer",
      targetId: params.transferId,
      details: JSON.stringify({
        referenceCode,
        actor: params.actor,
        previousStatus: currentStatus,
        nextStatus: check.nextStatus,
        amount,
        resolutionNote: params.resolutionNote ?? null,
      }),
    });

    return updated;
  });
}

// ── Merchant: Sender Releases Escrow ──────────────────────────────────────────
router.post("/transfers/:id/release", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const id = parseInt(req.params["id"] as string, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid transfer ID" }); return; }

    const updated = await executeEscrowSettlement({
      transferId: id,
      action: "release",
      actor: "sender",
      actorUser: { id: Number(user.id), email: user.email, role: user.role, merchantId: Number(user.merchantId) },
      resolutionNote: req.body?.note ? String(req.body.note).trim().slice(0, 280) : "Released by sender merchant",
    });

    const [mapped] = await mapTransfersWithMerchants([updated], Number(user.merchantId));
    res.json({ transfer: mapped });
  } catch (err: any) {
    if (err?.statusCode) { res.status(err.statusCode).json({ error: err.message }); return; }
    next(err);
  }
});

// ── Merchant: Recipient Refunds Escrow ────────────────────────────────────────
router.post("/transfers/:id/refund", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const id = parseInt(req.params["id"] as string, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid transfer ID" }); return; }

    const updated = await executeEscrowSettlement({
      transferId: id,
      action: "refund",
      actor: "recipient",
      actorUser: { id: Number(user.id), email: user.email, role: user.role, merchantId: Number(user.merchantId) },
      resolutionNote: req.body?.note ? String(req.body.note).trim().slice(0, 280) : "Refunded by recipient merchant",
    });

    const [mapped] = await mapTransfersWithMerchants([updated], Number(user.merchantId));
    res.json({ transfer: mapped });
  } catch (err: any) {
    if (err?.statusCode) { res.status(err.statusCode).json({ error: err.message }); return; }
    next(err);
  }
});

// ── Merchant: Raise Escrow Dispute ────────────────────────────────────────────
router.post("/transfers/:id/dispute", async (req, res, next) => {
  try {
    const user = (req as any).user;
    if (user.role !== "merchant" || !user.merchantId) {
      res.status(403).json({ error: "Merchant access only" });
      return;
    }
    const id = parseInt(req.params["id"] as string, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid transfer ID" }); return; }
    const reason = String(req.body?.reason ?? "").trim();
    if (reason.length < 5) {
      res.status(400).json({ error: "Please provide a dispute reason (at least 5 characters)" });
      return;
    }

    const merchantId = Number(user.merchantId);
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(p2pEscrowTransfersTable)
        .where(eq(p2pEscrowTransfersTable.id, id))
        .limit(1);
      if (!row) {
        const err = new Error("Escrow transfer not found") as Error & { statusCode?: number };
        err.statusCode = 404;
        throw err;
      }

      const actor: EscrowActor | null =
        row.senderMerchantId === merchantId
          ? "sender"
          : row.recipientMerchantId === merchantId
            ? "recipient"
            : null;
      if (!actor) {
        const err = new Error("You are not a party to this escrow") as Error & { statusCode?: number };
        err.statusCode = 403;
        throw err;
      }

      const check = validateEscrowTransition(row.mode, row.status, "dispute", actor);
      if (!check.ok) {
        const err = new Error(check.error) as Error & { statusCode?: number };
        err.statusCode = check.statusCode;
        throw err;
      }

      const [nextRow] = await tx
        .update(p2pEscrowTransfersTable)
        .set({
          status: "disputed",
          disputeReason: reason.slice(0, 500),
        })
        .where(eq(p2pEscrowTransfersTable.id, id))
        .returning();

      await tx.insert(auditLogsTable).values({
        adminId: Number(user.id),
        adminEmail: user.email ?? "merchant",
        action: "p2p.escrow_disputed",
        targetType: "p2p_escrow_transfer",
        targetId: id,
        details: JSON.stringify({ referenceCode: row.referenceCode, actor, reason: reason.slice(0, 500) }),
      });

      return nextRow;
    });

    const [mapped] = await mapTransfersWithMerchants([updated], merchantId);
    res.json({ transfer: mapped });
  } catch (err: any) {
    if (err?.statusCode) { res.status(err.statusCode).json({ error: err.message }); return; }
    next(err);
  }
});

// ── Admin: Platform-Wide P2P & Escrow Overview ────────────────────────────────
router.get("/admin/overview", requireAdmin, async (_req, res, next) => {
  try {
    const rows = await db.select().from(p2pEscrowTransfersTable);
    let totalVolume = 0;
    let activeEscrowHeld = 0;
    let disputedCount = 0;
    let heldCount = 0;
    let releasedCount = 0;
    let refundedCount = 0;
    let instantCount = 0;

    for (const r of rows) {
      const amt = numVal(r.amount);
      if (r.status === "completed") {
        instantCount += 1;
        totalVolume += amt;
      } else if (r.status === "released") {
        releasedCount += 1;
        totalVolume += amt;
      } else if (r.status === "held") {
        heldCount += 1;
        activeEscrowHeld += amt;
      } else if (r.status === "disputed") {
        disputedCount += 1;
        activeEscrowHeld += amt;
      } else if (r.status === "refunded") {
        refundedCount += 1;
      }
    }

    res.json({
      totalTransfers: rows.length,
      settledVolume: roundInr(totalVolume),
      activeEscrowHeld: roundInr(activeEscrowHeld),
      heldCount,
      disputedCount,
      releasedCount,
      refundedCount,
      instantCount,
    });
  } catch (err) {
    next(err);
  }
});

// ── Admin: List All Platform P2P & Escrow Transfers ───────────────────────────
router.get("/admin/transfers", requireAdmin, async (req, res, next) => {
  try {
    const status = String(req.query["status"] ?? "all");
    const mode = String(req.query["mode"] ?? "all");
    const search = String(req.query["search"] ?? "").trim().toLowerCase();

    const conds = [];
    if (status && status !== "all") conds.push(eq(p2pEscrowTransfersTable.status, status));
    if (mode === "instant" || mode === "escrow") conds.push(eq(p2pEscrowTransfersTable.mode, mode));

    const rows = await db
      .select()
      .from(p2pEscrowTransfersTable)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(p2pEscrowTransfersTable.createdAt))
      .limit(150);

    let mapped = await mapTransfersWithMerchants(rows, null);
    if (search) {
      mapped = mapped.filter(
        (t) =>
          t.referenceCode.toLowerCase().includes(search) ||
          t.senderBusinessName.toLowerCase().includes(search) ||
          t.recipientBusinessName.toLowerCase().includes(search) ||
          (t.note ?? "").toLowerCase().includes(search),
      );
    }

    res.json({ transfers: mapped });
  } catch (err) {
    next(err);
  }
});

// ── Admin: Resolve Held or Disputed Escrow (Release or Refund) ────────────────
router.post("/admin/transfers/:id/resolve", requireAdmin, async (req, res, next) => {
  try {
    const user = (req as any).user;
    const id = parseInt(req.params["id"] as string, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid transfer ID" }); return; }

    const decision = String(req.body?.decision ?? "").toLowerCase();
    const resolutionNote = String(req.body?.resolutionNote ?? "").trim();
    if (decision !== "release" && decision !== "refund") {
      res.status(400).json({ error: "decision must be 'release' or 'refund'" });
      return;
    }
    if (resolutionNote.length < 5) {
      res.status(400).json({ error: "Resolution note is required (at least 5 characters)" });
      return;
    }

    const updated = await executeEscrowSettlement({
      transferId: id,
      action: decision,
      actor: "admin",
      actorUser: { id: Number(user.id), email: user.email, role: user.role },
      resolutionNote: resolutionNote.slice(0, 500),
    });

    const [mapped] = await mapTransfersWithMerchants([updated], null);
    res.json({ transfer: mapped });
  } catch (err: any) {
    if (err?.statusCode) { res.status(err.statusCode).json({ error: err.message }); return; }
    next(err);
  }
});

export default router;
