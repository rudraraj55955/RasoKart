import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canSubmitManualResolve,
  handleManualResolveDialogAction,
  isEligibleForManualResolveUi,
  type ManualResolvePayload,
} from "./banking-manual-resolve";

describe("banking-manual-resolve UI dialog guards", () => {
  it("clicking Cancel NEVER triggers a mutation even when all fields are filled", () => {
    const mutations: ManualResolvePayload[] = [];
    let closedCount = 0;

    const submitted = handleManualResolveDialogAction(
      "cancel",
      {
        txnId: "DMT-999",
        targetStatus: "SUCCESS",
        bankConfirmed: true,
        bankRrn: "434512987654",
        reason: "Verified in bank portal",
        isPending: false,
      },
      {
        onMutate: (p) => mutations.push(p),
        onCloseAndReset: () => {
          closedCount += 1;
        },
      },
    );

    assert.equal(submitted, false);
    assert.equal(mutations.length, 0, "Cancel must produce zero mutations");
    assert.equal(closedCount, 1, "Cancel should cleanly close and reset the dialog");
  });

  it("blocks confirm without explicit bankConfirmed checkbox", () => {
    const mutations: ManualResolvePayload[] = [];

    const submitted = handleManualResolveDialogAction(
      "confirm",
      {
        txnId: "AEPS-CW-55",
        targetStatus: "SUCCESS",
        bankConfirmed: false,
        bankRrn: "434512987654",
        reason: "Confirmed settled",
        isPending: false,
      },
      {
        onMutate: (p) => mutations.push(p),
        onCloseAndReset: () => {},
      },
    );

    assert.equal(submitted, false);
    assert.equal(mutations.length, 0);
  });

  it("blocks duplicate confirm while mutation is already in-flight (isPending=true)", () => {
    const mutations: ManualResolvePayload[] = [];

    const submitted = handleManualResolveDialogAction(
      "confirm",
      {
        txnId: "DMT-888",
        targetStatus: "FAILED",
        bankConfirmed: true,
        bankRrn: "",
        reason: "Confirmed reversed by bank portal #4412",
        isPending: true,
      },
      {
        onMutate: (p) => mutations.push(p),
        onCloseAndReset: () => {},
      },
    );

    assert.equal(submitted, false);
    assert.equal(mutations.length, 0);
  });

  it("submits verified payload once bankConfirmed and proof fields pass", () => {
    const mutations: ManualResolvePayload[] = [];

    const draft = {
      txnId: "AEPS-CW-77",
      targetStatus: "SUCCESS" as const,
      bankConfirmed: true,
      bankRrn: " 434512987654 ",
      reason: "",
      isPending: false,
    };

    assert.equal(canSubmitManualResolve(draft), true);
    const submitted = handleManualResolveDialogAction("confirm", draft, {
      onMutate: (p) => mutations.push(p),
      onCloseAndReset: () => {},
    });

    assert.equal(submitted, true);
    assert.equal(mutations.length, 1);
    assert.deepEqual(mutations[0], {
      txnId: "AEPS-CW-77",
      targetStatus: "SUCCESS",
      bankConfirmed: true,
      bankRrn: "434512987654",
      reason: undefined,
    });
  });

  it("only exposes manual resolution controls for DMT and AEPS Cash Withdrawal", () => {
    assert.equal(isEligibleForManualResolveUi("dmt", "imps"), true);
    assert.equal(isEligibleForManualResolveUi("aeps", "cw"), true);
    assert.equal(isEligibleForManualResolveUi("aeps", "be"), false);
    assert.equal(isEligibleForManualResolveUi("recharge", "prepaid"), false);
    assert.equal(isEligibleForManualResolveUi("bbps", "bill_pay"), false);
    assert.equal(isEligibleForManualResolveUi("aeps_payout", "imps"), false);
  });
});
