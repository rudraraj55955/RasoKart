import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useGetMe } from "@workspace/api-client-react";
import { QRCodeCanvas } from "qrcode.react";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Coins,
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  CheckCircle2,
  XCircle,
  Copy,
  ExternalLink,
  Plus,
  Pencil,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Wallet,
  Percent,
  QrCode,
  Lock,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
  cryptoFetch,
  formatInr,
  formatCryptoAmount,
  shortHash,
  getExplorerTxUrl,
  copyToClipboard,
  type CryptoAsset,
  type CryptoTransaction,
  type CryptoAdminSummary,
  type CryptoProviderSettings,
} from "@/lib/crypto-helpers";

function txStatusBadge(status: CryptoTransaction["status"]) {
  switch (status) {
    case "completed":
      return (
        <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
          Completed
        </Badge>
      );
    case "submitted":
      return (
        <Badge className="bg-sky-500/15 text-sky-400 border-sky-500/30">
          TXID Submitted
        </Badge>
      );
    case "pending":
      return (
        <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30">
          Pending
        </Badge>
      );
    case "rejected":
      return (
        <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/30">
          Rejected
        </Badge>
      );
    case "expired":
      return (
        <Badge className="bg-muted text-muted-foreground border-border">
          Expired
        </Badge>
      );
  }
}

