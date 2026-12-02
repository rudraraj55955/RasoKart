import { apiUrl } from "@/lib/api-url";
import { getToken } from "@/lib/auth";
import { toast } from "sonner";

export interface CryptoAsset {
  id: number;
  symbol: string;
  network: string;
  name: string;
  walletAddress: string;
  qrImageUrl: string | null;
  inrRate: number;
  autoRateEnabled: boolean;
  rateMarkupPct: number;
  lastRateSyncedAt: string | null;
  rateSource: string;
  minDeposit: number;
  maxDeposit: number;
  minPayout: number;
  maxPayout: number;
  depositFeePct: number;
  payoutFeePct: number;
  confirmationsRequired: number;
  isEnabled: boolean;
  depositEnabled: boolean;
  payoutEnabled: boolean;
  sortOrder: number;
  updatedAt: string;
}

export interface CryptoTransaction {
  id: number;
  referenceId: string;
  merchantId: number;
  merchantName: string | null;
  direction: "deposit" | "payout";
  assetId: number | null;
  symbol: string;
  network: string;
  cryptoAmount: number;
  inrRate: number;
  inrAmount: number;
  feeInr: number;
  netInrAmount: number;
  destinationAddress: string;
  senderAddress: string | null;
  txHash: string | null;
  provider: string;
  providerOrderId: string | null;
  status: "pending" | "submitted" | "completed" | "rejected" | "expired";
  expiresAt: string | null;
  remarks: string | null;
  adminNotes: string | null;
  reviewedBy: number | null;
  reviewedAt: string | null;
  walletCredited: boolean;
  walletDebited: boolean;
  walletRefunded: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CryptoProviderSettings {
  id: number;
  mode: "hybrid" | "direct_wallet" | "provider_api";
  provider: "direct_wallet" | "nowpayments" | "coinpayments";
  environment: "sandbox" | "live";
  hasApiKey: boolean;
  hasIpnSecret: boolean;
  webhookUrl: string;
  isEnabled: boolean;
  autoCreditEnabled: boolean;
  updatedAt: string;
}

export interface CryptoAdminSummary {
  totalCount: number;
  depositVolumeInr: number;
  payoutVolumeInr: number;
  totalFeesInr: number;
  pendingDeposits: number;
  pendingPayouts: number;
  completedCount: number;
  rejectedCount: number;
  totalAssets: number;
  activeAssets: number;
}

export interface CryptoMerchantSummary {
  totalCount: number;
  depositVolumeInr: number;
  payoutVolumeInr: number;
  pendingDeposits: number;
  pendingPayouts: number;
  completedCount: number;
  rejectedCount: number;
}

export interface CryptoPaymentLink {
  id: number;
  slug: string;
  merchantId: number;
  title: string;
  description: string | null;
  amountInr: number | null;
  customerName: string | null;
  customerEmail: string | null;
  allowedSymbols: string | null;
  isSingleUse: boolean;
  status: "active" | "paused" | "paid" | "expired";
  usageCount: number;
  totalCollectedInr: number;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function cryptoFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  const res = await fetch(apiUrl(path), {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export function formatInr(amount: number): string {
  return `₹${(Number.isFinite(amount) ? amount : 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatCryptoAmount(amount: number, symbol: string): string {
  if (!Number.isFinite(amount)) return `0 ${symbol}`;
  const isStable = symbol === "USDT" || symbol === "USDC";
  const minFrac = isStable ? 2 : 4;
  return `${amount.toLocaleString("en-US", {
    minimumFractionDigits: minFrac,
    maximumFractionDigits: 8,
  })} ${symbol}`;
}

export function shortHash(value: string | null | undefined, start = 8, end = 6): string {
  if (!value) return "—";
  if (value.length <= start + end + 3) return value;
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

export function getExplorerTxUrl(network: string, txHash: string | null | undefined): string | null {
  if (!txHash) return null;
  const net = network.trim().toUpperCase();
  const hash = encodeURIComponent(txHash.trim());
  if (net === "TRC-20" || net === "TRC20" || net === "TRON") {
    return `https://tronscan.org/#/transaction/${hash}`;
  }
  if (net === "BEP-20" || net === "BEP20" || net === "BSC") {
    return `https://bscscan.com/tx/${hash}`;
  }
  if (net === "ERC-20" || net === "ERC20" || net === "ETHEREUM") {
    return `https://etherscan.io/tx/${hash}`;
  }
  if (net === "BITCOIN" || net === "BTC") {
    return `https://mempool.space/tx/${hash}`;
  }
  if (net === "POLYGON" || net === "MATIC") {
    return `https://polygonscan.com/tx/${hash}`;
  }
  return null;
}

export async function copyToClipboard(text: string, label = "Copied"): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} copied to clipboard`);
  } catch {
    toast.error("Unable to copy to clipboard");
  }
}
