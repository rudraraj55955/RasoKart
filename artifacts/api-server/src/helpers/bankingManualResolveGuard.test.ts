import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  executeManualBankingResolution,
  isManualResolveEligibleService,
  validateManualBankingResolution,
  type ManualResolveTxnSnapshot,
} from "./bankingManualResolveGuard";

describe("bankingManualResolveGuard — service restriction, bank proof & idempotency", () => {
  it("allows manual resolution ONLY for DMT and AEPS Cash Withdrawal (cw)", () => {
    assert.equal(isManualResolveEligibleService("dmt", "imps"), true);
    assert.equal(isManualResolveEligibleService("dmt", "neft"), true);
    assert.equal(isManualResolveEligibleService("aeps", "cw"), true);

    assert.equal(isManualResolveEligibleService("recharge", "prepaid"), false);
    assert.equal(isManualResolveEligibleService("bbps", "bill_pay"), false);
    assert.equal(isManualResolveEligibleService("aeps_payout", "imps"), false);
    assert.equal(isManualResolveEligibleService("aeps", "be"), false);
    assert.equal(isManualResolveEligibleService("aeps", "ms"), false);
    assert.equal(isManualResolveEligibleService("aeps", "standard"), false);
  });

  it("rejects resolution without explicit bankConfirmed === true", () => {
    const res1 = validateManualBankingResolution({
      targetStatus: "SUCCESS",
      bankConfirmed: false,
      bankRrn: "434512987654",
      reason: "Confirmed in bank portal",
    });
    assert.equal(res1.ok, false);

    const res2 = validateManualBankingResolution({
      targetStatus: "FAILED",
      bankConfirmed: undefined,
      bankRrn: "",
      reason: "Bank confirmed reversal #998877",
    });
    assert.equal(res2.ok, false);
  });

  it("rejects SUCCESS without verified Bank RRN / UTR (min 6 chars)", () => {
    assert.equal(
      validateManualBankingResolution({
        targetStatus: "SUCCESS",
        bankConfirmed: true,
        bankRrn: "",
        reason: "",
      }).ok,
      false,
    );
    assert.equal(
      validateManualBankingResolution({
        targetStatus: "SUCCESS",
        bankConfirmed: true,
        bankRrn: "12345",
        reason: "",
      }).ok,
      false,
    );
  });

  it("rejects FAILED/REFUND without bank confirmation reason (min 8 chars)", () => {
    assert.equal(
      validateManualBankingResolution({
        targetStatus: "FAILED",
        bankConfirmed: true,
        bankRrn: "",
        reason: "short",
      }).ok,
      false,
    );
  });

  it("blocks non-eligible services (recharge, bbps, aeps_payout, aeps/be) at server execution with ZERO wallet settlements", async () => {
    const disallowed: Array<[string, string]> = [
      ["recharge", "prepaid"],
      ["bbps", "bill_pay"],
      ["aeps_payout", "imps"],
      ["aeps", "be"],
      ["aeps", "ms"],
    ];

    for (const [serviceType, subType] of disallowed) {
      let dmtCalls = 0;
      let aepsCalls = 0;
      let auditCalls = 0;

      const res = await executeManualBankingResolution(
        `TXN-${serviceType}-${subType}`,
        {
          targetStatus: "SUCCESS",
          bankConfirmed: true,
          bankRrn: "434512987654",
          reason: "Verified in portal",
        },
        {
          findByTxnId: async () => ({
            id: 1,
            txnId: `TXN-${serviceType}-${subType}`,
            serviceType,
            subType,
            environment: "live",
            status: "PENDING",
          }),
          settleAepsCashWithdrawal: async () => {
            aepsCalls += 1;
            return { status: "SUCCESS" };
          },
          settleDmt: async () => {
            dmtCalls += 1;
            return { status: "SUCCESS" };
          },
          writeAuditLog: async () => {
            auditCalls += 1;
          },
        },
      );

      assert.equal(res.ok, false, `Expected ${serviceType}/${subType} to be rejected`);
      if (!res.ok) assert.equal(res.statusCode, 400);
      assert.equal(dmtCalls, 0);
      assert.equal(aepsCalls, 0);
      assert.equal(auditCalls, 0);
    }
  });

  it("never settles without bank confirmation even for eligible DMT/AEPS CW transactions", async () => {
    let settleCalls = 0;
    const res = await executeManualBankingResolution(
      "DMT-PENDING-1",
      {
        targetStatus: "FAILED",
        bankConfirmed: false,
        bankRrn: "",
        reason: "Bank confirmed reversal #123456",
      },
      {
        findByTxnId: async () => ({
          id: 10,
          txnId: "DMT-PENDING-1",
          serviceType: "dmt",
          subType: "imps",
          environment: "live",
          status: "PENDING",
        }),
        settleAepsCashWithdrawal: async () => {
          settleCalls += 1;
          return { status: "FAILED" };
        },
        settleDmt: async () => {
          settleCalls += 1;
          return { status: "REFUNDED" };
        },
        writeAuditLog: async () => {},
      },
    );

    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.statusCode, 400);
    assert.equal(settleCalls, 0);
  });

  it("prevents duplicate credit when AEPS Cash Withdrawal SUCCESS is replayed twice", async () => {
    const store: ManualResolveTxnSnapshot = {
      id: 21,
      txnId: "AEPS-CW-100",
      serviceType: "aeps",
      subType: "cw",
      environment: "live",
      status: "PENDING",
    };
    let walletCreditCount = 0;
    let auditCount = 0;

    const deps = {
      findByTxnId: async () => ({ ...store }),
      settleAepsCashWithdrawal: async () => {
        if (store.status !== "PENDING") return null;
        store.status = "SUCCESS";
        walletCreditCount += 1;
        return { status: "SUCCESS" };
      },
      settleDmt: async () => {
        throw new Error("AEPS CW must not call DMT settlement");
      },
      writeAuditLog: async () => {
        auditCount += 1;
      },
    };

    const payload = {
      targetStatus: "SUCCESS",
      bankConfirmed: true,
      bankRrn: "434512987654",
      reason: "Confirmed settled via NPCI",
    };

    const first = await executeManualBankingResolution("AEPS-CW-100", payload, deps);
    assert.equal(first.ok, true);
    assert.equal(walletCreditCount, 1);
    assert.equal(auditCount, 1);

    const second = await executeManualBankingResolution("AEPS-CW-100", payload, deps);
    assert.equal(second.ok, false);
    if (!second.ok) assert.equal(second.statusCode, 409);
    assert.equal(walletCreditCount, 1, "Replay MUST NOT create a second AEPS credit");
    assert.equal(auditCount, 1);
  });

  it("prevents duplicate refund when DMT FAILED/REFUND is replayed twice", async () => {
    const store: ManualResolveTxnSnapshot = {
      id: 22,
      txnId: "DMT-IMPS-200",
      serviceType: "dmt",
      subType: "imps",
      environment: "live",
      status: "PENDING",
    };
    let walletRefundCount = 0;
    let auditCount = 0;

    const deps = {
      findByTxnId: async () => ({ ...store }),
      settleAepsCashWithdrawal: async () => {
        throw new Error("DMT must not call AEPS CW settlement");
      },
      settleDmt: async () => {
        if (store.status !== "PENDING") return null;
        store.status = "REFUNDED";
        walletRefundCount += 1;
        return { status: "REFUNDED" };
      },
      writeAuditLog: async () => {
        auditCount += 1;
      },
    };

    const payload = {
      targetStatus: "FAILED",
      bankConfirmed: true,
      bankRrn: "",
      reason: "Confirmed failed & reversed in bank portal #88412",
    };

    const first = await executeManualBankingResolution("DMT-IMPS-200", payload, deps);
    assert.equal(first.ok, true);
    assert.equal(walletRefundCount, 1);
    assert.equal(auditCount, 1);

    const second = await executeManualBankingResolution("DMT-IMPS-200", payload, deps);
    assert.equal(second.ok, false);
    if (!second.ok) assert.equal(second.statusCode, 409);
    assert.equal(walletRefundCount, 1, "Replay MUST NOT create a second DMT refund");
    assert.equal(auditCount, 1);
  });
});
