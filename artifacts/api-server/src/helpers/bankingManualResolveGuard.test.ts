import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateManualBankingResolution } from "./bankingManualResolveGuard";

describe("bankingManualResolveGuard — DMT & AEPS CW pending resolution safety", () => {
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
    const missing = validateManualBankingResolution({
      targetStatus: "SUCCESS",
      bankConfirmed: true,
      bankRrn: "",
      reason: "",
    });
    assert.equal(missing.ok, false);

    const tooShort = validateManualBankingResolution({
      targetStatus: "SUCCESS",
      bankConfirmed: true,
      bankRrn: "12345",
      reason: "",
    });
    assert.equal(tooShort.ok, false);
  });

  it("rejects FAILED/REFUND without bank confirmation reason (min 8 chars)", () => {
    const missing = validateManualBankingResolution({
      targetStatus: "FAILED",
      bankConfirmed: true,
      bankRrn: "",
      reason: "",
    });
    assert.equal(missing.ok, false);

    const tooShort = validateManualBankingResolution({
      targetStatus: "FAILED",
      bankConfirmed: true,
      bankRrn: "",
      reason: "failed",
    });
    assert.equal(tooShort.ok, false);
  });

  it("rejects invalid targetStatus values", () => {
    const res = validateManualBankingResolution({
      targetStatus: "PENDING",
      bankConfirmed: true,
      bankRrn: "434512987654",
      reason: "Some verified bank reason",
    });
    assert.equal(res.ok, false);
  });

  it("accepts verified SUCCESS with Bank RRN and bankConfirmed=true", () => {
    const res = validateManualBankingResolution({
      targetStatus: "SUCCESS",
      bankConfirmed: true,
      bankRrn: " 434512987654 ",
      reason: "",
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.targetStatus, "SUCCESS");
      assert.equal(res.bankConfirmed, true);
      assert.equal(res.bankRrn, "434512987654");
      assert.match(res.reason, /434512987654/);
    }
  });

  it("accepts verified FAILED/REFUND with bank confirmation note and bankConfirmed=true", () => {
    const res = validateManualBankingResolution({
      targetStatus: "FAILED",
      bankConfirmed: true,
      bankRrn: "",
      reason: "Confirmed failed in NPCI/bank portal ticket #88412",
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.targetStatus, "FAILED");
      assert.equal(res.bankConfirmed, true);
      assert.equal(res.bankRrn, undefined);
      assert.equal(res.reason, "Confirmed failed in NPCI/bank portal ticket #88412");
    }
  });
});
