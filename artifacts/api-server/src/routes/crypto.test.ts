import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  calculateCryptoOrder,
  generateCryptoReference,
  isValidTxHash,
  isValidWalletAddress,
  normalizeTxHash,
} from "./crypto";
import {
  applyRateMarkup,
  parseCoinGeckoInrPrices,
  computeBinanceInrPrices,
} from "../services/cryptoRateSync";
import {
  canonicalizeNowPaymentsPayload,
  verifyNowPaymentsSignature,
  verifyCoinPaymentsSignature,
} from "./cryptoWebhook";
import { mapAssetToProviderCurrency } from "../services/cryptoProviderClient";

describe("crypto payments helpers", () => {
  it("calculates deposit INR → crypto with fee deduction", () => {
    const res = calculateCryptoOrder({
      direction: "deposit",
      inrAmount: 8650,
      inrRate: 86.5,
      feePct: 0.5,
    });
    assert.equal(res.inrAmount, 8650);
    assert.equal(res.cryptoAmount, 100);
    assert.equal(res.feeInr, 43.25);
    assert.equal(res.netInrAmount, 8606.75);
  });

  it("calculates payout crypto → INR with fee added to wallet debit", () => {
    const res = calculateCryptoOrder({
      direction: "payout",
      cryptoAmount: 100,
      inrRate: 86.5,
      feePct: 0.75,
    });
    assert.equal(res.cryptoAmount, 100);
    assert.equal(res.inrAmount, 8650);
    assert.equal(res.feeInr, 64.88);
    assert.equal(res.netInrAmount, 8714.88);
  });

  it("rejects zero or negative rates and amounts", () => {
    assert.throws(() =>
      calculateCryptoOrder({ direction: "deposit", inrAmount: 1000, inrRate: 0, feePct: 0.5 })
    );
    assert.throws(() =>
      calculateCryptoOrder({ direction: "deposit", inrAmount: -50, inrRate: 86.5, feePct: 0.5 })
    );
  });

  it("validates wallet addresses by network", () => {
    // TRC-20 (34 chars starting with T)
    assert.equal(isValidWalletAddress("TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL", "TRC-20"), true);
    assert.equal(isValidWalletAddress("0x742d35Cc6634C0532925a3b844Bc454e4438f44e", "TRC-20"), false);

    // ERC-20 / BEP-20 / Ethereum (0x + 40 hex)
    assert.equal(isValidWalletAddress("0x742d35Cc6634C0532925a3b844Bc454e4438f44e", "ERC-20"), true);
    assert.equal(isValidWalletAddress("0x742d35Cc6634C0532925a3b844Bc454e4438f44e", "BEP-20"), true);
    assert.equal(isValidWalletAddress("0xinvalid", "ERC-20"), false);

    // Bitcoin (lowercase Bech32, uppercase Bech32, legacy; reject mixed-case Bech32)
    assert.equal(isValidWalletAddress("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", "Bitcoin"), true);
    assert.equal(isValidWalletAddress("BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ", "Bitcoin"), true);
    assert.equal(isValidWalletAddress("Bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", "Bitcoin"), false);
    assert.equal(isValidWalletAddress("1BoatSLRHtKNngkdXEeobR76b53LETtpyT", "Bitcoin"), true);
    assert.equal(isValidWalletAddress("not-a-btc-address", "Bitcoin"), false);
  });

  it("validates & canonicalizes blockchain TXIDs and generates distinct prefixed references", () => {
    assert.equal(isValidTxHash("a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90"), true);
    assert.equal(
      normalizeTxHash("  0xAbCdEf1234567890ABCDEF1234567890  "),
      "0xabcdef1234567890abcdef1234567890",
    );
    assert.equal(isValidTxHash("short"), false);
    assert.equal(isValidTxHash("invalid hash with spaces 1234567890"), false);

    const depRef = generateCryptoReference("deposit");
    const payRef = generateCryptoReference("payout");
    assert.ok(depRef.startsWith("CRKD-"));
    assert.ok(payRef.startsWith("CRKP-"));
    assert.notEqual(depRef, payRef);
  });

  it("applies live rate markup and parses CoinGecko & Binance spot rates", () => {
    assert.equal(applyRateMarkup(85, 1.5), 86.275);
    assert.equal(applyRateMarkup(100, 0), 100);
    assert.throws(() => applyRateMarkup(0, 1));

    const cg = parseCoinGeckoInrPrices({
      tether: { inr: 84.5 },
      bitcoin: { inr: 8100000 },
      ethereum: { inr: 290000 },
    });
    assert.equal(cg.USDT, 84.5);
    assert.equal(cg.BTC, 8100000);
    assert.equal(cg.ETH, 290000);

    const bn = computeBinanceInrPrices(84.5, [
      { symbol: "BTCUSDT", price: "95000" },
      { symbol: "ETHUSDT", price: "3400" },
      { symbol: "POLUSDT", price: "0.5" },
    ]);
    assert.equal(bn.USDT, 84.5);
    assert.equal(bn.BTC, 8027500);
    assert.equal(bn.ETH, 287300);
    assert.equal(bn.POL, 42.25);
    assert.equal(bn.MATIC, 42.25);
    assert.equal(mapAssetToProviderCurrency("nowpayments", "USDT", "TRC-20"), "usdttrc20");
    assert.equal(mapAssetToProviderCurrency("nowpayments", "USDT", "BEP-20"), "usdtbep20");
    assert.equal(mapAssetToProviderCurrency("coinpayments", "USDT", "TRC-20"), "USDT.TRC20");
  });

  it("verifies NOWPayments and CoinPayments HMAC-SHA512 webhook signatures", () => {
    const secret = "super-secret-ipn-key";
    const npPayload = { z_field: "last", a_field: 123, nested: { b: 2, a: 1 } };
    const canonical = JSON.stringify(canonicalizeNowPaymentsPayload(npPayload));
    const npSig = createHmac("sha512", secret).update(canonical, "utf8").digest("hex");

    assert.equal(verifyNowPaymentsSignature(npPayload, npSig, secret), true);
    assert.equal(verifyNowPaymentsSignature(npPayload, "bad-sig", secret), false);
    assert.equal(verifyNowPaymentsSignature({ ...npPayload, a_field: 999 }, npSig, secret), false);

    const cpRaw = Buffer.from("status=100&invoice=CRKD-1&received_amount=10.5", "utf8");
    const cpSig = createHmac("sha512", secret).update(cpRaw).digest("hex");
    assert.equal(verifyCoinPaymentsSignature(cpRaw, cpSig, secret), true);
    assert.equal(verifyCoinPaymentsSignature(cpRaw, "deadbeef", secret), false);
  });
});
