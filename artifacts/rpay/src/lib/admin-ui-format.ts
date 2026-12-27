import { format, isValid } from "date-fns";

/**
 * Truncates long chart X-axis labels cleanly so angled labels never collide
 * with legends or adjacent bars on narrow mobile viewports.
 */
export function truncateChartLabel(label: string | null | undefined, maxChars = 14): string {
  const clean = (label ?? "").trim().replace(/\s+/g, " ");
  if (!clean) return "—";
  if (maxChars < 2) return clean.slice(0, Math.max(0, maxChars));
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Formats a merchant application / creation ISO timestamp into a compact,
 * human-readable date and time string for admin cards.
 */
export function formatMerchantAppliedDate(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const parsed = new Date(isoDate);
  if (!isValid(parsed)) return "—";
  return format(parsed, "dd MMM yyyy, hh:mm a");
}
