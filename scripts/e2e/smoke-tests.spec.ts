/**
 * smoke-tests.spec.ts
 *
 * Critical path smoke tests that run in CI on every push.
 * Covers:
 *   - Public routes respond (login pages, root redirect)
 *   - Admin login flow and dashboard load
 *   - Merchant login flow and dashboard load
 *   - No duplicate header on mobile admin pages
 *   - No duplicate header on mobile merchant pages
 *   - API health endpoints (/api/healthz, /api/healthz/deep)
 *   - Authenticated API endpoints return 401 when token is absent
 *   - No uncaught JS errors on key pages
 */

import { test, expect, type Page } from "@playwright/test";
import { readCachedAdminToken, readCachedMerchantToken } from "./token-cache";

const BASE = "http://localhost:80";
const API = `${BASE}/api`;
const LS_TOKEN_KEY = "rasokart_token";

async function injectToken(page: Page, token: string): Promise<void> {
  await page.addInitScript(
    ({ key, value }: { key: string; value: string }) => {
      window.localStorage.setItem(key, value);
    },
    { key: LS_TOKEN_KEY, value: token },
  );
}

// ── API health ─────────────────────────────────────────────────────────────

test("GET /api/healthz returns 200", async ({ request }) => {
  const res = await request.get(`${API}/healthz`);
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ status: "ok" });
});

test("GET /api/healthz/deep returns 200 with all checks passing", async ({ request }) => {
  const res = await request.get(`${API}/healthz/deep`);
  expect(res.status()).toBe(200);
  const body = await res.json();
  // demo_credentials lives inside the checks sub-object, not at the top level
  expect(body).toMatchObject({ status: "ok", checks: { demo_credentials: true } });
});

// ── Unauthenticated protection ─────────────────────────────────────────────

test("GET /api/auth/me returns 401 when no token", async ({ request }) => {
  const res = await request.get(`${API}/auth/me`);
  expect(res.status()).toBe(401);
});

test("GET /api/merchants returns 401 when no token", async ({ request }) => {
  const res = await request.get(`${API}/merchants`);
  expect(res.status()).toBe(401);
});

// ── Admin login page ───────────────────────────────────────────────────────

test("Admin login page loads without JS errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(`${BASE}/admin/login`);
  await expect(page.locator("input[type='email'], input[name='email']").first()).toBeVisible();
  await expect(page.locator("button[type='submit'], button:has-text('Sign in')").first()).toBeVisible();
  expect(errors).toHaveLength(0);
});

test("Merchant login page loads without JS errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(`${BASE}/merchant/login`);
  await expect(page.locator("input[type='email'], input[name='email']").first()).toBeVisible();
  expect(errors).toHaveLength(0);
});

// ── Admin authenticated routes ─────────────────────────────────────────────

test("Admin dashboard loads after auth", async ({ page }) => {
  const token = readCachedAdminToken();
  await injectToken(page, token);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(`${BASE}/admin/dashboard`);
  // Use toHaveURL (polls URL) rather than waitForURL (waits for navigation
  // event) — the SPA auth-guard may briefly redirect during token validation
  // before settling back on the dashboard, so a navigation-event-based wait
  // can time out even though the page arrives at the correct URL.
  await expect(page).toHaveURL(`${BASE}/admin/dashboard`, { timeout: 15_000 });
  // Sidebar or mobile header should be present
  await expect(
    page.locator('[data-sidebar="sidebar"], header').first(),
  ).toBeVisible({ timeout: 10_000 });
  expect(errors).toHaveLength(0);
});

test("Admin /auth/me returns correct role", async ({ request }) => {
  const token = readCachedAdminToken();
  const res = await request.get(`${API}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ role: "admin" });
  expect(body.email).toBe("admin@rasokart.com");
});

test("Admin merchants list returns array", async ({ request }) => {
  const token = readCachedAdminToken();
  const res = await request.get(`${API}/merchants`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  // endpoint returns a paginated envelope { data: [...], ... }
  const merchants = Array.isArray(body) ? body : body.data;
  expect(Array.isArray(merchants)).toBe(true);
});

// ── Merchant authenticated routes ──────────────────────────────────────────

test("Merchant dashboard loads after auth", async ({ page }) => {
  const token = readCachedMerchantToken();
  await injectToken(page, token);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(`${BASE}/merchant/dashboard`);
  await expect(page).toHaveURL(`${BASE}/merchant/dashboard`, { timeout: 15_000 });
  await expect(
    page.locator('[data-sidebar="sidebar"], header').first(),
  ).toBeVisible({ timeout: 10_000 });
  expect(errors).toHaveLength(0);
});

test("Merchant /auth/me returns correct role", async ({ request }) => {
  const token = readCachedMerchantToken();
  const res = await request.get(`${API}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ role: "merchant" });
});

