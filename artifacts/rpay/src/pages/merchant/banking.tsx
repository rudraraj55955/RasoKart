import { useState, useEffect, useMemo, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Smartphone,
  Tv,
  Receipt,
  Landmark,
  Wallet,
  Lock,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  Printer,
  Clock,
  Search,
  Send,
  Zap,
  Fingerprint,
} from "lucide-react";
import { MerchantAepsPanel } from "@/components/banking/merchant-aeps-panel";
import { MerchantDmtPanel } from "@/components/banking/merchant-dmt-panel";

declare global {
  interface Window {
    RasoKartPrinterBridge?: {
      printReceipt?: (receiptText: string) => boolean;
      listPairedPrinters?: () => string;
    };
  }
}

function buildThermalReceiptText(txn: BankingMerchantTransaction): string {
  const lines = [
    "================================",
    "       RASOKART BANKING         ",
    "     OFFICIAL TXN RECEIPT       ",
    "================================",
    `Txn ID   : ${txn.txnId}`,
    `Service  : ${serviceDisplayName(txn.serviceType)}`,
    `Operator : ${txn.operatorName}`,
    `To       : ${txn.recipientIdentifier}`,
    `Amount   : Rs.${Number(txn.amountInr).toFixed(2)}`,
    ...(Number(txn.chargeInr) > 0 ? [`Fee      : Rs.${Number(txn.chargeInr).toFixed(2)}`] : []),
    ...(Number(txn.commissionInr) > 0 ? [`Comm     : Rs.${Number(txn.commissionInr).toFixed(2)}`] : []),
    `Status   : ${txn.status}`,
    ...(txn.referenceNo ? [`Ref/UTR  : ${txn.referenceNo}`] : []),
    `Date     : ${format(new Date(txn.createdAt), "dd-MM-yyyy hh:mm a")}`,
    "--------------------------------",
    "   Thank you for using RasoKart ",
    "================================\n\n\n",
  ];
  return lines.join("\n");
}
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  createClientIdempotencyKey,
  formatInrBanking,
  serviceDisplayName,
  type BankingMerchantAccess,
  type BankingMerchantTransaction,
} from "@/lib/banking-helpers";

