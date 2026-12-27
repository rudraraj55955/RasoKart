import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeIfsc,
  isValidIfsc,
  mapRazorpayIfscPayload,
  extractJsonFromVisionText,
} from "./payoutUtilsLogic.ts";

describe("payoutUtilsLogic", () => {
  it("normalizes IFSC codes and fixes OCR O->0 in 5th position", () => {
    assert.equal(normalizeIfsc(" hdfc0001234 "), "HDFC0001234");
    assert.equal(normalizeIfsc("SBINO004321"), "SBIN0004321");
    assert.equal(isValidIfsc("HDFC0001234"), true);
    assert.equal(isValidIfsc("SBINO004321"), true);
    assert.equal(isValidIfsc("BADIFSC"), false);
  });

  it("maps Razorpay IFSC response cleanly", () => {
    const mapped = mapRazorpayIfscPayload("HDFC0001234", {
      IFSC: "HDFC0001234",
      BANK: "HDFC Bank",
      BRANCH: "MI ROAD JAIPUR",
      CITY: "JAIPUR",
      STATE: "RAJASTHAN",
      IMPS: true,
      NEFT: true,
      RTGS: true,
      UPI: true,
    });
    assert.equal(mapped.valid, true);
    assert.equal(mapped.bank, "HDFC Bank");
    assert.equal(mapped.branch, "MI ROAD JAIPUR");
    assert.equal(mapped.imps, true);
  });

  it("extracts JSON cleanly from fenced vision OCR output", () => {
    const raw = '```json\n{"beneficiaryName":"Rajkumar Sharma","accountNumber":"50100428910234","ifsc":"hdfco001234","mobile":"9876543210","amount":25000}\n```';
    const parsed = extractJsonFromVisionText(raw);
    assert.ok(parsed);
    assert.equal(parsed?.beneficiaryName, "Rajkumar Sharma");
    assert.equal(parsed?.accountNumber, "50100428910234");
    assert.equal(parsed?.ifsc, "HDFC0001234");
    assert.equal(parsed?.amount, "25000");
  });
});
