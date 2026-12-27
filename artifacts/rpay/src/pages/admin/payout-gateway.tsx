import { useState, useRef } from "react";
import {
  useGetCashfreePayoutConfig as useGetPayoutGatewayConfig,
  useUpdateCashfreePayoutConfig as useUpdatePayoutGatewayConfig,
  useListCashfreePayouts as useListPayouts,
  useCreateCashfreePayout as useCreatePayout,
  useBulkCreateCashfreePayouts as useBulkCreatePayouts,
  useRetryCashfreePayout as useRetryPayout,
  useSyncCashfreePayoutStatus as useSyncPayoutStatus,
  getGetCashfreePayoutConfigQueryKey as getPayoutGatewayConfigQueryKey,
  getListCashfreePayoutsQueryKey as getListPayoutsQueryKey,
  type CashfreePayoutRow as PayoutRow,
  type CashfreePayoutCsvRow as PayoutCsvRow,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { getToken } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDisableGatewayGuard } from "@/components/admin/disable-gateway-dialog";
import { CredentialHistoryDialog } from "@/components/admin/credential-history-dialog";
import { SmartPayoutAutofill, IfscStatusHint } from "@/components/payouts/smart-payout-autofill";
import { findRecentDuplicatePayout, type ParsedPayoutDetails } from "@/lib/payout-smart-parser";
import { toast } from "sonner";
import {
  Save, Eye, EyeOff, RefreshCw, Upload, Plus, RotateCcw, ChevronLeft, ChevronRight,
  Loader2, AlertCircle, CheckCircle2, Clock, XCircle, Banknote, Settings2, List, Copy,
  Shield, ShieldOff, ShieldAlert, Activity, Trash2,
} from "lucide-react";

const AUTH_HEADERS = { Authorization: `Bearer ${getToken()}` };
const PAGE_LIMIT = 25;

type Status = "PENDING" | "SUCCESS" | "FAILED" | "REVERSED";

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
    PENDING:  { label: "Pending",  cls: "bg-amber-500/15 text-amber-400 border-amber-500/30",  icon: <Clock className="w-3 h-3 mr-1" /> },
    SUCCESS:  { label: "Success",  cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30", icon: <CheckCircle2 className="w-3 h-3 mr-1" /> },
    FAILED:   { label: "Failed",   cls: "bg-red-500/15 text-red-400 border-red-500/30",        icon: <XCircle className="w-3 h-3 mr-1" /> },
    REVERSED: { label: "Reversed", cls: "bg-muted/50 text-muted-foreground border-border/50",  icon: <RotateCcw className="w-3 h-3 mr-1" /> },
  };
  const s = map[status] ?? { label: status, cls: "bg-muted/30 text-muted-foreground border-border/40", icon: null };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium border ${s.cls}`}>
      {s.icon}{s.label}
    </span>
  );
}

function EnvBadge({ env }: { env: string }) {
  return env === "live"
    ? <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-xs">Live</Badge>
    : <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 text-xs">Test / Sandbox</Badge>;
}

function fmt(iso: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

function fmtAmt(amount: string) {
  return `₹${parseFloat(amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
}

// ── CSV parser (no external lib) ──────────────────────────────────────────────
function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return { headers: [], rows: [] };
  const headers = lines[0]!.split(",").map(h => h.trim().replace(/^"|"$/g, "").toLowerCase());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const vals = line.split(",").map(v => v.trim().replace(/^"|"$/g, ""));
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => { obj[h] = vals[idx] ?? ""; });
    rows.push(obj);
  }
  return { headers, rows };
}

const REQUIRED_COLS = ["beneficiary_name", "amount"];
const ALL_COLS = ["beneficiary_name", "account_number", "ifsc", "upi_id", "amount", "remark"];

function validateCsvRow(row: Record<string, string>, idx: number): string | null {
  if (!row["beneficiary_name"]?.trim()) return `Row ${idx + 1}: missing beneficiary_name`;
  const amt = Number(row["amount"]);
  if (isNaN(amt) || amt <= 0) return `Row ${idx + 1}: invalid amount "${row["amount"]}"`;
  const hasBank = row["account_number"]?.trim() && row["ifsc"]?.trim();
  const hasUpi = !!row["upi_id"]?.trim();
  if (!hasBank && !hasUpi) return `Row ${idx + 1}: needs account_number+ifsc or upi_id`;
  return null;
}

