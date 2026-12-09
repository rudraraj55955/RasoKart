import { apiUrl } from "@/lib/api-url";
import { getToken } from "@/lib/auth";

export type BankingServiceType = "recharge" | "bbps" | "aeps_payout" | "dmt" | "aeps";

export interface BankingAdminConfig {
  id: number;
  providerKey: string;
  displayName: string;
  baseUrl: string;
  environment: "sandbox" | "live";
  hasApiKey: boolean;
  hasWebhookSecret: boolean;
  webhookTokenPreview: string | null;
  callbackBaseUrl: string;
  callbackUrls: {
    recharge: string;
    aepsPayout: string;
  };
  masterEnabled: boolean;
  rechargeEnabled: boolean;
  bbpsEnabled: boolean;
  aepsPayoutEnabled: boolean;
  dmtEnabled: boolean;
  aepsEnabled: boolean;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastTestMessage: string | null;
  updatedAt: string;
}

export interface BankingMerchantRow {
  merchantId: number;
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  status: string;
  agentId: number | null;
  agentName: string | null;
  agentCode: string | null;
  walletBalance: string;
  permissions: {
    rechargeEnabled: boolean;
    bbpsEnabled: boolean;
    aepsPayoutEnabled: boolean;
    dmtEnabled: boolean;
    aepsEnabled: boolean;
    dailyLimitInr: string;
    singleTxnLimitInr: string;
    aepsOutletId: string | null;
    dmtOutletId: string | null;
    ekycStatus: string;
    aepsEkycStatus?: string;
    dmtEkycStatus?: string;
    aepsLastTfaAt?: string | null;
    notes: string;
    grantedAt: string | null;
  };
}

export interface BankingCommissionSlab {
  id: number;
  serviceType: BankingServiceType;
  planScope: string;
  label: string;
  minAmount: string;
  maxAmount: string;
  chargeKind: "commission" | "surcharge";
  calcMode: "percent" | "flat";
  value: string;
  agentSharePct: string;
  isActive: boolean;
}

export interface BankingAdminTransaction {
  id: number;
  txnId: string;
  merchantId: number;
  merchantName: string;
  merchantEmail: string;
  agentName: string | null;
  serviceType: BankingServiceType;
  subType: string;
  environment: string;
  amountInr: string;
  chargeInr: string;
  commissionInr: string;
  agentCommissionInr: string;
  netDebitInr: string;
  recipientIdentifier: string;
  operatorName: string;
  operatorCode: string;
  providerRefId: string | null;
  providerVendorId: string | null;
  status: "PENDING" | "SUCCESS" | "FAILED" | "REFUNDED";
  statusMessage: string | null;
  walletRefunded: boolean;
  commissionCredited: boolean;
  createdAt: string;
}

export interface BankingMerchantAccess {
  anyEnabled: boolean;
  environment: "sandbox" | "live";
  services: {
    recharge: boolean;
    bbps: boolean;
    aepsPayout: boolean;
    dmt: boolean;
    aeps: boolean;
  };
  walletAvailableInr: string;
  dailyLimitInr: string;
  singleTxnLimitInr: string;
  usedTodayInr: string;
  totalCommissionEarnedInr?: string;
  successTxnCount?: number;
  outlets?: {
    aepsOutletId: string | null;
    aepsEkycStatus: string;
    aepsLastTfaAt: string | null;
    dmtOutletId: string | null;
    dmtEkycStatus: string;
  };
  slabs: Array<{
    id: number;
    serviceType: BankingServiceType;
    label: string;
    minAmount: string;
    maxAmount: string;
    chargeKind: "commission" | "surcharge";
    calcMode: "percent" | "flat";
    value: string;
  }>;
}

export interface BankingMerchantTransaction {
  id: number;
  txnId: string;
  serviceType: BankingServiceType;
  subType: string;
  environment: string;
  amountInr: string;
  chargeInr: string;
  commissionInr: string;
  netDebitInr: string;
  recipientIdentifier: string;
  operatorName: string;
  operatorCode: string;
  referenceNo: string | null;
  status: "PENDING" | "SUCCESS" | "FAILED" | "REFUNDED";
  statusMessage: string | null;
  meta: Record<string, unknown> | null;
  walletRefunded: boolean;
  commissionCredited: boolean;
  createdAt: string;
}

export async function bankingFetch<T = any>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(init?.body ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(init?.headers as Record<string, string> | undefined),
  };

  const res = await fetch(apiUrl(`/api/banking${path}`), {
    ...init,
    headers,
    credentials: "include",
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || data?.message || `Request failed (${res.status})`);
  }
  return data as T;
}

export function formatInrBanking(val: string | number | null | undefined): string {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return "₹0.00";
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function serviceDisplayName(service: string): string {
  switch (service) {
    case "recharge":
      return "Recharge & DTH";
    case "bbps":
      return "BBPS Bill Pay";
    case "aeps_payout":
      return "Instant Payout";
    case "dmt":
      return "Money Transfer (DMT)";
    case "aeps":
      return "AEPS Banking";
    default:
      return service.toUpperCase();
  }
}

export function createClientIdempotencyKey(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
