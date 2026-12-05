import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { BankingCommissionSlab } from "@workspace/db";
import {
  buildCallbackUrl,
  calculateBankingCharges,
  executeAepsPayout,
  executeRecharge,
  generateBankingTxnId,
  normalizeUpstreamStatus,
  payBbpsBill,
  testCodeCraftsConnection,
  type CodeCraftsClientContext,
} from "./codecraftsClient";

function makeSlab(partial: Partial<BankingCommissionSlab>): BankingCommissionSlab {
  return {
    id: 1,
    serviceType: "recharge",
    planScope: "ALL",
    label: "Default Slab",
    minAmount: "10.00",
    maxAmount: "10000.00",
    chargeKind: "commission",
    calcMode: "percent",
    value: "1.5000",
    agentSharePct: "20.00",
    isActive: true,
    updatedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  };
}

const SANDBOX_CTX: CodeCraftsClientContext = {
  baseUrl: "https://partner.codecraftsdigisoft.com",
  environment: "sandbox",
  apiKey: "",
  callbackBaseUrl: "https://rasokart.com",
  webhookSecret: "sec_test_1234567890",
};

describe("codecraftsClient helpers & sandbox simulator", () => {
  it("generates unique strictly-alphanumeric txn IDs compatible with BBPS (10-50) and Recharge (<=40)", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const id = generateBankingTxnId("RKB");
      assert.match(id, /^[A-Z0-9]{10,40}$/);
      assert.ok(id.startsWith("RKB"));
      seen.add(id);
    }
    assert.equal(seen.size, 200);
  });

  it("calculates percent commission & agent share and prefers exact merchant plan slab over ALL", () => {
    const slabs = [
      makeSlab({ id: 1, planScope: "ALL", value: "1.5000", agentSharePct: "20.00" }),
      makeSlab({ id: 2, planScope: "Gold", value: "2.5000", agentSharePct: "10.00" }),
    ];

    const goldRes = calculateBankingCharges(1000, slabs, "recharge", "Gold");
    assert.equal(goldRes.matchedSlabId, 2);
    assert.equal(goldRes.commissionInr, 25);
    assert.equal(goldRes.chargeInr, 0);
    assert.equal(goldRes.netDebitInr, 1000);
    assert.equal(goldRes.agentCommissionInr, 2.5);

    const starterRes = calculateBankingCharges(1000, slabs, "recharge", "Starter");
    assert.equal(starterRes.matchedSlabId, 1);
    assert.equal(starterRes.commissionInr, 15);
    assert.equal(starterRes.agentCommissionInr, 3);
  });

  it("calculates flat surcharge on AEPS payout and adds it to netDebitInr", () => {
    const slabs = [
      makeSlab({
        id: 10,
        serviceType: "aeps_payout",
        minAmount: "300.00",
        maxAmount: "25000.00",
        chargeKind: "surcharge",
        calcMode: "flat",
        value: "5.0000",
        agentSharePct: "20.00",
      }),
    ];

    const res = calculateBankingCharges(5000, slabs, "aeps_payout", "Gold");
    assert.equal(res.chargeInr, 5);
    assert.equal(res.commissionInr, 0);
    assert.equal(res.netDebitInr, 5005);
    assert.equal(res.agentCommissionInr, 1);
  });

  it("ignores inactive slabs and out-of-range amounts", () => {
    const slabs = [
      makeSlab({ id: 3, isActive: false, value: "5.0000" }),
      makeSlab({ id: 4, minAmount: "5000.00", maxAmount: "10000.00", value: "2.0000" }),
    ];
    const res = calculateBankingCharges(500, slabs, "recharge", "ALL");
    assert.equal(res.matchedSlabId, null);
    assert.equal(res.commissionInr, 0);
    assert.equal(res.chargeInr, 0);
    assert.equal(res.netDebitInr, 500);
  });

  it("builds signed callback URLs only when webhook secret is present", () => {
    const url = buildCallbackUrl(SANDBOX_CTX, "aeps-payout");
    assert.equal(
      url,
      "https://rasokart.com/api/banking/webhooks/aeps-payout?token=sec_test_1234567890",
    );
    const missing = buildCallbackUrl({ ...SANDBOX_CTX, webhookSecret: "" }, "recharge");
    assert.equal(missing, undefined);
  });

  it("treats HTTP 503 / 500 without explicit transaction status as indeterminate (never FAILED/refundable)", () => {
    const res503 = normalizeUpstreamStatus(undefined, 503, undefined);
    assert.equal(res503.status, "ERROR");
    assert.equal(res503.safeToRefund, false);

    const res422 = normalizeUpstreamStatus(undefined, 422, false);
    assert.equal(res422.status, "ERROR");
    assert.equal(res422.safeToRefund, true);

    const resFailed = normalizeUpstreamStatus("FAILED", 200, false);
    assert.equal(resFailed.status, "FAILED");
    assert.equal(resFailed.safeToRefund, true);
  });

  it("matches contiguous fractional-rupee payout slabs without a ₹25,000.01–₹25,000.99 gap", () => {
    const slabs = [
      makeSlab({
        id: 10,
        serviceType: "aeps_payout",
        minAmount: "300.00",
        maxAmount: "25000.00",
        chargeKind: "surcharge",
        calcMode: "flat",
        value: "5.0000",
      }),
      makeSlab({
        id: 11,
        serviceType: "aeps_payout",
        minAmount: "25000.01",
        maxAmount: "200000.00",
        chargeKind: "surcharge",
        calcMode: "flat",
        value: "10.0000",
      }),
    ];
    const frac = calculateBankingCharges(25000.5, slabs, "aeps_payout", "ALL");
    assert.equal(frac.matchedSlabId, 11);
    assert.equal(frac.chargeInr, 10);
    assert.equal(frac.netDebitInr, 25010.5);
  });

  it("simulates sandbox recharge, BBPS bill pay, and AEPS payout success & 0000 failure paths", async () => {
    const conn = await testCodeCraftsConnection(SANDBOX_CTX);
    assert.equal(conn.ok, true);
    assert.equal(conn.environment, "sandbox");

    const rOk = await executeRecharge(SANDBOX_CTX, {
      mobile: "9876543210",
      amount: 299,
      operatorCode: "1",
      txnId: "RKRTEST00001",
    });
    assert.equal(rOk.status, "SUCCESS");

    const rFail = await executeRecharge(SANDBOX_CTX, {
      mobile: "9876500000",
      amount: 299,
      operatorCode: "1",
      txnId: "RKRTEST00002",
    });
    assert.equal(rFail.status, "FAILED");

    const bOk = await payBbpsBill(SANDBOX_CTX, {
      orderId: "RKBTEST00001",
      serviceId: "103",
      opcode: "213",
      amount: 1250,
      customerFields: { CUSTNO: "1234567890" },
    });
    assert.equal(bOk.status, "SUCCESS");

    const pOk = await executeAepsPayout(SANDBOX_CTX, {
      txnId: "RKPTEST00001",
      benIFSC: "HDFC0000123",
      benAccount: "123456789012",
      benName: "Test Merchant",
      amount: 500,
      benMobile: "9876543210",
      bankName: "HDFC Bank",
      dmtMode: 1,
    });
    assert.equal(pOk.status, "SUCCESS");
  });
});