// ── Mobile: no duplicate Admin Console header ──────────────────────────────

test("Admin dashboard – no duplicate portal label on mobile", async ({ browser }) => {
  const token = readCachedAdminToken();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await ctx.newPage();
  await page.addInitScript(
    ({ key, value }: { key: string; value: string }) => {
      window.localStorage.setItem(key, value);
    },
    { key: LS_TOKEN_KEY, value: token },
  );
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));

  await page.goto(`${BASE}/admin/dashboard`);
  await expect(page).toHaveURL(`${BASE}/admin/dashboard`, { timeout: 15_000 });

  // With sidebar closed, count visible elements containing "Admin Console"
  const portalLabelLocator = page.locator("text=Admin Console");
  const count = await portalLabelLocator.count();
  // Only the MobileHeader should be showing "Admin Console" on mobile (sidebar is closed Sheet)
  // The SidebarHeader is hidden via `hidden md:flex` so should not be visible
  const visibleCount = await portalLabelLocator.evaluateAll((els: Element[]) =>
    els.filter((el) => {
      const rect = (el as HTMLElement).getBoundingClientRect();
      const style = window.getComputedStyle(el as HTMLElement);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        style.opacity !== "0"
      );
    }).length,
  );
  expect(visibleCount).toBeLessThanOrEqual(1);

  await ctx.close();
  expect(errors).toHaveLength(0);
});

test("Merchant dashboard – no duplicate portal label on mobile", async ({ browser }) => {
  const token = readCachedMerchantToken();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await ctx.newPage();
  await page.addInitScript(
    ({ key, value }: { key: string; value: string }) => {
      window.localStorage.setItem(key, value);
    },
    { key: LS_TOKEN_KEY, value: token },
  );
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));

  await page.goto(`${BASE}/merchant/dashboard`);
  await expect(page).toHaveURL(`${BASE}/merchant/dashboard`, { timeout: 15_000 });

  const portalLabelLocator = page.locator("text=Merchant Portal");
  const visibleCount = await portalLabelLocator.evaluateAll((els: Element[]) =>
    els.filter((el) => {
      const rect = (el as HTMLElement).getBoundingClientRect();
      const style = window.getComputedStyle(el as HTMLElement);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        style.opacity !== "0"
      );
    }).length,
  );
  expect(visibleCount).toBeLessThanOrEqual(1);

  await ctx.close();
  expect(errors).toHaveLength(0);
});

// ── Cross-role access control ──────────────────────────────────────────────

