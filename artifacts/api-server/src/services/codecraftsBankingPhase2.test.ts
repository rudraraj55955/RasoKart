import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CodeCraftsClientContext } from "./codecraftsClient";
import {
  aepsBalanceEnquiry,
  aepsBankList,
  aepsCashWithdrawal,
  aepsDoBioEkyc,
  aepsDoEkyc,
  aepsLoginStatus,
  aepsMiniStatement,
  aepsOnboard,
  aepsTransactionOtp,
  aepsVerify2FA,
  buildSandboxBiometricPayload,
  dmtAddBeneficiary,
  dmtBankList,
  dmtDeleteBeneficiary,
  dmtDeleteBeneficiaryOtp,
  dmtDoKyc,
  dmtDoTransaction,
  dmtFetchBeneficiary,
  dmtInitiateEkyc,
  dmtInitiateTransaction,
  dmtLoginRemitter,
  dmtMerchantRegister,
  dmtRegisterRemitter,
  dmtRemitterEkyc,
  dmtVerifyBeneficiary,
  dmtVerifyRemitterOtp,
  validateBiometricParams,
} from "./codecraftsBankingPhase2";
import { maskAadhaar } from "../routes/bankingPhase2";

const SBX: CodeCraftsClientContext = {
  baseUrl: "https://partner.codecraftsdigisoft.com",
  environment: "sandbox",
  apiKey: "",
  callbackBaseUrl: "https://rasokart.com",
  webhookSecret: "sec_test",
};

