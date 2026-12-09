import { useState } from "react";
import { Link } from "wouter";
import { RasoKartLogo } from "@/components/ui/rasokart-logo";
import { PromoBannerSlot } from "@/components/ui/promo-banner";
import { SiteFooter } from "@/components/ui/site-footer";
import { InteractiveSwipeShowcase } from "@/components/ui/interactive-swipe-showcase";
import { useCompanySettings } from "@/lib/company-settings";
import { SUPPORT_EMAIL } from "@/lib/support-config";
import { trackEvent } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  QrCode,
  Landmark,
  Wallet,
  Zap,
  BarChart3,
  Shield,
  Globe,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Code2,
  Bell,
  FileText,
  Users,
  TrendingUp,
  Lock,
  Mail,
  Phone,
  MapPin,
  IndianRupee,
  BookOpen,
  Terminal,
  Webhook,
  Key,
  Smartphone,
  Download,
  Menu,
  Copy,
  Check,
  MessageSquare,
  Sparkles,
  SendHorizonal,
  Banknote,
  Clock,
  Fingerprint,
  Receipt,
  Printer,
} from "lucide-react";
import { InstallAppButton } from "@/components/ui/install-app-banner";

const bankingSuiteServices = [
  {
    icon: Fingerprint,
    title: "AEPS Aadhaar Banking",
    tag: "Biometric Ready",
    description:
      "Aadhaar-enabled Cash Withdrawal (₹100–₹1,00,000), Balance Enquiry, and Mini Statement with Daily 2FA & Mantra / Morpho / Startek RD Service support.",
    color: "text-emerald-400",
    bg: "bg-emerald-500/12 border-emerald-500/25",
  },
  {
    icon: SendHorizonal,
    title: "Domestic Money Transfer (DMT)",
    tag: "IMPS • NEFT • RTGS",
    description:
      "Instant bank transfers across all Indian banks with remitter eKYC, OTP-verified beneficiaries, transparent slabs, and instant UTR receipts.",
    color: "text-cyan-400",
    bg: "bg-cyan-500/12 border-cyan-500/25",
  },
  {
    icon: Receipt,
    title: "BBPS Utility Bill Payments",
    tag: "Bharat BillPay",
    description:
      "Live bill fetch and instant payment for Electricity, FASTag, Gas, Water, Broadband, Postpaid, Credit Cards, and Loan EMIs with assured receipts.",
    color: "text-violet-400",
    bg: "bg-violet-500/12 border-violet-500/25",
  },
  {
    icon: Smartphone,
    title: "Mobile & DTH Recharge",
    tag: "Auto-Detect + Plans",
    description:
      "Prepaid mobile and DTH recharges with automatic operator & circle detection, tabbed live plan browser, and instant merchant cashback commissions.",
    color: "text-amber-400",
    bg: "bg-amber-500/12 border-amber-500/25",
  },
  {
    icon: Landmark,
    title: "Instant Bank Settlement Payout",
    tag: "24×7 Move-to-Bank",
    description:
      "Settle AEPS and wallet balances directly into merchant bank accounts via IMPS, NEFT, or RTGS with automated reconciliation and webhook alerts.",
    color: "text-sky-400",
    bg: "bg-sky-500/12 border-sky-500/25",
  },
];

const services = [
  {
    icon: QrCode,
    title: "QR Payment Integration",
    description:
      "Configure dynamic and static UPI QR code integrations via approved partners. Track every scan and payment notification in real time through your merchant dashboard.",
    color: "text-cyan-400",
    bg: "bg-cyan-400/10",
  },
  {
    icon: Landmark,
    title: "Virtual Account Integration",
    description:
      "Assign unique virtual bank accounts to each merchant for NEFT, RTGS, and IMPS deposits through integrated banking partners.",
    color: "text-violet-400",
    bg: "bg-violet-400/10",
  },
  {
    icon: Wallet,
    title: "UPI Payment Integration",
    description:
      "Connect and manage UPI payment-service-provider integrations through a unified software interface with reconciliation and reporting.",
    color: "text-emerald-400",
    bg: "bg-emerald-400/10",
  },
  {
    icon: Zap,
    title: "Payout Integration",
    description:
      "Initiate payout instructions through approved payout-service partners via a single REST API, subject to account activation and partner approval.",
    color: "text-amber-400",
    bg: "bg-amber-400/10",
  },
  {
    icon: FileText,
    title: "Payment Link Integration",
    description:
      "Create shareable, trackable payment links for invoices, subscriptions, and one-time requests, processed through integrated provider services.",
    color: "text-rose-400",
    bg: "bg-rose-400/10",
  },
  {
    icon: BarChart3,
    title: "Reconciliation Engine",
    description:
      "Maintain transaction records, reconciliation information, and downloadable operational statements with a full audit trail.",
    color: "text-blue-400",
    bg: "bg-blue-400/10",
  },
];

const merchantFeatures = [
  { icon: TrendingUp, label: "Real-time deposit & balance dashboard" },
  { icon: QrCode, label: "QR code generation & scan tracking" },
  { icon: Landmark, label: "Virtual account management" },
  { icon: Code2, label: "API key & webhook configuration" },
  { icon: FileText, label: "Settlement & payout requests" },
  { icon: Bell, label: "Smart notification alerts" },
  { icon: BarChart3, label: "Collection trend charts" },
  { icon: Lock, label: "Role-based access control" },
];

interface PricingTier {
  name: string;
  tagline: string;
  monthlyPrice: string;
  yearlyPrice: string;
  setupFeeLabel: string;
  popular?: boolean;
  accent: string;
  ctaLabel: string;
  features: string[];
}

