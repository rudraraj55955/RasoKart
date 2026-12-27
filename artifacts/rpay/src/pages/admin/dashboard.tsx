import { useMemo } from "react";
import { useGetDashboardStats, useGetDashboardChart, useGetDashboardMerchantVolumes, useGetDashboardNotifications, useGetDashboardRisk, useGetDashboardReconSummary, useGetDashboardProviderVolumes, useGetGithubSyncStatus, useGetGithubSyncHistory, useGetDashboardWebhookHealth, useGetEkqrWebhookStats, useGetMerchantsEmailOptOutStats } from "@workspace/api-client-react";
import { StatCard } from "@/components/ui/stat-card";
import { ADMIN_KPI_ROUTES } from "@/lib/kpi-routes";
import { truncateChartLabel } from "@/lib/admin-ui-format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowDownLeft, ArrowUpRight, Activity, Clock, Store, AlertTriangle, Bell, TrendingDown, ShieldAlert, ChevronRight, CheckCircle2, XCircle, GitCompareArrows, Zap, Github, Webhook, Radio, MailX, FlaskConical, CreditCard } from "lucide-react";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, BarChart, Bar, Legend } from "recharts";
import { format } from "date-fns";
import { Link, useLocation } from "wouter";

const SEVERITY_STYLES: Record<string, string> = {
  error:   "bg-rose-500/10 text-rose-400 border-rose-500/20",
  warning: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  info:    "bg-primary/10 text-primary border-primary/20",
};

const PROVIDER_COLORS = [
  "hsl(var(--chart-1))",
  "hsl(var(--chart-2))",
  "hsl(var(--chart-3))",
  "hsl(var(--chart-4))",
  "hsl(var(--chart-5))",
];

