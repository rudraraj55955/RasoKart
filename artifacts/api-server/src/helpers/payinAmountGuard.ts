/**
 * Fail-closed INR amount verification for UPI & custom payin webhooks.
 *
 * Uses exact decimal-string normalization (paise precision, no IEEE-754 drift)
 * so an order or fixed-amount QR is NEVER marked PAID or credited when the
 * provider webhook amount is missing, non-positive, malformed, or differs
 * from the stored expected order amount.
 */

export function normalizeInrMoney(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.split(".");
  const normalizedWhole = whole.replace(/^0+(?=\d)/, "");
  return `${normalizedWhole}.${fraction.padEnd(2, "0")}`;
}

export type PayinAmountMatchResult =
  | {
      ok: true;
      normalizedAmount: string;
      numericAmount: number;
    }
  | {
      ok: false;
      errorMessage: string;
      receivedNormalized: string | null;
      expectedNormalized: string | null;
    };

export function verifyPayinAmountMatch(
  receivedAmount: unknown,
  expectedOrderAmount: unknown,
): PayinAmountMatchResult {
  const expected = normalizeInrMoney(expectedOrderAmount);
  const received = normalizeInrMoney(receivedAmount);

  if (!expected || expected === "0.00") {
    return {
      ok: false,
      errorMessage: `Invalid stored order amount (${String(expectedOrderAmount ?? "missing")})`,
      receivedNormalized: received,
      expectedNormalized: expected,
    };
  }

  if (!received || received === "0.00") {
    return {
      ok: false,
      errorMessage: `Missing or invalid webhook payment amount (${String(receivedAmount ?? "missing")}); expected ${expected}`,
      receivedNormalized: received,
      expectedNormalized: expected,
    };
  }

  if (received !== expected) {
    return {
      ok: false,
      errorMessage: `Webhook payment amount mismatch: received ${received}, expected ${expected}`,
      receivedNormalized: received,
      expectedNormalized: expected,
    };
  }

  return {
    ok: true,
    normalizedAmount: expected,
    numericAmount: Number(expected),
  };
}
