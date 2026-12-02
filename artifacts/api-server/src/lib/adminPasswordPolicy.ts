/**
 * Production Super Admin password preservation policy.
 *
 * Once the Super Admin rotates their password via the Admin Console
 * (`POST /api/auth/admin/change-password`, which sets `passwordUpdatedAt`),
 * subsequent server restarts / `seed()` runs must NEVER overwrite the custom
 * bcrypt hash back to the bootstrap default, and health / demo-credential
 * checks must treat the rotated password hash as valid.
 */

export const BOOTSTRAP_ADMIN_EMAIL = "admin@rasokart.com";
export const BCRYPT_HASH_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export function isBootstrapAdminEmail(email: string): boolean {
  return email.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
}

export function isValidBcryptHash(hash: string | null | undefined): boolean {
  return typeof hash === "string" && BCRYPT_HASH_RE.test(hash);
}

export function shouldPreserveCustomAdminPassword(row: {
  passwordHash?: string | null;
  passwordUpdatedAt?: Date | string | null;
} | null | undefined): boolean {
  if (!row) return false;
  return Boolean(row.passwordUpdatedAt && isValidBcryptHash(row.passwordHash));
}

export function getBootstrapAdminPassword(rawEnv: string | undefined = process.env.ADMIN_BOOTSTRAP_PASSWORD): string {
  if (rawEnv === undefined || rawEnv === "") {
    return "Admin@123456";
  }
  const trimmed = rawEnv.trim();
  if (trimmed.length < 10) {
    throw new Error(
      "ADMIN_BOOTSTRAP_PASSWORD is set but invalid: must be at least 10 non-whitespace characters",
    );
  }
  return trimmed;
}
