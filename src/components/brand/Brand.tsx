import type { ReactNode, SVGProps } from "react";
import type { SeerAppId } from "./seerApps";

/**
 * Brand marks from the InfoFi design (Seer Rebrand Contest Part II winner,
 * https://info-fin.netlify.app): the two-piece bolt mark and the Seer wordmark beside it.
 */

const MARK_BASE =
  "M19.41 0.59 A2 2 0 0 1 20.83 0 L28 0 A2 2 0 0 1 30 2 L30 9.7 A0.3 0.3 0 0 1 29.7 10 L20.41 10 A1 1 0 0 0 19.71 10.29 L11.71 18.29 A1 1 0 0 0 12.41 20 L18.55 20 A0.6 0.6 0 0 1 18.98 21.02 L10.09 29.91 A0.3 0.3 0 0 1 9.88 30 L2 30 A2 2 0 0 1 0 28 L0 20.83 A2 2 0 0 1 0.59 19.41 Z";
const MARK_TOP =
  "M20.59 39.41 A2 2 0 0 1 19.17 40 L12 40 A2 2 0 0 1 10 38 L10 30.3 A0.3 0.3 0 0 1 10.3 30 L19.59 30 A1 1 0 0 0 20.29 29.71 L28.29 21.71 A1 1 0 0 0 27.59 20 L21.45 20 A0.6 0.6 0 0 1 21.02 18.98 L29.91 10.09 A0.3 0.3 0 0 1 30.12 10 L38 10 A2 2 0 0 1 40 12 L40 19.17 A2 2 0 0 1 39.41 20.59 Z";
const WORD =
  "M157 58C154 21 121 0 77 0C34 0 0 24 0 53C0 85 35 96 67 103C98 110 119 113 119 128C119 142 102 150 80 150C58 150 41 140 39 122L0 122C2 158 36 180 80 180C128 180 158 158 158 127C158 95 128 84 90 76C58 69 38 64 38 52C38 39 55 31 77 31C97 31 114 41 118 58ZM342.24 102L213 102A46 58 0 0 0 297.84 119L338.47 119A85 90 0 1 1 342.24 102ZM213.78 74L302.22 74A46 58 0 0 0 213.78 74ZM528.24 102L399 102A46 58 0 0 0 483.84 119L524.47 119A85 90 0 1 1 528.24 102ZM399.78 74L488.22 74A46 58 0 0 0 399.78 74ZM551 180L551 59A55 55 0 0 1 606 4L662 4L662 43L590 43L590 180Z";

export function SeerMark({ size = 24, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden focusable="false" {...props}>
      <path fill="currentColor" d={MARK_BASE} />
      <path fill="currentColor" d={MARK_TOP} />
    </svg>
  );
}

/** Mark plus "seer", as in the footer. */
export function SeerLogo({ height = 24, ...props }: SVGProps<SVGSVGElement> & { height?: number }) {
  return (
    <svg
      viewBox="0 0 141.49 40"
      height={height}
      width={(height * 141.49) / 40}
      aria-hidden
      focusable="false"
      {...props}
    >
      <path fill="currentColor" d={MARK_BASE} />
      <path fill="currentColor" d={MARK_TOP} />
      <g transform="translate(46.6 7.1) scale(0.143333)">
        <path fill="currentColor" fillRule="evenodd" d={WORD} />
      </g>
    </svg>
  );
}

const glyph = (props: SVGProps<SVGSVGElement>) => ({
  viewBox: "0 0 24 24",
  width: 18,
  height: 18,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  focusable: "false" as const,
  ...props,
});

export const MoonIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...glyph({ width: 20, height: 20, ...props })}>
    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z" />
  </svg>
);

export const SunIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...glyph({ width: 20, height: 20, ...props })}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
  </svg>
);

export const MenuIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...glyph({ width: 20, height: 20, ...props })}>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
);

const APP_ICONS: Record<SeerAppId, ReactNode> = {
  seer: (
    <>
      <path d="M4 8h16" />
      <path d="M4 8q2.667 4 5.333 0q2.667 4 5.334 0q2.666 4 5.333 0" />
      <path d="M6 8v12M18 8v12M6 15h12" />
    </>
  ),
  deep: (
    <>
      <path d="M4 20A8 12 0 0 1 20 20" />
      <path d="M8 20v-7h8v7" />
      <path d="M17 10.5V8M16 8h2" />
    </>
  ),
  futarchy: (
    <>
      <rect x="4" y="10" width="16" height="10" rx="1" />
      <path d="M10 20v-3a2 2 0 0 1 4 0v3" />
      <path d="M12 10V4" />
      <rect x="12" y="4" width="4" height="2.5" />
    </>
  ),
  opportunity: (
    <>
      <rect x="3" y="5" width="18" height="11" rx="1" />
      <path d="M7 16v4M17 16v4" />
      <rect x="6" y="8" width="5" height="5" />
      <rect x="13" y="7" width="5" height="6" />
    </>
  ),
  riskline: <path d="M3 7h18M12 4v3M7 9v8M12 9v8M17 9v8M3 19h18" />,
};

export function AppIcon({ id, ...props }: { id: SeerAppId } & SVGProps<SVGSVGElement>) {
  return <svg {...glyph(props)}>{APP_ICONS[id]}</svg>;
}
