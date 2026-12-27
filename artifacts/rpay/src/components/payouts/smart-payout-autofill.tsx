import { useState, useRef, useEffect } from "react";
import { getToken } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  ClipboardPaste,
  QrCode,
  Camera,
  ImageUp,
  Sparkles,
  CheckCircle2,
  X,
  Loader2,
  AlertCircle,
  Building2,
} from "lucide-react";
import { toast } from "sonner";
import {
  parseSmartPayoutText,
  normalizeIfscCode,
  type ParsedPayoutDetails,
} from "@/lib/payout-smart-parser";

export interface IfscInfo {
  valid: boolean;
  ifsc: string;
  bank?: string;
  branch?: string;
  city?: string;
  state?: string;
  imps?: boolean;
  neft?: boolean;
  rtgs?: boolean;
  upi?: boolean;
  error?: string;
}

export function useIfscLookup(rawIfsc: string) {
  const [info, setInfo] = useState<IfscInfo | null>(null);
  const [loading, setLoading] = useState(false);

  const normalized = normalizeIfscCode(rawIfsc);
  const isComplete = /^[A-Z]{4}0[A-Z0-9]{6}$/.test(normalized);

  useEffect(() => {
    if (!isComplete) {
      setInfo(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const token = getToken();
    fetch(`/api/payout-utils/ifsc/${encodeURIComponent(normalized)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as IfscInfo;
        if (!cancelled) {
          setInfo(data?.ifsc ? data : { valid: false, ifsc: normalized, error: "Could not verify IFSC" });
        }
      })
      .catch(() => {
        if (!cancelled) setInfo(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [normalized, isComplete]);

  return { info, loading, isComplete, normalized };
}

export function IfscStatusHint({
  ifsc,
  onBankResolved,
}: {
  ifsc: string;
  onBankResolved?: (bankName: string) => void;
}) {
  const { info, loading } = useIfscLookup(ifsc);

  useEffect(() => {
    if (info?.valid && info.bank && onBankResolved) {
      onBankResolved(info.bank);
    }
  }, [info?.valid, info?.bank, onBankResolved]);

  if (loading) {
    return (
      <p className="text-xs text-muted-foreground flex items-center gap-1.5 mt-1">
        <Loader2 className="w-3 h-3 animate-spin" />
        Verifying IFSC…
      </p>
    );
  }
  if (!info) return null;

  if (!info.valid) {
    return (
      <p className="text-xs text-rose-400 flex items-center gap-1.5 mt-1">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        {info.error ?? "Invalid IFSC code"}
      </p>
    );
  }

  const modes = [
    info.imps && "IMPS",
    info.neft && "NEFT",
    info.rtgs && "RTGS",
  ].filter(Boolean);

  return (
    <div className="mt-1.5 rounded-md border border-emerald-500/25 bg-emerald-500/8 px-2.5 py-1.5 text-xs text-emerald-300 flex items-start gap-2">
      <Building2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400" />
      <div className="min-w-0">
        <p className="font-medium truncate">
          {info.bank}{info.branch ? ` · ${info.branch}` : ""}
        </p>
        <p className="text-[11px] text-emerald-300/75 truncate">
          {[info.city, info.state].filter(Boolean).join(", ")}
          {modes.length > 0 ? ` · ${modes.join("/")}` : ""}
        </p>
      </div>
    </div>
  );
}

interface SmartPayoutAutofillProps {
  onApply: (parsed: ParsedPayoutDetails) => void;
  compact?: boolean;
}

export function SmartPayoutAutofill({ onApply, compact = false }: SmartPayoutAutofillProps) {
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [lastMatched, setLastMatched] = useState<string[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [scanningImage, setScanningImage] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanRafRef = useRef<number | null>(null);

  const stopCamera = () => {
    if (scanRafRef.current != null) {
      cancelAnimationFrame(scanRafRef.current);
      scanRafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => () => stopCamera(), []);

  const applyParsed = (parsed: ParsedPayoutDetails, sourceLabel: string) => {
    if (parsed.matchedFields.length === 0) {
      toast.error(`No bank account, IFSC, or UPI ID detected from ${sourceLabel}`);
      return false;
    }
    onApply(parsed);
    setLastMatched(parsed.matchedFields);
    toast.success(`Auto-filled ${parsed.matchedFields.join(", ")}`);
    return true;
  };

  const handleClipboardPaste = async () => {
    if (navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          const parsed = parseSmartPayoutText(text);
          if (applyParsed(parsed, "clipboard")) {
            setPasteText(text);
            return;
          }
          setPasteText(text);
          setPasteOpen(true);
          return;
        }
      } catch {
        // Browser denied direct clipboard read — open quick paste box
      }
    }
    setPasteOpen((v) => !v);
  };

  const handleManualParse = (textOverride?: string) => {
    const src = textOverride ?? pasteText;
    if (!src.trim()) return;
    const parsed = parseSmartPayoutText(src);
    if (applyParsed(parsed, "pasted text")) {
      setPasteOpen(false);
    }
  };

  const startLiveQrCamera = async () => {
    const BarcodeDetectorCtor = (window as any).BarcodeDetector;
    if (!BarcodeDetectorCtor) {
      toast.info("Live camera QR scanner needs Chrome/Android — choose a QR or bank screenshot photo instead.");
      fileInputRef.current?.click();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      toast.error("Camera is not available on this device — upload a photo instead.");
      fileInputRef.current?.click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);

      const detector = new BarcodeDetectorCtor({ formats: ["qr_code"] });

      const tick = async () => {
        if (!streamRef.current) return;
        const video = videoRef.current;
        if (video && video.readyState >= 2) {
          try {
            const barcodes = await detector.detect(video);
            if (barcodes?.length > 0 && barcodes[0]?.rawValue) {
              const parsed = parseSmartPayoutText(String(barcodes[0].rawValue));
              stopCamera();
              applyParsed(parsed, "QR scan");
              return;
            }
          } catch {
            // Keep scanning next frame
          }
        }
        scanRafRef.current = requestAnimationFrame(tick);
      };

      setTimeout(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          videoRef.current.play().catch(() => {});
          scanRafRef.current = requestAnimationFrame(tick);
        }
      }, 60);
    } catch {
      toast.error("Camera access denied — you can still upload a QR or bank screenshot.");
    }
  };

  const handleImageSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setScanningImage(true);
    try {
      // 1. Try instant local QR decode via BarcodeDetector first
      const BarcodeDetectorCtor = (window as any).BarcodeDetector;
      if (BarcodeDetectorCtor && typeof createImageBitmap === "function") {
        try {
          const bitmap = await createImageBitmap(file);
          const detector = new BarcodeDetectorCtor({ formats: ["qr_code"] });
          const barcodes = await detector.detect(bitmap);
          bitmap.close?.();
          if (barcodes?.length > 0 && barcodes[0]?.rawValue) {
            const parsed = parseSmartPayoutText(String(barcodes[0].rawValue));
            if (applyParsed(parsed, "QR image")) return;
          }
        } catch {
          // Fall through to bank screenshot / passbook OCR
        }
      }

      // 2. Fallback to server-side vision OCR for WhatsApp bank screenshots / passbook / cheque
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("Failed to read image"));
        reader.readAsDataURL(file);
      });

      const token = getToken();
      const resp = await fetch("/api/payout-utils/scan-image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ imageBase64: base64, mimeType: file.type || "image/jpeg" }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.ok || !data?.fields) {
        toast.error(data?.error ?? "Could not read details from image — try 1-tap Smart Paste instead.");
        setPasteOpen(true);
        return;
      }

      const f = data.fields as Record<string, string | null>;
      const combined = parseSmartPayoutText(f.rawText ?? "");
      const merged: ParsedPayoutDetails = {
        beneficiaryName: f.beneficiaryName || combined.beneficiaryName,
        accountNumber: f.accountNumber?.replace(/\D/g, "") || combined.accountNumber,
        ifsc: f.ifsc ? normalizeIfscCode(f.ifsc) : combined.ifsc,
        bankName: f.bankName || combined.bankName,
        upiId: f.upiId || combined.upiId,
        mobile: f.mobile?.replace(/\D/g, "").slice(-10) || combined.mobile,
        amount: f.amount || combined.amount,
        matchedFields: [],
      };
      if (merged.beneficiaryName) merged.matchedFields.push("Name");
      if (merged.accountNumber) merged.matchedFields.push("Account No");
      if (merged.ifsc) merged.matchedFields.push("IFSC");
      if (merged.bankName) merged.matchedFields.push("Bank");
      if (merged.upiId) merged.matchedFields.push("UPI ID");
      if (merged.mobile) merged.matchedFields.push("Mobile");
      if (merged.amount) merged.matchedFields.push("Amount");
      if (merged.accountNumber && merged.ifsc) merged.suggestedMode = "IMPS";
      else if (merged.upiId) merged.suggestedMode = "UPI";

      applyParsed(merged, "photo scan");
    } catch {
      toast.error("Failed to scan image");
    } finally {
      setScanningImage(false);
    }
  };

  return (
    <div className={`rounded-lg border border-primary/25 bg-primary/5 ${compact ? "p-2.5" : "p-3"} space-y-2.5`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>Smart Quick-Fill (1-Paste / Scan)</span>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 text-xs px-2.5 gap-1"
            onClick={handleClipboardPaste}
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            1-Tap Paste
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs px-2.5 gap-1"
            onClick={cameraOpen ? stopCamera : startLiveQrCamera}
          >
            {cameraOpen ? <X className="w-3.5 h-3.5" /> : <QrCode className="w-3.5 h-3.5" />}
            {cameraOpen ? "Close" : "Scan QR"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs px-2.5 gap-1"
            onClick={() => fileInputRef.current?.click()}
            disabled={scanningImage}
          >
            {scanningImage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageUp className="w-3.5 h-3.5" />}
            Photo / QR
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handleImageSelected}
          />
        </div>
      </div>

      {!pasteOpen && lastMatched.length === 0 && !cameraOpen && (
        <p className="text-[11px] text-muted-foreground leading-snug">
          WhatsApp bank message paste karo (Name, A/C, IFSC, Mobile, Amount) ya UPI QR / passbook photo scan karo — saari fields automatically fill ho jayengi.
        </p>
      )}

      {lastMatched.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          {lastMatched.map((f) => (
            <Badge
              key={f}
              variant="outline"
              className="text-[10px] py-0 px-1.5 bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
            >
              {f}
            </Badge>
          ))}
        </div>
      )}

      {cameraOpen && (
        <div className="relative rounded-md overflow-hidden border border-border/60 bg-black">
          <video ref={videoRef} playsInline muted className="w-full max-h-48 object-cover" />
          <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between rounded bg-black/70 px-2.5 py-1 text-[11px] text-white">
            <span className="flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5 text-primary" />
              Point camera at any UPI QR code…
            </span>
            <button type="button" onClick={stopCamera} className="text-rose-300 hover:text-rose-200 font-medium">
              Cancel
            </button>
          </div>
        </div>
      )}

      {pasteOpen && (
        <div className="space-y-2">
          <Textarea
            rows={3}
            className="text-xs font-mono bg-background/80"
            placeholder={"Paste WhatsApp bank details here:\nName: Rajkumar\nA/C: 50100428910234\nIFSC: HDFC0001234\nAmount: 25000"}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData("text");
              if (pasted && pasted.trim()) {
                setTimeout(() => handleManualParse(pasted), 20);
              }
            }}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setPasteOpen(false)}>
              Close
            </Button>
            <Button type="button" size="sm" className="h-7 text-xs" onClick={() => handleManualParse()}>
              Auto-Fill Fields
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
