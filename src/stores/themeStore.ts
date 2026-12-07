import { create } from "zustand";

export type Theme = "light" | "dark";

/** The kit's key (@seer-pm/ui-kit THEME_STORAGE_KEY), shared by every Seer site. */
const STORAGE_KEY = "seer-theme";
const media = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: light)")
    : undefined;

function readStored(): Theme | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function systemTheme(): Theme {
  return media()?.matches ? "light" : "dark";
}

type ThemeStore = {
  /** What the reader picked; null follows the OS. */
  stored: Theme | null;
  /** What is on screen. */
  theme: Theme;
  toggle: () => void;
};

/**
 * Light or dark, by the reader's choice or else the OS.
 *
 * The CSS does the switching (`html[data-theme]` and the `prefers-color-scheme` block in
 * index.css); `index.html` applies a stored choice before first paint. This store exists for
 * what CSS cannot reach: the charts, which take literal colours, and the wallet modal.
 */
export const useThemeStore = create<ThemeStore>()((set, get) => {
  const stored = typeof window === "undefined" ? null : readStored();

  media()?.addEventListener?.("change", () => {
    if (!get().stored) set({ theme: systemTheme() });
  });
  // The kit's ThemeToggle in the header sets <html data-theme>; follow it.
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
    new MutationObserver(() => {
      const a = document.documentElement.getAttribute("data-theme");
      if ((a === "light" || a === "dark") && a !== get().theme) set({ stored: readStored(), theme: a });
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  return {
    stored,
    theme: stored ?? systemTheme(),
    toggle: () => {
      const next: Theme = get().theme === "dark" ? "light" : "dark";
      // A choice equal to the OS is still stored: the reader asked for it, and it should hold if
      // the OS switches later.
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Private mode: the choice lasts for this page only.
      }
      document.documentElement.setAttribute("data-theme", next);
      set({ stored: next, theme: next });
    },
  };
});

/** Reads a token's current value, for code that needs a literal colour. */
export function cssVar(name: string): string {
  if (typeof window === "undefined") return "";
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
