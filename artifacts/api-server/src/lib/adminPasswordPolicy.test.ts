import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isBootstrapAdminEmail,
  shouldPreserveCustomAdminPassword,
} from "./adminPasswordPolicy";

describe("adminPasswordPolicy", () => {
  it("identifies bootstrap admin email case-insensitively", () => {
    assert.equal(isBootstrapAdminEmail("admin@rasokart.com"), true);
    assert.equal(isBootstrapAdminEmail("  ADMIN@RasoKart.com "), true);
    assert.equal(isBootstrapAdminEmail("merchant@demo.com"), false);
  });

  it("preserves custom rotated Super Admin password only when passwordUpdatedAt and bcrypt hash exist", () => {
    assert.equal(
      shouldPreserveCustomAdminPassword({
        passwordHash: "$2a$10$abcdefghijklmnopqrstuvwxyz123456789012345678901234567",
        passwordUpdatedAt: new Date("2026-12-02T00:00:00Z"),
      }),
      true,
    );
    assert.equal(
      shouldPreserveCustomAdminPassword({
        passwordHash: "$2a$10$abcdefghijklmnopqrstuvwxyz123456789012345678901234567",
        passwordUpdatedAt: null,
      }),
      false,
    );
    assert.equal(
      shouldPreserveCustomAdminPassword({
        passwordHash: null,
        passwordUpdatedAt: new Date(),
      }),
      false,
    );
    assert.equal(shouldPreserveCustomAdminPassword(null), false);
  });
});
