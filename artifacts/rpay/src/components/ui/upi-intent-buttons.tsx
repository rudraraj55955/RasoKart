import { useEffect, useState } from "react";
import { Smartphone, Copy, Download, Clock, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buildUpiAppIntents, formatCheckoutCountdown } from "@/lib/upi";
import { toast } from "sonner";

interface UpiIntentButtonsProps {
  upiPayload: string | null | undefined;
  accentColor?: string | null;
  qrContainerRef?: React.RefObject<HTMLDivElement | null>;
  qrDownloadFilename?: string;
  onIntentLaunch?: (appId: string) => void;
  showCopyString?: boolean;
}

/**
 * One-tap branded UPI Intent deep-link launcher for GPay, PhonePe, Paytm, BHIM,
 * and universal `upi://pay` fallback, plus optional QR PNG download.
 */
export function UpiIntentButtons({
  upiPayload,
  accentColor,
  qrContainerRef,
  qrDownloadFilename = "rasokart-upi-qr.png",
  onIntentLaunch,
  showCopyString = true,
}: UpiIntentButtonsProps) {
  const intents = buildUpiAppIntents(upiPayload);
  if (intents.length === 0) return null;

  const brandedApps = intents.filter((i) => i.id !== "generic");
  const genericIntent = intents.find((i) => i.id === "generic");

  function handleDownloadQr() {
    const canvas = qrContainerRef?.current?.querySelector("canvas");
    if (!canvas) {
      toast.error("QR image is not ready to download");
      return;
    }
    try {
      const dataUrl = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = qrDownloadFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast.success("UPI QR saved");
    } catch {
      toast.error("Could not download QR image");
    }
  }

  function handleCopyPayload() {
    if (!upiPayload) return;
    navigator.clipboard.writeText(upiPayload).then(() => {
      toast.success("UPI payment link copied");
    });
  }

  return (
    <div className="space-y-3" data-testid="upi-intent-panel">
      <div className="space-y-2">
        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground text-center">
          One-Tap Pay with UPI App
        </p>
        <div className="grid grid-cols-2 gap-2">
          {brandedApps.map((app) => (
            <a
              key={app.id}
              href={app.href}
              onClick={() => onIntentLaunch?.(app.id)}
              data-upi-app={app.id}
              className="group flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/25 hover:bg-muted/50 px-3 py-2.5 text-sm font-medium text-foreground transition-colors"
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold text-white shadow-sm"
                  style={{ backgroundColor: app.accentHex }}
                >
                  {app.shortLabel.slice(0, 2).toUpperCase()}
                </span>
                <span className="truncate">{app.name}</span>
              </span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-foreground transition-colors" />
            </a>
          ))}
        </div>
      </div>

      {genericIntent && (
        <Button
          className="w-full"
          style={accentColor ? { background: accentColor, borderColor: accentColor, color: "#fff" } : {}}
          asChild
        >
          <a href={genericIntent.href} onClick={() => onIntentLaunch?.("generic")}>
            <Smartphone className="w-4 h-4 mr-2" />
            Open Any UPI App
          </a>
        </Button>
      )}

      {(showCopyString || qrContainerRef) && (
        <div className="grid grid-cols-2 gap-2">
          {showCopyString && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={qrContainerRef ? "w-full" : "col-span-2 w-full"}
              onClick={handleCopyPayload}
            >
              <Copy className="w-3.5 h-3.5 mr-1.5" />
              Copy UPI Link
            </Button>
          )}
          {qrContainerRef && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={showCopyString ? "w-full" : "col-span-2 w-full"}
              onClick={handleDownloadQr}
            >
              <Download className="w-3.5 h-3.5 mr-1.5" />
              Save QR PNG
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function CheckoutCountdownBanner({
  expiresAt,
  onExpired,
}: {
  expiresAt: string | null | undefined;
  onExpired?: () => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const state = formatCheckoutCountdown(expiresAt, nowMs);

  useEffect(() => {
    if (!expiresAt) return;
    const id = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [expiresAt]);

  useEffect(() => {
    if (state?.expired) onExpired?.();
  }, [state?.expired, onExpired]);

  if (!state) return null;

  return (
    <div
      className={`flex items-center justify-between gap-2 text-xs rounded-lg px-3 py-2 border ${
        state.urgent
          ? "text-rose-300 bg-rose-500/10 border-rose-500/25"
          : "text-amber-300 bg-amber-500/10 border-amber-500/20"
      }`}
    >
      <span className="flex items-center gap-1.5 font-medium">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        {state.expired ? "Payment link expired" : "Complete payment within"}
      </span>
      <span className="font-mono font-semibold tabular-nums">{state.label}</span>
    </div>
  );
}
