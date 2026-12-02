import { eq, and } from "drizzle-orm";
import { db, cryptoAssetsTable, auditLogsTable } from "@workspace/db";
import { logger } from "../lib/logger";

const COINGECKO_SYMBOL_TO_ID: Record<string, string> = {
  USDT: "tether",
  USDC: "usd-coin",
  BTC: "bitcoin",
  ETH: "ethereum",
  TRX: "tron",
  SOL: "solana",
  BNB: "binancecoin",
  MATIC: "matic-network",
  POL: "matic-network",
  LTC: "litecoin",
  XRP: "ripple",
  DOGE: "dogecoin",
};

export function applyRateMarkup(spotRateInr: number, markupPct: number): number {
  if (!Number.isFinite(spotRateInr) || spotRateInr <= 0) {
    throw new Error("Spot rate must be positive");
  }
  const safeMarkup = Number.isFinite(markupPct) ? Math.min(25, Math.max(-10, markupPct)) : 0;
  const effective = spotRateInr * (1 + safeMarkup / 100);
  return Math.round(effective * 10000) / 10000;
}

export function parseCoinGeckoInrPrices(payload: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!payload || typeof payload !== "object") return out;
  const record = payload as Record<string, { inr?: unknown }>;
  for (const [symbol, geckoId] of Object.entries(COINGECKO_SYMBOL_TO_ID)) {
    const val = Number(record[geckoId]?.inr);
    if (Number.isFinite(val) && val > 0) {
      out[symbol] = val;
    }
  }
  return out;
}

export function computeBinanceInrPrices(
  usdtInr: number,
  usdtTickers: Array<{ symbol?: string; price?: string | number }>,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (!Number.isFinite(usdtInr) || usdtInr <= 0) return out;
  out["USDT"] = usdtInr;
  const map = new Map<string, number>();
  for (const t of usdtTickers) {
    const p = Number(t.price);
    if (t.symbol && Number.isFinite(p) && p > 0) {
      map.set(t.symbol.toUpperCase(), p);
    }
  }
  for (const sym of Object.keys(COINGECKO_SYMBOL_TO_ID)) {
    if (sym === "USDT") continue;
    const pairPrice =
      map.get(`${sym}USDT`) ??
      (sym === "MATIC" ? map.get("POLUSDT") : sym === "POL" ? map.get("MATICUSDT") : undefined);
    if (pairPrice && pairPrice > 0) {
      out[sym] = Math.round(pairPrice * usdtInr * 10000) / 10000;
    }
  }
  if (!out["USDC"]) {
    out["USDC"] = usdtInr;
  }
  return out;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 8000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "RasoKart/2.4" },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveSpotInrRates(): Promise<{
  source: "coingecko" | "binance";
  rates: Record<string, number>;
}> {
  const ids = Array.from(new Set(Object.values(COINGECKO_SYMBOL_TO_ID))).join(",");
  try {
    const cgData = await fetchJsonWithTimeout(
      `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=inr`,
    );
    const parsed = parseCoinGeckoInrPrices(cgData);
    if (Object.keys(parsed).length >= 3) {
      return { source: "coingecko", rates: parsed };
    }
  } catch (err) {
    logger.warn({ err }, "crypto_rate_sync_coingecko_failed_falling_back_to_binance");
  }

  // Fallback: Binance USD/INR via open FX + Binance USDT spot pairs
  const fxData = (await fetchJsonWithTimeout("https://open.er-api.com/v6/latest/USD")) as {
    rates?: { INR?: number };
  };
  const usdInr = Number(fxData?.rates?.INR);
  if (!Number.isFinite(usdInr) || usdInr <= 0) {
    throw new Error("Unable to fetch USD/INR FX rate for fallback sync");
  }
  const symbolsParam = JSON.stringify([
    "BTCUSDT",
    "ETHUSDT",
    "USDCUSDT",
    "TRXUSDT",
    "SOLUSDT",
    "BNBUSDT",
    "POLUSDT",
    "LTCUSDT",
    "XRPUSDT",
    "DOGEUSDT",
  ]);
  const tickers = (await fetchJsonWithTimeout(
    `https://api.binance.com/api/v3/ticker/price?symbols=${encodeURIComponent(symbolsParam)}`,
  )) as Array<{ symbol?: string; price?: string }>;
  const rates = computeBinanceInrPrices(usdInr, Array.isArray(tickers) ? tickers : []);
  if (Object.keys(rates).length === 0) {
    throw new Error("No spot crypto rates returned by fallback provider");
  }
  return { source: "binance", rates };
}

