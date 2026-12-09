import { useRef, useState, type ComponentType, type KeyboardEvent, type MouseEvent, type PointerEvent, type WheelEvent } from "react";
import { Link } from "wouter";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Fingerprint,
  Landmark,
  Receipt,
  Send,
  Smartphone,
  ShieldCheck,
  Printer,
  Cpu,
} from "lucide-react";
import { Button } from "@/components/ui/button";

interface ShowcaseSlide {
  id: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  description: string;
  ctaLabel: string;
  ctaHref: string;
  accentFrom: string;
  accentTo: string;
  glowColor: string;
  badgeText: string;
  icon: ComponentType<{ className?: string }>;
  metrics: Array<{ label: string; value: string }>;
  capabilities: string[];
  visualTag: string;
}

const SLIDES: ShowcaseSlide[] = [
  {
    id: "aeps",
    eyebrow: "BIOMETRIC BANKING",
    title: "AEPS BANK 5",
    subtitle: "AADHAAR CASH OUT • BALANCE ENQUIRY • MINI STATEMENT",
    description:
      "Complete 10-API Aadhaar biometric banking with Daily 2FA compliance, instant merchant wallet settlement, PC RD Service detection, and native Android OTG Mantra / Morpho / Startek capture.",
    ctaLabel: "Launch AEPS Network",
    ctaHref: "/merchant/apply",
    accentFrom: "from-emerald-400",
    accentTo: "to-cyan-400",
    glowColor: "rgba(16, 185, 129, 0.24)",
    badgeText: "10 APIs • Daily 2FA • Android OTG",
    icon: Fingerprint,
    metrics: [
      { label: "RD Devices", value: "Mantra / Morpho / Startek" },
      { label: "Auth Layer", value: "UIDAI L1 + Daily 2FA" },
      { label: "Receipts", value: "58mm Bluetooth Print" },
    ],
    capabilities: ["Cash Withdrawal", "Balance Enquiry", "Mini Statement", "eKYC Outlet"],
    visualTag: "RD SERVICE BRIDGE v2.0",
  },
  {
    id: "dmt",
    eyebrow: "DOMESTIC REMITTANCE",
    title: "DMT PRO",
    subtitle: "IMPS • NEFT • RTGS INSTANT BANK TRANSFERS",
    description:
      "Full 15-API Domestic Money Transfer stack with OTP sender onboarding, Aadhaar eKYC, bank beneficiary penny-drop verification, real-time slab calculation, and atomic ledger settlement.",
    ctaLabel: "Activate DMT Portal",
    ctaHref: "/merchant/apply",
    accentFrom: "from-cyan-400",
    accentTo: "to-sky-400",
    glowColor: "rgba(34, 211, 238, 0.24)",
    badgeText: "15 APIs • Penny Drop • IMPS/NEFT",
    icon: Send,
    metrics: [
      { label: "Transfer Rails", value: "IMPS / NEFT / RTGS" },
      { label: "Verification", value: "Instant Account Verify" },
      { label: "Settlement", value: "Atomic FOR UPDATE" },
    ],
    capabilities: ["Sender Registration", "Beneficiary Verify", "Instant IMPS", "Smart Slabs"],
    visualTag: "REMITTANCE ENGINE",
  },
  {
    id: "bbps",
    eyebrow: "BHARAT BILL PAY",
    title: "BBPS HUB",
    subtitle: "ELECTRICITY • FASTAG • GAS • WATER • LOAN EMI",
    description:
      "Fetch live customer bills across every major Indian biller category, validate parameters automatically, collect payments with instant receipts, and credit merchant + agent commissions.",
    ctaLabel: "Explore BBPS Suite",
    ctaHref: "/merchant/apply",
    accentFrom: "from-violet-400",
    accentTo: "to-fuchsia-400",
    glowColor: "rgba(139, 92, 246, 0.24)",
    badgeText: "7 APIs • Live Bill Fetch • All Categories",
    icon: Receipt,
    metrics: [
      { label: "Categories", value: "Electricity, FASTag, Gas+" },
      { label: "Bill Fetch", value: "Real-Time Validation" },
      { label: "Margins", value: "Plan & Agent Slabs" },
    ],
    capabilities: ["Electricity", "FASTag Recharge", "Piped Gas", "Loan EMI"],
    visualTag: "BBPS LIVE FETCH",
  },
  {
    id: "recharge",
    eyebrow: "HIGH-FREQUENCY UTILITIES",
    title: "RECHARGE & DTH",
    subtitle: "PREPAID MOBILE • DTH • LIVE PLANS • R-OFFER",
    description:
      "Instant operator auto-detection, live circle tariff plans, R-OFFER lookups, signed zero-trust callbacks, and automatic refund reconciliation if an operator ever reverses a recharge.",
    ctaLabel: "Start Utility Earnings",
    ctaHref: "/merchant/apply",
    accentFrom: "from-amber-400",
    accentTo: "to-orange-400",
    glowColor: "rgba(245, 158, 11, 0.22)",
    badgeText: "5 APIs • Live Plans • Auto Refund",
    icon: Smartphone,
    metrics: [
      { label: "Operators", value: "Jio, Airtel, Vi, BSNL, DTH" },
      { label: "Callbacks", value: "Signed Webhook Sync" },
      { label: "Fail-Safe", value: "Auto-Reconciliation" },
    ],
    capabilities: ["Prepaid Plans", "DTH Info", "R-OFFER Fetch", "Instant Commission"],
    visualTag: "ZERO-TRUST CALLBACKS",
  },
  {
    id: "payout",
    eyebrow: "MULTI-RAIL TREASURY",
    title: "INSTANT PAYOUT",
    subtitle: "MOVE-TO-BANK • SMART UPI QR • CRYPTO PAY LINKS",
    description:
      "Unified merchant liquidity — settle earnings to any Indian bank account via IMPS/NEFT/RTGS, collect via dynamic UPI QR & Virtual Accounts, and accept live auto-rate crypto payments.",
    ctaLabel: "Open Merchant Portal",
    ctaHref: "/merchant",
    accentFrom: "from-sky-400",
    accentTo: "to-indigo-400",
    glowColor: "rgba(56, 189, 248, 0.24)",
    badgeText: "Bank Payout • UPI QR • Crypto Links",
    icon: Landmark,
    metrics: [
      { label: "Payout Rail", value: "IMPS / NEFT / RTGS" },
      { label: "Collections", value: "UPI QR + Virtual A/C" },
      { label: "Global Rail", value: "Hosted Crypto Pay" },
    ],
    capabilities: ["Move-to-Bank", "Smart Routing", "Crypto Pay Links", "Real-Time Ledger"],
    visualTag: "UNIFIED SETTLEMENT CORE",
  },
];

