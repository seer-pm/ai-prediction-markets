import type { ReactNode, SVGProps } from "react";
import type { SeerAppId } from "./seerApps";

/**
 * Seer brand marks. The mark is Seer's crow, from Seer's own logo (seer-pm/demo web/src/lib/icons.tsx
 * SeerLogo, also docs/logo/light.svg): the manager's call on 2026-12-09, in place of InfoFi's bolt.
 * The "seer" wordmark beside it is still InfoFi's.
 *
 * The kit's AppHeader and AppFooter draw their own bolt and take no mark, so on screen the crow comes
 * from public/seer-crow.svg and public/seer-lockup.svg through the override at the end of index.css.
 */

const CROW_VIEWBOX = "0.05 1.4 63 63";
const CROW_PATHS = [
  "M53.12 45.14a.7.7 0 0 1-.39-.11.78.78 0 0 1-.28-1.03 26.66 26.66 0 0 0-5.12-33.28.78.78 0 0 1 0-1.11.79.79 0 0 1 1.11-.06 28.2 28.2 0 0 1 5.36 35.21.79.79 0 0 1-.68.38ZM29.47 58.65c-.57 0-1.14 0-1.69-.06a24.28 24.28 0 0 1-2.51-.26 27.82 27.82 0 0 1-5.67-1.47c-.86-.32-1.69-.68-2.47-1.06A28.31 28.31 0 0 1 13 53.3a27.41 27.41 0 0 1-2.23-1.8A28.46 28.46 0 0 1 7.41 48a24.85 24.85 0 0 1-1.5-2.08 28.22 28.22 0 0 1-2.05-3.69c-.37-.81-.7-1.64-1-2.45a27.11 27.11 0 0 1-1-3.39c-.17-.77-.3-1.59-.41-2.41s-.18-1.87-.2-2.79v-.74a28.23 28.23 0 0 1 28.27-28.2A27.93 27.93 0 0 1 36.1 3a.79.79 0 0 1-.36 1.53 27.06 27.06 0 0 0-6.22-.74A26.67 26.67 0 0 0 2.87 30.43v.7c0 .87.09 1.75.2 2.64s.22 1.54.38 2.27a25.32 25.32 0 0 0 .9 3.2 23.71 23.71 0 0 0 .93 2.31A28.17 28.17 0 0 0 7.22 45c.44.67.91 1.32 1.42 2a26.13 26.13 0 0 0 3.15 3.33c.67.6 1.38 1.17 2.1 1.7a26.51 26.51 0 0 0 3.93 2.35 23.36 23.36 0 0 0 2.33 1 26.14 26.14 0 0 0 5.35 1.38 21.67 21.67 0 0 0 2.37.25 27.39 27.39 0 0 0 3.39 0 .79.79 0 0 1 .84.73.8.8 0 0 1-.74.84c-.62.05-1.26.07-1.89.07Z",
  "M44.12 35.1c0 .68-.7 1.15-1.91 1.29a10.6 10.6 0 0 1-10.66-6.3.81.81 0 0 1 0-.61.84.84 0 0 1 .41-.46.83.83 0 0 1 .6 0 .78.78 0 0 1 .46.41 9.38 9.38 0 0 0 6.41 5.16 9.54 9.54 0 0 0 2.37.27c-2-1-3.38-1.91-5.51-5.64a5.09 5.09 0 0 0-3.54-2.95 9.21 9.21 0 0 1-3.69-2c-3.32-2.85-2.36-5.94-2.12-6.58.34-1.37 2.2-2.1 5.83-2.28 1.33-.07 2.63 0 3.49 0-1.57-1.6-6.36-2-8-2h-.36l-.21-.15c-2.7-2-5.2-2.54-7.41-1.74-4.38 1.59-6.86 8.12-7.8 11.2a1.77 1.77 0 0 1 1 .3c1 .66.48 1.78 0 2.76a8.82 8.82 0 0 0-1 3.8v.35c0 3.75-.12 12.51 22.19 23.29l.16.08.11.13a20 20 0 0 1 1.63 2.76c.09.2.19.39.27.6a.7.7 0 0 1-.47 1h-.24a.91.91 0 0 1-.83-.53q-.12-.29-.27-.57a17.67 17.67 0 0 0-1.22-2.11c-23.05-11.18-23-20.62-22.92-24.65v-.35a10.24 10.24 0 0 1 1.16-4.45c.09-.2.25-.54.33-.78a1.05 1.05 0 0 0-.39.27.91.91 0 0 1-1.49-.9C11.22 21 13.9 12.13 19.74 10c2.68-1 5.6-.36 8.67 1.8a27.27 27.27 0 0 1 4.43.47c3.41.67 5.25 2 5.46 3.88l.11 1-1-.08c-4.88-.37-8.85.25-9 1v.18c0 .09-1.05 2.44 1.68 4.79a7.85 7.85 0 0 0 3.13 1.66c1.48.47 2.86.91 4.45 3.68 1.9 3.34 2.86 3.9 4.19 4.66.34.2.7.41 1.1.68l.19.12c.51.37.97.67.97 1.26Z",
  "M50.34 46.81a1 1 0 0 1-.72.89 1.64 1.64 0 0 1-.65.12 6 6 0 0 1-1.3-.19l-.55-.16a14.22 14.22 0 0 1-9-6.89.82.82 0 0 1 .19-1.09.79.79 0 0 1 .66-.13.73.73 0 0 1 .5.39 13.49 13.49 0 0 0 9.25 6.62c-3.35-3-6-8.23-6-8.27a.8.8 0 1 1 1.44-.69 30.61 30.61 0 0 0 5.14 7.4l.06.06c.49.54 1.12 1.13.98 1.94Z",
  "M61.71 62.9c-.28.64-.93 1-1.94 1h-.36a21.71 21.71 0 0 1-10.14-4l-.65-.48c-2.21-1.59-3.8-2.74-6.27-7.36a7.2 7.2 0 0 0-.91-.4A20.64 20.64 0 0 1 34.22 47c-6.78-6.32-9.83-12.14-9.08-17.32a.8.8 0 0 1 1.38-.43.77.77 0 0 1 .19.65c-.84 5.76 4.21 11.85 8.59 15.94 4.05 3.76 6.94 4.73 8 5a.34.34 0 0 1 .12 0l.27.16.08.28c4.28 8.82 14.89 11 15 11a6.14 6.14 0 0 0 1.18.11.36.36 0 0 0 .26-.18.24.24 0 0 0 0-.23 12.22 12.22 0 0 0-1.61-1.81c-7.1-6.76-8.73-9.39-9.07-10.36a.85.85 0 0 1 0-.61.76.76 0 0 1 .41-.45.81.81 0 0 1 1.06.38v.05c.07.22.89 2.4 8.73 9.87 1.77 1.69 2.4 2.95 1.98 3.85Z",
  "M43.79 8.1a7.73 7.73 0 0 0 1.19 3c-.25-.38-1.69-2.41-2.75-2.41-.58 0-1.24.61-1.76 1.23a11.93 11.93 0 0 0-.86 1.2c.13-.27 1.32-2.68.74-3.62s-3.29-1-3.29-1 2.76-.17 3.29-1-.6-3.34-.74-3.61a12.72 12.72 0 0 0 .87 1.2c.51.62 1.17 1.24 1.76 1.24 1.06 0 2.49-2 2.75-2.41a7.67 7.67 0 0 0-1.2 3 1 1 0 0 0 .15.57c.6.93 3.45 1 3.45 1s-2.85.08-3.46 1a1 1 0 0 0-.14.61Z",
];
const CROW_EYE = { cx: 22.89, cy: 14.11, r: 1.08 };
const WORD =
  "M157 58C154 21 121 0 77 0C34 0 0 24 0 53C0 85 35 96 67 103C98 110 119 113 119 128C119 142 102 150 80 150C58 150 41 140 39 122L0 122C2 158 36 180 80 180C128 180 158 158 158 127C158 95 128 84 90 76C58 69 38 64 38 52C38 39 55 31 77 31C97 31 114 41 118 58ZM342.24 102L213 102A46 58 0 0 0 297.84 119L338.47 119A85 90 0 1 1 342.24 102ZM213.78 74L302.22 74A46 58 0 0 0 213.78 74ZM528.24 102L399 102A46 58 0 0 0 483.84 119L524.47 119A85 90 0 1 1 528.24 102ZM399.78 74L488.22 74A46 58 0 0 0 399.78 74ZM551 180L551 59A55 55 0 0 1 606 4L662 4L662 43L590 43L590 180Z";

const crowShapes = (
  <>
    {CROW_PATHS.map((d) => (
      <path key={d.slice(0, 12)} fill="currentColor" d={d} />
    ))}
    <circle fill="currentColor" {...CROW_EYE} />
  </>
);

/** The crow alone. Its lines are fine: Seer One draws it at 34px in the header, 30px in the footer. */
export function SeerMark({ size = 34, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg viewBox={CROW_VIEWBOX} width={size} height={size} aria-hidden focusable="false" {...props}>
      {crowShapes}
    </svg>
  );
}

/** Crow plus "seer", as in the footer (public/seer-lockup.svg draws the same at 30px tall). */
export function SeerLogo({ height = 30, ...props }: SVGProps<SVGSVGElement> & { height?: number }) {
  return (
    <svg
      viewBox="0 0 90.93 30"
      height={height}
      width={(height * 90.93) / 30}
      aria-hidden
      focusable="false"
      {...props}
    >
      <svg x="0" y="0" width="30" height="30" viewBox={CROW_VIEWBOX}>
        {crowShapes}
      </svg>
      <path fill="currentColor" fillRule="evenodd" transform="translate(34 7.26) scale(0.086)" d={WORD} />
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
