# RasoKart — Google Play Store Submission Kit (`com.rasokart.app`)

**Remediation candidate:** `2.2.2` (`versionCode: 7`; confirm unused in Play Console before release)
**Target SDK:** `36` (Android 16) · **Min SDK:** `26` (Android 8.0)
**Package ID:** `com.rasokart.app`
**Publisher Entity:** Nickey Collection Private Limited (CIN: `U47820RJ2025PTC109583`)

---

## 1. Draft Store Listing Copy (requires current feature and policy review)

- **App Name (≤30 chars):** `RasoKart Merchant & Banking`
- **Category:** `Business` (or `Finance`, based on actual functionality). Complete the Financial Features Declaration for applicable Play testing and production tracks regardless of category.
- **Short Description (≤80 chars):**
  `Merchant payment links, UPI QR tracking, payouts, BBPS bills & recharge console.`
- **Full Description:**
  ```text
  RasoKart is an all-in-one merchant operations and payment integration console built for Indian businesses, retail shops, and distribution partners by Nickey Collection Private Limited.

  KEY MERCHANT FEATURES
  • Dynamic & Static UPI QR Management — Generate and track merchant QR collections in real time.
  • Shareable Payment Links — Create fixed or open-amount payment links with expiry controls and confirmed payment tracking.
  • Virtual Accounts & Settlements — Monitor incoming collections, ledger statements, and settlement status from one dashboard.
  • Assisted Banking & Utility Services — Mobile & DTH Recharge, BBPS Utility Bill Payments, Domestic Money Transfer (DMT), AEPS Bank 5 (with external UIDAI RD Service support), and AEPS Payouts for authorized merchants.
  • 58mm Bluetooth Thermal Receipt Printing — Pair any standard ESC/POS thermal printer to print customer receipts.
  • Developer Tools & Webhooks — Manage REST API keys, callback URLs, webhook delivery logs, and reconciliation reports.

  SECURITY & COMPLIANCE
  • Encrypted HTTPS-only transport (cleartext traffic disabled).
  • Role-based access controls, OTP verification, and audit logging.
  • Note: RasoKart is a merchant technology platform. Banking and payment services depend on the applicable provider agreements, merchant eligibility and approval; RasoKart is a technology platform, not an independently authorised payment aggregator.

  SUPPORT & LEGAL
  • Website: https://rasokart.com
  • Privacy Policy: https://rasokart.com/privacy-policy
  • Account & Data Deletion: https://rasokart.com/account-deletion
  • Support Center: https://rasokart.com/support-center
  • Grievance Officer: https://rasokart.com/grievance-officer
  ```

---

## 2. Mandatory Play Console URLs (All Live on `https://rasokart.com`)

| Play Console Field | Live URL |
| :--- | :--- |
| **Privacy Policy URL** | `https://rasokart.com/privacy-policy` |
| **Account Deletion URL** | `https://rasokart.com/account-deletion` |
| **Terms & Conditions** | `https://rasokart.com/terms-and-conditions` |
| **Payment Partner Disclosure** | `https://rasokart.com/payment-partner-disclosure` |
| **Support / Contact Website** | `https://rasokart.com/support-center` |

---

## 3. Data Safety Form — verify actual answers before submission

- **Does your app collect or share required user data types?** `Yes`
- **Is all user data encrypted in transit?** `Yes` (HTTPS enforced, `usesCleartextTraffic="false"`)
- **Do you provide a way for users to request that their data is deleted?** `Yes` → `https://rasokart.com/account-deletion`
- **Data Types for reconciliation against actual runtime and processor contracts (app functionality, account management, fraud prevention and compliance):**
  - **Personal Info:** Name, Email Address, Phone Number, Business Address, KYC identifiers (PAN/GSTIN where submitted by merchants)
  - **Financial Info:** Payment & settlement transaction history, merchant bank details for payout settlements
  - **Location (Approximate & Precise):** Foreground location requested by trusted web workflows, including AEPS/DMT outlet registration and verification; check exact transmission, purpose, optionality and partner sharing.
  - **Biometrics / identity verification:** External UIDAI RD Service returns a verification payload to trusted app workflows; verify actual collection, sharing, retention, and secure handling.
  - **Photos and documents:** System picker and camera for user-initiated document workflows; determine actual handling by each KYC/verification provider.
  - **App Activity & Device/Diagnostics:** Login audit logs, IP address, crash/diagnostic logs for security & fraud prevention
