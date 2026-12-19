import { useEffect, useState } from "react";
import { Link } from "wouter";
import { RasoKartLogo } from "@/components/ui/rasokart-logo";
import { useCompanySettings } from "@/lib/company-settings";
import { getBuildStampLabel } from "@/lib/build-info";
import { apiUrl } from "@/lib/api-url";
import { Phone, Mail, MapPin, ExternalLink } from "lucide-react";

type ReadinessStatus = "checking" | "ok" | "starting" | "degraded";

const HEALTH_CACHE_TTL_MS = 60_000;
let cachedHealthStatus: { status: Exclude<ReadinessStatus, "checking">; fetchedAt: number } | null = null;
let inFlightHealthCheck: Promise<Exclude<ReadinessStatus, "checking">> | null = null;

function loadReadinessStatus(): Promise<Exclude<ReadinessStatus, "checking">> {
  if (cachedHealthStatus && Date.now() - cachedHealthStatus.fetchedAt < HEALTH_CACHE_TTL_MS) {
    return Promise.resolve(cachedHealthStatus.status);
  }
  if (!inFlightHealthCheck) {
    inFlightHealthCheck = fetch(apiUrl("/api/healthz/deep"))
      .then(async (r) => {
        const data = (await r.json().catch(() => null)) as { status?: string } | null;
        if (r.ok && data?.status === "ok") return "ok" as const;
        if (data?.status === "starting") return "starting" as const;
        return "degraded" as const;
      })
      .catch(() => "degraded" as const)
      .then((nextStatus) => {
        cachedHealthStatus = { status: nextStatus, fetchedAt: Date.now() };
        return nextStatus;
      })
      .finally(() => {
        inFlightHealthCheck = null;
      });
  }
  return inFlightHealthCheck;
}

