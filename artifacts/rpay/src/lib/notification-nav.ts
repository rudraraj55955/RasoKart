/**
 * Pure navigation target resolver for in-app notifications (Admin + Merchant).
 * Every returned route must match a registered `<Route path="...">` in App.tsx.
 */
export function notifNavTarget(
  type: string,
  metadata: unknown,
  isAdmin: boolean,
  title = "",
  body = "",
): string {
  const meta = (metadata && typeof metadata === "object" ? metadata : null) as Record<string, unknown> | null;
  const t = (type || "").toLowerCase();
  const text = `${title} ${body}`.toLowerCase();

  // Explicit internal target path in metadata
  if (typeof meta?.target === "string" && meta.target.startsWith("/")) {
    return meta.target;
  }

  // Reconciliation reports & alerts
  if (t.includes("recon") || text.includes("reconciliation")) {
    const runId = meta?.runId ?? meta?.reconciliationRunId;
    if (isAdmin) return runId != null ? `/admin/reconciliation?run=${runId}` : "/admin/reconciliation";
    return "/merchant/reports";
  }

  // Scheduled report alerts
  if (t === "report_schedule_auto_paused_admin" || t === "report_schedule_reenabled_by_merchant") {
    const merchantId = meta?.merchantId;
    if (merchantId != null) return `/admin/reports?merchantId=${merchantId}`;
    return "/admin/reports";
  }
  if (
    t === "scheduled_report_auto_paused" ||
    t === "scheduled_report_failure" ||
    t === "report_schedule_failures_reset"
  ) {
    return isAdmin ? "/admin/reports" : "/merchant/reports";
  }

  // Security / device / cleanup alerts
  if (t === "preference_change_unknown_device") {
    return isAdmin ? "/admin/audit-logs" : "/merchant/security";
  }
  if (t.includes("cleanup")) {
    return isAdmin ? "/admin/data-hygiene" : "/merchant/notifications";
  }
  if (t === "gateway_recovered" || t === "gateway_failover_exhausted" || t === "gateway_chain_exhausted") {
    return "/admin/smart-routing?tab=failover";
  }

  // KYC / Merchant onboarding / Verification
  // Check explicit notification `type` before free-text `title`/`body` so a
  // verification notification mentioning "KYC application" still opens /admin/merchant-verifications.
  if (t.includes("verif")) {
    return isAdmin ? "/admin/merchant-verifications" : "/merchant/verification";
  }
  if (t.includes("kyc")) {
    return isAdmin ? "/admin/kyc-review" : "/merchant/verification";
  }
  if (text.includes("verification")) {
    return isAdmin ? "/admin/merchant-verifications" : "/merchant/verification";
  }
  if (text.includes("kyc")) {
    return isAdmin ? "/admin/kyc-review" : "/merchant/verification";
  }
  if (t.includes("merchant") || text.includes("merchant awaiting")) {
    return isAdmin ? "/admin/merchants?status=pending" : "/merchant/dashboard";
  }

  // Financial rails (settlements, payouts, deposits, webhooks, plans, banking)
  if (t.startsWith("settlement") || text.includes("settlement")) {
    return isAdmin ? "/admin/settlements" : "/merchant/settlements";
  }
  if (t.includes("payout") || t.includes("withdraw") || text.includes("payout")) {
    return isAdmin ? "/admin/payouts" : "/merchant/payouts";
  }
  if (t.includes("deposit") || t.includes("upi") || t.includes("payin") || t.includes("ekqr")) {
    return isAdmin ? "/admin/deposits" : "/merchant/transactions";
  }
  if (t.includes("webhook") || t.includes("callback")) {
    return isAdmin ? "/admin/webhook-logs" : "/merchant/webhook";
  }
  if (t.startsWith("plan") || t === "limit_exceeded") {
    return isAdmin ? "/admin/plans" : "/merchant/plan";
  }
  if (t.includes("banking") || t.includes("aeps") || t.includes("dmt") || t.includes("bbps")) {
    return isAdmin ? "/admin/banking" : "/merchant/banking";
  }

  return isAdmin ? "/admin/dashboard" : "/merchant/notifications";
}
