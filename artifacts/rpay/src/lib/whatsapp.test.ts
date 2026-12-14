import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeWhatsAppDigits, buildWhatsAppUrl } from "./whatsapp.ts";

describe("whatsapp link normalization", () => {
  it("strips stray leading 0 on Indian numbers so wa.me has no extra 0", () => {
    assert.equal(normalizeWhatsAppDigits("09876543210"), "919876543210");
    assert.equal(normalizeWhatsAppDigits("0 98765-43210"), "919876543210");
    assert.equal(normalizeWhatsAppDigits("+91 09876543210"), "919876543210");
    assert.equal(normalizeWhatsAppDigits("9109876543210"), "919876543210");
    assert.equal(normalizeWhatsAppDigits("00919876543210"), "919876543210");
    assert.equal(normalizeWhatsAppDigits("009109876543210"), "919876543210");
  });

  it("handles 10-digit and already-prefixed +91 numbers without duplicating 91", () => {
    assert.equal(normalizeWhatsAppDigits("9876543210"), "919876543210");
    assert.equal(normalizeWhatsAppDigits("+91 98765 43210"), "919876543210");
    assert.equal(normalizeWhatsAppDigits("919876543210"), "919876543210");
    assert.equal(buildWhatsAppUrl("09876543210"), "https://wa.me/919876543210");
    assert.equal(buildWhatsAppUrl(""), "");
    assert.equal(buildWhatsAppUrl(null), "");
  });
});
