import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  ArrowRightLeft,
  ShieldCheck,
  Send,
  Lock,
  CheckCircle2,
  RotateCcw,
  AlertTriangle,
  Search,
  RefreshCw,
  ArrowUpRight,
  ArrowDownLeft,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { getToken } from "@/lib/auth";

type RecipientOption = {
  id: number;
  businessName: string;
  contactName: string;
  maskedEmail: string | null;
};

type P2pSummary = {
  availableBalance: number;
  holdBalance: number;
  totalSentVolume: number;
  totalReceivedVolume: number;
  activeEscrowOutVolume: number;
  activeEscrowInVolume: number;
  activeEscrowCount: number;
  disputedCount: number;
  totalCount: number;
};

type P2pTransfer = {
  id: number;
  referenceCode: string;
  mode: "instant" | "escrow";
  senderMerchantId: number;
  senderBusinessName: string;
  recipientMerchantId: number;
  recipientBusinessName: string;
  direction: "sent" | "received" | null;
  amount: number;
  feeAmount: number;
  netAmount: number;
  currency: string;
  status: "completed" | "held" | "released" | "refunded" | "disputed";
  note: string | null;
  releaseCondition: string | null;
  disputeReason: string | null;
  resolutionNote: string | null;
  expiresAt: string | null;
  settledAt: string | null;
  createdAt: string;
};

