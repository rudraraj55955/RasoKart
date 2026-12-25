import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  validateP2pTransferRequest,
  validateEscrowTransition,
  generateP2pReferenceCode,
  maskRecipientEmail,
} from "./p2pEscrowLogic";

describe("validateP2pTransferRequest", () => {
  it("accepts valid approved merchant-to-merchant instant and escrow transfers", () => {
    const res = validateP2pTransferRequest({
      mode: "escrow",
      senderMerchantId: 10,
      recipientMerchantId: 20,
      senderStatus: "approved",
      recipientStatus: "approved",
      amount: 2500.5,
      senderAvailableBalance: 5000,
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.mode, "escrow");
      assert.equal(res.amount, 2500.5);
      assert.equal(res.netAmount, 2500.5);
    }
  });

  it("blocks self-transfer, insufficient funds, and unapproved merchants", () => {
    const self = validateP2pTransferRequest({
      mode: "instant",
      senderMerchantId: 5,
      recipientMerchantId: 5,
      senderStatus: "approved",
      recipientStatus: "approved",
      amount: 100,
      senderAvailableBalance: 500,
    });
    assert.equal(self.ok, false);

    const low = validateP2pTransferRequest({
      mode: "instant",
      senderMerchantId: 5,
      recipientMerchantId: 6,
      senderStatus: "approved",
      recipientStatus: "approved",
      amount: 600,
      senderAvailableBalance: 500,
    });
    assert.equal(low.ok, false);

    const unapproved = validateP2pTransferRequest({
      mode: "instant",
      senderMerchantId: 5,
      recipientMerchantId: 6,
      senderStatus: "approved",
      recipientStatus: "pending",
      amount: 100,
      senderAvailableBalance: 500,
    });
    assert.equal(unapproved.ok, false);
  });
});

describe("validateEscrowTransition", () => {
  it("allows sender/admin to release held escrow, blocks recipient self-release", () => {
    assert.equal(validateEscrowTransition("escrow", "held", "release", "sender").ok, true);
    assert.equal(validateEscrowTransition("escrow", "held", "release", "admin").ok, true);
    const rec = validateEscrowTransition("escrow", "held", "release", "recipient");
    assert.equal(rec.ok, false);
    if (!rec.ok) assert.equal(rec.statusCode, 403);
  });

  it("allows recipient/admin to refund held escrow, blocks unilateral sender refund", () => {
    assert.equal(validateEscrowTransition("escrow", "held", "refund", "recipient").ok, true);
    assert.equal(validateEscrowTransition("escrow", "held", "refund", "admin").ok, true);
    const sender = validateEscrowTransition("escrow", "held", "refund", "sender");
    assert.equal(sender.ok, false);
    if (!sender.ok) assert.equal(sender.statusCode, 403);
  });

  it("locks disputed escrows to admin-only resolution and blocks double-settlement", () => {
    assert.equal(validateEscrowTransition("escrow", "held", "dispute", "sender").ok, true);
    assert.equal(validateEscrowTransition("escrow", "disputed", "release", "sender").ok, false);
    assert.equal(validateEscrowTransition("escrow", "disputed", "refund", "recipient").ok, false);
    assert.equal(validateEscrowTransition("escrow", "disputed", "release", "admin").ok, true);
    assert.equal(validateEscrowTransition("escrow", "disputed", "refund", "admin").ok, true);

    const doubleRelease = validateEscrowTransition("escrow", "released", "release", "admin");
    assert.equal(doubleRelease.ok, false);
    if (!doubleRelease.ok) assert.equal(doubleRelease.statusCode, 409);

    const doubleRefund = validateEscrowTransition("escrow", "refunded", "refund", "admin");
    assert.equal(doubleRefund.ok, false);
    if (!doubleRefund.ok) assert.equal(doubleRefund.statusCode, 409);
  });
});

describe("reference code & email masking", () => {
  it("generates distinct P2P/ESC prefixed reference codes and masks emails", () => {
    const p2pRef = generateP2pReferenceCode("instant", new Date("2026-12-25T00:00:00Z"));
    const escRef = generateP2pReferenceCode("escrow", new Date("2026-12-25T00:00:00Z"));
    assert.match(p2pRef, /^P2P-20261225-[A-F0-9]{6}$/);
    assert.match(escRef, /^ESC-20261225-[A-F0-9]{6}$/);
    assert.equal(maskRecipientEmail("merchant@demo.com"), "me***@demo.com");
    assert.equal(maskRecipientEmail("a@b.in"), "a***@b.in");
  });
});
