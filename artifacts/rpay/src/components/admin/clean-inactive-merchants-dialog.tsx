import { useState } from "react";
import { getToken } from "@/lib/auth";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";

interface DryRunResponse {
  dryRun: boolean;
  kept: Array<{ id: number; businessName: string; email: string; status: string }>;
  toArchive: Array<{ id: number; businessName: string; email: string; status: string; isDemo: boolean }>;
  alreadySuspendedCount: number;
  skippedWithBalance: Array<{ id: number; businessName: string; email: string; balance: number; availableBalance: number; holdBalance: number }>;
}

export function CleanInactiveMerchantsDialog({
  open,
  onOpenChange,
  defaultKeepIds = [4],
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultKeepIds?: number[];
  onSuccess: () => void;
}) {
  const [keepInput, setKeepInput] = useState(defaultKeepIds.join(", "));
  const [preview, setPreview] = useState<DryRunResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [executing, setExecuting] = useState(false);

  const parseKeepIds = () =>
    keepInput
      .split(/[\s,]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);

  const runDryRun = async () => {
    const keepMerchantIds = parseKeepIds();
    if (keepMerchantIds.length === 0) {
      toast.error("Enter at least one active Merchant ID to keep (e.g. 4)");
      return;
    }
    setLoadingPreview(true);
    try {
      const token = getToken();
      const resp = await fetch("/api/merchants/bulk-cleanup-inactive", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ keepMerchantIds, dryRun: true }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        toast.error(data?.error ?? "Failed to run cleanup preview");
        return;
      }
      setPreview(data as DryRunResponse);
    } catch {
      toast.error("Failed to preview merchant cleanup");
    } finally {
      setLoadingPreview(false);
    }
  };

  const executeCleanup = async () => {
    const keepMerchantIds = parseKeepIds();
    if (keepMerchantIds.length === 0) return;
    setExecuting(true);
    try {
      const token = getToken();
      const resp = await fetch("/api/merchants/bulk-cleanup-inactive", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          keepMerchantIds,
          dryRun: false,
          confirm: "CLEAN_INACTIVE_MERCHANTS",
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        toast.error(data?.error ?? "Cleanup failed");
        return;
      }
      toast.success(`Cleaned ${data.archivedCount ?? 0} dummy/inactive merchants (kept ${keepMerchantIds.length} active).`);
      setPreview(null);
      onOpenChange(false);
      onSuccess();
    } catch {
      toast.error("Cleanup request failed");
    } finally {
      setExecuting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) setPreview(null);
        onOpenChange(v);
      }}
    >
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-400" />
            Clean Dummy &amp; Inactive Merchants
          </DialogTitle>
          <DialogDescription>
            Safely archives zero-balance dummy/test/dormant merchants and permanently disables seeded demo accounts while keeping your active merchant(s) and all financial audit history intact.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="keep-merchant-ids">Active Merchant ID(s) to Keep</Label>
            <div className="flex gap-2">
              <Input
                id="keep-merchant-ids"
                className="font-mono"
                placeholder="e.g. 4"
                value={keepInput}
                onChange={(e) => {
                  setKeepInput(e.target.value);
                  setPreview(null);
                }}
              />
              <Button type="button" variant="outline" onClick={runDryRun} disabled={loadingPreview}>
                {loadingPreview ? <Loader2 className="w-4 h-4 animate-spin" /> : "Preview"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Comma-separated IDs (default: <span className="font-mono text-foreground">#4</span> — Rudraraj Enterprises). Any non-demo account with wallet balance &gt; ₹0 is automatically protected.
            </p>
          </div>

          {preview && (
            <div className="space-y-3 rounded-lg border border-border/60 bg-muted/20 p-3 text-xs">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-md bg-emerald-500/10 border border-emerald-500/25 p-2">
                  <p className="text-lg font-bold text-emerald-400">{preview.kept.length}</p>
                  <p className="text-[11px] text-muted-foreground">Kept Active</p>
                </div>
                <div className="rounded-md bg-amber-500/10 border border-amber-500/25 p-2">
                  <p className="text-lg font-bold text-amber-400">{preview.toArchive.length}</p>
                  <p className="text-[11px] text-muted-foreground">Will Archive</p>
                </div>
                <div className="rounded-md bg-sky-500/10 border border-sky-500/25 p-2">
                  <p className="text-lg font-bold text-sky-400">{preview.skippedWithBalance.length}</p>
                  <p className="text-[11px] text-muted-foreground">Protected (&gt;₹0)</p>
                </div>
              </div>

              {preview.kept.length > 0 && (
                <div>
                  <p className="font-semibold text-emerald-400 flex items-center gap-1 mb-1">
                    <ShieldCheck className="w-3.5 h-3.5" /> Keeping Active:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {preview.kept.map((m) => (
                      <Badge key={m.id} variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-[11px]">
                        #{m.id} {m.businessName}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {preview.toArchive.length > 0 ? (
                <div>
                  <p className="font-semibold text-amber-400 mb-1">
                    Accounts to Archive / Disable ({preview.toArchive.length}):
                  </p>
                  <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                    {preview.toArchive.map((m) => (
                      <div key={m.id} className="flex items-center justify-between gap-2 text-[11px] py-0.5 border-b border-border/30 last:border-0">
                        <span className="truncate">
                          <span className="font-mono text-muted-foreground mr-1">#{m.id}</span>
                          {m.businessName} ({m.email})
                        </span>
                        {m.isDemo && (
                          <Badge variant="outline" className="text-[10px] py-0 px-1 border-rose-500/30 text-rose-400 shrink-0">
                            Demo
                          </Badge>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Already clean — no dummy/inactive merchants left to archive!
                </p>
              )}

              {preview.skippedWithBalance.length > 0 && (
                <div className="rounded-md border border-sky-500/30 bg-sky-500/10 p-2 text-sky-300 space-y-1">
                  <p className="font-semibold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Skipped (Non-Zero Balance Protected):
                  </p>
                  {preview.skippedWithBalance.map((m) => (
                    <p key={m.id} className="text-[11px]">
                      #{m.id} {m.businessName} — ₹{Math.max(m.balance, m.availableBalance + m.holdBalance).toLocaleString("en-IN")}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={executing}>
            Cancel
          </Button>
          {preview && preview.toArchive.length > 0 && (
            <Button variant="destructive" onClick={executeCleanup} disabled={executing} className="gap-1.5">
              {executing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              Archive {preview.toArchive.length} Dummy Accounts
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