- **Media / Storage Permissions:** `READ_MEDIA_IMAGES` and `READ_MEDIA_VIDEO` are **NOT declared**. File uploads use Android's native system file picker (`WebChromeClient.FileChooserParams.createIntent()`).

---

## 4. Financial Features Declaration (Play Console)

- **Recommended Play Console Account Type:** **Organization Account** under *Nickey Collection Private Limited* (with D-U-N-S number).
- **Financial Features to reconcile with actual Play Console declaration and currently enabled services:**
  - `Payment processing / Payment facilitator / Merchant gateway tools` (Business/Merchant dashboard)
  - `Money transfer / Bill pay / Utility payments` (via authorized partner APIs)
  - **NOT selected:** Personal loans, BNPL, cryptocurrency trading/custody, or consumer deposit-taking bank.
- **Compliance Note for Reviewer:**
  > RasoKart (`com.rasokart.app`) is a B2B merchant software console operated by Nickey Collection Private Limited (CIN: U47820RJ2025PTC109583). Confirm the legal entity, enabled features, provider permissions and merchant contracts against documentary evidence before making this declaration. RasoKart is not represented as an RBI-authorised Payment Aggregator.

---

## 5. App Access (Play Store Reviewer Instructions)

Because the app requires login for merchant features, provide a dedicated non-privileged **Reviewer Demo Merchant Account** in **Play Console → App Content → App Access**:
- **Login Screen:** Tap `Merchant Login` (`https://rasokart.com/merchant/login`)
- **Provide:** A reusable, non-privileged sandbox/demo merchant account with reviewable synthetic data and instructions for all gated features, including OTP-dependent flows. Use only authorized test access; disable real money movement in the reviewer sandbox. Never provide Super Admin credentials or weaken live authentication.

---

## 6. Generating Your Play Store Upload Keystore & Signed `.aab`

> **CRITICAL:** Never commit `.jks` files or passwords to Git. Keep a secure offline backup of `rasokart-upload.jks` — Google Play requires the same upload key for future updates.

### Step A — Reuse the registered Play upload key
For the existing package, do not create or replace the upload key. Verify the current registered upload certificate in Play Console App integrity. If the existing key cannot be recovered, follow the official upload key reset process only with account owner authorization.

### Step B — Build Signed `.aab` Locally OR Automatically via GitHub Actions
**Option 1 — GitHub Actions (Recommended):**
Add these 4 repository secrets under `Settings → Secrets and variables → Actions`:
1. `ANDROID_KEYSTORE_BASE64` → output of `base64 -i ~/Desktop/rasokart-upload.jks | pbcopy`
2. `ANDROID_KEYSTORE_PASSWORD` → your keystore password
3. `ANDROID_KEY_ALIAS` → `rasokart-upload`
4. `ANDROID_KEY_PASSWORD` → your key password

Then run workflow **`Build RasoKart Android APK & Play Store AAB`** → download **`rasokart-android-v2.1.0-playstore-aab (legacy CI artifact name; verify actual version inside the AAB)`**. Do not upload while the app is suspended. Follow the enforcement/appeal outcome first, then upload to the authorized track only after verifying the signature, version and policy checks.

**Option 2 — Local Signed Build:**
```bash
cd artifacts/rasokart-apk
RASOKART_KEYSTORE_PATH=~/Desktop/rasokart-upload.jks \
RASOKART_KEYSTORE_PASSWORD="<store-pass>" \
RASOKART_KEY_ALIAS="rasokart-upload" \
RASOKART_KEY_PASSWORD="<key-pass>" \
gradle bundleRelease --no-daemon
# Output: artifacts/rasokart-apk/app/build/outputs/bundle/release/app-release.aab
```

---

## 7. Required Store Graphics Checklist

- [ ] **App Icon:** `512 × 512 px` PNG (32-bit, no alpha transparency issues)
- [ ] **Feature Graphic:** `1024 × 500 px` PNG/JPG
- [ ] **Phone Screenshots:** 4–8 screenshots (`1080 × 1920 px`, 9:16 portrait) showing Merchant Dashboard, UPI QR, Payment Links, Banking Services Suite, and Settlements
- [ ] **7-inch & 10-inch Tablet Screenshots (recommended):** 2–4 screenshots (app supports `resizeableActivity="true"`)
