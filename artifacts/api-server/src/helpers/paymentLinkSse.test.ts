import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatSseEvent,
  isTerminalCheckoutState,
  buildStatusFingerprint,
  SSE_POLL_INTERVAL_MS,
  SSE_MAX_DURATION_MS,
} from "./paymentLinkSse";

describe("paymentLinkSse helpers", () => {
  it("formats SSE frames cleanly and strips CR/LF from event names", () => {
    const frame = formatSseEvent("status\r\ninjected", { status: "success", txnId: 42 });
    assert.equal(frame, 'event: statusinjected\ndata: {"status":"success","txnId":42}\n\n');
  });

  it("detects terminal transaction statuses", () => {
    assert.equal(isTerminalCheckoutState("success", "active"), true);
    assert.equal(isTerminalCheckoutState("rejected", "active"), true);
    assert.equal(isTerminalCheckoutState("failed", "active"), true);
    assert.equal(isTerminalCheckoutState("pending_verification", "active"), false);
  });

  it("detects terminal link statuses when no txnId is tracked", () => {
    assert.equal(isTerminalCheckoutState(null, "completed"), true);
    assert.equal(isTerminalCheckoutState(null, "expired"), true);
    assert.equal(isTerminalCheckoutState(null, "inactive"), true);
    assert.equal(isTerminalCheckoutState(null, "active"), false);
    assert.equal(isTerminalCheckoutState(null, "pending_verification"), false);
  });

  it("builds deterministic fingerprints for deduplicating unchanged snapshots", () => {
    const a = buildStatusFingerprint({
      slug: "demo-1",
      txnId: 7,
      status: "pending_verification",
      linkStatus: "pending_verification",
      amount: "500.00",
      utr: "417810123456",
      updatedAt: "2026-12-21T10:00:00.000Z",
    });
    const b = buildStatusFingerprint({
      slug: "demo-1",
      txnId: 7,
      status: "success",
      linkStatus: "completed",
      amount: "500.00",
      utr: "417810123456",
      updatedAt: "2026-12-21T10:00:05.000Z",
    });
    assert.notEqual(a, b);
    assert.ok(SSE_POLL_INTERVAL_MS >= 1_000 && SSE_MAX_DURATION_MS <= 600_000);
  });
});
