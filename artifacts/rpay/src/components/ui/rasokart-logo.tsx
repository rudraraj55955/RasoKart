import { useId } from "react";

interface RasoKartLogoProps {
  size?: number;
  className?: string;
}

export function RasoKartLogo({ size = 32, className = "" }: RasoKartLogoProps) {
  const uid = useId().replace(/:/g, "");
  const borderGradId = `rk-grad-border-${uid}`;
  const sheenGradId = `rk-grad-sheen-${uid}`;
  const clipId = `rk-clip-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 180 180"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="RasoKart Logo"
    >
      <defs>
        <linearGradient id={borderGradId} x1="0" y1="0" x2="180" y2="180" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6366f1" stopOpacity="0.45" />
          <stop offset="50%" stopColor="#06b6d4" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#10b981" stopOpacity="0.45" />
        </linearGradient>
        <linearGradient id={sheenGradId} x1="0" y1="0" x2="0" y2="180" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={clipId}>
          <rect x="4" y="4" width="172" height="172" rx="36" />
        </clipPath>
      </defs>
      <rect width="180" height="180" rx="40" fill="#ffffff" />
      <image
        href="/brand/rk-ribbon-icon-512.png"
        x="8"
        y="8"
        width="164"
        height="164"
        preserveAspectRatio="xMidYMid meet"
        clipPath={`url(#${clipId})`}
      />
      <rect x="2" y="2" width="176" height="176" rx="38" fill={`url(#${sheenGradId})`} opacity="0.18" />
      <rect x="2" y="2" width="176" height="176" rx="38" stroke={`url(#${borderGradId})`} strokeWidth="4" />
    </svg>
  );
}
