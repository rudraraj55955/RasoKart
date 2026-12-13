const SUPPRESSED_PREFIXES = [
  "/pay/",
  "/qr/",
  "/va/",
  "/checkout",
  "/payout-slip/",
  "/verify-payout/",
];

export interface SupportPortalLink {
  href: string;
  label: string;
  subtitle: string;
  showSecondarySupportCenter: boolean;
}

export function isHelpKartSuppressedPath(pathname: string): boolean {
  const path = (pathname || "").trim();
  return SUPPRESSED_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export function resolveSupportPortalLink(pathname: string): SupportPortalLink {
  const path = (pathname || "").trim();

  if (path.startsWith("/admin")) {
    return {
      href: "/admin/support-tickets",
      label: "Admin Support Tickets",
      subtitle: "Admin & Merchant Help Desk",
      showSecondarySupportCenter: true,
    };
  }

  if (path.startsWith("/merchant")) {
    return {
      href: "/merchant/support",
      label: "My Support Tickets",
      subtitle: "Merchant Help Desk",
      showSecondarySupportCenter: true,
    };
  }

  return {
    href: "/support-center",
    label: "Support Center & Tickets",
    subtitle: path.startsWith("/payout-merchant")
      ? "Payout Merchant Help Desk"
      : "Merchant & API Help Desk",
    showSecondarySupportCenter: false,
  };
}

/**
 * Returns true when the current route renders the fixed 64px mobile bottom nav
 * (`MobileBottomNav`), so the side-edge support dock always stays cleanly above it.
 */
export function hasMobileBottomNavPath(pathname: string): boolean {
  const path = (pathname || "").trim();
  return (
    path.startsWith("/admin") ||
    path.startsWith("/merchant") ||
    path.startsWith("/payout-merchant")
  );
}
