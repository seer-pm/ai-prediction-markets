import { ChartLegend, type LegendEntry } from "@/components/ChartLegend";
import { COLOURED, colourSlots } from "@/components/chartColours";
import { EmptyState } from "@/components/ui";
import { ChartSeries } from "@/types";
import { cssVar, useThemeStore } from "@/stores/themeStore";
import { withAlpha } from "@/utils/color";
import { gridSlots, gridStep, onGrid } from "@/utils/chartGrid";
import { valueAt } from "@/utils/lineValueAt";
import {
  createChart,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  LineSeries,
  LineStyle,
  LineType,
  type MouseEventParams,
  TickMarkType,
  type IRange,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import React, {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import ErrorBoundary from "./ErrorBoundary";

/**
 * One line of the chart. `pair` is the same market's other price where the page shows two (an
 * Originality repository: UP is the line, DOWN its pair). The pair is not drawn: it shows in the
 * tooltip and the legend, in the dependencies colour, so the scale zooms to the lines themselves.
 */
export type ChartLine = ChartSeries & { pair?: ChartSeries };

/** The legend's wording: what a line is, and what its pair is. The ranking's legend says the same. */
export interface ChartKeys {
  line: string;
  pair?: string;
}

/** A price as the winner prints it: percent, one decimal */
const formatPricePct = (value: number) => {
  const p = value * 100;
  if (!Number.isFinite(p) || Math.abs(p) < 1e-9) return "0%";
  // Small weights keep their precision rather than all reading "0.0%" (the winner writes "<0.1%")
  if (Math.abs(p) < 0.1) return "<0.1%";
  return `${p.toFixed(Math.abs(p) < 1 ? 2 : 1)}%`;
};

/** The point's moment as the page writes its "prices read" times: 18 Dec 2026, 01:30 UTC */
const formatWhen = (time: number) => {
  const d = new Date(time * 1000);
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const hm = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
  return `${day}, ${hm} UTC`;
};

/** Further than this (px) a press is a drag */
const DRAG_PX = 5;
/** How close (px) the pointer must be to a line to pick it out */
const HIT_PX = 8;
/** A finger's reach on a tap */
const HIT_TOUCH_PX = 16;
/** A plot narrower than this (a phone) gets a shorter name for the picked line on the price scale */
const NARROW_PX = 420;

/** A line's name on the price scale, kept short enough not to cover the plot */
const truncate = (name: string, max = 22) => {
  const short = name.slice(name.lastIndexOf("/") + 1) || name;
  return short.length <= max ? short : short.slice(0, max - 1) + "…";
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string);

/** A token's colour as a hex literal for the chart library (which can't read CSS variables) */
const hexVar = (name: string, fallback: string) => {
  const v = cssVar(name);
  return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
};

/** Its own colours, by slot, for the dark page (deep-app.css, --dp-ot-line-N): none purple or blue */
const LINE_FALLBACK = ["#E76624", "#00A888", "#AF5840", "#D28E05", "#E24D8B", "#0AAC23", "#26B0C9", "#EB6263"];
/** The other lines: the chart's purple, thin and see-through, a cloud the coloured lines stand out of */
const CLOUD_ALPHA = 0.32;
/** The other lines while one is picked */
const CLOUD_DIM_ALPHA = 0.1;

/**
 * The page's colours, read from the kit's tokens whenever the theme changes: the eight lines'
 * own colours (deep-app.css, checked with the dataviz validator against the card surface in both
 * themes), the rest in the chart's purple (--chart-1), a picked uncoloured line in the ink (--chart-2), and
 * axis text, grid and crosshair as the page's own charts draw them (chartkit.css: --text-2 ticks,
 * --chart-grid lines).
 */
function palette() {
  return {
    lines: LINE_FALLBACK.map((hex, i) => hexVar(`--dp-ot-line-${i + 1}`, hex)),
    rest: hexVar("--chart-1", "#9C6FF2"),
    picked: hexVar("--chart-2", "#EDEDF2"),
    tick: hexVar("--text-2", "#A8A8B3"),
    grid: hexVar("--chart-grid", "#26262C"),
    cross: hexVar("--text-3", "#67676F"),
    crossLabel: hexVar("--surface-3", "#242329"),
    font: cssVar("--font-sans") || '"Host Grotesk", system-ui, sans-serif',
  };
}
type Palette = ReturnType<typeof palette>;

const chromeOptions = (p: Palette) => ({
  layout: { background: { color: "transparent" }, textColor: p.tick, fontFamily: p.font, fontSize: 12 },
  grid: {
    vertLines: { color: p.grid, style: LineStyle.SparseDotted },
    horzLines: { color: p.grid, style: LineStyle.SparseDotted },
  },
  crosshair: {
    vertLine: { color: p.cross, labelBackgroundColor: p.crossLabel },
    horzLine: { color: p.cross, labelBackgroundColor: p.crossLabel },
  },
  timeScale: { borderColor: p.grid },
});

type Props = {
  /** Trades at their own times, as the background job stores them — see `ChartSeries` */
  data: ChartLine[];
  /** The charted market's own figures (a chart of one market of several); see ContestChart */
  totalVolumeMarket?: string | ReactElement;
  liquidity?: string | ReactElement;
  title?: string;
  description?: string;
  actions?: ReactNode;
  /** How a series' latest price reads in the legend and the tooltip. Percent by default. */
  formatValue?: (value: number) => string;
  keys?: ChartKeys;
};

/**
 * The section around the chart, in the contest page's own section style (the "Original against
 * dependencies" chart's): a section heading and line, the legend keys, then the chart on the card
 * surface. The loading, empty and error states use it too, so the page doesn't jump when data lands.
 */
export function ChartShell({
  title,
  description,
  actions,
  figures,
  keys,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  figures?: ReactNode;
  keys?: ChartKeys;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="dp-ot" aria-labelledby={id}>
      <div className="dp-ot-head">
        <div className="dp-ot-titles">
          <h2 className="sa-h2" id={id}>
            {title}
          </h2>
          {description && <p className="dp-ot-line">{description}</p>}
        </div>
        {actions && <div className="dp-ot-actions">{actions}</div>}
      </div>
      {(keys || figures) && (
        <div className="dp-ot-keys">
          {keys && (
            <>
              <span className="dp-ot-key">
                <span className="dp-ot-sw" aria-hidden="true" />
                {keys.line}
              </span>
              {keys.pair && (
                <span className="dp-ot-key">
                  <span className="dp-ot-sw is-pair" aria-hidden="true" />
                  {keys.pair}
                </span>
              )}
              <span className="dp-ot-key is-note">
                {keys.pair ? "Hover or tap a line or a name to see both prices" : "Hover or tap a line or a name to pick it out"}
              </span>
            </>
          )}
          {figures && <span className="dp-ot-figures">{figures}</span>}
        </div>
      )}
      <div className="dp-ot-box">{children}</div>
    </section>
  );
}

/* ================================
   COMPONENT
================================ */
const MarketChart = React.memo(function MarketChart({
  data,
  totalVolumeMarket,
  liquidity,
  title = "Price history",
  description,
  actions,
  formatValue = formatPricePct,
  keys,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Line">[]>([]);
  const paletteRef = useRef<Palette>(palette());

  // Series drawn on the chart, by index into `data`.
  const [visible, setVisible] = useState<Set<number>>(() => new Set(data.map((_, index) => index)));
  // The line picked out: from the legend (hover or focus) or from pointing at it on the chart
  const [hovered, setHovered] = useState<number | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const hoveredRef = useRef<number | null>(null);

  // Which lines these are, whatever their points: a refresh of the same ones keeps what the reader did
  const linesKey = data.map((line) => `${line.marketId}/${line.outcomeId}`).join();
  const lineCount = data.length;
  // The stretch the reader zoomed or panned to, kept over the rebuild a refresh brings. `end` is the
  // newest moment on the chart if the stretch reached it, null if not
  const viewRef = useRef<{ lines: string; range: IRange<Time>; end: number | null } | null>(null);

  // Keep the legend in step when the underlying series set changes.
  useEffect(() => {
    const all = new Set(Array.from({ length: lineCount }, (_, index) => index));
    setVisible(all);
    visibleRef.current = all;
    setHovered(null);
    hoveredRef.current = null;
  }, [linesKey, lineCount]);

  const legendEntries: LegendEntry[] = useMemo(() => {
    // Repositories by their short name, as the ranking writes them (owner/name -> name), unless two
    // share one; the full name stays in the row's title and the tooltip
    const short = (name: string) => name.slice(name.lastIndexOf("/") + 1) || name;
    const count = new Map<string, number>();
    for (const series of data) count.set(short(series.outcomeName), (count.get(short(series.outcomeName)) ?? 0) + 1);
    return data.map((series, index) => ({
      index,
      name: series.outcomeName,
      label: count.get(short(series.outcomeName)) === 1 ? short(series.outcomeName) : series.outcomeName,
      value: series.lastPrice,
      pair: series.pair ? series.pair.lastPrice : undefined,
    }));
  }, [data]);

  const appliedHighlight = useRef<number | null | undefined>(undefined);
  const highlightQueued = useRef(false);
  // The look each line has now, so that a change of the picked line touches only the lines it changes
  const looksRef = useRef<string[]>([]);
  // The plot's width, for how long a name on the price scale may be (set by the chart effect)
  const narrowRef = useRef(false);
  // The order the lines were added in (bottom first), and the picked line raised above them all
  const baseOrderRef = useRef<number[]>([]);
  const raisedRef = useRef<number | null>(null);

  // The lines with a colour of their own, and their slot
  const slots = useMemo(() => colourSlots(data), [data]);
  const theme = useThemeStore((s) => s.theme);
  const legendColours = useMemo(() => {
    void theme; // the colours are re-read when the theme flips
    const p = palette();
    return new Map([...slots].map(([index, slot]) => [index, p.lines[slot]]));
  }, [slots, theme]);

  /**
   * Pulls one line forward and pushes the rest back. At rest the highest eight lines are drawn in
   * their own colours, bold (the legend names them and reads their prices, in the same order and
   * colours), over the rest as a thin, see-through cloud in the chart's purple; the picked one is
   * drawn in full colour and thicker still (in the ink if it has no colour of its own), with its name
   * on the scale, and every other line is dimmed.
   */
  const applyHighlightNow = useCallback(
    (target: number | null) => {
      const p = paletteRef.current;
      const resting = target === null;
      const restyle = (index: number, look: Parameters<ISeriesApi<"Line">["applyOptions"]>[0]) => {
        const key = JSON.stringify(look);
        if (looksRef.current[index] === key) return;
        looksRef.current[index] = key;
        seriesRef.current[index].applyOptions(look);
      };
      // The picked line's name, kept short on a phone's narrow plot
      const maxName = narrowRef.current ? 12 : 18;
      // The picked line on top of the others; the one raised before goes back to its place
      const raised = raisedRef.current;
      if (raised !== target) {
        const all = seriesRef.current;
        if (raised !== null && all[raised]) all[raised].setSeriesOrder(baseOrderRef.current.indexOf(raised));
        if (target !== null && all[target]) all[target].setSeriesOrder(all.length - 1);
        raisedRef.current = target;
      }
      seriesRef.current.forEach((series, index) => {
        if (!series) return;
        if (!visibleRef.current.has(index)) {
          restyle(index, { visible: false, lastValueVisible: false, title: "" });
          return;
        }
        const isHovered = target === index;
        const slot = slots.get(index);
        const own = slot === undefined ? undefined : p.lines[slot];
        const color = isHovered
          ? (own ?? p.picked)
          : own !== undefined
            ? resting
              ? own
              : withAlpha(own, 0.28)
            : withAlpha(p.rest, resting ? CLOUD_ALPHA : CLOUD_DIM_ALPHA);
        restyle(index, {
          visible: true,
          lineWidth: isHovered ? 4 : own !== undefined ? 3 : 1,
          color,
          title: isHovered ? truncate(data[index]?.outcomeName ?? "", maxName) : "",
          // Only the picked line is labelled on the scale: eight labels stacked beside lines that sit
          // close together were pushed past the plot's top edge and over the scale's ticks. The
          // legend, in the same order and colours, reads the prices
          lastValueVisible: isHovered,
          priceLineVisible: false,
        });
      });
    },
    [data, slots],
  );

  /**
   * Several changes in one go (a legend row's enter and focus, say) become one, and nothing is done
   * when the picked line stays the same. It runs before the browser draws the frame, so the line
   * lights up together with its tooltip instead of a frame later.
   */
  const applyHighlight = useCallback(
    (target: number | null) => {
      hoveredRef.current = target;
      if (highlightQueued.current) return;
      highlightQueued.current = true;
      queueMicrotask(() => {
        highlightQueued.current = false;
        if (appliedHighlight.current === hoveredRef.current) return;
        appliedHighlight.current = hoveredRef.current;
        applyHighlightNow(hoveredRef.current);
      });
    },
    [applyHighlightNow],
  );

  // Visibility changes have to repaint even when the hovered series is the same.
  const refreshHighlight = useCallback(() => {
    appliedHighlight.current = undefined;
    applyHighlight(hoveredRef.current);
  }, [applyHighlight]);

  const handleHover = useCallback(
    (index: number | null) => {
      if (hoveredRef.current === index) return;
      hoveredRef.current = index;
      setHovered(index);
      applyHighlight(index);
    },
    [applyHighlight],
  );

  const toggleSeries = useCallback(
    (index: number) => {
      // Built outside the state updater: `applyHighlight` reads the ref
      // synchronously, and React may run an updater more than once.
      const next = new Set(visibleRef.current);
      if (next.has(index)) next.delete(index);
      else next.add(index);

      visibleRef.current = next;
      setVisible(next);
      refreshHighlight();
    },
    [refreshHighlight],
  );

  const toggleAll = useCallback(
    (nextVisible: boolean) => {
      const next = nextVisible ? new Set(data.map((_, index) => index)) : new Set<number>();
      setVisible(next);
      visibleRef.current = next;
      refreshHighlight();
    },
    [data, refreshHighlight],
  );

  /* ============================
     CREATE CHART
  ============================ */
  useEffect(() => {
    if (!containerRef.current) return;

    const container = containerRef.current;
    const p = (paletteRef.current = palette());

    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      ...chromeOptions(p),
      // Day ticks only, and the lines run to the right edge (no empty bars after the last price)
      // minBarSpacing: months of 5-minute slots must fit a phone's width too; the library's
      // default (0.5px a point) cut the start of the contest off below about 900px
      timeScale: { timeVisible: false, rightOffset: 0, borderColor: p.grid, minBarSpacing: 0.001 },
      // Small margins: the default 20% headroom labelled prices above 100% on a 0-100% chart
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.06, bottom: 0.06 } },
    });

    chartRef.current = chart;

    const priceOptions: {
      title: string;
      lastValueVisible: boolean;
      priceLineVisible: boolean;
      priceFormat: { type: "custom"; minMove: number; formatter: (price: number) => string };
    } = {
      // Nothing on the price scale at rest: the legend is the readout, and a
      // hundred stacked labels made the right edge unreadable. The name comes
      // back only for the series being picked out.
      title: "",
      lastValueVisible: false,
      priceLineVisible: false,
      // Prices as the winner prints them: percent, never below 0% or above 100%
      priceFormat: {
        type: "custom" as const,
        minMove: 0.0001,
        formatter: (price: number) => `${(Math.abs(price) < 0.0005 ? 0 : price * 100).toFixed(1)}%`,
      },
    };
    // The library asks every line for its lowest and highest price each time it redraws, and walks the
    // whole grid for it. While the same stretch is in view the answer is the same, so it is kept. Not
    // before every line has its points (`complete`): until then each line added moves the others' slots.
    let complete = false;
    const priceRange = () => {
      let stretch = "";
      let kept: AutoscaleInfo | null = null;
      return (original: () => AutoscaleInfo | null) => {
        const view = complete ? chart.timeScale().getVisibleLogicalRange() : null;
        const now = view ? `${view.from}/${view.to}` : "";
        if (now && now === stretch) return kept;
        const res = original();
        if (res?.priceRange) {
          res.priceRange.minValue = Math.max(0, res.priceRange.minValue);
          res.priceRange.maxValue = Math.min(1, res.priceRange.maxValue);
        }
        stretch = now;
        kept = res;
        return res;
      };
    };
    // Every line on one evenly spaced grid, so that each day is as wide as the next (utils/chartGrid)
    const all = data.flatMap((line) => [line.points, line.pair?.points ?? []]).filter((points) => points.length);
    const starts = all.map((points) => points[0][0]);
    const ends = all.map((points) => points[points.length - 1][0]);
    const from = Math.min(...starts);
    const to = Math.max(...ends);
    const step = starts.length ? gridStep(from, to) : 0;
    const drawn = data.map((line) => ({
      points: onGrid(line.points, step),
      pair: line.pair && onGrid(line.pair.points, step),
    }));
    const toLine = (points: [number, number][]): LineData[] =>
      points.map(([time, value]) => ({ time: time as UTCTimestamp, value }));

    // Only the lines are drawn, so the scale zooms to them as the old chart did; a pair (DOWN) is
    // read in the tooltip and the legend. Kept by data index; added uncoloured first, then the
    // coloured ones from the eighth up, so the highest line is drawn on top of all.
    const drawOrder = data
      .map((_, index) => index)
      .sort((a, b) => (slots.get(b) ?? COLOURED) - (slots.get(a) ?? COLOURED));
    const series: ISeriesApi<"Line">[] = [];
    drawOrder.forEach((index) => {
      const s = chart.addSeries(LineSeries, {
        ...priceOptions,
        autoscaleInfoProvider: priceRange(),
        // A price holds until the next trade
        lineType: LineType.WithSteps,
        color: withAlpha(p.rest, CLOUD_ALPHA),
        lineWidth: 1,
      });
      s.setData(toLine(drawn[index].points));
      series[index] = s;
    });
    // Last, so that the lines keep their places in the drawing order: the empty slots of the grid
    if (starts.length) {
      const slots = gridSlots(from, to, step).map((time) => ({ time: time as UTCTimestamp }));
      // The first slot's own date is centred on the plot's edge, so only its right half would show
      // ("3" for the 23rd): left out, the next one says where the chart is.
      const first = slots[0].time;
      // Within one month no label would name it, so each day does ("25 Jun").
      const month = (t: number) => new Date(t * 1000).toISOString().slice(0, 7);
      const oneMonth = month(from) === month(to);
      const tickMarkFormatter = (time: Time, type: TickMarkType) => {
        if (time === first) return "";
        if (!oneMonth || type !== TickMarkType.DayOfMonth) return null;
        return new Date(Number(time) * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
      };
      chart.applyOptions({ timeScale: { tickMarkFormatter } });
      chart.addSeries(LineSeries, { ...priceOptions, crosshairMarkerVisible: false }).setData(slots);
    }
    complete = true;
    seriesRef.current = series;
    baseOrderRef.current = drawOrder;
    raisedRef.current = null;
    looksRef.current = [];
    narrowRef.current = container.clientWidth < NARROW_PX;

    // Until the reader pans or zooms, every resize refits the lines to the plot: a chart created
    // while its column was still being laid out would otherwise keep its first, narrow bar spacing
    // and draw everything against the right edge.
    const view = viewRef.current?.lines === linesKey ? viewRef.current : null;
    let moved = view !== null;
    if (view) {
      // A view that reached the newest price still does
      const by = view.end === null ? 0 : to - view.end;
      const range = { from: Number(view.range.from) + by, to: Number(view.range.to) + by };
      chart.timeScale().setVisibleRange(range as IRange<Time>);
    } else chart.timeScale().fitContent();
    // Restore whatever the legend had selected before this rebuild.
    appliedHighlight.current = undefined;
    applyHighlightNow(hoveredRef.current);

    // Pointing at a line picks it out and shows its prices at that moment, in the kit's tooltip look.
    // The nearest line is found here, from the data: the library's own `hoveredSeries` stays empty
    // for these series (most slots of the grid hold no point), and `seriesData` holds only
    // the lines with a point at that exact moment.
    // A finger gets no crosshair from a tap (the library follows it only on a long press), so a tap
    // picks the nearest line itself, with a wider reach.
    const tip = tipRef.current;
    let lastPointer = "mouse";
    // What the tooltip shows, and where
    let shown = "";
    const pickAt = (point: { x: number; y: number } | undefined, time: number | undefined, reach: number) => {
      let hit: number | undefined;
      if (point && time !== undefined) {
        let best = reach;
        data.forEach((_, i) => {
          if (!visibleRef.current.has(i)) return;
          const v = valueAt(drawn[i].points, time);
          const y = v === undefined ? null : seriesRef.current[i]?.priceToCoordinate(v);
          if (y == null) return;
          const dist = Math.abs(y - point.y);
          if (dist <= best) {
            best = dist;
            hit = i;
          }
        });
      }
      if (!point || time === undefined || hit === undefined) {
        if (tip) tip.classList.remove("is-on");
        shown = "";
        handleHover(null);
        return;
      }
      handleHover(hit);
      const now = `${hit}/${time}/${point.x}/${point.y}/${container.clientWidth}`;
      if (!tip || now === shown) return;
      shown = now;
      const line = data[hit];
      const main = valueAt(drawn[hit].points, time);
      const pairPoints = drawn[hit].pair;
      const pair = pairPoints && valueAt(pairPoints, time);
      const parts = [`<span class="dp-ot-tip-h">${esc(line.outcomeName)}</span>`];
      if (main !== undefined) {
        parts.push(
          `<span><b>${esc(formatValue(main))}</b> <span class="dp-ot-tip-k">${esc(keys?.line ?? "price")}</span>` +
            (pair !== undefined
              ? ` · <b class="is-pair">${esc(formatValue(pair))}</b> <span class="dp-ot-tip-k">${esc(keys?.pair ?? "")}</span>`
              : "") +
            "</span>",
        );
      }
      parts.push(`<span class="dp-ot-tip-k">${esc(formatWhen(time))}</span>`);
      // Back to the plot's corner before it is filled and measured: left where the last tooltip stood,
      // a wider one reaches past a phone's screen for that moment, and the browser keeps the page that wide
      tip.style.transform = "";
      tip.innerHTML = parts.join("");
      tip.classList.add("is-on");
      const W = container.clientWidth;
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      const x = Math.max(4, Math.min(W - tw - 4, point.x + 14));
      const y = point.y - th - 12 < 4 ? point.y + 16 : point.y - th - 12;
      tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    };
    // The library reports the pointer far more often than it moves: again for every line that is
    // restyled, a hundred at a time, and twice for each step of a drag. So the line is looked for once,
    // after the last report and still before the frame is drawn.
    let latest: MouseEventParams<Time> | null = null;
    const onMove = (param: MouseEventParams<Time>) => {
      // After a tap, the library's own events must not clear what the tap picked
      if (lastPointer !== "mouse" && !param.point) return;
      const queued = latest !== null;
      latest = param;
      if (queued) return;
      queueMicrotask(() => {
        const move = latest;
        latest = null;
        if (move && chartRef.current === chart) pickAt(move.point, typeof move.time === "number" ? move.time : undefined, HIT_PX);
      });
    };
    // From pointer events: the library cancels a touch's default, so a tap never becomes a click
    let down: { x: number; y: number; at: number } | null = null;
    const onPointerDown = (e: PointerEvent) => {
      lastPointer = e.pointerType || "mouse";
      down = { x: e.clientX, y: e.clientY, at: e.timeStamp };
    };
    const onTap = (e: PointerEvent) => {
      const start = down;
      down = null;
      if (lastPointer === "mouse" || !start) return;
      // A drag pans the chart; only a short, still touch is a tap
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10 || e.timeStamp - start.at > 500) return;
      const r = container.getBoundingClientRect();
      const point = { x: e.clientX - r.left, y: e.clientY - r.top };
      const t = chart.timeScale().coordinateToTime(point.x);
      pickAt(point, typeof t === "number" ? t : undefined, HIT_TOUCH_PX);
    };
    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointerup", onTap);
    chart.subscribeCrosshairMove(onMove);

    /*
     * Deliberately not `autoSize`. Tabs are kept alive behind `display: none`,
     * which collapses this container to 0x0 — autoSize would resize a
     * hundred-series chart down to nothing on every tab switch and lay it all
     * out again on the way back. Ignoring zero-size measurements leaves a
     * hidden chart untouched, and one resize per frame covers real ones.
     */
    let resizeFrame: number | null = null;
    const markMoved = () => {
      moved = true;
    };
    // A tap or a click only picks a line; a drag moves the chart
    let pressedAt: number | null = null;
    const onPress = (event: PointerEvent) => {
      pressedAt = event.clientX;
    };
    const onDrag = (event: PointerEvent) => {
      if (event.buttons && pressedAt !== null && Math.abs(event.clientX - pressedAt) > DRAG_PX) moved = true;
    };
    container.addEventListener("wheel", markMoved, { passive: true });
    container.addEventListener("pointerdown", onPress);
    container.addEventListener("pointermove", onDrag);
    let plotWidth = container.clientWidth;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (!box || box.width === 0 || box.height === 0) return;
      if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = null;
        chart.applyOptions({ width: Math.floor(box.width), height: Math.floor(box.height) });
        // A tooltip placed for the old width (a turned phone) could stand past the new one
        if (tip && box.width !== plotWidth) {
          plotWidth = box.width;
          tip.classList.remove("is-on");
          tip.style.transform = "";
          shown = "";
        }
        if (!moved) chart.timeScale().fitContent();
        const narrow = box.width < NARROW_PX;
        if (narrow !== narrowRef.current) {
          narrowRef.current = narrow;
          appliedHighlight.current = undefined;
          applyHighlightNow(hoveredRef.current);
        }
      });
    });
    observer.observe(container);

    return () => {
      const range = moved ? chart.timeScale().getVisibleRange() : null;
      viewRef.current = range && { lines: linesKey, range, end: Number(range.to) >= to - step ? to : null };
      chart.unsubscribeCrosshairMove(onMove);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointerup", onTap);
      container.removeEventListener("wheel", markMoved);
      container.removeEventListener("pointerdown", onPress);
      container.removeEventListener("pointermove", onDrag);
      observer.disconnect();
      if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = [];
    };
  }, [data, linesKey, slots, applyHighlightNow, handleHover, formatValue, keys]);

  // Recolour the lines, axis, grid and crosshair when the theme flips.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    paletteRef.current = palette();
    chart.applyOptions(chromeOptions(paletteRef.current));
    appliedHighlight.current = undefined;
    applyHighlightNow(hoveredRef.current);
  }, [theme, applyHighlightNow]);

  const figures =
    totalVolumeMarket || liquidity ? (
      <>
        {totalVolumeMarket}
        {totalVolumeMarket && liquidity && <span aria-hidden="true"> · </span>}
        {liquidity}
      </>
    ) : undefined;

  return (
    <ChartShell title={title} description={description} actions={actions} keys={keys} figures={figures}>
      <ErrorBoundary
        fallback={(error) => <EmptyState title="The chart could not be drawn" description={error.message} />}
      >
        {/* Chart and legend side by side on a wide column; the legend drops underneath as a short
            scrollable band on narrow ones (deep-app.css, .dp-ot-grid). */}
        <div className="dp-ot-grid">
          <div className="dp-ot-plot">
            <div ref={containerRef} className="dp-ot-canvas" />
            <div ref={tipRef} className="dp-ot-tip" aria-hidden="true" />
          </div>
          <div className="dp-ot-side">
            <ChartLegend
              entries={legendEntries}
              colours={legendColours}
              visible={visible}
              hovered={hovered}
              onToggle={toggleSeries}
              onToggleAll={toggleAll}
              onHover={handleHover}
              formatValue={formatValue}
            />
          </div>
        </div>
      </ErrorBoundary>
    </ChartShell>
  );
});

export default MarketChart;
