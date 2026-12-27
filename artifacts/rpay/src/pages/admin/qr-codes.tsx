import { useState, useEffect, useCallback } from "react";
import { Link } from "wouter";
import { useListQrCodes, useDeleteQrCode, useGetQrCodeStats, useBulkDeleteQrCodes, useGetQrCodeActivity, useSyncEkqrQrStatus } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { ExportCsvButton } from "@/components/ui/export-csv-button";
import { useMonitoringRefresh } from "@/hooks/use-monitoring-refresh";
import { Search, Trash2, Download, QrCode, X, RefreshCw, ChevronDown, ChevronRight, Link2, Building2, Zap, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { format, formatDistanceToNow } from "date-fns";
import { QRCodeCanvas } from "qrcode.react";
import { RasoConfirmModal } from "@/components/ui/raso-confirm-modal";

function statusBadge(status: string) {
  if (status === "active") return <Badge className="text-xs bg-emerald-500/15 text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/20">Active</Badge>;
  if (status === "expired") return <Badge className="text-xs bg-rose-500/15 text-rose-400 border-rose-500/20 hover:bg-rose-500/20">Expired</Badge>;
  if (status === "used") return <Badge className="text-xs bg-blue-500/15 text-blue-400 border-blue-500/20 hover:bg-blue-500/20">Used</Badge>;
  return <Badge variant="secondary" className="text-xs capitalize">{status}</Badge>;
}

type AdminQrRow = {
  id: number;
  merchantId: number;
  merchantName?: string | null;
  type: string;
  payload: string;
  amount?: string | null;
  orderId?: string | null;
  callbackUrl?: string | null;
  merchantReference?: string | null;
  expiresAt?: string | null;
  status: string;
  scanCount: number;
  ekqrOrderId?: string | null;
  ekqrPaymentUrl?: string | null;
  createdAt: string;
};

type BulkConfirmDialogProps = {
  count: number;
  label: string;
  onConfirm: () => void;
  onCancel: () => void;
  isPending: boolean;
};

function BulkConfirmDialog({ count, label, onConfirm, onCancel, isPending }: BulkConfirmDialogProps) {
  return (
    <Dialog open onOpenChange={onCancel}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete {count} QR {count === 1 ? "code" : "codes"}?</DialogTitle>
          <p className="text-sm text-muted-foreground mt-1">
            This will permanently delete {label}. This action cannot be undone.
          </p>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onCancel} disabled={isPending}>Cancel</Button>
          <Button variant="destructive" onClick={onConfirm} disabled={isPending}>
            <Trash2 className="w-4 h-4 mr-1.5" />
            {isPending ? "Deleting…" : `Delete ${count} ${count === 1 ? "code" : "codes"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PaymentActivity({ qrId }: { qrId: number }) {
  const { data, isLoading } = useGetQrCodeActivity(qrId);

  if (isLoading) {
    return (
      <div className="mt-4 border-t border-border/50 pt-4">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Payment Activity</p>
        <div className="space-y-2">
          {[1, 2].map(i => (
            <div key={i} className="h-10 bg-muted/40 rounded-md animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const events = data?.data ?? [];

  return (
    <div className="mt-4 border-t border-border/50 pt-4">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Payment Activity</p>
      {events.length === 0 ? (
        <p className="text-xs text-muted-foreground italic">No payments received yet</p>
      ) : (
        <div className="space-y-2">
          {events.map(ev => (
            <div key={ev.id} className="flex items-start gap-3 rounded-md border border-emerald-500/20 bg-emerald-500/8 px-3 py-2.5">
              <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-emerald-400">Payment received</span>
                  {ev.status === "failed" && (
                    <Badge className="text-xs bg-rose-500/15 text-rose-400 border-rose-500/20 py-0 px-1.5">webhook failed</Badge>
                  )}
                  <span className="text-xs text-muted-foreground ml-auto">
                    {format(new Date(ev.receivedAt), "MMM d, yyyy · HH:mm:ss")}
                  </span>
                </div>
                <div className="flex items-center gap-4 mt-1 flex-wrap">
                  {ev.amount && (
                    <span className="text-xs text-foreground font-mono">
                      ₹{parseFloat(ev.amount).toLocaleString("en-IN")}
                    </span>
                  )}
                  {ev.orderId && (
                    <span className="text-xs text-muted-foreground font-mono">
                      Order: {ev.orderId}
                    </span>
                  )}
                  {ev.merchantReference && (
                    <span className="text-xs text-muted-foreground font-mono">
                      Ref: {ev.merchantReference}
                    </span>
                  )}
                  {ev.transactionId && (
                    <span className="text-xs text-blue-400 font-mono">
                      Txn #{ev.transactionId}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AdminQrDetailsBody({ qr, compact = false }: { qr: AdminQrRow; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [syncResult, setSyncResult] = useState<{ qrStatus: string; parsed: Record<string, unknown> } | null>(null);
  const qc = useQueryClient();
  const syncMutation = useSyncEkqrQrStatus();
  const qrDomId = compact ? `admin-qr-mobile-${qr.id}` : `admin-qr-inline-${qr.id}`;

  const handleSync = useCallback(() => {
    setSyncResult(null);
    syncMutation.mutate({ id: qr.id }, {
      onSuccess: (res: any) => {
        setSyncResult({ qrStatus: res?.qrStatus ?? "unknown", parsed: res?.parsed ?? {} });
        toast.success(`Sync complete — status: ${res?.qrStatus ?? "unknown"}`);
        qc.invalidateQueries({ queryKey: ["/api/qr-codes"] });
      },
      onError: (err: any) => {
        toast.error(err?.message ?? "Sync failed");
      },
    });
  }, [qr.id, syncMutation, qc]);

  const handleDownload = useCallback(() => {
    const canvas = document.querySelector(`#${qrDomId} canvas`) as HTMLCanvasElement | null;
    if (!canvas) return;
    const url = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = url;
    a.download = `qr-${qr.id}-${qr.orderId ?? qr.merchantReference ?? "code"}.png`;
    a.click();
    toast.success("QR code downloaded");
  }, [qr, qrDomId]);

  const handleCopyLink = useCallback(() => {
    navigator.clipboard.writeText(qr.payload).then(() => {
      setCopied(true);
      toast.success("Payment link copied to clipboard");
      setTimeout(() => setCopied(false), 2000);
    });
  }, [qr.payload]);

  const [copiedEkqr, setCopiedEkqr] = useState(false);

  const handleCopyEkqrLink = useCallback(() => {
    if (!qr.ekqrPaymentUrl) return;
    navigator.clipboard.writeText(qr.ekqrPaymentUrl).then(() => {
      setCopiedEkqr(true);
      toast.success("Payment collection link copied to clipboard");
      setTimeout(() => setCopiedEkqr(false), 2000);
    });
  }, [qr.ekqrPaymentUrl]);

  const isExpired = qr.expiresAt ? new Date(qr.expiresAt) < new Date() : false;

  return (
    <div className="flex flex-col sm:flex-row gap-4 sm:gap-6 items-start">
      <div className="flex gap-3 sm:gap-4 items-start shrink-0 flex-wrap">
        <div className="flex flex-col items-center gap-1.5">
          <div id={qrDomId} className="bg-white p-2.5 sm:p-3 rounded-xl">
            <QRCodeCanvas value={qr.payload} size={compact ? 104 : 120} level="H" includeMargin />
          </div>
          <span className="text-xs text-muted-foreground">UPI QR</span>
        </div>
        {qr.ekqrPaymentUrl && (
          <div className="flex flex-col items-center gap-1.5">
            <div className="bg-white p-2.5 sm:p-3 rounded-xl border-2 border-teal-500/40">
              <QRCodeCanvas value={qr.ekqrPaymentUrl} size={compact ? 104 : 120} level="H" includeMargin />
            </div>
            <span className="text-xs text-teal-400 font-medium">Payment Collection Link</span>
          </div>
        )}
      </div>
      <div className="flex-1 min-w-0 w-full">
        {/* Merchant context — prominently shown for admin */}
        <div className="flex items-center gap-2 mb-3 pb-3 border-b border-border/50">
          <Building2 className="w-4 h-4 text-muted-foreground shrink-0" />
          <div className="min-w-0">
            <span className="text-xs text-muted-foreground">Merchant · </span>
            <Link
              href={`/admin/merchants?open=${qr.merchantId}`}
              className="text-sm font-semibold hover:text-primary hover:underline underline-offset-2 transition-colors"
            >
              {qr.merchantName ?? "Unknown"}
            </Link>
            <span className="text-xs text-muted-foreground ml-2">ID #{qr.merchantId}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-sm mb-3">
          <div>
            <span className="text-xs text-muted-foreground block">QR ID</span>
            <span className="font-mono text-xs">#{qr.id}</span>
          </div>
          <div>
            <span className="text-xs text-muted-foreground block">Status</span>
            {statusBadge(qr.status)}
          </div>
          <div>
            <span className="text-xs text-muted-foreground block">Scans</span>
            <span className="font-semibold">{qr.scanCount}</span>
          </div>
          {qr.amount && (
            <div>
              <span className="text-xs text-muted-foreground block">Amount</span>
              <span className="font-semibold">₹{parseFloat(qr.amount).toLocaleString("en-IN")}</span>
            </div>
          )}
          {qr.orderId && (
            <div className="min-w-0">
              <span className="text-xs text-muted-foreground block">Order ID</span>
              <span className="font-mono text-xs break-all">{qr.orderId}</span>
            </div>
          )}
          {qr.merchantReference && (
            <div className="min-w-0">
              <span className="text-xs text-muted-foreground block">Reference</span>
              <span className="font-mono text-xs break-all">{qr.merchantReference}</span>
            </div>
          )}
          {qr.callbackUrl && (
            <div className="col-span-2 min-w-0">
              <span className="text-xs text-muted-foreground block">Callback URL</span>
              <span className="font-mono text-xs truncate block">{qr.callbackUrl}</span>
            </div>
          )}
          {qr.expiresAt && (
            <div>
              <span className="text-xs text-muted-foreground block">Expires</span>
              <span className={`text-xs ${isExpired ? "text-rose-400" : "text-amber-400"}`}>
                {isExpired ? "Expired" : formatDistanceToNow(new Date(qr.expiresAt), { addSuffix: true })}
              </span>
            </div>
          )}
          <div>
            <span className="text-xs text-muted-foreground block">Created</span>
            <span className="text-xs">{format(new Date(qr.createdAt), "MMM d, yyyy HH:mm")}</span>
          </div>
        </div>

        <div className="flex gap-2 flex-wrap">
          <Button size="sm" variant="outline" onClick={handleDownload} disabled={qr.status === "expired"} className="h-7 text-xs px-3">
            <Download className="w-3.5 h-3.5 mr-1.5" />Download PNG
          </Button>
          <Button size="sm" variant="outline" onClick={handleCopyLink} className="h-7 text-xs px-3">
            <Link2 className="w-3.5 h-3.5 mr-1.5" />{copied ? "Copied!" : "Copy Link"}
          </Button>
          {qr.ekqrPaymentUrl && (
            <Button size="sm" variant="outline" onClick={handleCopyEkqrLink} className="h-7 text-xs px-3 border-teal-500/40 text-teal-400 hover:bg-teal-500/10 hover:text-teal-300">
              <Link2 className="w-3.5 h-3.5 mr-1.5" />{copiedEkqr ? "Copied!" : "Copy Payment Link"}
            </Button>
          )}
          {qr.ekqrOrderId && (
            <Button
              size="sm"
              variant="outline"
              onClick={handleSync}
              disabled={syncMutation.isPending}
              className="h-7 text-xs px-3 border-yellow-500/30 text-yellow-400 hover:bg-yellow-500/10"
              title={`Sync payment status for order ${qr.ekqrOrderId}`}
            >
              <RotateCcw className={`w-3.5 h-3.5 mr-1.5 ${syncMutation.isPending ? "animate-spin" : ""}`} />
              {syncMutation.isPending ? "Syncing…" : "Sync Status"}
            </Button>
          )}
        </div>
        {syncResult && (
          <div className="mt-2 rounded-md border border-teal-500/25 bg-teal-500/8 px-3 py-2.5 space-y-1">
            <p className="text-xs font-semibold text-teal-400 uppercase tracking-wide">Payment Sync Result</p>
            <p className="text-xs text-muted-foreground">
              Status: <span className="font-mono text-foreground">{syncResult.qrStatus}</span>
            </p>
            <pre className="text-xs text-muted-foreground overflow-x-auto whitespace-pre-wrap max-h-32">
              {JSON.stringify(syncResult.parsed, null, 2)}
            </pre>
          </div>
        )}

        {qr.ekqrOrderId && !syncResult && (
          <p className="text-xs text-muted-foreground mt-1 break-all">
            Payment Order Ref: <span className="font-mono text-teal-400">{qr.ekqrOrderId}</span>
          </p>
        )}

        <PaymentActivity qrId={qr.id} />
      </div>
    </div>
  );
}

