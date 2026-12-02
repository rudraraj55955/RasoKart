import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { QRCodeCanvas } from "qrcode.react";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Coins,
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  Copy,
  ExternalLink,
  RefreshCw,
  Search,
  Send,
  QrCode,
  CheckCircle2,
  AlertTriangle,
  Wallet,
  Link2,
  Plus,
  Pause,
  Play,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
  type CryptoMerchantSummary,
  type CryptoPaymentLink,
} from "@/lib/crypto-helpers";

function statusBadge(status: CryptoTransaction["status"]) {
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
          Verifying TXID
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
          Quote Expired
        </Badge>
      );
  }
}

export default function MerchantCrypto() {
  const queryClient = useQueryClient();

  // Table filters
  const [directionFilter, setDirectionFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [symbolFilter, setSymbolFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  // Deposit dialog state
  const [depositOpen, setDepositOpen] = useState(false);
  const [depositAssetId, setDepositAssetId] = useState<string>("");
  const [depositUnit, setDepositUnit] = useState<"inr" | "crypto">("inr");
  const [depositInputAmount, setDepositInputAmount] = useState("");
  const [depositRemarks, setDepositRemarks] = useState("");
  const [activeDepositOrder, setActiveDepositOrder] = useState<CryptoTransaction | null>(null);
  const [submitTxHash, setSubmitTxHash] = useState("");
  const [submitSenderAddress, setSubmitSenderAddress] = useState("");

  // Payout dialog state
  const [payoutOpen, setPayoutOpen] = useState(false);
  const [payoutAssetId, setPayoutAssetId] = useState<string>("");
  const [payoutUnit, setPayoutUnit] = useState<"inr" | "crypto">("inr");
  const [payoutInputAmount, setPayoutInputAmount] = useState("");
  const [payoutAddress, setPayoutAddress] = useState("");
  const [payoutRemarks, setPayoutRemarks] = useState("");
  const [payoutIdempotencyKey, setPayoutIdempotencyKey] = useState("");

  // Submit TXID modal from table row
  const [txSubmitTarget, setTxSubmitTarget] = useState<CryptoTransaction | null>(null);

  // Payment Links state
  const [activeTab, setActiveTab] = useState<"transactions" | "links">("transactions");
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkTitle, setLinkTitle] = useState("");
  const [linkDescription, setLinkDescription] = useState("");
  const [linkAmountInr, setLinkAmountInr] = useState("");
  const [linkSingleUse, setLinkSingleUse] = useState(false);
  const [linkExpiresHours, setLinkExpiresHours] = useState("72");

  const { data: assetsData } = useQuery<{
    enabled: boolean;
    mode: string;
    provider: string;
    assets: CryptoAsset[];
  }>({
    queryKey: ["/api/crypto/assets"],
    queryFn: () =>
      cryptoFetch<{ enabled: boolean; mode: string; provider: string; assets: CryptoAsset[] }>(
        "/api/crypto/assets",
      ),
  });

  const cryptoEnabled = assetsData?.enabled ?? true;
  const allAssets = assetsData?.assets ?? [];
  const depositAssets = useMemo(
    () => allAssets.filter((a) => a.depositEnabled && a.walletAddress.trim().length > 0),
    [allAssets],
  );
  const payoutAssets = useMemo(() => allAssets.filter((a) => a.payoutEnabled), [allAssets]);

  const { data: summary, refetch: refetchSummary } = useQuery<CryptoMerchantSummary>({
    queryKey: ["/api/crypto/summary"],
    queryFn: () => cryptoFetch<CryptoMerchantSummary>("/api/crypto/summary"),
  });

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
    queryKey: ["/api/crypto/transactions", directionFilter, statusFilter, symbolFilter, search, page],
    queryFn: () =>
      cryptoFetch<{ data: CryptoTransaction[]; total: number; page: number; limit: number }>(
        `/api/crypto/transactions?${txParams.toString()}`,
      ),
  });

  const transactions = txRes?.data ?? [];
  const totalTx = txRes?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalTx / 20));

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/crypto/summary"] });
    queryClient.invalidateQueries({ queryKey: ["/api/crypto/transactions"] });
    queryClient.invalidateQueries({ queryKey: ["/api/crypto/payment-links"] });
  };

  const { data: linksRes, isLoading: linksLoading } = useQuery<{ links: CryptoPaymentLink[] }>({
    queryKey: ["/api/crypto/payment-links"],
    queryFn: () => cryptoFetch<{ links: CryptoPaymentLink[] }>("/api/crypto/payment-links"),
  });
  const paymentLinks = linksRes?.links ?? [];

  const createLinkMutation = useMutation({
    mutationFn: () =>
      cryptoFetch<{ link: CryptoPaymentLink }>("/api/crypto/payment-links", {
        method: "POST",
        body: JSON.stringify({
          title: linkTitle.trim(),
          description: linkDescription.trim() || undefined,
          amountInr: linkAmountInr.trim() ? Number(linkAmountInr) : null,
          isSingleUse: linkSingleUse,
          expiresInHours: linkExpiresHours.trim() ? Number(linkExpiresHours) : null,
        }),
      }),
    onSuccess: (res) => {
      const url = `${window.location.origin}/crypto-pay/${res.link.slug}`;
      copyToClipboard(url, "Crypto payment link");
      setLinkDialogOpen(false);
      setLinkTitle("");
      setLinkDescription("");
      setLinkAmountInr("");
      setLinkSingleUse(false);
      setActiveTab("links");
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const toggleLinkMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: "active" | "paused" }) =>
      cryptoFetch<{ link: CryptoPaymentLink }>(`/api/crypto/payment-links/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      toast.success("Payment link updated");
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const selectedDepositAsset =
    depositAssets.find((a) => String(a.id) === depositAssetId) ?? depositAssets[0] ?? null;
  const selectedPayoutAsset =
    payoutAssets.find((a) => String(a.id) === payoutAssetId) ?? payoutAssets[0] ?? null;

  const depositPreview = useMemo(() => {
    const val = Number(depositInputAmount);
    if (!selectedDepositAsset || !Number.isFinite(val) || val <= 0) return null;
    const inr =
      depositUnit === "inr"
        ? Math.round(val * 100) / 100
        : Math.round(val * selectedDepositAsset.inrRate * 100) / 100;
    const crypto =
      depositUnit === "inr"
        ? Math.round((inr / selectedDepositAsset.inrRate) * 1e8) / 1e8
        : Math.round(val * 1e8) / 1e8;
    const fee = Math.round(((inr * selectedDepositAsset.depositFeePct) / 100) * 100) / 100;
    const netCredit = Math.max(0, Math.round((inr - fee) * 100) / 100);
    return { inr, crypto, fee, netCredit };
  }, [selectedDepositAsset, depositInputAmount, depositUnit]);

  const payoutPreview = useMemo(() => {
    const val = Number(payoutInputAmount);
    if (!selectedPayoutAsset || !Number.isFinite(val) || val <= 0) return null;
    const inr =
      payoutUnit === "inr"
        ? Math.round(val * 100) / 100
        : Math.round(val * selectedPayoutAsset.inrRate * 100) / 100;
    const crypto =
      payoutUnit === "inr"
        ? Math.round((inr / selectedPayoutAsset.inrRate) * 1e8) / 1e8
        : Math.round(val * 1e8) / 1e8;
    const fee = Math.round(((inr * selectedPayoutAsset.payoutFeePct) / 100) * 100) / 100;
    const totalDebit = Math.round((inr + fee) * 100) / 100;
    return { inr, crypto, fee, totalDebit };
  }, [selectedPayoutAsset, payoutInputAmount, payoutUnit]);

  const createDepositMutation = useMutation({
    mutationFn: () => {
      if (!selectedDepositAsset) throw new Error("Select a coin & network");
      const val = Number(depositInputAmount);
      return cryptoFetch<{ transaction: CryptoTransaction }>("/api/crypto/deposits", {
        method: "POST",
        body: JSON.stringify({
          assetId: selectedDepositAsset.id,
          ...(depositUnit === "inr" ? { inrAmount: val } : { cryptoAmount: val }),
          remarks: depositRemarks.trim() || undefined,
        }),
      });
    },
    onSuccess: (res) => {
      toast.success("Crypto deposit order created — send crypto and submit TXID");
      setActiveDepositOrder(res.transaction);
      setSubmitTxHash("");
      setSubmitSenderAddress("");
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const submitTxMutation = useMutation({
    mutationFn: ({ id, txHash, senderAddress }: { id: number; txHash: string; senderAddress: string }) =>
      cryptoFetch<{ transaction: CryptoTransaction }>(`/api/crypto/deposits/${id}/submit-tx`, {
        method: "POST",
        body: JSON.stringify({ txHash, senderAddress }),
      }),
    onSuccess: () => {
      toast.success("Blockchain TXID submitted for verification");
      setActiveDepositOrder(null);
      setDepositOpen(false);
      setTxSubmitTarget(null);
      setSubmitTxHash("");
      setSubmitSenderAddress("");
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createPayoutMutation = useMutation({
    mutationFn: () => {
      if (!selectedPayoutAsset) throw new Error("Select a coin & network");
      const val = Number(payoutInputAmount);
      const idempKey =
        payoutIdempotencyKey ||
        (typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `cpay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
      return cryptoFetch<{ transaction: CryptoTransaction }>("/api/crypto/payouts", {
        method: "POST",
        headers: { "Idempotency-Key": idempKey },
        body: JSON.stringify({
          assetId: selectedPayoutAsset.id,
          ...(payoutUnit === "inr" ? { inrAmount: val } : { cryptoAmount: val }),
          destinationAddress: payoutAddress.trim(),
          remarks: payoutRemarks.trim() || undefined,
          idempotencyKey: idempKey,
        }),
      });
    },
    onSuccess: () => {
      toast.success("Crypto payout requested — funds held securely from wallet");
      setPayoutOpen(false);
      setPayoutInputAmount("");
      setPayoutAddress("");
      setPayoutRemarks("");
      setPayoutIdempotencyKey("");
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function applyKpiFilter(dir: string, st: string) {
    setActiveTab("transactions");
    setDirectionFilter(dir);
    setStatusFilter(st);
    setPage(1);
  }

  const uniqueSymbols = Array.from(new Set(allAssets.map((a) => a.symbol)));

  const kpiCards = [
    {
      label: "Crypto Deposits",
      value: formatInr(summary?.depositVolumeInr ?? 0),
      sub: "Credited to INR wallet",
      icon: ArrowDownLeft,
      color: "text-emerald-400",
      active: directionFilter === "deposit" && statusFilter === "completed",
      onClick: () => applyKpiFilter("deposit", "completed"),
    },
    {
      label: "Pending Verification",
      value: String(summary?.pendingDeposits ?? 0),
      sub: "Deposits awaiting review",
      icon: Clock,
      color: "text-amber-400",
      active: directionFilter === "deposit" && statusFilter === "pending_any",
      onClick: () => applyKpiFilter("deposit", "pending_any"),
    },
    {
      label: "Crypto Payouts",
      value: formatInr(summary?.payoutVolumeInr ?? 0),
      sub: "Settled outbound crypto",
      icon: ArrowUpRight,
      color: "text-sky-400",
      active: directionFilter === "payout" && statusFilter === "completed",
      onClick: () => applyKpiFilter("payout", "completed"),
    },
    {
      label: "Pending Payouts",
      value: String(summary?.pendingPayouts ?? 0),
      sub: "Queued for dispatch",
      icon: Wallet,
      color: "text-orange-400",
      active: directionFilter === "payout" && statusFilter === "pending_any",
      onClick: () => applyKpiFilter("payout", "pending_any"),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
            <Coins className="w-5 h-5 text-cyan-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Crypto Payments</h1>
            <p className="text-xs text-muted-foreground">
              Accept USDT, USDC, BTC &amp; ETH deposits into your wallet or send crypto payouts worldwide
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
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
          <Button
            size="sm"
            variant="outline"
            disabled={!cryptoEnabled}
            className="border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/10"
            onClick={() => setLinkDialogOpen(true)}
          >
            <Link2 className="w-4 h-4 mr-1.5" />
            Create Payment Link
          </Button>
          <Button
            size="sm"
            disabled={!cryptoEnabled}
            className="bg-emerald-600 hover:bg-emerald-500 text-white"
            onClick={() => {
              setActiveDepositOrder(null);
              setDepositInputAmount("");
              setDepositRemarks("");
              if (depositAssets[0]) setDepositAssetId(String(depositAssets[0].id));
              setDepositOpen(true);
            }}
          >
            <ArrowDownLeft className="w-4 h-4 mr-1.5" />
            Receive Crypto
          </Button>
          <Button
            size="sm"
            disabled={!cryptoEnabled}
            onClick={() => {
              setPayoutInputAmount("");
              setPayoutAddress("");
              setPayoutRemarks("");
              setPayoutIdempotencyKey(
                typeof crypto !== "undefined" && "randomUUID" in crypto
                  ? crypto.randomUUID()
                  : `cpay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
              );
              if (payoutAssets[0]) setPayoutAssetId(String(payoutAssets[0].id));
              setPayoutOpen(true);
            }}
          >
            <Send className="w-4 h-4 mr-1.5" />
            Send Crypto Payout
          </Button>
        </div>
      </div>

      {!cryptoEnabled && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 p-3.5 flex items-center gap-2.5 text-xs text-amber-300">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          Crypto payments are temporarily paused by the platform administrator. Existing history remains visible below.
        </div>
      )}

      {/* 4 Clickable KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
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
              <div className="text-[11px] text-muted-foreground mt-1">{kpi.sub}</div>
            </button>
          );
        })}
      </div>

      {/* Live Supported Coins Strip */}
      {allAssets.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {allAssets.map((a) => (
            <div
              key={a.id}
              className="rounded-lg border border-border/50 bg-card/50 px-3 py-2.5 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-xs">{a.symbol}</span>
                <span className="text-[10px] font-mono text-muted-foreground">{a.network}</span>
              </div>
              <div className="text-sm font-bold tabular-nums text-cyan-400 mt-1">
                ₹{a.inrRate.toLocaleString("en-IN")}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main Tabs: Transactions & Shareable Payment Links */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "transactions" | "links")}
        className="space-y-4"
      >
        <TabsList className="grid w-full sm:w-auto sm:inline-grid grid-cols-2">
          <TabsTrigger value="transactions" className="gap-1.5">
            <Coins className="w-4 h-4" />
            Transactions
          </TabsTrigger>
          <TabsTrigger value="links" className="gap-1.5">
            <Link2 className="w-4 h-4" />
            Crypto Payment Links ({paymentLinks.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="transactions">
      {/* History Table Card */}
      <Card className="border-border/60">
        <CardContent className="pt-5 space-y-4">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search reference ID, TXID, or wallet address…"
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
                <SelectItem value="pending_any">In Progress</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="submitted">Verifying TXID</SelectItem>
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

          <div className="rounded-lg border border-border/60 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reference &amp; Date</TableHead>
                  <TableHead>Type &amp; Coin</TableHead>
                  <TableHead className="text-right">Crypto / INR</TableHead>
                  <TableHead>Wallet &amp; TXID</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {txLoading ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-10 text-muted-foreground">
                      Loading crypto transactions…
                    </TableCell>
                  </TableRow>
                ) : transactions.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-10 text-muted-foreground">
                      No crypto transactions yet. Click <strong>Receive Crypto</strong> or{" "}
                      <strong>Send Crypto Payout</strong> to get started.
                    </TableCell>
                  </TableRow>
                ) : (
                  transactions.map((tx) => {
                    const explorerUrl = getExplorerTxUrl(tx.network, tx.txHash);
                    return (
                      <TableRow key={tx.id}>
                        <TableCell className="whitespace-nowrap">
                          <div className="font-mono text-xs font-semibold">{tx.referenceId}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {format(new Date(tx.createdAt), "dd MMM yyyy, HH:mm")}
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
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
                            {tx.direction === "deposit" ? "Net Credit" : "Total Debit"}:{" "}
                            {formatInr(tx.netInrAmount)}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-[230px]">
                          <div className="flex items-center gap-1 text-xs font-mono text-muted-foreground">
                            <span className="truncate">{shortHash(tx.destinationAddress, 8, 6)}</span>
                            <button
                              type="button"
                              onClick={() => copyToClipboard(tx.destinationAddress, "Wallet address")}
                              className="hover:text-foreground"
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
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                              {explorerUrl && (
                                <a
                                  href={explorerUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="hover:text-cyan-300"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          ) : (
                            <div className="text-[11px] text-muted-foreground/70 mt-1">Awaiting TXID</div>
                          )}
                          {tx.status === "rejected" && tx.adminNotes && (
                            <div className="text-[11px] text-rose-400 mt-1 truncate" title={tx.adminNotes}>
                              Reason: {tx.adminNotes}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{statusBadge(tx.status)}</TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {tx.direction === "deposit" && (tx.status === "pending" || tx.status === "submitted") ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/10"
                              onClick={() => {
                                setTxSubmitTarget(tx);
                                setSubmitTxHash(tx.txHash ?? "");
                                setSubmitSenderAddress(tx.senderAddress ?? "");
                              }}
                            >
                              <QrCode className="w-3.5 h-3.5 mr-1" />
                              {tx.txHash ? "Update TXID" : "Pay & Submit TXID"}
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2">
              <p className="text-xs text-muted-foreground">
                Page {page} of {totalPages} ({totalTx} total)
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

        <TabsContent value="links">
          <Card className="border-border/60">
            <CardContent className="pt-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">Hosted Crypto Payment Links</h2>
                  <p className="text-xs text-muted-foreground">
                    Share a hosted checkout link with customers so they can pay in USDT, USDC, BTC, or ETH directly into your INR wallet.
                  </p>
                </div>
                <Button size="sm" disabled={!cryptoEnabled} onClick={() => setLinkDialogOpen(true)}>
                  <Plus className="w-4 h-4 mr-1.5" />
                  New Link
                </Button>
              </div>

              <div className="rounded-lg border border-border/60 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Title &amp; Link</TableHead>
                      <TableHead>Amount</TableHead>
                      <TableHead>Usage / Collected</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {linksLoading ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                          Loading crypto payment links…
                        </TableCell>
                      </TableRow>
                    ) : paymentLinks.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                          No crypto payment links yet. Click <strong>New Link</strong> to create your first hosted crypto checkout link.
                        </TableCell>
                      </TableRow>
                    ) : (
                      paymentLinks.map((lnk) => {
                        const checkoutUrl = `${window.location.origin}/crypto-pay/${lnk.slug}`;
                        return (
                          <TableRow key={lnk.id}>
                            <TableCell>
                              <div className="font-medium text-sm">{lnk.title}</div>
                              <div className="font-mono text-[11px] text-cyan-400">{`/crypto-pay/${lnk.slug}`}</div>
                            </TableCell>
                            <TableCell className="tabular-nums text-xs">
                              {lnk.amountInr != null ? formatInr(lnk.amountInr) : "Customer enters INR"}
                              {lnk.isSingleUse && (
                                <div className="text-[10px] text-muted-foreground">Single-use</div>
                              )}
                            </TableCell>
                            <TableCell className="tabular-nums text-xs">
                              <div>{lnk.usageCount} paid</div>
                              <div className="text-emerald-400 font-semibold">{formatInr(lnk.totalCollectedInr)}</div>
                            </TableCell>
                            <TableCell>
                              <Badge
                                className={
                                  lnk.status === "active"
                                    ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                                    : lnk.status === "paid"
                                    ? "bg-sky-500/15 text-sky-400 border-sky-500/30"
                                    : "bg-amber-500/15 text-amber-400 border-amber-500/30"
                                }
                              >
                                {lnk.status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1.5">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => copyToClipboard(checkoutUrl, "Checkout link")}
                                >
                                  <Copy className="w-3.5 h-3.5 mr-1" />
                                  Copy
                                </Button>
                                <a
                                  href={checkoutUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center justify-center h-7 px-2 rounded-md border border-border text-xs hover:bg-accent"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                                {(lnk.status === "active" || lnk.status === "paused") && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-xs"
                                    disabled={toggleLinkMutation.isPending}
                                    onClick={() =>
                                      toggleLinkMutation.mutate({
                                        id: lnk.id,
                                        status: lnk.status === "active" ? "paused" : "active",
                                      })
                                    }
                                  >
                                    {lnk.status === "active" ? (
                                      <Pause className="w-3.5 h-3.5 text-amber-400" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5 text-emerald-400" />
                                    )}
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* CREATE CRYPTO PAYMENT LINK DIALOG */}
      <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Link2 className="w-5 h-5 text-cyan-400" />
              Create Crypto Payment Link
            </DialogTitle>
            <DialogDescription>
              Generate a shareable checkout link where your customer can pay in USDT, USDC, BTC, or ETH.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Title / Invoice Label *</Label>
              <Input
                value={linkTitle}
                onChange={(e) => setLinkTitle(e.target.value)}
                placeholder="e.g. Invoice #1042 or Consultation Fee"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Fixed Amount in INR (Leave blank for customer-entered)</Label>
              <Input
                type="number"
                step="any"
                value={linkAmountInr}
                onChange={(e) => setLinkAmountInr(e.target.value)}
                placeholder="Optional — e.g. 5000"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Description (Optional)</Label>
              <Textarea
                rows={2}
                value={linkDescription}
                onChange={(e) => setLinkDescription(e.target.value)}
                placeholder="Notes shown to payer on checkout…"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Expires In (Hours)</Label>
                <Input
                  type="number"
                  min={1}
                  value={linkExpiresHours}
                  onChange={(e) => setLinkExpiresHours(e.target.value)}
                  placeholder="72 (blank = no expiry)"
                />
              </div>
              <div className="flex items-end">
                <label className="flex items-center justify-between w-full rounded-lg border border-border/60 px-3 py-2 text-xs h-10">
                  <span>Single-Use Link</span>
                  <Switch checked={linkSingleUse} onCheckedChange={setLinkSingleUse} />
                </label>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setLinkDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={createLinkMutation.isPending || !linkTitle.trim()}
              onClick={() => createLinkMutation.mutate()}
            >
              {createLinkMutation.isPending ? "Creating…" : "Create & Copy Link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* RECEIVE CRYPTO (DEPOSIT) DIALOG */}
      <Dialog
        open={depositOpen}
        onOpenChange={(o) => {
          setDepositOpen(o);
          if (!o) setActiveDepositOrder(null);
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowDownLeft className="w-5 h-5 text-emerald-400" />
              {activeDepositOrder ? "Send Crypto & Submit TXID" : "Receive Crypto Deposit"}
            </DialogTitle>
            <DialogDescription>
              {activeDepositOrder
                ? "Transfer the exact crypto amount to the deposit address below, then paste your blockchain TXID."
                : "Choose your preferred cryptocurrency and network to generate a deposit QR & order."}
            </DialogDescription>
          </DialogHeader>

          {activeDepositOrder ? (
            <div className="space-y-4 py-2">
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-4 flex flex-col sm:flex-row items-center gap-4">
                <div className="rounded-lg bg-white p-2.5 shrink-0">
                  <QRCodeCanvas value={activeDepositOrder.destinationAddress} size={136} />
                </div>
                <div className="space-y-2 text-xs w-full min-w-0">
                  <div>
                    <span className="text-muted-foreground">Exact Amount to Send</span>
                    <div className="text-lg font-bold text-cyan-400 tabular-nums">
                      {formatCryptoAmount(activeDepositOrder.cryptoAmount, activeDepositOrder.symbol)}
                    </div>
                    <Badge variant="outline" className="text-[10px] font-mono mt-0.5">
                      Network: {activeDepositOrder.network}
                    </Badge>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Deposit Wallet Address</span>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <code className="text-[11px] font-mono bg-background/80 px-2 py-1 rounded border border-border/60 truncate flex-1">
                        {activeDepositOrder.destinationAddress}
                      </code>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 shrink-0"
                        onClick={() => copyToClipboard(activeDepositOrder.destinationAddress, "Deposit address")}
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                  <div className="text-[11px] text-emerald-400">
                    Net INR wallet credit on verification: <strong>{formatInr(activeDepositOrder.netInrAmount)}</strong>
                  </div>
                  {activeDepositOrder.expiresAt && (
                    <div className="text-[11px] text-amber-400">
                      Rate locked until: {format(new Date(activeDepositOrder.expiresAt), "dd MMM yyyy, HH:mm")}
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs">Blockchain Transaction Hash (TXID) *</Label>
                <Input
                  value={submitTxHash}
                  onChange={(e) => setSubmitTxHash(e.target.value)}
                  placeholder="Paste the blockchain TXID after sending"
                  className="font-mono text-xs"
                />
              </div>

              <div className="space-y-2">
                <Label className="text-xs">Your Sender Wallet Address (Optional)</Label>
                <Input
                  value={submitSenderAddress}
                  onChange={(e) => setSubmitSenderAddress(e.target.value)}
                  placeholder="Optional — helps speed up verification"
                  className="font-mono text-xs"
                />
              </div>

              <DialogFooter>
                <Button variant="ghost" onClick={() => setDepositOpen(false)}>
                  I&apos;ll Submit Later
                </Button>
                <Button
                  disabled={submitTxMutation.isPending || submitTxHash.trim().length < 16}
                  onClick={() =>
                    submitTxMutation.mutate({
                      id: activeDepositOrder.id,
                      txHash: submitTxHash.trim(),
                      senderAddress: submitSenderAddress.trim(),
                    })
                  }
                >
                  <CheckCircle2 className="w-4 h-4 mr-1.5" />
                  {submitTxMutation.isPending ? "Submitting…" : "Submit TXID for Verification"}
                </Button>
              </DialogFooter>
            </div>
          ) : depositAssets.length === 0 ? (
            <div className="py-6 text-center space-y-2">
              <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
              <p className="text-sm font-medium">No deposit wallets configured yet</p>
              <p className="text-xs text-muted-foreground">
                Please ask your RasoKart Admin to configure at least one company deposit wallet address under Crypto
                Payments → Coins &amp; Wallets.
              </p>
            </div>
          ) : (
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Coin &amp; Network</Label>
                <Select
                  value={selectedDepositAsset ? String(selectedDepositAsset.id) : ""}
                  onValueChange={setDepositAssetId}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select coin & network" />
                  </SelectTrigger>
                  <SelectContent>
                    {depositAssets.map((a) => (
                      <SelectItem key={a.id} value={String(a.id)}>
                        {a.symbol} ({a.network}) — ₹{a.inrRate.toLocaleString("en-IN")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Amount</Label>
                  <div className="inline-flex rounded-md border border-border/60 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setDepositUnit("inr")}
                      className={`px-2 py-0.5 rounded ${
                        depositUnit === "inr" ? "bg-primary text-primary-foreground font-medium" : "text-muted-foreground"
                      }`}
                    >
                      INR (₹)
                    </button>
                    <button
                      type="button"
                      onClick={() => setDepositUnit("crypto")}
                      className={`px-2 py-0.5 rounded ${
                        depositUnit === "crypto"
                          ? "bg-primary text-primary-foreground font-medium"
                          : "text-muted-foreground"
                      }`}
                    >
                      {selectedDepositAsset?.symbol ?? "Crypto"}
                    </button>
                  </div>
                </div>
                <Input
                  type="number"
                  step="any"
                  value={depositInputAmount}
                  onChange={(e) => setDepositInputAmount(e.target.value)}
                  placeholder={
                    depositUnit === "inr"
                      ? `Min ₹${selectedDepositAsset?.minDeposit.toLocaleString("en-IN") ?? 500}`
                      : `Enter ${selectedDepositAsset?.symbol ?? "crypto"} amount`
                  }
                />
              </div>

              {depositPreview && selectedDepositAsset && (
                <div className="rounded-lg border border-border/60 bg-background/60 p-3 text-xs space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">You Send</span>
                    <span className="font-bold text-cyan-400 tabular-nums">
                      {formatCryptoAmount(depositPreview.crypto, selectedDepositAsset.symbol)} ({selectedDepositAsset.network})
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Gross INR Value</span>
                    <span className="tabular-nums">{formatInr(depositPreview.inr)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">
                      Platform Fee ({selectedDepositAsset.depositFeePct}%)
                    </span>
                    <span className="tabular-nums">− {formatInr(depositPreview.fee)}</span>
                  </div>
                  <div className="flex justify-between border-t border-border/50 pt-1.5 font-semibold">
                    <span>Net INR Wallet Credit</span>
                    <span className="text-emerald-400 tabular-nums">{formatInr(depositPreview.netCredit)}</span>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Label className="text-xs">Remarks (Optional)</Label>
                <Textarea
                  rows={2}
                  value={depositRemarks}
                  onChange={(e) => setDepositRemarks(e.target.value)}
                  placeholder="Optional reference note…"
                />
              </div>

              <DialogFooter>
                <Button variant="ghost" onClick={() => setDepositOpen(false)}>
                  Cancel
                </Button>
                <Button
                  className="bg-emerald-600 hover:bg-emerald-500 text-white"
                  disabled={createDepositMutation.isPending || !depositPreview}
                  onClick={() => createDepositMutation.mutate()}
                >
                  {createDepositMutation.isPending ? "Generating Order…" : "Generate Deposit QR"}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* SUBMIT TXID MODAL (FOR EXISTING PENDING DEPOSITS) */}
      <Dialog open={Boolean(txSubmitTarget)} onOpenChange={(o) => !o && setTxSubmitTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Deposit Payment &amp; TXID Verification</DialogTitle>
            <DialogDescription>
              Reference <span className="font-mono">{txSubmitTarget?.referenceId}</span>
            </DialogDescription>
          </DialogHeader>
          {txSubmitTarget && (
            <div className="space-y-4 py-2">
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-4 flex flex-col sm:flex-row items-center gap-4">
                <div className="rounded-lg bg-white p-2 shrink-0">
                  <QRCodeCanvas value={txSubmitTarget.destinationAddress} size={120} />
                </div>
                <div className="space-y-1.5 text-xs w-full min-w-0">
                  <div className="text-base font-bold text-cyan-400 tabular-nums">
                    {formatCryptoAmount(txSubmitTarget.cryptoAmount, txSubmitTarget.symbol)} ({txSubmitTarget.network})
                  </div>
                  <div className="flex items-center gap-1.5">
                    <code className="text-[11px] font-mono bg-background/80 px-2 py-1 rounded border border-border/60 truncate flex-1">
                      {txSubmitTarget.destinationAddress}
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 shrink-0"
                      onClick={() => copyToClipboard(txSubmitTarget.destinationAddress, "Deposit address")}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                  <div className="text-emerald-400">
                    Net Wallet Credit: <strong>{formatInr(txSubmitTarget.netInrAmount)}</strong>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Blockchain TXID *</Label>
                <Input
                  value={submitTxHash}
                  onChange={(e) => setSubmitTxHash(e.target.value)}
                  placeholder="Paste transaction hash (16–128 chars)"
                  className="font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Sender Wallet Address (Optional)</Label>
                <Input
                  value={submitSenderAddress}
                  onChange={(e) => setSubmitSenderAddress(e.target.value)}
                  placeholder="Optional"
                  className="font-mono text-xs"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setTxSubmitTarget(null)}>
              Close
            </Button>
            <Button
              disabled={submitTxMutation.isPending || submitTxHash.trim().length < 16}
              onClick={() => {
                if (!txSubmitTarget) return;
                submitTxMutation.mutate({
                  id: txSubmitTarget.id,
                  txHash: submitTxHash.trim(),
                  senderAddress: submitSenderAddress.trim(),
                });
              }}
            >
              {submitTxMutation.isPending ? "Submitting…" : "Submit TXID"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* SEND CRYPTO PAYOUT DIALOG */}
      <Dialog open={payoutOpen} onOpenChange={setPayoutOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Send className="w-5 h-5 text-sky-400" />
              Request Crypto Payout
            </DialogTitle>
            <DialogDescription>
              Converts INR from your available wallet balance and dispatches crypto to your destination wallet.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Coin &amp; Network</Label>
              <Select
                value={selectedPayoutAsset ? String(selectedPayoutAsset.id) : ""}
                onValueChange={setPayoutAssetId}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select coin & network" />
                </SelectTrigger>
                <SelectContent>
                  {payoutAssets.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>
                      {a.symbol} ({a.network}) — ₹{a.inrRate.toLocaleString("en-IN")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">
                Destination {selectedPayoutAsset?.network ?? ""} Wallet Address *
              </Label>
              <Input
                value={payoutAddress}
                onChange={(e) => setPayoutAddress(e.target.value)}
                placeholder={
                  selectedPayoutAsset?.network === "TRC-20"
                    ? "Starts with T… (34 chars)"
                    : selectedPayoutAsset?.network === "Bitcoin"
                    ? "bc1… or 1…/3…"
                    : "0x… (42 chars)"
                }
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Payout Amount</Label>
                <div className="inline-flex rounded-md border border-border/60 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPayoutUnit("inr")}
                    className={`px-2 py-0.5 rounded ${
                      payoutUnit === "inr" ? "bg-primary text-primary-foreground font-medium" : "text-muted-foreground"
                    }`}
                  >
                    INR (₹)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayoutUnit("crypto")}
                    className={`px-2 py-0.5 rounded ${
                      payoutUnit === "crypto"
                        ? "bg-primary text-primary-foreground font-medium"
                        : "text-muted-foreground"
                    }`}
                  >
                    {selectedPayoutAsset?.symbol ?? "Crypto"}
                  </button>
                </div>
              </div>
              <Input
                type="number"
                step="any"
                value={payoutInputAmount}
                onChange={(e) => setPayoutInputAmount(e.target.value)}
                placeholder={
                  payoutUnit === "inr"
                    ? `Min ₹${selectedPayoutAsset?.minPayout.toLocaleString("en-IN") ?? 500}`
                    : `Enter ${selectedPayoutAsset?.symbol ?? "crypto"} amount`
                }
              />
            </div>

            {payoutPreview && selectedPayoutAsset && (
              <div className="rounded-lg border border-border/60 bg-background/60 p-3 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Recipient Receives</span>
                  <span className="font-bold text-cyan-400 tabular-nums">
                    {formatCryptoAmount(payoutPreview.crypto, selectedPayoutAsset.symbol)} ({selectedPayoutAsset.network})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Base INR Amount</span>
                  <span className="tabular-nums">{formatInr(payoutPreview.inr)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    Payout Fee ({selectedPayoutAsset.payoutFeePct}%)
                  </span>
                  <span className="tabular-nums">+ {formatInr(payoutPreview.fee)}</span>
                </div>
                <div className="flex justify-between border-t border-border/50 pt-1.5 font-semibold">
                  <span>Total Held From INR Wallet</span>
                  <span className="text-amber-400 tabular-nums">{formatInr(payoutPreview.totalDebit)}</span>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs">Remarks (Optional)</Label>
              <Textarea
                rows={2}
                value={payoutRemarks}
                onChange={(e) => setPayoutRemarks(e.target.value)}
                placeholder="Optional payout note…"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setPayoutOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={createPayoutMutation.isPending || !payoutPreview || !payoutAddress.trim()}
              onClick={() => createPayoutMutation.mutate()}
            >
              {createPayoutMutation.isPending ? "Submitting…" : "Submit Crypto Payout"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
