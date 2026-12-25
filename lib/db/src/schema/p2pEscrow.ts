import { pgTable, serial, integer, text, numeric, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const p2pEscrowTransfersTable = pgTable(
  "p2p_escrow_transfers",
  {
    id: serial("id").primaryKey(),
    referenceCode: text("reference_code").notNull().unique(),
    mode: text("mode").notNull().default("instant"), // instant | escrow
    senderMerchantId: integer("sender_merchant_id").notNull(),
    recipientMerchantId: integer("recipient_merchant_id").notNull(),
    initiatedByUserId: integer("initiated_by_user_id").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    feeAmount: numeric("fee_amount", { precision: 14, scale: 2 }).notNull().default("0.00"),
    netAmount: numeric("net_amount", { precision: 14, scale: 2 }).notNull(),
    currency: text("currency").notNull().default("INR"),
    status: text("status").notNull().default("completed"), // completed | held | released | refunded | disputed
    note: text("note"),
    releaseCondition: text("release_condition"),
    disputeReason: text("dispute_reason"),
    resolutionNote: text("resolution_note"),
    resolvedByUserId: integer("resolved_by_user_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    idempotencyKey: text("idempotency_key"),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (t) => [
    index("p2p_escrow_sender_created_idx").on(t.senderMerchantId, t.createdAt),
    index("p2p_escrow_recipient_created_idx").on(t.recipientMerchantId, t.createdAt),
    index("p2p_escrow_status_mode_idx").on(t.status, t.mode),
    uniqueIndex("p2p_escrow_sender_idem_uniq")
      .on(t.senderMerchantId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
  ],
);

export type P2pEscrowTransfer = typeof p2pEscrowTransfersTable.$inferSelect;
export type InsertP2pEscrowTransfer = typeof p2pEscrowTransfersTable.$inferInsert;
