import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Send,
  UserPlus,
  Search,
  Fingerprint,
  Building2,
  Trash2,
  KeyRound,
  CheckCircle2,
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

export function MerchantDmtPanel({ access, onReceipt }: Props) {
  const qc = useQueryClient();
  const rd = useBiometricRDService();
  const isSandbox = access.environment === "sandbox";
  const dmtOutletId = access.outlets?.dmtOutletId ?? null;
  const dmtVerified = access.outlets?.dmtEkycStatus === "verified";

  // Outlet registration & eKYC
  const [obName, setObName] = useState("");
  const [obMobile, setObMobile] = useState("");
  const [obEmail, setObEmail] = useState("");
  const [obPan, setObPan] = useState("");
  const [obAadhaar, setObAadhaar] = useState("");
  const [obDob, setObDob] = useState("1995-01-15");
  const [obCity, setObCity] = useState("");
  const [obPincode, setObPincode] = useState("");
  const [obAddress, setObAddress] = useState("");
  const [outletKycRef, setOutletKycRef] = useState("");

  // Remitter state
  const [remitterMobile, setRemitterMobile] = useState("");
  const [remitterInfo, setRemitterInfo] = useState<any>(null);
  const [remRefKey, setRemRefKey] = useState("");
  const [remAadhaar, setRemAadhaar] = useState("");
  const [remOtp, setRemOtp] = useState("");
  const [remStep, setRemStep] = useState<"idle" | "register" | "otp" | "ekyc" | "ready">("idle");

  // Beneficiary state
  const [beneSearchMobile, setBeneSearchMobile] = useState("");
  const [beneficiaries, setBeneficiaries] = useState<any[]>([]);
  const [beneName, setBeneName] = useState("");
  const [beneMobile, setBeneMobile] = useState("");
  const [beneAccount, setBeneAccount] = useState("");
  const [beneIfsc, setBeneIfsc] = useState("");
  const [beneBankId, setBeneBankId] = useState("");
  const [pendingBene, setPendingBene] = useState<{ beneficiaryId: string; referenceKey: string } | null>(null);
  const [beneOtp, setBeneOtp] = useState("");

  // Transfer state
  const [selectedBene, setSelectedBene] = useState<any>(null);
  const [txnAmount, setTxnAmount] = useState("");
  const [txnMode, setTxnMode] = useState<"IMPS" | "NEFT" | "RTGS">("IMPS");
  const [txnRefKey, setTxnRefKey] = useState("");
  const [txnOtp, setTxnOtp] = useState("");

  // Stable idempotency key for DMT do_transaction
  const dmtKeyRef = useRef<string>(createClientIdempotencyKey("dmt"));
  useEffect(() => {
    dmtKeyRef.current = createClientIdempotencyKey("dmt");
  }, [remitterMobile, selectedBene?.beneficiaryId, txnAmount, txnMode]);

  const banksQuery = useQuery({
    queryKey: ["banking-dmt-banks"],
    queryFn: () =>
      bankingFetch<{ banks: Array<{ bank_id: string; name: string; ifsc_alias?: string }> }>("/merchant/dmt/banks"),
  });

  async function captureBioPayload() {
    if (isSandbox && !rd.device) {
      const coords = await getBrowserCoordinates();
      return { useSandboxBio: true, latitude: coords.latitude, longitude: coords.longitude };
    }
    const cap = await rd.captureFingerprint({ fType: "0" });
    if (!cap.ok) throw new Error(cap.error);
    return { biometric: cap.payload };
  }

  const registerOutletMutation = useMutation({
    mutationFn: async () => {
      const coords = await getBrowserCoordinates();
      return bankingFetch<{ outletId: string }>("/merchant/dmt/merchant-register", {
        method: "POST",
        body: JSON.stringify({
          name: obName.trim(),
          mobile: obMobile.trim(),
          email: obEmail.trim(),
          pan_number: obPan.trim().toUpperCase(),
          aadhaar_number: obAadhaar.trim(),
          dob: obDob.trim(),
          gender: "M",
          city: obCity.trim(),
          pincode: obPincode.trim(),
          fulladdress: obAddress.trim(),
          latitude: coords.latitude,
          longitude: coords.longitude,
        }),
      });
    },
    onSuccess: (res) => {
      toast.success(`DMT Outlet Registered: ${res.outletId}`);
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const initOutletKycMutation = useMutation({
    mutationFn: () => bankingFetch<any>("/merchant/dmt/initiate-ekyc", { method: "POST" }),
    onSuccess: (res) => {
      if (res.action === "NO-ACTION-REQUIRED") {
        toast.success("Outlet KYC already verified!");
        qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
        return;
      }
      if (res.data?.referenceKey) setOutletKycRef(res.data.referenceKey);
      toast.success(res.message || "Proceed with biometric KYC.");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const doOutletKycMutation = useMutation({
    mutationFn: async () => {
      const bioBody = await captureBioPayload();
      return bankingFetch<{ message: string }>("/merchant/dmt/do-kyc", {
        method: "POST",
        body: JSON.stringify({ referenceKey: outletKycRef, ...bioBody }),
      });
    },
    onSuccess: (res) => {
      toast.success(res.message || "DMT Outlet KYC Completed!");
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const loginRemitterMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ remitter: any; message: string }>("/merchant/dmt/login-remitter", {
        method: "POST",
        body: JSON.stringify({ remitterMobile: remitterMobile.trim() }),
      }),
    onSuccess: (res) => {
      const r = res.remitter;
      setRemitterInfo(r);
      setRemRefKey(r?.referenceKey || "");
      if (r?.remitter_found) {
        setRemStep("ready");
        toast.success(`Remitter found: ${r.firstName || ""} ${r.lastName || ""}`.trim());
      } else {
        setRemStep("register");
        toast.info("Remitter not registered yet — enter Aadhaar to register.");
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const registerRemitterMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ data?: { referenceKey?: string }; message: string }>("/merchant/dmt/register-remitter", {
        method: "POST",
        body: JSON.stringify({
          remitterMobile: remitterMobile.trim(),
          remitterAadhaar: remAadhaar.trim(),
          referenceKey: remRefKey,
        }),
      }),
    onSuccess: (res) => {
      if (res.data?.referenceKey) setRemRefKey(res.data.referenceKey);
      setRemStep("otp");
      toast.success(res.message || "OTP sent to remitter.");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const verifyRemitterOtpMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ data?: { referenceKey?: string }; message: string }>("/merchant/dmt/verify-remitter-otp", {
        method: "POST",
        body: JSON.stringify({
          remitterMobile: remitterMobile.trim(),
          referenceKey: remRefKey,
          otp: remOtp.trim(),
        }),
      }),
    onSuccess: (res) => {
      if (res.data?.referenceKey) setRemRefKey(res.data.referenceKey);
      setRemStep("ekyc");
      toast.success(res.message || "OTP verified — complete Remitter Bio eKYC.");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const remitterEkycMutation = useMutation({
    mutationFn: async () => {
      const bioBody = await captureBioPayload();
      return bankingFetch<{ message: string }>("/merchant/dmt/remitter-ekyc", {
        method: "POST",
        body: JSON.stringify({ remitterMobile: remitterMobile.trim(), referenceKey: remRefKey, ...bioBody }),
      });
    },
    onSuccess: (res) => {
      setRemStep("ready");
      toast.success(res.message || "Remitter eKYC completed!");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const fetchBeneMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ beneficiaries: any[] }>("/merchant/dmt/fetch-beneficiary", {
        method: "POST",
        body: JSON.stringify({ beneficiaryMobile: beneSearchMobile.trim() }),
      }),
    onSuccess: (res) => {
      setBeneficiaries(res.beneficiaries ?? []);
      toast.success(`Loaded ${(res.beneficiaries ?? []).length} beneficiary record(s).`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const addBeneMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ data: any; message: string }>("/merchant/dmt/add-beneficiary", {
        method: "POST",
        body: JSON.stringify({
          remitterMobile: remitterMobile.trim(),
          beneficiaryMobile: beneMobile.trim(),
          name: beneName.trim(),
          accountNumber: beneAccount.trim(),
          ifsc: beneIfsc.trim().toUpperCase(),
          bankId: beneBankId,
        }),
      }),
    onSuccess: (res) => {
      setPendingBene({
        beneficiaryId: String(res.data?.beneficiaryId ?? ""),
        referenceKey: String(res.data?.referenceKey ?? ""),
      });
      toast.success(res.message || "OTP sent to verify beneficiary.");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const verifyBeneMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ message: string }>("/merchant/dmt/verify-beneficiary", {
        method: "POST",
        body: JSON.stringify({
          remitterMobile: remitterMobile.trim(),
          beneficiaryId: pendingBene?.beneficiaryId,
          referenceKey: pendingBene?.referenceKey,
          otp: beneOtp.trim(),
        }),
      }),
    onSuccess: (res) => {
      toast.success(res.message || "Beneficiary verified!");
      if (pendingBene) {
        setBeneficiaries((prev) => [
          {
            beneficiaryId: pendingBene.beneficiaryId,
            name: beneName.trim(),
            beneficiary_mobile: beneMobile.trim(),
            account_number: beneAccount.trim(),
            ifsc: beneIfsc.trim().toUpperCase(),
          },
          ...prev,
        ]);
      }
      setPendingBene(null);
      setBeneOtp("");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteBeneMutation = useMutation({
    mutationFn: async (b: any) => {
      const otpRes = await bankingFetch<{ data?: { referenceKey?: string } }>("/merchant/dmt/delete-beneficiary-otp", {
        method: "POST",
        body: JSON.stringify({ remitterMobile: remitterMobile.trim(), beneficiaryId: b.beneficiaryId }),
      });
      const otp = window.prompt("Enter 6-digit OTP sent to remitter to delete beneficiary:");
      if (!otp) throw new Error("Deletion cancelled");
      return bankingFetch<{ message: string }>("/merchant/dmt/delete-beneficiary", {
        method: "POST",
        body: JSON.stringify({
          remitterMobile: remitterMobile.trim(),
          beneficiaryId: b.beneficiaryId,
          referenceKey: otpRes.data?.referenceKey ?? "",
          otp: otp.trim(),
        }),
      });
    },
    onSuccess: (_res, b) => {
      toast.success("Beneficiary deleted.");
      setBeneficiaries((prev) => prev.filter((x) => x.beneficiaryId !== b.beneficiaryId));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const initTxnMutation = useMutation({
    mutationFn: () =>
      bankingFetch<{ data?: { referenceKey?: string }; message: string }>("/merchant/dmt/initiate-transaction", {
        method: "POST",
        body: JSON.stringify({
          remitterMobile: remitterMobile.trim(),
          beneficiaryId: selectedBene.beneficiaryId,
          amount: Number(txnAmount),
          referenceKey: remRefKey,
        }),
      }),
    onSuccess: (res) => {
      if (res.data?.referenceKey) setTxnRefKey(res.data.referenceKey);
      toast.success(res.message || "Transfer OTP sent!");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const doTxnMutation = useMutation({
    mutationFn: async () => {
      const coords = await getBrowserCoordinates();
      return bankingFetch<{ transaction: BankingMerchantTransaction; message: string }>("/merchant/dmt/do-transaction", {
        method: "POST",
        headers: { "x-idempotency-key": dmtKeyRef.current },
        body: JSON.stringify({
          remitterMobile: remitterMobile.trim(),
          beneficiaryId: selectedBene.beneficiaryId,
          beneficiaryName: selectedBene.name,
          amount: Number(txnAmount),
          referenceKey: txnRefKey,
          otp: txnOtp.trim(),
          mode: txnMode,
          accountNumber: selectedBene.account_number,
          ifsc: selectedBene.ifsc,
          latitude: coords.latitude,
          longitude: coords.longitude,
        }),
      });
    },
    onSuccess: (res) => {
      toast.success(res.message || "DMT Transfer completed");
      if (res.transaction) onReceipt(res.transaction);
      dmtKeyRef.current = createClientIdempotencyKey("dmt");
      setTxnAmount("");
      setTxnOtp("");
      setTxnRefKey("");
      qc.invalidateQueries({ queryKey: ["banking-merchant-access"] });
      qc.invalidateQueries({ queryKey: ["banking-merchant-txns"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <div className="space-y-4">
      {/* Outlet Onboarding & eKYC */}
      {(!dmtOutletId || !dmtVerified) && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Building2 className="w-4 h-4 text-primary" />
              {dmtOutletId ? `Complete DMT Outlet Biometric eKYC (Outlet: ${dmtOutletId})` : "Step 1: Register DMT Merchant Outlet"}
            </CardTitle>
            <CardDescription>Required once before looking up remitters or transferring funds via IMPS/NEFT/RTGS.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!dmtOutletId ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div><Label>Full Name</Label><Input value={obName} onChange={(e) => setObName(e.target.value)} /></div>
                <div><Label>Mobile</Label><Input value={obMobile} onChange={(e) => setObMobile(e.target.value.replace(/\D/g, "").slice(0, 10))} /></div>
                <div><Label>Email</Label><Input value={obEmail} onChange={(e) => setObEmail(e.target.value)} /></div>
                <div><Label>PAN</Label><Input value={obPan} onChange={(e) => setObPan(e.target.value.toUpperCase().slice(0, 10))} /></div>
                <div><Label>Aadhaar</Label><Input value={obAadhaar} onChange={(e) => setObAadhaar(e.target.value.replace(/\D/g, "").slice(0, 12))} /></div>
                <div><Label>DOB (YYYY-MM-DD)</Label><Input value={obDob} onChange={(e) => setObDob(e.target.value)} /></div>
                <div><Label>City</Label><Input value={obCity} onChange={(e) => setObCity(e.target.value)} /></div>
                <div><Label>Pincode</Label><Input value={obPincode} onChange={(e) => setObPincode(e.target.value.replace(/\D/g, "").slice(0, 6))} /></div>
                <div className="sm:col-span-2 lg:col-span-3"><Label>Full Address</Label><Input value={obAddress} onChange={(e) => setObAddress(e.target.value)} /></div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <Button disabled={registerOutletMutation.isPending} onClick={() => registerOutletMutation.mutate()}>
                    {registerOutletMutation.isPending ? "Registering..." : "Register DMT Outlet"}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="secondary" disabled={initOutletKycMutation.isPending} onClick={() => initOutletKycMutation.mutate()}>
                  1. Initiate eKYC
                </Button>
                <Button disabled={!outletKycRef || doOutletKycMutation.isPending} onClick={() => doOutletKycMutation.mutate()}>
                  <Fingerprint className="w-4 h-4 mr-1.5" /> 2. Scan Finger &amp; Complete KYC
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Remitter + Beneficiaries + Transfer Workspace */}
      {dmtOutletId && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Remitter Lookup & Onboarding */}
          <Card className="lg:col-span-5">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Search className="w-4 h-4 text-primary" /> Remitter Lookup
              </CardTitle>
              <CardDescription>Outlet <code className="font-mono">{dmtOutletId}</code> · Enter customer mobile to fetch or register.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2">
                <Input
                  placeholder="10-digit remitter mobile"
                  value={remitterMobile}
                  onChange={(e) => setRemitterMobile(e.target.value.replace(/\D/g, "").slice(0, 10))}
                />
                <Button disabled={remitterMobile.length !== 10 || loginRemitterMutation.isPending} onClick={() => loginRemitterMutation.mutate()}>
                  Lookup
                </Button>
              </div>

              {remStep === "ready" && remitterInfo && (
                <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs space-y-1">
                  <div className="font-semibold text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    {remitterInfo.firstName || "Verified"} {remitterInfo.lastName || "Remitter"}
                  </div>
                  <div className="text-muted-foreground">
                    Monthly Limit Used: {formatInrBanking(remitterInfo.limitUsed ?? 0)} / {formatInrBanking(remitterInfo.limitTotal ?? 25000)}
                  </div>
                </div>
              )}

              {remStep === "register" && (
                <div className="space-y-2 p-3 rounded-lg border bg-muted/20">
                  <Label className="text-xs">Remitter 12-Digit Aadhaar</Label>
                  <Input value={remAadhaar} onChange={(e) => setRemAadhaar(e.target.value.replace(/\D/g, "").slice(0, 12))} placeholder="12-digit Aadhaar" />
                  <Button size="sm" className="w-full" disabled={remAadhaar.length !== 12 || registerRemitterMutation.isPending} onClick={() => registerRemitterMutation.mutate()}>
                    Send Registration OTP
                  </Button>
                </div>
              )}

              {remStep === "otp" && (
                <div className="space-y-2 p-3 rounded-lg border bg-muted/20">
                  <Label className="text-xs">Enter 6-Digit Registration OTP</Label>
                  <Input value={remOtp} onChange={(e) => setRemOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} />
                  <Button size="sm" className="w-full" disabled={remOtp.length < 4 || verifyRemitterOtpMutation.isPending} onClick={() => verifyRemitterOtpMutation.mutate()}>
                    Verify OTP
                  </Button>
                </div>
              )}

              {remStep === "ekyc" && (
                <Button size="sm" className="w-full" disabled={remitterEkycMutation.isPending} onClick={() => remitterEkycMutation.mutate()}>
                  <Fingerprint className="w-4 h-4 mr-1.5" /> Complete Remitter Biometric eKYC
                </Button>
              )}

              {/* Add Beneficiary Form */}
              {remStep === "ready" && (
                <div className="pt-3 border-t space-y-2.5">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-primary" /> Add New Beneficiary
                  </div>
                  <Input placeholder="Beneficiary full name" value={beneName} onChange={(e) => setBeneName(e.target.value)} />
                  <Input placeholder="Beneficiary 10-digit mobile" value={beneMobile} onChange={(e) => setBeneMobile(e.target.value.replace(/\D/g, "").slice(0, 10))} />
                  <Select value={beneBankId} onValueChange={setBeneBankId}>
                    <SelectTrigger><SelectValue placeholder="Select bank" /></SelectTrigger>
                    <SelectContent>
                      {(banksQuery.data?.banks ?? []).map((b) => (
                        <SelectItem key={b.bank_id} value={String(b.bank_id)}>{b.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="grid grid-cols-2 gap-2">
                    <Input placeholder="Account number" value={beneAccount} onChange={(e) => setBeneAccount(e.target.value.trim())} />
                    <Input placeholder="IFSC code" value={beneIfsc} onChange={(e) => setBeneIfsc(e.target.value.toUpperCase().slice(0, 11))} />
                  </div>
                  <Button size="sm" variant="secondary" className="w-full" disabled={addBeneMutation.isPending} onClick={() => addBeneMutation.mutate()}>
                    Add &amp; Send Beneficiary OTP
                  </Button>
                  {pendingBene && (
                    <div className="flex gap-2">
                      <Input placeholder="Enter OTP" value={beneOtp} onChange={(e) => setBeneOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} />
                      <Button size="sm" disabled={verifyBeneMutation.isPending} onClick={() => verifyBeneMutation.mutate()}>Verify</Button>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Beneficiaries List & Transfer Box */}
          <Card className="lg:col-span-7">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Send className="w-4 h-4 text-primary" /> Beneficiaries &amp; Money Transfer (IMPS / NEFT / RTGS)
              </CardTitle>
              <CardDescription>Fetch verified beneficiary by mobile or pick a newly added account to transfer.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Input
                  placeholder="Fetch beneficiary by 10-digit mobile"
                  value={beneSearchMobile}
                  onChange={(e) => setBeneSearchMobile(e.target.value.replace(/\D/g, "").slice(0, 10))}
                />
                <Button variant="outline" disabled={beneSearchMobile.length !== 10 || fetchBeneMutation.isPending} onClick={() => fetchBeneMutation.mutate()}>
                  Fetch
                </Button>
              </div>

              {beneficiaries.length > 0 && (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {beneficiaries.map((b) => (
                    <div
                      key={b.beneficiaryId}
                      className={`p-3 rounded-lg border flex items-center justify-between gap-2 cursor-pointer ${
                        selectedBene?.beneficiaryId === b.beneficiaryId ? "border-primary bg-primary/10" : "bg-card"
                      }`}
                      onClick={() => { setSelectedBene(b); setTxnRefKey(""); setTxnOtp(""); }}
                    >
                      <div className="text-xs">
                        <div className="font-semibold text-sm">{b.name}</div>
                        <div className="font-mono text-muted-foreground">{b.account_number} · {b.ifsc}</div>
                      </div>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-rose-400"
                        onClick={(e) => { e.stopPropagation(); deleteBeneMutation.mutate(b); }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {selectedBene && (
                <div className="p-4 rounded-xl border bg-muted/20 space-y-3">
                  <div className="text-xs font-semibold">
                    Sending to: <span className="text-primary">{selectedBene.name}</span> ({selectedBene.account_number} / {selectedBene.ifsc})
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs">Amount (₹1 – ₹50,000)</Label>
                      <Input type="number" value={txnAmount} onChange={(e) => setTxnAmount(e.target.value)} placeholder="Amount" />
                    </div>
                    <div>
                      <Label className="text-xs">Mode</Label>
                      <Select value={txnMode} onValueChange={(v) => setTxnMode(v as "IMPS" | "NEFT" | "RTGS")}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="IMPS">IMPS (Instant)</SelectItem>
                          <SelectItem value="NEFT">NEFT</SelectItem>
                          <SelectItem value="RTGS">RTGS</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={Number(txnAmount) < 1 || !remRefKey || initTxnMutation.isPending}
                      onClick={() => initTxnMutation.mutate()}
                    >
                      <KeyRound className="w-3.5 h-3.5 mr-1.5" /> 1. Initiate &amp; Send OTP
                    </Button>
                    {txnRefKey && (
                      <>
                        <Input
                          className="w-36 h-8 text-xs"
                          placeholder="6-digit OTP"
                          value={txnOtp}
                          onChange={(e) => setTxnOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        />
                        <Button
                          size="sm"
                          disabled={txnOtp.length < 4 || doTxnMutation.isPending}
                          onClick={() => doTxnMutation.mutate()}
                        >
                          <Send className="w-3.5 h-3.5 mr-1.5" /> 2. Confirm Transfer
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
