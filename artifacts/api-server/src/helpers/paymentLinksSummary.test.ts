import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildPaymentLinkSummary, normalizeLinkPaymentBreakdown } from "./paymentLinksSummary.ts";

describe("paymentLinksSummary", () => {
  it("computes account-wide link totals and isolates successful payments from failed/pending attempts", () => {
    const summary = buildPaymentLinkSummary(
      [
        { status: "active", cnt: 24 },
        { status: "inactive", cnt: 6 },
        { status: "completed", cnt: 5 },
        { status: "expired", cnt: 3 },
        { status: "pending_verification", cnt: 2 },
      ],
      [
        { status: "success", cnt: 19 },
        { status: "pending", cnt: 4 },
        { status: "pending_verification", cnt: 2 },
        { status: "failed", cnt: 7 },
      ],
    );

    assert.equal(summary.totalLinks, 40);
    assert.equal(summary.activeLinks, 24);
    assert.equal(summary.inactiveLinks, 6);
    assert.equal(summary.completedLinks, 5);
    assert.equal(summary.expiredLinks, 3);
    assert.equal(summary.pendingVerificationLinks, 2);

    // Failed and pending payments must NEVER be counted as successfulPayments
    assert.equal(summary.successfulPayments, 19);
    assert.equal(summary.pendingPayments, 6);
    assert.equal(summary.failedPayments, 7);
    assert.equal(summary.totalAttempts, 32);
  });

  it("returns zeroed summary when merchant has no links or transactions", () => {
    const summary = buildPaymentLinkSummary([], []);
    assert.equal(summary.totalLinks, 0);
    assert.equal(summary.activeLinks, 0);
    assert.equal(summary.successfulPayments, 0);
    assert.equal(summary.failedPayments, 0);
    assert.equal(summary.pendingPayments, 0);
    assert.equal(summary.totalAttempts, 0);
  });

  it("normalizes per-link payment breakdowns cleanly", () => {
    const b = normalizeLinkPaymentBreakdown({ successful: "3", pending: "1", failed: "2", total: "6" });
    assert.equal(b.successfulPaymentCount, 3);
    assert.equal(b.pendingPaymentCount, 1);
    assert.equal(b.failedPaymentCount, 2);
    assert.equal(b.totalAttemptsCount, 6);
  });
});
