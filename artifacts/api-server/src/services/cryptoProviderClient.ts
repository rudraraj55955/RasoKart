import { createHmac } from "node:crypto";
import { decryptSecret } from "../helpers/cryptoUtils";

export interface ProviderDepositOrderInput {
  provider: "nowpayments" | "coinpayments";
  environment: "sandbox" | "live";
  apiKeyEncrypted: string;
  ipnSecretEncrypted?: string | null;
  referenceId: string;
  symbol: string;
  network: string;
  inrAmount: number;
  cryptoAmount: number;
  webhookBaseUrl?: string | null;
}

export interface ProviderDepositOrderResult {
  providerOrderId: string;
  destinationAddress: string;
  cryptoAmount: number;
}

export function mapAssetToProviderCurrency(
  provider: "nowpayments" | "coinpayments",
  symbol: string,
  network: string,
): string {
  const sym = symbol.trim().toUpperCase();
  const net = network.trim().toUpperCase();

  if (provider === "nowpayments") {
    if (sym === "USDT") {
      if (net === "TRC-20" || net === "TRC20" || net === "TRON") return "usdttrc20";
      if (net === "BEP-20" || net === "BEP20" || net === "BSC") return "usdtbep20";
      if (net === "ERC-20" || net === "ERC20" || net === "ETHEREUM") return "usdterc20";
      if (net === "POLYGON" || net === "MATIC") return "usdtmatic";
    }
    if (sym === "USDC") {
      if (net === "TRC-20" || net === "TRC20") return "usdctrc20";
      if (net === "BEP-20" || net === "BEP20") return "usdcbep20";
      return "usdc";
    }
    return sym.toLowerCase();
  }

  // CoinPayments currency codes
  if (sym === "USDT") {
    if (net === "TRC-20" || net === "TRC20" || net === "TRON") return "USDT.TRC20";
    if (net === "BEP-20" || net === "BEP20" || net === "BSC") return "USDT.BEP20";
    return "USDT.ERC20";
  }
  if (sym === "USDC") return "USDC";
  return sym;
}

export async function createProviderDepositOrder(
  input: ProviderDepositOrderInput,
): Promise<ProviderDepositOrderResult> {
  const decKey = decryptSecret(input.apiKeyEncrypted);
  if (!decKey.ok || !decKey.value) {
    throw new Error("Configured crypto provider API key could not be decrypted");
  }
  const apiKey = decKey.value.trim();
  const payCurrency = mapAssetToProviderCurrency(input.provider, input.symbol, input.network);
  const defaultOrigin = process.env["PUBLIC_APP_ORIGIN"]?.trim() || "https://rasokart.com";

  if (input.provider === "nowpayments") {
    const baseUrl =
      input.environment === "live"
        ? "https://api.nowpayments.io/v1/payment"
        : "https://api-sandbox.nowpayments.io/v1/payment";
    const ipnUrl =
      input.webhookBaseUrl?.trim() || `${defaultOrigin}/api/crypto/webhooks/nowpayments`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await fetch(baseUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
        },
        body: JSON.stringify({
          price_amount: input.inrAmount,
          price_currency: "inr",
          pay_currency: payCurrency,
          order_id: input.referenceId,
          order_description: `RasoKart Crypto Deposit ${input.referenceId}`,
          ipn_callback_url: ipnUrl,
        }),
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || !json.pay_address || !json.payment_id) {
        const msg = typeof json.message === "string" ? json.message : `NOWPayments error (${res.status})`;
        throw new Error(msg);
      }
      const payAmount = Number(json.pay_amount);
      return {
        providerOrderId: String(json.payment_id),
        destinationAddress: String(json.pay_address),
        cryptoAmount: Number.isFinite(payAmount) && payAmount > 0 ? payAmount : input.cryptoAmount,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // CoinPayments API expects "publicKey:privateKey" stored in apiKeyEncrypted
  const [publicKey, privateKey] = apiKey.includes(":") ? apiKey.split(":", 2) : ["", ""];
  if (!publicKey || !privateKey) {
    throw new Error("CoinPayments API key must be formatted as '<public_key>:<private_key>'");
  }
  const ipnUrl =
    input.webhookBaseUrl?.trim() || `${defaultOrigin}/api/crypto/webhooks/coinpayments`;

  const params = new URLSearchParams({
    version: "1",
    cmd: "create_transaction",
    key: publicKey,
    format: "json",
    amount: String(input.inrAmount),
    currency1: "INR",
    currency2: payCurrency,
    invoice: input.referenceId,
    ipn_url: ipnUrl,
  });
  const encodedBody = params.toString();
  const hmac = createHmac("sha512", privateKey).update(encodedBody, "utf8").digest("hex");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch("https://www.coinpayments.net/api.php", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        HMAC: hmac,
      },
      body: encodedBody,
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: string;
      result?: { txn_id?: string; address?: string; amount?: string };
    };
    if (!res.ok || json.error !== "ok" || !json.result?.address || !json.result?.txn_id) {
      throw new Error(json.error && json.error !== "ok" ? json.error : `CoinPayments error (${res.status})`);
    }
    const payAmount = Number(json.result.amount);
    return {
      providerOrderId: String(json.result.txn_id),
      destinationAddress: String(json.result.address),
      cryptoAmount: Number.isFinite(payAmount) && payAmount > 0 ? payAmount : input.cryptoAmount,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function createNowPaymentsOrder(input: {
  environment: "sandbox" | "live";
  apiKeyEncrypted: string;
  referenceId: string;
  inrAmount: number;
  symbol: string;
  network: string;
  ipnCallbackUrl?: string;
}): Promise<{ providerOrderId: string; payAddress: string; payAmount: number }> {
  const res = await createProviderDepositOrder({
    provider: "nowpayments",
    environment: input.environment,
    apiKeyEncrypted: input.apiKeyEncrypted,
    referenceId: input.referenceId,
    symbol: input.symbol,
    network: input.network,
    inrAmount: input.inrAmount,
    cryptoAmount: 0,
    webhookBaseUrl: input.ipnCallbackUrl,
  });
  return {
    providerOrderId: res.providerOrderId,
    payAddress: res.destinationAddress,
    payAmount: res.cryptoAmount,
  };
}
