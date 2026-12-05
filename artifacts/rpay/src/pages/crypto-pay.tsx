import { useState, useMemo, useEffect } from "react";
import { useParams } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { QRCodeCanvas } from "qrcode.react";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Coins,
  Copy,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ShieldCheck,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RasoKartLogo } from "@/components/ui/rasokart-logo";
import {
  cryptoFetch,
  formatInr,
  formatCryptoAmount,
  getExplorerTxUrl,
  copyToClipboard,
} from "@/lib/crypto-helpers";

interface PublicAsset {
  id: number;
  symbol: string;
  network: string;
  name: string;
  inrRate: number;
  minDeposit: number;
  maxDeposit: number;
  depositFeePct: number;
  confirmationsRequired: number;
}

interface PublicLinkResponse {
  link: {
    slug: string;
    title: string;
    description: string | null;
    merchantName: string;
    amountInr: number | null;
    isSingleUse: boolean;
    status: "active" | "paused" | "paid" | "expired";
    expiresAt: string | null;
  };
  enabled: boolean;
  assets: PublicAsset[];
}

interface PublicOrder {
  publicToken: string;
  referenceId: string;
  symbol: string;
  network: string;
  cryptoAmount: number;
  inrRate?: number;
  inrAmount: number;
  destinationAddress: string;
  status: "pending" | "submitted" | "completed" | "rejected" | "expired";
  txHash: string | null;
  expiresAt: string | null;
  reviewedAt?: string | null;
}

