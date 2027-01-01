import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";

const source = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

test("no direct Android installer action or false positive APK probe on landing/install panel", () => {
  for (const file of ["../pages/landing.tsx", "../components/ui/install-app-panel.tsx"]) {
    const code = source(file);
    assert.doesNotMatch(code, /\/downloads\/rasokart\.apk|Download Android APK|Install via APK/i);
  }
  assert.match(source("../components/ui/install-app-panel.tsx"), /Install as Web App/);
  assert.match(source("../components/ui/install-app-banner.tsx"), /isNativeApp/);
});

test("merchant and payout profiles expose the existing privacy and deletion request routes", () => {
  for (const file of ["../pages/merchant/profile.tsx", "../pages/payout-merchant/profile.tsx"]) {
    const code = source(file);
    assert.match(code, /href="\/privacy-policy"/);
    assert.match(code, /href="\/account-deletion"/);
  }
});
