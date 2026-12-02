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

export function isBootstrapAdminEmail(email: string): boolean {
  return email.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
}

export function shouldPreserveCustomAdminPassword(row: {
  passwordHash?: string | null;
  passwordUpdatedAt?: Date | string | null;
} | null | undefined): boolean {
  if (!row) return false;
  return Boolean(row.passwordUpdatedAt && row.passwordHash && row.passwordHash.startsWith("$2"));
}

export function getBootstrapAdminPassword(): string {
  const fromEnv = process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim();
  return fromEnv && fromEnv.length >= 10 ? fromEnv : "Admin@123456";
}