describe("CodeCrafts Banking Phase 2 (AEPS Bank 5 + DMT 15 APIs)", () => {
  it("masks 12-digit Aadhaar numbers to last-4 only", () => {
    assert.equal(maskAadhaar("123456789012"), "XXXX-XXXX-9012");
    assert.equal(maskAadhaar("1234 5678 4321"), "XXXX-XXXX-4321");
    assert.equal(maskAadhaar("12"), "XXXX-XXXX-XXXX");
  });

  it("validates RD Service biometric payloads and rejects errCode != 0 or missing coords", () => {
    const valid = buildSandboxBiometricPayload(26.9124, 75.7873);
    assert.equal(validateBiometricParams(valid, { requireCoords: true }).ok, true);

    // Scanners often return errCode="0" with an empty errInfo=""
    const emptyErrInfo = validateBiometricParams({ ...valid, errInfo: "" }, { requireCoords: true });
    assert.equal(emptyErrInfo.ok, true);

    const badErr = { ...valid, errCode: "720", errInfo: "Device not ready" };
    const rErr = validateBiometricParams(badErr, { requireCoords: true });
    assert.equal(rErr.ok, false);

    const zeroCoords = { ...valid, latitude: 0, longitude: 0 };
    const rCoords = validateBiometricParams(zeroCoords, { requireCoords: true });
    assert.equal(rCoords.ok, false);
  });

  it("completes all 10 AEPS Bank 5 sandbox flows (onboard -> eKYC -> 2FA -> BE/MS/CW)", async () => {
    const bio = buildSandboxBiometricPayload();

    const ob = await aepsOnboard(SBX, {
      mobile: "9876543210",
      name: "Test Retailer",
      gender: "M",
      pan: "ABCDE1234F",
      email: "retailer@example.com",
      aadhaar: "123456789012",
      fulladdress: "12 MG Road",
      pincode: "302001",
      city: "Jaipur",
      dob: "1995-01-15",
      latitude: 26.9124,
      longitude: 75.7873,
    });
    assert.equal(ob.ok, true);
    const outletId = ob.data?.outletId!;
    assert.ok(outletId);

    const ekyc = await aepsDoEkyc(SBX, outletId);
    assert.equal(ekyc.ok, true);

    const bioKyc = await aepsDoBioEkyc(SBX, { outletId, referenceKey: ekyc.data?.referenceKey, bio });
    assert.equal(bioKyc.ok, true);

    const banks = await aepsBankList(SBX);
    assert.equal(banks.ok, true);
    assert.ok((banks.data?.length ?? 0) >= 5);

    const ls = await aepsLoginStatus(SBX, outletId);
    assert.equal(ls.ok, true);

    const tfa = await aepsVerify2FA(SBX, { outletId, aadhaar: "123456789012", bio });
    assert.equal(tfa.ok, true);

    const be = await aepsBalanceEnquiry(SBX, { outletId, aadhaar: "123456789012", mobile: "9876543210", bankiin: "607094", bio });
    assert.equal(be.ok, true);
    assert.ok(be.data?.avlamnt);

    const ms = await aepsMiniStatement(SBX, { outletId, aadhaar: "123456789012", mobile: "9876543210", bankiin: "607094", bio });
    assert.equal(ms.ok, true);
    assert.ok(Array.isArray(ms.data?.ministatement));

    const otp = await aepsTransactionOtp(SBX, {
      outletId, aadhaar: "123456789012", amount: 5000, mobile: "9876543210", bankiin: "607094", latitude: 26.9, longitude: 75.7,
    });
    assert.equal(otp.ok, true);
    assert.ok(otp.data?.reference_key);

    const cwOk = await aepsCashWithdrawal(SBX, {
      outletId, txnId: "RKACWTEST001", amount: 5000, aadhaar: "123456789012", mobile: "9876543210", bankiin: "607094", referenceKey: otp.data?.reference_key, bio,
    });
    assert.equal(cwOk.status, "SUCCESS");

    const cwFail = await aepsCashWithdrawal(SBX, {
      outletId, txnId: "RKACWTEST002", amount: 500, aadhaar: "123456789012", mobile: "9876500000", bankiin: "607094", bio,
    });
    assert.equal(cwFail.status, "FAILED");
  });

  it("completes all 15 DMT sandbox flows (register -> eKYC -> remitter -> beneficiary -> transfer)", async () => {
    const bio = buildSandboxBiometricPayload();

    const reg = await dmtMerchantRegister(SBX, {
      mobile: "9876543210",
      name: "Test DMT Outlet",
      gender: "M",
      pan_number: "ABCDE1234F",
      aadhaar_number: "123456789012",
      email: "dmt@example.com",
      fulladdress: "12 MG Road",
      pincode: "302001",
      city: "Jaipur",
      dob: "1995-01-15",
    });
    assert.equal(reg.ok, true);
    const outletId = String(reg.data?.outlet_id);

    const initKyc = await dmtInitiateEkyc(SBX, outletId);
    assert.equal(initKyc.ok, true);

    const doKyc = await dmtDoKyc(SBX, { outletId, referenceKey: initKyc.data?.referenceKey!, bio });
    assert.equal(doKyc.ok, true);

    const banks = await dmtBankList(SBX);
    assert.equal(banks.ok, true);

    const loginNew = await dmtLoginRemitter(SBX, { outletId, remitterMobile: "9876501111" });
    assert.equal(loginNew.data?.remitter_found, false);

    const regRem = await dmtRegisterRemitter(SBX, {
      outletId, referenceKey: loginNew.data?.referenceKey!, remitterMobile: "9876501111", remitterAadhaar: "123456789012",
    });
    assert.equal(regRem.ok, true);

    const verRem = await dmtVerifyRemitterOtp(SBX, {
      outletId, remitterMobile: "9876501111", referenceKey: regRem.data?.referenceKey!, otp: "123456",
    });
    assert.equal(verRem.ok, true);

    const remKyc = await dmtRemitterEkyc(SBX, {
      outletId, remitterMobile: "9876501111", referenceKey: verRem.data?.referenceKey!, bio,
    });
    assert.equal(remKyc.ok, true);

    const addBene = await dmtAddBeneficiary(SBX, {
      outletId, remitterMobile: "9876543210", beneficiaryMobile: "9123456780", name: "Priya", accountNumber: "123456789012", ifsc: "SBIN0001234", bankId: "1",
    });
    assert.equal(addBene.ok, true);

    const verBene = await dmtVerifyBeneficiary(SBX, {
      outletId, remitterMobile: "9876543210", beneficiaryId: addBene.data?.beneficiaryId!, referenceKey: addBene.data?.referenceKey!, otp: "123456",
    });
    assert.equal(verBene.ok, true);

    const fetchB = await dmtFetchBeneficiary(SBX, { outletId, beneficiaryMobile: "9123456780" });
    assert.equal(fetchB.ok, true);

    const initTxn = await dmtInitiateTransaction(SBX, {
      outletId, remitterMobile: "9876543210", beneficiaryId: addBene.data?.beneficiaryId!, amount: 1000, referenceKey: "REF1",
    });
    assert.equal(initTxn.ok, true);

    const doTxn = await dmtDoTransaction(SBX, {
      outletId, remitterMobile: "9876543210", beneficiaryId: addBene.data?.beneficiaryId!, amount: 1000, referenceKey: initTxn.data?.referenceKey!, otp: "123456", mode: "IMPS", accountNumber: "123456789012", ifsc: "SBIN0001234",
    });
    assert.equal(doTxn.status, "SUCCESS");

    const delOtp = await dmtDeleteBeneficiaryOtp(SBX, {
      outletId, remitterMobile: "9876543210", beneficiaryId: addBene.data?.beneficiaryId!,
    });
    assert.equal(delOtp.ok, true);

    const delConfirm = await dmtDeleteBeneficiary(SBX, {
      outletId, remitterMobile: "9876543210", beneficiaryId: addBene.data?.beneficiaryId!, referenceKey: delOtp.data?.referenceKey!, otp: "123456",
    });
    assert.equal(delConfirm.ok, true);
  });
});