export default function AdminCrypto() {
  const queryClient = useQueryClient();
  const { data: meData } = useGetMe();
  const isSuperAdmin = Boolean(meData?.isSuperAdmin);

  const [activeTab, setActiveTab] = useState<"transactions" | "assets" | "settings">("transactions");
  const [directionFilter, setDirectionFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [symbolFilter, setSymbolFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  // Action dialogs
  const [approveTarget, setApproveTarget] = useState<CryptoTransaction | null>(null);
  const [approveTxHash, setApproveTxHash] = useState("");
  const [approveNotes, setApproveNotes] = useState("");

  const [rejectTarget, setRejectTarget] = useState<CryptoTransaction | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const [editAsset, setEditAsset] = useState<CryptoAsset | null>(null);
  const [addAssetOpen, setAddAssetOpen] = useState(false);

  // Asset form state (used for both Add & Edit)
  const [assetForm, setAssetForm] = useState({
    symbol: "",
    network: "",
    name: "",
    walletAddress: "",
    inrRate: "",
    autoRateEnabled: true,
    rateMarkupPct: "1.0",
    minDeposit: "500",
    maxDeposit: "1000000",
    minPayout: "500",
    maxPayout: "1000000",
    depositFeePct: "0.5",
    payoutFeePct: "0.75",
    confirmationsRequired: "1",
    isEnabled: true,
    depositEnabled: true,
    payoutEnabled: true,
  });

  // Provider settings form
  const [providerForm, setProviderForm] = useState({
    mode: "hybrid" as CryptoProviderSettings["mode"],
    provider: "direct_wallet" as CryptoProviderSettings["provider"],
    environment: "sandbox" as CryptoProviderSettings["environment"],
    apiKey: "",
    ipnSecret: "",
    webhookUrl: "",
    isEnabled: true,
    autoCreditEnabled: false,
  });

  const { data: summary, refetch: refetchSummary } = useQuery<CryptoAdminSummary>({
    queryKey: ["/api/crypto/admin/summary"],
    queryFn: () => cryptoFetch<CryptoAdminSummary>("/api/crypto/admin/summary"),
  });

  const { data: assetsRes, isLoading: assetsLoading } = useQuery<{ assets: CryptoAsset[] }>({
    queryKey: ["/api/crypto/admin/assets"],
    queryFn: () => cryptoFetch<{ assets: CryptoAsset[] }>("/api/crypto/admin/assets"),
  });
  const assets = assetsRes?.assets ?? [];

  const { data: settingsRes } = useQuery<{ settings: CryptoProviderSettings }>({
    queryKey: ["/api/crypto/admin/provider-settings"],
    queryFn: () => cryptoFetch<{ settings: CryptoProviderSettings }>("/api/crypto/admin/provider-settings"),
  });
  const providerSettings = settingsRes?.settings;

  useEffect(() => {
    if (!providerSettings) return;
    setProviderForm((prev) => ({
      ...prev,
      mode: providerSettings.mode,
      provider: providerSettings.provider,
      environment: providerSettings.environment,
      webhookUrl: providerSettings.webhookUrl ?? "",
      isEnabled: providerSettings.isEnabled,
      autoCreditEnabled: providerSettings.autoCreditEnabled,
      apiKey: "",
      ipnSecret: "",
    }));
  }, [providerSettings]);

  const txParams = new URLSearchParams({
    page: String(page),
    limit: "20",
    ...(directionFilter !== "all" ? { direction: directionFilter } : {}),
    ...(statusFilter !== "all" ? { status: statusFilter } : {}),
    ...(symbolFilter !== "all" ? { symbol: symbolFilter } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  });

  const { data: txRes, isLoading: txLoading, refetch: refetchTx } = useQuery<{
    data: CryptoTransaction[];
    total: number;
    page: number;
    limit: number;
  }>({
    queryKey: ["/api/crypto/admin/transactions", directionFilter, statusFilter, symbolFilter, search, page],
    queryFn: () =>
      cryptoFetch<{ data: CryptoTransaction[]; total: number; page: number; limit: number }>(
        `/api/crypto/admin/transactions?${txParams.toString()}`,
      ),
  });

  const transactions = txRes?.data ?? [];
  const totalTx = txRes?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalTx / 20));

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/crypto/admin/summary"] });
    queryClient.invalidateQueries({ queryKey: ["/api/crypto/admin/transactions"] });
    queryClient.invalidateQueries({ queryKey: ["/api/crypto/admin/assets"] });
    queryClient.invalidateQueries({ queryKey: ["/api/crypto/admin/provider-settings"] });
  };

  const approveMutation = useMutation({
    mutationFn: ({ id, txHash, adminNotes }: { id: number; txHash: string; adminNotes: string }) =>
      cryptoFetch<{ transaction: CryptoTransaction }>(`/api/crypto/admin/transactions/${id}/approve`, {
        method: "POST",
        body: JSON.stringify({ txHash, adminNotes }),
      }),
    onSuccess: () => {
      toast.success("Crypto transaction approved and wallet updated atomically");
      setApproveTarget(null);
      setApproveTxHash("");
      setApproveNotes("");
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rejectMutation = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) =>
      cryptoFetch<{ transaction: CryptoTransaction }>(`/api/crypto/admin/transactions/${id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),
    onSuccess: () => {
      toast.success("Crypto transaction rejected");
      setRejectTarget(null);
      setRejectReason("");
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createAssetMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      cryptoFetch<{ asset: CryptoAsset }>("/api/crypto/admin/assets", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      toast.success("Coin / network added");
      setAddAssetOpen(false);
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateAssetMutation = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Record<string, unknown> }) =>
      cryptoFetch<{ asset: CryptoAsset }>(`/api/crypto/admin/assets/${id}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      toast.success("Coin settings updated");
      setEditAsset(null);
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateSettingsMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      cryptoFetch<{ settings: CryptoProviderSettings }>("/api/crypto/admin/provider-settings", {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      toast.success("Crypto gateway settings saved");
      setProviderForm((prev) => ({ ...prev, apiKey: "", ipnSecret: "" }));
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const syncRatesMutation = useMutation({
    mutationFn: () =>
      cryptoFetch<{ source: string; updatedCount: number }>("/api/crypto/admin/sync-rates", {
        method: "POST",
      }),
    onSuccess: (res) => {
      toast.success(`Synced live INR rates for ${res.updatedCount} coins via ${res.source.toUpperCase()}`);
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function openEditAsset(asset: CryptoAsset) {
    setEditAsset(asset);
    setAssetForm({
      symbol: asset.symbol,
      network: asset.network,
      name: asset.name,
      walletAddress: asset.walletAddress,
      inrRate: String(asset.inrRate),
      autoRateEnabled: asset.autoRateEnabled ?? true,
      rateMarkupPct: String(asset.rateMarkupPct ?? 1),
      minDeposit: String(asset.minDeposit),
      maxDeposit: String(asset.maxDeposit),
      minPayout: String(asset.minPayout),
      maxPayout: String(asset.maxPayout),
      depositFeePct: String(asset.depositFeePct),
      payoutFeePct: String(asset.payoutFeePct),
      confirmationsRequired: String(asset.confirmationsRequired),
      isEnabled: asset.isEnabled,
      depositEnabled: asset.depositEnabled,
      payoutEnabled: asset.payoutEnabled,
    });
  }

  function openAddAsset() {
    setAssetForm({
      symbol: "",
      network: "",
      name: "",
      walletAddress: "",
      inrRate: "",
      autoRateEnabled: true,
      rateMarkupPct: "1.0",
      minDeposit: "500",
      maxDeposit: "1000000",
      minPayout: "500",
      maxPayout: "1000000",
      depositFeePct: "0.5",
      payoutFeePct: "0.75",
      confirmationsRequired: "1",
      isEnabled: true,
      depositEnabled: true,
      payoutEnabled: true,
    });
    setAddAssetOpen(true);
  }

  function applyKpiFilter(dir: string, st: string) {
    setActiveTab("transactions");
    setDirectionFilter(dir);
    setStatusFilter(st);
    setPage(1);
  }

  const uniqueSymbols = Array.from(new Set(assets.map((a) => a.symbol)));

  const kpiCards = [
    {
      label: "Deposit Volume",
      value: formatInr(summary?.depositVolumeInr ?? 0),
      sub: "Completed crypto pay-ins",
      icon: ArrowDownLeft,
      color: "text-emerald-400",
      active: activeTab === "transactions" && directionFilter === "deposit" && statusFilter === "completed",
      onClick: () => applyKpiFilter("deposit", "completed"),
    },
    {
      label: "Pending Deposits",
      value: String(summary?.pendingDeposits ?? 0),
      sub: "Awaiting TXID verification",
      icon: Clock,
      color: "text-amber-400",
      active: activeTab === "transactions" && directionFilter === "deposit" && statusFilter === "pending_any",
      onClick: () => applyKpiFilter("deposit", "pending_any"),
    },
    {
      label: "Payout Volume",
      value: formatInr(summary?.payoutVolumeInr ?? 0),
      sub: "Settled crypto payouts",
      icon: ArrowUpRight,
      color: "text-sky-400",
      active: activeTab === "transactions" && directionFilter === "payout" && statusFilter === "completed",
      onClick: () => applyKpiFilter("payout", "completed"),
    },
    {
      label: "Pending Payouts",
      value: String(summary?.pendingPayouts ?? 0),
      sub: "Held funds ready to dispatch",
      icon: Wallet,
      color: "text-orange-400",
      active: activeTab === "transactions" && directionFilter === "payout" && statusFilter === "pending_any",
      onClick: () => applyKpiFilter("payout", "pending_any"),
    },
    {
      label: "Total Fees Earned",
      value: formatInr(summary?.totalFeesInr ?? 0),
      sub: "Across completed orders",
      icon: Percent,
      color: "text-violet-400",
      active: activeTab === "transactions" && directionFilter === "all" && statusFilter === "completed",
      onClick: () => applyKpiFilter("all", "completed"),
    },
    {
      label: "Active Coins",
      value: `${summary?.activeAssets ?? 0} / ${summary?.totalAssets ?? 0}`,
      sub: "Manage wallets & rates",
      icon: Coins,
      color: "text-cyan-400",
      active: activeTab === "assets",
      onClick: () => setActiveTab("assets"),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
              <Coins className="w-5 h-5 text-cyan-400" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Crypto Payments</h1>
              <p className="text-xs text-muted-foreground">
                Hybrid crypto desk — direct company wallets + QR + TXID verification &amp; provider gateway
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {providerSettings && (
            <Badge
              className={
                providerSettings.isEnabled
                  ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                  : "bg-rose-500/15 text-rose-400 border-rose-500/30"
              }
            >
              {providerSettings.isEnabled ? `Active · ${providerSettings.mode.replace("_", " ")}` : "Crypto Paused"}
            </Badge>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              refetchSummary();
              refetchTx();
            }}
          >
            <RefreshCw className="w-4 h-4 mr-1.5" />
            Refresh
          </Button>
          {isSuperAdmin && (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={syncRatesMutation.isPending}
                onClick={() => syncRatesMutation.mutate()}
                className="border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/10"
              >
                <RefreshCw className={`w-4 h-4 mr-1.5 ${syncRatesMutation.isPending ? "animate-spin" : ""}`} />
                {syncRatesMutation.isPending ? "Syncing…" : "Sync Live Rates"}
              </Button>
              <Button size="sm" onClick={openAddAsset}>
                <Plus className="w-4 h-4 mr-1.5" />
                Add Coin
              </Button>
            </>
          )}
        </div>
      </div>

      {/* 6 Clickable KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <button
              key={kpi.label}
              type="button"
              onClick={kpi.onClick}
              className={`text-left rounded-xl border p-4 transition-all hover:border-cyan-400/50 hover:bg-card/90 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 ${
                kpi.active
                  ? "border-cyan-400 bg-cyan-950/25 ring-1 ring-cyan-400/40"
                  : "border-border/60 bg-card/60"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  {kpi.label}
                </span>
                <Icon className={`w-4 h-4 shrink-0 ${kpi.color}`} />
              </div>
              <div className="text-xl font-bold tabular-nums tracking-tight">{kpi.value}</div>
              <div className="text-[11px] text-muted-foreground mt-1 truncate">{kpi.sub}</div>
            </button>
          );
        })}
      </div>

      {/* Main Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "transactions" | "assets" | "settings")}
        className="space-y-4"
      >
        <TabsList className="grid w-full sm:w-auto sm:inline-grid grid-cols-3">
          <TabsTrigger value="transactions" className="gap-1.5">
            <ArrowDownLeft className="w-4 h-4" />
            Transactions
          </TabsTrigger>
          <TabsTrigger value="assets" className="gap-1.5">
            <Coins className="w-4 h-4" />
            Coins &amp; Wallets
          </TabsTrigger>
          <TabsTrigger value="settings" className="gap-1.5">
            <Settings2 className="w-4 h-4" />
            Gateway Settings
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: TRANSACTIONS */}
        <TabsContent value="transactions" className="space-y-4">
          <Card className="border-border/60">
            <CardContent className="pt-5 space-y-4">
              {/* Filters */}
              <div className="flex flex-col md:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search reference ID, TXID, wallet address, or merchant…"
                    className="pl-9"
                  />
                </div>
                <Select
                  value={directionFilter}
                  onValueChange={(v) => {
                    setDirectionFilter(v);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="w-full md:w-[150px]">
                    <SelectValue placeholder="Direction" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Types</SelectItem>
                    <SelectItem value="deposit">Deposits</SelectItem>
                    <SelectItem value="payout">Payouts</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={statusFilter}
                  onValueChange={(v) => {
                    setStatusFilter(v);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="w-full md:w-[175px]">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="pending_any">Action Needed (Pending/Submitted)</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="submitted">TXID Submitted</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="rejected">Rejected</SelectItem>
                    <SelectItem value="expired">Expired</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={symbolFilter}
                  onValueChange={(v) => {
                    setSymbolFilter(v);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="w-full md:w-[130px]">
                    <SelectValue placeholder="Coin" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Coins</SelectItem>
                    {uniqueSymbols.map((sym) => (
                      <SelectItem key={sym} value={sym}>
                        {sym}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {(directionFilter !== "all" || statusFilter !== "all" || symbolFilter !== "all" || search) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDirectionFilter("all");
                      setStatusFilter("all");
                      setSymbolFilter("all");
                      setSearch("");
                      setPage(1);
                    }}
                  >
                    Clear
                  </Button>
                )}
              </div>

              {/* Table */}
              <div className="rounded-lg border border-border/60 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Reference &amp; Date</TableHead>
                      <TableHead>Merchant</TableHead>
                      <TableHead>Type &amp; Coin</TableHead>
                      <TableHead className="text-right">Crypto / INR</TableHead>
                      <TableHead>Wallet &amp; TXID</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {txLoading ? (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-10 text-muted-foreground">
                          Loading crypto transactions…
                        </TableCell>
                      </TableRow>
                    ) : transactions.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-10 text-muted-foreground">
                          No crypto transactions match the selected filters.
                        </TableCell>
                      </TableRow>
                    ) : (
                      transactions.map((tx) => {
                        const explorerUrl = getExplorerTxUrl(tx.network, tx.txHash);
                        const canReview = tx.status === "pending" || tx.status === "submitted";
                        return (
                          <TableRow key={tx.id}>
                            <TableCell className="whitespace-nowrap">
                              <div className="font-mono text-xs font-semibold">{tx.referenceId}</div>
                              <div className="text-[11px] text-muted-foreground">
                                {format(new Date(tx.createdAt), "dd MMM yyyy, HH:mm")}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="text-sm font-medium">
                                {tx.merchantName ?? `Merchant #${tx.merchantId}`}
                              </div>
                              <div className="text-[11px] text-muted-foreground">ID #{tx.merchantId}</div>
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                {tx.direction === "deposit" ? (
                                  <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/30 text-[11px]">
                                    <ArrowDownLeft className="w-3 h-3 mr-0.5" />
                                    Deposit
                                  </Badge>
                                ) : (
                                  <Badge className="bg-sky-500/10 text-sky-400 border-sky-500/30 text-[11px]">
                                    <ArrowUpRight className="w-3 h-3 mr-0.5" />
                                    Payout
                                  </Badge>
                                )}
                              </div>
                              <div className="text-xs font-medium mt-1">
                                {tx.symbol}{" "}
                                <span className="text-muted-foreground font-normal">({tx.network})</span>
                              </div>
                            </TableCell>
                            <TableCell className="text-right tabular-nums whitespace-nowrap">
                              <div className="font-semibold text-sm">
                                {formatCryptoAmount(tx.cryptoAmount, tx.symbol)}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {formatInr(tx.inrAmount)} · Fee {formatInr(tx.feeInr)}
                              </div>
                              <div className="text-[11px] text-cyan-400">
                                {tx.direction === "deposit" ? "Credit" : "Debit"}: {formatInr(tx.netInrAmount)}
                              </div>
                            </TableCell>
                            <TableCell className="max-w-[230px]">
                              <div className="flex items-center gap-1 text-xs font-mono text-muted-foreground">
                                <span className="truncate">{shortHash(tx.destinationAddress, 8, 6)}</span>
                                <button
                                  type="button"
                                  onClick={() => copyToClipboard(tx.destinationAddress, "Wallet address")}
                                  className="text-muted-foreground hover:text-foreground"
                                  title="Copy wallet address"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              {tx.txHash ? (
                                <div className="flex items-center gap-1 text-xs font-mono text-cyan-400 mt-1">
                                  <span>TX: {shortHash(tx.txHash, 8, 6)}</span>
                                  <button
                                    type="button"
                                    onClick={() => copyToClipboard(tx.txHash!, "TXID")}
                                    className="hover:text-cyan-300"
                                    title="Copy TXID"
                                  >
                                    <Copy className="w-3 h-3" />
                                  </button>
                                  {explorerUrl && (
                                    <a
                                      href={explorerUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="hover:text-cyan-300"
                                      title="View on block explorer"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                </div>
                              ) : (
                                <div className="text-[11px] text-muted-foreground/70 mt-1">No TXID yet</div>
                              )}
                              {tx.adminNotes && (
                                <div className="text-[11px] text-amber-300/90 mt-1 truncate" title={tx.adminNotes}>
                                  Note: {tx.adminNotes}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {txStatusBadge(tx.status)}
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              {canReview ? (
                                <div className="flex items-center justify-end gap-1.5">
                                  <Button
                                    size="sm"
                                    className="h-7 px-2.5 text-xs bg-emerald-600 hover:bg-emerald-500 text-white"
                                    onClick={() => {
                                      setApproveTarget(tx);
                                      setApproveTxHash(tx.txHash ?? "");
                                      setApproveNotes("");
                                    }}
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                                    Approve
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2.5 text-xs border-rose-500/40 text-rose-400 hover:bg-rose-500/10"
                                    onClick={() => {
                                      setRejectTarget(tx);
                                      setRejectReason("");
                                    }}
                                  >
                                    <XCircle className="w-3.5 h-3.5 mr-1" />
                                    Reject
                                  </Button>
                                </div>
                              ) : (
                                <span className="text-xs text-muted-foreground">Settled</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-2">
                  <p className="text-xs text-muted-foreground">
                    Showing page {page} of {totalPages} ({totalTx} total)
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: COINS & WALLETS */}
        <TabsContent value="assets" className="space-y-4">
          {!isSuperAdmin && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 flex items-center gap-2.5 text-xs text-amber-300">
              <Lock className="w-4 h-4 shrink-0" />
              Only Super Admins can modify deposit wallet addresses, exchange rates, fees, or add new coins.
            </div>
          )}

          {assetsLoading ? (
            <div className="text-sm text-muted-foreground py-8 text-center">Loading coins &amp; networks…</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {assets.map((asset) => (
                <Card key={asset.id} className="border-border/60 bg-card/70">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="text-base flex items-center gap-2">
                          <span>{asset.symbol}</span>
                          <Badge variant="outline" className="text-[11px] font-mono">
                            {asset.network}
                          </Badge>
                        </CardTitle>
                        <CardDescription className="text-xs mt-0.5">{asset.name}</CardDescription>
                      </div>
                      <Badge
                        className={
                          asset.isEnabled
                            ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                            : "bg-muted text-muted-foreground"
                        }
                      >
                        {asset.isEnabled ? "Enabled" : "Disabled"}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-background/60 p-3 border border-border/50">
                      <div>
                        <div className="text-muted-foreground text-[11px] flex items-center gap-1">
                          <span>INR Rate</span>
                          <span className="text-[10px] font-mono text-cyan-400/80">
                            ({asset.autoRateEnabled ? `${asset.rateSource} +${asset.rateMarkupPct}%` : "manual"})
                          </span>
                        </div>
                        <div className="font-bold text-sm tabular-nums text-cyan-400">
                          ₹{asset.inrRate.toLocaleString("en-IN")}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted-foreground text-[11px]">Fees (Dep / Pay)</div>
                        <div className="font-semibold text-sm tabular-nums">
                          {asset.depositFeePct}% / {asset.payoutFeePct}%
                        </div>
                      </div>
                      <div>
                        <div className="text-muted-foreground text-[11px]">Deposit Limits</div>
                        <div className="tabular-nums">
                          ₹{asset.minDeposit.toLocaleString("en-IN")} – ₹{asset.maxDeposit.toLocaleString("en-IN")}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted-foreground text-[11px]">Payout Limits</div>
                        <div className="tabular-nums">
                          ₹{asset.minPayout.toLocaleString("en-IN")} – ₹{asset.maxPayout.toLocaleString("en-IN")}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg bg-background/60 p-3 border border-border/50 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-muted-foreground">Company Deposit Wallet</span>
                        <span className="text-[11px] text-muted-foreground">
                          {asset.confirmationsRequired} conf.
                        </span>
                      </div>
                      {asset.walletAddress ? (
                        <div className="flex items-center justify-between gap-2">
                          <code className="text-[11px] font-mono text-foreground truncate">
                            {asset.walletAddress}
                          </code>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6 shrink-0"
                            onClick={() => copyToClipboard(asset.walletAddress, `${asset.symbol} wallet`)}
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      ) : (
                        <p className="text-[11px] text-amber-400">
                          Not configured yet — set wallet address to accept direct deposits
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className={
                            asset.depositEnabled
                              ? "text-[10px] border-emerald-500/30 text-emerald-400"
                              : "text-[10px] text-muted-foreground"
                          }
                        >
                          Deposit {asset.depositEnabled ? "ON" : "OFF"}
                        </Badge>
                        <Badge
                          variant="outline"
                          className={
                            asset.payoutEnabled
                              ? "text-[10px] border-sky-500/30 text-sky-400"
                              : "text-[10px] text-muted-foreground"
                          }
                        >
                          Payout {asset.payoutEnabled ? "ON" : "OFF"}
                        </Badge>
                      </div>
                      {isSuperAdmin && (
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openEditAsset(asset)}>
                          <Pencil className="w-3.5 h-3.5 mr-1" />
                          Configure
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* TAB 3: GATEWAY / HYBRID SETTINGS */}
        <TabsContent value="settings">
          <Card className="border-border/60 max-w-2xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <ShieldCheck className="w-5 h-5 text-cyan-400" />
                Hybrid Crypto Gateway Configuration
              </CardTitle>
              <CardDescription>
                Switch between Direct Company Wallets, Provider API (NOWPayments / CoinPayments), or Hybrid mode.
                API secrets are encrypted at rest with AES-256-GCM.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {!isSuperAdmin && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 flex items-center gap-2.5 text-xs text-amber-300">
                  <Lock className="w-4 h-4 shrink-0" />
                  Read-only view — Super Admin privileges are required to update gateway configuration.
                </div>
              )}

              <div className="flex items-center justify-between rounded-lg border border-border/60 p-3.5">
                <div>
                  <Label className="text-sm font-medium">Enable Crypto Payments Platform-Wide</Label>
                  <p className="text-xs text-muted-foreground">
                    Master kill-switch for all merchant crypto deposits and payouts
                  </p>
                </div>
                <Switch
                  disabled={!isSuperAdmin}
                  checked={providerForm.isEnabled}
                  onCheckedChange={(v) => setProviderForm((f) => ({ ...f, isEnabled: v }))}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs">Operating Mode</Label>
                  <Select
                    disabled={!isSuperAdmin}
                    value={providerForm.mode}
                    onValueChange={(v) =>
                      setProviderForm((f) => ({ ...f, mode: v as CryptoProviderSettings["mode"] }))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="hybrid">Hybrid (Wallet + API)</SelectItem>
                      <SelectItem value="direct_wallet">Direct Wallets Only</SelectItem>
                      <SelectItem value="provider_api">Provider API Only</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Crypto Provider</Label>
                  <Select
                    disabled={!isSuperAdmin}
                    value={providerForm.provider}
                    onValueChange={(v) =>
                      setProviderForm((f) => ({ ...f, provider: v as CryptoProviderSettings["provider"] }))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="direct_wallet">Direct Company Wallets</SelectItem>
                      <SelectItem value="nowpayments">NOWPayments API</SelectItem>
                      <SelectItem value="coinpayments">CoinPayments API</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Environment</Label>
                  <Select
                    disabled={!isSuperAdmin}
                    value={providerForm.environment}
                    onValueChange={(v) =>
                      setProviderForm((f) => ({ ...f, environment: v as CryptoProviderSettings["environment"] }))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sandbox">Sandbox / Testnet</SelectItem>
                      <SelectItem value="live">Live / Mainnet</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Provider API Key</Label>
                    {providerSettings?.hasApiKey && (
                      <Badge className="text-[10px] bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                        Configured ✓
                      </Badge>
                    )}
                  </div>
                  <PasswordInput
                    disabled={!isSuperAdmin}
                    value={providerForm.apiKey}
                    onChange={(e) => setProviderForm((f) => ({ ...f, apiKey: e.target.value }))}
                    placeholder={providerSettings?.hasApiKey ? "Leave blank to keep existing key" : "Enter API key"}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">IPN / Webhook Secret</Label>
                    {providerSettings?.hasIpnSecret && (
                      <Badge className="text-[10px] bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                        Configured ✓
                      </Badge>
                    )}
                  </div>
                  <PasswordInput
                    disabled={!isSuperAdmin}
                    value={providerForm.ipnSecret}
                    onChange={(e) => setProviderForm((f) => ({ ...f, ipnSecret: e.target.value }))}
                    placeholder={
                      providerSettings?.hasIpnSecret ? "Leave blank to keep existing secret" : "Enter IPN secret"
                    }
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Callback / Webhook URL (optional)</Label>
                <Input
                  disabled={!isSuperAdmin}
                  value={providerForm.webhookUrl}
                  onChange={(e) => setProviderForm((f) => ({ ...f, webhookUrl: e.target.value }))}
                  placeholder="https://rasokart.com/api/crypto/webhook"
                />
              </div>

              <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/15 p-3.5 space-y-2 text-xs">
                <div className="font-semibold text-cyan-400">HMAC-Signed IPN Webhook Endpoints</div>
                <p className="text-muted-foreground text-[11px]">
                  Paste the matching URL into your provider dashboard so verified deposits auto-credit merchant wallets:
                </p>
                <div className="space-y-1.5">
                  {[
                    { label: "NOWPayments IPN", url: "https://rasokart.com/api/crypto/webhooks/nowpayments" },
                    { label: "CoinPayments IPN", url: "https://rasokart.com/api/crypto/webhooks/coinpayments" },
                  ].map((ep) => (
                    <div key={ep.label} className="flex items-center justify-between gap-2 bg-background/70 rounded px-2.5 py-1.5 border border-border/50">
                      <span className="text-[11px] font-medium shrink-0">{ep.label}:</span>
                      <code className="font-mono text-[11px] text-cyan-300 truncate flex-1">{ep.url}</code>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6 shrink-0"
                        onClick={() => copyToClipboard(ep.url, ep.label)}
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border/60 p-3.5">
                <div>
                  <div className="flex items-center gap-2">
                    <Label className="text-sm font-medium">Auto-Credit Verified IPN Webhook Deposits</Label>
                    <Badge
                      variant="outline"
                      className={
                        providerForm.autoCreditEnabled
                          ? "text-[10px] border-emerald-500/30 text-emerald-400"
                          : "text-[10px]"
                      }
                    >
                      {providerForm.autoCreditEnabled ? "Live Auto-Credit" : "Manual TXID Review"}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Automatically credits merchant INR wallet when HMAC-SHA512 verified NOWPayments IPN confirms payment
                    (requires Live / Mainnet environment + NOWPayments API Key &amp; IPN Secret)
                  </p>
                </div>
                <Switch
                  disabled={
                    !isSuperAdmin ||
                    providerForm.provider !== "nowpayments" ||
                    providerForm.environment !== "live" ||
                    (!providerSettings?.hasApiKey && !providerForm.apiKey.trim()) ||
                    (!providerSettings?.hasIpnSecret && !providerForm.ipnSecret.trim())
                  }
                  checked={
                    providerForm.autoCreditEnabled &&
                    providerForm.provider === "nowpayments" &&
                    providerForm.environment === "live"
                  }
                  onCheckedChange={(v) => setProviderForm((f) => ({ ...f, autoCreditEnabled: v }))}
                />
              </div>

              {isSuperAdmin && (
                <div className="flex justify-end pt-2">
                  <Button
                    disabled={updateSettingsMutation.isPending}
                    onClick={() => updateSettingsMutation.mutate(providerForm)}
                  >
                    {updateSettingsMutation.isPending ? "Saving…" : "Save Gateway Settings"}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* APPROVE DIALOG */}
      <Dialog open={Boolean(approveTarget)} onOpenChange={(o) => !o && setApproveTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Approve Crypto {approveTarget?.direction === "deposit" ? "Deposit" : "Payout"}
            </DialogTitle>
            <DialogDescription>
              {approveTarget?.direction === "deposit"
                ? `Credits ${formatInr(approveTarget.netInrAmount)} directly to the merchant's available INR wallet.`
                : `Releases held ${formatInr(approveTarget?.netInrAmount ?? 0)} and marks payout completed.`}
            </DialogDescription>
          </DialogHeader>
          {approveTarget && (
            <div className="space-y-4 py-2">
              <div className="rounded-lg bg-muted/40 p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Reference</span>
                  <span className="font-mono font-semibold">{approveTarget.referenceId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Amount</span>
                  <span className="font-semibold">
                    {formatCryptoAmount(approveTarget.cryptoAmount, approveTarget.symbol)} ({approveTarget.network})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    {approveTarget.direction === "deposit" ? "Net Wallet Credit" : "Total Wallet Debit"}
                  </span>
                  <span className="font-bold text-cyan-400">{formatInr(approveTarget.netInrAmount)}</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">
                  {approveTarget.direction === "payout"
                    ? "Outbound Blockchain TXID (Required)"
                    : "Verified Blockchain TXID (Required)"}
                </Label>
                <Input
                  value={approveTxHash}
                  onChange={(e) => setApproveTxHash(e.target.value)}
                  placeholder="Paste blockchain transaction hash (16–128 chars)"
                  className="font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Admin Notes (Optional)</Label>
                <Textarea
                  rows={2}
                  value={approveNotes}
                  onChange={(e) => setApproveNotes(e.target.value)}
                  placeholder="Verification remarks…"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setApproveTarget(null)}>
              Cancel
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-500 text-white"
              disabled={approveMutation.isPending || approveTxHash.trim().length < 16}
              onClick={() => {
                if (!approveTarget) return;
                approveMutation.mutate({
                  id: approveTarget.id,
                  txHash: approveTxHash.trim(),
                  adminNotes: approveNotes.trim(),
                });
              }}
            >
              {approveMutation.isPending ? "Approving…" : "Confirm & Settle"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* REJECT DIALOG */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Reject Crypto {rejectTarget?.direction === "deposit" ? "Deposit" : "Payout"}
            </DialogTitle>
            <DialogDescription>
              {rejectTarget?.direction === "payout"
                ? `Rejecting this payout will automatically refund ${formatInr(rejectTarget.netInrAmount)} back to the merchant's available wallet.`
                : "Rejecting this deposit will mark it rejected with no wallet credit."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label className="text-xs">Rejection Reason (Required)</Label>
            <Textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. TXID not found on chain, mismatched amount, invalid wallet…"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={rejectMutation.isPending || !rejectReason.trim()}
              onClick={() => {
                if (!rejectTarget) return;
                rejectMutation.mutate({ id: rejectTarget.id, reason: rejectReason.trim() });
              }}
            >
              {rejectMutation.isPending ? "Rejecting…" : "Confirm Reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ADD / EDIT ASSET DIALOG */}
      <Dialog
        open={addAssetOpen || Boolean(editAsset)}
        onOpenChange={(o) => {
          if (!o) {
            setAddAssetOpen(false);
            setEditAsset(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editAsset ? `Configure ${editAsset.symbol} (${editAsset.network})` : "Add Cryptocurrency / Network"}
            </DialogTitle>
            <DialogDescription>
              Configure company deposit wallet address, INR conversion rate, min/max limits, and fees.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {!editAsset && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Coin Symbol</Label>
                  <Input
                    value={assetForm.symbol}
                    onChange={(e) => setAssetForm((f) => ({ ...f, symbol: e.target.value.toUpperCase() }))}
                    placeholder="e.g. USDT, SOL, TRX"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Network</Label>
                  <Input
                    value={assetForm.network}
                    onChange={(e) => setAssetForm((f) => ({ ...f, network: e.target.value }))}
                    placeholder="e.g. TRC-20, BEP-20, Solana"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs">Display Name</Label>
              <Input
                value={assetForm.name}
                onChange={(e) => setAssetForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Tether USD (TRC-20)"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Company Deposit Wallet Address</Label>
              <Input
                value={assetForm.walletAddress}
                onChange={(e) => setAssetForm((f) => ({ ...f, walletAddress: e.target.value }))}
                placeholder="Paste your receiving wallet address for this network"
                className="font-mono text-xs"
              />
              {assetForm.walletAddress.trim().length >= 20 && (
                <div className="mt-2 flex items-center gap-3 rounded-lg border border-border/60 bg-background/60 p-2.5">
                  <div className="rounded bg-white p-1.5 shrink-0">
                    <QRCodeCanvas value={assetForm.walletAddress.trim()} size={72} />
                  </div>
                  <div className="text-[11px] text-muted-foreground space-y-1">
                    <div className="flex items-center gap-1 text-foreground font-medium">
                      <QrCode className="w-3.5 h-3.5 text-cyan-400" />
                      Live Deposit QR Preview
                    </div>
                    <p>Merchants will scan this QR code when paying in {assetForm.symbol || "crypto"}.</p>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">INR Rate (1 {assetForm.symbol || "Coin"} = ₹)</Label>
                <Input
                  type="number"
                  step="any"
                  value={assetForm.inrRate}
                  onChange={(e) => setAssetForm((f) => ({ ...f, inrRate: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Required Confirmations</Label>
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={assetForm.confirmationsRequired}
                  onChange={(e) => setAssetForm((f) => ({ ...f, confirmationsRequired: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Live Rate Spread / Markup (%)</Label>
                <Input
                  type="number"
                  step="0.05"
                  value={assetForm.rateMarkupPct}
                  onChange={(e) => setAssetForm((f) => ({ ...f, rateMarkupPct: e.target.value }))}
                />
              </div>
              <div className="flex items-end">
                <label className="flex items-center justify-between w-full rounded-lg border border-border/60 px-3 py-2 text-xs h-10">
                  <span>Auto-Sync Live Market Rate</span>
                  <Switch
                    checked={assetForm.autoRateEnabled}
                    onCheckedChange={(v) => setAssetForm((f) => ({ ...f, autoRateEnabled: v }))}
                  />
                </label>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Min Deposit (₹)</Label>
                <Input
                  type="number"
                  value={assetForm.minDeposit}
                  onChange={(e) => setAssetForm((f) => ({ ...f, minDeposit: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Max Deposit (₹)</Label>
                <Input
                  type="number"
                  value={assetForm.maxDeposit}
                  onChange={(e) => setAssetForm((f) => ({ ...f, maxDeposit: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Min Payout (₹)</Label>
                <Input
                  type="number"
                  value={assetForm.minPayout}
                  onChange={(e) => setAssetForm((f) => ({ ...f, minPayout: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Max Payout (₹)</Label>
                <Input
                  type="number"
                  value={assetForm.maxPayout}
                  onChange={(e) => setAssetForm((f) => ({ ...f, maxPayout: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Deposit Fee (%)</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={assetForm.depositFeePct}
                  onChange={(e) => setAssetForm((f) => ({ ...f, depositFeePct: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Payout Fee (%)</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={assetForm.payoutFeePct}
                  onChange={(e) => setAssetForm((f) => ({ ...f, payoutFeePct: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              <label className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2 text-xs">
                <span>Active</span>
                <Switch
                  checked={assetForm.isEnabled}
                  onCheckedChange={(v) => setAssetForm((f) => ({ ...f, isEnabled: v }))}
                />
              </label>
              <label className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2 text-xs">
                <span>Deposits</span>
                <Switch
                  checked={assetForm.depositEnabled}
                  onCheckedChange={(v) => setAssetForm((f) => ({ ...f, depositEnabled: v }))}
                />
              </label>
              <label className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2 text-xs">
                <span>Payouts</span>
                <Switch
                  checked={assetForm.payoutEnabled}
                  onCheckedChange={(v) => setAssetForm((f) => ({ ...f, payoutEnabled: v }))}
                />
              </label>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => {
                setAddAssetOpen(false);
                setEditAsset(null);
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={createAssetMutation.isPending || updateAssetMutation.isPending}
              onClick={() => {
                const payload = {
                  symbol: assetForm.symbol,
                  network: assetForm.network,
                  name: assetForm.name,
                  walletAddress: assetForm.walletAddress,
                  inrRate: Number(assetForm.inrRate),
                  autoRateEnabled: assetForm.autoRateEnabled,
                  rateMarkupPct: Number(assetForm.rateMarkupPct),
                  minDeposit: Number(assetForm.minDeposit),
                  maxDeposit: Number(assetForm.maxDeposit),
                  minPayout: Number(assetForm.minPayout),
                  maxPayout: Number(assetForm.maxPayout),
                  depositFeePct: Number(assetForm.depositFeePct),
                  payoutFeePct: Number(assetForm.payoutFeePct),
                  confirmationsRequired: Number(assetForm.confirmationsRequired),
                  isEnabled: assetForm.isEnabled,
                  depositEnabled: assetForm.depositEnabled,
                  payoutEnabled: assetForm.payoutEnabled,
                };
                if (editAsset) {
                  updateAssetMutation.mutate({ id: editAsset.id, payload });
                } else {
                  createAssetMutation.mutate(payload);
                }
              }}
            >
              {editAsset
                ? updateAssetMutation.isPending
                  ? "Saving…"
                  : "Save Changes"
                : createAssetMutation.isPending
                ? "Adding…"
                : "Add Coin"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