const pricingTiers: PricingTier[] = [
  {
    name: "Starter",
    tagline: "Individuals getting started",
    monthlyPrice: "Free",
    yearlyPrice: "Free",
    setupFeeLabel: "No setup fee",
    accent: "border-slate-700/80 hover:border-slate-500/80",
    ctaLabel: "Start Free",
    features: [
      "5 Dynamic QR codes",
      "2 Virtual accounts",
      "3 Payment links",
      "Up to 50 tx / day",
      "Email support",
    ],
  },
  {
    name: "Silver",
    tagline: "Growing teams + API access",
    monthlyPrice: "₹999",
    yearlyPrice: "₹9,990",
    setupFeeLabel: "No setup fee · excl. GST",
    accent: "border-cyan-400/45 hover:border-cyan-300/80",
    ctaLabel: "Apply as Merchant",
    features: [
      "25 Dynamic QR codes",
      "10 Virtual accounts",
      "15 Payment links",
      "REST API & Webhooks",
      "Priority support",
    ],
  },
  {
    name: "Gold",
    tagline: "Established high-volume desks",
    monthlyPrice: "₹2,499",
    yearlyPrice: "₹24,990",
    setupFeeLabel: "Setup fee: ₹999 · excl. GST",
    popular: true,
    accent: "border-cyan-400/90 ring-1 ring-cyan-400/50 shadow-[inset_0_1px_0_0_rgba(34,211,238,0.3),0_18px_42px_-12px_rgba(6,182,212,0.28)]",
    ctaLabel: "Apply as Merchant",
    features: [
      "100 Dynamic QR codes",
      "30 Virtual accounts",
      "50 Payment links",
      "REST API & custom webhooks",
      "Priority settlement & analytics",
    ],
  },
  {
    name: "Platinum",
    tagline: "Priority limits & multi-provider",
    monthlyPrice: "₹4,999",
    yearlyPrice: "₹49,990",
    setupFeeLabel: "Setup fee: ₹1,999 · excl. GST",
    accent: "border-violet-400/55 hover:border-violet-300/85",
    ctaLabel: "Apply as Merchant",
    features: [
      "500 Dynamic QR codes",
      "100 Virtual accounts",
      "Multi-provider routing",
      "T+1 partner settlement",
      "Dedicated account manager",
    ],
  },
  {
    name: "Enterprise",
    tagline: "Dedicated scale & white-label",
    monthlyPrice: "₹9,999",
    yearlyPrice: "₹99,990",
    setupFeeLabel: "Setup fee: ₹4,999 · excl. GST",
    accent: "border-amber-400/55 hover:border-amber-300/85",
    ctaLabel: "Contact Sales",
    features: [
      "Unlimited QR & VA capacity",
      "Multi-provider failover",
      "Same-day partner settlement",
      "White-label option",
      "24/7 SLA & custom integration",
    ],
  },
];

type ApiLanguage = "curl" | "node" | "python" | "php";

const SAMPLE_CALLBACK_RESPONSE = `{
  "success": true,
  "qrCodeId": 4821,
  "status": "used",
  "callbackFired": true
}`;

const apiSnippets: Record<ApiLanguage, { label: string; filename: string; code: string }> = {
  curl: {
    label: "cURL",
    filename: "payment-callback-example.sh",
    code: `BODY='{"amount":"500.00","orderId":"ORD-2026-001","merchantReference":"INV-101"}'
TS=$(date +%s)
SIG="sha256=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$RASOKART_CALLBACK_SECRET" | awk '{print $2}')"

curl -X POST https://rasokart.com/api/callbacks \\
  -H "Content-Type: application/json" \\
  -H "X-Api-Key: $RASOKART_API_KEY" \\
  -H "X-Timestamp: $TS" \\
  -H "X-Signature: $SIG" \\
  -d "$BODY"`,
  },
  node: {
    label: "Node.js",
    filename: "callback-client.mjs",
    code: `import crypto from "node:crypto";

const payload = JSON.stringify({
  amount: "500.00",
  orderId: "ORD-2026-001",
  merchantReference: "INV-101",
});
const timestamp = String(Math.floor(Date.now() / 1000));
const signature = "sha256=" + crypto
  .createHmac("sha256", process.env.RASOKART_CALLBACK_SECRET)
  .update(payload)
  .digest("hex");

const res = await fetch("https://rasokart.com/api/callbacks", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-Api-Key": process.env.RASOKART_API_KEY,
    "X-Timestamp": timestamp,
    "X-Signature": signature,
  },
  body: payload,
});
console.log(await res.json());`,
  },
  python: {
    label: "Python",
    filename: "callback_client.py",
    code: `import hashlib, hmac, json, os, time, requests

body = json.dumps({
    "amount": "500.00",
    "orderId": "ORD-2026-001",
    "merchantReference": "INV-101",
}, separators=(",", ":")).encode()

timestamp = str(int(time.time()))
sig = "sha256=" + hmac.new(
    os.environ["RASOKART_CALLBACK_SECRET"].encode(),
    body,
    hashlib.sha256,
).hexdigest()

resp = requests.post(
    "https://rasokart.com/api/callbacks",
    data=body,
    headers={
        "Content-Type": "application/json",
        "X-Api-Key": os.environ["RASOKART_API_KEY"],
        "X-Timestamp": timestamp,
        "X-Signature": sig,
    },
    timeout=10,
)
print(resp.json())`,
  },
  php: {
    label: "PHP",
    filename: "callback_client.php",
    code: `<?php
$body = json_encode([
    "amount" => "500.00",
    "orderId" => "ORD-2026-001",
    "merchantReference" => "INV-101",
]);
$timestamp = (string) time();
$sig = "sha256=" . hash_hmac("sha256", $body, getenv("RASOKART_CALLBACK_SECRET"));

$ch = curl_init("https://rasokart.com/api/callbacks");
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_POSTFIELDS => $body,
    CURLOPT_HTTPHEADER => [
        "Content-Type: application/json",
        "X-Api-Key: " . getenv("RASOKART_API_KEY"),
        "X-Timestamp: " . $timestamp,
        "X-Signature: " . $sig,
    ],
]);
echo curl_exec($ch);`,
  },
};

function normalizeWhatsAppDigits(raw?: string | null): string {
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  return digits;
}

const landingFaqs = [
  {
    q: "How long does merchant onboarding and KYC approval take?",
    a: "You can submit your application in minutes from the Merchant Apply portal. Verification and activation timelines depend on KYC document completeness and approved banking/payment-service partner review.",
  },
  {
    q: "Which plans include REST API keys and real-time webhooks?",
    a: "The Starter (Free) plan is built for dashboard-based QR, virtual account, and payment link workflows. REST API keys and HMAC-SHA256 webhooks unlock starting on Silver (₹999/mo), while multi-provider routing is available on Platinum and Enterprise.",
  },
  {
    q: "Can we test integrations before going live?",
    a: "Yes. Every API-enabled merchant gets access to sandbox testing tools, OpenAPI documentation, and webhook signature verification examples so you can validate end-to-end callbacks without moving real money.",
  },
  {
    q: "How do settlements and payouts work?",
    a: "RasoKart provides the merchant tracking, reconciliation, and payout instruction software. Actual fund collection and settlement are executed by approved banking and payment-service partners per your approved plan and partner terms.",
  },
  {
    q: "Is RasoKart available on mobile devices?",
    a: "Yes — RasoKart is fully responsive across desktop, tablet, foldable screens, and mobile, and can be installed directly as a PWA or Android APK.",
  },
  {
    q: "How can merchants reach support or escalate an issue?",
    a: "Merchants can use the floating Support button, visit the Support Center, or email/call our team directly. Formal escalation paths and grievance officer details are published in the Support links in the footer.",
  },
];

