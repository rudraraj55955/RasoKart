import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseSmartPayoutText, findRecentDuplicatePayout } from "./payout-smart-parser.ts";

describe("parseSmartPayoutText", () => {
  it("parses a full WhatsApp multi-line bank message in one shot", () => {
    const msg = `
      Name: Rajkumar Sharma
      A/C No: 5010 0428 9102 34
      IFSC: hdfc0001234
      Bank: HDFC Bank
      Mobile: +91 9876543210
      Amount: Rs. 25,000
      Remark: Vendor settlement
    `;
    const parsed = parseSmartPayoutText(msg);
    assert.equal(parsed.beneficiaryName, "Rajkumar Sharma");
    assert.equal(parsed.accountNumber, "50100428910234");
    assert.equal(parsed.ifsc, "HDFC0001234");
    assert.equal(parsed.bankName, "HDFC Bank");
    assert.equal(parsed.mobile, "9876543210");
    assert.equal(parsed.amount, "25000");
    assert.equal(parsed.remark, "Vendor settlement");
    assert.equal(parsed.suggestedMode, "IMPS");
  });

  it("parses an unstructured single-line bank + mobile dump and fixes OCR O->0 in IFSC", () => {
    const parsed = parseSmartPayoutText("Rudraraj Enterprises 50100428910234 SBINO004321 9876543210 ₹12500");
    assert.equal(parsed.beneficiaryName, "Rudraraj Enterprises");
    assert.equal(parsed.accountNumber, "50100428910234");
    assert.equal(parsed.ifsc, "SBIN0004321");
    assert.equal(parsed.mobile, "9876543210");
    assert.equal(parsed.amount, "12500");
    assert.equal(parsed.suggestedMode, "IMPS");
  });

  it("parses a full UPI QR URI payload", () => {
    const parsed = parseSmartPayoutText("upi://pay?pa=rudraraj@okhdfcbank&pn=Rudraraj%20Enterprises&am=4500.50&tn=Order%2099");
    assert.equal(parsed.upiId, "rudraraj@okhdfcbank");
    assert.equal(parsed.beneficiaryName, "Rudraraj Enterprises");
    assert.equal(parsed.amount, "4500.5");
    assert.equal(parsed.remark, "Order 99");
    assert.equal(parsed.suggestedMode, "UPI");
  });

  it("extracts standalone UPI ID while ignoring normal email addresses", () => {
    const parsed = parseSmartPayoutText("Contact: user@gmail.com | Pay UPI: merchant99@ybl ₹500");
    assert.equal(parsed.upiId, "merchant99@ybl");
    assert.equal(parsed.amount, "500");
    assert.equal(parsed.suggestedMode, "UPI");
  });
});

describe("findRecentDuplicatePayout", () => {
  it("flags an identical account + amount payout within 10 minutes", () => {
    const now = Date.parse("2026-12-28T10:10:00Z");
    const rows = [
      { id: 1, transferId: "RKPAY-1", accountNumber: "50100428910234", amount: "25000", status: "SUCCESS", createdAt: "2026-12-28T10:06:00Z" },
      { id: 2, transferId: "RKPAY-2", accountNumber: "50100428910234", amount: "1000", status: "FAILED", createdAt: "2026-12-28T10:09:00Z" },
    ];
    const hit = findRecentDuplicatePayout(rows, { accountNumber: "50100428910234", amount: 25000 }, now);
    assert.ok(hit);
    assert.equal(hit?.row.transferId, "RKPAY-1");
    assert.equal(hit?.ageMinutes, 4);

    // Failed payouts should not trigger duplicate warning
    const failedHit = findRecentDuplicatePayout(rows, { accountNumber: "50100428910234", amount: 1000 }, now);
    assert.equal(failedHit, null);
  });
});
