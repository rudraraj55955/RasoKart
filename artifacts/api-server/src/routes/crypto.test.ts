import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculateCryptoOrder,
  generateCryptoReference,
  isValidTxHash,
  isValidWalletAddress,
  normalizeTxHash,
} from "./crypto";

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
});