export default function Landing() {
  const { supportPhone, supportEmail, whatsappPhone, companyAddress } = useCompanySettings();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [billingCycle, setBillingCycle] = useState<"monthly" | "yearly">("monthly");
  const [apiLang, setApiLang] = useState<ApiLanguage>("curl");
  const [copiedCode, setCopiedCode] = useState(false);

  const contactEmail = supportEmail || SUPPORT_EMAIL;
  const contactAddress = companyAddress || "Jaipur, Rajasthan, India";
  const whatsappDigits = normalizeWhatsAppDigits(whatsappPhone);

  const handleCopyApiCode = () => {
    const snippet = apiSnippets[apiLang].code;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(snippet).then(() => {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 1800);
      }).catch(() => {});
    }
  };
  return (
    <div className="min-h-screen overflow-x-clip bg-background text-foreground antialiased">
      {/* STICKY TOP STACK: Announcement Bar + NAV */}
      <div className="sticky top-0 z-50">
        <PromoBannerSlot placement="announcement_bar" />
        <header className="border-b border-white/10 bg-background/75 shadow-[0_8px_32px_rgba(0,0,0,0.35)] backdrop-blur-2xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          {/* Logo — always routes home */}
          <Link href="/" className="flex items-center gap-3 hover:opacity-90 transition-opacity">
            <RasoKartLogo size={36} />
            <span className="text-xl font-bold tracking-tight">RasoKart</span>
          </Link>

          {/* Desktop nav — only at lg+ (1024px+); 768px has too many items to fit without overflow */}
          <nav className="hidden items-center gap-6 text-sm text-muted-foreground lg:flex">
            <a href="#services" className="transition-colors hover:text-foreground">Services</a>
            <a href="#banking-suite" className="transition-colors hover:text-foreground">Banking Suite</a>
            <a href="#features" className="transition-colors hover:text-foreground">Dashboard</a>
            <a href="#settlement" className="transition-colors hover:text-foreground">Settlement</a>
            <Link href="/merchant/api-docs" className="transition-colors hover:text-foreground">API Docs</Link>
            <a href="#plans" className="transition-colors hover:text-foreground">Plans</a>
            <a href="#payout-portal" className="transition-colors hover:text-foreground">Payout Portal</a>
            <a href="#faq" className="transition-colors hover:text-foreground">FAQ</a>
            <a href="#contact" className="transition-colors hover:text-foreground">Contact</a>
          </nav>

          <div className="flex items-center gap-2">
            {/* CTA buttons — desktop only (lg+ = 1024px+) */}
            <Link href="/payout-merchant/login">
              <Button variant="ghost" size="sm" className="hidden lg:inline-flex gap-1 text-amber-400 hover:text-amber-300 hover:bg-amber-400/10">
                <SendHorizonal className="h-3.5 w-3.5" />
                Payout Login
              </Button>
            </Link>
            <Link href="/merchant">
              <Button variant="ghost" size="sm" className="hidden lg:inline-flex">Merchant Login</Button>
            </Link>
            <Link href="/merchant/apply">
              <Button size="sm" className="hidden lg:inline-flex bg-primary text-primary-foreground hover:bg-primary/90">
                Apply Now
              </Button>
            </Link>

            {/* Hamburger — below lg (below 1024px) */}
            <button
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md p-2 text-muted-foreground hover:text-foreground lg:hidden"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>
      </div>

      {/* Mobile navigation drawer — Sheet renders in a portal, works on all widths below md */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent side="right" className="flex w-72 flex-col border-l border-border/40 bg-background/95 p-0 backdrop-blur-xl">
          <SheetHeader className="border-b border-border/40 px-5 py-4">
            <div className="flex items-center gap-3">
              <RasoKartLogo size={28} />
              <SheetTitle className="text-lg font-bold">RasoKart</SheetTitle>
            </div>
          </SheetHeader>
          <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-4">
            {[
              { label: "Services", href: "#services" },
              { label: "Dashboard", href: "#features" },
              { label: "Settlement", href: "#settlement" },
              { label: "API Docs", href: "/merchant/api-docs" },
              { label: "Plans", href: "#plans" },
              { label: "Payout Portal", href: "#payout-portal" },
              { label: "FAQ", href: "#faq" },
              { label: "Contact", href: "#contact" },
            ].map((link) => (
              <a
                key={link.label}
                href={link.href}
                className="flex min-h-[44px] items-center rounded-lg px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                onClick={() => setMobileMenuOpen(false)}
              >
                {link.label}
              </a>
            ))}
            <div className="my-2 border-t border-border/40" />
            <Link href="/payout-merchant/login" onClick={() => setMobileMenuOpen(false)}>
              <span className="flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-amber-400 transition-colors hover:bg-amber-400/10">
                <SendHorizonal className="h-4 w-4 shrink-0" /> Payout Merchant Login
              </span>
            </Link>
            <Link href="/payout-merchant/signup" onClick={() => setMobileMenuOpen(false)}>
              <span className="flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-amber-300 transition-colors hover:bg-amber-400/10">
                <Banknote className="h-4 w-4 shrink-0" /> Sign Up for Payouts
              </span>
            </Link>
            <Link href="/merchant" onClick={() => setMobileMenuOpen(false)}>
              <span className="flex min-h-[44px] items-center rounded-lg px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground">
                Merchant Login
              </span>
            </Link>
            <Link href="/merchant/apply" onClick={() => setMobileMenuOpen(false)}>
              <span className="flex min-h-[44px] items-center rounded-lg px-3 py-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/10">
                Apply as Merchant →
              </span>
            </Link>
          </nav>
        </SheetContent>
      </Sheet>

      {/* HERO */}
      <section className="relative flex min-h-[calc(100svh-5rem)] items-center overflow-hidden">
        {/* glow blobs — clipped so they can't cause horizontal overflow */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-40 left-1/4 h-[600px] w-[600px] rounded-full bg-cyan-500/10 blur-3xl" />
          <div className="absolute bottom-0 right-1/4 h-[500px] w-[500px] rounded-full bg-violet-500/10 blur-3xl" />
        </div>

        <div className="relative mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
          <div className="min-w-0 max-w-3xl">
            <Badge className="mb-5 border-cyan-400/30 bg-cyan-400/10 text-cyan-400" variant="outline">
              Merchant Technology & Payment Integration Platform
            </Badge>
            <h1 className="mb-5 text-4xl font-extrabold leading-[1.12] tracking-tight text-white sm:text-5xl lg:text-6xl">
              Manage Payments, Merchants and{" "}
              <span className="bg-gradient-to-r from-cyan-300 via-sky-300 to-violet-300 bg-clip-text text-transparent">
                Reconciliation from One Platform
              </span>
            </h1>
            <p className="mb-8 max-w-2xl text-base leading-relaxed text-slate-300 sm:text-lg">
              RasoKart provides software tools for merchant onboarding, payment integration, transaction monitoring, reconciliation, reporting and business operations. Payment processing and settlement services are provided through approved banking and payment-service partners, subject to partner onboarding, KYC, risk approval and applicable terms.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:gap-4">
              <Link
                href="/merchant/apply"
                onClick={() => trackEvent("merchant_apply_clicked", {
                  location: "landing_hero",
                })}
              >
                <Button size="lg" className="w-full gap-2 bg-gradient-to-r from-cyan-500 to-violet-500 text-white hover:opacity-90 sm:w-auto">
                  Apply as Merchant
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link
                href="/merchant"
                onClick={() => trackEvent("merchant_login_clicked", {
                  location: "landing_hero",
                })}
              >
                <Button size="lg" variant="outline" className="w-full gap-2 border-border/60 sm:w-auto">
                  Merchant Login
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>

      <PromoBannerSlot placement="hero_bottom" />

      {/* SERVICES */}
      <section id="services" className="relative py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mb-12 text-center">
            <Badge className="mb-4 border-violet-400/30 bg-violet-400/10 text-violet-400" variant="outline">
              Payment Services
            </Badge>
            <h2 className="text-4xl font-bold tracking-tight sm:text-5xl">
              Everything You Need to{" "}
              <span className="bg-gradient-to-r from-cyan-400 to-violet-400 bg-clip-text text-transparent">
                Collect Payments
              </span>
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
              From QR codes to virtual accounts — RasoKart gives you every payment collection method
              under one roof, with unified reporting.
            </p>
          </div>

          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {services.map((svc) => (
              <div
                key={svc.title}
                data-spotlight
                data-tilt
                data-tilt-max="4"
                className="group rounded-2xl border border-slate-700/75 bg-gradient-to-b from-card/95 to-card/75 p-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] backdrop-blur-sm transition-all hover:border-cyan-400/50 hover:bg-card"
              >
                <div className={`mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl ${svc.bg}`}>
                  <svc.icon className={`h-6 w-6 ${svc.color}`} />
                </div>
                <h3 className="mb-2 text-lg font-bold tracking-tight text-white">{svc.title}</h3>
                <p className="text-sm leading-relaxed text-slate-300">{svc.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* BANKING & UTILITY SUITE (AEPS • DMT • BBPS • RECHARGE • PAYOUT) */}
      <section id="banking-suite" className="relative py-16 sm:py-20 bg-gradient-to-b from-card/20 via-background to-card/10 border-y border-border/40">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mb-12 text-center">
            <Badge className="mb-4 border-emerald-400/30 bg-emerald-400/10 text-emerald-400" variant="outline">
              RasoKart Banking &amp; Utility Suite
            </Badge>
            <h2 className="text-3xl font-bold tracking-tight sm:text-5xl">
              AEPS, BBPS, DMT, Recharge &amp;{" "}
              <span className="bg-gradient-to-r from-emerald-400 via-cyan-400 to-violet-400 bg-clip-text text-transparent">
                Instant Settlements
              </span>
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
              Launch a full-scale B2B banking &amp; utility network from one platform — controlled top-down by Super Admin with plan-wise commission slabs, desktop web access, and Android OTG biometric app support.
            </p>
          </div>

          <InteractiveSwipeShowcase />

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {bankingSuiteServices.map((item) => (
              <div
                key={item.title}
                data-spotlight
                data-tilt
                data-tilt-max="4"
                className="group rounded-2xl border border-slate-700/75 bg-gradient-to-b from-card/95 to-card/75 p-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] transition-all hover:border-emerald-400/50"
              >
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div className={`inline-flex h-12 w-12 items-center justify-center rounded-xl border ${item.bg}`}>
                    <item.icon className={`h-6 w-6 ${item.color}`} />
                  </div>
                  <Badge variant="outline" className="border-slate-600/80 bg-slate-800/60 text-[11px] text-slate-200">
                    {item.tag}
                  </Badge>
                </div>
                <h3 className="mb-2 text-lg font-bold tracking-tight text-white">{item.title}</h3>
                <p className="text-sm leading-relaxed text-slate-300">{item.description}</p>
              </div>
            ))}

            {/* Web + Android OTG App Highlight Tile */}
            <div
              data-spotlight
              data-tilt
              data-tilt-max="4"
              className="flex flex-col justify-between rounded-2xl border border-emerald-500/35 bg-gradient-to-br from-emerald-500/15 via-cyan-500/10 to-card p-6"
            >
              <div>
                <div className="mb-4 flex items-center gap-2">
                  <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
                    <Printer className="h-5 w-5" />
                  </div>
                  <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30">
                    Web + Android App
                  </Badge>
                </div>
                <h3 className="mb-2 text-lg font-bold text-white">Desktop &amp; Android OTG Ready</h3>
                <p className="text-sm leading-relaxed text-slate-300">
                  Works on PC browsers (Mantra / Morpho / Startek local RD Service) and the RasoKart Android App with native OTG fingerprint capture &amp; 58mm Bluetooth thermal receipt printing.
                </p>
              </div>
              <div className="mt-5 flex flex-wrap gap-2.5">
                <Link href="/merchant/apply">
                  <Button size="sm" className="bg-emerald-500 text-slate-950 font-semibold hover:bg-emerald-400">
                    Apply as Partner <ArrowRight className="ml-1.5 h-4 w-4" />
                  </Button>
                </Link>
                <Link href="/merchant/login">
                  <Button size="sm" variant="outline" className="border-slate-600">
                    Merchant Login
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* MERCHANT FEATURES */}
      <section id="features" className="relative py-16 sm:py-20">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute left-0 top-1/2 h-[400px] w-[400px] -translate-y-1/2 rounded-full bg-emerald-500/8 blur-3xl" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid items-center gap-16 lg:grid-cols-2">
            <div>
              <Badge className="mb-4 border-emerald-400/30 bg-emerald-400/10 text-emerald-400" variant="outline">
                Merchant Dashboard
              </Badge>
              <h2 className="mb-6 text-4xl font-bold tracking-tight sm:text-5xl">
                A Dashboard Built for{" "}
                <span className="bg-gradient-to-r from-emerald-400 to-cyan-400 bg-clip-text text-transparent">
                  Growing Businesses
                </span>
              </h2>
              <p className="mb-8 text-muted-foreground">
                Your merchant portal gives you full visibility into every collection, transaction,
                and settlement — with analytics, alerts, and API integrations at your fingertips.
              </p>
              <Link href="/merchant/apply">
                <Button className="gap-2 bg-gradient-to-r from-emerald-500 to-cyan-500 text-white hover:opacity-90">
                  Get Started Today
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </div>

            <div className="grid grid-cols-2 gap-4">
              {merchantFeatures.map((f) => (
                <div
                  key={f.label}
                  className="flex items-center gap-3 rounded-xl border border-slate-700/75 bg-card/85 p-4 text-sm shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/15">
                    <f.icon className="h-4 w-4 text-primary" />
                  </div>
                  <span className="font-medium leading-snug text-slate-100">{f.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* PLANS / WHY RASOKART */}
      <section id="plans" className="relative py-16 sm:py-20">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute right-0 top-1/2 h-[400px] w-[400px] -translate-y-1/2 rounded-full bg-amber-500/8 blur-3xl" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mb-10 text-center">
            <Badge className="mb-4 border-amber-400/30 bg-amber-400/10 text-amber-400" variant="outline">
              Transparent Plans
            </Badge>
            <h2 className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
              Enterprise Infrastructure,{" "}
              <span className="bg-gradient-to-r from-amber-300 via-orange-300 to-rose-300 bg-clip-text text-transparent">
                Startup Pricing
              </span>
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-slate-300">
              Start free and upgrade seamlessly as your transaction volume grows across QR, Virtual Accounts, APIs, and Payouts.
            </p>

            {/* Billing cycle toggle */}
            <div className="mt-6 inline-flex items-center rounded-full border border-slate-600/80 bg-slate-900/90 p-1 shadow-lg shadow-black/30">
              <button
                type="button"
                onClick={() => setBillingCycle("monthly")}
                className={`rounded-full px-5 py-2 text-xs font-bold tracking-wide transition-all ${
                  billingCycle === "monthly"
                    ? "bg-primary text-primary-foreground shadow-sm shadow-cyan-400/30"
                    : "text-slate-200 hover:text-white"
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle("yearly")}
                className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-bold tracking-wide transition-all ${
                  billingCycle === "yearly"
                    ? "bg-primary text-primary-foreground shadow-sm shadow-cyan-400/30"
                    : "text-slate-200 hover:text-white"
                }`}
              >
                Yearly
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  billingCycle === "yearly"
                    ? "bg-slate-950/20 text-slate-950"
                    : "border border-emerald-400/40 bg-emerald-500/20 text-emerald-300"
                }`}>
                  Save ~17%
                </span>
              </button>
            </div>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {pricingTiers.map((tier) => {
              const displayPrice = billingCycle === "monthly" ? tier.monthlyPrice : tier.yearlyPrice;
              const isFree = displayPrice === "Free";
              const ctaHref = tier.name === "Enterprise" ? "/contact-us" : "/merchant/apply";
              return (
                <div
                  key={tier.name}
                  className={`relative flex flex-col rounded-2xl border bg-gradient-to-b from-card/95 to-card/75 p-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_12px_32px_-12px_rgba(0,0,0,0.65)] backdrop-blur-sm transition-all hover:from-card hover:to-card/90 ${tier.accent}`}
                >
                  {tier.popular && (
                    <span className="mb-3 inline-flex w-fit items-center gap-1 rounded-full border border-cyan-300/60 bg-cyan-400/20 px-3 py-0.5 text-xs font-bold text-cyan-200">
                      <Sparkles className="h-3 w-3" />
                      Most Popular
                    </span>
                  )}
                  <h3 className="text-xl font-bold tracking-tight text-white">{tier.name}</h3>
                  <p className="mt-1.5 text-sm leading-snug text-slate-300">{tier.tagline}</p>

                  <div className="my-5 border-y border-slate-700/70 py-4">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-4xl font-extrabold tracking-tight tabular-nums text-white">{displayPrice}</span>
                      {!isFree && (
                        <span className="text-xs font-semibold text-slate-300">
                          /{billingCycle === "monthly" ? "mo" : "yr"} + GST
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-xs font-medium text-cyan-300/90">
                      {tier.setupFeeLabel}
                    </p>
                  </div>

                  <ul className="mb-6 flex-1 space-y-3">
                    {tier.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5 text-sm font-medium leading-snug text-slate-100">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>

                  <Link
                    href={ctaHref}
                    onClick={() =>
                      trackEvent("plan_cta_clicked", {
                        plan: tier.name.toLowerCase(),
                        billing: billingCycle,
                      })
                    }
                  >
                    <Button
                      size="sm"
                      variant={tier.popular ? "default" : "outline"}
                      className={`w-full gap-1.5 font-semibold transition-all ${
                        tier.popular
                          ? "border-0 bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-500 text-slate-950 shadow-lg shadow-cyan-500/25 hover:opacity-95"
                          : "border-slate-500/80 bg-white/[0.04] text-white hover:border-cyan-400/80 hover:bg-cyan-400/15 hover:text-cyan-200"
                      }`}
                    >
                      {tier.ctaLabel}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </div>
              );
            })}
          </div>

          <p className="mt-7 text-center text-sm leading-relaxed text-slate-300">
            All paid subscriptions and one-time setup fees exclude applicable GST. New merchants onboard via Merchant Apply and can activate or upgrade paid tiers inside the Merchant Portal after KYC approval.{" "}
            <Link href="/contact-us" className="text-primary hover:underline">
              Talk to our team
            </Link>{" "}
            or review{" "}
            <Link href="/pricing-fees-settlement-policy" className="text-primary hover:underline">
              Pricing &amp; Settlement Policy
            </Link>.
          </p>
        </div>
      </section>

      <PromoBannerSlot placement="plans_bottom" />

      {/* SETTLEMENT DASHBOARD */}
      <section id="settlement" className="relative py-16 sm:py-20">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute right-0 top-0 h-[400px] w-[400px] rounded-full bg-violet-500/8 blur-3xl" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid items-center gap-16 lg:grid-cols-2">
            {/* Visual mock */}
            <div className="order-2 lg:order-1">
              <div className="rounded-2xl border border-border/40 bg-card/40 p-6 backdrop-blur-sm">
                <div className="mb-4 flex items-center justify-between">
                  <span className="text-sm font-semibold">Settlement Overview</span>
                  <Badge className="border-amber-400/30 bg-amber-400/10 text-amber-400" variant="outline">Demo Data</Badge>
                </div>
                <div className="space-y-3">
                  {[
                    { label: "Total Collected", value: "₹12,45,600", change: "+8.2%", color: "text-emerald-400" },
                    { label: "Pending Settlement", value: "₹3,20,000", change: "4 requests", color: "text-amber-400" },
                    { label: "Settled This Month", value: "₹9,25,600", change: "12 batches", color: "text-cyan-400" },
                    { label: "Available Balance", value: "₹1,82,400", change: "For Payout", color: "text-violet-400" },
                  ].map((row) => (
                    <div key={row.label} className="flex items-center justify-between rounded-xl border border-border/30 bg-background/30 px-4 py-3">
                      <div>
                        <div className="text-xs text-muted-foreground">{row.label}</div>
                        <div className={`text-lg font-bold ${row.color}`}>{row.value}</div>
                      </div>
                      <div className="text-xs text-muted-foreground">{row.change}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 flex gap-2">
                  <div className="flex-1 rounded-lg border border-border/30 bg-emerald-500/10 px-3 py-2 text-center text-xs text-emerald-400">View Settlement Status</div>
                  <div className="flex-1 rounded-lg border border-border/30 bg-primary/10 px-3 py-2 text-center text-xs text-primary">View History</div>
                </div>
              </div>
            </div>

            {/* Copy */}
            <div className="order-1 lg:order-2">
              <Badge className="mb-4 border-violet-400/30 bg-violet-400/10 text-violet-400" variant="outline">
                Settlement Dashboard
              </Badge>
              <h2 className="mb-6 text-4xl font-bold tracking-tight sm:text-5xl">
                Track Transactions{" "}
                <span className="bg-gradient-to-r from-violet-400 to-cyan-400 bg-clip-text text-transparent">
                  and Settlement Status
                </span>
              </h2>
              <p className="mb-6 text-muted-foreground">
                Merchants get a real-time settlement dashboard showing transaction summaries, pending
                settlement statuses, and full balance history — with partner-routed payout requests.
              </p>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { icon: IndianRupee, label: "Real-time balance visibility" },
                  { icon: CheckCircle2, label: "Partner-routed payout requests" },
                  { icon: BarChart3, label: "Collection trend charts" },
                  { icon: FileText, label: "Downloadable settlement CSV" },
                  { icon: Bell, label: "Settlement status alerts" },
                  { icon: TrendingUp, label: "Month-on-month comparison" },
                ].map((f) => (
                  <div key={f.label} className="flex items-center gap-2 text-sm text-foreground/80">
                    <f.icon className="h-4 w-4 shrink-0 text-violet-400" />
                    <span>{f.label}</span>
                  </div>
                ))}
              </div>
              <div className="mt-8">
                <Link href="/merchant/apply">
                  <Button className="gap-2 bg-gradient-to-r from-violet-500 to-cyan-500 text-white hover:opacity-90">
                    Get Merchant Access
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* API DOCUMENTATION */}
      <section id="api-docs" className="relative py-16 sm:py-20">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute left-0 top-1/2 h-[400px] w-[400px] -translate-y-1/2 rounded-full bg-cyan-500/8 blur-3xl" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mb-12 text-center">
            <Badge className="mb-4 border-cyan-400/30 bg-cyan-400/10 text-cyan-400" variant="outline">
              API Documentation
            </Badge>
            <h2 className="text-4xl font-bold tracking-tight sm:text-5xl">
              Build on RasoKart's{" "}
              <span className="bg-gradient-to-r from-cyan-400 to-blue-400 bg-clip-text text-transparent">
                REST API
              </span>
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
              A clean, versioned REST API with webhook events, HMAC signature verification,
              and a full sandbox environment for integration testing.
            </p>
          </div>

          <div className="grid gap-8 lg:grid-cols-2">
            {/* Interactive multi-language code block */}
            <div className="rounded-2xl border border-border/40 bg-zinc-950 p-5 sm:p-6 font-mono text-sm flex flex-col">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <div className="h-3 w-3 rounded-full bg-rose-500" />
                  <div className="h-3 w-3 rounded-full bg-amber-500" />
                  <div className="h-3 w-3 rounded-full bg-emerald-500" />
                  <span className="ml-1 text-xs text-zinc-500">{apiSnippets[apiLang].filename}</span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyApiCode}
                  className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white transition-colors"
                  aria-label="Copy API example code"
                >
                  {copiedCode ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-400">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="API code language">
                {(Object.keys(apiSnippets) as ApiLanguage[]).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    role="tab"
                    aria-selected={apiLang === lang}
                    onClick={() => {
                      setApiLang(lang);
                      setCopiedCode(false);
                    }}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      apiLang === lang
                        ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                        : "bg-zinc-900/80 text-zinc-400 border border-zinc-800 hover:text-zinc-200"
                    }`}
                  >
                    {apiSnippets[lang].label}
                  </button>
                ))}
              </div>

              <div className="mb-3 rounded-md border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-300/80 font-sans">
                Production callback endpoint — calling <code className="font-mono text-amber-200">POST /api/callbacks</code> with live credentials and an active <code className="font-mono text-amber-200">orderId</code> or <code className="font-mono text-amber-200">merchantReference</code> marks that QR as used and records a payment event. Test with a non-production merchant account first; fund settlement occurs only through approved banking/payment-service partners.
              </div>
              <pre className="overflow-x-auto leading-relaxed text-zinc-300 text-xs sm:text-sm">
                {apiSnippets[apiLang].code}
              </pre>
              <div className="mt-4 border-t border-zinc-800/80 pt-3">
                <div className="mb-1.5 text-[11px] font-sans font-medium uppercase tracking-wider text-zinc-500">
                  Sample Response (200 OK)
                </div>
                <pre className="overflow-x-auto leading-relaxed text-emerald-300/90 text-xs">
                  {SAMPLE_CALLBACK_RESPONSE}
                </pre>
              </div>
            </div>

            {/* Feature list */}
            <div className="flex flex-col justify-center gap-6">
              {[
                {
                  icon: Key,
                  title: "API Key Authentication",
                  desc: "Scoped API keys with prefix `rasokart_live_` for production and `rasokart_secret_` for server-side operations.",
                  color: "text-cyan-400",
                  bg: "bg-cyan-400/10",
                },
                {
                  icon: Webhook,
                  title: "Webhook Callbacks",
                  desc: "Real-time HTTPS callbacks with HMAC-SHA256 signature verification. Automatic retry with exponential back-off.",
                  color: "text-violet-400",
                  bg: "bg-violet-400/10",
                },
                {
                  icon: Terminal,
                  title: "Sandbox Environment",
                  desc: "Simulate deposits, test webhook delivery, and verify signature handling — without moving real money.",
                  color: "text-emerald-400",
                  bg: "bg-emerald-400/10",
                },
                {
                  icon: BookOpen,
                  title: "Interactive Docs",
                  desc: "Full OpenAPI documentation with request/response examples, error codes, and code snippets in multiple languages.",
                  color: "text-amber-400",
                  bg: "bg-amber-400/10",
                },
              ].map((f) => (
                <div key={f.title} className="flex gap-4">
                  <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${f.bg}`}>
                    <f.icon className={`h-5 w-5 ${f.color}`} />
                  </div>
                  <div>
                    <div className="mb-1 font-semibold">{f.title}</div>
                    <div className="text-sm text-muted-foreground">{f.desc}</div>
                  </div>
                </div>
              ))}

              <div className="flex flex-wrap gap-3">
                <Link href="/upi-collection-api">
                  <Button className="w-fit gap-2 bg-gradient-to-r from-cyan-500 to-blue-500 text-white hover:opacity-90">
                    <Terminal className="h-4 w-4" />
                    UPI Integration API
                  </Button>
                </Link>
                <Link href="/merchant/api-docs">
                  <Button variant="outline" className="w-fit gap-2 border-border/60">
                    <BookOpen className="h-4 w-4" />
                    Merchant API Docs
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* PAYOUT PORTAL — dedicated payout merchant section */}
      <section id="payout-portal" className="relative py-16 sm:py-20 bg-gradient-to-b from-card/10 to-background">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute left-0 top-1/3 h-[400px] w-[400px] rounded-full bg-amber-500/8 blur-3xl" />
          <div className="absolute right-0 bottom-1/3 h-[300px] w-[300px] rounded-full bg-orange-500/6 blur-3xl" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid items-center gap-16 lg:grid-cols-2">
            {/* Visual */}
            <div className="order-2 lg:order-1">
              <div className="rounded-2xl border border-amber-400/20 bg-card/40 p-6 backdrop-blur-sm">
                <div className="mb-4 flex items-center justify-between">
                  <span className="text-sm font-semibold text-amber-400">Payout Dashboard</span>
                  <Badge className="border-amber-400/30 bg-amber-400/10 text-amber-400" variant="outline">Demo</Badge>
                </div>
                <div className="space-y-3">
                  {[
                    { label: "Wallet Balance", value: "₹2,40,000", sub: "Available", color: "text-amber-400" },
                    { label: "Today's Payouts", value: "₹85,400", sub: "12 transfers", color: "text-emerald-400" },
                    { label: "Pending Payouts", value: "₹14,600", sub: "3 in queue", color: "text-orange-400" },
                    { label: "Success Rate", value: "98.7%", sub: "Last 30 days", color: "text-cyan-400" },
                  ].map((row) => (
                    <div key={row.label} className="flex items-center justify-between rounded-xl border border-border/30 bg-background/30 px-4 py-3">
                      <div>
                        <div className="text-xs text-muted-foreground">{row.label}</div>
                        <div className={`text-lg font-bold ${row.color}`}>{row.value}</div>
                      </div>
                      <div className="text-xs text-muted-foreground">{row.sub}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 flex gap-2">
                  <div className="flex-1 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-center text-xs text-amber-400">Send Payout</div>
                  <div className="flex-1 rounded-lg border border-border/30 bg-primary/10 px-3 py-2 text-center text-xs text-primary">View History</div>
                </div>
              </div>
            </div>

            {/* Copy */}
            <div className="order-1 lg:order-2">
              <Badge className="mb-4 border-amber-400/30 bg-amber-400/10 text-amber-400" variant="outline">
                Payout Portal
              </Badge>
              <h2 className="mb-6 text-4xl font-bold tracking-tight sm:text-5xl">
                Payout Integration,{" "}
                <span className="bg-gradient-to-r from-amber-400 to-orange-400 bg-clip-text text-transparent">
                  Zero Hassle
                </span>
              </h2>
              <p className="mb-6 text-muted-foreground">
                RasoKart provides payout workflow and integration software. Actual fund disbursement is performed by approved banking or payment-service partners after KYC, account activation, risk approval and partner approval.
              </p>
              <div className="mb-8 grid grid-cols-2 gap-3">
                {[
                  { icon: Banknote, label: "Bank + UPI transfers" },
                  { icon: Clock, label: "Partner-settled transfers" },
                  { icon: CheckCircle2, label: "KYC-verified merchants" },
                  { icon: Shield, label: "Dual approval workflow" },
                  { icon: BarChart3, label: "Payout analytics" },
                  { icon: FileText, label: "Transaction slip & audit" },
                ].map((f) => (
                  <div key={f.label} className="flex items-center gap-2 text-sm text-foreground/80">
                    <f.icon className="h-4 w-4 shrink-0 text-amber-400" />
                    <span>{f.label}</span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-3">
                <Link href="/payout-merchant/signup">
                  <Button className="gap-2 bg-gradient-to-r from-amber-500 to-orange-500 text-white hover:opacity-90">
                    <Banknote className="h-4 w-4" />
                    Register as Payout Merchant
                  </Button>
                </Link>
                <Link href="/payout-merchant/login">
                  <Button variant="outline" className="gap-2 border-amber-400/40 text-amber-400 hover:bg-amber-400/10">
                    <SendHorizonal className="h-4 w-4" />
                    Payout Portal Login
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECURITY TRUST STRIP */}
      <section className="border-y border-border/40 bg-card/20 py-10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-center gap-8 sm:gap-10 text-muted-foreground">
            {[
              { icon: Shield, label: "Secure integration practices" },
              { icon: Lock, label: "Encrypted data transmission" },
              { icon: Globe, label: "Standard security controls" },
              { icon: Users, label: "Merchant support team" },
            ].map((t) => (
              <div key={t.label} className="flex items-center gap-2 text-sm">
                <t.icon className="h-4 w-4 text-primary" />
                <span>{t.label}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="relative py-16 sm:py-20">
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          <div className="mb-10 text-center">
            <Badge className="mb-4 border-cyan-400/30 bg-cyan-400/10 text-cyan-400" variant="outline">
              Frequently Asked Questions
            </Badge>
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Quick Answers for{" "}
              <span className="bg-gradient-to-r from-cyan-400 to-violet-400 bg-clip-text text-transparent">
                Merchants &amp; Developers
              </span>
            </h2>
          </div>

          <div className="rounded-2xl border border-slate-700/75 bg-card/85 px-5 sm:px-7 py-2 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] backdrop-blur-sm">
            <Accordion type="single" collapsible className="w-full">
              {landingFaqs.map((item, idx) => (
                <AccordionItem key={item.q} value={`faq-${idx}`} className="border-slate-700/60 last:border-b-0">
                  <AccordionTrigger className="text-left text-sm sm:text-base font-semibold text-white hover:no-underline hover:text-cyan-300">
                    {item.q}
                  </AccordionTrigger>
                  <AccordionContent className="text-sm leading-relaxed text-slate-300">
                    {item.a}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </div>
      </section>

      {/* CONTACT / APPLY CTA */}
      <section id="contact" className="relative py-16 sm:py-20">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute left-1/2 top-1/2 h-[500px] w-[500px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/8 blur-3xl" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid gap-12 lg:grid-cols-2">
            {/* CTA */}
            <div className="flex flex-col justify-center">
              <Badge className="mb-4 w-fit border-primary/30 bg-primary/10 text-primary" variant="outline">
                Get Started
              </Badge>
              <h2 className="mb-4 text-4xl font-bold tracking-tight sm:text-5xl">
                Ready to Integrate Payment Services?
              </h2>
              <p className="mb-8 text-muted-foreground">
                Apply for a merchant account today — our team will review your application. Onboarding timelines depend on verification and partner approval.
              </p>
              <div className="flex flex-wrap gap-4">
                <Link href="/merchant/apply">
                  <Button size="lg" className="gap-2 bg-gradient-to-r from-cyan-500 to-violet-500 text-white hover:opacity-90">
                    Apply as Merchant
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                <Link href="/merchant">
                  <Button size="lg" variant="outline" className="gap-2 border-border/60">
                    Existing Merchant Login
                  </Button>
                </Link>
              </div>
            </div>

            {/* Dynamic clickable contact info */}
            <div className="flex flex-col justify-center gap-6">
              <div className="rounded-2xl border border-slate-700/75 bg-card/85 p-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] backdrop-blur-sm">
                <h3 className="mb-4 text-lg font-bold text-white">Get in Touch</h3>
                <div className="space-y-3.5 text-sm font-medium text-slate-200">
                  <a
                    href={`mailto:${contactEmail}`}
                    className="flex items-center gap-3 hover:text-foreground transition-colors"
                  >
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                      <Mail className="h-4 w-4 text-primary" />
                    </div>
                    <span className="break-all">{contactEmail}</span>
                  </a>
                  {supportPhone && (
                    <a
                      href={`tel:${supportPhone}`}
                      className="flex items-center gap-3 hover:text-foreground transition-colors"
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10">
                        <Phone className="h-4 w-4 text-emerald-400" />
                      </div>
                      <span>{supportPhone}</span>
                    </a>
                  )}
                  {whatsappDigits && (
                    <a
                      href={`https://wa.me/${whatsappDigits}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-3 hover:text-foreground transition-colors"
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-cyan-500/10">
                        <MessageSquare className="h-4 w-4 text-cyan-400" />
                      </div>
                      <span>WhatsApp Support ({whatsappPhone})</span>
                    </a>
                  )}
                  <div className="flex items-start gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                      <MapPin className="h-4 w-4 text-primary" />
                    </div>
                    <span className="leading-snug">{contactAddress}</span>
                  </div>
                </div>
              </div>

              {/* Portal links */}
              <div className="grid grid-cols-2 gap-3">
                {[
                  { label: "Merchant Portal", href: "/merchant", cta: "Login →", color: "text-cyan-400", bg: "bg-cyan-400/10" },
                  { label: "Apply as Merchant", href: "/merchant/apply", cta: "Get started →", color: "text-emerald-400", bg: "bg-emerald-400/10" },
                  { label: "Payout Portal", href: "/payout-merchant/login", cta: "Login →", color: "text-amber-400", bg: "bg-amber-400/10" },
                  { label: "Payout Sign Up", href: "/payout-merchant/signup", cta: "Register →", color: "text-orange-400", bg: "bg-orange-400/10" },
                ].map((p) => (
                  <Link key={p.label} href={p.href}>
                    <div className={`cursor-pointer rounded-xl border border-border/40 ${p.bg} p-4 text-center transition-all hover:border-border/80`}>
                      <div className={`text-xs font-medium ${p.color}`}>{p.label}</div>
                      <div className="mt-1 text-xs text-muted-foreground">{p.cta}</div>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* GET THE APP */}
      <section className="py-16 bg-gradient-to-b from-background to-card/30">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-4 py-1.5 text-xs font-medium text-primary mb-6">
            <Smartphone className="w-3.5 h-3.5" />
            Available on all devices
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold mb-4">Get RasoKart on your device</h2>
          <p className="text-muted-foreground max-w-xl mx-auto mb-10">
            Install RasoKart as a web app on any device — no app store required. Works on Android, iOS, and desktop.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 mb-10">
            <InstallAppButton appName="RasoKart" variant="default" className="w-full sm:w-auto min-w-[180px] justify-center" />
            <a href="/downloads/rasokart.apk" download className="w-full sm:w-auto">
              <button className="w-full inline-flex items-center justify-center gap-2 rounded-md border border-border/50 bg-card/60 hover:bg-card px-6 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors min-w-[180px]">
                <Download className="w-4 h-4" />
                Android APK
              </button>
            </a>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-2xl mx-auto">
            {[
              { icon: Smartphone, label: "Android", desc: "Install via APK or Chrome" },
              { icon: Globe, label: "iOS / iPhone", desc: "Add to Home Screen in Safari" },
              { icon: BarChart3, label: "Desktop", desc: "Install from Chrome or Edge" },
            ].map(({ icon: Icon, label, desc }) => (
              <div key={label} className="rounded-xl border border-border/40 bg-card/30 p-4 flex flex-col items-center gap-2">
                <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center">
                  <Icon className="w-4 h-4 text-primary" />
                </div>
                <p className="text-sm font-medium">{label}</p>
                <p className="text-xs text-muted-foreground text-center">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <PromoBannerSlot placement="pre_footer" />

      {/* UNIFIED FULL SITE FOOTER (includes Regulatory Disclosure, Legal/Compliance links, Build Version & Live Status) */}
      <SiteFooter />
    </div>
  );
}