test("Merchant token cannot access merchant list as admin", async ({ request }) => {
  const token = readCachedMerchantToken();
  const res = await request.get(`${API}/merchants`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  // /api/merchants is admin-only; a merchant token must be rejected
  expect([401, 403]).toContain(res.status());
});

test("Admin plans list returns at least 5 plans", async ({ request }) => {
  const token = readCachedAdminToken();
  const res = await request.get(`${API}/plans`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(Array.isArray(body)).toBe(true);
  expect(body.length).toBeGreaterThanOrEqual(5);
});

test("Admin mobile UX – visible logo, clickable notifications & KPIs, Approved-first filters, /admin/merchant-verifications & zero-scroll Plans", async ({ browser }) => {
  const token = readCachedAdminToken();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await ctx.newPage();
  await page.addInitScript(
    ({ key, value }: { key: string; value: string }) => {
      window.localStorage.setItem(key, value);
    },
    { key: LS_TOKEN_KEY, value: token },
  );
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));

  // Intercept notification list before first navigation (matches with or without query params like ?limit=20)
  await page.route(/\/api\/notifications(\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [
            {
              id: 999001,
              type: "verification_submitted",
              title: "New Merchant Verification Submitted",
              body: "Verify merchant KYC application",
              isRead: false,
              metadata: null,
              createdAt: new Date().toISOString(),
            },
          ],
          unreadCount: 1,
        }),
      });
      return;
    }
    await route.continue();
  });
  await page.route(/\/api\/notifications\/999001\/read$/, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true }) });
  });

  // 1. Admin Dashboard on mobile: logo gradients must be unique (not hidden-sidebar duplicate)
  await page.goto(`${BASE}/admin/dashboard`);
  await expect(page).toHaveURL(`${BASE}/admin/dashboard`, { timeout: 15_000 });
  await expect(page.getByText("Total Deposits")).toBeVisible({ timeout: 15_000 });

  const gradientIds = await page.locator('svg[aria-label="RasoKart Logo"] linearGradient').evaluateAll((els) =>
    els.map((el) => el.getAttribute("id")).filter(Boolean),
  );
  expect(gradientIds.length).toBeGreaterThanOrEqual(2);
  expect(new Set(gradientIds).size).toBe(gradientIds.length);

  // 2. Notification bell opens popover cleanly on mobile & clicking a verification notification opens /admin/merchant-verifications
  const bellBtn = page.locator("header button").filter({ has: page.locator("svg.lucide-bell") }).first();
  await expect(bellBtn).toBeVisible();
  await bellBtn.click();
  await expect(page.getByText("Notifications", { exact: true })).toBeVisible({ timeout: 5_000 });
  await page.getByText("New Merchant Verification Submitted").click();
  await expect(page).toHaveURL(/\/admin\/merchant-verifications/, { timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "Merchant Verifications" })).toBeVisible({ timeout: 15_000 });

  // 3. Return to Dashboard & click Total Merchants KPI -> /admin/merchants?status=all
  await page.goto(`${BASE}/admin/dashboard`);
  await expect(page.getByText("Total Merchants")).toBeVisible({ timeout: 15_000 });
  await page.getByText("Total Merchants").click();
  await expect(page).toHaveURL(/\/admin\/merchants\?status=all/, { timeout: 10_000 });

  // 4. Navigating to /admin/merchants defaults to Approved & tabs are Approved -> Pending -> Rejected -> Suspended -> All
  await page.goto(`${BASE}/admin/merchants`);
  await expect(page.getByRole("heading", { name: "Merchants" })).toBeVisible({ timeout: 15_000 });
  const tabLabels = await page
    .locator("button")
    .evaluateAll((els) =>
      els
        .map((el) => (el.textContent || "").trim())
        .filter((text) => /^(Approved|Pending|Rejected|Suspended|All)$/.test(text)),
    );
  expect(tabLabels.slice(0, 5)).toEqual(["Approved", "Pending", "Rejected", "Suspended", "All"]);

  // 5. /admin/plans has zero horizontal scroll on mobile & tapping a Plan card opens the details modal
  await page.goto(`${BASE}/admin/plans`);
  await expect(page.getByRole("heading", { name: "Plans" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Starter").first()).toBeVisible({ timeout: 10_000 });
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 2,
  );
  expect(hasHorizontalOverflow).toBe(false);

  await page.getByText("Starter").first().click();
  await expect(page.getByText(/Plan Details & Limits/)).toBeVisible({ timeout: 5_000 });

  await ctx.close();
  expect(errors).toHaveLength(0);
});

test("Public /whitelabel-solutions renders and /contact-us WhatsApp link strips extra leading 0", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));

  await page.goto(`${BASE}/whitelabel-solutions`);
  await expect(page).toHaveURL(/\/whitelabel-solutions/);
  await expect(page.getByText(/Launch your branded fintech platform today/i)).toBeVisible({ timeout: 15_000 });

  await page.route(/\/api\/public\/company-settings(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        companyName: "Nickey Collection Private Limited",
        supportPhone: "09876543210",
        whatsappPhone: "09876543210",
        supportEmail: "support@rasokart.com",
      }),
    });
  });

  await page.goto(`${BASE}/contact-us`);
  const waLink = page.locator('a[href^="https://wa.me/"]').first();
  await expect(waLink).toBeVisible({ timeout: 15_000 });
  await expect(waLink).toHaveAttribute("href", "https://wa.me/919876543210");

  await page.goto(`${BASE}/account-deletion`);
  await expect(page.getByRole("heading", { name: "Account & Data Deletion" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/com\.rasokart\.app/i)).toBeVisible();

  await ctx.close();
  expect(errors).toHaveLength(0);
});

