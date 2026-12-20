import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useGetMe } from "@workspace/api-client-react";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Building2,
  ShieldCheck,
  KeyRound,
  RefreshCw,
  Copy,
  CheckCircle2,
  AlertTriangle,
  Search,
  Users,
  Percent,
  Activity,
  Plus,
  Trash2,
  SlidersHorizontal,
  Globe,
  PlugZap,
  Clock,
  Lock,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  bankingFetch,
  formatInrBanking,
  serviceDisplayName,
  type BankingAdminConfig,
  type BankingAdminTransaction,
  type BankingCommissionSlab,
  type BankingMerchantRow,
  type BankingServiceType,
} from "@/lib/banking-helpers";
import {
  canSubmitManualResolve,
  handleManualResolveDialogAction,
  isEligibleForManualResolveUi,
} from "@/lib/banking-manual-resolve";

function statusBadge(status: string) {
  switch (status) {
    case "SUCCESS":
      return <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">Success</Badge>;
    case "PENDING":
      return <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30">Pending</Badge>;
    case "REFUNDED":
      return <Badge className="bg-sky-500/15 text-sky-400 border-sky-500/30">Refunded</Badge>;
    default:
      return <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/30">Failed</Badge>;
  }
}

export default function AdminBankingPage() {
  const qc = useQueryClient();
  const { data: meData } = useGetMe();
  const isSuperAdmin = Boolean((meData as any)?.isSuperAdmin || (meData as any)?.user?.isSuperAdmin);

  const [activeTab, setActiveTab] = useState<string>("merchants");
  const [merchantSearch, setMerchantSearch] = useState("");
  const [txnSearch, setTxnSearch] = useState("");
  const [txnServiceFilter, setTxnServiceFilter] = useState("all");
  const [txnStatusFilter, setTxnStatusFilter] = useState("all");
  const [txnEnvFilter, setTxnEnvFilter] = useState<"all" | "live" | "sandbox">("all");
  const [statsEnvView, setStatsEnvView] = useState<"live" | "sandbox" | null>(null);

  // Config form state (Super Admin only) — locked until real config hydrates from server
  const [configHydrated, setConfigHydrated] = useState(false);
  const [baseUrl, setBaseUrl] = useState("https://partner.codecraftsdigisoft.com");
  const [callbackBaseUrl, setCallbackBaseUrl] = useState("https://rasokart.com");
  const [environment, setEnvironment] = useState<"sandbox" | "live">("sandbox");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [masterEnabled, setMasterEnabled] = useState(true);
  const [rechargeEnabled, setRechargeEnabled] = useState(true);
  const [bbpsEnabled, setBbpsEnabled] = useState(true);
  const [aepsPayoutEnabled, setAepsPayoutEnabled] = useState(true);
  const [dmtEnabled, setDmtEnabled] = useState(false);
  const [aepsEnabled, setAepsEnabled] = useState(false);
  const [detectedIp, setDetectedIp] = useState<string | null>(null);

  // Controlled manual resolution modal (Cancel never triggers any mutation)
  const [resolveModal, setResolveModal] = useState<{
    txn: BankingAdminTransaction;
    targetStatus: "SUCCESS" | "FAILED";
  } | null>(null);
  const [resolveBankRrn, setResolveBankRrn] = useState("");
  const [resolveReason, setResolveReason] = useState("");
  const [resolveBankConfirmed, setResolveBankConfirmed] = useState(false);

  // Merchant limit edit dialog
  const [limitModalMerchant, setLimitModalMerchant] = useState<BankingMerchantRow | null>(null);
  const [editDailyLimit, setEditDailyLimit] = useState("200000");
  const [editSingleLimit, setEditSingleLimit] = useState("50000");
  const [editNotes, setEditNotes] = useState("");

  // New commission slab dialog
  const [slabModalOpen, setSlabModalOpen] = useState(false);
  const [slabService, setSlabService] = useState<BankingServiceType>("recharge");
  const [slabPlan, setSlabPlan] = useState("ALL");
  const [slabLabel, setSlabLabel] = useState("");
  const [slabMin, setSlabMin] = useState("10");
  const [slabMax, setSlabMax] = useState("50000");
  const [slabKind, setSlabKind] = useState<"commission" | "surcharge">("commission");
  const [slabMode, setSlabMode] = useState<"percent" | "flat">("percent");
  const [slabValue, setSlabValue] = useState("1.5");
  const [slabAgentPct, setSlabAgentPct] = useState("20");

  // Queries
  const overviewQuery = useQuery({
    queryKey: ["banking-admin-overview"],
    queryFn: () => bankingFetch<{
      environment: "live" | "sandbox";
      masterEnabled: boolean;
      hasApiKey: boolean;
      stats: {
        totalCount: number;
        successCount: number;
        pendingCount: number;
        failedCount: number;
        successVolumeInr: string;
        totalCommissionInr: string;
        totalSurchargeInr: string;
        enabledMerchants: number;
      };
      statsByEnvironment?: {
        live: {
          totalCount: number;
          successCount: number;
          pendingCount: number;
          failedCount: number;
          successVolumeInr: string;
          totalCommissionInr: string;
          totalSurchargeInr: string;
          enabledMerchants: number;
        };
        sandbox: {
          totalCount: number;
          successCount: number;
          pendingCount: number;
          failedCount: number;
          successVolumeInr: string;
          totalCommissionInr: string;
          totalSurchargeInr: string;
          enabledMerchants: number;
        };
      };
    }>("/admin/overview"),
  });

  const configQuery = useQuery({
    queryKey: ["banking-admin-config"],
    queryFn: () => bankingFetch<{ config: BankingAdminConfig }>("/admin/config"),
    enabled: isSuperAdmin,
  });

  useEffect(() => {
    if (configQuery.isError) {
      setConfigHydrated(false);
      return;
    }
    const c = configQuery.data?.config;
    if (!c) return;
    setBaseUrl(c.baseUrl);
    setCallbackBaseUrl(c.callbackBaseUrl);
    setEnvironment(c.environment);
    setMasterEnabled(c.masterEnabled);
    setRechargeEnabled(c.rechargeEnabled);
    setBbpsEnabled(c.bbpsEnabled);
    setAepsPayoutEnabled(c.aepsPayoutEnabled);
    setDmtEnabled(c.dmtEnabled);
    setAepsEnabled(c.aepsEnabled);
    setConfigHydrated(true);
  }, [configQuery.data, configQuery.isError]);

  const merchantsQuery = useQuery({
    queryKey: ["banking-admin-merchants", merchantSearch],
    queryFn: () =>
      bankingFetch<{ merchants: BankingMerchantRow[] }>(
        `/admin/merchants${merchantSearch ? `?search=${encodeURIComponent(merchantSearch)}` : ""}`,
      ),
    enabled: isSuperAdmin,
  });

  const slabsQuery = useQuery({
    queryKey: ["banking-admin-slabs"],
    queryFn: () => bankingFetch<{ slabs: BankingCommissionSlab[] }>("/admin/slabs"),
    enabled: isSuperAdmin,
  });

  const txnsQuery = useQuery({
    queryKey: ["banking-admin-txns", txnServiceFilter, txnStatusFilter, txnEnvFilter, txnSearch],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (txnServiceFilter !== "all") qs.set("serviceType", txnServiceFilter);
      if (txnStatusFilter !== "all") qs.set("status", txnStatusFilter);
      if (txnEnvFilter !== "all") qs.set("environment", txnEnvFilter);
      if (txnSearch.trim()) qs.set("search", txnSearch.trim());
      return bankingFetch<{ transactions: BankingAdminTransaction[] }>(`/admin/transactions?${qs.toString()}`);
    },
  });

  // Mutations
  const saveConfigMutation = useMutation({
    mutationFn: (opts?: { regenerateWebhookSecret?: boolean }) =>
      bankingFetch<{ config: BankingAdminConfig }>("/admin/config", {
        method: "PUT",
        body: JSON.stringify({
          baseUrl,
          callbackBaseUrl,
          environment,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
          ...(opts?.regenerateWebhookSecret ? { regenerateWebhookSecret: true } : {}),
          masterEnabled,
          rechargeEnabled,
          bbpsEnabled,
          aepsPayoutEnabled,
          dmtEnabled,
          aepsEnabled,
        }),
      }),
    onSuccess: () => {
      setApiKeyInput("");
      toast.success("Banking provider configuration saved securely.");
      qc.invalidateQueries({ queryKey: ["banking-admin-config"] });
      qc.invalidateQueries({ queryKey: ["banking-admin-overview"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const detectIpMutation = useMutation({
    mutationFn: () => bankingFetch<{ ip: string | null; source: string }>("/admin/server-ip"),
    onSuccess: (res) => {
      if (res.ip) {
        setDetectedIp(res.ip);
        toast.success(`VPS Outgoing IP detected: ${res.ip}`);
      } else {
        toast.error("Could not detect VPS IP right now.");
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const testConnMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{
        ok: boolean;
        environment: string;
        ipWhitelistBlocked?: boolean;
        message: string;
        operatorsCount?: number;
        categoriesCount?: number;
      }>("/admin/test-connection", { method: "POST" }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["banking-admin-config"] });
      if (res.ok) {
        toast.success(
          `${res.message} (Operators: ${res.operatorsCount ?? 0}, BBPS Categories: ${res.categoriesCount ?? 0})`,
        );
      } else if (res.ipWhitelistBlocked) {
        toast.warning(res.message);
      } else {
        toast.error(res.message);
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateMerchantPermMutation = useMutation({
    mutationFn: ({ merchantId, payload }: { merchantId: number; payload: Record<string, unknown> }) =>
      bankingFetch(`/admin/merchants/${merchantId}/permissions`, {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      toast.success("Merchant service permission updated.");
      qc.invalidateQueries({ queryKey: ["banking-admin-merchants"] });
      qc.invalidateQueries({ queryKey: ["banking-admin-overview"] });
      setLimitModalMerchant(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createSlabMutation = useMutation({
    mutationFn: () =>
      bankingFetch("/admin/slabs", {
        method: "POST",
        body: JSON.stringify({
          serviceType: slabService,
          planScope: slabPlan,
          label: slabLabel.trim(),
          minAmount: Number(slabMin),
          maxAmount: Number(slabMax),
          chargeKind: slabKind,
          calcMode: slabMode,
          value: Number(slabValue),
          agentSharePct: Number(slabAgentPct),
          isActive: true,
        }),
      }),
    onSuccess: () => {
      toast.success("Commission slab added.");
      setSlabModalOpen(false);
      setSlabLabel("");
      qc.invalidateQueries({ queryKey: ["banking-admin-slabs"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const toggleSlabMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) =>
      bankingFetch(`/admin/slabs/${id}`, {
        method: "PUT",
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["banking-admin-slabs"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteSlabMutation = useMutation({
    mutationFn: (id: number) => bankingFetch(`/admin/slabs/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Commission slab removed.");
      qc.invalidateQueries({ queryKey: ["banking-admin-slabs"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const reconcileMutation = useMutation({
    mutationFn: (txnId: string) => bankingFetch(`/admin/transactions/${txnId}/reconcile`, { method: "POST" }),
    onSuccess: (res: any) => {
      toast.success(res?.message || "Status refreshed.");
      qc.invalidateQueries({ queryKey: ["banking-admin-txns"] });
      qc.invalidateQueries({ queryKey: ["banking-admin-overview"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const manualResolveMutation = useMutation({
    mutationFn: ({
      txnId,
      targetStatus,
      bankConfirmed,
      bankRrn,
      reason,
    }: {
      txnId: string;
      targetStatus: "SUCCESS" | "FAILED";
      bankConfirmed: boolean;
      bankRrn?: string;
      reason?: string;
    }) =>
      bankingFetch(`/admin/transactions/${txnId}/manual-resolve`, {
        method: "POST",
        body: JSON.stringify({ targetStatus, bankConfirmed, bankRrn, reason }),
      }),
    onSuccess: (res: any) => {
      toast.success(res?.message || "Transaction resolved.");
      setResolveModal(null);
      setResolveBankRrn("");
      setResolveReason("");
      setResolveBankConfirmed(false);
      qc.invalidateQueries({ queryKey: ["banking-admin-txns"] });
      qc.invalidateQueries({ queryKey: ["banking-admin-overview"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openResolveDialog = (txn: BankingAdminTransaction, targetStatus: "SUCCESS" | "FAILED") => {
    setResolveBankRrn(txn.providerRefId ?? "");
    setResolveReason("");
    setResolveBankConfirmed(false);
    setResolveModal({ txn, targetStatus });
  };

  const copyText = (val: string, label: string) => {
    navigator.clipboard.writeText(val);
    toast.success(`${label} copied`);
  };

  const activeProviderEnv: "live" | "sandbox" =
    overviewQuery.data?.environment === "live" ? "live" : "sandbox";
  const selectedStatsEnv: "live" | "sandbox" = statsEnvView ?? activeProviderEnv;
  const liveStats = overviewQuery.data?.statsByEnvironment?.live;
  const sandboxStats = overviewQuery.data?.statsByEnvironment?.sandbox;
  const stats =
    overviewQuery.data?.statsByEnvironment?.[selectedStatsEnv] ?? overviewQuery.data?.stats;
  const cfg = configQuery.data?.config;
  const configReady = Boolean(cfg && configHydrated && !configQuery.isLoading && !configQuery.isError);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight">Banking &amp; Utility Control Center</h1>
            <Badge
              className={
                overviewQuery.data?.environment === "live"
                  ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                  : "bg-amber-500/15 text-amber-400 border-amber-500/30"
              }
            >
              {overviewQuery.data?.environment === "live" ? "LIVE API" : "SANDBOX SIMULATOR"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            Super Admin hierarchy control for Recharge, BBPS, Instant Payout, DMT &amp; AEPS — enable services per merchant, manage slabs, and plug in your live API key.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            qc.invalidateQueries({ queryKey: ["banking-admin-overview"] });
            qc.invalidateQueries({ queryKey: ["banking-admin-txns"] });
            if (isSuperAdmin) {
              qc.invalidateQueries({ queryKey: ["banking-admin-config"] });
              qc.invalidateQueries({ queryKey: ["banking-admin-merchants"] });
              qc.invalidateQueries({ queryKey: ["banking-admin-slabs"] });
            }
          }}
        >
          <RefreshCw className="w-4 h-4 mr-2" /> Refresh
        </Button>
      </div>

      {/* Separate Live vs Sandbox Report Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/50 px-3.5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-muted-foreground">Report Scope:</span>
          <div className="inline-flex rounded-md border border-border/70 bg-background p-0.5">
            <button
              type="button"
              data-no-touch-expand
              onClick={() => setStatsEnvView("live")}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                selectedStatsEnv === "live"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Live Only ({liveStats?.totalCount ?? 0})
            </button>
            <button
              type="button"
              data-no-touch-expand
              onClick={() => setStatsEnvView("sandbox")}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                selectedStatsEnv === "sandbox"
                  ? "bg-amber-500/20 text-amber-300"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Sandbox Only ({sandboxStats?.totalCount ?? 0})
            </button>
          </div>
          <Badge
            variant="outline"
            className={
              selectedStatsEnv === "live"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : "border-amber-500/40 bg-amber-500/10 text-amber-300"
            }
          >
            {selectedStatsEnv === "live"
              ? "Showing LIVE Production Totals Only"
              : "Showing SANDBOX Simulator Totals Only (Not Real Money)"}
          </Badge>
        </div>
        <span className="text-[11px] text-muted-foreground">
          Live: {formatInrBanking(liveStats?.successVolumeInr)} · Sandbox:{" "}
          {formatInrBanking(sandboxStats?.successVolumeInr)}
        </span>
      </div>

      {/* Clickable KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card
          className="cursor-pointer hover:border-primary/50 transition-colors"
          onClick={() => {
            setTxnEnvFilter(selectedStatsEnv);
            setTxnStatusFilter("SUCCESS");
            setActiveTab("transactions");
          }}
        >
          <CardContent className="pt-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Success Volume ({selectedStatsEnv.toUpperCase()})</span>
              <Activity className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-bold mt-2">{formatInrBanking(stats?.successVolumeInr)}</div>
            <p className="text-xs text-muted-foreground mt-1">{stats?.successCount ?? 0} successful transactions</p>
          </CardContent>
        </Card>

        <Card
          className="cursor-pointer hover:border-amber-500/50 transition-colors"
          onClick={() => {
            setTxnEnvFilter(selectedStatsEnv);
            setTxnStatusFilter("PENDING");
            setActiveTab("transactions");
          }}
        >
          <CardContent className="pt-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Pending Queue ({selectedStatsEnv.toUpperCase()})</span>
              <Clock className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-2xl font-bold mt-2">{stats?.pendingCount ?? 0}</div>
            <p className="text-xs text-muted-foreground mt-1">Auto-reconciles every 2 min</p>
          </CardContent>
        </Card>

        <Card
          className="cursor-pointer hover:border-sky-500/50 transition-colors"
          onClick={() => isSuperAdmin && setActiveTab("merchants")}
        >
          <CardContent className="pt-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Enabled Merchants</span>
              <Users className="w-4 h-4 text-sky-400" />
            </div>
            <div className="text-2xl font-bold mt-2">{stats?.enabledMerchants ?? 0}</div>
            <p className="text-xs text-muted-foreground mt-1">Explicitly granted by Super Admin</p>
          </CardContent>
        </Card>

        <Card
          className="cursor-pointer hover:border-violet-500/50 transition-colors"
          onClick={() => isSuperAdmin && setActiveTab("slabs")}
        >
          <CardContent className="pt-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Commissions / Fees ({selectedStatsEnv.toUpperCase()})</span>
              <Percent className="w-4 h-4 text-violet-400" />
            </div>
            <div className="text-2xl font-bold mt-2">{formatInrBanking(stats?.totalSurchargeInr)}</div>
            <p className="text-xs text-muted-foreground mt-1">
              Cashback paid: {formatInrBanking(stats?.totalCommissionInr)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex flex-wrap h-auto gap-1">
          {isSuperAdmin && (
            <TabsTrigger value="merchants" className="gap-1.5">
              <Users className="w-4 h-4" /> Merchant Permissions
            </TabsTrigger>
          )}
          {isSuperAdmin && (
            <TabsTrigger value="config" className="gap-1.5">
              <KeyRound className="w-4 h-4" /> Provider &amp; API Key
            </TabsTrigger>
          )}
          {isSuperAdmin && (
            <TabsTrigger value="slabs" className="gap-1.5">
              <Percent className="w-4 h-4" /> Commission Slabs
            </TabsTrigger>
          )}
          <TabsTrigger value="transactions" className="gap-1.5">
            <Activity className="w-4 h-4" /> Live Transactions
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: TOP-DOWN MERCHANT PERMISSIONS */}
        {isSuperAdmin && (
          <TabsContent value="merchants" className="space-y-4 mt-4">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      Top-Down Merchant Service Permissions
                    </CardTitle>
                    <CardDescription>
                      All banking services are locked by default. Toggle individual services ON for specific merchants — only granted services appear in their portal.
                    </CardDescription>
                  </div>
                  <div className="relative w-full md:w-64 shrink-0">
                    <Search className="w-4 h-4 absolute left-3 top-2.5 text-muted-foreground" />
                    <Input
                      placeholder="Search merchant or email..."
                      className="pl-9 w-full"
                      value={merchantSearch}
                      onChange={(e) => setMerchantSearch(e.target.value)}
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Merchant &amp; Agent</TableHead>
                      <TableHead>Wallet</TableHead>
                      <TableHead className="text-center">Recharge</TableHead>
                      <TableHead className="text-center">BBPS</TableHead>
                      <TableHead className="text-center">Instant Payout</TableHead>
                      <TableHead className="text-center">DMT</TableHead>
                      <TableHead className="text-center">AEPS</TableHead>
                      <TableHead>Limits</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(merchantsQuery.data?.merchants ?? []).map((m) => (
                      <TableRow key={m.merchantId}>
                        <TableCell>
                          <div className="font-medium">{m.businessName}</div>
                          <div className="text-xs text-muted-foreground">{m.email}</div>
                          <div className="flex items-center gap-1.5 mt-1">
                            <Badge variant="outline" className="text-[10px]">
                              {m.status}
                            </Badge>
                            {m.agentName && (
                              <Badge className="bg-violet-500/15 text-violet-300 border-violet-500/30 text-[10px]">
                                Agent: {m.agentName}
                              </Badge>
                            )}
                            {m.permissions.aepsOutletId && (
                              <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px] font-mono">
                                AEPS: {m.permissions.aepsOutletId}
                              </Badge>
                            )}
                            {m.permissions.dmtOutletId && (
                              <Badge className="bg-sky-500/15 text-sky-300 border-sky-500/30 text-[10px] font-mono">
                                DMT: {m.permissions.dmtOutletId}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{formatInrBanking(m.walletBalance)}</TableCell>
                        {(
                          [
                            ["rechargeEnabled", m.permissions.rechargeEnabled],
                            ["bbpsEnabled", m.permissions.bbpsEnabled],
                            ["aepsPayoutEnabled", m.permissions.aepsPayoutEnabled],
                            ["dmtEnabled", m.permissions.dmtEnabled],
                            ["aepsEnabled", m.permissions.aepsEnabled],
                          ] as const
                        ).map(([field, val]) => (
                          <TableCell key={field} className="text-center">
                            <Switch
                              checked={val}
                              disabled={updateMerchantPermMutation.isPending}
                              onCheckedChange={(checked) =>
                                updateMerchantPermMutation.mutate({
                                  merchantId: m.merchantId,
                                  payload: { [field]: checked },
                                })
                              }
                            />
                          </TableCell>
                        ))}
                        <TableCell>
                          <div className="text-xs">
                            <div>Daily: {formatInrBanking(m.permissions.dailyLimitInr)}</div>
                            <div className="text-muted-foreground">
                              Max Txn: {formatInrBanking(m.permissions.singleTxnLimitInr)}
                            </div>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 mt-1 text-xs"
                            onClick={() => {
                              setLimitModalMerchant(m);
                              setEditDailyLimit(String(Number(m.permissions.dailyLimitInr)));
                              setEditSingleLimit(String(Number(m.permissions.singleTxnLimitInr)));
                              setEditNotes(m.permissions.notes || "");
                            }}
                          >
                            <SlidersHorizontal className="w-3 h-3 mr-1" /> Edit Limits
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {!merchantsQuery.isLoading && (merchantsQuery.data?.merchants ?? []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                          No merchants found.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* TAB 2: SUPER ADMIN PROVIDER & API CONFIGURATION */}
        {isSuperAdmin && (
          <TabsContent value="config" className="space-y-4 mt-4">
            {/* VPS IP Whitelist & Quick Go-Live Banner */}
            <Card className="border-sky-500/30 bg-sky-500/5">
              <CardContent className="pt-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-semibold text-sky-300">
                    <Globe className="w-4 h-4" /> Step 1: Whitelist Your Real VPS Outgoing IP with CodeCrafts
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Because rasokart.com sits behind Cloudflare, DNS lookup returns Cloudflare IPs. Click Detect to fetch your server&apos;s exact outgoing IPv4 for CodeCrafts IP whitelisting.
                  </p>
                  {detectedIp && (
                    <div className="flex items-center gap-2 pt-1">
                      <code className="px-2.5 py-1 rounded bg-background border font-mono text-sm font-semibold">
                        {detectedIp}
                      </code>
                      <Button size="sm" variant="secondary" onClick={() => copyText(detectedIp, "VPS IP")}>
                        <Copy className="w-3.5 h-3.5 mr-1" /> Copy IP
                      </Button>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="outline"
                    onClick={() => detectIpMutation.mutate()}
                    disabled={detectIpMutation.isPending}
                  >
                    <Globe className="w-4 h-4 mr-2" />
                    {detectIpMutation.isPending ? "Detecting..." : "Detect VPS IP"}
                  </Button>
                  <Button
                    onClick={() => testConnMutation.mutate()}
                    disabled={!configReady || testConnMutation.isPending}
                  >
                    <PlugZap className="w-4 h-4 mr-2" />
                    {testConnMutation.isPending ? "Testing..." : "Test Connection"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {configQuery.isError && (
              <div className="p-3.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-200 text-xs flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>
                    <strong>Failed to load live provider configuration:</strong>{" "}
                    {(configQuery.error as Error)?.message || "Could not fetch settings."} Saving is locked to prevent overwriting production settings.
                  </span>
                </div>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => configQuery.refetch()}>
                  <RefreshCw className="w-3 h-3 mr-1" /> Retry Load
                </Button>
              </div>
            )}

            {!configReady && !configQuery.isError && (
              <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs flex items-center gap-2">
                <Clock className="w-4 h-4 shrink-0" />
                <span>Loading saved provider configuration… Save controls remain locked until loaded.</span>
              </div>
            )}

            {cfg?.lastTestMessage && (
              <div
                className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                  cfg.lastTestStatus === "ok"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                }`}
              >
                {cfg.lastTestStatus === "ok" ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span>
                  <strong>Last Test:</strong> {cfg.lastTestMessage}
                  {cfg.lastTestedAt && ` (${format(new Date(cfg.lastTestedAt), "dd MMM yyyy, hh:mm a")})`}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Credentials & Environment */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Lock className="w-4 h-4 text-primary" /> CodeCrafts DigiSoft API Credentials
                  </CardTitle>
                  <CardDescription>
                    Stored AES-256-GCM encrypted in PostgreSQL. Never exposed to merchants or sub-admins.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <Label>Environment Mode</Label>
                    <Select value={environment} onValueChange={(v) => setEnvironment(v as "sandbox" | "live")}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="sandbox">Sandbox Simulator (Test end-to-end before IP whitelist)</SelectItem>
                        <SelectItem value="live">Live Production (CodeCrafts Real API)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>
                      Partner X-API-KEY{" "}
                      {cfg?.hasApiKey && (
                        <Badge className="ml-2 bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px]">
                          Encrypted Key Saved
                        </Badge>
                      )}
                    </Label>
                    <PasswordInput
                      placeholder={cfg?.hasApiKey ? "Leave blank to keep saved key, or paste new key..." : "Paste your CodeCrafts X-API-KEY"}
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>API Base URL</Label>
                    <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Callback Public Base URL</Label>
                    <Input value={callbackBaseUrl} onChange={(e) => setCallbackBaseUrl(e.target.value)} />
                  </div>

                  <Button
                    className="w-full"
                    onClick={() => {
                      if (!configReady) return;
                      saveConfigMutation.mutate(undefined);
                    }}
                    disabled={!configReady || saveConfigMutation.isPending}
                  >
                    {saveConfigMutation.isPending
                      ? "Saving..."
                      : !configReady
                        ? "Load Configuration First"
                        : "Save Provider Configuration"}
                  </Button>
                </CardContent>
              </Card>

              {/* Global Kill Switches + Callback URLs */}
              <div className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-primary" /> Platform-Wide Service Switches
                    </CardTitle>
                    <CardDescription>
                      Master kill-switches override individual merchant grants immediately.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {[
                      { label: "Master Banking Suite Switch", desc: "Global ON/OFF for all 5 services", val: masterEnabled, set: setMasterEnabled },
                      { label: "Mobile & DTH Recharge", desc: "Prepaid, DTH, live plans & callbacks", val: rechargeEnabled, set: setRechargeEnabled },
                      { label: "BBPS Utility Bill Pay", desc: "Electricity, FASTag, Gas, Water, Loan EMI", val: bbpsEnabled, set: setBbpsEnabled },
                      { label: "Instant Bank Payout (AEPS Settlement)", desc: "IMPS / NEFT / RTGS bank settlements (min ₹300)", val: aepsPayoutEnabled, set: setAepsPayoutEnabled },
                      { label: "DMT Money Transfer", desc: "15-API Domestic Money Transfer (IMPS / NEFT / RTGS)", val: dmtEnabled, set: setDmtEnabled },
                      { label: "AEPS Bank 5 Biometric", desc: "10-API Aadhaar Banking (CW / BE / MS + Daily 2FA)", val: aepsEnabled, set: setAepsEnabled },
                    ].map((row) => (
                      <div key={row.label} className="flex items-center justify-between gap-3 py-1">
                        <div>
                          <div className="text-sm font-medium">{row.label}</div>
                          <div className="text-xs text-muted-foreground">{row.desc}</div>
                        </div>
                        <Switch checked={row.val} onCheckedChange={row.set} disabled={!configReady} />
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Signed Callback Webhook URLs</CardTitle>
                    <CardDescription className="text-xs">
                      Automatically sent in every live Recharge &amp; Payout request. Callbacks verify token + re-check status authoritatively.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2.5 text-xs">
                    {cfg?.callbackUrls && (
                      <>
                        <div className="space-y-1">
                          <Label className="text-xs">Recharge Callback URL</Label>
                          <div className="flex gap-2">
                            <Input readOnly value={cfg.callbackUrls.recharge} className="font-mono text-xs h-8" />
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8"
                              onClick={() => copyText(cfg.callbackUrls.recharge, "Recharge Callback URL")}
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">AEPS Payout Callback URL</Label>
                          <div className="flex gap-2">
                            <Input readOnly value={cfg.callbackUrls.aepsPayout} className="font-mono text-xs h-8" />
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8"
                              onClick={() => copyText(cfg.callbackUrls.aepsPayout, "Payout Callback URL")}
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-xs h-7 px-2"
                          disabled={!configReady || saveConfigMutation.isPending}
                          onClick={() => {
                            if (!configReady) return;
                            saveConfigMutation.mutate({ regenerateWebhookSecret: true });
                          }}
                        >
                          <RefreshCw className="w-3 h-3 mr-1" /> Rotate Webhook Secret Token
                        </Button>
                      </>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>
        )}

        {/* TAB 3: COMMISSION & SURCHARGE SLABS */}
        {isSuperAdmin && (
          <TabsContent value="slabs" className="space-y-4 mt-4">
            <Card>
              <CardHeader className="pb-3 flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base">Slab-Based Commission &amp; Surcharge Engine</CardTitle>
                  <CardDescription>
                    Configure merchant commissions, transaction surcharges, plan overrides, and agent distribution shares.
                  </CardDescription>
                </div>
                <Button size="sm" onClick={() => setSlabModalOpen(true)}>
                  <Plus className="w-4 h-4 mr-1" /> Add Slab
                </Button>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Service</TableHead>
                      <TableHead>Label &amp; Plan</TableHead>
                      <TableHead>Amount Range</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Rate</TableHead>
                      <TableHead>Agent Share</TableHead>
                      <TableHead>Active</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(slabsQuery.data?.slabs ?? []).map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-medium">{serviceDisplayName(s.serviceType)}</TableCell>
                        <TableCell>
                          <div className="text-sm">{s.label}</div>
                          <Badge variant="outline" className="text-[10px] mt-0.5">
                            Plan: {s.planScope}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {formatInrBanking(s.minAmount)} – {formatInrBanking(s.maxAmount)}
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={
                              s.chargeKind === "commission"
                                ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                                : "bg-amber-500/15 text-amber-400 border-amber-500/30"
                            }
                          >
                            {s.chargeKind}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-semibold">
                          {s.calcMode === "percent" ? `${Number(s.value)}%` : formatInrBanking(s.value)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{Number(s.agentSharePct)}%</TableCell>
                        <TableCell>
                          <Switch
                            checked={s.isActive}
                            onCheckedChange={(checked) => toggleSlabMutation.mutate({ id: s.id, isActive: checked })}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-rose-400 hover:text-rose-300"
                            onClick={() => deleteSlabMutation.mutate(s.id)}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* TAB 4: LIVE TRANSACTIONS & RECONCILE */}
        <TabsContent value="transactions" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
                <CardTitle className="text-base">Banking &amp; Utility Transactions</CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    placeholder="Search Txn ID, mobile, UTR..."
                    className="w-52 h-9"
                    value={txnSearch}
                    onChange={(e) => setTxnSearch(e.target.value)}
                  />
                  <Select value={txnServiceFilter} onValueChange={setTxnServiceFilter}>
                    <SelectTrigger className="w-36 h-9">
                      <SelectValue placeholder="Service" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Services</SelectItem>
                      <SelectItem value="recharge">Recharge</SelectItem>
                      <SelectItem value="bbps">BBPS</SelectItem>
                      <SelectItem value="aeps_payout">Instant Payout</SelectItem>
                      <SelectItem value="dmt">DMT</SelectItem>
                      <SelectItem value="aeps">AEPS</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={txnEnvFilter}
                    onValueChange={(v) => setTxnEnvFilter(v as "all" | "live" | "sandbox")}
                  >
                    <SelectTrigger className="w-32 h-9">
                      <SelectValue placeholder="Env" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Env</SelectItem>
                      <SelectItem value="live">Live Only</SelectItem>
                      <SelectItem value="sandbox">Sandbox Only</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={txnStatusFilter} onValueChange={setTxnStatusFilter}>
                    <SelectTrigger className="w-32 h-9">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Status</SelectItem>
                      <SelectItem value="SUCCESS">Success</SelectItem>
                      <SelectItem value="PENDING">Pending</SelectItem>
                      <SelectItem value="REFUNDED">Refunded</SelectItem>
                      <SelectItem value="FAILED">Failed</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Txn ID &amp; Date</TableHead>
                    <TableHead>Merchant</TableHead>
                    <TableHead>Service &amp; Operator</TableHead>
                    <TableHead>Recipient</TableHead>
                    <TableHead>Amount / Fee</TableHead>
                    <TableHead>Status &amp; UTR</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(txnsQuery.data?.transactions ?? []).map((t) => (
                    <TableRow key={t.id}>
                      <TableCell>
                        <div className="font-mono text-xs font-medium">{t.txnId}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {format(new Date(t.createdAt), "dd MMM, hh:mm a")} · {t.environment}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm font-medium">{t.merchantName}</div>
                        {t.agentName && <div className="text-[11px] text-violet-300">Agent: {t.agentName}</div>}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-[10px]">
                          {serviceDisplayName(t.serviceType)}
                        </Badge>
                        <div className="text-xs text-muted-foreground mt-0.5">{t.operatorName}</div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{t.recipientIdentifier}</TableCell>
                      <TableCell>
                        <div className="font-semibold text-sm">{formatInrBanking(t.amountInr)}</div>
                        {Number(t.commissionInr) > 0 && (
                          <div className="text-[11px] text-emerald-400">+{formatInrBanking(t.commissionInr)} comm</div>
                        )}
                        {Number(t.chargeInr) > 0 && (
                          <div className="text-[11px] text-amber-400">+{formatInrBanking(t.chargeInr)} fee</div>
                        )}
                      </TableCell>
                      <TableCell>
                        {statusBadge(t.status)}
                        {t.providerRefId && (
                          <div className="font-mono text-[11px] text-muted-foreground mt-0.5">{t.providerRefId}</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {t.status === "PENDING" ? (
                          isEligibleForManualResolveUi(t.serviceType, t.subType) ? (
                            isSuperAdmin ? (
                              <div className="flex justify-end gap-1">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs text-emerald-400"
                                  disabled={manualResolveMutation.isPending}
                                  onClick={() => openResolveDialog(t, "SUCCESS")}
                                >
                                  Success
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs text-rose-400"
                                  disabled={manualResolveMutation.isPending}
                                  onClick={() => openResolveDialog(t, "FAILED")}
                                >
                                  Fail/Refund
                                </Button>
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">Super Admin review</span>
                            )
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              disabled={reconcileMutation.isPending}
                              onClick={() => reconcileMutation.mutate(t.txnId)}
                            >
                              <RefreshCw className="w-3 h-3 mr-1" /> Reconcile
                            </Button>
                          )
                        ) : (
                          <span className="text-xs text-muted-foreground">Final</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {!txnsQuery.isLoading && (txnsQuery.data?.transactions ?? []).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                        No banking transactions yet.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Controlled Manual Resolution Dialog (Cancel never mutates; requires bank proof) */}
      <Dialog
        open={Boolean(resolveModal)}
        onOpenChange={(open) => {
          if (!open && !manualResolveMutation.isPending) {
            setResolveModal(null);
            setResolveBankRrn("");
            setResolveReason("");
            setResolveBankConfirmed(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {resolveModal?.targetStatus === "SUCCESS"
                ? "Confirm Bank-Verified SUCCESS"
                : "Confirm Bank-Verified FAIL / REFUND"}
            </DialogTitle>
            <DialogDescription>
              {resolveModal?.targetStatus === "SUCCESS"
                ? "Only mark SUCCESS after verifying final bank settlement in the provider/bank portal. Clicking Cancel makes zero changes."
                : "Only mark FAILED/REFUNDED after verifying the bank did NOT settle this transfer. Clicking Cancel makes zero changes."}
            </DialogDescription>
          </DialogHeader>
          {resolveModal && (
            <div className="space-y-4 py-2 text-sm">
              <div className="rounded-lg border border-border/70 bg-muted/30 p-3 space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Txn ID</span>
                  <span className="font-mono font-semibold">{resolveModal.txn.txnId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Environment</span>
                  <Badge
                    variant="outline"
                    className={
                      resolveModal.txn.environment === "live"
                        ? "border-emerald-500/40 text-emerald-300"
                        : "border-amber-500/40 text-amber-300"
                    }
                  >
                    {resolveModal.txn.environment.toUpperCase()}
                  </Badge>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Service &amp; Merchant</span>
                  <span>
                    {serviceDisplayName(resolveModal.txn.serviceType)} · {resolveModal.txn.merchantName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Amount</span>
                  <span className="font-semibold">{formatInrBanking(resolveModal.txn.amountInr)}</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>
                  Verified Bank RRN / UTR{" "}
                  {resolveModal.targetStatus === "SUCCESS" ? (
                    <span className="text-rose-400">* (required, min 6 chars)</span>
                  ) : (
                    <span className="text-muted-foreground">(optional)</span>
                  )}
                </Label>
                <Input
                  value={resolveBankRrn}
                  onChange={(e) => setResolveBankRrn(e.target.value)}
                  placeholder="e.g. 434512987654"
                  className="font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <Label>
                  Bank Confirmation / Dispute Note{" "}
                  {resolveModal.targetStatus === "FAILED" ? (
                    <span className="text-rose-400">* (required, min 8 chars)</span>
                  ) : (
                    <span className="text-muted-foreground">(optional)</span>
                  )}
                </Label>
                <Input
                  value={resolveReason}
                  onChange={(e) => setResolveReason(e.target.value)}
                  placeholder={
                    resolveModal.targetStatus === "SUCCESS"
                      ? "Confirmed settled in CodeCrafts / bank statement"
                      : "Confirmed failed/reversed in bank portal (Ref #...)"
                  }
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={resolveBankConfirmed}
                  onChange={(e) => setResolveBankConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I have explicitly verified the final status directly in the Bank / Provider Portal and accept this irreversible wallet settlement.
                </span>
              </label>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={manualResolveMutation.isPending}
              onClick={() =>
                handleManualResolveDialogAction(
                  "cancel",
                  resolveModal
                    ? {
                        txnId: resolveModal.txn.txnId,
                        targetStatus: resolveModal.targetStatus,
                        bankConfirmed: resolveBankConfirmed,
                        bankRrn: resolveBankRrn,
                        reason: resolveReason,
                        isPending: manualResolveMutation.isPending,
                      }
                    : null,
                  {
                    onMutate: (payload) => manualResolveMutation.mutate(payload),
                    onCloseAndReset: () => {
                      setResolveModal(null);
                      setResolveBankRrn("");
                      setResolveReason("");
                      setResolveBankConfirmed(false);
                    },
                  },
                )
              }
            >
              Cancel
            </Button>
            <Button
              variant={resolveModal?.targetStatus === "FAILED" ? "destructive" : "default"}
              disabled={
                !canSubmitManualResolve(
                  resolveModal
                    ? {
                        txnId: resolveModal.txn.txnId,
                        targetStatus: resolveModal.targetStatus,
                        bankConfirmed: resolveBankConfirmed,
                        bankRrn: resolveBankRrn,
                        reason: resolveReason,
                        isPending: manualResolveMutation.isPending,
                      }
                    : null,
                )
              }
              onClick={() =>
                handleManualResolveDialogAction(
                  "confirm",
                  resolveModal
                    ? {
                        txnId: resolveModal.txn.txnId,
                        targetStatus: resolveModal.targetStatus,
                        bankConfirmed: resolveBankConfirmed,
                        bankRrn: resolveBankRrn,
                        reason: resolveReason,
                        isPending: manualResolveMutation.isPending,
                      }
                    : null,
                  {
                    onMutate: (payload) => manualResolveMutation.mutate(payload),
                    onCloseAndReset: () => {
                      setResolveModal(null);
                      setResolveBankRrn("");
                      setResolveReason("");
                      setResolveBankConfirmed(false);
                    },
                  },
                )
              }
            >
              {manualResolveMutation.isPending
                ? "Processing..."
                : resolveModal?.targetStatus === "SUCCESS"
                  ? "Confirm Verified SUCCESS"
                  : "Confirm Verified FAIL / REFUND"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Merchant Limits Dialog */}
      <Dialog open={Boolean(limitModalMerchant)} onOpenChange={(open) => !open && setLimitModalMerchant(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Banking Limits — {limitModalMerchant?.businessName}</DialogTitle>
            <DialogDescription>Set daily volume and per-transaction caps for this merchant.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>Daily Volume Limit (INR)</Label>
              <Input type="number" value={editDailyLimit} onChange={(e) => setEditDailyLimit(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Max Single Transaction Limit (INR)</Label>
              <Input type="number" value={editSingleLimit} onChange={(e) => setEditSingleLimit(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Internal Notes</Label>
              <Input value={editNotes} onChange={(e) => setEditNotes(e.target.value)} placeholder="Optional notes..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLimitModalMerchant(null)}>
              Cancel
            </Button>
            <Button
              disabled={updateMerchantPermMutation.isPending}
              onClick={() => {
                if (!limitModalMerchant) return;
                updateMerchantPermMutation.mutate({
                  merchantId: limitModalMerchant.merchantId,
                  payload: {
                    dailyLimitInr: Number(editDailyLimit),
                    singleTxnLimitInr: Number(editSingleLimit),
                    notes: editNotes,
                  },
                });
              }}
            >
              Save Limits
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Commission Slab Dialog */}
      <Dialog open={slabModalOpen} onOpenChange={setSlabModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Commission / Surcharge Slab</DialogTitle>
            <DialogDescription>Define a new slab rule for RasoKart Banking &amp; Utility Services.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 py-2">
            <div className="space-y-1.5">
              <Label>Service</Label>
              <Select value={slabService} onValueChange={(v) => setSlabService(v as BankingServiceType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="recharge">Recharge &amp; DTH</SelectItem>
                  <SelectItem value="bbps">BBPS Bill Pay</SelectItem>
                  <SelectItem value="aeps_payout">Instant Payout</SelectItem>
                  <SelectItem value="dmt">DMT</SelectItem>
                  <SelectItem value="aeps">AEPS</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Plan Scope</Label>
              <Select value={slabPlan} onValueChange={setSlabPlan}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">ALL Plans</SelectItem>
                  <SelectItem value="Starter">Starter</SelectItem>
                  <SelectItem value="Silver">Silver</SelectItem>
                  <SelectItem value="Gold">Gold</SelectItem>
                  <SelectItem value="Enterprise">Enterprise</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2 space-y-1.5">
              <Label>Label</Label>
              <Input
                placeholder="e.g. Gold Plan Recharge Cashback"
                value={slabLabel}
                onChange={(e) => setSlabLabel(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Min Amount (₹)</Label>
              <Input type="number" value={slabMin} onChange={(e) => setSlabMin(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Max Amount (₹)</Label>
              <Input type="number" value={slabMax} onChange={(e) => setSlabMax(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Charge Kind</Label>
              <Select value={slabKind} onValueChange={(v) => setSlabKind(v as "commission" | "surcharge")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="commission">Commission (Credit Merchant)</SelectItem>
                  <SelectItem value="surcharge">Surcharge (Add to Debit)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Calculation</Label>
              <Select value={slabMode} onValueChange={(v) => setSlabMode(v as "percent" | "flat")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="percent">Percent (%)</SelectItem>
                  <SelectItem value="flat">Flat (₹)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Value ({slabMode === "percent" ? "%" : "₹"})</Label>
              <Input type="number" step="0.01" value={slabValue} onChange={(e) => setSlabValue(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Agent Share (%)</Label>
              <Input type="number" step="1" value={slabAgentPct} onChange={(e) => setSlabAgentPct(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSlabModalOpen(false)}>Cancel</Button>
            <Button disabled={!slabLabel.trim() || createSlabMutation.isPending} onClick={() => createSlabMutation.mutate()}>
              Create Slab
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
