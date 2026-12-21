import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildUpiId,
  buildUpiUrl,
  getBankHandle,
  buildStaticUpiPayload,
  parseUpiPayload,
  buildUpiAppIntents,
  formatCheckoutCountdown,
} from "./upi.ts";

describe("getBankHandle", () => {
  it("maps known IFSC prefixes to their registered UPI handle", () => {
    assert.equal(getBankHandle("HDFC0001234"), "hdfc");
    assert.equal(getBankHandle("ICIC0001234"), "icici");
    assert.equal(getBankHandle("SBIN0001234"), "sbi");
    assert.equal(getBankHandle("UTIB0001234"), "axisbank");
    assert.equal(getBankHandle("KKBK0001234"), "kotak");
    assert.equal(getBankHandle("YESB0001234"), "yesbank");
    assert.equal(getBankHandle("IDFB0001234"), "idfcbank");
    assert.equal(getBankHandle("RATN0001234"), "rblbank");
    assert.equal(getBankHandle("FDRL0001234"), "federalbank");
  });

  it("falls back to lowercased 4-char prefix for unknown banks", () => {
    assert.equal(getBankHandle("XYZB0001234"), "xyzb");
  });

  it("is case-insensitive for the IFSC input", () => {
    assert.equal(getBankHandle("hdfc0001234"), "hdfc");
    assert.equal(getBankHandle("Icic0001234"), "icici");
  });
});

describe("buildUpiId", () => {
  it("produces {accountNumber}@{bankHandle} format — not full IFSC", () => {
    assert.equal(
      buildUpiId("9876543210001234", "HDFC0001234"),
      "9876543210001234@hdfc",
    );
  });

  it("uses the UPI handle, not the full IFSC string", () => {
    const upiId = buildUpiId("1234567890", "ICIC0000001");
    assert.ok(!upiId.includes("ICIC0000001"), "Should not contain raw IFSC");
    assert.equal(upiId, "1234567890@icici");
  });

  it("works for SBI", () => {
    assert.equal(
      buildUpiId("000123456789", "SBIN0012345"),
      "000123456789@sbi",
    );
  });

  it("works for Axis Bank (UTIB prefix)", () => {
    assert.equal(
      buildUpiId("555000123456", "UTIB0000001"),
      "555000123456@axisbank",
    );
  });
});

describe("buildUpiUrl", () => {
  it("produces a valid UPI deep-link with pa, pn, and cu=INR params", () => {
    const url = buildUpiUrl("9876543210001234", "HDFC0001234", "TechMart Pvt Ltd");
    assert.ok(url.startsWith("upi://pay?"), `Expected upi:// scheme, got: ${url}`);
    assert.ok(url.includes("pa="), "Missing pa param");
    assert.ok(url.includes("pn="), "Missing pn param");
    assert.ok(url.includes("cu=INR"), "Missing cu=INR param");
    assert.ok(
      url.includes(encodeURIComponent("9876543210001234@hdfc")),
      "Must contain encoded VPA with bank handle (not full IFSC)",
    );
  });

  it("URL-encodes special characters in payee name", () => {
    const url = buildUpiUrl("111", "ICIC0001234", "Raj & Sons");
    assert.ok(
      url.includes(encodeURIComponent("Raj & Sons")),
      `Special chars must be encoded, url: ${url}`,
    );
  });

  it("URL-encodes the UPI ID in the pa param", () => {
    const url = buildUpiUrl("9999", "HDFC0001234", "Test");
    assert.ok(
      url.includes("pa=" + encodeURIComponent("9999@hdfc")),
    );
  });
});

describe("buildStaticUpiPayload", () => {
  it("builds a clean upi://pay payload with VPA, payee name, amount, and cu=INR", () => {
    const uri = buildStaticUpiPayload({
      upiId: "rasokart@hdfcbank",
      amount: "1250.00",
      payeeName: "RasoKart Store",
      note: "Order #42",
    });
    assert.ok(uri && uri.startsWith("upi://pay?"));
    const parsed = parseUpiPayload(uri);
    assert.equal(parsed?.pa, "rasokart@hdfcbank");
    assert.equal(parsed?.pn, "RasoKart Store");
    assert.equal(parsed?.am, "1250");
    assert.equal(parsed?.cu, "INR");
    assert.equal(parsed?.tn, "Order #42");
  });

  it("rejects empty or invalid VPA without @", () => {
    assert.equal(buildStaticUpiPayload({ upiId: "" }), null);
    assert.equal(buildStaticUpiPayload({ upiId: "not-a-vpa" }), null);
  });

  it("omits non-positive or invalid amount", () => {
    const uri = buildStaticUpiPayload({ upiId: "shop@okaxis", amount: "-50" });
    const parsed = parseUpiPayload(uri);
    assert.equal(parsed?.am, undefined);
  });
});

describe("parseUpiPayload & buildUpiAppIntents", () => {
  it("rejects non-UPI schemes like javascript: or https: to prevent injection", () => {
    assert.equal(parseUpiPayload("javascript:alert(1)"), null);
    assert.equal(parseUpiPayload("https://evil.example/pay?pa=a@b"), null);
    assert.deepEqual(buildUpiAppIntents("javascript:alert(1)"), []);
  });

  it("builds GPay, PhonePe, Paytm, BHIM, and generic UPI intents preserving query params", () => {
    const intents = buildUpiAppIntents("upi://pay?pa=merchant@ybl&pn=Acme+Mart&am=499&cu=INR&tr=ORD99");
    assert.equal(intents.length, 5);
    assert.deepEqual(
      intents.map((i) => i.id),
      ["gpay", "phonepe", "paytm", "bhim", "generic"],
    );
    assert.ok(intents[0].href.startsWith("tez://upi/pay?"));
    assert.ok(intents[1].href.startsWith("phonepe://pay?"));
    assert.ok(intents[2].href.startsWith("paytmmp://pay?"));
    assert.ok(intents[3].href.startsWith("bhim://pay?"));
    assert.ok(intents[4].href.startsWith("upi://pay?"));
    for (const intent of intents) {
      assert.ok(intent.href.includes("pa=merchant%40ybl"));
      assert.ok(intent.href.includes("am=499"));
      assert.ok(intent.href.includes("tr=ORD99"));
    }
  });
});

describe("formatCheckoutCountdown", () => {
  const base = Date.UTC(2026, 11, 21, 10, 0, 0);

  it("returns null for missing or invalid date", () => {
    assert.equal(formatCheckoutCountdown(null, base), null);
    assert.equal(formatCheckoutCountdown("not-a-date", base), null);
  });

  it("flags urgent when <= 5 minutes remaining", () => {
    const state = formatCheckoutCountdown(new Date(base + 125_000).toISOString(), base);
    assert.deepEqual(state, { expired: false, label: "2m 05s left", urgent: true });
  });

  it("returns expired when timestamp is in the past", () => {
    const state = formatCheckoutCountdown(new Date(base - 1_000).toISOString(), base);
    assert.deepEqual(state, { expired: true, label: "Expired", urgent: true });
  });

  it("formats multi-hour countdowns cleanly", () => {
    const state = formatCheckoutCountdown(new Date(base + (3 * 3600 + 25 * 60) * 1000).toISOString(), base);
    assert.deepEqual(state, { expired: false, label: "3h 25m left", urgent: false });
  });
});