export async function syncCryptoAssetRates(opts?: {
  actorId?: number | null;
  actorEmail?: string | null;
  ipAddress?: string | null;
  recordAudit?: boolean;
}): Promise<{
  source: "coingecko" | "binance";
  updatedCount: number;
  syncedAt: string;
  updates: Array<{ id: number; symbol: string; network: string; spotRate: number; effectiveRate: number; markupPct: number }>;
}> {
  const { source, rates } = await fetchLiveSpotInrRates();
  const assets = await db
    .select()
    .from(cryptoAssetsTable)
    .where(and(eq(cryptoAssetsTable.isEnabled, true), eq(cryptoAssetsTable.autoRateEnabled, true)));

  const now = new Date();
  const updates: Array<{
    id: number;
    symbol: string;
    network: string;
    spotRate: number;
    effectiveRate: number;
    markupPct: number;
  }> = [];

  for (const asset of assets) {
    const spot = rates[asset.symbol.toUpperCase()];
    if (!spot || !Number.isFinite(spot) || spot <= 0) continue;
    const markup = Number(asset.rateMarkupPct ?? 0);
    const effective = applyRateMarkup(spot, markup);

    await db
      .update(cryptoAssetsTable)
      .set({
        inrRate: effective.toFixed(4),
        lastRateSyncedAt: now,
        rateSource: source,
        updatedBy: opts?.actorId ?? asset.updatedBy,
        updatedAt: now,
      })
      .where(eq(cryptoAssetsTable.id, asset.id));

    updates.push({
      id: asset.id,
      symbol: asset.symbol,
      network: asset.network,
      spotRate: spot,
      effectiveRate: effective,
      markupPct: markup,
    });
  }

  if (opts?.recordAudit) {
    await db.insert(auditLogsTable).values({
      adminId: opts.actorId ?? 0,
      adminEmail: opts.actorEmail ?? "system:crypto-rate-sync",
      action: "crypto_rates_synced",
      targetType: "crypto_asset",
      targetId: null,
      details: JSON.stringify({ source, updatedCount: updates.length }),
      ipAddress: opts.ipAddress ?? null,
    });
  }

  logger.info({ source, updatedCount: updates.length }, "crypto_rates_synced");
  return { source, updatedCount: updates.length, syncedAt: now.toISOString(), updates };
}

let rateSyncTimer: ReturnType<typeof setInterval> | null = null;

export function startCryptoRateSyncScheduler(): void {
  if (rateSyncTimer) return;
  if (process.env.DISABLE_CRYPTO_RATE_SYNC === "true" || process.env.NODE_ENV === "test") return;

  const INTERVAL_MS = 5 * 60 * 1000;
  // Delay initial sync by 30s after startup so schema guard & seed complete cleanly
  const initialDelay = setTimeout(() => {
    void syncCryptoAssetRates().catch((err) => {
      logger.warn({ err }, "crypto_rate_sync_scheduled_run_failed");
    });
  }, 30_000);
  if (typeof initialDelay.unref === "function") initialDelay.unref();

  rateSyncTimer = setInterval(() => {
    void syncCryptoAssetRates().catch((err) => {
      logger.warn({ err }, "crypto_rate_sync_scheduled_run_failed");
    });
  }, INTERVAL_MS);
  if (typeof rateSyncTimer.unref === "function") rateSyncTimer.unref();
}
