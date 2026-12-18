import { ScrollFade } from "@/components/ui/ScrollFade";
import { cn } from "@/utils/cn";
import { useMemo, useRef, useState } from "react";

export interface LegendEntry {
  /** Index into the chart's series array — the toggle key. */
  index: number;
  name: string;
  /** What the row shows: the name, or a shorter one that is still unique (MarketChart) */
  label?: string;
  /** Latest price for this outcome, or null if it never traded. */
  value: number | null;
  /** The pair's latest price (an Originality repository's DOWN), when the line has a pair. */
  pair?: number | null;
}

interface ChartLegendProps {
  entries: LegendEntry[];
  /** Indices currently drawn on the chart. */
  visible: Set<number>;
  hovered: number | null;
  onToggle: (index: number) => void;
  onToggleAll: (nextVisible: boolean) => void;
  onHover: (index: number | null) => void;
  formatValue: (value: number) => string;
  /** The lines drawn in a colour of their own (MarketChart), by index; the rest keep the plain dot */
  colours?: ReadonlyMap<number, string>;
}

/**
 * The series list, beside the chart rather than above it.
 *
 * These contests run 40+ outcomes at once, which a wrapped row of chips can't
 * hold. A bounded column with its own search gives every series a stable
 * position, sorted by current price so the leaders are always at the top, and
 * hovering one picks its line out of the band. The highest lines' dots wear their line's colour, so
 * the top of the list is the chart's key, in the same order. Each row reads like the ranking's:
 * the name, the price, and for a repository its dependencies price in beige.
 */
export function ChartLegend({
  entries,
  visible,
  hovered,
  onToggle,
  onToggleAll,
  onHover,
  formatValue,
  colours,
}: ChartLegendProps) {
  const [query, setQuery] = useState("");
  // A tap on a phone picks the line out (it would otherwise hide the very line the reader asked
  // for); a click toggles it, as before. "Hide all" / "Show all" works the same on both.
  const pointer = useRef("mouse");

  const sorted = useMemo(
    () =>
      [...entries].sort((a, b) => {
        const av = a.value ?? -Infinity;
        const bv = b.value ?? -Infinity;
        if (av !== bv) return bv - av;
        return a.name.localeCompare(b.name);
      }),
    [entries],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return sorted;
    // The full name, so "ethereum/" finds every repository of that owner
    return sorted.filter((entry) => entry.name.toLowerCase().includes(needle));
  }, [sorted, query]);

  const anyVisible = visible.size > 0;

  return (
    <div className="dp-ot-legend">
      <label className="dp-ot-find">
        <span className="ef-sr-only">Find a line in the chart</span>
        <input
          className="ef-input"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find in the chart"
          autoComplete="off"
          spellCheck={false}
        />
      </label>

      <div className="dp-ot-rows" onMouseLeave={() => onHover(null)}>
        <ScrollFade className="h-full min-h-0">
          <div className="dp-ot-list">
            {filtered.length === 0 && <p className="dp-ot-none">Nothing matches "{query.trim()}".</p>}

            {filtered.map((entry) => {
              const isVisible = visible.has(entry.index);
              const isHovered = hovered === entry.index;
              const label = entry.value === null ? "—" : formatValue(entry.value);
              const pair =
                entry.pair === undefined ? undefined : entry.pair === null ? "—" : formatValue(entry.pair);

              return (
                <button
                  key={entry.index}
                  type="button"
                  title={`${entry.name} · ${label}${pair ? ` · ${pair}` : ""} — click to ${isVisible ? "hide" : "show"} its line`}
                  aria-pressed={isVisible}
                  onPointerDown={(e) => {
                    pointer.current = e.pointerType || "mouse";
                  }}
                  onClick={() => (pointer.current === "touch" ? onHover(entry.index) : onToggle(entry.index))}
                  onMouseEnter={() => onHover(entry.index)}
                  onFocus={() => onHover(entry.index)}
                  // The winner's outcome rows (.if-trade-o): a colour dot, the name, the number
                  className={cn("dp-lgd", !isVisible && "is-off", isHovered && "is-hover")}
                >
                  <span
                    className={cn("if-trade-dot dp-ot-dot", !colours?.has(entry.index) && "is-rest")}
                    style={colours?.has(entry.index) ? { background: colours.get(entry.index) } : undefined}
                    aria-hidden="true"
                  />
                  <span className="dp-lgd-name">{entry.label ?? entry.name}</span>
                  <span className="dp-lgd-num">
                    {label}
                    {pair !== undefined && <span className="dp-ot-pairnum">{pair}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </ScrollFade>
      </div>

      <button
        type="button"
        onClick={() => onToggleAll(!anyVisible)}
        className="ef-btn ef-btn--ghost ef-btn--sm dp-ot-all"
      >
        {anyVisible ? "Hide all" : "Show all"}
      </button>
    </div>
  );
}
