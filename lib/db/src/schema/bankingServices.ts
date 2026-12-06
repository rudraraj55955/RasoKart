import {
  pgTable,
  serial,
  text,
  integer,
  numeric,
  boolean,
  timestamp,
  jsonb,
  index,
} from "drizzle-orm/pg-core";
import { merchantsTable } from "./merchants";

/**
 * Super Admin singleton configuration for the Banking & Utility Services provider
 * (CodeCrafts DigiSoft — AEPS, BBPS, DMT, Recharge & DTH, AEPS Payout).
 *
 * Strictly white-labeled: merchants NEVER see providerKey, displayName, baseUrl,
 * or raw API keys.
 */
export const bankingProviderConfigTable = pgTable("banking_provider_config", {
  id: serial("id").primaryKey(),
  singletonKey: text("singleton_key").notNull().default("default").unique(),
  providerKey: text("provider_key").notNull().default("codecrafts"),
  displayName: text("display_name").notNull().default("CodeCrafts DigiSoft"),
  baseUrl: text("base_url").notNull().default("https://partner.codecraftsdigisoft.com"),
  environment: text("environment").notNull().default("sandbox"), // sandbox | live
  apiKeyEncrypted: text("api_key_encrypted"),
  webhookSecretEncrypted: text("webhook_secret_encrypted"),
  callbackBaseUrl: text("callback_base_url").notNull().default("https://rasokart.com"),
  masterEnabled: boolean("master_enabled").notNull().default(true),
  rechargeEnabled: boolean("recharge_enabled").notNull().default(true),
  bbpsEnabled: boolean("bbps_enabled").notNull().default(true),
  aepsPayoutEnabled: boolean("aeps_payout_enabled").notNull().default(true),
  dmtEnabled: boolean("dmt_enabled").notNull().default(false),
  aepsEnabled: boolean("aeps_enabled").notNull().default(false),
  lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
  lastTestStatus: text("last_test_status"),
  lastTestMessage: text("last_test_message"),
  updatedBy: integer("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

/**
 * Top-down Super Admin -> Merchant permission matrix.
 * Default is strictly fail-closed (all service flags false) until Super Admin
 * explicitly grants access to a merchant.
 */
export const bankingMerchantPermissionsTable = pgTable(
  "banking_merchant_permissions",
  {
    id: serial("id").primaryKey(),
    merchantId: integer("merchant_id")
      .notNull()
      .unique()
      .references(() => merchantsTable.id, { onDelete: "cascade" }),
    rechargeEnabled: boolean("recharge_enabled").notNull().default(false),
    bbpsEnabled: boolean("bbps_enabled").notNull().default(false),
    aepsPayoutEnabled: boolean("aeps_payout_enabled").notNull().default(false),
    dmtEnabled: boolean("dmt_enabled").notNull().default(false),
    aepsEnabled: boolean("aeps_enabled").notNull().default(false),
    dailyLimitInr: numeric("daily_limit_inr", { precision: 18, scale: 2 }).notNull().default("200000"),
    singleTxnLimitInr: numeric("single_txn_limit_inr", { precision: 18, scale: 2 }).notNull().default("50000"),
    aepsOutletId: text("aeps_outlet_id"),
    dmtOutletId: text("dmt_outlet_id"),
    ekycStatus: text("ekyc_status").notNull().default("not_started"), // not_started | pending | verified | rejected
    aepsEkycStatus: text("aeps_ekyc_status").notNull().default("not_started"), // not_started | pending | verified
    dmtEkycStatus: text("dmt_ekyc_status").notNull().default("not_started"), // not_started | pending | verified
    aepsLastTfaAt: timestamp("aeps_last_tfa_at", { withTimezone: true }),
    notes: text("notes"),
    grantedBy: integer("granted_by"),
    grantedAt: timestamp("granted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [index("banking_merchant_perms_ekyc_idx").on(table.ekycStatus)],
);

/**
 * Slab-based commission & surcharge rules configured by Super Admin.
 */
export const bankingCommissionSlabsTable = pgTable(
  "banking_commission_slabs",
  {
    id: serial("id").primaryKey(),
    serviceType: text("service_type").notNull(), // recharge | bbps | aeps_payout | dmt | aeps
    planScope: text("plan_scope").notNull().default("ALL"), // ALL | Starter | Silver | Gold | Enterprise
    label: text("label").notNull(),
    minAmount: numeric("min_amount", { precision: 18, scale: 2 }).notNull().default("1"),
    maxAmount: numeric("max_amount", { precision: 18, scale: 2 }).notNull().default("100000"),
    chargeKind: text("charge_kind").notNull().default("commission"), // commission | surcharge
    calcMode: text("calc_mode").notNull().default("percent"), // percent | flat
    value: numeric("value", { precision: 10, scale: 4 }).notNull().default("0"),
    agentSharePct: numeric("agent_share_pct", { precision: 6, scale: 2 }).notNull().default("0"),
    isActive: boolean("is_active").notNull().default(true),
    updatedBy: integer("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    index("banking_slabs_service_plan_idx").on(table.serviceType, table.planScope, table.isActive),
  ],
);

/**
 * Unified atomic transaction ledger across all 5 Banking & Utility services.
 */
export const bankingTransactionsTable = pgTable(
  "banking_transactions",
  {
    id: serial("id").primaryKey(),
    txnId: text("txn_id").notNull().unique(),
    idempotencyKey: text("idempotency_key"),
    merchantId: integer("merchant_id")
      .notNull()
      .references(() => merchantsTable.id, { onDelete: "cascade" }),
    agentId: integer("agent_id"),
    serviceType: text("service_type").notNull(), // recharge | bbps | aeps_payout | dmt | aeps
    subType: text("sub_type").notNull().default("standard"), // prepaid | dth | bill_pay | imps | neft | rtgs | cw | be | ms
    environment: text("environment").notNull().default("sandbox"), // sandbox | live
    amountInr: numeric("amount_inr", { precision: 18, scale: 2 }).notNull(),
    chargeInr: numeric("charge_inr", { precision: 18, scale: 2 }).notNull().default("0"),
    commissionInr: numeric("commission_inr", { precision: 18, scale: 2 }).notNull().default("0"),
    agentCommissionInr: numeric("agent_commission_inr", { precision: 18, scale: 2 }).notNull().default("0"),
    netDebitInr: numeric("net_debit_inr", { precision: 18, scale: 2 }).notNull(),
    recipientIdentifier: text("recipient_identifier").notNull(),
    operatorName: text("operator_name").notNull(),
    operatorCode: text("operator_code").notNull().default(""),
    providerRefId: text("provider_ref_id"),
    providerVendorId: text("provider_vendor_id"),
    status: text("status").notNull().default("PENDING"), // PENDING | SUCCESS | FAILED | REFUNDED
    statusMessage: text("status_message"),
    requestMetaJson: jsonb("request_meta_json"),
    providerResponseJson: jsonb("provider_response_json"),
    walletDebited: boolean("wallet_debited").notNull().default(false),
    walletRefunded: boolean("wallet_refunded").notNull().default(false),
    commissionCredited: boolean("commission_credited").notNull().default(false),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    index("banking_txns_merchant_created_idx").on(table.merchantId, table.createdAt),
    index("banking_txns_service_status_idx").on(table.serviceType, table.status),
    index("banking_txns_agent_created_idx").on(table.agentId, table.createdAt),
  ],
);

export type BankingProviderConfig = typeof bankingProviderConfigTable.$inferSelect;
export type BankingMerchantPermission = typeof bankingMerchantPermissionsTable.$inferSelect;
export type BankingCommissionSlab = typeof bankingCommissionSlabsTable.$inferSelect;
export type BankingTransaction = typeof bankingTransactionsTable.$inferSelect;
