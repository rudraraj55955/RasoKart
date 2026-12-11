import { useState } from "react";
import { useListPlans, useCreatePlan, useUpdatePlan, useDeletePlan, getListPlansQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Pencil, Trash2, PlusCircle, Search, Infinity, KeyRound, Webhook, Percent, CheckCircle2, XCircle, Network, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import type { Plan } from "@workspace/api-client-react";
import { RasoConfirmModal } from "@/components/ui/raso-confirm-modal";

interface PricingObj { qr: { monthly: number; perTx: number }; va: { monthly: number; perTx: number } }
const DEFAULT_PRICING: PricingObj = { qr: { monthly: 0, perTx: 0 }, va: { monthly: 0, perTx: 0 } };

function parsePricing(raw: string): PricingObj {
  try { return { ...DEFAULT_PRICING, ...JSON.parse(raw) }; } catch { return DEFAULT_PRICING; }
}

function LimitCell({ value }: { value: number }) {
  if (value >= 999) return <span className="flex items-center gap-1 text-emerald-400"><Infinity className="w-3.5 h-3.5" /></span>;
  return <span>{value}</span>;
}

interface PlanFormState {
  name: string;
  description: string;
  price: string;
  monthlyFee: string;
  yearlyFee: string;
  setupFee: string;
  pricing: PricingObj;
  features: string;
  customFeatures: string;
  dynamicQrLimit: number;
  staticQrLimit: number;
  virtualAccountLimit: number;
  paymentLinkLimit: number;
  payoutLimit: number;
  dailyTransactionLimit: number;
  monthlyTransactionLimit: number;
  settlementFee: string;
  depositFee: string;
  apiAccess: boolean;
  webhookAccess: boolean;
  providerAccess: boolean;
  isActive: boolean;
}

const DEFAULT_FORM: PlanFormState = {
  name: "", description: "", price: "0", monthlyFee: "0", yearlyFee: "0", setupFee: "0",
  pricing: DEFAULT_PRICING, features: "", customFeatures: "",
  dynamicQrLimit: 10, staticQrLimit: 10, virtualAccountLimit: 5,
  paymentLinkLimit: 10, payoutLimit: 20,
  dailyTransactionLimit: 999, monthlyTransactionLimit: 9999,
  settlementFee: "2.0", depositFee: "0.0",
  apiAccess: true, webhookAccess: true, providerAccess: false, isActive: true,
};

export default function AdminPlans() {
  const qc = useQueryClient();
  const { data: plans, isLoading } = useListPlans();
  const createMutation = useCreatePlan();
  const updateMutation = useUpdatePlan();
  const deleteMutation = useDeletePlan();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editPlan, setEditPlan] = useState<Plan | null>(null);
  const [viewPlan, setViewPlan] = useState<Plan | null>(null);
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<PlanFormState>(DEFAULT_FORM);

  const allPlans = plans ?? [];
  const activePlansCount = allPlans.filter((p) => p.isActive).length;
  const inactivePlansCount = allPlans.length - activePlansCount;
  const freePlansCount = allPlans.filter((p) => Number(p.monthlyFee || 0) === 0).length;
  const paidPlansCount = allPlans.length - freePlansCount;

  const trimmedSearch = search.trim().toLowerCase();
  const filteredPlans = allPlans
    .filter((p) => {
      if (statusFilter === "active" && !p.isActive) return false;
      if (statusFilter === "inactive" && p.isActive) return false;
      if (!trimmedSearch) return true;
      return (
        p.name.toLowerCase().includes(trimmedSearch) ||
        (p.description ?? "").toLowerCase().includes(trimmedSearch)
      );
    })
    .sort((a, b) => {
      if (!trimmedSearch) return 0;
      const aStarts = a.name.toLowerCase().startsWith(trimmedSearch) ? 0 : 1;
      const bStarts = b.name.toLowerCase().startsWith(trimmedSearch) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return a.name.localeCompare(b.name);
    });

  const setField = <K extends keyof PlanFormState>(key: K, value: PlanFormState[K]) =>
    setForm(f => ({ ...f, [key]: value }));

  const openCreate = () => { setEditPlan(null); setForm(DEFAULT_FORM); setDialogOpen(true); };
  const openEdit = (plan: Plan) => {
    setEditPlan(plan);
    setForm({
      name: plan.name,
      description: plan.description ?? "",
      price: plan.price ?? "0",
      monthlyFee: plan.monthlyFee ?? plan.price ?? "0",
      yearlyFee: plan.yearlyFee ?? "0",
      setupFee: plan.setupFee ?? "0",
      pricing: parsePricing(plan.pricing),
      features: plan.features,
      customFeatures: plan.customFeatures ?? "",
      dynamicQrLimit: plan.dynamicQrLimit,
      staticQrLimit: plan.staticQrLimit,
      virtualAccountLimit: plan.virtualAccountLimit,
      paymentLinkLimit: plan.paymentLinkLimit,
      payoutLimit: plan.payoutLimit,
      dailyTransactionLimit: plan.dailyTransactionLimit,
      monthlyTransactionLimit: plan.monthlyTransactionLimit,
      settlementFee: plan.settlementFee,
      depositFee: plan.depositFee,
      apiAccess: plan.apiAccess,
      webhookAccess: plan.webhookAccess,
      providerAccess: plan.providerAccess ?? false,
      isActive: plan.isActive,
    });
    setDialogOpen(true);
  };

  const buildPayload = () => ({
    name: form.name,
    description: form.description || null,
    price: form.monthlyFee || "0",
    monthlyFee: form.monthlyFee || "0",
    yearlyFee: form.yearlyFee || "0",
    setupFee: form.setupFee || "0",
    pricing: JSON.stringify(form.pricing),
    features: form.features || "[]",
    customFeatures: form.customFeatures || "[]",
    dynamicQrLimit: form.dynamicQrLimit,
    staticQrLimit: form.staticQrLimit,
    virtualAccountLimit: form.virtualAccountLimit,
    paymentLinkLimit: form.paymentLinkLimit,
    payoutLimit: form.payoutLimit,
    dailyTransactionLimit: form.dailyTransactionLimit,
    monthlyTransactionLimit: form.monthlyTransactionLimit,
    settlementFee: form.settlementFee,
    depositFee: form.depositFee,
    apiAccess: form.apiAccess,
    webhookAccess: form.webhookAccess,
    providerAccess: form.providerAccess,
    isActive: form.isActive,
  });

  const handleSave = () => {
    const payload = buildPayload();
    if (editPlan) {
      updateMutation.mutate({ id: editPlan.id, data: payload }, {
        onSuccess: () => { toast.success("Plan updated"); setDialogOpen(false); qc.invalidateQueries({ queryKey: getListPlansQueryKey() }); },
        onError: () => toast.error("Failed to update plan"),
      });
    } else {
      createMutation.mutate({ data: payload }, {
        onSuccess: () => { toast.success("Plan created"); setDialogOpen(false); qc.invalidateQueries({ queryKey: getListPlansQueryKey() }); },
        onError: () => toast.error("Failed to create plan"),
      });
    }
  };

  const [confirmDelete, setConfirmDelete] = useState<{ id: number; name: string } | null>(null);

  const handleDelete = (id: number, name: string) => {
    setConfirmDelete({ id, name });
  };

  const doDelete = () => {
    if (!confirmDelete) return;
    deleteMutation.mutate({ id: confirmDelete.id }, {
      onSuccess: () => { toast.success("Plan deleted"); setConfirmDelete(null); qc.invalidateQueries({ queryKey: getListPlansQueryKey() }); },
      onError: () => { toast.error("Failed to delete"); setConfirmDelete(null); },
    });
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Plans</h1>
          <p className="text-muted-foreground mt-1">Manage subscription plans, feature limits, and fees</p>
        </div>
        <Button onClick={openCreate} size="sm" className="w-full sm:w-auto"><PlusCircle className="w-4 h-4 mr-2" />Create Plan</Button>
      </div>

      {/* Clickable Plan KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setStatusFilter("all")}
          className="block w-full text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Card className={`cursor-pointer transition-all hover:border-primary/60 ${statusFilter === "all" ? "ring-2 ring-primary/60 border-primary/70" : "border-border/50"}`}>
            <CardContent className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Total Plans</p>
              <p className="text-2xl font-bold mt-1 tabular-nums">{allPlans.length}</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">{freePlansCount} free · {paidPlansCount} paid</p>
            </CardContent>
          </Card>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "active" ? "all" : "active")}
          className="block w-full text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <Card className={`cursor-pointer border-emerald-500/25 bg-emerald-500/5 transition-all hover:border-emerald-400/70 ${statusFilter === "active" ? "ring-2 ring-emerald-400/70 border-emerald-400" : ""}`}>
            <CardContent className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-emerald-400/90">Active</p>
              <p className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">{activePlansCount}</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Available for assignment</p>
            </CardContent>
          </Card>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "inactive" ? "all" : "inactive")}
          className="block w-full text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <Card className={`cursor-pointer border-amber-500/25 bg-amber-500/5 transition-all hover:border-amber-400/70 ${statusFilter === "inactive" ? "ring-2 ring-amber-400/70 border-amber-400" : ""}`}>
            <CardContent className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-amber-400/90">Inactive</p>
              <p className="text-2xl font-bold text-amber-400 mt-1 tabular-nums">{inactivePlansCount}</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Archived / hidden</p>
            </CardContent>
          </Card>
        </button>
        <button
          type="button"
          onClick={openCreate}
          className="block w-full text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
        >
          <Card className="cursor-pointer border-dashed border-cyan-500/35 bg-cyan-500/5 transition-all hover:border-cyan-400/70 hover:bg-cyan-500/10 h-full">
            <CardContent className="p-4 flex flex-col justify-center h-full">
              <p className="text-[11px] uppercase tracking-wider text-cyan-300">Quick Action</p>
              <p className="text-sm font-semibold text-white mt-1 flex items-center gap-1.5">
                <PlusCircle className="w-4 h-4 text-cyan-400" /> Add New Plan
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Configure limits &amp; fees</p>
            </CardContent>
          </Card>
        </button>
      </div>

      {/* Search + Status Filter Tabs (Active -> Inactive -> All) */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search plans (e.g. S, Silver, Gold)..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="flex items-center gap-1 flex-wrap">
          {(["active", "inactive", "all"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              data-no-touch-expand
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 rounded-md text-xs sm:text-sm transition-colors border ${
                statusFilter === tab
                  ? tab === "active"
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : tab === "inactive"
                      ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                      : "bg-primary text-primary-foreground border-primary"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/50 border-transparent"
              }`}
            >
              {tab === "all" ? "All" : tab.charAt(0).toUpperCase() + tab.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Zero-horizontal-scroll KPI Plan Cards Grid (all screen sizes) — click any plan for full detail strategy modal */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {isLoading ? (
          [1, 2, 3, 4, 5, 6].map((i) => (
            <Card key={i}>
              <CardContent className="p-5">
                <div className="h-36 bg-muted/50 animate-pulse rounded" />
              </CardContent>
            </Card>
          ))
        ) : filteredPlans.length === 0 ? (
          <div className="col-span-full text-center text-muted-foreground py-12 border border-dashed border-border/60 rounded-xl">
            No plans match this filter
          </div>
        ) : (
          filteredPlans.map((plan) => (
            <Card
              key={plan.id}
              role="button"
              tabIndex={0}
              onClick={() => setViewPlan(plan)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setViewPlan(plan);
                }
              }}
              className="group cursor-pointer transition-all hover:border-primary/60 hover:bg-card/90 flex flex-col justify-between"
            >
              <CardContent className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-base truncate">{plan.name}</p>
                      <ChevronRight className="w-4 h-4 text-muted-foreground opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all shrink-0" />
                    </div>
                    {plan.description && (
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{plan.description}</p>
                    )}
                  </div>
                  <Badge
                    variant={plan.isActive ? "outline" : "secondary"}
                    className={`shrink-0 ${plan.isActive ? "text-emerald-400 border-emerald-500/30" : ""}`}
                  >
                    {plan.isActive ? "Active" : "Inactive"}
                  </Badge>
                </div>

                <div className="grid grid-cols-2 gap-3 rounded-lg border border-border/40 bg-background/40 p-3 text-sm">
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground font-medium">Monthly</p>
                    <p className="font-mono font-bold text-base mt-0.5">
                      {Number(plan.monthlyFee || 0) === 0 ? (
                        <span className="text-emerald-400">Free</span>
                      ) : (
                        `₹${parseInt(plan.monthlyFee).toLocaleString()}`
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground font-medium">Yearly</p>
                    <p className="font-mono font-semibold text-muted-foreground mt-0.5">
                      {Number(plan.yearlyFee || 0) === 0 ? "—" : `₹${parseInt(plan.yearlyFee).toLocaleString()}`}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground font-medium">Setup / Settlement</p>
                    <p className="font-mono text-xs mt-0.5">
                      {Number(plan.setupFee || 0) === 0 ? "₹0" : `₹${parseInt(plan.setupFee).toLocaleString()}`} · {plan.settlementFee}%
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground font-medium">DQR / VA Limits</p>
                    <div className="font-mono text-xs mt-0.5 flex items-center gap-1.5">
                      <LimitCell value={plan.dynamicQrLimit} />
                      <span className="text-muted-foreground">/</span>
                      <LimitCell value={plan.virtualAccountLimit} />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/40">
                  <div className="flex flex-wrap gap-2 text-[11px]">
                    <span className={plan.apiAccess ? "text-emerald-400" : "text-muted-foreground/50"}>
                      API {plan.apiAccess ? "✓" : "✗"}
                    </span>
                    <span className={plan.webhookAccess ? "text-emerald-400" : "text-muted-foreground/50"}>
                      WH {plan.webhookAccess ? "✓" : "✗"}
                    </span>
                    <span className={plan.providerAccess ? "text-emerald-400" : "text-muted-foreground/50"}>
                      Provider {plan.providerAccess ? "✓" : "✗"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    <Button
                      size="sm"
                      variant="outline"
                      data-no-touch-expand
                      className="h-7 px-2.5 text-xs"
                      onClick={() => openEdit(plan)}
                    >
                      <Pencil className="w-3 h-3 mr-1" /> Edit
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      data-no-touch-expand
                      className="h-7 w-7 text-rose-500 hover:text-rose-400 hover:bg-rose-500/10"
                      onClick={() => handleDelete(plan.id, plan.name)}
                      title="Delete plan"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      {/* Plan Full Details & Strategy Modal (opened by clicking any Plan KPI card) */}
      <Dialog open={Boolean(viewPlan)} onOpenChange={(open) => !open && setViewPlan(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-3 pr-6">
              <span>{viewPlan?.name} — Plan Details &amp; Limits</span>
              {viewPlan && (
                <Badge
                  variant={viewPlan.isActive ? "outline" : "secondary"}
                  className={viewPlan.isActive ? "text-emerald-400 border-emerald-500/30" : ""}
                >
                  {viewPlan.isActive ? "Active" : "Inactive"}
                </Badge>
              )}
            </DialogTitle>
          </DialogHeader>
          {viewPlan && (
            <div className="space-y-4 py-1 text-sm">
              {viewPlan.description && (
                <p className="text-muted-foreground">{viewPlan.description}</p>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                  <p className="text-[10px] uppercase text-muted-foreground">Monthly Fee</p>
                  <p className="font-mono font-bold text-base mt-1">
                    {Number(viewPlan.monthlyFee || 0) === 0 ? "Free" : `₹${parseInt(viewPlan.monthlyFee).toLocaleString()}`}
                  </p>
                </div>
                <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                  <p className="text-[10px] uppercase text-muted-foreground">Yearly Fee</p>
                  <p className="font-mono font-bold text-base mt-1">
                    {Number(viewPlan.yearlyFee || 0) === 0 ? "—" : `₹${parseInt(viewPlan.yearlyFee).toLocaleString()}`}
                  </p>
                </div>
                <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                  <p className="text-[10px] uppercase text-muted-foreground">Setup Fee</p>
                  <p className="font-mono font-bold text-base mt-1">
                    {Number(viewPlan.setupFee || 0) === 0 ? "Free" : `₹${parseInt(viewPlan.setupFee).toLocaleString()}`}
                  </p>
                </div>
              </div>

              <Separator />

              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2.5">
                  Resource &amp; Transaction Limits
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="rounded-lg border border-border/40 p-2.5">
                    <p className="text-muted-foreground">Dynamic QR</p>
                    <div className="font-mono font-semibold text-sm mt-0.5"><LimitCell value={viewPlan.dynamicQrLimit} /></div>
                  </div>
                  <div className="rounded-lg border border-border/40 p-2.5">
                    <p className="text-muted-foreground">Static QR</p>
                    <div className="font-mono font-semibold text-sm mt-0.5"><LimitCell value={viewPlan.staticQrLimit} /></div>
                  </div>
                  <div className="rounded-lg border border-border/40 p-2.5">
                    <p className="text-muted-foreground">Virtual Accounts</p>
                    <div className="font-mono font-semibold text-sm mt-0.5"><LimitCell value={viewPlan.virtualAccountLimit} /></div>
                  </div>
                  <div className="rounded-lg border border-border/40 p-2.5">
                    <p className="text-muted-foreground">Payment Links</p>
                    <div className="font-mono font-semibold text-sm mt-0.5"><LimitCell value={viewPlan.paymentLinkLimit} /></div>
                  </div>
                  <div className="rounded-lg border border-border/40 p-2.5">
                    <p className="text-muted-foreground">Payout Limit</p>
                    <div className="font-mono font-semibold text-sm mt-0.5"><LimitCell value={viewPlan.payoutLimit} /></div>
                  </div>
                  <div className="rounded-lg border border-border/40 p-2.5">
                    <p className="text-muted-foreground">Daily Txns</p>
                    <div className="font-mono font-semibold text-sm mt-0.5"><LimitCell value={viewPlan.dailyTransactionLimit} /></div>
                  </div>
                  <div className="rounded-lg border border-border/40 p-2.5">
                    <p className="text-muted-foreground">Settlement Fee</p>
                    <p className="font-mono font-semibold text-sm mt-0.5">{viewPlan.settlementFee}%</p>
                  </div>
                  <div className="rounded-lg border border-border/40 p-2.5">
                    <p className="text-muted-foreground">Deposit Fee</p>
                    <p className="font-mono font-semibold text-sm mt-0.5">{viewPlan.depositFee}%</p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <Badge variant="outline" className={viewPlan.apiAccess ? "border-emerald-500/40 text-emerald-300" : "text-muted-foreground"}>
                  {viewPlan.apiAccess ? <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> : <XCircle className="w-3.5 h-3.5 mr-1" />}
                  API Access
                </Badge>
                <Badge variant="outline" className={viewPlan.webhookAccess ? "border-emerald-500/40 text-emerald-300" : "text-muted-foreground"}>
                  {viewPlan.webhookAccess ? <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> : <XCircle className="w-3.5 h-3.5 mr-1" />}
                  Webhooks
                </Badge>
                <Badge variant="outline" className={viewPlan.providerAccess ? "border-emerald-500/40 text-emerald-300" : "text-muted-foreground"}>
                  {viewPlan.providerAccess ? <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> : <XCircle className="w-3.5 h-3.5 mr-1" />}
                  Multi-Provider Access
                </Badge>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setViewPlan(null)}>Close</Button>
            {viewPlan && (
              <Button
                onClick={() => {
                  const target = viewPlan;
                  setViewPlan(null);
                  openEdit(target);
                }}
              >
                <Pencil className="w-4 h-4 mr-1.5" /> Edit Plan
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-3xl max-h-[calc(100dvh-4rem)] overflow-y-auto">
          <DialogHeader><DialogTitle>{editPlan ? "Edit Plan" : "Create Plan"}</DialogTitle></DialogHeader>
          <div className="space-y-5 py-2">

            {/* Basic */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Plan Name *</Label>
                <Input placeholder="e.g. Starter, Silver, Gold..." value={form.name} onChange={e => setField("name", e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Monthly Fee (₹)</Label>
                <Input type="number" min={0} placeholder="0 = Free" value={form.monthlyFee} onChange={e => { setField("monthlyFee", e.target.value); }} />
              </div>
              <div className="space-y-1.5">
                <Label>Yearly Fee (₹)</Label>
                <Input type="number" min={0} placeholder="0 = not offered" value={form.yearlyFee} onChange={e => setField("yearlyFee", e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Setup Fee (₹)</Label>
                <Input type="number" min={0} placeholder="0 = no setup fee" value={form.setupFee} onChange={e => setField("setupFee", e.target.value)} />
              </div>
              <div className="space-y-1.5 col-span-2">
                <Label>Description</Label>
                <Textarea placeholder="Brief description..." rows={2} value={form.description} onChange={e => setField("description", e.target.value)} />
              </div>
            </div>

            <Separator />

            {/* Feature Limits */}
            <div>
              <p className="text-sm font-semibold mb-3">Feature Limits <span className="text-muted-foreground font-normal">(set 999 = unlimited)</span></p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {[
                  { label: "Dynamic QR Limit", key: "dynamicQrLimit" as const },
                  { label: "Static QR Limit", key: "staticQrLimit" as const },
                  { label: "Virtual Account Limit", key: "virtualAccountLimit" as const },
                  { label: "Payment Link Limit", key: "paymentLinkLimit" as const },
                  { label: "Payout Limit", key: "payoutLimit" as const },
                ].map(({ label, key }) => (
                  <div key={key} className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">{label}</Label>
                    <Input type="number" min={0} value={form[key] as number} onChange={e => setField(key, parseInt(e.target.value) || 0)} />
                  </div>
                ))}
              </div>
            </div>

            {/* Transaction Limits */}
            <div>
              <p className="text-sm font-semibold mb-3">Transaction Limits</p>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Daily Transaction Limit</Label>
                  <Input type="number" min={0} value={form.dailyTransactionLimit} onChange={e => setField("dailyTransactionLimit", parseInt(e.target.value) || 0)} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Monthly Transaction Limit</Label>
                  <Input type="number" min={0} value={form.monthlyTransactionLimit} onChange={e => setField("monthlyTransactionLimit", parseInt(e.target.value) || 0)} />
                </div>
              </div>
            </div>

            <Separator />

            {/* Fees */}
            <div>
              <p className="text-sm font-semibold mb-3">Transaction Fees</p>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="flex items-center gap-1 text-xs text-muted-foreground"><Percent className="w-3 h-3" /> Settlement Fee (%)</Label>
                  <Input placeholder="e.g. 1.5" value={form.settlementFee} onChange={e => setField("settlementFee", e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label className="flex items-center gap-1 text-xs text-muted-foreground"><Percent className="w-3 h-3" /> Deposit Fee (%)</Label>
                  <Input placeholder="e.g. 0.5" value={form.depositFee} onChange={e => setField("depositFee", e.target.value)} />
                </div>
              </div>
            </div>

            <Separator />

            {/* Feature Access */}
            <div>
              <p className="text-sm font-semibold mb-3">Feature Access</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="flex items-center justify-between p-3 rounded-lg border border-border/50 bg-muted/20">
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-muted-foreground" />
                    <Label className="text-sm cursor-pointer">API Access</Label>
                  </div>
                  <Switch checked={form.apiAccess} onCheckedChange={v => setField("apiAccess", v)} />
                </div>
                <div className="flex items-center justify-between p-3 rounded-lg border border-border/50 bg-muted/20">
                  <div className="flex items-center gap-2">
                    <Webhook className="w-4 h-4 text-muted-foreground" />
                    <Label className="text-sm cursor-pointer">Webhooks</Label>
                  </div>
                  <Switch checked={form.webhookAccess} onCheckedChange={v => setField("webhookAccess", v)} />
                </div>
                <div className="flex items-center justify-between p-3 rounded-lg border border-border/50 bg-muted/20">
                  <div className="flex items-center gap-2">
                    <Network className="w-4 h-4 text-muted-foreground" />
                    <Label className="text-sm cursor-pointer">Provider Access</Label>
                  </div>
                  <Switch checked={form.providerAccess} onCheckedChange={v => setField("providerAccess", v)} />
                </div>
                <div className="flex items-center justify-between p-3 rounded-lg border border-border/50 bg-muted/20">
                  <Label className="text-sm cursor-pointer">Plan Active</Label>
                  <Switch checked={form.isActive} onCheckedChange={v => setField("isActive", v)} />
                </div>
              </div>
            </div>

            <Separator />

            {/* Per-Tx Pricing */}
            <div>
              <p className="text-sm font-semibold mb-3">Per-Transaction Pricing</p>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2 p-3 rounded-lg bg-muted/30">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">QR Pricing</p>
                  <div className="space-y-2">
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Monthly (₹)</Label>
                      <Input type="number" value={form.pricing.qr.monthly} onChange={e => setField("pricing", { ...form.pricing, qr: { ...form.pricing.qr, monthly: parseFloat(e.target.value) || 0 } })} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Per Transaction (₹)</Label>
                      <Input type="number" value={form.pricing.qr.perTx} onChange={e => setField("pricing", { ...form.pricing, qr: { ...form.pricing.qr, perTx: parseFloat(e.target.value) || 0 } })} />
                    </div>
                  </div>
                </div>
                <div className="space-y-2 p-3 rounded-lg bg-muted/30">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Virtual Account Pricing</p>
                  <div className="space-y-2">
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Monthly (₹)</Label>
                      <Input type="number" value={form.pricing.va.monthly} onChange={e => setField("pricing", { ...form.pricing, va: { ...form.pricing.va, monthly: parseFloat(e.target.value) || 0 } })} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Per Transaction (₹)</Label>
                      <Input type="number" value={form.pricing.va.perTx} onChange={e => setField("pricing", { ...form.pricing, va: { ...form.pricing.va, perTx: parseFloat(e.target.value) || 0 } })} />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <Separator />

            <div className="space-y-1.5">
              <Label>Standard Features (JSON array)</Label>
              <Textarea placeholder='["API Access", "Priority Support", "Custom Webhooks"]' rows={2} value={form.features} onChange={e => setField("features", e.target.value)} />
              <p className="text-xs text-muted-foreground">JSON array of feature strings shown on merchant plan page.</p>
            </div>

            <div className="space-y-1.5">
              <Label>Custom Features / Add-ons (JSON array)</Label>
              <Textarea placeholder='["T+1 settlement", "Dedicated manager", "Custom SLA"]' rows={2} value={form.customFeatures} onChange={e => setField("customFeatures", e.target.value)} />
              <p className="text-xs text-muted-foreground">Extra premium features negotiated per plan.</p>
            </div>

          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={!form.name.trim() || isPending}>
              {isPending ? "Saving..." : editPlan ? "Update Plan" : "Create Plan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RasoConfirmModal
        open={confirmDelete != null}
        onOpenChange={v => { if (!v) setConfirmDelete(null); }}
        variant="destructive"
        title="Delete Plan"
        description={confirmDelete ? `Delete plan "${confirmDelete.name}"? This will unassign it from any merchants currently on this plan.` : ""}
        confirmLabel="Delete Plan"
        onConfirm={doDelete}
        loading={deleteMutation.isPending}
      />
    </div>
  );
}