function AdminInlineQrRow({ qr }: { qr: AdminQrRow }) {
  return (
    <TableRow className="bg-muted/30 border-t-0">
      <TableCell colSpan={11} className="py-4 px-6">
        <AdminQrDetailsBody qr={qr} />
      </TableCell>
    </TableRow>
  );
}

export default function AdminQrCodes() {
  const qc = useQueryClient();
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [merchantName, setMerchantName] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("merchant") ?? "";
  });
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState<{ ids?: number[]; statusFilter?: string; count: number; label: string } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const m = params.get("merchant");
    if (m) {
      setMerchantName(m);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const { lastRefreshed, isRefreshing, handleRefresh } = useMonitoringRefresh(
    () => qc.invalidateQueries({ queryKey: ["/api/qr-codes"] })
  );

  const { data, isLoading } = useListQrCodes({
    type: "dynamic" as any,
    status: status as any,
    search: search || undefined,
    merchantName: merchantName || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    page,
    limit: 50,
  } as any);
  const { data: stats } = useGetQrCodeStats({
    merchantName: merchantName || undefined,
    search: search || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });
  const deleteMutation = useDeleteQrCode();
  const bulkDeleteMutation = useBulkDeleteQrCodes();

  const invalidateQr = () => {
    qc.invalidateQueries({ queryKey: ["/api/qr-codes"] });
    qc.invalidateQueries({ queryKey: ["/api/qr-codes/stats"] });
    setSelectedIds(new Set());
  };

  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  const handleDelete = (id: number) => {
    setConfirmDelete(id);
  };

  const doDelete = () => {
    if (confirmDelete == null) return;
    deleteMutation.mutate({ id: confirmDelete }, {
      onSuccess: () => { toast.success("QR code deleted"); setConfirmDelete(null); invalidateQr(); },
      onError: () => { toast.error("Failed to delete"); setConfirmDelete(null); },
    });
  };

  const exportCsv = () => {
    if (!data?.data?.length) return;
    const headers = ["ID", "Merchant", "Order ID", "Amount", "Expiry Time", "Status", "Merchant Reference", "Created At"];
    const rows = data.data.map(q => [
      String(q.id),
      q.merchantName ?? "",
      q.orderId ?? "",
      q.amount ?? "",
      q.expiresAt ? format(new Date(q.expiresAt as string), "yyyy-MM-dd HH:mm") : "",
      q.status,
      (q as any).merchantReference ?? "",
      q.createdAt,
    ]);
    const csv = [headers, ...rows].map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `qr-codes-${format(new Date(), "yyyy-MM-dd")}.csv`;
    a.click();
  };

  const clearAll = () => { setSearch(""); setMerchantName(""); setDateFrom(""); setDateTo(""); setPage(1); setSelectedIds(new Set()); };

  const rowIds = (data?.data ?? []).map(r => r.id as number);
  const allSelected = rowIds.length > 0 && rowIds.every(id => selectedIds.has(id));
  const someSelected = rowIds.some(id => selectedIds.has(id));
  const selectedCount = selectedIds.size;

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(prev => {
        const next = new Set(prev);
        rowIds.forEach(id => next.delete(id));
        return next;
      });
    } else {
      setSelectedIds(prev => {
        const next = new Set(prev);
        rowIds.forEach(id => next.add(id));
        return next;
      });
    }
  };

  const toggleSelect = (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const openBulkDeleteSelected = () => {
    const ids = Array.from(selectedIds);
    setBulkConfirm({ ids, count: ids.length, label: `${ids.length} selected QR ${ids.length === 1 ? "code" : "codes"}` });
  };

  const openBulkDeleteByStatus = (statusFilter: string) => {
    const count = statusFilter === "expired" ? (stats?.expired ?? 0) : (stats?.used ?? 0);
    const merchantSuffix = merchantName ? ` for "${merchantName}"` : " across all merchants";
    const label = `all ${statusFilter} QR codes${merchantSuffix}`;
    setBulkConfirm({ statusFilter, count, label });
  };

  const executeBulkDelete = () => {
    if (!bulkConfirm) return;
    const payload = bulkConfirm.ids
      ? { ids: bulkConfirm.ids }
      : { status: bulkConfirm.statusFilter as "expired" | "used" };

    bulkDeleteMutation.mutate({ data: payload }, {
      onSuccess: (res) => {
        toast.success(`${res.deleted} QR ${res.deleted === 1 ? "code" : "codes"} deleted`);
        setBulkConfirm(null);
        invalidateQr();
      },
      onError: () => {
        toast.error("Bulk delete failed");
        setBulkConfirm(null);
      },
    });
  };

  const showDeleteAllExpired = status === "expired" && (stats?.expired ?? 0) > 0;
  const showDeleteAllUsed = status === "used" && (stats?.used ?? 0) > 0;

  const toggleExpand = (id: number) => setExpandedId(prev => prev === id ? null : id);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">QR Management</h1>
          <p className="text-muted-foreground mt-1">Monitor all dynamic QR codes across merchants · refreshed {format(lastRefreshed, "HH:mm:ss")}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleRefresh} disabled={isRefreshing}>
            <RefreshCw className={`w-4 h-4 mr-1 ${isRefreshing ? "animate-spin" : ""}`} /> Refresh
          </Button>
          <ExportCsvButton onExport={exportCsv} disabled={!data?.data?.length} />
        </div>
      </div>

      {/* Stats — clickable to filter */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: "Total", value: stats?.total ?? 0, filter: "all", color: "text-primary", bg: "bg-primary/10", ring: "ring-primary/40" },
          { label: "Active", value: stats?.active ?? 0, filter: "active", color: "text-emerald-400", bg: "bg-emerald-500/10", ring: "ring-emerald-500/40" },
          { label: "Expired", value: stats?.expired ?? 0, filter: "expired", color: "text-rose-400", bg: "bg-rose-500/10", ring: "ring-rose-500/40" },
          { label: "Used", value: stats?.used ?? 0, filter: "used", color: "text-blue-400", bg: "bg-blue-500/10", ring: "ring-blue-500/40" },
        ].map(stat => {
          const isActive = status === stat.filter;
          return (
            <button
              key={stat.label}
              type="button"
              onClick={() => { setStatus(stat.filter); setPage(1); setSelectedIds(new Set()); }}
              className={`text-left rounded-xl border bg-card transition-all hover:ring-2 focus-visible:outline-none focus-visible:ring-2 ${isActive ? `ring-2 ${stat.ring}` : "hover:ring-border"}`}
            >
              <div className="px-5 pt-5 pb-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">{stat.label}</p>
                    <p className={`text-2xl font-bold mt-1 ${stat.color}`}>{stat.value}</p>
                  </div>
                  <div className={`w-10 h-10 ${stat.bg} rounded-lg flex items-center justify-center`}>
                    <QrCode className={`w-5 h-5 ${stat.color}`} />
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row gap-3 flex-wrap">
              <div className="relative flex-1 min-w-[160px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input className="pl-9" placeholder="Search by order ID or reference..." value={search}
                  onChange={e => { setSearch(e.target.value); setPage(1); }} />
              </div>
              <div className="relative min-w-[170px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input className="pl-9 pr-8" placeholder="Filter by merchant name..." value={merchantName}
                  onChange={e => { setMerchantName(e.target.value); setPage(1); }} />
                {merchantName && (
                  <button className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    onClick={() => { setMerchantName(""); setPage(1); }}>
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <Select value={status} onValueChange={v => { setStatus(v); setPage(1); setSelectedIds(new Set()); }}>
                <SelectTrigger className="w-[140px]"><SelectValue placeholder="All Status" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="expired">Expired</SelectItem>
                  <SelectItem value="used">Used</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center flex-wrap">
              <div className="flex items-center gap-2 flex-1">
                <span className="text-xs text-muted-foreground whitespace-nowrap">Date range:</span>
                <Input type="date" className="h-9 text-sm" value={dateFrom}
                  onChange={e => { setDateFrom(e.target.value); setPage(1); }} />
                <span className="text-xs text-muted-foreground">to</span>
                <Input type="date" className="h-9 text-sm" value={dateTo}
                  onChange={e => { setDateTo(e.target.value); setPage(1); }} />
                {(dateFrom || dateTo || search || merchantName) && (
                  <Button variant="ghost" size="sm" className="h-8 px-2 shrink-0 text-xs" onClick={clearAll}>
                    <X className="w-3 h-3 mr-1" />Clear all
                  </Button>
                )}
              </div>

              {/* Bulk action buttons */}
              {selectedCount > 0 && (
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={openBulkDeleteSelected}
                  className="shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                  Delete selected ({selectedCount})
                </Button>
              )}
              {showDeleteAllExpired && selectedCount === 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openBulkDeleteByStatus("expired")}
                  className="shrink-0 border-rose-500/40 text-rose-400 hover:bg-rose-500/10 hover:text-rose-300"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                  Delete all expired ({stats?.expired})
                </Button>
              )}
              {showDeleteAllUsed && selectedCount === 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openBulkDeleteByStatus("used")}
                  className="shrink-0 border-blue-500/40 text-blue-400 hover:bg-blue-500/10 hover:text-blue-300"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                  Delete all used ({stats?.used})
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {/* Mobile zero-horizontal-scroll cards (< md) */}
          <div className="md:hidden divide-y divide-border/50">
            {!isLoading && rowIds.length > 0 && (
              <div className="flex items-center justify-between px-4 py-2.5 bg-muted/20 text-xs text-muted-foreground">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <Checkbox
                    checked={allSelected}
                    data-state={someSelected && !allSelected ? "indeterminate" : undefined}
                    onCheckedChange={toggleSelectAll}
                    aria-label="Select all"
                  />
                  <span>Select all ({rowIds.length})</span>
                </label>
                <span>Tap a card to inspect QR</span>
              </div>
            )}
            {isLoading ? (
              <div className="p-3 space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="rounded-lg border border-border/50 p-3 space-y-2">
                    <div className="h-4 w-2/3 bg-muted/50 rounded animate-pulse" />
                    <div className="h-3 w-1/2 bg-muted/50 rounded animate-pulse" />
                    <div className="h-3 w-3/4 bg-muted/50 rounded animate-pulse" />
                  </div>
                ))}
              </div>
            ) : !data?.data?.length ? (
              <div className="text-center text-muted-foreground py-12 px-4">
                <QrCode className="w-8 h-8 mx-auto mb-2 opacity-30" />
                <p className="text-sm">No QR codes found</p>
              </div>
            ) : (data.data as AdminQrRow[]).map(qr => {
              const isExpiredTime = qr.expiresAt ? new Date(qr.expiresAt as string) < new Date() : false;
              const isExpanded = expandedId === qr.id;
              const isChecked = selectedIds.has(qr.id);
              return (
                <div
                  key={qr.id}
                  className={`p-4 pr-5 transition-colors ${isChecked ? "bg-primary/5" : ""}`}
                >
                  <div
                    className="flex items-start gap-3 cursor-pointer"
                    onClick={() => toggleExpand(qr.id)}
                  >
                    <div className="pt-0.5 shrink-0" onClick={e => toggleSelect(qr.id, e)}>
                      <Checkbox
                        checked={isChecked}
                        onCheckedChange={() => {}}
                        aria-label={`Select QR code ${qr.id}`}
                      />
                    </div>
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-xs text-muted-foreground">#{qr.id}</span>
                            <span className="text-sm font-semibold truncate">{qr.merchantName ?? "—"}</span>
                          </div>
                          {qr.orderId && (
                            <p className="font-mono text-xs text-muted-foreground truncate mt-0.5">
                              Order: {qr.orderId}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {statusBadge(qr.status)}
                          {qr.ekqrOrderId && (
                            <Badge className="text-[11px] bg-teal-500/15 text-teal-400 border-teal-500/20 py-0 px-1.5">UPI</Badge>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                        <div>
                          <span className="text-muted-foreground">Amount: </span>
                          <span className="font-mono font-medium">
                            {qr.amount ? `₹${parseFloat(qr.amount).toLocaleString("en-IN")}` : "Open"}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-muted-foreground">Expires: </span>
                          {qr.expiresAt ? (
                            <span className={isExpiredTime ? "text-rose-400" : "text-amber-400"}>
                              {format(new Date(qr.expiresAt as string), "MMM d, HH:mm")}
                            </span>
                          ) : <span className="text-muted-foreground">Never</span>}
                        </div>
                        <div className="col-span-2 flex items-center justify-between text-muted-foreground pt-0.5">
                          <span>Created {format(new Date(qr.createdAt), "MMM d, yyyy HH:mm")}</span>
                          <span className="inline-flex items-center gap-1 text-primary font-medium">
                            {isExpanded ? (
                              <>Hide QR <ChevronDown className="w-3.5 h-3.5" /></>
                            ) : (
                              <>Inspect <ChevronRight className="w-3.5 h-3.5" /></>
                            )}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0" onClick={e => e.stopPropagation()}>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-rose-500 hover:text-rose-400"
                        onClick={() => handleDelete(qr.id)}
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                  {isExpanded && (
                    <div className="mt-3 pt-3 border-t border-border/50">
                      <AdminQrDetailsBody qr={qr} compact />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop table (>= md) */}
          <div className="hidden md:block overflow-x-auto">
            <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8"></TableHead>
                <TableHead className="w-8 pl-4">
                  <Checkbox
                    checked={allSelected}
                    data-state={someSelected && !allSelected ? "indeterminate" : undefined}
                    onCheckedChange={toggleSelectAll}
                    aria-label="Select all"
                    disabled={rowIds.length === 0}
                  />
                </TableHead>
                <TableHead>ID</TableHead>
                <TableHead>Merchant</TableHead>
                <TableHead>Order ID</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Expiry Time</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Merchant Reference</TableHead>
                <TableHead>Created At</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 11 }).map((_, j) => (
                      <TableCell key={j}><div className="h-4 bg-muted/50 rounded animate-pulse" /></TableCell>
                    ))}
                  </TableRow>
                ))
              ) : !data?.data?.length ? (
                <TableRow>
                  <TableCell colSpan={11} className="text-center text-muted-foreground py-14">
                    <QrCode className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <p className="text-sm">No QR codes found</p>
                  </TableCell>
                </TableRow>
              ) : (data.data as AdminQrRow[]).flatMap(qr => {
                const isExpiredTime = qr.expiresAt ? new Date(qr.expiresAt as string) < new Date() : false;
                const isExpanded = expandedId === qr.id;
                const isChecked = selectedIds.has(qr.id);
                return [
                  <TableRow
                    key={qr.id}
                    className={`cursor-pointer hover:bg-muted/30 ${isChecked ? "bg-muted/20" : ""}`}
                    onClick={() => toggleExpand(qr.id)}
                  >
                    <TableCell className="pl-3 pr-0">
                      {isExpanded
                        ? <ChevronDown className="w-4 h-4 text-muted-foreground" />
                        : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                    </TableCell>
                    <TableCell className="pl-4 pr-0" onClick={e => toggleSelect(qr.id, e)}>
                      <Checkbox
                        checked={isChecked}
                        onCheckedChange={() => {}}
                        aria-label={`Select QR code ${qr.id}`}
                      />
                    </TableCell>
                    <TableCell className="font-mono text-xs">#{qr.id}</TableCell>
                    <TableCell className="text-sm font-medium">{qr.merchantName ?? "—"}</TableCell>
                    <TableCell className="font-mono text-xs">{qr.orderId ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="font-mono text-sm">
                      {qr.amount ? `₹${parseFloat(qr.amount).toLocaleString("en-IN")}` : <span className="text-muted-foreground text-xs">Open</span>}
                    </TableCell>
                    <TableCell className="text-xs">
                      {qr.expiresAt ? (
                        <span className={isExpiredTime ? "text-rose-400" : "text-amber-400"}>
                          {format(new Date(qr.expiresAt as string), "MMM d, HH:mm")}
                        </span>
                      ) : <span className="text-muted-foreground">Never</span>}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {statusBadge(qr.status)}
                        {qr.ekqrOrderId && (
                          <Badge className="text-xs bg-teal-500/15 text-teal-400 border-teal-500/20 hover:bg-teal-500/20 py-0 px-1.5">UPI</Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {(qr as any).merchantReference ?? "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {format(new Date(qr.createdAt), "MMM d, yyyy HH:mm")}
                    </TableCell>
                    <TableCell className="text-right" onClick={e => e.stopPropagation()}>
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-500 hover:text-rose-400"
                        onClick={() => handleDelete(qr.id)} title="Delete">
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>,
                  ...(isExpanded ? [<AdminInlineQrRow key={`detail-${qr.id}`} qr={qr} />] : []),
                ];
              })}
            </TableBody>
          </Table>
          </div>
        </CardContent>
      </Card>

      {data && data.total > 50 && (
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">{data.total} total</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>Previous</Button>
            <Button variant="outline" size="sm" onClick={() => setPage(p => p + 1)} disabled={page * 50 >= data.total}>Next</Button>
          </div>
        </div>
      )}

      {/* Bulk delete confirmation dialog */}
      {bulkConfirm && (
        <BulkConfirmDialog
          count={bulkConfirm.count}
          label={bulkConfirm.label}
          onConfirm={executeBulkDelete}
          onCancel={() => setBulkConfirm(null)}
          isPending={bulkDeleteMutation.isPending}
        />
      )}

      <RasoConfirmModal
        open={confirmDelete != null}
        onOpenChange={v => { if (!v) setConfirmDelete(null); }}
        variant="destructive"
        title="Delete QR Code"
        description="This QR code will be permanently deleted. Existing scan links will stop working."
        confirmLabel="Delete"
        onConfirm={doDelete}
        loading={deleteMutation.isPending}
      />
    </div>
  );
}