test("Enrollment Review renders Access Denied on 403 and Merchant Payment Links exposes account-wide paid summary", async ({ browser, request }) => {
  const adminToken = readCachedAdminToken();
  const merchantToken = readCachedMerchantToken();

  // 1. Real backend account-wide summary contract on GET /api/payment-links
  const plRes = await request.get(`${API}/payment-links`, {
    headers: { Authorization: `Bearer ${merchantToken}` },
  });
  expect(plRes.status()).toBe(200);
  const plJson = await plRes.json();
  expect(plJson.summary).toBeDefined();
  expect(typeof plJson.summary.totalLinks).toBe("number");
  expect(typeof plJson.summary.activeLinks).toBe("number");
  expect(typeof plJson.summary.inactiveLinks).toBe("number");
  expect(typeof plJson.summary.successfulPayments).toBe("number");
  expect(typeof plJson.summary.pendingPayments).toBe("number");
  expect(typeof plJson.summary.failedPayments).toBe("number");

  // 2. Merchant Payment Links UI shows Successful Payments card
  const mCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const mPage = await mCtx.newPage();
  await injectToken(mPage, merchantToken);
  await mPage.goto(`${BASE}/merchant/payment-links`);
  await expect(mPage.getByRole("heading", { name: "Payment Links" })).toBeVisible({ timeout: 15_000 });
  await expect(mPage.getByText("Successful Payments")).toBeVisible({ timeout: 10_000 });
  await mCtx.close();

  // 3. Regular Admin receiving 403 on Enrollment Review sees Access Denied (never "0 enrollments")
  const aCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const aPage = await aCtx.newPage();
  await injectToken(aPage, adminToken);
  await aPage.route(/\/api\/admin\/merchant-enrollments(\?.*|\/pending-count)?$/, async (route) => {
    await route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: "Super Admin access required" }),
    });
  });
  await aPage.goto(`${BASE}/admin/merchant-enrollments`);
  await expect(aPage.getByText("Super Admin Access Required", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(aPage.getByText("Access Denied", { exact: true })).toBeVisible();
  await expect(aPage.getByText("0 enrollments")).toHaveCount(0);
  await aCtx.close();
});

test("public developer docs share the merchant-only contract and do not target live Postman writes", async ({ request }) => {
  const [json, yaml, swagger, postman] = await Promise.all([
    request.get(`${API}/openapi.json`),
    request.get(`${API}/openapi.yaml`),
    request.get(`${API}/swagger`),
    request.get(`${API}/postman-collection`),
  ]);
  for (const response of [json, yaml, swagger, postman]) {
    expect(response.status(), response.url()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
  }
  const spec = await json.json();
  expect(spec.info.title).toBe("RasoKart Merchant API");
  expect(spec.paths["/merchant/payin/orders"].post).toBeDefined();
  expect(spec.paths["/auth/login"].post).toBeDefined();
  expect(Object.keys(spec.paths).some((path) => /^\/(admin|super-admin|iam)(\/|$)/.test(path))).toBe(false);
  const yamlText = await yaml.text();
  expect(yamlText).toContain("/merchant/payin/orders:");
  expect(yamlText).not.toMatch(/^\s+\/(admin|super-admin|iam)(\/|:)/m);
  const swaggerText = await swagger.text();
  expect(swaggerText).toContain('url: "/api/openapi.yaml"');
  expect(swaggerText).toContain("supportedSubmitMethods: []");
  expect(swaggerText).toContain("persistAuthorization: false");
  const collection = await postman.json();
  expect(collection.variable).toContainEqual({ key: "base_url", value: "" });
  for (const path of ["/auth/login", "/payment-links"]) {
    expect(spec.paths[path].post.requestBody.content["application/json"]).toBeDefined();
    const entry = collection.item.find((item: {request: {method: string; url: string}}) =>
      item.request.method === "POST" && item.request.url === "{{base_url}}" + path
    );
    expect(entry.request.header).toContainEqual({key: "Content-Type", value: "application/json", type: "text"});
    expect(entry.request.body).toMatchObject({mode: "raw", raw: "{{merchant_request_json}}"});
  }
  const methods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD", "TRACE"]);
  const expected = Object.entries(spec.paths).flatMap(([path, definition]) =>
    Object.keys(definition as object)
      .map(method => method.toUpperCase()).filter(method => methods.has(method))
      .map(method => method + " {{base_url}}" + path.replace(/\{([^}]+)\}/g, "{{$1}}"))
  ).sort();
  const actual = collection.item.map((item: {request: {method: string; url: string}}) =>
    item.request.method + " " + item.request.url
  ).sort();
  expect(actual).toEqual(expected);
});