export default function CryptoPayPage() {
  const params = useParams<{ slug: string }>();
  const slug = params.slug ?? "";

  const storageKey = slug ? `rasokart_crypto_order_${slug}` : "";
  const [selectedAssetId, setSelectedAssetId] = useState<number | null>(null);
  const [customInr, setCustomInr] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [activeToken, setActiveToken] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const fromUrl = new URLSearchParams(window.location.search).get("order")?.trim();
    if (fromUrl && /^[a-f0-9]{48}$/.test(fromUrl)) return fromUrl;
    if (!slug) return null;
    try {
      const raw = localStorage.getItem(`rasokart_crypto_order_${slug}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { token?: string; expiresAt?: string | null };
      if (parsed.token && /^[a-f0-9]{48}$/.test(parsed.token)) {
        if (!parsed.expiresAt || new Date(parsed.expiresAt).getTime() > Date.now() - 24 * 3600 * 1000) {
          return parsed.token;
        }
      }
    } catch {}
    return null;
  });
  const [activeOrder, setActiveOrder] = useState<PublicOrder | null>(null);
  const [txHash, setTxHash] = useState("");
  const [senderAddress, setSenderAddress] = useState("");

  function persistOrderToken(token: string | null, expiresAt?: string | null) {
    setActiveToken(token);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (token) {
      url.searchParams.set("order", token);
      if (storageKey) {
        try {
          localStorage.setItem(storageKey, JSON.stringify({ token, expiresAt: expiresAt ?? null }));
        } catch {}
      }
    } else {
      url.searchParams.delete("order");
      if (storageKey) {
        try {
          localStorage.removeItem(storageKey);
        } catch {}
      }
    }
    window.history.replaceState({}, "", url.toString());
  }

  const { data, isLoading, error } = useQuery<PublicLinkResponse>({
    queryKey: ["/api/public/crypto/links", slug],
    enabled: Boolean(slug),
    queryFn: () => cryptoFetch<PublicLinkResponse>(`/api/public/crypto/links/${encodeURIComponent(slug)}`),
  });

  const resolvedToken = activeOrder?.publicToken ?? activeToken;

  const { data: polledOrder, refetch: refetchOrder, isError: orderLookupFailed } = useQuery<{ order: PublicOrder }>({
    queryKey: ["/api/public/crypto/orders", resolvedToken],
    enabled: Boolean(resolvedToken),
    refetchInterval: (q) => {
      const st = q.state.data?.order?.status;
      return st === "completed" || st === "rejected" || st === "expired" ? false : 10_000;
    },
    queryFn: () =>
      cryptoFetch<{ order: PublicOrder }>(
        `/api/public/crypto/orders/${encodeURIComponent(resolvedToken!)}`,
      ),
  });

  useEffect(() => {
    if (orderLookupFailed && !activeOrder) {
      persistOrderToken(null);
    }
  }, [orderLookupFailed, activeOrder]);

  const currentOrder = polledOrder?.order ?? activeOrder;
  const assets = data?.assets ?? [];
  const selectedAsset = assets.find((a) => a.id === selectedAssetId) ?? assets[0] ?? null;

  const effectiveInr = useMemo(() => {
    if (data?.link.amountInr != null) return data.link.amountInr;
    const n = Number(customInr);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [data?.link.amountInr, customInr]);

  const estimatedCrypto = useMemo(() => {
    if (!selectedAsset || effectiveInr <= 0 || selectedAsset.inrRate <= 0) return 0;
    return Math.round((effectiveInr / selectedAsset.inrRate) * 1e8) / 1e8;
  }, [selectedAsset, effectiveInr]);

  const createOrderMutation = useMutation({
    mutationFn: () => {
      if (!selectedAsset) throw new Error("Select a coin & network");
      return cryptoFetch<{ order: PublicOrder }>(
        `/api/public/crypto/links/${encodeURIComponent(slug)}/orders`,
        {
          method: "POST",
          body: JSON.stringify({
            assetId: selectedAsset.id,
            inrAmount: effectiveInr,
            customerName: customerName.trim() || undefined,
            customerEmail: customerEmail.trim() || undefined,
          }),
        },
      );
    },
    onSuccess: (res) => {
      setActiveOrder(res.order);
      persistOrderToken(res.order.publicToken, res.order.expiresAt);
      setTxHash("");
      setSenderAddress("");
      toast.success("Rate locked for 30 minutes — send exact crypto and submit TXID");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const submitTxMutation = useMutation({
    mutationFn: () => {
      if (!currentOrder) throw new Error("No active order");
      return cryptoFetch<{ order: PublicOrder }>(
        `/api/public/crypto/orders/${encodeURIComponent(currentOrder.publicToken)}/submit-tx`,
        {
          method: "POST",
          body: JSON.stringify({
            txHash: txHash.trim(),
            senderAddress: senderAddress.trim() || undefined,
          }),
        },
      );
    },
    onSuccess: (res) => {
      setActiveOrder(res.order);
      toast.success("TXID submitted — verification in progress");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="text-sm text-muted-foreground">Loading crypto checkout…</div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <Card className="max-w-md w-full border-border/60">
          <CardContent className="py-10 text-center space-y-3">
            <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
            <h1 className="text-lg font-bold">Payment Link Unavailable</h1>
            <p className="text-xs text-muted-foreground">
              {(error as Error)?.message ?? "This crypto payment link does not exist or has expired."}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { link, enabled } = data;
  const isPayable = enabled && link.status === "active" && assets.length > 0;
  const explorerUrl = currentOrder ? getExplorerTxUrl(currentOrder.network, currentOrder.txHash) : null;

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-lg space-y-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <RasoKartLogo size={26} />
            <span className="font-bold text-sm tracking-tight">RasoKart Crypto Pay</span>
          </div>
          <Badge variant="outline" className="text-[11px] border-cyan-500/30 text-cyan-400 gap-1">
            <ShieldCheck className="w-3.5 h-3.5" />
            Verified Checkout
          </Badge>
        </div>

        <Card className="border-border/70 bg-card/80 shadow-xl">
          <CardHeader className="border-b border-border/50 pb-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Paying {link.merchantName}
                </p>
                <CardTitle className="text-xl mt-0.5">{link.title}</CardTitle>
                {link.description && (
                  <CardDescription className="text-xs mt-1">{link.description}</CardDescription>
                )}
              </div>
              {link.amountInr != null && (
                <div className="text-right shrink-0">
                  <span className="text-[11px] text-muted-foreground block">Invoice Amount</span>
                  <span className="text-xl font-bold text-cyan-400 tabular-nums">
                    {formatInr(link.amountInr)}
                  </span>
                </div>
              )}
            </div>
          </CardHeader>

          <CardContent className="pt-5 space-y-5">
            {!currentOrder ? (
              !isPayable ? (
                <div className="py-6 text-center space-y-2">
                  <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
                  <p className="text-sm font-semibold">
                    {link.status === "paid"
                      ? "This payment link has already been paid"
                      : link.status === "paused"
                      ? "This payment link is temporarily paused"
                      : link.status === "expired"
                      ? "This payment link has expired"
                      : "Crypto checkout is temporarily unavailable"}
                  </p>
                </div>
              ) : (
                <>
                  {link.amountInr == null && (
                    <div className="space-y-1.5">
                      <Label className="text-xs">Enter Amount (INR ₹) *</Label>
                      <Input
                        type="number"
                        step="any"
                        value={customInr}
                        onChange={(e) => setCustomInr(e.target.value)}
                        placeholder={`Min ₹${selectedAsset?.minDeposit.toLocaleString("en-IN") ?? 500}`}
                      />
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label className="text-xs">Choose Cryptocurrency &amp; Network</Label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {assets.map((asset) => {
                        const active = selectedAsset?.id === asset.id;
                        return (
                          <button
                            key={asset.id}
                            type="button"
                            onClick={() => setSelectedAssetId(asset.id)}
                            className={`rounded-lg border p-2.5 text-left transition-all ${
                              active
                                ? "border-cyan-400 bg-cyan-950/30 ring-1 ring-cyan-400/40"
                                : "border-border/60 bg-background/50 hover:border-border"
                            }`}
                          >
                            <div className="font-bold text-xs flex items-center justify-between">
                              <span>{asset.symbol}</span>
                              <Coins className="w-3.5 h-3.5 text-cyan-400" />
                            </div>
                            <div className="text-[10px] font-mono text-muted-foreground mt-0.5">
                              {asset.network}
                            </div>
                            <div className="text-[11px] font-semibold text-cyan-400 tabular-nums mt-1">
                              ₹{asset.inrRate.toLocaleString("en-IN")}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {selectedAsset && effectiveInr > 0 && (
                    <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/15 p-3.5 flex items-center justify-between">
                      <div className="text-xs text-muted-foreground">
                        Estimated Total ({selectedAsset.network})
                      </div>
                      <div className="text-base font-bold text-cyan-400 tabular-nums">
                        {formatCryptoAmount(estimatedCrypto, selectedAsset.symbol)}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Your Name (Optional)</Label>
                      <Input
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Full name"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Email for Receipt (Optional)</Label>
                      <Input
                        type="email"
                        value={customerEmail}
                        onChange={(e) => setCustomerEmail(e.target.value)}
                        placeholder="you@example.com"
                      />
                    </div>
                  </div>

                  <Button
                    className="w-full h-11 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold"
                    disabled={createOrderMutation.isPending || !selectedAsset || effectiveInr <= 0}
                    onClick={() => createOrderMutation.mutate()}
                  >
                    {createOrderMutation.isPending ? "Locking Exchange Rate…" : "Continue to Payment QR"}
                  </Button>
                </>
              )
            ) : currentOrder.status === "completed" ? (
              <div className="py-6 text-center space-y-3">
                <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
                <h2 className="text-lg font-bold text-emerald-400">Payment Verified &amp; Completed</h2>
                <p className="text-xs text-muted-foreground">
                  Reference <code className="font-mono text-foreground">{currentOrder.referenceId}</code> ·{" "}
                  {formatCryptoAmount(currentOrder.cryptoAmount, currentOrder.symbol)} ({currentOrder.network})
                </p>
                {explorerUrl && (
                  <a
                    href={explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:underline"
                  >
                    View Transaction on Block Explorer <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            ) : currentOrder.status === "rejected" || currentOrder.status === "expired" ? (
              <div className="py-6 text-center space-y-3">
                <AlertTriangle className="w-10 h-10 text-rose-400 mx-auto" />
                <h2 className="text-base font-bold text-rose-400">
                  {currentOrder.status === "expired" ? "Rate Quote Expired" : "Payment Rejected"}
                </h2>
                <p className="text-xs text-muted-foreground">
                  You can generate a fresh payment quote at the latest exchange rate.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setActiveOrder(null);
                    persistOrderToken(null);
                  }}
                >
                  Start Fresh Payment
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-4 flex flex-col sm:flex-row items-center gap-4">
                  <div className="rounded-lg bg-white p-2.5 shrink-0">
                    <QRCodeCanvas value={currentOrder.destinationAddress} size={140} />
                  </div>
                  <div className="space-y-2 text-xs w-full min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Send Exact Amount</span>
                      <Badge variant="outline" className="text-[10px] font-mono">
                        {currentOrder.network}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-lg font-bold text-cyan-400 tabular-nums">
                        {formatCryptoAmount(currentOrder.cryptoAmount, currentOrder.symbol)}
                      </span>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6"
                        onClick={() => copyToClipboard(String(currentOrder.cryptoAmount), "Exact crypto amount")}
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                    <div>
                      <span className="text-muted-foreground block mb-1">Deposit Wallet Address</span>
                      <div className="flex items-center gap-1.5">
                        <code className="text-[11px] font-mono bg-background/80 px-2 py-1 rounded border border-border/60 truncate flex-1">
                          {currentOrder.destinationAddress}
                        </code>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 shrink-0"
                          onClick={() => copyToClipboard(currentOrder.destinationAddress, "Wallet address")}
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                    {currentOrder.expiresAt && (
                      <div className="flex items-center gap-1 text-[11px] text-amber-400">
                        <Clock className="w-3.5 h-3.5" />
                        Rate locked until {format(new Date(currentOrder.expiresAt), "HH:mm, dd MMM")}
                      </div>
                    )}
                  </div>
                </div>

                {currentOrder.status === "submitted" ? (
                  <div className="rounded-lg border border-sky-500/30 bg-sky-950/20 p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sky-400">TXID Submitted — Verifying on Blockchain</span>
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => refetchOrder()}>
                        <RefreshCw className="w-3.5 h-3.5 mr-1" />
                        Check Status
                      </Button>
                    </div>
                    {currentOrder.txHash && (
                      <div className="font-mono text-[11px] text-muted-foreground break-all">
                        TXID: {currentOrder.txHash}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Paste Blockchain TXID After Transfer *</Label>
                      <Input
                        value={txHash}
                        onChange={(e) => setTxHash(e.target.value)}
                        placeholder="Transaction hash (16–128 characters)"
                        className="font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Your Sender Wallet Address (Optional)</Label>
                      <Input
                        value={senderAddress}
                        onChange={(e) => setSenderAddress(e.target.value)}
                        placeholder="Optional"
                        className="font-mono text-xs"
                      />
                    </div>
                    <Button
                      className="w-full"
                      disabled={submitTxMutation.isPending || txHash.trim().length < 16}
                      onClick={() => submitTxMutation.mutate()}
                    >
                      <CheckCircle2 className="w-4 h-4 mr-1.5" />
                      {submitTxMutation.isPending ? "Submitting…" : "I Have Sent Crypto — Verify TXID"}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <p className="text-center text-[11px] text-muted-foreground">
          Secured by RasoKart · Always verify the network ({selectedAsset?.network ?? "selected chain"}) before sending.
        </p>
      </div>
    </div>
  );
}
