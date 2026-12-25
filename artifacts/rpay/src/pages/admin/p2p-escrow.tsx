import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  ArrowRightLeft,
  Lock,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { getToken } from "@/lib/auth";

type AdminOverview = {
  totalTransfers: number;
  settledVolume: number;
  activeEscrowHeld: number;
  heldCount: number;
  disputedCount: number;
  releasedCount: number;
  refundedCount: number;
  instantCount: number;
};

type AdminTransfer = {
  id: number;
  referenceCode: string;
  mode: "instant" | "escrow";
  senderMerchantId: number;
  senderBusinessName: string;
  recipientMerchantId: number;
  recipientBusinessName: string;
  amount: number;
  netAmount: number;
  status: "completed" | "held" | "released" | "refunded" | "disputed";
  note: string | null;
  releaseCondition: string | null;
  disputeReason: string | null;
  resolutionNote: string | null;
  createdAt: string;
};

function fmtInr(v: number): string {
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const base = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
  const token = getToken();
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  return body as T;
}

export default function AdminP2pEscrowPage() {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [transfers, setTransfers] = useState<AdminTransfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [resolveRow, setResolveRow] = useState<AdminTransfer | null>(null);
  const [decision, setDecision] = useState<"release" | "refund">("release");
  const [resolutionNote, setResolutionNote] = useState("");
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== "all") qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      const [ov, list] = await Promise.all([
        apiFetch<AdminOverview>("/api/p2p-escrow/admin/overview"),
        apiFetch<{ transfers: AdminTransfer[] }>(`/api/p2p-escrow/admin/transfers?${qs.toString()}`),
      ]);
      setOverview(ov);
      setTransfers(list.transfers ?? []);
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to load P2P & Escrow overview");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleResolve() {
    if (!resolveRow) return;
    if (resolutionNote.trim().length < 5) {
      toast.error("Please enter a resolution note (at least 5 characters)");
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/api/p2p-escrow/admin/transfers/${resolveRow.id}/resolve`, {
        method: "POST",
        body: JSON.stringify({ decision, resolutionNote: resolutionNote.trim() }),
      });
      toast.success(`Escrow ${resolveRow.referenceCode} ${decision === "release" ? "released" : "refunded"}!`);
      setResolveRow(null);
      setResolutionNote("");
      await loadData();
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to resolve escrow");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <ArrowRightLeft className="w-6 h-6 text-cyan-400" />
            P2P &amp; Escrow Desk
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Monitor merchant-to-merchant transfers, active escrow holds, and settle disputed escrows with audit logs.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadData} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {/* Clickable KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setStatusFilter("held")}
          className="text-left rounded-xl border border-border/60 bg-card p-4 hover:border-amber-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Active Escrow Held</span>
            <Lock className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-xl font-bold mt-2 tabular-nums text-amber-400">{fmtInr(overview?.activeEscrowHeld ?? 0)}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">{overview?.heldCount ?? 0} held</p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("disputed")}
          className="text-left rounded-xl border border-border/60 bg-card p-4 hover:border-rose-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Open Disputes</span>
            <AlertTriangle className="w-4 h-4 text-rose-400" />
          </div>
          <p className="text-xl font-bold mt-2 tabular-nums text-rose-400">{overview?.disputedCount ?? 0}</p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("released")}
          className="text-left rounded-xl border border-border/60 bg-card p-4 hover:border-emerald-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Settled Volume</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-xl font-bold mt-2 tabular-nums text-emerald-400">{fmtInr(overview?.settledVolume ?? 0)}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">{overview?.releasedCount ?? 0} released · {overview?.instantCount ?? 0} instant</p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("refunded")}
          className="text-left rounded-xl border border-border/60 bg-card p-4 hover:border-sky-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Refunded Escrows</span>
            <RotateCcw className="w-4 h-4 text-sky-400" />
          </div>
          <p className="text-xl font-bold mt-2 tabular-nums">{overview?.refundedCount ?? 0}</p>
        </button>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(["disputed", "held", "released", "completed", "refunded", "all"] as const).map((st) => (
            <Button
              key={st}
              size="sm"
              variant={statusFilter === st ? "default" : "outline"}
              onClick={() => setStatusFilter(st)}
              className="capitalize"
            >
              {st}
            </Button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-2.5" />
          <Input className="pl-9" placeholder="Search ref or merchant..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Platform P2P &amp; Escrow Ledger</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <div className="py-10 text-center text-sm text-muted-foreground">Loading ledger…</div>
          ) : transfers.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <ShieldCheck className="w-10 h-10 text-muted-foreground/40 mx-auto" />
              <p className="text-sm text-muted-foreground">No P2P or Escrow records matching this filter.</p>
            </div>
          ) : (
            transfers.map((row) => (
              <div
                key={row.id}
                className="rounded-xl border border-border/60 bg-muted/15 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-cyan-400">{row.referenceCode}</span>
                    <Badge variant="outline" className="text-[11px] uppercase">{row.mode}</Badge>
                    <Badge className="capitalize">{row.status}</Badge>
                  </div>
                  <p className="text-sm font-medium truncate">
                    {row.senderBusinessName} → {row.recipientBusinessName}
                  </p>
                  {row.disputeReason && (
                    <p className="text-xs text-rose-400">Dispute: {row.disputeReason}</p>
                  )}
                  {row.resolutionNote && (
                    <p className="text-xs text-emerald-400">Resolution: {row.resolutionNote}</p>
                  )}
                </div>

                <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                  <span className="text-base font-bold tabular-nums">{fmtInr(row.amount)}</span>
                  {row.mode === "escrow" && (row.status === "held" || row.status === "disputed") && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setResolveRow(row);
                        setDecision("release");
                        setResolutionNote("");
                      }}
                    >
                      Resolve Escrow
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Admin Resolution Modal */}
      {resolveRow && (
        <Dialog open={true} onOpenChange={(o) => { if (!o) setResolveRow(null); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Resolve Escrow {resolveRow.referenceCode}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-1">
              <div className="rounded-lg bg-muted/30 p-3 text-xs space-y-1">
                <p><span className="text-muted-foreground">Sender:</span> {resolveRow.senderBusinessName}</p>
                <p><span className="text-muted-foreground">Recipient:</span> {resolveRow.recipientBusinessName}</p>
                <p><span className="text-muted-foreground">Locked Amount:</span> <span className="font-bold">{fmtInr(resolveRow.amount)}</span></p>
                {resolveRow.disputeReason && <p className="text-rose-400">Dispute: {resolveRow.disputeReason}</p>}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDecision("release")}
                  className={`rounded-lg border p-2.5 text-xs font-semibold ${
                    decision === "release" ? "border-emerald-400 bg-emerald-500/15 text-emerald-300" : "border-border"
                  }`}
                >
                  Release to Recipient
                </button>
                <button
                  type="button"
                  onClick={() => setDecision("refund")}
                  className={`rounded-lg border p-2.5 text-xs font-semibold ${
                    decision === "refund" ? "border-sky-400 bg-sky-500/15 text-sky-300" : "border-border"
                  }`}
                >
                  Refund to Sender
                </button>
              </div>

              <Textarea
                rows={3}
                placeholder="Mandatory audit resolution note..."
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setResolveRow(null)}>Cancel</Button>
              <Button onClick={handleResolve} disabled={busy}>
                {busy ? "Settling..." : decision === "release" ? "Confirm Release" : "Confirm Refund"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