function txBadge(status: BankingMerchantTransaction["status"]) {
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

export default function MerchantBankingPage() {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<string>("");
  const [receiptTxn, setReceiptTxn] = useState<BankingMerchantTransaction | null>(null);

  // Recharge state
  const [rechargeMode, setRechargeMode] = useState<"prepaid" | "dth">("prepaid");
  const [rechargeMobile, setRechargeMobile] = useState("");
  const [rechargeOpCode, setRechargeOpCode] = useState("");
  const [rechargeOpName, setRechargeOpName] = useState("");
  const [rechargeCircle, setRechargeCircle] = useState("");
  const [rechargeAmount, setRechargeAmount] = useState("");
  const [plansByCat, setPlansByCat] = useState<Record<string, Array<{ rs: string; desc: string; validity: string }>>>({});
  const [activePlanCat, setActivePlanCat] = useState("");

  // BBPS state
  const [selectedCatId, setSelectedCatId] = useState<number | null>(null);
  const [selectedCatName, setSelectedCatName] = useState("");
  const [selectedBillerId, setSelectedBillerId] = useState("");
  const [selectedBillerOpcode, setSelectedBillerOpcode] = useState("");
  const [selectedBillerName, setSelectedBillerName] = useState("");
  const [bbpsCustNo, setBbpsCustNo] = useState("");
  const [bbpsRefMobile, setBbpsRefMobile] = useState("");
  const [bbpsAmount, setBbpsAmount] = useState("");
  const [fetchedBill, setFetchedBill] = useState<Record<string, unknown> | null>(null);

  // Instant Payout state
  const [payoutBank, setPayoutBank] = useState("");
  const [payoutName, setPayoutName] = useState("");
  const [payoutAccount, setPayoutAccount] = useState("");
  const [payoutIfsc, setPayoutIfsc] = useState("");
  const [payoutMobile, setPayoutMobile] = useState("");
  const [payoutAmount, setPayoutAmount] = useState("");
  const [payoutMode, setPayoutMode] = useState<"1" | "2" | "3">("1");
  const [payoutAccType, setPayoutAccType] = useState<"saving" | "current">("saving");

  // Stable idempotency keys per logical payment attempt — reused on uncertain network retries
  // and rotated ONLY when payment inputs change or a submission completes cleanly.
  const rechargeKeyRef = useRef<string>(createClientIdempotencyKey("rch"));
  const bbpsKeyRef = useRef<string>(createClientIdempotencyKey("bbps"));
  const payoutKeyRef = useRef<string>(createClientIdempotencyKey("pay"));

  useEffect(() => {
    rechargeKeyRef.current = createClientIdempotencyKey("rch");
  }, [rechargeMode, rechargeMobile, rechargeOpCode, rechargeAmount]);

  useEffect(() => {
    bbpsKeyRef.current = createClientIdempotencyKey("bbps");
  }, [selectedBillerId, bbpsCustNo, bbpsAmount]);

  useEffect(() => {
    payoutKeyRef.current = createClientIdempotencyKey("pay");
  }, [payoutBank, payoutAccount, payoutIfsc, payoutAmount, payoutMode]);

  // Queries
  const accessQuery = useQuery({
    queryKey: ["banking-merchant-access"],
    queryFn: () => bankingFetch<BankingMerchantAccess>("/merchant/access"),
  });

  const access = accessQuery.data;

  // Auto-select first enabled tab
  useEffect(() => {
    if (!access) return;
    if (activeTab) return;
    if (access.services.recharge) setActiveTab("recharge");
    else if (access.services.bbps) setActiveTab("bbps");
    else if (access.services.aepsPayout) setActiveTab("payout");
    else if (access.services.aeps) setActiveTab("aeps");
    else if (access.services.dmt) setActiveTab("dmt");
    else setActiveTab("history");
  }, [access, activeTab]);

  const txnsQuery = useQuery({
    queryKey: ["banking-merchant-txns"],
    queryFn: () => bankingFetch<{ transactions: BankingMerchantTransaction[] }>("/merchant/transactions"),
    enabled: Boolean(access?.anyEnabled),
  });

  const operatorsQuery = useQuery({
    queryKey: ["banking-recharge-operators"],
    queryFn: () =>
      bankingFetch<{ operators: Array<{ id: number; operator_name: string; type: string }> }>(
        "/merchant/recharge/operators",
      ),
    enabled: Boolean(access?.services.recharge),
  });

  const bbpsCatsQuery = useQuery({
    queryKey: ["banking-bbps-categories"],
    queryFn: () =>
      bankingFetch<{ categories: Array<{ cat_id: number; category_name: string; icon?: string | null }> }>(
        "/merchant/bbps/categories",
      ),
    enabled: Boolean(access?.services.bbps),
  });

  const bbpsBillersQuery = useQuery({
    queryKey: ["banking-bbps-billers", selectedCatId],
    queryFn: () =>
      bankingFetch<{ billers: Array<Record<string, any>> }>("/merchant/bbps/billers", {
        method: "POST",
        body: JSON.stringify({ catId: selectedCatId }),
      }),
    enabled: Boolean(access?.services.bbps && selectedCatId),
  });

  const payoutBanksQuery = useQuery({
    queryKey: ["banking-payout-banks"],
    queryFn: () => bankingFetch<{ banks: Array<{ code: string; name: string }> }>("/merchant/payout/banks"),
    enabled: Boolean(access?.services.aepsPayout),
  });

  const filteredOperators = useMemo(() => {
    const all = operatorsQuery.data?.operators ?? [];
    return all.filter((op) =>
      rechargeMode === "dth"
        ? String(op.type).toLowerCase().includes("dth")
        : !String(op.type).toLowerCase().includes("dth"),
    );
  }, [operatorsQuery.data, rechargeMode]);

  // Mutations
  const detectOpMutation = useMutation({
    mutationFn: (mobile: string) =>
      bankingFetch<{ detected: { id: number; operator_name: string; circle: string; type: string } }>(
        "/merchant/recharge/fetch-operator",
        { method: "POST", body: JSON.stringify({ mobile }) },
      ),
    onSuccess: async (res) => {
      const d = res.detected;
      setRechargeOpCode(String(d.id));
      setRechargeOpName(d.operator_name);
      setRechargeCircle(d.circle);
      toast.success(`Detected: ${d.operator_name} (${d.circle})`);
      try {
        const planRes = await bankingFetch<{ plans: Record<string, Array<{ rs: string; desc: string; validity: string }>> }>(
          "/merchant/recharge/fetch-plans",
          { method: "POST", body: JSON.stringify({ operator: d.id, circle: d.circle }) },
        );
        setPlansByCat(planRes.plans || {});
        const cats = Object.keys(planRes.plans || {});
        setActivePlanCat(cats[0] || "");
      } catch {
        setPlansByCat({});
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const executeRechargeMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ transaction: BankingMerchantTransaction; message: string }>("/merchant/recharge/execute", {
        method: "POST",
        headers: { "x-idempotency-key": rechargeKeyRef.current },
        body: JSON.stringify({
          mobile: rechargeMobile.trim(),
          amount: Number(rechargeAmount),
          operatorCode: rechargeOpCode,
          operatorName: rechargeOpName || "Operator",
          type: rechargeMode,
        }),
      }),
    onSuccess: (res) => {
      toast.success(res.message || "Recharge processed");
      setReceiptTxn(res.transaction);
      rechargeKeyRef.current = createClientIdempotencyKey("rch");
      setRechargeAmount("");
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
      qc.invalidateQueries({ queryKey: ["banking-merchant-txns"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const viewBillMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ bill: Record<string, unknown> }>("/merchant/bbps/view-bill", {
        method: "POST",
        body: JSON.stringify({
          serviceId: selectedBillerId,
          opcode: selectedBillerOpcode,
          customerFields: {
            CUSTNO: bbpsCustNo.trim(),
            ...(bbpsRefMobile.trim() ? { REFMOBILENO: bbpsRefMobile.trim() } : {}),
          },
        }),
      }),
    onSuccess: (res) => {
      setFetchedBill(res.bill);
      const amt = String(res.bill["bill_amount"] ?? res.bill["amount"] ?? "");
      if (amt && Number(amt) > 0) setBbpsAmount(amt);
      toast.success("Bill fetched successfully.");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const payBillMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ transaction: BankingMerchantTransaction; message: string }>("/merchant/bbps/pay-bill", {
        method: "POST",
        headers: { "x-idempotency-key": bbpsKeyRef.current },
        body: JSON.stringify({
          serviceId: selectedBillerId,
          opcode: selectedBillerOpcode,
          billerName: selectedBillerName,
          categoryName: selectedCatName || "BBPS",
          amount: Number(bbpsAmount),
          customerFields: {
            CUSTNO: bbpsCustNo.trim(),
            ...(bbpsRefMobile.trim() ? { REFMOBILENO: bbpsRefMobile.trim() } : {}),
          },
        }),
      }),
    onSuccess: (res) => {
      toast.success(res.message || "Bill payment submitted");
      setReceiptTxn(res.transaction);
      bbpsKeyRef.current = createClientIdempotencyKey("bbps");
      setFetchedBill(null);
      setBbpsAmount("");
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
      qc.invalidateQueries({ queryKey: ["banking-merchant-txns"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const executePayoutMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ transaction: BankingMerchantTransaction; message: string }>("/merchant/payout/execute", {
        method: "POST",
        headers: { "x-idempotency-key": payoutKeyRef.current },
        body: JSON.stringify({
          bankName: payoutBank,
          benName: payoutName.trim(),
          benAccount: payoutAccount.trim(),
          benIFSC: payoutIfsc.trim().toUpperCase(),
          benMobile: payoutMobile.trim(),
          amount: Number(payoutAmount),
          dmtMode: Number(payoutMode),
          accountType: payoutAccType,
        }),
      }),
    onSuccess: (res) => {
      toast.success(res.message || "Settlement initiated");
      setReceiptTxn(res.transaction);
      payoutKeyRef.current = createClientIdempotencyKey("pay");
      setPayoutAmount("");
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
      qc.invalidateQueries({ queryKey: ["banking-merchant-txns"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const refreshStatusMutation = useMutation({
    mutationFn: (txnId: string) =>
      bankingFetch<{ transaction: BankingMerchantTransaction; message: string }>(
        `/merchant/transactions/${txnId}/status`,
        { method: "POST" },
      ),
    onSuccess: (res) => {
      toast.success(res.message || "Status updated");
      qc.invalidateQueries({ queryKey: ["banking-merchant-txns"] });
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (accessQuery.isLoading) {
    return <div className="p-8 text-center text-muted-foreground">Loading RasoKart Banking Services...</div>;
  }

  // Strict top-down lock screen if Super Admin has not enabled ANY service yet
  if (!access?.anyEnabled) {
    return (
      <div className="max-w-3xl mx-auto py-8 space-y-6">
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="pt-8 pb-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6 text-amber-400" />
            </div>
            <div>
              <h1 className="text-xl font-bold">RasoKart Banking &amp; Utility Services Not Enabled</h1>
              <p className="text-sm text-muted-foreground mt-1 max-w-lg mx-auto">
                Access to Mobile/DTH Recharge, BBPS Utility Bill Pay, Instant Bank Payout, DMT &amp; AEPS is controlled directly by Super Admin. Contact your account manager or support to activate specific services for your account.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-w-xl mx-auto pt-2 text-left">
              {["Mobile & DTH Recharge", "BBPS Bill Payments", "Instant Bank Payout", "Domestic Money Transfer", "AEPS Banking"].map(
                (item) => (
                  <div key={item} className="p-3 rounded-lg border bg-background/60 text-xs flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    <span>{item}</span>
                  </div>
                ),
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const dailyPct = Math.min(
    100,
    Math.round((Number(access.usedTodayInr) / Math.max(1, Number(access.dailyLimitInr))) * 100),
  );

  const totalCommEarned = Number(access.totalCommissionEarnedInr ?? 0);
  const successTxnCount = Number(access.successTxnCount ?? 0);

  const serviceTiles = [
    {
      key: "aeps",
      label: "AEPS Banking",
      sub: "Cash Out • BE • MS",
      icon: Fingerprint,
      enabled: access.services.aeps,
      accent: "from-emerald-500/20 to-emerald-500/5 border-emerald-500/35 text-emerald-300",
    },
    {
      key: "dmt",
      label: "Money Transfer",
      sub: "IMPS • NEFT • RTGS",
      icon: Send,
      enabled: access.services.dmt,
      accent: "from-cyan-500/20 to-cyan-500/5 border-cyan-500/35 text-cyan-300",
    },
    {
      key: "bbps",
      label: "BBPS Bill Pay",
      sub: "Electricity • FASTag",
      icon: Receipt,
      enabled: access.services.bbps,
      accent: "from-violet-500/20 to-violet-500/5 border-violet-500/35 text-violet-300",
    },
    {
      key: "recharge",
      label: "Recharge & DTH",
      sub: "Live Plans • Cashback",
      icon: Smartphone,
      enabled: access.services.recharge,
      accent: "from-amber-500/20 to-amber-500/5 border-amber-500/35 text-amber-300",
    },
    {
      key: "payout",
      label: "Instant Payout",
      sub: "Move-to-Bank ₹300+",
      icon: Landmark,
      enabled: access.services.aepsPayout,
      accent: "from-sky-500/20 to-sky-500/5 border-sky-500/35 text-sky-300",
    },
  ];

  const hasThermalBridge = typeof window !== "undefined" && Boolean(window.RasoKartPrinterBridge?.printReceipt);

  return (
    <div className="space-y-6">
      {/* Top Header & Super-App Wallet Strip */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight">RasoKart Banking &amp; Utilities</h1>
            {access.environment === "sandbox" && (
              <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30">Sandbox Mode</Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground mt-0.5">
            AEPS Aadhaar Banking, DMT Transfers, BBPS Bill Pay, Mobile/DTH Recharges &amp; Instant Settlements.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5">
          <Card className="px-3.5 py-2.5 flex items-center gap-2.5">
            <Wallet className="w-5 h-5 text-emerald-400 shrink-0" />
            <div>
              <div className="text-[11px] text-muted-foreground">Wallet Balance</div>
              <div className="text-sm sm:text-base font-bold">{formatInrBanking(access.walletAvailableInr)}</div>
            </div>
          </Card>
          <Card className="px-3.5 py-2.5">
            <div className="text-[11px] text-muted-foreground">Commission Earned</div>
            <div className="text-sm sm:text-base font-bold text-emerald-400">{formatInrBanking(totalCommEarned)}</div>
            <div className="text-[10px] text-muted-foreground">{successTxnCount} successful txns</div>
          </Card>
          <Card className="px-3.5 py-2.5 col-span-2 sm:min-w-[170px]">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Daily Limit</span>
              <span>{dailyPct}%</span>
            </div>
            <div className="text-xs font-medium mt-0.5">
              {formatInrBanking(access.usedTodayInr)} / {formatInrBanking(access.dailyLimitInr)}
            </div>
            <div className="mt-1.5 h-1.5 w-full rounded-full bg-muted overflow-hidden">
              <div className="h-full bg-primary rounded-full transition-all" style={{ width: `${dailyPct}%` }} />
            </div>
          </Card>
        </div>
      </div>

      {/* Super-App Quick-Launch Service Tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {serviceTiles.map((tile) => {
          const Icon = tile.icon;
          const isSelected = activeTab === tile.key;
          return (
            <button
              key={tile.key}
              type="button"
              disabled={!tile.enabled}
              data-spotlight=""
              data-tilt=""
              data-tilt-max="4"
              onClick={() => tile.enabled && setActiveTab(tile.key)}
              className={`group text-left rounded-xl border p-3.5 transition-all ${
                tile.enabled
                  ? `bg-gradient-to-br ${tile.accent} hover:scale-[1.01] cursor-pointer ${
                      isSelected ? "ring-2 ring-primary ring-offset-1 ring-offset-background shadow-md" : ""
                    }`
                  : "bg-muted/20 border-border/50 opacity-55 cursor-not-allowed"
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <div className="p-2 rounded-lg bg-background/60 border border-white/10">
                  <Icon className="w-4 h-4" />
                </div>
                {tile.enabled ? (
                  <Badge className="text-[10px] bg-background/70 text-foreground border-white/15">
                    {isSelected ? "Open" : "Active"}
                  </Badge>
                ) : (
                  <Lock className="w-3.5 h-3.5 text-muted-foreground" />
                )}
              </div>
              <div className="font-semibold text-sm text-foreground leading-tight">{tile.label}</div>
              <div className="text-[11px] text-muted-foreground mt-0.5 truncate">{tile.sub}</div>
            </button>
          );
        })}
      </div>

      {/* Enabled Services Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex flex-wrap h-auto gap-1">
          {access.services.recharge && (
            <TabsTrigger value="recharge" className="gap-1.5">
              <Smartphone className="w-4 h-4" /> Recharge &amp; DTH
            </TabsTrigger>
          )}
          {access.services.bbps && (
            <TabsTrigger value="bbps" className="gap-1.5">
              <Receipt className="w-4 h-4" /> BBPS Bill Pay
            </TabsTrigger>
          )}
          {access.services.aepsPayout && (
            <TabsTrigger value="payout" className="gap-1.5">
              <Landmark className="w-4 h-4" /> Instant Payout
            </TabsTrigger>
          )}
          {access.services.aeps && (
            <TabsTrigger value="aeps" className="gap-1.5">
              <Fingerprint className="w-4 h-4" /> AEPS Banking
            </TabsTrigger>
          )}
          {access.services.dmt && (
            <TabsTrigger value="dmt" className="gap-1.5">
              <Send className="w-4 h-4" /> Money Transfer (DMT)
            </TabsTrigger>
          )}
          <TabsTrigger value="history" className="gap-1.5">
            <Clock className="w-4 h-4" /> History
          </TabsTrigger>
        </TabsList>

        {/* TAB: RECHARGE & DTH */}
        {access.services.recharge && (
          <TabsContent value="recharge" className="mt-4">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <Card className="lg:col-span-5">
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Zap className="w-4 h-4 text-primary" /> Mobile &amp; DTH Recharge
                  </CardTitle>
                  <CardDescription>Auto-detect operator &amp; browse live plans or recharge directly.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant={rechargeMode === "prepaid" ? "default" : "outline"}
                      size="sm"
                      onClick={() => {
                        setRechargeMode("prepaid");
                        setRechargeOpCode("");
                        setPlansByCat({});
                      }}
                    >
                      <Smartphone className="w-4 h-4 mr-1.5" /> Mobile Prepaid
                    </Button>
                    <Button
                      type="button"
                      variant={rechargeMode === "dth" ? "default" : "outline"}
                      size="sm"
                      onClick={() => {
                        setRechargeMode("dth");
                        setRechargeOpCode("");
                        setPlansByCat({});
                      }}
                    >
                      <Tv className="w-4 h-4 mr-1.5" /> DTH Recharge
                    </Button>
                  </div>

                  <div className="space-y-1.5">
                    <Label>{rechargeMode === "prepaid" ? "Mobile Number" : "DTH Subscriber ID"}</Label>
                    <div className="flex gap-2">
                      <Input
                        placeholder={rechargeMode === "prepaid" ? "10-digit mobile number" : "Subscriber number"}
                        value={rechargeMobile}
                        onChange={(e) => setRechargeMobile(e.target.value.replace(/\D/g, "").slice(0, 15))}
                      />
                      {rechargeMode === "prepaid" && (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={rechargeMobile.length < 10 || detectOpMutation.isPending}
                          onClick={() => detectOpMutation.mutate(rechargeMobile)}
                        >
                          <Sparkles className="w-4 h-4 mr-1" />
                          {detectOpMutation.isPending ? "..." : "Detect"}
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Operator</Label>
                    <Select
                      value={rechargeOpCode}
                      onValueChange={(val) => {
                        setRechargeOpCode(val);
                        const found = filteredOperators.find((o) => String(o.id) === val);
                        if (found) setRechargeOpName(found.operator_name);
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select operator" />
                      </SelectTrigger>
                      <SelectContent>
                        {filteredOperators.map((op) => (
                          <SelectItem key={op.id} value={String(op.id)}>
                            {op.operator_name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {rechargeCircle && (
                      <p className="text-xs text-emerald-400">Circle detected: {rechargeCircle}</p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label>Amount (INR)</Label>
                    <Input
                      type="number"
                      placeholder="Enter amount (₹1 – ₹1,00,000)"
                      value={rechargeAmount}
                      onChange={(e) => setRechargeAmount(e.target.value)}
                    />
                  </div>

                  <Button
                    className="w-full"
                    disabled={
                      !rechargeMobile ||
                      !rechargeOpCode ||
                      Number(rechargeAmount) < 1 ||
                      executeRechargeMutation.isPending
                    }
                    onClick={() => executeRechargeMutation.mutate()}
                  >
                    <Send className="w-4 h-4 mr-2" />
                    {executeRechargeMutation.isPending
                      ? "Processing Recharge..."
                      : `Pay ${rechargeAmount ? formatInrBanking(rechargeAmount) : "Now"}`}
                  </Button>
                </CardContent>
              </Card>

              {/* Live Plans Browser */}
              <Card className="lg:col-span-7">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Browse Live Plans</CardTitle>
                  <CardDescription>
                    Enter a 10-digit prepaid number and click <strong>Detect</strong> to load live operator plans.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {Object.keys(plansByCat).length > 0 ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-1.5">
                        {Object.keys(plansByCat).map((cat) => (
                          <Button
                            key={cat}
                            size="sm"
                            variant={activePlanCat === cat ? "default" : "outline"}
                            className="h-7 text-xs"
                            onClick={() => setActivePlanCat(cat)}
                          >
                            {cat}
                          </Button>
                        ))}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto pr-1">
                        {(plansByCat[activePlanCat] ?? []).map((p, idx) => (
                          <button
                            key={`${p.rs}-${idx}`}
                            type="button"
                            onClick={() => setRechargeAmount(String(p.rs))}
                            className={`text-left p-3 rounded-lg border transition-colors hover:border-primary ${
                              rechargeAmount === String(p.rs) ? "border-primary bg-primary/10" : "bg-card"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-base font-bold text-primary">₹{p.rs}</span>
                              <Badge variant="outline" className="text-[10px]">
                                {p.validity}
                              </Badge>
                            </div>
                            <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{p.desc}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="py-12 text-center text-sm text-muted-foreground">
                      Live prepaid plans will appear here after detecting the operator &amp; circle.
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        )}

        {/* TAB: BBPS UTILITY BILL PAY */}
        {access.services.bbps && (
          <TabsContent value="bbps" className="mt-4 space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-primary" /> Bharat Bill Payment System (BBPS)
                </CardTitle>
                <CardDescription>Select a category, fetch live bill amount, and pay instantly from your wallet.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                {/* Category Pills */}
                <div className="flex flex-wrap gap-2">
                  {(bbpsCatsQuery.data?.categories ?? []).map((cat) => (
                    <Button
                      key={cat.cat_id}
                      type="button"
                      size="sm"
                      variant={selectedCatId === cat.cat_id ? "default" : "outline"}
                      onClick={() => {
                        setSelectedCatId(cat.cat_id);
                        setSelectedCatName(cat.category_name);
                        setSelectedBillerId("");
                        setSelectedBillerOpcode("");
                        setFetchedBill(null);
                      }}
                    >
                      {cat.category_name}
                    </Button>
                  ))}
                </div>

                {selectedCatId && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t">
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <Label>Select Biller ({selectedCatName})</Label>
                        <Select
                          value={selectedBillerId}
                          onValueChange={(val) => {
                            setSelectedBillerId(val);
                            const b = (bbpsBillersQuery.data?.billers ?? []).find((x) => String(x.id) === val);
                            if (b) {
                              setSelectedBillerOpcode(String(b.opcode ?? ""));
                              setSelectedBillerName(String(b.name ?? b.biller_name ?? b.opcode ?? ""));
                            }
                            setFetchedBill(null);
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder={bbpsBillersQuery.isLoading ? "Loading billers..." : "Choose biller"} />
                          </SelectTrigger>
                          <SelectContent>
                            {(bbpsBillersQuery.data?.billers ?? []).map((b) => (
                              <SelectItem key={String(b.id)} value={String(b.id)}>
                                {String(b.name ?? b.biller_name ?? b.opcode)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label>Consumer / Account Number (CUSTNO)</Label>
                        <Input
                          placeholder="Enter consumer number"
                          value={bbpsCustNo}
                          onChange={(e) => setBbpsCustNo(e.target.value)}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>Customer Mobile (Optional)</Label>
                        <Input
                          placeholder="10-digit mobile for receipt"
                          value={bbpsRefMobile}
                          onChange={(e) => setBbpsRefMobile(e.target.value.replace(/\D/g, "").slice(0, 10))}
                        />
                      </div>

                      <Button
                        type="button"
                        variant="secondary"
                        className="w-full"
                        disabled={!selectedBillerId || !bbpsCustNo.trim() || viewBillMutation.isPending}
                        onClick={() => viewBillMutation.mutate()}
                      >
                        <Search className="w-4 h-4 mr-2" />
                        {viewBillMutation.isPending ? "Fetching Bill..." : "Fetch Live Bill"}
                      </Button>
                    </div>

                    {/* Fetched Bill Preview + Pay */}
                    <div className="rounded-xl border p-4 bg-muted/20 space-y-4">
                      <div className="font-semibold text-sm flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" /> Bill Summary &amp; Payment
                      </div>

                      {fetchedBill ? (
                        <div className="space-y-2 text-xs bg-background/80 rounded-lg p-3 border">
                          {Object.entries(fetchedBill).map(([k, v]) => (
                            <div key={k} className="flex justify-between gap-2">
                              <span className="text-muted-foreground capitalize">{k.replace(/_/g, " ")}</span>
                              <span className="font-medium text-right">{String(v ?? "—")}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          Click <strong>Fetch Live Bill</strong> to pull due amount automatically, or enter amount directly for instant billers.
                        </p>
                      )}

                      <div className="space-y-1.5">
                        <Label>Payable Amount (INR)</Label>
                        <Input
                          type="number"
                          placeholder="Enter bill amount"
                          value={bbpsAmount}
                          onChange={(e) => setBbpsAmount(e.target.value)}
                        />
                      </div>

                      <Button
                        className="w-full"
                        disabled={!selectedBillerId || !bbpsCustNo.trim() || Number(bbpsAmount) < 1 || payBillMutation.isPending}
                        onClick={() => payBillMutation.mutate()}
                      >
                        <Send className="w-4 h-4 mr-2" />
                        {payBillMutation.isPending
                          ? "Paying Bill..."
                          : `Pay Bill ${bbpsAmount ? formatInrBanking(bbpsAmount) : ""}`}
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* TAB: INSTANT BANK PAYOUT */}
        {access.services.aepsPayout && (
          <TabsContent value="payout" className="mt-4">
            <Card className="max-w-2xl">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-primary" /> Instant Bank Settlement Payout
                </CardTitle>
                <CardDescription>
                  Transfer funds directly to any Indian bank account via IMPS, NEFT, or RTGS (minimum ₹300).
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Select Bank</Label>
                  <Select value={payoutBank} onValueChange={setPayoutBank}>
                    <SelectTrigger>
                      <SelectValue placeholder="Choose bank" />
                    </SelectTrigger>
                    <SelectContent>
                      {(payoutBanksQuery.data?.banks ?? []).map((b) => (
                        <SelectItem key={`${b.code}-${b.name}`} value={b.name}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Account Holder Name</Label>
                  <Input value={payoutName} onChange={(e) => setPayoutName(e.target.value)} placeholder="Full name as per bank" />
                </div>

                <div className="space-y-1.5">
                  <Label>Beneficiary Mobile</Label>
                  <Input
                    value={payoutMobile}
                    onChange={(e) => setPayoutMobile(e.target.value.replace(/\D/g, "").slice(0, 10))}
                    placeholder="10-digit mobile"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label>Bank Account Number</Label>
                  <Input value={payoutAccount} onChange={(e) => setPayoutAccount(e.target.value.trim())} placeholder="Account number" />
                </div>

                <div className="space-y-1.5">
                  <Label>IFSC Code</Label>
                  <Input
                    value={payoutIfsc}
                    onChange={(e) => setPayoutIfsc(e.target.value.toUpperCase().slice(0, 11))}
                    placeholder="e.g. HDFC0000123"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label>Transfer Mode</Label>
                  <Select value={payoutMode} onValueChange={(v) => setPayoutMode(v as "1" | "2" | "3")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1">IMPS (Instant 24×7)</SelectItem>
                      <SelectItem value="2">NEFT</SelectItem>
                      <SelectItem value="3">RTGS (₹2 Lakh+)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Account Type</Label>
                  <Select value={payoutAccType} onValueChange={(v) => setPayoutAccType(v as "saving" | "current")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="saving">Savings</SelectItem>
                      <SelectItem value="current">Current</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Amount (Minimum ₹300)</Label>
                  <Input
                    type="number"
                    placeholder="Enter settlement amount"
                    value={payoutAmount}
                    onChange={(e) => setPayoutAmount(e.target.value)}
                  />
                </div>

                <div className="sm:col-span-2">
                  <Button
                    className="w-full"
                    disabled={
                      !payoutBank ||
                      !payoutName.trim() ||
                      !payoutAccount.trim() ||
                      payoutIfsc.length !== 11 ||
                      payoutMobile.length !== 10 ||
                      Number(payoutAmount) < 300 ||
                      executePayoutMutation.isPending
                    }
                    onClick={() => executePayoutMutation.mutate()}
                  >
                    <Send className="w-4 h-4 mr-2" />
                    {executePayoutMutation.isPending
                      ? "Initiating Settlement..."
                      : `Send ${payoutAmount ? formatInrBanking(payoutAmount) : "Payout"}`}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* TAB: AEPS BANK 5 BIOMETRIC */}
        {access.services.aeps && (
          <TabsContent value="aeps" className="mt-4">
            <MerchantAepsPanel access={access} onReceipt={(txn) => setReceiptTxn(txn)} />
          </TabsContent>
        )}

        {/* TAB: DMT MONEY TRANSFER */}
        {access.services.dmt && (
          <TabsContent value="dmt" className="mt-4">
            <MerchantDmtPanel access={access} onReceipt={(txn) => setReceiptTxn(txn)} />
          </TabsContent>
        )}

        {/* TAB: HISTORY */}
        <TabsContent value="history" className="mt-4">
          <Card>
            <CardHeader className="pb-3 flex flex-row items-center justify-between">
              <CardTitle className="text-base">Recent Banking Transactions</CardTitle>
              <Button
                size="sm"
                variant="outline"
                onClick={() => qc.invalidateQueries({ queryKey: ["banking-merchant-txns"] })}
              >
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh
              </Button>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Txn ID &amp; Date</TableHead>
                    <TableHead>Service</TableHead>
                    <TableHead>Operator / Recipient</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Status &amp; Ref</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(txnsQuery.data?.transactions ?? []).map((t) => (
                    <TableRow key={t.id}>
                      <TableCell>
                        <div className="font-mono text-xs font-medium">{t.txnId}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {format(new Date(t.createdAt), "dd MMM yyyy, hh:mm a")}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-[10px]">
                          {serviceDisplayName(t.serviceType)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm font-medium">{t.operatorName}</div>
                        <div className="font-mono text-xs text-muted-foreground">{t.recipientIdentifier}</div>
                      </TableCell>
                      <TableCell>
                        <div className="font-semibold text-sm">{formatInrBanking(t.amountInr)}</div>
                        {Number(t.commissionInr) > 0 && (
                          <div className="text-[11px] text-emerald-400">+{formatInrBanking(t.commissionInr)} cashback</div>
                        )}
                        {Number(t.chargeInr) > 0 && (
                          <div className="text-[11px] text-amber-400">+{formatInrBanking(t.chargeInr)} fee</div>
                        )}
                      </TableCell>
                      <TableCell>
                        {txBadge(t.status)}
                        {t.referenceNo && (
                          <div className="font-mono text-[11px] text-muted-foreground mt-0.5">{t.referenceNo}</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right space-x-1">
                        {t.status === "PENDING" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            disabled={refreshStatusMutation.isPending}
                            onClick={() => refreshStatusMutation.mutate(t.txnId)}
                          >
                            <RefreshCw className="w-3 h-3 mr-1" /> Status
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setReceiptTxn(t)}>
                          <Printer className="w-3 h-3 mr-1" /> Receipt
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {!txnsQuery.isLoading && (txnsQuery.data?.transactions ?? []).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                        No transactions yet.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Printable Receipt Modal */}
      <Dialog open={Boolean(receiptTxn)} onOpenChange={(open) => !open && setReceiptTxn(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-400" /> RasoKart Transaction Receipt
            </DialogTitle>
            <DialogDescription>Official confirmation for your records.</DialogDescription>
          </DialogHeader>
          {receiptTxn && (
            <div className="space-y-2.5 text-sm border rounded-lg p-4 bg-muted/20">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Transaction ID</span>
                <span className="font-mono font-semibold">{receiptTxn.txnId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Service</span>
                <span className="font-medium">{serviceDisplayName(receiptTxn.serviceType)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Operator / Bank</span>
                <span>{receiptTxn.operatorName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Recipient</span>
                <span className="font-mono">{receiptTxn.recipientIdentifier}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Amount</span>
                <span className="font-bold text-base">{formatInrBanking(receiptTxn.amountInr)}</span>
              </div>
              {Number(receiptTxn.commissionInr) > 0 && (
                <div className="flex justify-between text-emerald-400">
                  <span>Commission Earned</span>
                  <span>+{formatInrBanking(receiptTxn.commissionInr)}</span>
                </div>
              )}
              {Number(receiptTxn.chargeInr) > 0 && (
                <div className="flex justify-between text-amber-400">
                  <span>Service Fee</span>
                  <span>+{formatInrBanking(receiptTxn.chargeInr)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">Status</span>
                {txBadge(receiptTxn.status)}
              </div>
              {receiptTxn.referenceNo && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Operator / UTR Ref</span>
                  <span className="font-mono">{receiptTxn.referenceNo}</span>
                </div>
              )}
              <div className="flex justify-between text-xs text-muted-foreground pt-2 border-t">
                <span>Timestamp</span>
                <span>{format(new Date(receiptTxn.createdAt), "dd MMM yyyy, hh:mm:ss a")}</span>
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            {hasThermalBridge && receiptTxn && (
              <Button
                variant="secondary"
                onClick={() => {
                  try {
                    const dispatched = window.RasoKartPrinterBridge?.printReceipt?.(
                      buildThermalReceiptText(receiptTxn),
                    );
                    if (dispatched !== true) {
                      toast.error("Thermal printer unavailable — turn on Bluetooth and grant permission");
                      return;
                    }
                    toast.success("Sent to Bluetooth 58mm thermal printer");
                  } catch {
                    toast.error("Thermal printer unavailable — check Bluetooth pairing");
                  }
                }}
              >
                <Printer className="w-4 h-4 mr-1.5" /> Thermal 58mm Print
              </Button>
            )}
            <Button variant="outline" onClick={() => window.print()}>
              <Printer className="w-4 h-4 mr-1.5" /> Print Receipt
            </Button>
            <Button onClick={() => setReceiptTxn(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