// ── Global Auto Payout Card ────────────────────────────────────────────────────
function GlobalAutoPayoutCard() {
  const token = getToken();
  const HDRS = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  const [cfg, setCfg] = useState<{
    globalEnabled: boolean;
    globalPaused: boolean;
    defaultMaxSingleAmount: number;
    defaultDailyLimit: number;
    defaultMonthlyLimit: number;
    defaultAllowedModes: string[];
    defaultMinWalletBalance: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Editable state (null = unchanged)
  const [globalEnabled, setGlobalEnabled] = useState<boolean | null>(null);
  const [globalPaused, setGlobalPaused] = useState<boolean | null>(null);
  const [maxSingle, setMaxSingle] = useState("");
  const [dailyLimitG, setDailyLimitG] = useState("");
  const [monthlyLimitG, setMonthlyLimitG] = useState("");
  const [minBalance, setMinBalance] = useState("");
  const [allowedModes, setAllowedModes] = useState<string[] | null>(null);

  const MODES = ["IMPS", "NEFT", "RTGS", "UPI"];

  const load = async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/admin/payout-settings/auto-payout", { headers: HDRS });
      if (r.ok) { const d = await r.json(); setCfg(d); }
    } finally { setLoading(false); }
  };

  // Load on mount
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const [_mounted] = useState(() => { setTimeout(load, 0); return true; });

  const curEnabled = globalEnabled !== null ? globalEnabled : (cfg?.globalEnabled ?? false);
  const curPaused = globalPaused !== null ? globalPaused : (cfg?.globalPaused ?? false);
  const curModes = allowedModes !== null ? allowedModes : (cfg?.defaultAllowedModes ?? MODES);

  const toggleMode = (m: string) => {
    const base = curModes;
    setAllowedModes(base.includes(m) ? base.filter(x => x !== m) : [...base, m]);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const body: Record<string, unknown> = {};
      if (globalEnabled !== null) body["globalEnabled"] = globalEnabled;
      if (globalPaused !== null) body["globalPaused"] = globalPaused;
      if (maxSingle.trim()) body["defaultMaxSingleAmount"] = Number(maxSingle);
      if (dailyLimitG.trim()) body["defaultDailyLimit"] = Number(dailyLimitG);
      if (monthlyLimitG.trim()) body["defaultMonthlyLimit"] = Number(monthlyLimitG);
      if (minBalance.trim()) body["defaultMinWalletBalance"] = Number(minBalance);
      if (allowedModes !== null) body["defaultAllowedModes"] = allowedModes;
      if (Object.keys(body).length === 0) { toast.info("Nothing to save"); return; }
      const r = await fetch("/api/admin/payout-settings/auto-payout", { method: "PATCH", headers: HDRS, body: JSON.stringify(body) });
      if (!r.ok) { const e = await r.json().catch(() => ({})); toast.error((e as any).error ?? "Save failed"); return; }
      const d = await r.json();
      setCfg(d);
      setGlobalEnabled(null); setGlobalPaused(null);
      setMaxSingle(""); setDailyLimitG(""); setMonthlyLimitG(""); setMinBalance("");
      setAllowedModes(null);
      toast.success("Global auto-payout settings saved");
    } finally { setSaving(false); }
  };

  if (loading) return <div className="flex items-center justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;

  return (
    <Card className="border-border/50">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-medium flex items-center justify-between">
          <span className="flex items-center gap-2"><Shield className="w-4 h-4 text-primary" />Auto Payout Approval</span>
          {curEnabled && !curPaused && (
            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">Active</span>
          )}
          {curEnabled && curPaused && (
            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30">Paused</span>
          )}
          {!curEnabled && (
            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-muted/40 text-muted-foreground border border-border">OFF</span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-0 divide-y divide-border/30">
        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-sm font-medium">Auto Approval Enabled</p>
            <p className="text-xs text-muted-foreground">Eligible payouts are approved and dispatched automatically without admin action</p>
          </div>
          <Switch checked={curEnabled} onCheckedChange={v => setGlobalEnabled(v)} />
        </div>
        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-sm font-medium">Global Pause</p>
            <p className="text-xs text-muted-foreground">Temporarily stop all auto-approvals without disabling per-merchant settings</p>
          </div>
          <Switch checked={curPaused} onCheckedChange={v => setGlobalPaused(v)} disabled={!curEnabled} />
        </div>
        <div className="py-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Default Max Single Amount (₹)</Label>
            {cfg && <p className="text-xs text-muted-foreground">Current: ₹{cfg.defaultMaxSingleAmount.toLocaleString("en-IN")}</p>}
            <Input type="number" min="0" placeholder={`e.g. ${cfg?.defaultMaxSingleAmount ?? 100000}`} value={maxSingle} onChange={e => setMaxSingle(e.target.value)} className="text-sm" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Default Daily Limit (₹)</Label>
            {cfg && <p className="text-xs text-muted-foreground">Current: ₹{cfg.defaultDailyLimit.toLocaleString("en-IN")}</p>}
            <Input type="number" min="0" placeholder={`e.g. ${cfg?.defaultDailyLimit ?? 1000000}`} value={dailyLimitG} onChange={e => setDailyLimitG(e.target.value)} className="text-sm" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Default Monthly Limit (₹)</Label>
            {cfg && <p className="text-xs text-muted-foreground">Current: ₹{cfg.defaultMonthlyLimit.toLocaleString("en-IN")}</p>}
            <Input type="number" min="0" placeholder={`e.g. ${cfg?.defaultMonthlyLimit ?? 10000000}`} value={monthlyLimitG} onChange={e => setMonthlyLimitG(e.target.value)} className="text-sm" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Min Wallet Balance After Payout (₹)</Label>
            {cfg && <p className="text-xs text-muted-foreground">Current: ₹{cfg.defaultMinWalletBalance.toLocaleString("en-IN")}</p>}
            <Input type="number" min="0" placeholder={`e.g. ${cfg?.defaultMinWalletBalance ?? 0}`} value={minBalance} onChange={e => setMinBalance(e.target.value)} className="text-sm" />
          </div>
        </div>
        <div className="py-3 space-y-2">
          <Label className="text-xs">Default Allowed Payout Modes</Label>
          <div className="flex gap-2 flex-wrap">
            {MODES.map(m => (
              <button key={m} onClick={() => toggleMode(m)}
                className={`px-3 py-1 rounded text-xs font-medium border transition-colors ${curModes.includes(m) ? "bg-primary/20 text-primary border-primary/40" : "bg-muted/30 text-muted-foreground border-border hover:border-primary/30"}`}>
                {m}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Payouts using modes not in this list will not be auto-approved</p>
        </div>
        <div className="pt-3 flex justify-end">
          <Button size="sm" onClick={handleSave} disabled={saving} className="gap-2">
            {saving ? <><Loader2 className="w-4 h-4 animate-spin" />Saving…</> : <><Save className="w-4 h-4" />Save Auto Payout Settings</>}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ── Settings Tab ───────────────────────────────────────────────────────────────
function SettingsTab() {
  const qc = useQueryClient();
  const { data: config, isLoading } = useGetPayoutGatewayConfig({ request: { headers: AUTH_HEADERS } });

  // Credentials
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [fundsourceId, setFundsourceId] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");

  // Toggles / mode (null = use config value)
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [env, setEnv] = useState<"test" | "live" | null>(null);
  const [merchantEnabled, setMerchantEnabled] = useState<boolean | null>(null);
  const [bulkEnabled, setBulkEnabled] = useState<boolean | null>(null);
  const [adminApprovalRequired, setAdminApprovalRequired] = useState<boolean | null>(null);

  // Limits (null = use config value, unchanged)
  const [minLimit, setMinLimit] = useState("");
  const [maxLimit, setMaxLimit] = useState("");
  const [dailyLimit, setDailyLimit] = useState("");

  // UI state
  const [showId, setShowId] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [showFundsource, setShowFundsource] = useState(false);
  const [showWebhookSecret, setShowWebhookSecret] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; safeReason?: string } | null>(null);
  const [successOpen, setSuccessOpen] = useState(false);
  const [errorOpen, setErrorOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  // Clear webhook secret dialog
  const [clearWebhookDialogOpen, setClearWebhookDialogOpen] = useState(false);
  const [clearingWebhookSecret, setClearingWebhookSecret] = useState(false);

  // Check Transfer Status dialog
  const [transferStatusOpen, setTransferStatusOpen] = useState(false);
  const [transferIdInput, setTransferIdInput] = useState("");
  const [checkingTransfer, setCheckingTransfer] = useState(false);
  const [transferStatusResult, setTransferStatusResult] = useState<{ ok: boolean; message: string; status?: string; utr?: string } | null>(null);

  const { mutateAsync: updateConfig } = useUpdatePayoutGatewayConfig({
    request: { headers: AUTH_HEADERS },
    mutation: {},
  });

  const currentEnabled = enabled !== null ? enabled : (config?.enabled ?? false);
  const currentEnv: "test" | "live" = env !== null ? env : (config?.env ?? "test");
  const currentMerchantEnabled = merchantEnabled !== null ? merchantEnabled : (config?.merchantEnabled ?? true);
  const currentBulkEnabled = bulkEnabled !== null ? bulkEnabled : (config?.bulkEnabled ?? true);
  const currentAdminApproval = adminApprovalRequired !== null ? adminApprovalRequired : (config?.adminApprovalRequired ?? true);

  const missingCredentials = !isLoading && config && (!config.clientIdSet || !config.clientSecretSet);

  const { guardSave, dialog: disableGuardDialog } = useDisableGatewayGuard("cashfree-payout", undefined, {
    apiKeySet: config?.clientIdSet,
    apiSecretSet: config?.clientSecretSet,
    webhookSecretSet: config?.webhookSecretSet,
  });

  const WEBHOOK_URL = "https://rasokart.com/api/cashfree-payout/webhook";

  function validateLimits(): string | null {
    const min = minLimit.trim() ? parseFloat(minLimit) : null;
    const max = maxLimit.trim() ? parseFloat(maxLimit) : null;
    const daily = dailyLimit.trim() ? parseFloat(dailyLimit) : null;
    if (min !== null && (isNaN(min) || min < 0)) return "Min payout limit must be a positive number.";
    if (max !== null && (isNaN(max) || max < 0)) return "Max payout limit must be a positive number.";
    if (daily !== null && (isNaN(daily) || daily < 0)) return "Daily payout limit must be a positive number.";
    if (min !== null && max !== null && min > max) return "Min payout limit cannot exceed max payout limit.";
    return null;
  }

  async function doClearWebhookSecret() {
    setClearingWebhookSecret(true);
    try {
      await updateConfig({ data: { webhookSecret: "" } as any });
      qc.invalidateQueries({ queryKey: getPayoutGatewayConfigQueryKey() });
      setClearWebhookDialogOpen(false);
      toast.success("Webhook secret override removed. Payout Client Secret is now the active signing key.");
    } catch (err: any) {
      const msg = (err?.data as any)?.error ?? err?.message ?? "Failed to remove webhook secret override";
      toast.error(msg);
    } finally {
      setClearingWebhookSecret(false);
    }
  }

  async function doSave() {
    setSaving(true);
    setTestResult(null);
    try {
      const body: Record<string, unknown> = {
        enabled: currentEnabled,
        env: currentEnv,
        merchantEnabled: currentMerchantEnabled,
        bulkEnabled: currentBulkEnabled,
        adminApprovalRequired: currentAdminApproval,
      };
      if (clientId.trim()) body.clientId = clientId.trim();
      if (clientSecret.trim()) body.clientSecret = clientSecret.trim();
      if (fundsourceId !== "") body.fundsourceId = fundsourceId.trim();
      if (webhookSecret !== "") body.webhookSecret = webhookSecret.trim();
      if (minLimit.trim()) body.minLimit = parseFloat(minLimit);
      if (maxLimit.trim()) body.maxLimit = parseFloat(maxLimit);
      if (dailyLimit.trim()) body.dailyLimit = parseFloat(dailyLimit);

      await updateConfig({ data: body as any });
      qc.invalidateQueries({ queryKey: getPayoutGatewayConfigQueryKey() });

      setClientId("");
      setClientSecret("");
      setFundsourceId("");
      setWebhookSecret("");
      setMinLimit("");
      setMaxLimit("");
      setDailyLimit("");

      setSuccessOpen(true);
    } catch (err: any) {
      const msg = (err?.data as any)?.error ?? err?.message ?? "Failed to save settings";
      setErrorMsg(msg);
      setErrorOpen(true);
    } finally {
      setSaving(false);
    }
  }

  function handleSave() {
    const validationError = validateLimits();
    if (validationError) {
      setErrorMsg(validationError);
      setErrorOpen(true);
      return;
    }
    const willDisable = (config?.enabled ?? false) === true && currentEnabled === false;
    guardSave(willDisable, doSave);
  }

  async function handleTestCredentials() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/system-config/cashfree-payout/test-connection", {
        method: "POST",
        headers: { Authorization: AUTH_HEADERS.Authorization },
      });
      const data = await res.json();
      setTestResult(data);
      if (data.ok) toast.success(data.message);
      else toast.error(data.message ?? "Credential test failed");
    } catch {
      const msg = "Credential test failed — could not reach server";
      setTestResult({ ok: false, message: msg, safeReason: "provider_unreachable" });
      toast.error(msg);
    } finally {
      setTesting(false);
    }
  }

  async function handleCheckTransferStatus() {
    if (!transferIdInput.trim()) {
      setTransferStatusResult({ ok: false, message: "Transfer ID is required to check payout status." });
      return;
    }
    setCheckingTransfer(true);
    setTransferStatusResult(null);
    try {
      const res = await fetch("/api/system-config/cashfree-payout/check-transfer-status", {
        method: "POST",
        headers: { Authorization: AUTH_HEADERS.Authorization, "Content-Type": "application/json" },
        body: JSON.stringify({ transferId: transferIdInput.trim() }),
      });
      const data = await res.json();
      setTransferStatusResult(data);
    } catch {
      setTransferStatusResult({ ok: false, message: "Could not reach server — try again." });
    } finally {
      setCheckingTransfer(false);
    }
  }

  return (
    <div className="space-y-6 max-w-2xl">
      {/* Success popup */}
      <Dialog open={successOpen} onOpenChange={setSuccessOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-emerald-400">
              <CheckCircle2 className="w-5 h-5" />
              Settings Saved
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Payout gateway settings have been saved successfully.
          </p>
          <DialogFooter>
            <Button onClick={() => setSuccessOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Error popup */}
      <Dialog open={errorOpen} onOpenChange={setErrorOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertCircle className="w-5 h-5" />
              Error
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{errorMsg}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setErrorOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Credential warning */}
      <div className="rounded-md bg-amber-500/10 border border-amber-500/30 p-3 flex gap-2.5">
        <AlertCircle className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
        <div className="text-xs text-amber-300 space-y-0.5">
          <p className="font-semibold text-amber-200">Payout credentials are separate from Payin (Payment Gateway) credentials</p>
          <p>Get the correct Payout Client ID and Secret from your Payout Provider Dashboard → Payout → Settings → API Keys.</p>
        </div>
      </div>

      {/* ── Section 1: Gateway status ── */}
      <Card className="border-border/50">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <Banknote className="w-4 h-4 text-muted-foreground" />
              Gateway Status
            </span>
            <CredentialHistoryDialog section="cashfree_payout" label="Payout Gateway" />
          </CardTitle>
          {config?.lastUpdatedByEmail && config?.lastUpdatedAt && (
            <p className="text-xs text-muted-foreground mt-1">
              Last changed by <span className="font-medium text-foreground">{config.lastUpdatedByEmail}</span> on {fmt(config.lastUpdatedAt)}
            </p>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Enabled */}
          <div className="flex items-center justify-between py-2 border-b border-border/30">
            <div>
              <p className="text-sm font-medium">Gateway Enabled</p>
              <p className="text-xs text-muted-foreground">Activate the payout gateway for fund disbursements</p>
            </div>
            <Switch checked={currentEnabled} onCheckedChange={v => setEnabled(v)} disabled={isLoading} />
          </div>

          {/* Environment */}
          <div className="flex items-center justify-between py-2 border-b border-border/30">
            <div>
              <p className="text-sm font-medium">Mode</p>
              <p className="text-xs text-muted-foreground">
                {currentEnv === "live" ? "Live — real bank transfers will be initiated" : "Sandbox — no real money moves"}
              </p>
            </div>
            <Select value={currentEnv} onValueChange={v => setEnv(v as "test" | "live")} disabled={isLoading}>
              <SelectTrigger className="w-36 h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="test" className="text-xs">Sandbox / Test</SelectItem>
                <SelectItem value="live" className="text-xs">Live / Production</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Missing credentials warning */}
          {missingCredentials && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/30 p-2.5 flex gap-2 text-xs text-rose-300">
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>Payout Client ID and/or Secret not yet configured — payouts will fail until credentials are set.</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Section 2: Credentials ── */}
      <Card className="border-border/50">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">API Credentials</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Client ID */}
          <div className="space-y-1.5">
            <Label className="text-xs">Payout Client ID <span className="text-rose-400">*</span></Label>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {isLoading ? <span>Loading…</span> : config?.clientIdSet
                ? <><CheckCircle2 className="w-3 h-3 text-emerald-400" />Saved: <code className="font-mono text-foreground/80">{config.clientIdMasked}</code></>
                : <span className="text-rose-400">Not configured</span>}
            </div>
            <div className="relative">
              <Input type={showId ? "text" : "password"}
                placeholder={config?.clientIdSet ? "Enter new Payout Client ID to replace" : "Enter Payout Client ID"}
                value={clientId} onChange={e => setClientId(e.target.value)} className="pr-10 text-sm" />
              <button type="button" onClick={() => setShowId(p => !p)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                {showId ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Client Secret */}
          <div className="space-y-1.5">
            <Label className="text-xs">Payout Client Secret <span className="text-rose-400">*</span></Label>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {isLoading ? <span>Loading…</span> : config?.clientSecretSet
                ? <><CheckCircle2 className="w-3 h-3 text-emerald-400" />Secret is saved</>
                : <span className="text-rose-400">Not configured</span>}
            </div>
            <div className="relative">
              <Input type={showSecret ? "text" : "password"}
                placeholder={config?.clientSecretSet ? "Enter new secret to replace" : "Enter Payout Client Secret"}
                value={clientSecret} onChange={e => setClientSecret(e.target.value)} className="pr-10 text-sm" />
              <button type="button" onClick={() => setShowSecret(p => !p)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-xs text-muted-foreground">Leave blank to keep the existing secret.</p>
          </div>

          {/* Fundsource ID */}
          <div className="space-y-1.5">
            <Label className="text-xs">Fundsource ID <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {!isLoading && config?.fundsourceIdSet
                ? <><CheckCircle2 className="w-3 h-3 text-emerald-400" />Saved: <code className="font-mono text-foreground/80">{config.fundsourceIdMasked}</code></>
                : null}
            </div>
            <div className="relative">
              <Input type={showFundsource ? "text" : "password"}
                placeholder={config?.fundsourceIdSet ? "Enter new Fundsource ID to replace" : "Enter Fundsource ID (optional)"}
                value={fundsourceId} onChange={e => setFundsourceId(e.target.value)} className="pr-10 text-sm" />
              <button type="button" onClick={() => setShowFundsource(p => !p)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                {showFundsource ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Section 3: Webhook ── */}
      <Card className="border-border/50">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">Webhook Configuration</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Webhook URL (read-only display) */}
          <div className="space-y-1.5">
            <Label className="text-xs">Webhook URL <span className="text-muted-foreground font-normal">(configure this in your payout provider dashboard)</span></Label>
            <div className="flex items-center gap-2">
              <code className="flex-1 text-xs font-mono bg-muted/40 border border-border/40 rounded-md px-3 py-2 text-blue-300 truncate">
                {WEBHOOK_URL}
              </code>
              <Button size="sm" variant="ghost" className="h-8 w-8 p-0 shrink-0"
                onClick={() => { navigator.clipboard.writeText(WEBHOOK_URL); toast.success("Webhook URL copied"); }}>
                <Copy className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>

          {/* Webhook Secret */}
          <div className="space-y-1.5">
            <Label className="text-xs">Webhook Secret Override <span className="text-muted-foreground font-normal">(optional — overrides Payout Client Secret for HMAC verification)</span></Label>
            <div className="flex items-center justify-between gap-2 min-h-[20px]">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {!isLoading && (config?.webhookSecretSet
                  ? <><CheckCircle2 className="w-3 h-3 text-emerald-400" /><span>Secret override is saved</span></>
                  : <span className="text-amber-400/80">No webhook secret override configured — Payout Client Secret fallback active.</span>)}
              </div>
              {!isLoading && config?.webhookSecretSet && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
                  onClick={() => setClearWebhookDialogOpen(true)}
                >
                  <Trash2 className="w-3 h-3 mr-1" />
                  Clear override
                </Button>
              )}
            </div>
            <div className="relative">
              <Input type={showWebhookSecret ? "text" : "password"}
                placeholder={config?.webhookSecretSet ? "Enter new value to replace the existing override" : "Enter webhook secret override (optional)"}
                value={webhookSecret} onChange={e => setWebhookSecret(e.target.value)} className="pr-10 text-sm" />
              <button type="button" onClick={() => setShowWebhookSecret(p => !p)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                {showWebhookSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Section 4: Payout controls ── */}
      <Card className="border-border/50">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">Payout Controls</CardTitle>
        </CardHeader>
        <CardContent className="space-y-0 divide-y divide-border/30">
          {/* Merchant payout enabled */}
          <div className="flex items-center justify-between py-3">
            <div>
              <p className="text-sm font-medium">Merchant Payout Enabled</p>
              <p className="text-xs text-muted-foreground">Allow merchants to request payouts from their balance</p>
            </div>
            <Switch checked={currentMerchantEnabled} onCheckedChange={v => setMerchantEnabled(v)} disabled={isLoading} />
          </div>

          {/* Bulk payout enabled */}
          <div className="flex items-center justify-between py-3">
            <div>
              <p className="text-sm font-medium">Bulk Payout Enabled</p>
              <p className="text-xs text-muted-foreground">Allow bulk payout CSV uploads for batch disbursements</p>
            </div>
            <Switch checked={currentBulkEnabled} onCheckedChange={v => setBulkEnabled(v)} disabled={isLoading} />
          </div>

          {/* Admin approval required */}
          <div className="flex items-center justify-between py-3">
            <div>
              <p className="text-sm font-medium">Admin Approval Required</p>
              <p className="text-xs text-muted-foreground">Payouts must be approved by an admin before being dispatched</p>
            </div>
            <Switch checked={currentAdminApproval} onCheckedChange={v => setAdminApprovalRequired(v)} disabled={isLoading} />
          </div>
        </CardContent>
      </Card>

      {/* ── Section 5: Limits ── */}
      <Card className="border-border/50">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">Payout Limits (₹)</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Min Payout Limit</Label>
            {!isLoading && config && (
              <p className="text-xs text-muted-foreground">Current: ₹{config.minLimit.toLocaleString("en-IN")}</p>
            )}
            <Input type="number" min="0" placeholder={`e.g. ${config?.minLimit ?? 100}`}
              value={minLimit} onChange={e => setMinLimit(e.target.value)} className="text-sm" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Max Payout Limit</Label>
            {!isLoading && config && (
              <p className="text-xs text-muted-foreground">Current: ₹{config.maxLimit.toLocaleString("en-IN")}</p>
            )}
            <Input type="number" min="0" placeholder={`e.g. ${config?.maxLimit ?? 200000}`}
              value={maxLimit} onChange={e => setMaxLimit(e.target.value)} className="text-sm" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Daily Payout Limit</Label>
            {!isLoading && config && (
              <p className="text-xs text-muted-foreground">Current: ₹{config.dailyLimit.toLocaleString("en-IN")}</p>
            )}
            <Input type="number" min="0" placeholder={`e.g. ${config?.dailyLimit ?? 1000000}`}
              value={dailyLimit} onChange={e => setDailyLimit(e.target.value)} className="text-sm" />
          </div>
        </CardContent>
      </Card>

      {/* ── Section 6: Auto Payout Approval ── */}
      <GlobalAutoPayoutCard />

      {/* ── Credential test result banner ── */}
      {testResult && (
        <div className={`rounded-md border p-3 flex items-start gap-2 text-xs ${
          testResult.ok
            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
            : "bg-rose-500/10 border-rose-500/30 text-rose-300"
        }`}>
          {testResult.ok
            ? <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            : <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />}
          <div className="flex flex-col gap-1">
            <span>{testResult.message}</span>
            {!testResult.ok && testResult.safeReason === "ip_not_whitelisted" && (
              <span className="text-amber-300/80">Tip: Go to Cashfree Payout Dashboard → Settings → Whitelisted IPs and add this server's IP.</span>
            )}
            {!testResult.ok && testResult.safeReason === "decrypt_failed" && (
              <span className="text-amber-300/80">Tip: Re-enter the Client Secret in the form above and save again.</span>
            )}
            {!testResult.ok && testResult.safeReason === "wrong_environment" && (
              <span className="text-amber-300/80">Tip: Make sure the Environment toggle (Test / Live) matches the credentials you entered.</span>
            )}
          </div>
        </div>
      )}

      {/* ── Actions ── */}
      <div className="flex gap-3 flex-wrap">
        <Button onClick={handleSave} disabled={saving}>
          {saving
            ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving…</>
            : <><Save className="w-4 h-4 mr-2" />Save Changes</>}
        </Button>
        <Button variant="outline" onClick={handleTestCredentials}
          disabled={testing || (!config?.clientIdSet && !clientId.trim())}
          title={!config?.clientIdSet && !clientId.trim() ? "Save credentials first before testing" : ""}>
          {testing
            ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Testing…</>
            : <><CheckCircle2 className="w-4 h-4 mr-2" />Test Credentials</>}
        </Button>
        <Button variant="outline" onClick={() => { setTransferStatusOpen(true); setTransferStatusResult(null); setTransferIdInput(""); }}
          disabled={!config?.clientIdSet}>
          <RefreshCw className="w-4 h-4 mr-2" />Check Transfer Status
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Use <strong>Test Credentials</strong> to verify your Client ID and Secret are valid. Use <strong>Check Transfer Status</strong> to look up a specific transfer by its ID.
      </p>

      {/* ── Check Transfer Status dialog ── */}
      <Dialog open={transferStatusOpen} onOpenChange={open => { setTransferStatusOpen(open); if (!open) { setTransferStatusResult(null); setTransferIdInput(""); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RefreshCw className="w-4 h-4" />
              Check Transfer Status
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <p className="text-xs text-muted-foreground">
              Enter the internal Transfer ID (e.g. <span className="font-mono">RKPAY_1234567890_ab1cd2</span>) to look up its current status.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="transfer-id-input">Transfer ID</Label>
              <Input
                id="transfer-id-input"
                placeholder="e.g. RKPAY_1234567890_ab1cd2"
                value={transferIdInput}
                onChange={e => { setTransferIdInput(e.target.value); setTransferStatusResult(null); }}
                onKeyDown={e => e.key === "Enter" && !checkingTransfer && handleCheckTransferStatus()}
              />
            </div>
            {!transferIdInput.trim() && (
              <p className="text-xs text-amber-400 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                Transfer ID is required to check payout status.
              </p>
            )}
            {transferStatusResult && (
              <div className={`rounded-md border p-3 flex items-start gap-2 text-xs ${
                transferStatusResult.ok
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                  : "bg-rose-500/10 border-rose-500/30 text-rose-300"
              }`}>
                {transferStatusResult.ok
                  ? <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  : <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />}
                <div className="space-y-0.5">
                  <p>{transferStatusResult.message}</p>
                  {transferStatusResult.utr && (
                    <p className="text-emerald-400/80">UTR: <span className="font-mono">{transferStatusResult.utr}</span></p>
                  )}
                </div>
              </div>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setTransferStatusOpen(false)}>Close</Button>
            <Button onClick={handleCheckTransferStatus} disabled={checkingTransfer || !transferIdInput.trim()}>
              {checkingTransfer
                ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Checking…</>
                : <><RefreshCw className="w-4 h-4 mr-2" />Check Status</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Clear Webhook Secret Override — confirmation dialog ── */}
      <Dialog open={clearWebhookDialogOpen} onOpenChange={open => { if (!clearingWebhookSecret) setClearWebhookDialogOpen(open); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="w-4 h-4" />
              Remove Webhook Secret Override?
            </DialogTitle>
            <DialogDescription>
              This removes the Payout Webhook Secret override. Cashfree Payout webhooks will then be verified using the Payout Client Secret — the correct Cashfree V2 signing key.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1 text-sm text-muted-foreground">
            <p>This will permanently remove the saved Payout Webhook Secret override from the configuration.</p>
            <p>
              After removal, all incoming Cashfree Payout webhooks will be verified using the{" "}
              <span className="text-foreground font-medium">Payout Client Secret</span> — the correct Cashfree V2 signing key.
            </p>
            <div className="text-xs bg-muted/40 border border-border/40 rounded-md px-3 py-2 space-y-0.5">
              <p>The following remain unchanged:</p>
              <ul className="list-disc list-inside mt-1 space-y-0.5 text-muted-foreground/80">
                <li>Payout Client ID and Client Secret</li>
                <li>Webhook signature verification algorithm</li>
                <li>All payout settings and transaction data</li>
              </ul>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setClearWebhookDialogOpen(false)} disabled={clearingWebhookSecret}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={doClearWebhookSecret} disabled={clearingWebhookSecret}>
              {clearingWebhookSecret
                ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />Removing…</>
                : <><Trash2 className="w-3.5 h-3.5 mr-1.5" />Remove Override</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {disableGuardDialog}
    </div>
  );
}

// ── Add Payout Dialog ──────────────────────────────────────────────────────────
function AddPayoutDialog({
  open,
  onClose,
  onSuccess,
  recentRows,
  initialPrefill,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  recentRows: PayoutRow[];
  initialPrefill?: Partial<{
    beneficiaryName: string;
    accountNumber: string;
    ifsc: string;
    upiId: string;
    amount: string;
    remark: string;
    mode: "bank" | "upi";
  }> | null;
}) {
  const [beneficiaryName, setBeneficiaryName] = useState(initialPrefill?.beneficiaryName ?? "");
  const [accountNumber, setAccountNumber] = useState(initialPrefill?.accountNumber ?? "");
  const [ifsc, setIfsc] = useState(initialPrefill?.ifsc ?? "");
  const [upiId, setUpiId] = useState(initialPrefill?.upiId ?? "");
  const [amount, setAmount] = useState(initialPrefill?.amount ?? "");
  const [remark, setRemark] = useState(initialPrefill?.remark ?? "");
  const [mode, setMode] = useState<"bank" | "upi">(initialPrefill?.mode ?? "bank");
  const [creating, setCreating] = useState(false);
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);

  const { mutateAsync: createPayout } = useCreatePayout({ request: { headers: AUTH_HEADERS }, mutation: {} });

  const duplicateHit = findRecentDuplicatePayout(recentRows, {
    accountNumber: mode === "bank" ? accountNumber : undefined,
    upiId: mode === "upi" ? upiId : undefined,
    amount: parseFloat(amount),
  });

  function applySmartFill(parsed: ParsedPayoutDetails) {
    if (parsed.beneficiaryName) setBeneficiaryName(parsed.beneficiaryName);
    if (parsed.accountNumber) setAccountNumber(parsed.accountNumber);
    if (parsed.ifsc) setIfsc(parsed.ifsc);
    if (parsed.upiId) setUpiId(parsed.upiId);
    if (parsed.amount) setAmount(parsed.amount);
    if (parsed.remark) setRemark(parsed.remark);
    if (parsed.suggestedMode === "UPI") setMode("upi");
    else if (parsed.suggestedMode === "IMPS") setMode("bank");
    setDuplicateConfirmed(false);
  }

  async function handleSubmit() {
    if (!beneficiaryName.trim()) { toast.error("Beneficiary name is required"); return; }
    const amt = parseFloat(amount);
    if (isNaN(amt) || amt <= 0) { toast.error("Valid amount is required"); return; }
    if (mode === "bank" && (!accountNumber.trim() || !ifsc.trim())) {
      toast.error("Account number and IFSC are required for bank transfer"); return;
    }
    if (mode === "upi" && !upiId.trim()) {
      toast.error("UPI ID is required for UPI transfer"); return;
    }
    if (duplicateHit && !duplicateConfirmed) {
      toast.warning("Possible duplicate payout detected — tick confirmation below to proceed.");
      return;
    }

    setCreating(true);
    try {
      await createPayout({
        data: {
          beneficiaryName: beneficiaryName.trim(),
          accountNumber: mode === "bank" ? accountNumber.trim() : undefined,
          ifsc: mode === "bank" ? ifsc.trim() : undefined,
          upiId: mode === "upi" ? upiId.trim() : undefined,
          amount: amt,
          remark: remark.trim() || undefined,
        },
      });
      toast.success("Payout created successfully");
      onSuccess();
      onClose();
    } catch (err: any) {
      toast.error(err.message ?? "Failed to create payout");
    } finally {
      setCreating(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Banknote className="w-4 h-4 text-emerald-400" />
            Create Payout
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <SmartPayoutAutofill onApply={applySmartFill} />

          <div className="space-y-2">
            <Label>Beneficiary Name <span className="text-destructive">*</span></Label>
            <Input placeholder="e.g. John Doe" value={beneficiaryName} onChange={e => setBeneficiaryName(e.target.value)} />
          </div>

          <div className="space-y-2">
            <Label>Transfer Mode</Label>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant={mode === "bank" ? "default" : "outline"} onClick={() => setMode("bank")}>Bank Account</Button>
              <Button type="button" size="sm" variant={mode === "upi" ? "default" : "outline"} onClick={() => setMode("upi")}>UPI</Button>
            </div>
          </div>

          {mode === "bank" ? (
            <>
              <div className="space-y-2">
                <Label>Account Number <span className="text-destructive">*</span></Label>
                <Input placeholder="e.g. 1234567890" className="font-mono" value={accountNumber} onChange={e => { setAccountNumber(e.target.value.replace(/\s+/g, "")); setDuplicateConfirmed(false); }} />
              </div>
              <div className="space-y-2">
                <Label>IFSC Code <span className="text-destructive">*</span></Label>
                <Input placeholder="e.g. SBIN0001234" className="font-mono uppercase" value={ifsc} onChange={e => setIfsc(e.target.value.toUpperCase())} />
                <IfscStatusHint ifsc={ifsc} />
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <Label>UPI ID <span className="text-destructive">*</span></Label>
              <Input placeholder="e.g. merchant@upi" className="font-mono" value={upiId} onChange={e => { setUpiId(e.target.value); setDuplicateConfirmed(false); }} />
            </div>
          )}

          <div className="space-y-2">
            <Label>Amount (₹) <span className="text-destructive">*</span></Label>
            <Input type="number" min="1" placeholder="e.g. 10000" value={amount} onChange={e => { setAmount(e.target.value); setDuplicateConfirmed(false); }} />
          </div>
          <div className="space-y-2">
            <Label>Remark <span className="text-muted-foreground text-xs">(optional)</span></Label>
            <Input placeholder="e.g. Settlement for July" value={remark} onChange={e => setRemark(e.target.value)} />
          </div>

          {duplicateHit && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs text-amber-300">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                Possible Duplicate Payout ({duplicateHit.ageMinutes}m ago)
              </p>
              <p className="text-amber-200/80">
                A payout of ₹{Number(duplicateHit.row.amount).toLocaleString("en-IN")} to this same destination ({duplicateHit.row.transferId ?? `#${duplicateHit.row.id}`}) was created {duplicateHit.ageMinutes} min ago.
              </p>
              <label className="flex items-center gap-2 cursor-pointer font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={duplicateConfirmed}
                  onChange={e => setDuplicateConfirmed(e.target.checked)}
                />
                Yes, I intentionally want to send this payout again
              </label>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={creating}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={creating || (!!duplicateHit && !duplicateConfirmed)}>
            {creating ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating…</> : "Create Payout"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Bulk Upload Dialog ─────────────────────────────────────────────────────────
function BulkUploadDialog({ open, onClose, onSuccess }: { open: boolean; onClose: () => void; onSuccess: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [csvRows, setCsvRows] = useState<Record<string, string>[]>([]);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ total: number; successCount: number; failedCount: number } | null>(null);

  const { mutateAsync: bulkCreate } = useBulkCreatePayouts({ request: { headers: AUTH_HEADERS }, mutation: {} });

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const text = ev.target?.result as string;
      const { headers, rows } = parseCsv(text);
      const missingCols = REQUIRED_COLS.filter(c => !headers.includes(c));
      if (missingCols.length > 0) {
        setParseErrors([`Missing required columns: ${missingCols.join(", ")}`]);
        setCsvRows([]);
        return;
      }
      const errors: string[] = [];
      rows.forEach((row, idx) => {
        const err = validateCsvRow(row, idx);
        if (err) errors.push(err);
      });
      setCsvRows(rows);
      setParseErrors(errors);
      setResult(null);
    };
    reader.readAsText(file);
  }

  async function handleSubmit() {
    if (csvRows.length === 0 || parseErrors.length > 0) return;
    setSubmitting(true);
    try {
      const apiRows: PayoutCsvRow[] = csvRows.map(r => ({
        beneficiary_name: r["beneficiary_name"] ?? "",
        account_number: r["account_number"] ?? "",
        ifsc: r["ifsc"] ?? "",
        upi_id: r["upi_id"] ?? "",
        amount: r["amount"] ?? "",
        remark: r["remark"] ?? "",
      }));
      const res = await bulkCreate({ data: { rows: apiRows } });
      setResult({ total: res.total, successCount: res.successCount, failedCount: res.failedCount });
      toast.success(`Bulk upload complete: ${res.successCount}/${res.total} succeeded`);
      onSuccess();
    } catch (err: any) {
      toast.error(err.message ?? "Bulk upload failed");
    } finally {
      setSubmitting(false);
    }
  }

  function handleClose() {
    setCsvRows([]);
    setParseErrors([]);
    setResult(null);
    if (fileRef.current) fileRef.current.value = "";
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) handleClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Upload className="w-4 h-4 text-emerald-400" />
            Bulk Payout Upload
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="rounded-md bg-muted/30 border border-border/40 p-3 text-xs text-muted-foreground space-y-1">
            <p className="font-medium text-foreground/70">CSV Format</p>
            <p>Required columns: <code>beneficiary_name, amount</code></p>
            <p>For bank transfers: also include <code>account_number, ifsc</code></p>
            <p>For UPI: include <code>upi_id</code></p>
            <p>Optional: <code>remark</code></p>
          </div>

          <div className="flex items-center gap-3">
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
              <Upload className="w-4 h-4 mr-2" />
              Choose CSV File
            </Button>
            <input ref={fileRef} type="file" accept=".csv" className="hidden" onChange={handleFile} />
            {csvRows.length > 0 && (
              <span className="text-sm text-muted-foreground">{csvRows.length} rows parsed</span>
            )}
          </div>

          {parseErrors.length > 0 && (
            <div className="rounded-md bg-red-500/10 border border-red-500/30 p-3 space-y-1">
              {parseErrors.map((e, i) => (
                <p key={i} className="text-xs text-red-400 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3 shrink-0" />{e}
                </p>
              ))}
            </div>
          )}

          {csvRows.length > 0 && parseErrors.length === 0 && (
            <div className="overflow-auto max-h-64 rounded border border-border/50">
              <Table>
                <TableHeader>
                  <TableRow>
                    {ALL_COLS.map(c => <TableHead key={c} className="text-xs whitespace-nowrap">{c}</TableHead>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {csvRows.slice(0, 50).map((row, i) => (
                    <TableRow key={i}>
                      {ALL_COLS.map(c => (
                        <TableCell key={c} className="text-xs max-w-[120px] truncate">{row[c] ?? "—"}</TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {csvRows.length > 50 && (
                <p className="text-xs text-muted-foreground px-3 py-2">…and {csvRows.length - 50} more rows</p>
              )}
            </div>
          )}

          {result && (
            <div className={`rounded-md p-3 border text-sm ${result.failedCount === 0 ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : "bg-amber-500/10 border-amber-500/30 text-amber-400"}`}>
              <CheckCircle2 className="w-4 h-4 inline mr-1.5" />
              {result.successCount} of {result.total} payouts submitted successfully.
              {result.failedCount > 0 && ` ${result.failedCount} failed.`}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={handleClose} disabled={submitting}>Close</Button>
          {!result && (
            <Button
              onClick={handleSubmit}
              disabled={submitting || csvRows.length === 0 || parseErrors.length > 0}
            >
              {submitting ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Submitting…</> : `Submit ${csvRows.length} Payouts`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Payouts Tab ────────────────────────────────────────────────────────────────
function PayoutsTab() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<Status | "ALL">("ALL");
  const [merchantIdFilter, setMerchantIdFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [addPrefill, setAddPrefill] = useState<{
    beneficiaryName?: string;
    accountNumber?: string;
    ifsc?: string;
    upiId?: string;
    amount?: string;
    remark?: string;
    mode?: "bank" | "upi";
  } | null>(null);
  const [showBulk, setShowBulk] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [retryingId, setRetryingId] = useState<number | null>(null);

  const params = {
    page,
    limit: PAGE_LIMIT,
    ...(statusFilter !== "ALL" ? { status: statusFilter } : {}),
    ...(merchantIdFilter.trim() ? { merchantId: parseInt(merchantIdFilter) } : {}),
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
  };

  const { data, isLoading, refetch } = useListPayouts(params, {
    request: { headers: AUTH_HEADERS },
    query: {
      queryKey: getListPayoutsQueryKey(params),
      refetchInterval: (query: any) => {
        const list = (query.state.data as any)?.data ?? [];
        return list.some((r: PayoutRow) => r.status === "PENDING") ? 5000 : false;
      },
    },
  });
  const { mutateAsync: syncStatus } = useSyncPayoutStatus({ request: { headers: AUTH_HEADERS }, mutation: {} });
  const { mutateAsync: retryPayout } = useRetryPayout({ request: { headers: AUTH_HEADERS }, mutation: {} });

  const rows = data?.data ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_LIMIT);

  function resetFilters() {
    setStatusFilter("ALL");
    setMerchantIdFilter("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  }

  const hasActiveFilters = statusFilter !== "ALL" || merchantIdFilter.trim() || dateFrom || dateTo;

  async function handleSync() {
    setSyncing(true);
    try {
      const res = await syncStatus({ data: {} });
      toast.success(`Status sync complete — ${res.updatedCount} updated`);
      qc.invalidateQueries({ queryKey: getListPayoutsQueryKey(params) });
    } catch (err: any) {
      toast.error(err.message ?? "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  async function handleRetry(row: PayoutRow) {
    setRetryingId(row.id);
    try {
      await retryPayout({ id: row.id });
      toast.success(`Payout ${row.transferId} retried`);
      refetch();
    } catch (err: any) {
      toast.error(err.message ?? "Retry failed");
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <Card className="border-border/40">
        <CardContent className="pt-4 pb-3">
          <div className="flex flex-wrap items-end gap-3">
            {/* Status pills */}
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground font-medium">Status</p>
              <div className="flex flex-wrap gap-1.5">
                {(["ALL", "PENDING", "SUCCESS", "FAILED", "REVERSED"] as const).map(s => (
                  <Button
                    key={s}
                    size="sm"
                    variant={statusFilter === s ? "default" : "outline"}
                    className="text-xs h-7 px-2.5"
                    onClick={() => { setStatusFilter(s); setPage(1); }}
                  >
                    {s === "ALL" ? "All" : s.charAt(0) + s.slice(1).toLowerCase()}
                  </Button>
                ))}
              </div>
            </div>

            {/* Merchant ID */}
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground font-medium">Merchant ID</p>
              <Input
                className="h-8 w-32 text-xs"
                placeholder="e.g. 42"
                type="number"
                min="1"
                value={merchantIdFilter}
                onChange={e => { setMerchantIdFilter(e.target.value); setPage(1); }}
              />
            </div>

            {/* Date range */}
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground font-medium">Date From</p>
              <Input
                className="h-8 w-36 text-xs"
                type="date"
                value={dateFrom}
                onChange={e => { setDateFrom(e.target.value); setPage(1); }}
              />
            </div>
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground font-medium">Date To</p>
              <Input
                className="h-8 w-36 text-xs"
                type="date"
                value={dateTo}
                onChange={e => { setDateTo(e.target.value); setPage(1); }}
              />
            </div>

            {hasActiveFilters && (
              <Button size="sm" variant="ghost" className="h-8 text-xs text-muted-foreground" onClick={resetFilters}>
                Clear filters
              </Button>
            )}

            {/* Actions */}
            <div className="ml-auto flex gap-2 items-end">
              <Button size="sm" variant="outline" onClick={handleSync} disabled={syncing}>
                {syncing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
                Sync Status
              </Button>
              <Button size="sm" variant="outline" onClick={() => setShowBulk(true)}>
                <Upload className="w-4 h-4 mr-2" />
                Bulk Upload
              </Button>
              <Button size="sm" onClick={() => setShowAdd(true)}>
                <Plus className="w-4 h-4 mr-2" />
                Add Payout
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      <Card className="border-border/50">
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Transfer ID</TableHead>
                <TableHead>Beneficiary</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Initiated By</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 8 }).map((_, j) => (
                      <TableCell key={j}><div className="h-4 bg-muted/40 rounded animate-pulse" /></TableCell>
                    ))}
                  </TableRow>
                ))
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-12 text-muted-foreground">
                    No payout records found.
                  </TableCell>
                </TableRow>
              ) : rows.map(row => (
                <TableRow key={row.id}>
                  <TableCell className="font-mono text-xs max-w-[140px] truncate" title={row.transferId}>
                    {row.transferId}
                  </TableCell>
                  <TableCell className="max-w-[140px] truncate" title={row.beneficiaryName}>
                    {row.beneficiaryName}
                  </TableCell>
                  <TableCell className="font-medium">{fmtAmt(row.amount)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {row.upiId ? `UPI: ${row.upiId}` : row.accountNumber ? `Bank: ••${row.accountNumber.slice(-4)}` : "—"}
                  </TableCell>
                  <TableCell>
                    <div className="space-y-1">
                      <StatusBadge status={row.status} />
                      {row.errorMessage && (
                        <p className="text-xs text-red-400 max-w-[200px] truncate" title={row.errorMessage}>
                          {row.errorMessage}
                        </p>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground max-w-[140px] truncate">
                    {row.initiatedByEmail}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                    {fmt(row.createdAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {row.status === "FAILED" && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-xs h-7"
                            onClick={() => handleRetry(row)}
                            disabled={retryingId === row.id}
                          >
                            {retryingId === row.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3 mr-1" />}
                            Retry
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-xs h-7"
                            onClick={() => {
                              setAddPrefill({
                                beneficiaryName: row.beneficiaryName,
                                accountNumber: row.accountNumber ?? "",
                                ifsc: row.ifsc ?? "",
                                upiId: row.upiId ?? "",
                                amount: String(row.amount),
                                remark: row.remark ?? "",
                                mode: row.upiId ? "bank" : "upi",
                              });
                              setShowAdd(true);
                            }}
                            title="Switch mode & resend"
                          >
                            Switch Mode
                          </Button>
                        </>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{total} total records</span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <span>Page {page} of {totalPages}</span>
            <Button size="sm" variant="outline" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      {showAdd && (
        <AddPayoutDialog
          key={addPrefill ? `${addPrefill.beneficiaryName}-${addPrefill.amount}-${addPrefill.mode}` : "new"}
          open={showAdd}
          onClose={() => { setShowAdd(false); setAddPrefill(null); }}
          onSuccess={() => { refetch(); }}
          recentRows={rows}
          initialPrefill={addPrefill}
        />
      )}
      <BulkUploadDialog open={showBulk} onClose={() => setShowBulk(false)} onSuccess={() => { refetch(); }} />
    </div>
  );
}

// ── Webhook Logs Tab ───────────────────────────────────────────────────────────
type WebhookLogRow = {
  id: number;
  receivedAt: string;
  endpoint: string | null;
  eventType: string | null;
  status: string | null;
  signatureVerified: boolean | null;
  payoutId: number | null;
  transferId: string | null;
  cfTransferId: string | null;
  utr: string | null;
  safeError: string | null;
  processingResult: string;
};

function SigBadge({ verified }: { verified: boolean | null }) {
  if (verified === null) return <span className="text-xs text-muted-foreground flex items-center gap-1"><ShieldAlert className="w-3 h-3" />Not configured</span>;
  if (verified) return <span className="text-xs text-emerald-400 flex items-center gap-1"><Shield className="w-3 h-3" />Verified</span>;
  return <span className="text-xs text-rose-400 flex items-center gap-1"><ShieldOff className="w-3 h-3" />Invalid</span>;
}

function ResultBadge({ result }: { result: string }) {
  const map: Record<string, string> = {
    processed: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    received: "bg-blue-500/15 text-blue-300 border-blue-500/30",
    ignored: "bg-zinc-500/15 text-zinc-400 border-zinc-500/20",
    unmatched: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    rejected: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    error: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  };
  const cls = map[result] ?? "bg-zinc-500/15 text-zinc-400 border-zinc-500/20";
  return <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-xs font-medium ${cls}`}>{result}</span>;
}

function WebhookLogsTab() {
  const [page, setPage] = useState(1);
  const [logs, setLogs] = useState<WebhookLogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const LIMIT = 25;

  async function fetchLogs(p = page, silent = false) {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const res = await fetch(`/api/cashfree-payout/webhook-logs?page=${p}&limit=${LIMIT}`, {
        headers: AUTH_HEADERS,
      });
      const data = await res.json();
      setLogs(data.data ?? []);
      setTotal(data.total ?? 0);
    } catch {
      toast.error("Failed to load webhook logs");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useState(() => { fetchLogs(1); });

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const handlePage = (p: number) => { setPage(p); fetchLogs(p); };

  const totalPages = Math.max(1, Math.ceil(total / LIMIT));
  const fmt = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "medium" });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold">Webhook Logs</h3>
          <p className="text-xs text-muted-foreground mt-0.5">Inbound Cashfree Payout webhook events — newest first.</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => fetchLogs(page, true)} disabled={refreshing}>
          {refreshing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        </Button>
      </div>

      <Card className="border-border/50">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-border/40">
                  <TableHead className="text-xs">Received At</TableHead>
                  <TableHead className="text-xs">Endpoint</TableHead>
                  <TableHead className="text-xs">Event Type</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs">Signature</TableHead>
                  <TableHead className="text-xs">Transfer ID</TableHead>
                  <TableHead className="text-xs">UTR</TableHead>
                  <TableHead className="text-xs">Result</TableHead>
                  <TableHead className="text-xs">Error</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 9 }).map((_, j) => (
                        <TableCell key={j}><div className="h-4 bg-muted/40 rounded animate-pulse" /></TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : logs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-12 text-muted-foreground text-sm">
                      No webhook events received yet.
                      <p className="text-xs mt-1">Configure the webhook URL in Cashfree dashboard and send a test ping.</p>
                    </TableCell>
                  </TableRow>
                ) : logs.map(log => (
                  <TableRow key={log.id} className="border-border/30">
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{fmt(log.receivedAt)}</TableCell>
                    <TableCell className="text-xs font-mono max-w-[200px] truncate" title={log.endpoint ?? ""}>
                      {log.endpoint ? log.endpoint.replace("/api", "") : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="text-xs font-mono">{log.eventType ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-xs">{log.status ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell><SigBadge verified={log.signatureVerified} /></TableCell>
                    <TableCell className="text-xs font-mono max-w-[160px] truncate" title={log.transferId ?? ""}>
                      {log.transferId ?? <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="text-xs font-mono max-w-[120px] truncate" title={log.utr ?? ""}>
                      {log.utr ?? <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell><ResultBadge result={log.processingResult} /></TableCell>
                    <TableCell className="text-xs text-rose-400 max-w-[180px] truncate" title={log.safeError ?? ""}>
                      {log.safeError ?? <span className="text-muted-foreground">—</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{total} total events</span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => handlePage(Math.max(1, page - 1))} disabled={page === 1}>
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <span>Page {page} of {totalPages}</span>
            <Button size="sm" variant="outline" onClick={() => handlePage(Math.min(totalPages, page + 1))} disabled={page >= totalPages}>
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Main Page ──────────────────────────────────────────────────────────────────
export default function AdminPayoutGateway() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Payout Gateway</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Initiate bank transfers and UPI payouts to beneficiaries.
        </p>
      </div>

      <Tabs defaultValue="settings">
        <TabsList>
          <TabsTrigger value="payouts" className="flex items-center gap-1.5">
            <List className="w-3.5 h-3.5" />
            Payouts
          </TabsTrigger>
          <TabsTrigger value="settings" className="flex items-center gap-1.5">
            <Settings2 className="w-3.5 h-3.5" />
            Settings
          </TabsTrigger>
          <TabsTrigger value="webhook-logs" className="flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5" />
            Webhook Logs
          </TabsTrigger>
        </TabsList>

        <TabsContent value="payouts" className="mt-6">
          <PayoutsTab />
        </TabsContent>

        <TabsContent value="settings" className="mt-6">
          <SettingsTab />
        </TabsContent>

        <TabsContent value="webhook-logs" className="mt-6">
          <WebhookLogsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
