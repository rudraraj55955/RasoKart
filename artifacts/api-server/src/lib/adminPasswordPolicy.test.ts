import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  getBootstrapAdminPassword,
  isBootstrapAdminEmail,
  isValidBcryptHash,
  shouldPreserveCustomAdminPassword,
} from "./adminPasswordPolicy";

const VALID_BCRYPT_HASH =
  "$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

describe("adminPasswordPolicy", () => {
  it("identifies bootstrap admin email case-insensitively", () => {
    assert.equal(isBootstrapAdminEmail("admin@rasokart.com"), true);
    assert.equal(isBootstrapAdminEmail("  ADMIN@RasoKart.com "), true);
    assert.equal(isBootstrapAdminEmail("merchant@demo.com"), false);
  });

  it("validates structurally sound 60-character bcrypt hashes", () => {
    assert.equal(isValidBcryptHash(VALID_BCRYPT_HASH), true);
    assert.equal(isValidBcryptHash("$2a$10$truncated"), false);
    assert.equal(isValidBcryptHash("$2x$10$invalid"), false);
    assert.equal(isValidBcryptHash(""), false);
    assert.equal(isValidBcryptHash(null), false);
  });

  it("preserves custom rotated Super Admin password only when passwordUpdatedAt and valid bcrypt hash exist", () => {
    assert.equal(
      shouldPreserveCustomAdminPassword({
        passwordHash: VALID_BCRYPT_HASH,
        passwordUpdatedAt: new Date("2026-12-02T00:00:00Z"),
      }),
      true,
    );
    assert.equal(
      shouldPreserveCustomAdminPassword({
        passwordHash: "$2a$10$corrupted",
        passwordUpdatedAt: new Date("2026-12-02T00:00:00Z"),
      }),
      false,
    );
    assert.equal(
      shouldPreserveCustomAdminPassword({
        passwordHash: VALID_BCRYPT_HASH,
        passwordUpdatedAt: null,
      }),
      false,
    );
    assert.equal(shouldPreserveCustomAdminPassword(null), false);
  });

  it("rejects explicitly configured short ADMIN_BOOTSTRAP_PASSWORD instead of falling back to default", () => {
    assert.equal(getBootstrapAdminPassword(undefined), "Admin@123456");
    assert.equal(getBootstrapAdminPassword(""), "Admin@123456");
    assert.equal(getBootstrapAdminPassword("MyStrongProdPass!2026"), "MyStrongProdPass!2026");
    assert.throws(() => getBootstrapAdminPassword("short"), /ADMIN_BOOTSTRAP_PASSWORD/);
    assert.throws(() => getBootstrapAdminPassword("   "), /ADMIN_BOOTSTRAP_PASSWORD/);
  });
});
