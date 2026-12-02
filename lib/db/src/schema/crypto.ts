import {
  pgTable,
  serial,
  text,
  integer,
  numeric,
  boolean,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { merchantsTable } from "./merchants";

export const cryptoAssetsTable = pgTable(
  "crypto_assets",
  {
    id: serial("id").primaryKey(),
    symbol: text("symbol").notNull(),
    network: text("network").notNull(),
    name: text("name").notNull(),
    walletAddress: text("wallet_address").notNull().default(""),
    qrImageUrl: text("qr_image_url"),
    inrRate: numeric("inr_rate", { precision: 18, scale: 4 }).notNull().default("0"),
    autoRateEnabled: boolean("auto_rate_enabled").notNull().default(true),
    rateMarkupPct: numeric("rate_markup_pct", { precision: 6, scale: 3 }).notNull().default("1.000"),
    lastRateSyncedAt: timestamp("last_rate_synced_at", { withTimezone: true }),
    rateSource: text("rate_source").notNull().default("manual"),
    minDeposit: numeric("min_deposit", { precision: 18, scale: 2 }).notNull().default("500"),
    maxDeposit: numeric("max_deposit", { precision: 18, scale: 2 }).notNull().default("1000000"),
    minPayout: numeric("min_payout", { precision: 18, scale: 2 }).notNull().default("500"),
    maxPayout: numeric("max_payout", { precision: 18, scale: 2 }).notNull().default("1000000"),
    depositFeePct: numeric("deposit_fee_pct", { precision: 6, scale: 3 }).notNull().default("0.500"),
    payoutFeePct: numeric("payout_fee_pct", { precision: 6, scale: 3 }).notNull().default("0.750"),
    confirmationsRequired: integer("confirmations_required").notNull().default(1),
    isEnabled: boolean("is_enabled").notNull().default(true),
    depositEnabled: boolean("deposit_enabled").notNull().default(true),
    payoutEnabled: boolean("payout_enabled").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    updatedBy: integer("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("crypto_assets_symbol_network_uniq").on(table.symbol, table.network),
  ]
);

export const cryptoProviderSettingsTable = pgTable("crypto_provider_settings", {
  id: serial("id").primaryKey(),
  singletonKey: text("singleton_key").notNull().default("default").unique(),
  mode: text("mode").notNull().default("hybrid"),
  provider: text("provider").notNull().default("direct_wallet"),
  environment: text("environment").notNull().default("sandbox"),
  apiKeyEncrypted: text("api_key_encrypted"),
  ipnSecretEncrypted: text("ipn_secret_encrypted"),
  webhookUrl: text("webhook_url"),
  isEnabled: boolean("is_enabled").notNull().default(true),
  autoCreditEnabled: boolean("auto_credit_enabled").notNull().default(false),
  updatedBy: integer("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const cryptoPaymentLinksTable = pgTable(
  "crypto_payment_links",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    merchantId: integer("merchant_id").notNull().references(() => merchantsTable.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    amountInr: numeric("amount_inr", { precision: 18, scale: 2 }),
    customerName: text("customer_name"),
    customerEmail: text("customer_email"),
    allowedSymbols: text("allowed_symbols"),
    isSingleUse: boolean("is_single_use").notNull().default(false),
    status: text("status").notNull().default("active"), // active | paused | paid | expired
    usageCount: integer("usage_count").notNull().default(0),
    totalCollectedInr: numeric("total_collected_inr", { precision: 18, scale: 2 }).notNull().default("0"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    index("crypto_links_merchant_created_idx").on(table.merchantId, table.createdAt),
    index("crypto_links_status_idx").on(table.status),
  ]
);

export const cryptoTransactionsTable = pgTable(
  "crypto_transactions",
  {
    id: serial("id").primaryKey(),
    referenceId: text("reference_id").notNull().unique(),
    idempotencyKey: text("idempotency_key"),
    merchantId: integer("merchant_id").notNull().references(() => merchantsTable.id, { onDelete: "cascade" }),
    paymentLinkId: integer("payment_link_id").references(() => cryptoPaymentLinksTable.id, { onDelete: "set null" }),
    publicToken: text("public_token").unique(),
    direction: text("direction").notNull(), // deposit | payout
    assetId: integer("asset_id").references(() => cryptoAssetsTable.id, { onDelete: "set null" }),
    symbol: text("symbol").notNull(),
    network: text("network").notNull(),
    cryptoAmount: numeric("crypto_amount", { precision: 24, scale: 8 }).notNull(),
    inrRate: numeric("inr_rate", { precision: 18, scale: 4 }).notNull(),
    inrAmount: numeric("inr_amount", { precision: 18, scale: 2 }).notNull(),
    feeInr: numeric("fee_inr", { precision: 18, scale: 2 }).notNull().default("0"),
    netInrAmount: numeric("net_inr_amount", { precision: 18, scale: 2 }).notNull(),
    destinationAddress: text("destination_address").notNull(),
    senderAddress: text("sender_address"),
    txHash: text("tx_hash"),
    provider: text("provider").notNull().default("direct_wallet"),
    providerOrderId: text("provider_order_id"),
    status: text("status").notNull().default("pending"), // pending | submitted | completed | rejected | expired
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    remarks: text("remarks"),
    adminNotes: text("admin_notes"),
    reviewedBy: integer("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    walletCredited: boolean("wallet_credited").notNull().default(false),
    walletDebited: boolean("wallet_debited").notNull().default(false),
    walletRefunded: boolean("wallet_refunded").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    index("crypto_txns_merchant_created_idx").on(table.merchantId, table.createdAt),
    index("crypto_txns_status_direction_idx").on(table.status, table.direction),
    index("crypto_txns_tx_hash_idx").on(table.txHash),
  ]
);

export type CryptoAsset = typeof cryptoAssetsTable.$inferSelect;
export type CryptoProviderSettings = typeof cryptoProviderSettingsTable.$inferSelect;
export type CryptoPaymentLink = typeof cryptoPaymentLinksTable.$inferSelect;
export type CryptoTransaction = typeof cryptoTransactionsTable.$inferSelect;