function fmtInr(v: number): string {
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function renderStatusBadge(status: P2pTransfer["status"]) {
  if (status === "completed") return <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/25">Completed</Badge>;
  if (status === "released") return <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/25">Released</Badge>;
  if (status === "held") return <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/25">In Escrow</Badge>;
  if (status === "disputed") return <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/25">Disputed</Badge>;
  return <Badge className="bg-sky-500/15 text-sky-400 border-sky-500/25">Refunded</Badge>;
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

export default function MerchantP2pEscrowPage() {
  const [summary, setSummary] = useState<P2pSummary | null>(null);
  const [transfers, setTransfers] = useState<P2pTransfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [directionFilter, setDirectionFilter] = useState("all");

  // New transfer / escrow dialog
  const [showCreate, setShowCreate] = useState(false);
  const [mode, setMode] = useState<"instant" | "escrow">("instant");
  const [recipientQuery, setRecipientQuery] = useState("");
  const [recipients, setRecipients] = useState<RecipientOption[]>([]);
  const [selectedRecipient, setSelectedRecipient] = useState<RecipientOption | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [releaseCondition, setReleaseCondition] = useState("");
  const [expiresInHours, setExpiresInHours] = useState("72");
  const [submitting, setSubmitting] = useState(false);

  // Action modals
  const [detailRow, setDetailRow] = useState<P2pTransfer | null>(null);
  const [disputeRow, setDisputeRow] = useState<P2pTransfer | null>(null);
  const [disputeReason, setDisputeReason] = useState("");
  const [actionBusy, setActionBusy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== "all") qs.set("status", statusFilter);
      if (directionFilter !== "all") qs.set("direction", directionFilter);
      const [sumData, listData] = await Promise.all([
        apiFetch<P2pSummary>("/api/p2p-escrow/summary"),
        apiFetch<{ transfers: P2pTransfer[] }>(`/api/p2p-escrow/transfers?${qs.toString()}`),
      ]);
      setSummary(sumData);
      setTransfers(listData.transfers ?? []);
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to load P2P & Escrow data");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, directionFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!showCreate) return;
    let active = true;
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch<{ recipients: RecipientOption[] }>(
          `/api/p2p-escrow/recipients?q=${encodeURIComponent(recipientQuery.trim())}`,
        );
        if (active) setRecipients(res.recipients ?? []);
      } catch {
        if (active) setRecipients([]);
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [showCreate, recipientQuery]);

  async function handleCreate() {
    if (!selectedRecipient) {
      toast.error("Select a verified merchant recipient");
      return;
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt < 1) {
      toast.error("Enter a valid amount (minimum ₹1)");
      return;
    }
    setSubmitting(true);
    try {
      const idemKey = `p2p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await apiFetch<{ transfer: P2pTransfer }>("/api/p2p-escrow/transfers", {
        method: "POST",
        body: JSON.stringify({
          mode,
          recipientMerchantId: selectedRecipient.id,
          amount: amt,
          note: note.trim() || undefined,
          releaseCondition: mode === "escrow" ? releaseCondition.trim() || undefined : undefined,
          expiresInHours: mode === "escrow" && expiresInHours ? Number(expiresInHours) : undefined,
          idempotencyKey: idemKey,
        }),
      });
      toast.success(
        mode === "instant"
          ? `Instant P2P ${res.transfer.referenceCode} sent!`
          : `Escrow ${res.transfer.referenceCode} locked safely!`,
      );
      setShowCreate(false);
      setSelectedRecipient(null);
      setRecipientQuery("");
      setAmount("");
      setNote("");
      setReleaseCondition("");
      await loadData();
    } catch (err: any) {
      toast.error(err?.message ?? "Transfer failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEscrowAction(row: P2pTransfer, action: "release" | "refund") {
    setActionBusy(true);
    try {
      await apiFetch(`/api/p2p-escrow/transfers/${row.id}/${action}`, { method: "POST", body: JSON.stringify({}) });
      toast.success(action === "release" ? "Escrow funds released to recipient" : "Escrow funds refunded to sender");
      setDetailRow(null);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message ?? `Failed to ${action} escrow`);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleSubmitDispute() {
    if (!disputeRow) return;
    if (disputeReason.trim().length < 5) {
      toast.error("Enter a clear dispute reason (min 5 characters)");
      return;
    }
    setActionBusy(true);
    try {
      await apiFetch(`/api/p2p-escrow/transfers/${disputeRow.id}/dispute`, {
        method: "POST",
        body: JSON.stringify({ reason: disputeReason.trim() }),
      });
      toast.success("Dispute raised — funds frozen pending Admin review");
      setDisputeRow(null);
      setDisputeReason("");
      setDetailRow(null);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to raise dispute");
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <ArrowRightLeft className="w-6 h-6 text-cyan-400" />
            P2P Transfers &amp; Escrow
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Instant 0%-fee merchant-to-merchant transfers and protected escrow holds backed by your RasoKart wallet.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadData} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setShowCreate(true)}>
            <Send className="w-4 h-4 mr-1.5" />
            New Transfer / Escrow
          </Button>
        </div>
      </div>

      {/* Clickable KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => { setStatusFilter("all"); setDirectionFilter("all"); }}
          className="text-left rounded-xl border border-border/60 bg-card p-4 hover:border-cyan-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Available Wallet</span>
            <Wallet className="w-4 h-4 text-cyan-400" />
          </div>
          <p className="text-xl font-bold mt-2 tabular-nums">{fmtInr(summary?.availableBalance ?? 0)}</p>
        </button>

        <button
          type="button"
          onClick={() => { setStatusFilter("held"); setDirectionFilter("all"); }}
          className="text-left rounded-xl border border-border/60 bg-card p-4 hover:border-amber-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>In Escrow Hold</span>
            <Lock className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-xl font-bold mt-2 tabular-nums text-amber-400">{fmtInr(summary?.activeEscrowOutVolume ?? 0)}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">{summary?.activeEscrowCount ?? 0} active holds</p>
        </button>

        <button
          type="button"
          onClick={() => { setStatusFilter("all"); setDirectionFilter("sent"); }}
          className="text-left rounded-xl border border-border/60 bg-card p-4 hover:border-sky-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Total Sent</span>
            <ArrowUpRight className="w-4 h-4 text-sky-400" />
          </div>
          <p className="text-xl font-bold mt-2 tabular-nums">{fmtInr(summary?.totalSentVolume ?? 0)}</p>
        </button>

        <button
          type="button"
          onClick={() => { setStatusFilter("all"); setDirectionFilter("received"); }}
          className="text-left rounded-xl border border-border/60 bg-card p-4 hover:border-emerald-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Total Received</span>
            <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-xl font-bold mt-2 tabular-nums text-emerald-400">{fmtInr(summary?.totalReceivedVolume ?? 0)}</p>
        </button>

        <button
          type="button"
          onClick={() => { setStatusFilter("disputed"); setDirectionFilter("all"); }}
          className="col-span-2 lg:col-span-1 text-left rounded-xl border border-border/60 bg-card p-4 hover:border-rose-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Open Disputes</span>
            <AlertTriangle className="w-4 h-4 text-rose-400" />
          </div>
          <p className="text-xl font-bold mt-2 tabular-nums text-rose-400">{summary?.disputedCount ?? 0}</p>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {(["all", "held", "completed", "released", "disputed", "refunded"] as const).map((st) => (
          <Button
            key={st}
            size="sm"
            variant={statusFilter === st ? "default" : "outline"}
            onClick={() => setStatusFilter(st)}
            className="capitalize"
          >
            {st === "held" ? "In Escrow" : st}
          </Button>
        ))}
      </div>

      {/* Zero-scroll responsive list */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Transfers &amp; Escrow Ledger</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <div className="py-10 text-center text-sm text-muted-foreground">Loading transfers…</div>
          ) : transfers.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <ShieldCheck className="w-10 h-10 text-muted-foreground/40 mx-auto" />
              <p className="text-sm font-medium">No P2P or Escrow transfers yet</p>
              <p className="text-xs text-muted-foreground">
                Send instant zero-fee float to verified RasoKart merchants or lock funds in protected escrow.
              </p>
            </div>
          ) : (
            transfers.map((row) => {
              const isSent = row.direction === "sent";
              const counterparty = isSent ? row.recipientBusinessName : row.senderBusinessName;
              return (
                <div
                  key={row.id}
                  onClick={() => setDetailRow(row)}
                  className="cursor-pointer rounded-xl border border-border/60 bg-muted/15 hover:bg-muted/35 p-4 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-cyan-400">{row.referenceCode}</span>
                      <Badge variant="outline" className="text-[11px] uppercase">
                        {row.mode === "escrow" ? "Escrow" : "Instant P2P"}
                      </Badge>
                      {renderStatusBadge(row.status)}
                    </div>
                    <p className="text-sm font-semibold truncate">
                      {isSent ? `To ${counterparty}` : `From ${counterparty}`}
                    </p>
                    {row.note && <p className="text-xs text-muted-foreground truncate">{row.note}</p>}
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                    <p className={`text-base font-bold tabular-nums ${isSent ? "text-foreground" : "text-emerald-400"}`}>
                      {isSent ? "-" : "+"}{fmtInr(row.amount)}
                    </p>
                    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      {row.mode === "escrow" && row.status === "held" && isSent && (
                        <Button size="sm" className="h-7 text-xs" onClick={() => handleEscrowAction(row, "release")} disabled={actionBusy}>
                          <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                          Release
                        </Button>
                      )}
                      {row.mode === "escrow" && row.status === "held" && !isSent && (
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleEscrowAction(row, "refund")} disabled={actionBusy}>
                          <RotateCcw className="w-3.5 h-3.5 mr-1" />
                          Refund
                        </Button>
                      )}
                      {row.mode === "escrow" && row.status === "held" && (
                        <Button size="sm" variant="outline" className="h-7 text-xs text-rose-400 border-rose-500/30" onClick={() => setDisputeRow(row)}>
                          <AlertTriangle className="w-3.5 h-3.5 mr-1" />
                          Dispute
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {/* New Transfer / Escrow Modal */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New Merchant P2P Transfer / Escrow</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode("instant")}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  mode === "instant" ? "border-cyan-400 bg-cyan-500/10" : "border-border bg-muted/20"
                }`}
              >
                <p className="text-sm font-semibold">Instant P2P</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">0% fee · Instant ledger credit</p>
              </button>
              <button
                type="button"
                onClick={() => setMode("escrow")}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  mode === "escrow" ? "border-amber-400 bg-amber-500/10" : "border-border bg-muted/20"
                }`}
              >
                <p className="text-sm font-semibold">Protected Escrow</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">Locked hold until release/dispute</p>
              </button>
            </div>

            <div className="space-y-1.5">
              <Label>Recipient Verified Merchant</Label>
              <div className="relative">
                <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-2.5" />
                <Input
                  className="pl-9"
                  placeholder="Type merchant name, owner, email, or ID..."
                  value={recipientQuery}
                  onChange={(e) => { setRecipientQuery(e.target.value); setSelectedRecipient(null); }}
                />
              </div>
              {selectedRecipient ? (
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
                  <div>
                    <p className="font-semibold text-foreground">{selectedRecipient.businessName}</p>
                    <p className="text-muted-foreground">{selectedRecipient.contactName} · {selectedRecipient.maskedEmail}</p>
                  </div>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedRecipient(null)}>Change</Button>
                </div>
              ) : (
                <div className="max-h-36 overflow-y-auto rounded-lg border border-border/60 divide-y divide-border/40">
                  {recipients.length === 0 ? (
                    <p className="p-2.5 text-xs text-muted-foreground text-center">No matching approved merchants</p>
                  ) : (
                    recipients.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSelectedRecipient(r)}
                        className="w-full text-left px-3 py-2 hover:bg-muted/40 transition-colors flex items-center justify-between text-xs"
                      >
                        <div>
                          <p className="font-medium text-foreground">{r.businessName}</p>
                          <p className="text-muted-foreground">{r.contactName} · {r.maskedEmail}</p>
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground">#{r.id}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Amount (₹)</Label>
                <Input type="number" min="1" step="0.01" placeholder="e.g. 5000" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <p className="text-[11px] text-muted-foreground">Available: {fmtInr(summary?.availableBalance ?? 0)}</p>
              </div>
              {mode === "escrow" && (
                <div className="space-y-1.5">
                  <Label>Escrow Validity (Hours)</Label>
                  <Input type="number" min="1" max="720" value={expiresInHours} onChange={(e) => setExpiresInHours(e.target.value)} />
                </div>
              )}
            </div>

            {mode === "escrow" && (
              <div className="space-y-1.5">
                <Label>Release Condition (optional)</Label>
                <Input placeholder="e.g. Release after stock delivery & invoice verification" value={releaseCondition} onChange={(e) => setReleaseCondition(e.target.value)} />
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Reference Note (optional)</Label>
              <Input placeholder="e.g. Distributor float settlement" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button onClick={handleCreate} disabled={submitting}>
              {submitting ? "Processing..." : mode === "instant" ? "Send Instant P2P" : "Lock Escrow Funds"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Transfer Detail Modal */}
      {detailRow && (
        <Dialog open={true} onOpenChange={(o) => { if (!o) setDetailRow(null); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="font-mono text-base">{detailRow.referenceCode}</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Status</span>
                {renderStatusBadge(detailRow.status)}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Amount</span>
                <span className="font-bold tabular-nums">{fmtInr(detailRow.amount)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Sender</span>
                <span className="font-medium">{detailRow.senderBusinessName}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Recipient</span>
                <span className="font-medium">{detailRow.recipientBusinessName}</span>
              </div>
              {detailRow.releaseCondition && (
                <div className="rounded-lg bg-muted/30 p-2.5 text-xs">
                  <p className="text-muted-foreground mb-0.5">Release Condition</p>
                  <p>{detailRow.releaseCondition}</p>
                </div>
              )}
              {detailRow.disputeReason && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/20 p-2.5 text-xs text-rose-300">
                  <p className="font-semibold mb-0.5">Dispute Reason</p>
                  <p>{detailRow.disputeReason}</p>
                </div>
              )}
              {detailRow.resolutionNote && (
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 p-2.5 text-xs text-emerald-300">
                  <p className="font-semibold mb-0.5">Resolution</p>
                  <p>{detailRow.resolutionNote}</p>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDetailRow(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Dispute Modal */}
      {disputeRow && (
        <Dialog open={true} onOpenChange={(o) => { if (!o) { setDisputeRow(null); setDisputeReason(""); } }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Raise Escrow Dispute ({disputeRow.referenceCode})</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 py-1">
              <p className="text-xs text-muted-foreground">
                Raising a dispute freezes {fmtInr(disputeRow.amount)} in escrow until a RasoKart Admin reviews and settles it.
              </p>
              <Textarea
                rows={4}
                placeholder="Explain the issue clearly (e.g. goods not delivered, invoice mismatch)..."
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDisputeRow(null)}>Cancel</Button>
              <Button variant="destructive" onClick={handleSubmitDispute} disabled={actionBusy}>
                {actionBusy ? "Submitting..." : "Freeze & Raise Dispute"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
