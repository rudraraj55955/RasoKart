import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { truncateChartLabel, formatMerchantAppliedDate } from "./admin-ui-format.ts";

describe("truncateChartLabel", () => {
  it("returns em-dash for empty or nullish values", () => {
    assert.equal(truncateChartLabel(""), "—");
    assert.equal(truncateChartLabel("   "), "—");
    assert.equal(truncateChartLabel(null), "—");
    assert.equal(truncateChartLabel(undefined), "—");
  });

  it("preserves short merchant names unchanged", () => {
    assert.equal(truncateChartLabel("Ram infotech", 14), "Ram infotech");
    assert.equal(truncateChartLabel("RasoKart", 14), "RasoKart");
  });

  it("truncates long merchant names with a trailing ellipsis within maxChars", () => {
    const out = truncateChartLabel("Nickey Collection Private Limited", 14);
    assert.equal(out.endsWith("…"), true);
    assert.ok(out.length <= 14);
    assert.equal(out, "Nickey Collec…");
  });

  it("collapses internal whitespace before measuring", () => {
    assert.equal(truncateChartLabel("  Rudraraj   Enterprises  ", 14), "Rudraraj Ente…");
  });
});

describe("formatMerchantAppliedDate", () => {
  it("returns em-dash for empty or invalid timestamps", () => {
    assert.equal(formatMerchantAppliedDate(null), "—");
    assert.equal(formatMerchantAppliedDate(undefined), "—");
    assert.equal(formatMerchantAppliedDate("not-a-date"), "—");
  });

  it("formats valid ISO dates into a readable dd MMM yyyy, hh:mm a string", () => {
    const formatted = formatMerchantAppliedDate("2026-12-25T12:00:00.000Z");
    assert.match(formatted, /^\d{2} [A-Z][a-z]{2} 2026, \d{2}:\d{2} [AP]M$/);
  });
});
