import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeInrMoney, verifyPayinAmountMatch } from "./payinAmountGuard";

describe("payinAmountGuard — fail-closed UPI webhook amount verification", () => {
  it("normalizes valid INR decimal strings to 2 decimal places", () => {
    assert.equal(normalizeInrMoney("100"), "100.00");
    assert.equal(normalizeInrMoney(100), "100.00");
    assert.equal(normalizeInrMoney("100.5"), "100.50");
    assert.equal(normalizeInrMoney("0100.05"), "100.05");
    assert.equal(normalizeInrMoney(" 2500.00 "), "2500.00");
  });

  it("rejects malformed, negative, zero, or >2-decimal amounts", () => {
    assert.equal(normalizeInrMoney(null), null);
    assert.equal(normalizeInrMoney(undefined), null);
    assert.equal(normalizeInrMoney(""), null);
    assert.equal(normalizeInrMoney("NaN"), null);
    assert.equal(normalizeInrMoney("-100"), null);
    assert.equal(normalizeInrMoney("100.123"), null);
    assert.equal(normalizeInrMoney("1e3"), null);
    assert.equal(normalizeInrMoney("1,000.00"), null);
  });

  it("accepts exact matches across equivalent string/number representations", () => {
    const res1 = verifyPayinAmountMatch("1000", "1000.00");
    assert.equal(res1.ok, true);
    if (res1.ok) {
      assert.equal(res1.normalizedAmount, "1000.00");
      assert.equal(res1.numericAmount, 1000);
    }

    const res2 = verifyPayinAmountMatch(499.5, "499.50");
    assert.equal(res2.ok, true);
    if (res2.ok) {
      assert.equal(res2.normalizedAmount, "499.50");
    }
  });

  it("rejects underpayment, overpayment, and 1-paise mismatches (fail-closed)", () => {
    const underpay = verifyPayinAmountMatch("1.00", "10000.00");
    assert.equal(underpay.ok, false);

    const onePaiseOff = verifyPayinAmountMatch("999.99", "1000.00");
    assert.equal(onePaiseOff.ok, false);

    const overpay = verifyPayinAmountMatch("1000.01", "1000.00");
    assert.equal(overpay.ok, false);
  });

  it("rejects missing, zero, or invalid webhook amounts even when stored order amount is valid", () => {
    assert.equal(verifyPayinAmountMatch(undefined, "500.00").ok, false);
    assert.equal(verifyPayinAmountMatch(null, "500.00").ok, false);
    assert.equal(verifyPayinAmountMatch("0", "500.00").ok, false);
    assert.equal(verifyPayinAmountMatch("0.00", "500.00").ok, false);
    assert.equal(verifyPayinAmountMatch("abc", "500.00").ok, false);
  });

  it("rejects invalid or zero stored order amounts", () => {
    assert.equal(verifyPayinAmountMatch("500.00", "0.00").ok, false);
    assert.equal(verifyPayinAmountMatch("500.00", null).ok, false);
  });
});
