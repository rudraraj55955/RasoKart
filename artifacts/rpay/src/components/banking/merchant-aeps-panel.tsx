import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Fingerprint,
  ShieldCheck,
  Building2,
  CheckCircle2,
  RefreshCw,
  Send,
  FileText,
  Wallet,
  KeyRound,
  AlertTriangle,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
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
  bankingFetch,
  createClientIdempotencyKey,
  formatInrBanking,
  type BankingMerchantAccess,
  type BankingMerchantTransaction,
} from "@/lib/banking-helpers";
import { useBiometricRDService, getBrowserCoordinates } from "@/hooks/use-biometric-rd-service";

interface Props {
  access: BankingMerchantAccess;
  onReceipt: (txn: BankingMerchantTransaction) => void;
}

export function MerchantAepsPanel({ access, onReceipt }: Props) {
  const qc = useQueryClient();
  const rd = useBiometricRDService();
  const isSandbox = access.environment === "sandbox";
  const aepsOutletId = access.outlets?.aepsOutletId ?? null;
  const aepsEkycVerified = access.outlets?.aepsEkycStatus === "verified";

  // Onboarding state
  const [obName, setObName] = useState("");
  const [obMobile, setObMobile] = useState("");
  const [obEmail, setObEmail] = useState("");
  const [obPan, setObPan] = useState("");
  const [obAadhaar, setObAadhaar] = useState("");
  const [obDob, setObDob] = useState("1995-01-15");
  const [obGender, setObGender] = useState<"M" | "F">("M");
  const [obCity, setObCity] = useState("");
  const [obPincode, setObPincode] = useState("");
  const [obAddress, setObAddress] = useState("");
  const [ekycRefKey, setEkycRefKey] = useState("");

  // Daily 2FA state
  const [tfaAadhaar, setTfaAadhaar] = useState("");
  const [tfaRequired, setTfaRequired] = useState<boolean | null>(null);

  // Transaction state
  const [opMode, setOpMode] = useState<"cw" | "be" | "ms">("cw");
  const [custAadhaar, setCustAadhaar] = useState("");
  const [custMobile, setCustMobile] = useState("");
  const [bankIin, setBankIin] = useState("");
  const [bankName, setBankName] = useState("");
  const [cwAmount, setCwAmount] = useState("");
  const [cwOtpRefKey, setCwOtpRefKey] = useState("");
  const [cwSmsOtp, setCwSmsOtp] = useState("");
  const [lastResult, setLastResult] = useState<{
    type: string;
    balance?: string | null;
    rrn?: string | null;
    statement?: Array<Record<string, unknown>>;
  } | null>(null);

  // Stable idempotency key for AEPS CW retries
  const cwKeyRef = useRef<string>(createClientIdempotencyKey("aepscw"));
  useEffect(() => {
    cwKeyRef.current = createClientIdempotencyKey("aepscw");
  }, [custAadhaar, custMobile, bankIin, cwAmount]);

  const banksQuery = useQuery({
    queryKey: ["banking-aeps-banks"],
    queryFn: () => bankingFetch<{ banks: Array<{ bankName: string; iin: string }> }>("/merchant/aeps/banks"),
  });

  async function captureBioPayload(opts?: { otp?: string }) {
    if (isSandbox && !rd.device) {
      const coords = await getBrowserCoordinates();
      return { useSandboxBio: true, latitude: coords.latitude, longitude: coords.longitude };
    }
    const cap = await rd.captureFingerprint({ otp: opts?.otp, fType: "2" });
    if (!cap.ok) throw new Error(cap.error);
    return { biometric: cap.payload };
  }

  const onboardMutation = useMutation({
    mutationFn: async () => {
      const coords = await getBrowserCoordinates();
      return bankingFetch<{ outletId: string; message: string }>("/merchant/aeps/onboard", {
        method: "POST",
        body: JSON.stringify({
          name: obName.trim(),
          mobile: obMobile.trim(),
          email: obEmail.trim(),
          pan: obPan.trim().toUpperCase(),
          aadhaar: obAadhaar.trim(),
          dob: obDob.trim(),
          gender: obGender,
          city: obCity.trim(),
          pincode: obPincode.trim(),
          fulladdress: obAddress.trim(),
          latitude: coords.latitude,
          longitude: coords.longitude,
        }),
      });
    },
    onSuccess: (res) => {
      toast.success(`AEPS Outlet Registered: ${res.outletId}`);
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const startEkycMutation = useMutation({
    mutationFn: () => bankingFetch<{ data?: { referenceKey?: string }; message: string }>("/merchant/aeps/do-ekyc", { method: "POST" }),
    onSuccess: (res) => {
      if (res.data?.referenceKey) setEkycRefKey(res.data.referenceKey);
      toast.success(res.message || "eKYC started — now scan fingerprint to finish Bio eKYC.");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const bioEkycMutation = useMutation({
    mutationFn: async () => {
      const bioBody = await captureBioPayload();
      return bankingFetch<{ message: string }>("/merchant/aeps/bio-ekyc", {
        method: "POST",
        body: JSON.stringify({ referenceKey: ekycRefKey || undefined, ...bioBody }),
      });
    },
    onSuccess: (res) => {
      toast.success(res.message || "AEPS Biometric eKYC verified!");
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const loginStatusMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ loginRequired: boolean; actcode: string | null; message: string }>("/merchant/aeps/login-status", {
        method: "POST",
      }),
    onSuccess: (res) => {
      setTfaRequired(res.loginRequired);
      toast.info(res.loginRequired ? "Daily 2FA fingerprint required before transactions." : "2FA active for today.");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const verify2faMutation = useMutation({
    mutationFn: async () => {
      const bioBody = await captureBioPayload();
      return bankingFetch<{ message: string }>("/merchant/aeps/verify-tfa", {
        method: "POST",
        body: JSON.stringify({ aadhaar: tfaAadhaar.trim(), ...bioBody }),
      });
    },
    onSuccess: (res) => {
      setTfaRequired(false);
      toast.success(res.message || "Daily 2FA verified!");
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const sendOtpMutation = useMutation({
    mutationFn: async () => {
      const coords = await getBrowserCoordinates();
      return bankingFetch<{ referenceKey: string; message: string }>("/merchant/aeps/txn-otp", {
        method: "POST",
        body: JSON.stringify({
          aadhaar: custAadhaar.trim(),
          mobile: custMobile.trim(),
          bankiin: bankIin,
          amount: Number(cwAmount),
          latitude: coords.latitude,
          longitude: coords.longitude,
        }),
      });
    },
    onSuccess: (res) => {
      setCwOtpRefKey(res.referenceKey);
      toast.success(res.message || "OTP sent to customer mobile.");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const executeAepsMutation = useMutation({
    mutationFn: async () => {
      const needsOtp = opMode === "cw" && Number(cwAmount) >= 5000;
      const bioBody = await captureBioPayload({ otp: needsOtp ? cwSmsOtp.trim() : undefined });

      if (opMode === "be") {
        return bankingFetch<any>("/merchant/aeps/balance-enquiry", {
          method: "POST",
          body: JSON.stringify({ aadhaar: custAadhaar.trim(), mobile: custMobile.trim(), bankiin: bankIin, bankName, ...bioBody }),
        });
      }
      if (opMode === "ms") {
        return bankingFetch<any>("/merchant/aeps/mini-statement", {
          method: "POST",
          body: JSON.stringify({ aadhaar: custAadhaar.trim(), mobile: custMobile.trim(), bankiin: bankIin, bankName, ...bioBody }),
        });
      }
      return bankingFetch<any>("/merchant/aeps/cash-withdrawal", {
        method: "POST",
        headers: { "x-idempotency-key": cwKeyRef.current },
        body: JSON.stringify({
          aadhaar: custAadhaar.trim(),
          mobile: custMobile.trim(),
          bankiin: bankIin,
          bankName,
          amount: Number(cwAmount),
          ...(needsOtp ? { referenceKey: cwOtpRefKey } : {}),
          ...bioBody,
        }),
      });
    },
    onSuccess: (res) => {
      toast.success(res.message || "AEPS request completed");
      setLastResult({
        type: opMode,
        balance: res.availableBalance,
        rrn: res.bankrrn,
        statement: res.statement,
      });
      if (res.transaction) onReceipt(res.transaction);
      if (opMode === "cw") {
        cwKeyRef.current = createClientIdempotencyKey("aepscw");
        setCwAmount("");
        setCwOtpRefKey("");
        setCwSmsOtp("");
      }
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
      qc.invalidateQueries({ queryKey: ["banking-merchant-txns"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const amountNum = Number(cwAmount);
  const needsHighValueOtp = opMode === "cw" && amountNum >= 5000;

  return (
    <div className="space-y-4">
      {/* RD Service Biometric Scanner Status Bar */}
      <Card className="border-primary/20 bg-primary/5">
        <CardContent className="pt-4 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Fingerprint className="w-5 h-5 text-primary shrink-0" />
            <div className="text-xs">
              <div className="font-semibold text-sm flex items-center gap-2">
                Biometric RD Service
                {rd.device ? (
                  <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px]">
                    Connected: {rd.device.info}
                  </Badge>
                ) : isSandbox ? (
                  <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 text-[10px]">
                    Sandbox Simulator Active
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-[10px]">Not Detected</Badge>
                )}
              </div>
              <p className="text-muted-foreground mt-0.5">
                Supports Mantra MFS100/MFS110, Morpho L1, Startek (local ports 11100–11120) &amp; Android OTG Bridge.
              </p>
              {rd.lastError && <p className="text-amber-400 mt-1">{rd.lastError}</p>}
            </div>
          </div>
          <Button size="sm" variant="outline" disabled={rd.discovering} onClick={() => rd.discoverDevice()}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${rd.discovering ? "animate-spin" : ""}`} />
            {rd.discovering ? "Scanning..." : "Detect Scanner"}
          </Button>
        </CardContent>
      </Card>

      {/* Step 1: AEPS Outlet Onboarding & eKYC (if not yet verified) */}
      {(!aepsOutletId || !aepsEkycVerified) && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Building2 className="w-4 h-4 text-primary" />
              {aepsOutletId ? `Complete AEPS Bio eKYC (Outlet: ${aepsOutletId})` : "Step 1: Register AEPS Banking Outlet"}
            </CardTitle>
            <CardDescription>
              One-time merchant onboarding &amp; biometric eKYC required before AEPS Cash Withdrawal or Balance Enquiry.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!aepsOutletId ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div><Label>Full Name</Label><Input value={obName} onChange={(e) => setObName(e.target.value)} placeholder="As per PAN/Aadhaar" /></div>
                <div><Label>Mobile (10 digits)</Label><Input value={obMobile} onChange={(e) => setObMobile(e.target.value.replace(/\D/g, "").slice(0, 10))} /></div>
                <div><Label>Email</Label><Input value={obEmail} onChange={(e) => setObEmail(e.target.value)} /></div>
                <div><Label>PAN Number</Label><Input value={obPan} onChange={(e) => setObPan(e.target.value.toUpperCase().slice(0, 10))} placeholder="ABCDE1234F" /></div>
                <div><Label>Aadhaar (12 digits)</Label><Input value={obAadhaar} onChange={(e) => setObAadhaar(e.target.value.replace(/\D/g, "").slice(0, 12))} /></div>
                <div><Label>DOB (YYYY-MM-DD)</Label><Input value={obDob} onChange={(e) => setObDob(e.target.value)} /></div>
                <div>
                  <Label>Gender</Label>
                  <Select value={obGender} onValueChange={(v) => setObGender(v as "M" | "F")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="M">Male</SelectItem><SelectItem value="F">Female</SelectItem></SelectContent>
                  </Select>
                </div>
                <div><Label>City</Label><Input value={obCity} onChange={(e) => setObCity(e.target.value)} /></div>
                <div><Label>Pincode</Label><Input value={obPincode} onChange={(e) => setObPincode(e.target.value.replace(/\D/g, "").slice(0, 6))} /></div>
                <div className="sm:col-span-2 lg:col-span-3"><Label>Full Shop / Outlet Address</Label><Input value={obAddress} onChange={(e) => setObAddress(e.target.value)} /></div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <Button disabled={onboardMutation.isPending} onClick={() => onboardMutation.mutate()}>
                    {onboardMutation.isPending ? "Registering Outlet..." : "Register AEPS Outlet"}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="secondary" disabled={startEkycMutation.isPending} onClick={() => startEkycMutation.mutate()}>
                  1. Start eKYC
                </Button>
                <Button disabled={bioEkycMutation.isPending || rd.capturing} onClick={() => bioEkycMutation.mutate()}>
                  <Fingerprint className="w-4 h-4 mr-1.5" />
                  {bioEkycMutation.isPending ? "Verifying Biometric..." : "2. Scan Fingerprint & Complete Bio eKYC"}
                </Button>
                {ekycRefKey && <Badge variant="outline" className="font-mono text-xs">Ref: {ekycRefKey.slice(0, 18)}...</Badge>}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Step 2: Daily 2FA + AEPS Terminal */}
      {aepsOutletId && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Daily 2FA Card */}
          <Card className="lg:col-span-4">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" /> Daily 2FA Authentication
              </CardTitle>
              <CardDescription>
                Outlet <code className="font-mono">{aepsOutletId}</code> · Verify once daily before AEPS transactions.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Status</span>
                {tfaRequired === false ? (
                  <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">2FA Verified Today</Badge>
                ) : (
                  <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30">Check / Verify 2FA</Badge>
                )}
              </div>
              <Button variant="outline" size="sm" className="w-full" disabled={loginStatusMutation.isPending} onClick={() => loginStatusMutation.mutate()}>
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Check Login Status
              </Button>
              <div className="space-y-1.5 pt-2 border-t">
                <Label className="text-xs">Merchant 12-Digit Aadhaar (for 2FA)</Label>
                <Input
                  placeholder="Enter merchant Aadhaar"
                  value={tfaAadhaar}
                  onChange={(e) => setTfaAadhaar(e.target.value.replace(/\D/g, "").slice(0, 12))}
                />
                <Button
                  className="w-full"
                  size="sm"
                  disabled={tfaAadhaar.length !== 12 || verify2faMutation.isPending || rd.capturing}
                  onClick={() => verify2faMutation.mutate()}
                >
                  <Fingerprint className="w-4 h-4 mr-1.5" />
                  {verify2faMutation.isPending ? "Verifying 2FA..." : "Scan Finger & Verify 2FA"}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Right: AEPS Transaction Terminal */}
          <Card className="lg:col-span-8">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">AEPS Biometric Terminal</CardTitle>
              <CardDescription>Cash Withdrawal settles directly to your RasoKart wallet + instant slab commission.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                <Button type="button" size="sm" variant={opMode === "cw" ? "default" : "outline"} onClick={() => setOpMode("cw")}>
                  <Wallet className="w-3.5 h-3.5 mr-1.5" /> Cash Withdrawal
                </Button>
                <Button type="button" size="sm" variant={opMode === "be" ? "default" : "outline"} onClick={() => setOpMode("be")}>
                  <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" /> Balance Enquiry
                </Button>
                <Button type="button" size="sm" variant={opMode === "ms" ? "default" : "outline"} onClick={() => setOpMode("ms")}>
                  <FileText className="w-3.5 h-3.5 mr-1.5" /> Mini Statement
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Customer 12-Digit Aadhaar</Label>
                  <Input
                    placeholder="12-digit Aadhaar"
                    value={custAadhaar}
                    onChange={(e) => setCustAadhaar(e.target.value.replace(/\D/g, "").slice(0, 12))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Customer 10-Digit Mobile</Label>
                  <Input
                    placeholder="10-digit mobile"
                    value={custMobile}
                    onChange={(e) => setCustMobile(e.target.value.replace(/\D/g, "").slice(0, 10))}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Customer Bank</Label>
                  <Select
                    value={bankIin}
                    onValueChange={(val) => {
                      setBankIin(val);
                      const found = (banksQuery.data?.banks ?? []).find((b) => b.iin === val);
                      if (found) setBankName(found.bankName);
                    }}
                  >
                    <SelectTrigger><SelectValue placeholder="Select customer Aadhaar-linked bank" /></SelectTrigger>
                    <SelectContent>
                      {(banksQuery.data?.banks ?? []).map((b) => (
                        <SelectItem key={`${b.iin}-${b.bankName}`} value={b.iin}>
                          {b.bankName} ({b.iin})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {opMode === "cw" && (
                  <div className="space-y-2 sm:col-span-2">
                    <Label>Withdrawal Amount (₹100 – ₹1,00,000)</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {["500", "1000", "2000", "3000", "5000", "10000"].map((amt) => (
                        <Button key={amt} type="button" size="sm" variant={cwAmount === amt ? "default" : "outline"} className="h-7 text-xs" onClick={() => setCwAmount(amt)}>
                          ₹{amt}
                        </Button>
                      ))}
                    </div>
                    <Input type="number" placeholder="Enter amount" value={cwAmount} onChange={(e) => setCwAmount(e.target.value)} />
                  </div>
                )}
              </div>

              {/* Mandatory Transaction OTP step for Cash Withdrawal >= ₹5,000 */}
              {needsHighValueOtp && (
                <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 space-y-2.5">
                  <div className="text-xs font-medium text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Withdrawals ≥ ₹5,000 require Customer Transaction OTP before fingerprint scan.
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={custAadhaar.length !== 12 || custMobile.length !== 10 || !bankIin || sendOtpMutation.isPending}
                      onClick={() => sendOtpMutation.mutate()}
                    >
                      <KeyRound className="w-3.5 h-3.5 mr-1.5" />
                      {sendOtpMutation.isPending ? "Sending OTP..." : "Send Transaction OTP"}
                    </Button>
                    {cwOtpRefKey && (
                      <Input
                        className="w-40 h-8 text-xs"
                        placeholder="Enter 6-digit SMS OTP"
                        value={cwSmsOtp}
                        onChange={(e) => setCwSmsOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      />
                    )}
                  </div>
                </div>
              )}

              <Button
                className="w-full"
                disabled={
                  custAadhaar.length !== 12 ||
                  custMobile.length !== 10 ||
                  !bankIin ||
                  (opMode === "cw" && (amountNum < 100 || amountNum > 100_000)) ||
                  (needsHighValueOtp && (!cwOtpRefKey || cwSmsOtp.length < 4)) ||
                  executeAepsMutation.isPending ||
                  rd.capturing
                }
                onClick={() => executeAepsMutation.mutate()}
              >
                <Send className="w-4 h-4 mr-2" />
                {executeAepsMutation.isPending || rd.capturing
                  ? "Capturing Fingerprint & Processing..."
                  : opMode === "cw"
                    ? `Scan Finger & Withdraw ${cwAmount ? formatInrBanking(cwAmount) : ""}`
                    : opMode === "be"
                      ? "Scan Finger & Check Balance"
                      : "Scan Finger & Fetch Mini Statement"}
              </Button>

              {lastResult && (
                <div className="p-3.5 rounded-lg border bg-muted/20 space-y-2 text-xs">
                  <div className="flex justify-between font-semibold">
                    <span>Bank Available Balance</span>
                    <span className="text-emerald-400">{lastResult.balance ? formatInrBanking(lastResult.balance) : "—"}</span>
                  </div>
                  {lastResult.rrn && (
                    <div className="flex justify-between text-muted-foreground">
                      <span>Bank RRN</span>
                      <span className="font-mono">{lastResult.rrn}</span>
                    </div>
                  )}
                  {Array.isArray(lastResult.statement) && lastResult.statement.length > 0 && (
                    <div className="pt-2 border-t space-y-1">
                      <div className="font-medium">Mini Statement</div>
                      {lastResult.statement.map((row, idx) => (
                        <div key={idx} className="flex justify-between text-[11px] font-mono">
                          <span>{String(row["date"] ?? "")} · {String(row["narration"] ?? row["desc"] ?? "")}</span>
                          <span className={String(row["txnType"] ?? "").toLowerCase() === "cr" ? "text-emerald-400" : "text-rose-400"}>
                            {String(row["txnType"] ?? "")} ₹{String(row["amount"] ?? "")}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
