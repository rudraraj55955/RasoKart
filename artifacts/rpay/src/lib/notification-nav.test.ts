import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { notifNavTarget } from "./notification-nav";

describe("notifNavTarget — verified registered Admin & Merchant notification routes", () => {
  it("routes verification notifications to /admin/merchant-verifications (even when body mentions KYC)", () => {
    assert.equal(
      notifNavTarget("verification_submitted", null, true, "New verification application", "Verify merchant KYC application"),
      "/admin/merchant-verifications",
    );
    assert.equal(
      notifNavTarget("general", null, true, "Merchant verification awaiting review", ""),
      "/admin/merchant-verifications",
    );
    assert.equal(
      notifNavTarget("verification_approved", null, false, "Verification approved", ""),
      "/merchant/verification",
    );
  });

  it("routes reconciliation report alerts to /admin/reconciliation (with runId when present)", () => {
    assert.equal(
      notifNavTarget("reconciliation_email_failed", null, true, "Reconciliation Report Email Failed", "Run #139"),
      "/admin/reconciliation",
    );
    assert.equal(
      notifNavTarget("reconciliation_email_failed", { runId: 139 }, true, "Reconciliation Report Email Failed", ""),
      "/admin/reconciliation?run=139",
    );
  });

  it("routes webhook, KYC, merchant, payout, deposit, plan, and banking notifications to registered routes", () => {
    assert.equal(notifNavTarget("webhook_failure", null, false), "/merchant/webhook");
    assert.equal(notifNavTarget("webhook_failure", null, true), "/admin/webhook-logs");
    assert.equal(notifNavTarget("kyc_submitted", null, true), "/admin/kyc-review");
    assert.equal(notifNavTarget("merchant_registered", null, true), "/admin/merchants?status=pending");
    assert.equal(notifNavTarget("payout_failed", null, true), "/admin/payouts");
    assert.equal(notifNavTarget("deposit_credited", null, true), "/admin/deposits");
    assert.equal(notifNavTarget("plan_expiring", null, false), "/merchant/plan");
    assert.equal(notifNavTarget("banking_alert", null, true), "/admin/banking");
  });
});