export function InteractiveSwipeShowcase() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [dragDx, setDragDx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const pointerStartX = useRef<number | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const wheelAccum = useRef(0);
  const wheelLockUntil = useRef(0);
  const suppressNextClick = useRef(false);

  const slide = SLIDES[activeIndex];
  const Icon = slide.icon;

  const goTo = (nextIdx: number) => {
    const wrapped = (nextIdx + SLIDES.length) % SLIDES.length;
    setActiveIndex(wrapped);
  };

  const step = (dir: 1 | -1) => goTo(activeIndex + dir);

  const isInteractiveTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest("button, a, input, [role='button'], [role='tab']"));
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (isInteractiveTarget(e.target)) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointerStartX.current = e.clientX;
    pointerIdRef.current = e.pointerId;
    setIsDragging(true);
    setDragDx(0);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (pointerStartX.current === null) return;
    const dx = e.clientX - pointerStartX.current;
    // Clamp visual drag lean smoothly like JSW hero-tech-slides
    const clamped = Math.max(-90, Math.min(90, dx * 0.45));
    setDragDx(clamped);
  };

  const finishPointerDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (pointerStartX.current === null) return;
    const totalDx = e.clientX - pointerStartX.current;
    pointerStartX.current = null;
    if (pointerIdRef.current !== null) {
      try {
        e.currentTarget.releasePointerCapture(pointerIdRef.current);
      } catch {
        // ignore
      }
      pointerIdRef.current = null;
    }
    setIsDragging(false);
    setDragDx(0);

    if (Math.abs(totalDx) >= 42) {
      suppressNextClick.current = true;
      step(totalDx < 0 ? 1 : -1);
      window.setTimeout(() => {
        suppressNextClick.current = false;
      }, 120);
    }
  };

  const handleStageClick = (e: MouseEvent<HTMLDivElement>) => {
    if (suppressNextClick.current || isInteractiveTarget(e.target)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    step(relX < rect.width * 0.45 ? -1 : 1);
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    // Only intercept intentional horizontal trackpad gestures; vertical scroll remains 100% native
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || Math.abs(e.deltaX) < 6) return;
    const now = Date.now();
    if (now < wheelLockUntil.current) return;
    wheelAccum.current += e.deltaX;
    if (Math.abs(wheelAccum.current) >= 55) {
      step(wheelAccum.current > 0 ? 1 : -1);
      wheelAccum.current = 0;
      wheelLockUntil.current = now + 520;
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      step(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      step(-1);
    }
  };

  return (
    <div
      tabIndex={0}
      role="region"
      aria-roledescription="carousel"
      aria-label="RasoKart Interactive Banking & Payment Suite Showcase"
      data-cursor="swipe"
      data-cursor-label="SWIPE"
      data-spotlight
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointerDrag}
      onPointerCancel={finishPointerDrag}
      onClick={handleStageClick}
      onWheel={handleWheel}
      onKeyDown={handleKeyDown}
      style={{ touchAction: "pan-y" }}
      className="relative mb-12 select-none overflow-hidden rounded-3xl border border-white/10 bg-[#050811] shadow-[0_24px_80px_rgba(0,0,0,0.65)] outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
    >
      {/* Dynamic Ambient Radial Spotlight Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-700"
        style={{
          background: `radial-gradient(640px circle at 76% 42%, ${slide.glowColor}, transparent 68%), radial-gradient(480px circle at 18% 85%, rgba(99, 102, 241, 0.12), transparent 70%)`,
        }}
      />

      {/* Subtle architectural grid overlay */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.6) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />

      {/* Interactive Drag-Leaning Wrapper (kept separate from CSS entrance animation) */}
      <div
        className="relative z-10"
        style={{
          transform: dragDx !== 0 ? `translate3d(${dragDx}px, 0, 0)` : undefined,
          transition: isDragging ? "none" : "transform 360ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
      <div
        key={slide.id}
        className="rk-swipe-slide-in grid items-center gap-8 px-6 py-8 sm:px-10 sm:py-12 lg:grid-cols-12 lg:gap-10 lg:px-14 lg:py-14"
      >
        {/* Left Editorial Column (JSW PHEV-inspired uppercase luxury typography) */}
        <div className="lg:col-span-6 space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-200 backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            <span>{slide.eyebrow}</span>
            <span className="text-slate-500">•</span>
            <span className="text-slate-400">
              0{activeIndex + 1} / 0{SLIDES.length}
            </span>
          </div>

          <div>
            <h3 className="text-3xl font-extrabold uppercase tracking-[-0.03em] text-white sm:text-5xl">
              {slide.title}
            </h3>
            <p
              className={`mt-2 bg-gradient-to-r ${slide.accentFrom} ${slide.accentTo} bg-clip-text text-xs font-bold uppercase tracking-[0.18em] text-transparent sm:text-sm`}
            >
              {slide.subtitle}
            </p>
          </div>

          <p className="max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
            {slide.description}
          </p>

          <div className="flex flex-wrap gap-2">
            {slide.capabilities.map((cap) => (
              <span
                key={cap}
                className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-slate-200"
              >
                {cap}
              </span>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link href={slide.ctaHref}>
              <Button
                size="lg"
                className="group gap-2 rounded-xl bg-white px-6 text-xs font-bold uppercase tracking-[0.14em] text-slate-950 hover:bg-slate-200"
              >
                <span>{slide.ctaLabel}</span>
                <ArrowUpRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </Button>
            </Link>
            <span className="hidden items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.16em] text-slate-400 sm:inline-flex">
              Drag, swipe or click stage to switch
            </span>
          </div>
        </div>

        {/* Right Architectural HUD Visual Stage */}
        <div className="lg:col-span-6">
          <div
            data-tilt
            data-tilt-max="4"
            className="relative overflow-hidden rounded-2xl border border-white/12 bg-gradient-to-br from-slate-900/90 via-[#0a1020]/95 to-black/95 p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] sm:p-7"
          >
            {/* Top HUD status row */}
            <div className="mb-6 flex items-center justify-between gap-3">
              <div className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-300">
                <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                {slide.visualTag}
              </div>
              <span className="rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                {slide.badgeText}
              </span>
            </div>

            {/* Center Luminous Vector Core */}
            <div className="relative my-4 flex items-center justify-center py-6">
              <div
                aria-hidden="true"
                className="absolute h-44 w-44 rounded-full border border-white/10"
                style={{ boxShadow: `0 0 80px ${slide.glowColor}` }}
              />
              <div
                aria-hidden="true"
                className="absolute h-32 w-32 rounded-full border border-dashed border-cyan-400/30 animate-[spin_22s_linear_infinite]"
              />
              <div
                className={`relative flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br ${slide.accentFrom} ${slide.accentTo} p-[1px] shadow-2xl`}
              >
                <div className="flex h-full w-full items-center justify-center rounded-2xl bg-[#070b14]">
                  <Icon className="h-9 w-9 text-white" />
                </div>
              </div>
            </div>

            {/* Bottom 3-column Telemetry Strip */}
            <div className="mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {slide.metrics.map((m) => (
                <div
                  key={m.label}
                  className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 backdrop-blur-sm"
                >
                  <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                    {m.label}
                  </div>
                  <div className="mt-1 text-xs font-bold text-white">{m.value}</div>
                </div>
              ))}
            </div>

            {/* Bottom Hardware Compatibility Footer */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                Super Admin Top-Down Governance
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Printer className="h-3.5 w-3.5 text-cyan-400" />
                Web + Android APK v2.0 Ready
              </span>
            </div>
          </div>
        </div>
      </div>
      </div>

      {/* Bottom Controls Bar: Animated Progress Pills + Prev/Next Buttons */}
      <div className="relative z-10 flex items-center justify-between border-t border-white/10 bg-black/35 px-6 py-4 backdrop-blur-md sm:px-10 lg:px-14">
        <div className="flex items-center gap-2" role="tablist" aria-label="Select showcase slide">
          {SLIDES.map((s, idx) => {
            const active = idx === activeIndex;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                data-no-touch-expand
                aria-selected={active}
                aria-label={`View ${s.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  goTo(idx);
                }}
                className="flex h-7 items-center px-1"
              >
                <span
                  className={`block h-1.5 rounded-full transition-all duration-300 ${
                    active ? "w-10 bg-white" : "w-3 bg-white/25 hover:bg-white/50"
                  }`}
                />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-no-touch-expand
            aria-label="Previous slide"
            onClick={(e) => {
              e.stopPropagation();
              step(-1);
            }}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/[0.05] text-slate-200 transition-colors hover:border-cyan-400/50 hover:bg-white/10 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-no-touch-expand
            aria-label="Next slide"
            onClick={(e) => {
              e.stopPropagation();
              step(1);
            }}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/[0.05] text-slate-200 transition-colors hover:border-cyan-400/50 hover:bg-white/10 hover:text-white"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
