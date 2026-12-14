/**
 * Normalizes an Indian/international phone number into E.164 digits suitable
 * for `https://wa.me/<digits>` — stripping spaces, punctuation, and stray
 * leading zeros (e.g. `09876543210` or `+91 09876543210` → `919876543210`).
 */
export function normalizeWhatsAppDigits(raw?: string | null): string {
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  if (digits.length === 13 && digits.startsWith("910")) return `91${digits.slice(3)}`;
  if (digits.length === 14 && digits.startsWith("0091")) return digits.slice(2);
  if (digits.length === 15 && digits.startsWith("00910")) return `91${digits.slice(5)}`;
  return digits;
}

export function buildWhatsAppUrl(raw?: string | null): string {
  const digits = normalizeWhatsAppDigits(raw);
  return digits ? `https://wa.me/${digits}` : "";
}
