import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  Headphones,
  Mail,
  Phone,
  MessageSquare,
  X,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  LifeBuoy,
} from "lucide-react";
import { useCompanySettings } from "@/lib/company-settings";
import { SUPPORT_EMAIL } from "@/lib/support-config";
import {
  isHelpKartSuppressedPath,
  resolveSupportPortalLink,
  hasMobileBottomNavPath,
} from "./helpkart-dock-helpers";

const WIDGET_SCRIPT_ID = "helpkart365-widget-script";
const DEFAULT_WIDGET_URL = "https://widget.helpkart365.com/widget.js";

function teardownExternalWidget(): void {
  if (typeof document === "undefined") return;
  try {
    const win = window as unknown as Record<string, { destroy?: () => void } | undefined>;
    win.HelpKart365?.destroy?.();
    win.HelpKart?.destroy?.();
  } catch {
    // Ignore vendor teardown errors on navigation
  }
  document.getElementById(WIDGET_SCRIPT_ID)?.remove();
  document
    .querySelectorAll(
      '[id*="helpkart365"], [class*="helpkart365"], [data-helpkart-widget], iframe[src*="helpkart365"]',
    )
    .forEach((el) => el.remove());
}

export function HelpKartWidget() {
  const [location] = useLocation();
  const { supportPhone, supportEmail } = useCompanySettings();
  const [open, setOpen] = useState(false);
  const [externalActive, setExternalActive] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const siteKey = (import.meta.env.VITE_HELPKART_SITE_KEY ?? "").trim();
  const widgetUrl = (import.meta.env.VITE_HELPKART_WIDGET_URL ?? DEFAULT_WIDGET_URL).trim();
  const hidden =
    isHelpKartSuppressedPath(location) ||
    (typeof navigator !== "undefined" && Boolean(navigator.webdriver));

  // Automatically tuck the support panel back into the side dock on route change
  useEffect(() => {
    setOpen(false);
  }, [location]);

  // Close when clicking/tapping outside or pressing Escape
  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (hidden || !siteKey) {
      teardownExternalWidget();
      setExternalActive(false);
      return;
    }

    const existing = document.getElementById(WIDGET_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      setExternalActive(true);
      return;
    }

    const script = document.createElement("script");
    script.id = WIDGET_SCRIPT_ID;
    script.src = widgetUrl;
    script.async = true;
    script.dataset.siteKey = siteKey;
    script.dataset.position = "bottom-right";

    const handleLoad = () => setExternalActive(true);
    const handleError = () => {
      setExternalActive(false);
      script.remove();
    };

    script.addEventListener("load", handleLoad);
    script.addEventListener("error", handleError);
    document.body.appendChild(script);

    return () => {
      script.removeEventListener("load", handleLoad);
      script.removeEventListener("error", handleError);
    };
  }, [hidden, siteKey, widgetUrl]);

  if (hidden || externalActive) return null;

  const contactEmail = supportEmail || SUPPORT_EMAIL;
  const portalLink = resolveSupportPortalLink(location);
  const aboveBottomNav = hasMobileBottomNavPath(location);

  return (
    <div
      ref={containerRef}
      data-testid="helpkart-side-dock"
      className="fixed right-0 z-40 flex flex-col items-end gap-2 pointer-events-none"
      style={{
        bottom: aboveBottomNav
          ? "calc(5.5rem + env(safe-area-inset-bottom, 0px))"
          : "calc(1.75rem + env(safe-area-inset-bottom, 0px))",
      }}
    >
      {/* Slide-out Support Card (only mounted when expanded — zero off-screen horizontal overflow) */}
      {open && (
        <div
          id="rasokart-support-drawer"
          role="dialog"
          aria-label="RasoKart Support Desk"
          data-testid="helpkart-drawer"
          className="pointer-events-auto mr-2.5 w-72 sm:w-80 max-w-[calc(100vw-1.25rem)] rounded-2xl border border-border/60 bg-background/95 backdrop-blur-xl shadow-2xl overflow-hidden animate-in slide-in-from-right-6 fade-in-0 duration-200"
        >
          <div className="flex items-center justify-between border-b border-border/40 bg-gradient-to-r from-cyan-500/15 to-violet-500/15 px-4 py-3">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/20 text-cyan-400">
                <Headphones className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground leading-tight">RasoKart Support</p>
                <p className="text-[11px] text-muted-foreground">{portalLink.subtitle}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md p-1 text-muted-foreground hover:text-foreground transition-colors"
              aria-label="Close support menu"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-3 space-y-1.5">
            <Link
              href={portalLink.href}
              onClick={() => setOpen(false)}
              className="flex items-center justify-between rounded-xl border border-border/40 bg-card/40 px-3 py-2.5 text-xs hover:bg-card/80 transition-colors"
            >
              <span className="flex items-center gap-2.5 text-foreground font-medium">
                <MessageSquare className="h-4 w-4 text-cyan-400 shrink-0" />
                {portalLink.label}
              </span>
              <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
            </Link>

            {portalLink.showSecondarySupportCenter && (
              <Link
                href="/support-center"
                onClick={() => setOpen(false)}
                className="flex items-center justify-between rounded-xl border border-border/40 bg-card/40 px-3 py-2.5 text-xs hover:bg-card/80 transition-colors"
              >
                <span className="flex items-center gap-2.5 text-foreground font-medium">
                  <LifeBuoy className="h-4 w-4 text-sky-400 shrink-0" />
                  Support Center & Guides
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
              </Link>
            )}

            <a
              href={`mailto:${contactEmail}`}
              className="flex items-center justify-between rounded-xl border border-border/40 bg-card/40 px-3 py-2.5 text-xs hover:bg-card/80 transition-colors"
            >
              <span className="flex items-center gap-2.5 text-foreground font-medium truncate">
                <Mail className="h-4 w-4 text-violet-400 shrink-0" />
                <span className="truncate">{contactEmail}</span>
              </span>
              <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            </a>

            {supportPhone && (
              <a
                href={`tel:${supportPhone}`}
                className="flex items-center justify-between rounded-xl border border-border/40 bg-card/40 px-3 py-2.5 text-xs hover:bg-card/80 transition-colors"
              >
                <span className="flex items-center gap-2.5 text-foreground font-medium">
                  <Phone className="h-4 w-4 text-emerald-400 shrink-0" />
                  Call {supportPhone}
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
              </a>
            )}
          </div>
        </div>
      )}

      {/* Slim Right-Edge Collapsible Dock Handle (tucked flush to edge; slides out on click) */}
      <button
        type="button"
        data-testid="helpkart-dock-toggle"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls="rasokart-support-drawer"
        aria-label={open ? "Hide support drawer" : "Open support drawer"}
        title={open ? "Hide Support" : "Support"}
        className={`group pointer-events-auto flex items-center rounded-l-full rounded-r-none border border-r-0 border-cyan-300/35 bg-gradient-to-r from-cyan-500/95 to-violet-600/95 backdrop-blur-md text-white shadow-lg shadow-cyan-500/20 transition-all duration-200 active:scale-95 ${
          open
            ? "h-10 pl-3 pr-2.5 gap-1.5 opacity-100"
            : "h-11 pl-2 pr-1.5 gap-1 opacity-85 hover:opacity-100 hover:pl-3 hover:pr-2.5"
        }`}
      >
        {open ? (
          <>
            <X className="h-4 w-4 shrink-0" />
            <span className="text-xs font-semibold tracking-wide">Hide</span>
            <ChevronRight className="h-3.5 w-3.5 opacity-80 shrink-0" />
          </>
        ) : (
          <>
            <ChevronLeft className="h-3.5 w-3.5 opacity-80 shrink-0 transition-transform duration-200 group-hover:-translate-x-0.5" />
            <Headphones className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline-block max-w-0 overflow-hidden whitespace-nowrap text-xs font-semibold tracking-wide transition-all duration-200 group-hover:max-w-[64px] group-hover:ml-1">
              Support
            </span>
          </>
        )}
      </button>
    </div>
  );
}