export default function AdminDashboard() {
  const [, setLocation] = useLocation();
  const { data: stats, isLoading: statsLoading } = useGetDashboardStats();
  const { data: chartData, isLoading: chartLoading } = useGetDashboardChart();
  const { data: merchantVolumes, isLoading: mvLoading } = useGetDashboardMerchantVolumes();
  const { data: notifications } = useGetDashboardNotifications();
  const { data: risk } = useGetDashboardRisk();
  const { data: reconSummary } = useGetDashboardReconSummary();
  const { data: providerVolumes, isLoading: pvLoading } = useGetDashboardProviderVolumes();
  const { data: githubSync } = useGetGithubSyncStatus();
  const { data: githubSyncHistory } = useGetGithubSyncHistory();
  const { data: webhookHealth } = useGetDashboardWebhookHealth();
  const { data: ekqrStats } = useGetEkqrWebhookStats();
  const { data: emailOptOut } = useGetMerchantsEmailOptOutStats();

  const consecutiveRetryFailures = useMemo(() => {
    const entries = githubSyncHistory?.entries ?? [];
    let count = 0;
    for (const entry of entries) {
      if (entry.status === "failure" && entry.retryOf != null) {
        count++;
      } else {
        break;
      }
    }
    return count;
  }, [githubSyncHistory]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
        <p className="text-muted-foreground">Platform overview and real-time monitoring</p>
      </div>

      {stats?.demoDataOnly && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/8 px-4 py-3 text-sm text-amber-400">
          <FlaskConical className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="font-semibold">Demo environment — all data is seed data</p>
            <p className="text-xs text-amber-400/70 mt-0.5">
              All merchants, transactions, and wallet balances shown below belong to seeded demo accounts.
              KPIs will reflect real data once the first production merchant is onboarded.
            </p>
          </div>
        </div>
      )}

      {notifications && notifications.data.length > 0 && (
        <div className="space-y-2">
          {notifications.data.map((n) => {
            const targetLink = n.link || "/admin/merchants?status=pending";
            return (
              <Link key={n.id} href={targetLink} className="block">
                <div className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm cursor-pointer transition-opacity hover:opacity-90 ${SEVERITY_STYLES[n.severity]}`}>
                  <Bell className="w-4 h-4 shrink-0" />
                  <span className="flex-1">{n.message}</span>
                  <span className="flex items-center gap-1 text-xs opacity-80 hover:opacity-100">
                    View <ChevronRight className="w-3 h-3" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {statsLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => <Card key={i} className="animate-pulse bg-muted/50 h-32" />)}
        </div>
      ) : stats ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="Total Deposits"
            value={`₹${Number(stats.totalDeposits).toLocaleString()}`}
            icon={<ArrowDownLeft className="w-4 h-4 text-emerald-500" />}
            href={ADMIN_KPI_ROUTES.totalDeposits}
          />
          <StatCard
            title="Total Payouts"
            value={`₹${Number(stats.totalWithdrawals).toLocaleString()}`}
            icon={<ArrowUpRight className="w-4 h-4 text-rose-500" />}
            href={ADMIN_KPI_ROUTES.withdrawals}
          />
          <StatCard
            title="Success Rate"
            value={`${((stats.successTransactions / Math.max(1, stats.successTransactions + stats.failedTransactions)) * 100).toFixed(1)}%`}
            icon={<Activity className="w-4 h-4 text-primary" />}
            description={`${stats.successTransactions} successful · ${stats.failedTransactions} failed`}
            href={ADMIN_KPI_ROUTES.successTx}
          />
          <StatCard
            title="Pending Actions"
            value={stats.pendingTransactions + stats.pendingMerchants}
            icon={<Clock className="w-4 h-4 text-amber-500" />}
            description={`${stats.pendingTransactions} txns · ${stats.pendingMerchants} merchants`}
            href={
              stats.pendingTransactions === 0 && stats.pendingMerchants > 0
                ? ADMIN_KPI_ROUTES.pendingMerchants
                : ADMIN_KPI_ROUTES.pendingActions
            }
          />
        </div>
      ) : null}

      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Link href={ADMIN_KPI_ROUTES.totalMerchants}>
            <Card className="border-border/50 bg-card/50 cursor-pointer hover:border-border/80 transition-colors">
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Store className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Total Merchants</p>
                    <p className="text-xl font-bold">{stats.totalMerchants}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </Link>
          <Link href={ADMIN_KPI_ROUTES.pendingMerchants}>
            <Card className="border-border/50 bg-card/50 cursor-pointer hover:border-border/80 transition-colors">
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-amber-500/10 flex items-center justify-center">
                    <Clock className="w-4 h-4 text-amber-500" />
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Pending Merchants</p>
                    <p className="text-xl font-bold">{stats.pendingMerchants}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </Link>
          <Link href={ADMIN_KPI_ROUTES.netBalance}>
            <Card className="border-border/50 bg-card/50 cursor-pointer hover:border-border/80 transition-colors">
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-emerald-500/10 flex items-center justify-center">
                    <Activity className="w-4 h-4 text-emerald-500" />
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Net Balance</p>
                    <p className="text-xl font-bold font-mono">₹{Number(stats.totalBalance ?? 0).toLocaleString()}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </Link>
          <Link href={ADMIN_KPI_ROUTES.failedTx}>
            <Card className="border-border/50 bg-card/50 cursor-pointer hover:border-border/80 transition-colors">
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-rose-500/10 flex items-center justify-center">
                    <ShieldAlert className="w-4 h-4 text-rose-500" />
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Failure Rate</p>
                    <p className="text-xl font-bold">{risk ? `${risk.failedRatePercent}%` : "—"}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </Link>
        </div>
      )}

      {webhookHealth && (() => {
        const hasFailed24h = webhookHealth.failedCount > 0;
        const hasAnyUnresolved = (webhookHealth.totalUnresolvedFailed ?? 0) > 0;
        const hasAny = hasFailed24h || hasAnyUnresolved;
        return (
          <Link href="/admin/callbacks?status=failed">
            <Card className={`cursor-pointer transition-all hover:border-border/80 ${hasAny ? "border-rose-500/40 bg-rose-500/5 hover:bg-rose-500/10" : "border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/10"}`}>
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${hasAny ? "bg-rose-500/15" : "bg-emerald-500/15"}`}>
                      <Webhook className={`w-4 h-4 ${hasAny ? "text-rose-400" : "text-emerald-400"}`} />
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Webhook Health</p>
                      {hasFailed24h ? (
                        <p className="text-sm font-semibold text-rose-400">
                          {webhookHealth.failedCount} failed in 24h · {webhookHealth.affectedMerchants} {webhookHealth.affectedMerchants === 1 ? "merchant" : "merchants"}
                        </p>
                      ) : (
                        <p className="text-sm font-semibold text-emerald-400">No failures in last 24h</p>
                      )}
                      {(webhookHealth.totalUnresolvedFailed ?? 0) > 0 && (
                        <p className="text-xs text-amber-400 mt-0.5">
                          {webhookHealth.totalUnresolvedFailed} unresolved total (all time)
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    <span>View logs</span>
                    <ChevronRight className="w-3 h-3" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </Link>
        );
      })()}

      {stats && stats.stuckCashfreeOrderCount != null && stats.stuckCashfreeOrderCount > 0 && (
        <Link href="/admin/deposits?tab=upi">
          <Card className="cursor-pointer transition-all hover:border-border/80 border-rose-500/40 bg-rose-500/5 hover:bg-rose-500/10">
            <CardContent className="pt-4 pb-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg flex items-center justify-center bg-rose-500/15">
                    <CreditCard className="w-4 h-4 text-rose-400" />
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Cashfree Stuck Orders</p>
                    <p className="text-sm font-semibold text-rose-400">
                      {stats.stuckCashfreeOrderCount} order{stats.stuckCashfreeOrderCount !== 1 ? "s" : ""} stuck — no payment after {stats.stuckCashfreeOrderStaleMinutes ?? 15} min
                    </p>
                    <p className="text-xs text-amber-400/80 mt-0.5">Check webhook logs and signing config</p>
                  </div>
                </div>
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <span>View orders</span>
                  <ChevronRight className="w-3 h-3" />
                </div>
              </div>
            </CardContent>
          </Card>
        </Link>
      )}

      {ekqrStats && (() => {
        const hasErrors = ekqrStats.errorCount > 0;
        const errorRate = ekqrStats.received > 0
          ? ((ekqrStats.errorCount / ekqrStats.received) * 100).toFixed(1)
          : "0.0";
        return (
          <Link href="/admin/webhook-logs?tab=ekqr">
            <Card className={`cursor-pointer transition-all hover:border-border/80 ${hasErrors ? "border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/10" : "border-teal-500/30 bg-teal-500/5 hover:bg-teal-500/10"}`}>
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${hasErrors ? "bg-rose-500/15" : "bg-teal-500/15"}`}>
                      <Radio className={`w-4 h-4 ${hasErrors ? "text-rose-400" : "text-teal-400"}`} />
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">UPI Incoming — Last 24h</p>
                      <div className="flex items-center gap-3 mt-0.5">
                        <span className="text-sm font-semibold">{ekqrStats.received} received</span>
                        <span className="text-xs text-emerald-400 font-medium">{ekqrStats.credited} credited</span>
                        {hasErrors ? (
                          <span className="text-xs text-rose-400 font-medium">{ekqrStats.errorCount} error{ekqrStats.errorCount !== 1 ? "s" : ""} ({errorRate}%)</span>
                        ) : (
                          <span className="text-xs text-teal-400 font-medium">0 errors</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    <span>View logs</span>
                    <ChevronRight className="w-3 h-3" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </Link>
        );
      })()}

      {emailOptOut && emailOptOut.totalMerchantUsers > 0 && (() => {
        const items = [
          {
            label: "Settlement emails",
            count: emailOptOut.settlementEmails,
            filter: "settlementStateEmails=false",
          },
          {
            label: "Login alerts",
            count: emailOptOut.loginAlertEmails,
            filter: "loginAlertEmails=false",
          },
          {
            label: "Report schedule",
            count: emailOptOut.reportScheduleEmails,
            filter: "reportScheduleEmails=false",
          },
          {
            label: "Plan expiry alerts",
            count: emailOptOut.planExpiryAlertEmails,
            filter: "planExpiryAlertEmails=false",
          },
          {
            label: "Security emails",
            count: emailOptOut.securityEmails,
            filter: "securityEmailsDisabled=true",
          },
          {
            label: "Reconciliation alerts",
            count: emailOptOut.reconciliationAlertEmails,
            filter: null,
          },
          {
            label: "Weekly digest",
            count: emailOptOut.weeklyDigestEmails,
            filter: null,
          },
        ];
        const totalOptOuts = items.reduce((s, i) => s + i.count, 0);
        const hasAny = totalOptOuts > 0;
        return (
          <Card className={hasAny ? "border-amber-500/30 bg-amber-500/5" : "border-emerald-500/30 bg-emerald-500/5"}>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MailX className={`w-4 h-4 ${hasAny ? "text-amber-400" : "text-emerald-400"}`} />
                  <CardTitle className="text-base">Communication Health</CardTitle>
                  <span className="text-xs text-muted-foreground">
                    {emailOptOut.totalMerchantUsers} merchant {emailOptOut.totalMerchantUsers === 1 ? "account" : "accounts"}
                  </span>
                  {(emailOptOut as any).demoDataOnly && (
                    <span className="rounded-full bg-amber-500/20 text-amber-400 text-[10px] font-semibold px-2 py-0.5 border border-amber-500/30 uppercase tracking-wide">Demo</span>
                  )}
                </div>
                <Link href="/admin/merchants">
                  <span className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors">
                    All merchants <ChevronRight className="w-3 h-3" />
                  </span>
                </Link>
              </div>
            </CardHeader>
            <CardContent>
              {hasAny ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                  {items.map((item) => {
                    const content = (
                      <div className={`rounded-lg border p-3 transition-all ${item.count > 0 ? "border-amber-500/20 bg-amber-500/5 hover:bg-amber-500/10 cursor-pointer" : "border-border/30 bg-muted/5 opacity-50"}`}>
                        <p className={`text-xl font-bold ${item.count > 0 ? "text-amber-400" : "text-muted-foreground"}`}>{item.count}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{item.label}</p>
                        {item.count > 0 && item.filter && (
                          <p className="text-[10px] text-amber-400/60 mt-1">opted out</p>
                        )}
                        {item.count > 0 && !item.filter && (
                          <p className="text-[10px] text-amber-400/60 mt-1">opted out</p>
                        )}
                      </div>
                    );
                    return item.filter && item.count > 0 ? (
                      <Link key={item.label} href={`/admin/merchants?${item.filter}`}>
                        {content}
                      </Link>
                    ) : (
                      <div key={item.label}>{content}</div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center gap-2 py-1">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <p className="text-sm text-emerald-400">All merchants have full email coverage</p>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })()}

      {reconSummary != null && reconSummary.runId != null && (() => {
        const hasUnmatched = (reconSummary.totalUnmatched ?? 0) > 0;
        return (
          <Card className={hasUnmatched ? "border-rose-500/40 bg-rose-500/5" : "border-emerald-500/30 bg-emerald-500/5"}>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <GitCompareArrows className={`w-4 h-4 ${hasUnmatched ? "text-rose-400" : "text-emerald-400"}`} />
                  <CardTitle className="text-base">Latest Reconciliation Run</CardTitle>
                  <span className={`rounded-full text-[10px] font-semibold px-2 py-0.5 border uppercase tracking-wide ${reconSummary.triggeredBy === "manual" ? "bg-blue-500/20 text-blue-400 border-blue-500/30" : "bg-zinc-500/20 text-zinc-400 border-zinc-500/30"}`}>
                    {reconSummary.triggeredBy === "manual" ? "Manual" : "Auto"}
                  </span>
                  {(reconSummary as any).demoDataOnly && (
                    <span className="rounded-full bg-amber-500/20 text-amber-400 text-[10px] font-semibold px-2 py-0.5 border border-amber-500/30 uppercase tracking-wide">Demo</span>
                  )}
                  {hasUnmatched && (
                    <span className="rounded-full bg-rose-500/20 text-rose-400 text-[10px] font-semibold px-2 py-0.5 border border-rose-500/30 uppercase tracking-wide">
                      Needs Review
                    </span>
                  )}
                </div>
                <Link href="/admin/reconciliation">
                  <span className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors">
                    View full run <ChevronRight className="w-3 h-3" />
                  </span>
                </Link>
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <Link href={`/admin/reconciliation?run=${reconSummary.runId}`} className="block rounded-lg bg-background/50 border border-border/40 p-3 hover:border-emerald-400/60 hover:bg-background/80 transition-all cursor-pointer">
                    <div className="flex items-center justify-between gap-1.5 mb-1">
                      <div className="flex items-center gap-1.5">
                        <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                        <p className="text-[11px] text-muted-foreground">Matched</p>
                      </div>
                      <ChevronRight className="w-3 h-3 text-muted-foreground/60" />
                    </div>
                    <p className="text-lg font-bold text-emerald-400 tabular-nums">{reconSummary.totalMatched ?? 0}</p>
                    <p className="text-[11px] text-muted-foreground font-mono">₹{Number(reconSummary.matchedAmount ?? 0).toLocaleString()}</p>
                  </Link>
                  <Link href={`/admin/reconciliation?run=${reconSummary.runId}`} className={`block rounded-lg bg-background/50 border p-3 hover:bg-background/80 transition-all cursor-pointer ${hasUnmatched ? "border-rose-500/30 hover:border-rose-400/70" : "border-border/40 hover:border-primary/60"}`}>
                    <div className="flex items-center justify-between gap-1.5 mb-1">
                      <div className="flex items-center gap-1.5">
                        <XCircle className={`w-3 h-3 ${hasUnmatched ? "text-rose-400" : "text-muted-foreground"}`} />
                        <p className="text-[11px] text-muted-foreground">Unmatched</p>
                      </div>
                      <ChevronRight className="w-3 h-3 text-muted-foreground/60" />
                    </div>
                    <p className={`text-lg font-bold tabular-nums ${hasUnmatched ? "text-rose-400" : "text-muted-foreground"}`}>{reconSummary.totalUnmatched ?? 0}</p>
                    <p className="text-[11px] text-muted-foreground font-mono">₹{Number(reconSummary.unmatchedAmount ?? 0).toLocaleString()}</p>
                  </Link>
                  <Link href={`/admin/reconciliation?run=${reconSummary.runId}`} className="block rounded-lg bg-background/50 border border-border/40 p-3 hover:border-primary/60 hover:bg-background/80 transition-all cursor-pointer">
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-[11px] text-muted-foreground">Date Range</p>
                      <ChevronRight className="w-3 h-3 text-muted-foreground/60" />
                    </div>
                    <p className="text-sm font-medium font-mono">{reconSummary.dateFrom}</p>
                    <p className="text-[11px] text-muted-foreground">to {reconSummary.dateTo}</p>
                  </Link>
                  <Link href={`/admin/reconciliation?run=${reconSummary.runId}`} className="block rounded-lg bg-background/50 border border-border/40 p-3 hover:border-primary/60 hover:bg-background/80 transition-all cursor-pointer">
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-[11px] text-muted-foreground">Run At</p>
                      <ChevronRight className="w-3 h-3 text-muted-foreground/60" />
                    </div>
                    <p className="text-sm font-medium">{reconSummary.runAt ? format(new Date(reconSummary.runAt), "MMM d, yyyy") : "—"}</p>
                    <p className="text-[11px] text-muted-foreground">{reconSummary.runAt ? format(new Date(reconSummary.runAt), "h:mm a") : ""}</p>
                  </Link>
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })()}

      {githubSync && (() => {
        const isFailure = githubSync.status === "failure";
        const isNever = githubSync.status === "never";
        return (
          <Link href="/admin/settings#github-sync">
            <Card className={`cursor-pointer transition-all hover:border-border/80 ${isFailure ? "border-rose-500/40 bg-rose-500/5 hover:bg-rose-500/10" : isNever ? "border-border/50 bg-card/50" : "border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/10"}`}>
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${isFailure ? "bg-rose-500/10" : isNever ? "bg-muted/30" : "bg-emerald-500/10"}`}>
                      <Github className={`w-4 h-4 ${isFailure ? "text-rose-400" : isNever ? "text-muted-foreground" : "text-emerald-400"}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <p className="text-xs text-muted-foreground">Last GitHub Sync</p>
                        {!isNever && (
                          <span className={`rounded-full text-[10px] font-semibold px-2 py-0.5 border uppercase tracking-wide ${isFailure ? "bg-rose-500/20 text-rose-400 border-rose-500/30" : "bg-emerald-500/20 text-emerald-400 border-emerald-500/30"}`}>
                            {isFailure ? "Failed" : "Success"}
                          </span>
                        )}
                        {consecutiveRetryFailures >= 2 && (
                          <span
                            className="rounded-full text-[10px] font-semibold px-2 py-0.5 border uppercase tracking-wide bg-amber-500/20 text-amber-400 border-amber-500/30"
                            title={`${consecutiveRetryFailures} consecutive retries have not resolved the issue. Check credentials or repository permissions.`}
                          >
                            {consecutiveRetryFailures} Retries Failed
                          </span>
                        )}
                      </div>
                      {isNever ? (
                        <p className="text-sm text-muted-foreground">Never run</p>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
                          <p className="text-sm font-medium">{githubSync.repo ?? "—"}</p>
                          {githubSync.syncedAt && (
                            <p className="text-xs text-muted-foreground">{format(new Date(githubSync.syncedAt), "MMM d, yyyy 'at' h:mm a")}</p>
                          )}
                        </div>
                      )}
                      {isFailure && githubSync.errorMessage && (
                        <p className="text-xs text-rose-400 mt-1 truncate" title={githubSync.errorMessage}>{githubSync.errorMessage}</p>
                      )}
                      {githubSyncHistory && githubSyncHistory.entries.length > 0 && (() => {
                        const recent = githubSyncHistory.entries.slice(0, 10);
                        const succeeded = recent.filter((e) => e.status === "success").length;
                        return (
                          <div className="mt-2 flex items-center gap-2">
                            <span className="text-xs text-muted-foreground shrink-0">
                              {succeeded}/{recent.length} runs succeeded in the last {recent.length} runs
                            </span>
                            <div className="flex items-center gap-0.5">
                              {recent.slice().reverse().map((entry, i) => (
                                <span
                                  key={i}
                                  title={`${entry.status === "success" ? "Success" : "Failed"} — ${format(new Date(entry.syncedAt), "MMM d, h:mm a")}${entry.errorMessage ? `: ${entry.errorMessage}` : ""}`}
                                  className={`inline-block w-1.5 h-4 rounded-sm ${entry.status === "failure" ? "bg-rose-500" : "bg-emerald-500/60"}`}
                                />
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-xs text-muted-foreground shrink-0">
                    <span>{isFailure ? "Investigate" : "View settings"}</span>
                    <ChevronRight className="w-3 h-3" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </Link>
        );
      })()}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Volume — Last 30 Days</CardTitle>
        </CardHeader>
        <CardContent className="h-[300px]">
          {chartLoading ? (
            <div className="w-full h-full animate-pulse bg-muted/20 rounded-md" />
          ) : chartData && chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorDep2" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(var(--chart-1))" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="hsl(var(--chart-1))" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorWit2" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(var(--chart-5))" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="hsl(var(--chart-5))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tickFormatter={(v) => format(new Date(v), "MMM d")} stroke="hsl(var(--muted-foreground))" fontSize={11} tickLine={false} axisLine={false} dy={8} />
                <YAxis tickFormatter={(v) => `₹${v >= 1000 ? `${(v/1000).toFixed(0)}k` : v}`} stroke="hsl(var(--muted-foreground))" fontSize={11} tickLine={false} axisLine={false} dx={-8} />
                <Tooltip contentStyle={{ backgroundColor: "hsl(var(--card))", borderColor: "hsl(var(--border))" }} itemStyle={{ color: "hsl(var(--foreground))" }} labelFormatter={(v) => format(new Date(v), "MMM d, yyyy")} />
                <Area type="monotone" dataKey="deposits" name="Deposits" stroke="hsl(var(--chart-1))" fillOpacity={1} fill="url(#colorDep2)" strokeWidth={2} />
                <Area type="monotone" dataKey="withdrawals" name="Payouts" stroke="hsl(var(--chart-5))" fillOpacity={1} fill="url(#colorWit2)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-muted-foreground text-sm">No data available</div>
          )}
        </CardContent>
      </Card>

      {/* Provider Volume Breakdown */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-primary" />
              <CardTitle className="text-base">Volume by Provider</CardTitle>
            </div>
            <Link href="/admin/transactions">
              <span className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors">
                View all <ChevronRight className="w-3 h-3" />
              </span>
            </Link>
          </div>
        </CardHeader>
        <CardContent>
          {pvLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-12 bg-muted/20 rounded-lg animate-pulse" />)}
            </div>
          ) : providerVolumes && providerVolumes.data.length > 0 ? (() => {
            const maxVol = Math.max(...providerVolumes.data.map((p) => p.totalVolume), 1);
            return (
              <div className="space-y-3">
                {providerVolumes.data.map((p, i) => {
                  const pct = Math.round((p.totalVolume / maxVol) * 100);
                  const successRate = p.txCount > 0 ? Math.round((p.successCount / p.txCount) * 100) : 0;
                  const color = PROVIDER_COLORS[i % PROVIDER_COLORS.length];
                  return (
                    <button
                      key={p.provider}
                      onClick={() => setLocation(`/admin/transactions?provider=${encodeURIComponent(p.provider)}`)}
                      className="w-full text-left group rounded-lg border border-border/40 bg-muted/10 hover:bg-muted/20 hover:border-border/70 transition-all px-4 py-3"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: color }}
                          />
                          <span className="text-sm font-medium">{p.providerName}</span>
                          <span className="text-[10px] text-muted-foreground bg-muted/30 px-1.5 py-0.5 rounded font-mono uppercase">{p.provider}</span>
                        </div>
                        <div className="flex items-center gap-3 text-xs text-muted-foreground">
                          <span className="font-mono font-semibold text-foreground">₹{p.totalVolume >= 1000000 ? `${(p.totalVolume / 1000000).toFixed(1)}M` : p.totalVolume >= 1000 ? `${(p.totalVolume / 1000).toFixed(1)}k` : p.totalVolume.toLocaleString()}</span>
                          <span>{p.txCount} txn{p.txCount !== 1 ? "s" : ""}</span>
                          <span className={successRate >= 80 ? "text-emerald-400" : successRate >= 50 ? "text-amber-400" : "text-rose-400"}>
                            {successRate}% ok
                          </span>
                          <ChevronRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                        </div>
                      </div>
                      <div className="w-full bg-muted/30 rounded-full h-1.5">
                        <div
                          className="h-1.5 rounded-full transition-all"
                          style={{ width: `${pct}%`, backgroundColor: color }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })() : (
            <div className="py-8 flex flex-col items-center justify-center text-muted-foreground text-sm gap-1">
              <Zap className="w-8 h-8 opacity-20 mb-1" />
              <p>No provider data yet</p>
              <p className="text-xs opacity-60">Transactions linked to providers will appear here</p>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top Merchant Volumes</CardTitle>
          </CardHeader>
          <CardContent className="h-[300px]">
            {mvLoading ? (
              <div className="w-full h-full animate-pulse bg-muted/20 rounded-md" />
            ) : merchantVolumes && merchantVolumes.data.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={merchantVolumes.data.slice(0, 6)} margin={{ top: 4, right: 8, left: 0, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                  <XAxis
                    dataKey="merchantName"
                    stroke="hsl(var(--muted-foreground))"
                    fontSize={10}
                    tickLine={false}
                    axisLine={false}
                    height={58}
                    dy={6}
                    angle={-25}
                    textAnchor="end"
                    interval={0}
                    tickFormatter={(value) => truncateChartLabel(String(value ?? ""), 14)}
                    tick={{ fill: "hsl(var(--muted-foreground))" }}
                  />
                  <YAxis tickFormatter={(v) => `₹${v >= 1000 ? `${(v/1000).toFixed(0)}k` : v}`} stroke="hsl(var(--muted-foreground))" fontSize={10} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{ backgroundColor: "hsl(var(--card))", borderColor: "hsl(var(--border))" }}
                    labelFormatter={(label) => String(label ?? "")}
                    formatter={(v: any) => [`₹${Number(v).toLocaleString()}`, ""]}
                  />
                  <Legend
                    verticalAlign="top"
                    align="right"
                    height={28}
                    formatter={(v) => <span className="text-xs text-muted-foreground capitalize">{v}</span>}
                  />
                  <Bar dataKey="totalDeposits" name="Deposits" fill="hsl(var(--chart-1))" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="totalWithdrawals" name="Payouts" fill="hsl(var(--chart-5))" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="w-full h-full flex items-center justify-center text-muted-foreground text-sm">No merchant data</div>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/50">
          <CardHeader>
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              <CardTitle className="text-base">Risk Monitoring</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {risk ? (
              <>
                <div className="grid grid-cols-3 gap-3">
                  <Link href="/admin/transactions" className="block rounded-lg bg-muted/20 border border-transparent hover:border-amber-400/50 hover:bg-muted/35 p-3 text-center transition-all cursor-pointer">
                    <p className="text-2xl font-bold text-amber-400">{risk.highValueCount}</p>
                    <p className="text-xs text-muted-foreground mt-1">High-Value</p>
                    <p className="text-[10px] text-muted-foreground opacity-60">&gt;₹1L</p>
                  </Link>
                  <Link href="/admin/transactions?status=failed" className="block rounded-lg bg-muted/20 border border-transparent hover:border-rose-400/50 hover:bg-muted/35 p-3 text-center transition-all cursor-pointer">
                    <p className="text-2xl font-bold text-rose-400">{risk.failedRatePercent}%</p>
                    <p className="text-xs text-muted-foreground mt-1">Failure Rate</p>
                    <p className="text-[10px] text-muted-foreground opacity-60">overall</p>
                  </Link>
                  <Link href="/admin/transactions?status=pending" className="block rounded-lg bg-muted/20 border border-transparent hover:border-orange-400/50 hover:bg-muted/35 p-3 text-center transition-all cursor-pointer">
                    <p className="text-2xl font-bold text-orange-400">{risk.suspiciousCount}</p>
                    <p className="text-xs text-muted-foreground mt-1">Flagged</p>
                    <p className="text-[10px] text-muted-foreground opacity-60">items</p>
                  </Link>
                </div>
                {risk.topFailingMerchants.length > 0 ? (
                  <div>
                    <p className="text-xs text-muted-foreground mb-2 flex items-center gap-1">
                      <TrendingDown className="w-3 h-3" /> Top failing merchants
                    </p>
                    <div className="space-y-2">
                      {risk.topFailingMerchants.map((m: any) => (
                        <Link
                          key={m.merchantId}
                          href={`/admin/merchants?search=${encodeURIComponent(m.merchantName ?? "")}`}
                          className="flex items-center justify-between rounded-md px-2 py-1 hover:bg-muted/30 transition-colors cursor-pointer"
                        >
                          <span className="text-sm truncate max-w-[140px]">{m.merchantName}</span>
                          <div className="flex items-center gap-2">
                            <div className="w-24 bg-muted/30 rounded-full h-1.5">
                              <div className="h-1.5 rounded-full bg-rose-500" style={{ width: `${Math.min(100, m.failedRate)}%` }} />
                            </div>
                            <span className="text-xs text-rose-400 font-mono w-10 text-right">{m.failedRate.toFixed(0)}%</span>
                          </div>
                        </Link>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg bg-emerald-500/5 border border-emerald-500/20 p-4 text-center">
                    <p className="text-sm text-emerald-400">No high-risk merchants detected</p>
                    <p className="text-xs text-muted-foreground mt-1">All merchants within normal parameters</p>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-3">
                {Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-16 bg-muted/20 rounded-lg animate-pulse" />)}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