function LiveStatusPill() {
  const [status, setStatus] = useState<ReadinessStatus>(() =>
    cachedHealthStatus && Date.now() - cachedHealthStatus.fetchedAt < HEALTH_CACHE_TTL_MS
      ? cachedHealthStatus.status
      : "checking",
  );

  useEffect(() => {
    let active = true;
    loadReadinessStatus().then((nextStatus) => {
      if (active) setStatus(nextStatus);
    });
    return () => {
      active = false;
    };
  }, []);

  if (status === "checking") return null;

  const isOk = status === "ok";
  const label =
    status === "ok"
      ? "All Systems Operational"
      : status === "starting"
        ? "System Initializing"
        : "System Degraded";

  return (
    <span
      data-testid="live-status-pill"
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
        isOk
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
          : "border-amber-500/30 bg-amber-500/10 text-amber-400"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          isOk ? "bg-emerald-400 animate-pulse" : "bg-amber-400"
        }`}
      />
      {label}
    </span>
  );
}

const companyLinks = [
  { label: "About Us", href: "/about-us" },
  { label: "Careers", href: "/careers" },
  { label: "Press & Media", href: "/press-media" },
  { label: "Contact Us", href: "/contact-us" },
  { label: "White-label Solutions", href: "/whitelabel-solutions" },
];

const legalLinks = [
  { label: "Privacy Policy", href: "/privacy-policy" },
  { label: "Account Deletion", href: "/account-deletion" },
  { label: "Terms & Conditions", href: "/terms-and-conditions" },
  { label: "Refund & Cancellation", href: "/refund-cancellation-policy" },
  { label: "Cookie Policy", href: "/cookie-policy" },
  { label: "Acceptable Use Policy", href: "/acceptable-use-policy" },
  { label: "Intellectual Property", href: "/intellectual-property-policy" },
  { label: "Disclaimer", href: "/disclaimer" },
];

const complianceLinks = [
  { label: "Regulatory & Compliance", href: "/regulatory-compliance" },
  { label: "KYC & AML Policy", href: "/kyc-aml-policy" },
  { label: "Risk & Fraud Prevention", href: "/risk-fraud-prevention" },
  { label: "Data Security Policy", href: "/data-security-policy" },
  { label: "PCI DSS & Security", href: "/pci-dss-security" },
  { label: "Responsible Disclosure", href: "/responsible-disclosure" },
  { label: "Prohibited Businesses", href: "/prohibited-businesses" },
];

const supportLinks = [
  { label: "Support Center", href: "/support-center" },
  { label: "Grievance Redressal", href: "/grievance-redressal-policy" },
  { label: "Grievance Officer", href: "/grievance-officer" },
  { label: "Escalation Matrix", href: "/escalation-matrix" },
  { label: "SLA & Timelines", href: "/sla-support-timelines" },
];

const developerLinks = [
  { label: "Developer Docs", href: "https://docs.rasokart.com" },
  { label: "API Reference", href: "/api-docs" },
  { label: "Interactive API Explorer", href: "/api/swagger" },
  { label: "OpenAPI Specification", href: "/api/openapi.yaml" },
  { label: "Integration Guide", href: "/integration-guide" },
  { label: "UPI Integration API", href: "/upi-collection-api" },
];

const merchantLinks = [
  { label: "Merchant Agreement", href: "/merchant-agreement" },
  { label: "Payment Partner Disclosure", href: "/payment-partner-disclosure" },
  { label: "Pricing & Fees", href: "/pricing-fees-settlement-policy" },
  { label: "Settlement Policy", href: "/payment-payout-settlement-policy" },
  { label: "Payout Policy", href: "/payout-policy" },
  { label: "Chargeback & Dispute", href: "/chargeback-dispute-policy" },
];

interface FooterSection {
  heading: string;
  links: { label: string; href: string }[];
}

function FooterCol({ heading, links }: FooterSection) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
        {heading}
      </p>
      <ul className="space-y-2">
        {links.map((l) => (
          <li key={l.href}>
            {l.href.startsWith("https://") || l.href.startsWith("http://") ? (
              <a
                href={l.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                {l.label}
              </a>
            ) : (
              <Link
                href={l.href}
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                {l.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SiteFooter() {
  const { companyName, supportPhone, supportEmail, companyAddress, footerText } = useCompanySettings();

  return (
    <footer className="border-t border-border/40 bg-card/20 mt-auto">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-12">
        {/* Top grid: brand + 6 columns */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-8 gap-8 mb-10">
          {/* Brand column — spans 2 cols on lg so long support emails never break awkwardly */}
          <div className="col-span-2 sm:col-span-3 lg:col-span-2">
            <Link href="/" className="flex items-center gap-2.5 mb-4">
              <RasoKartLogo size={28} />
              <span className="font-bold text-sm text-foreground">RasoKart</span>
            </Link>
            <p className="text-xs text-muted-foreground leading-relaxed mb-4">
              {footerText ||
                "Merchant payment technology platform for onboarding, reconciliation and payment integration. Payment processing and settlement are provided through authorised banking and payment partners."}
            </p>
            <div className="space-y-1.5">
              {supportPhone && (
                <a
                  href={`tel:${supportPhone}`}
                  className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Phone className="w-3 h-3 text-muted-foreground/60 shrink-0" />
                  {supportPhone}
                </a>
              )}
              {supportEmail && (
                <a
                  href={`mailto:${supportEmail}`}
                  className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground transition-colors break-all"
                >
                  <Mail className="w-3 h-3 text-muted-foreground/60 shrink-0" />
                  {supportEmail}
                </a>
              )}
              {companyAddress && (
                <div className="flex items-start gap-2 text-xs text-muted-foreground">
                  <MapPin className="w-3 h-3 text-muted-foreground/60 shrink-0 mt-0.5" />
                  <span className="leading-snug">{companyAddress}</span>
                </div>
              )}
            </div>
          </div>

          {/* 6 content columns */}
          <FooterCol heading="Company" links={companyLinks} />
          <FooterCol heading="Legal" links={legalLinks} />
          <FooterCol heading="Compliance" links={complianceLinks} />
          <FooterCol heading="Support" links={supportLinks} />
          <FooterCol heading="Developers" links={developerLinks} />
          <FooterCol heading="Merchant" links={merchantLinks} />
        </div>

        {/* Portal quick links */}
        <div className="border-t border-border/40 pt-6 mb-4 flex flex-wrap gap-4 text-xs text-muted-foreground/60">
          <Link
            href="/merchant/login"
            className="flex items-center gap-1 hover:text-muted-foreground transition-colors"
          >
            Merchant Portal <ExternalLink className="w-2.5 h-2.5" />
          </Link>
          <Link
            href="/admin/login"
            className="flex items-center gap-1 hover:text-muted-foreground transition-colors"
          >
            Admin Console <ExternalLink className="w-2.5 h-2.5" />
          </Link>
          <Link
            href="/payout-merchant/login"
            className="flex items-center gap-1 hover:text-muted-foreground transition-colors"
          >
            Payout Portal <ExternalLink className="w-2.5 h-2.5" />
          </Link>
        </div>

        {/* Regulatory Disclosure */}
        <div className="border-t border-border/40 pt-5 mb-4">
          <p className="text-xs text-muted-foreground/60 leading-relaxed">
            <strong className="text-muted-foreground/80">Regulatory Disclosure:</strong>{" "}
            RasoKart is a software and technology platform operated by Nickey Collection Private Limited (GSTIN: 08AALCN0945P1ZT). RasoKart is not represented as an RBI-authorised Payment Aggregator and does not independently pool or settle customer or merchant funds. Regulated payment processing and settlement services are provided through approved banks and payment-service providers, subject to onboarding, KYC, risk approval and applicable terms.{" "}
            <a href="/payment-partner-disclosure" className="hover:text-muted-foreground transition-colors underline underline-offset-2">Payment Partner Disclosure</a>
          </p>
        </div>

        {/* Bottom bar */}
        <div className="border-t border-border/40 pt-5 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
            <p className="text-xs text-muted-foreground/60 text-center sm:text-left">
              © {new Date().getFullYear()} NICKEY COLLECTION PRIVATE LIMITED. All rights reserved. CIN: U47820RJ2025PTC109583 · GSTIN: 08AALCN0945P1ZT ·{" "}
              <span className="font-mono text-muted-foreground/80" data-testid="build-version-stamp">{getBuildStampLabel()}</span>
            </p>
            <LiveStatusPill />
          </div>
          <div className="flex items-center gap-4 text-xs text-muted-foreground/60">
            <Link href="/privacy-policy" className="hover:text-muted-foreground transition-colors">
              Privacy
            </Link>
            <span>·</span>
            <Link href="/terms-and-conditions" className="hover:text-muted-foreground transition-colors">
              Terms
            </Link>
            <span>·</span>
            <Link href="/cookie-policy" className="hover:text-muted-foreground transition-colors">
              Cookies
            </Link>
            <span>·</span>
            <Link href="/security-policy" className="hover:text-muted-foreground transition-colors">
              Security
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
