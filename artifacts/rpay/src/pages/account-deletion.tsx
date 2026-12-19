import { Link } from "wouter";
import { Trash2, ShieldCheck, Clock, Mail, FileCheck2, AlertTriangle, HelpCircle } from "lucide-react";
import LegalLayout, { SectionAnchor, SectionHeading, Bullet, InfoBox, type LegalSection } from "@/components/layout/legal-layout";
import { useCompanySettings, LEGAL_COMPANY_NAME, COMPANY_CIN, COMPANY_REGISTERED_ADDRESS } from "@/lib/company-settings";
import { SUPPORT_EMAIL } from "@/lib/support-config";

const LAST_UPDATED = "19 December 2026";

const sections: LegalSection[] = [
  { id: "how-to-request", icon: Trash2, title: "How to Request Account Deletion", color: "text-rose-400" },
  { id: "data-deleted", icon: FileCheck2, title: "Data Deleted Upon Verification", color: "text-emerald-400" },
  { id: "statutory-retention", icon: ShieldCheck, title: "Statutory Financial & KYC Retention", color: "text-amber-400" },
  { id: "timeline", icon: Clock, title: "Processing Timeline", color: "text-cyan-400" },
  { id: "contact", icon: Mail, title: "Support & Grievance Contact", color: "text-violet-400" },
];

export default function AccountDeletionPage() {
  const { supportEmail, supportPhone } = useCompanySettings();
  const contactEmail = supportEmail || SUPPORT_EMAIL;

  return (
    <LegalLayout
      title="Account & Data Deletion"
      subtitle="Request deletion of your RasoKart merchant, agent, or user account and associated personal data."
      lastUpdated={LAST_UPDATED}
      badgeText="Google Play & DPDP Data Deletion Policy"
      sections={sections}
      intro={
        <InfoBox variant="neutral">
          This page applies to the <strong>RasoKart</strong> web platform (<code>rasokart.com</code>) and the{" "}
          <strong>RasoKart Android App</strong> (<code>com.rasokart.app</code>), operated by{" "}
          <strong>{LEGAL_COMPANY_NAME}</strong> (CIN: {COMPANY_CIN}).
        </InfoBox>
      }
    >
      <section>
        <SectionAnchor id="how-to-request" />
        <SectionHeading id="how-to-request" icon={Trash2} title="1. How to Request Account Deletion" color="text-rose-400" />
        <p className="text-sm text-muted-foreground leading-relaxed mb-4">
          You can request permanent closure of your RasoKart account and deletion of non-statutory personal data through either of the following verified channels:
        </p>
        <ul className="space-y-2.5 mb-4">
          <Bullet>
            <strong>In-App / Web Portal:</strong> Log in to your RasoKart Merchant or Agent dashboard, open{" "}
            <Link href="/merchant/support" className="text-primary underline">Support Tickets</Link>, and submit a ticket with subject{" "}
            <code>Account Deletion Request</code> from your registered account.
          </Bullet>
          <Bullet>
            <strong>Email Request:</strong> Send an email from your registered email address to{" "}
            <a href={`mailto:${contactEmail}?subject=RasoKart%20Account%20Deletion%20Request`} className="text-primary underline">
              {contactEmail}
            </a>{" "}
            with your Registered Email, Mobile Number, and Merchant / Partner Business Name.
          </Bullet>
          <Bullet>
            <strong>Identity & Balance Check:</strong> Before closure, our team verifies account ownership and confirms there are no open disputes, pending settlements, or uncleared wallet balances.
          </Bullet>
        </ul>
      </section>

      <section>
        <SectionAnchor id="data-deleted" />
        <SectionHeading id="data-deleted" icon={FileCheck2} title="2. Data Deleted Upon Verification" color="text-emerald-400" />
        <p className="text-sm text-muted-foreground leading-relaxed mb-3">
          Once your deletion request is verified and any pending settlement is cleared, we permanently delete or irreversibly anonymize:
        </p>
        <ul className="space-y-2">
          <Bullet>Account login credentials, password hashes, active sessions, and OTP tokens.</Bullet>
          <Bullet>REST API keys, webhook secrets, saved filters, notification preferences, and push notification subscriptions.</Bullet>
          <Bullet>Marketing preferences, draft applications, and non-transactional profile details.</Bullet>
        </ul>
      </section>

      <section>
        <SectionAnchor id="statutory-retention" />
        <SectionHeading id="statutory-retention" icon={ShieldCheck} title="3. Statutory Financial & KYC Retention" color="text-amber-400" />
        <InfoBox variant="warning">
          Under Indian law — including the Prevention of Money Laundering Act (PMLA), RBI/NPCI payment-partner guidelines, GST regulations, and the Income Tax Act — completed financial ledgers, tax invoices, payout/settlement audit trails, and KYC verification records must be securely retained in restricted compliance storage for <strong>5 to 8 years</strong> after account closure and cannot be prematurely erased.
        </InfoBox>
        <ul className="space-y-2 mt-4">
          <Bullet>Retained compliance records are locked from operational access and used solely for regulatory, tax, chargeback, or fraud-prevention obligations.</Bullet>
          <Bullet>Upon expiry of the mandatory statutory period, archived compliance records are securely purged.</Bullet>
        </ul>
      </section>

      <section>
        <SectionAnchor id="timeline" />
        <SectionHeading id="timeline" icon={Clock} title="4. Processing Timeline" color="text-cyan-400" />
        <ul className="space-y-2">
          <Bullet><strong>Acknowledgement:</strong> Within 2 business days of receiving your request.</Bullet>
          <Bullet><strong>Account Deactivation & Data Deletion:</strong> Completed within <strong>7 to 15 business days</strong> after ownership verification and settlement clearance.</Bullet>
          <Bullet><strong>Confirmation:</strong> A final written confirmation is emailed to your registered email address once deletion is complete.</Bullet>
        </ul>
      </section>

      <section>
        <SectionAnchor id="contact" />
        <SectionHeading id="contact" icon={Mail} title="5. Support & Grievance Contact" color="text-violet-400" />
        <div className="rounded-xl border border-border/50 bg-card/40 p-4 space-y-2 text-sm text-muted-foreground">
          <p><strong className="text-foreground">Entity:</strong> {LEGAL_COMPANY_NAME}</p>
          <p><strong className="text-foreground">Registered Office:</strong> {COMPANY_REGISTERED_ADDRESS}</p>
          <p>
            <strong className="text-foreground">Deletion & Privacy Email:</strong>{" "}
            <a href={`mailto:${contactEmail}?subject=RasoKart%20Account%20Deletion%20Request`} className="text-primary underline">
              {contactEmail}
            </a>
          </p>
          {supportPhone && (
            <p>
              <strong className="text-foreground">Support Phone:</strong>{" "}
              <a href={`tel:${supportPhone}`} className="text-primary underline">{supportPhone}</a>
            </p>
          )}
          <div className="pt-2 flex flex-wrap gap-3">
            <Link href="/privacy-policy" className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline">
              <AlertTriangle className="w-3.5 h-3.5" /> Read Privacy Policy
            </Link>
            <Link href="/grievance-officer" className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline">
              <HelpCircle className="w-3.5 h-3.5" /> Grievance Officer
            </Link>
          </div>
        </div>
      </section>
    </LegalLayout>
  );
}
