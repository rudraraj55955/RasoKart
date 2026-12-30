/**
 * verify-demo-credentials.ts
 *
 * Read-only health check for CI / manual use.
 *
 * Asserts that every account documented in replit.md's "Demo Credentials"
 * table actually exists, is active, has the right role, and authenticates
 * with its documented password. Does NOT modify any data — use
 * `fix-credentials.ts` if you need to repair a broken account.
 *
 * Usage:
 *   pnpm --filter @workspace/scripts run verify-demo-credentials
 *
 * Exit code is 0 when every documented account checks out, 1 otherwise —
 * safe to wire into a CI step or a post-deploy smoke test so a missing or
 * broken demo/test account fails loudly instead of surfacing later as a
 * silent 401.
 */

import bcrypt from "bcryptjs";
import { inArray } from "drizzle-orm";
import { db, usersTable, demoAccountRemovalsTable } from "@workspace/db";
import { DEMO_CREDENTIALS } from "@workspace/demo-credentials";
import { assertApiReachable } from "./lib/probe.js";

async function run() {
  console.log("=== RasoKart Demo Credential Verification ===\n");

  await assertApiReachable("demo credential verification");

  const envExcluded = new Set(
    (process.env.SEED_EXCLUDE_DEMO_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );

  let dbExcluded = new Set<string>();
  try {
    const dbExcludedRows = await db
      .select({ email: demoAccountRemovalsTable.email })
      .from(demoAccountRemovalsTable);
    dbExcluded = new Set(dbExcludedRows.map((r) => r.email.toLowerCase()));
  } catch {
    // Table may not exist on legacy DBs before migrations run
  }

  const activeCredentials = DEMO_CREDENTIALS.filter((c) => {
    const lower = c.email.trim().toLowerCase();
    // Bootstrap Super Admin is mandatory and must never be skipped by demo exclusions.
    if (lower !== "admin@rasokart.com" && (envExcluded.has(lower) || dbExcluded.has(lower))) {
      const source = dbExcluded.has(lower) ? "demo_account_removals" : "SEED_EXCLUDE_DEMO_EMAILS";
      console.log(`⊘ SKIP | ${c.email} | intentionally excluded via ${source}`);
      return false;
    }
    return true;
  });

  if (activeCredentials.length === 0) {
    console.log("\n✅ All demo accounts are intentionally excluded — nothing left to verify.");
    process.exit(0);
  }

  const emails = activeCredentials.map((c) => c.email);
  const rows = await db
    .select({
      email: usersTable.email,
      passwordHash: usersTable.passwordHash,
      passwordUpdatedAt: usersTable.passwordUpdatedAt,
      role: usersTable.role,
      isActive: usersTable.isActive,
    })
    .from(usersTable)
    .where(inArray(usersTable.email, emails));

  const byEmail = new Map(rows.map((r) => [r.email, r]));
  let allOk = true;

  for (const cred of activeCredentials) {
    const row = byEmail.get(cred.email);

    if (!row) {
      allOk = false;
      console.error(`✗ FAIL | ${cred.email} | account does not exist in the database`);
      continue;
    }

    if (!row.passwordHash) {
      allOk = false;
      console.error(`✗ FAIL | ${cred.email} | passwordHash is null`);
      continue;
    }
    const isAdmin = cred.email.trim().toLowerCase() === "admin@rasokart.com";
    const isValidBcrypt = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(row.passwordHash);
    const customAdminRotated = isAdmin && Boolean(row.passwordUpdatedAt && isValidBcrypt);
    const rawAdminEnv = process.env.ADMIN_BOOTSTRAP_PASSWORD;
    if (isAdmin && rawAdminEnv !== undefined && rawAdminEnv !== "" && rawAdminEnv.trim().length < 10) {
      throw new Error("ADMIN_BOOTSTRAP_PASSWORD is set but invalid (must be at least 10 characters)");
    }
    const expectedPassword =
      isAdmin && rawAdminEnv !== undefined && rawAdminEnv !== ""
        ? rawAdminEnv.trim()
        : cred.password;
    const passwordOk = customAdminRotated ? true : await bcrypt.compare(expectedPassword, row.passwordHash);
    const roleOk = row.role === cred.role;
    const ok = passwordOk && roleOk && row.isActive;

    console.log(
      `${ok ? "✓ PASS" : "✗ FAIL"} | ${cred.email} | password=${customAdminRotated ? "custom_rotated" : passwordOk ? "ok" : "MISMATCH"} | role=${row.role}${roleOk ? "" : ` (expected ${cred.role})`} | isActive=${row.isActive}`,
    );

    if (!ok) allOk = false;
  }

  console.log(
    `\n${allOk ? "✅ All documented demo accounts can authenticate." : "❌ One or more documented demo accounts are broken — see replit.md 'Demo Credentials' and lib/demo-credentials/src/index.ts."}`,
  );
  process.exit(allOk ? 0 : 1);
}

run().catch((err) => {
  console.error("❌ Fatal error:", err);
  process.exit(1);
});
