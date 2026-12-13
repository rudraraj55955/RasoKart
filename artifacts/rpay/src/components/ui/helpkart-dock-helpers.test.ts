import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isHelpKartSuppressedPath,
  resolveSupportPortalLink,
  hasMobileBottomNavPath,
} from "./helpkart-dock-helpers.ts";

describe("helpkart-dock-helpers", () => {
  it("suppresses the support dock on public payment/checkout/verification paths", () => {
    assert.equal(isHelpKartSuppressedPath("/pay/order-123"), true);
    assert.equal(isHelpKartSuppressedPath("/qr/abc"), true);
    assert.equal(isHelpKartSuppressedPath("/checkout/session-1"), true);
    assert.equal(isHelpKartSuppressedPath("/verify-payout/xyz"), true);
    assert.equal(isHelpKartSuppressedPath("/admin/deposits"), false);
    assert.equal(isHelpKartSuppressedPath("/merchant/dashboard"), false);
    assert.equal(isHelpKartSuppressedPath("/"), false);
  });

  it("maps support portal links accurately for admin, merchant, and public routes", () => {
    const admin = resolveSupportPortalLink("/admin/deposits");
    assert.equal(admin.href, "/admin/support-tickets");
    assert.equal(admin.showSecondarySupportCenter, true);

    const merchant = resolveSupportPortalLink("/merchant/payments");
    assert.equal(merchant.href, "/merchant/support");
    assert.equal(merchant.showSecondarySupportCenter, true);

    const payoutMerchant = resolveSupportPortalLink("/payout-merchant/dashboard");
    assert.equal(payoutMerchant.href, "/support-center");
    assert.equal(payoutMerchant.showSecondarySupportCenter, false);

    const pub = resolveSupportPortalLink("/pricing");
    assert.equal(pub.href, "/support-center");
    assert.equal(pub.showSecondarySupportCenter, false);
  });

  it("detects mobile bottom-nav routes so side dock stays above the 64px nav bar", () => {
    assert.equal(hasMobileBottomNavPath("/admin/deposits"), true);
    assert.equal(hasMobileBottomNavPath("/merchant/dashboard"), true);
    assert.equal(hasMobileBottomNavPath("/payout-merchant/payouts"), true);
    assert.equal(hasMobileBottomNavPath("/"), false);
    assert.equal(hasMobileBottomNavPath("/contact-us"), false);
  });
});
