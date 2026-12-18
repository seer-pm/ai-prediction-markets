import { ChartLegend, type LegendEntry } from "@/components/ChartLegend";
import { EmptyState } from "@/components/ui";
import { ChartSeries } from "@/types";
import { cssVar, useThemeStore } from "@/stores/themeStore";
import { withAlpha } from "@/utils/color";
import { valueAt } from "@/utils/lineValueAt";
import {
  createChart,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  LineSeries,
  LineStyle,
  type MouseEventParams,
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
 * Originality repository: UP is the line, DOWN its pair). The pair is drawn only for the line picked
 * out, in the dependencies colour, so a hundred repositories stay one readable band.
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

/** How close (px) the pointer must be to a line to pick it out */
const HIT_PX = 8;
/** A finger's reach on a tap */
const HIT_TOUCH_PX = 16;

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

/**
 * The page's colours, read from the kit's tokens whenever the theme changes: lines in the list's
 * "original" purple (--chart-1), a pair in its "dependencies" beige (--jury), axis text, grid and
 * crosshair as the page's own charts draw them (chartkit.css: --text-2 ticks, --chart-grid lines).
 */
function palette() {
  return {
    line: hexVar("--chart-1", "#9C6FF2"),
    pair: hexVar("--jury", "#D9C08A"),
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
  /** Already resampled by the background job — see `ChartSeries`. Draw it, don't rebuild it. */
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
  const pairRef = useRef<(ISeriesApi<"Line"> | null)[]>([]);
  const paletteRef = useRef<Palette>(palette());

  // Series drawn on the chart, by index into `data`.
  const [visible, setVisible] = useState<Set<number>>(() => new Set(data.map((_, index) => index)));
  // The line picked out: from the legend (hover or focus) or from pointing at it on the chart
  const [hovered, setHovered] = useState<number | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const hoveredRef = useRef<number | null>(null);

  // Keep the legend in step when the underlying series set changes.
  useEffect(() => {
    setVisible(new Set(data.map((_, index) => index)));
    setHovered(null);
    hoveredRef.current = null;
  }, [data]);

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
  const highlightFrame = useRef<number | null>(null);

  /**
   * Pulls one line forward and pushes the rest back. At rest every line is the list's purple, faded
   * so a hundred of them read as a band with its outliers; the picked one is drawn solid, with its
   * name on the price scale and, when it has one, its pair in the dependencies colour.
   */
  const applyHighlightNow = useCallback(
    (target: number | null) => {
      const p = paletteRef.current;
      const many = seriesRef.current.length > 8;
      seriesRef.current.forEach((series, index) => {
        const pair = pairRef.current[index];
        if (!series) return;
        if (!visibleRef.current.has(index)) {
          series.applyOptions({ visible: false, lastValueVisible: false, title: "" });
          pair?.applyOptions({ visible: false, lastValueVisible: false, title: "" });
          return;
        }
        const isHovered = target === index;
        const resting = target === null;
        // A few lines in one colour can't be told apart at rest, so each carries its name on the
        // price scale; a hundred would bury the scale, so there only the picked one does
        const named = isHovered || (resting && !many);
        series.applyOptions({
          visible: true,
          lineWidth: isHovered ? 3 : resting && !many ? 2 : 1,
          color: isHovered ? p.line : resting ? withAlpha(p.line, many ? 0.5 : 0.9) : withAlpha(p.line, 0.14),
          title: named ? truncate(data[index]?.outcomeName ?? "") : "",
          lastValueVisible: named,
          priceLineVisible: false,
        });
        pair?.applyOptions({
          visible: isHovered,
          lineWidth: 2,
          color: p.pair,
          title: "",
          lastValueVisible: isHovered,
          priceLineVisible: false,
        });
      });
    },
    [data],
  );

  /**
   * Dragging the cursor down a hundred-row legend fires an enter event per row,
   * and each one would otherwise re-apply options to every series — thousands
   * of redraws for a gesture the eye reads as one. Collapse to one update per
   * frame, and skip it entirely when nothing actually changed.
   */
  const applyHighlight = useCallback(
    (target: number | null) => {
      if (highlightFrame.current !== null) cancelAnimationFrame(highlightFrame.current);
      highlightFrame.current = requestAnimationFrame(() => {
        highlightFrame.current = null;
        if (appliedHighlight.current === target) return;
        appliedHighlight.current = target;
        applyHighlightNow(target);
      });
    },
    [applyHighlightNow],
  );

  // Visibility changes have to repaint even when the hovered series is the same.
  const refreshHighlight = useCallback(() => {
    appliedHighlight.current = undefined;
    applyHighlight(hoveredRef.current);
  }, [applyHighlight]);

  useEffect(
    () => () => {
      if (highlightFrame.current !== null) cancelAnimationFrame(highlightFrame.current);
    },
    [],
  );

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
      // minBarSpacing: two months of 30-minute points must fit a phone's width too; the library's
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
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => AutoscaleInfo | null;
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
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const res = original();
        if (res?.priceRange) {
          res.priceRange.minValue = Math.max(0, res.priceRange.minValue);
          res.priceRange.maxValue = Math.min(1, res.priceRange.maxValue);
        }
        return res;
      },
    };
    // With pairs, the scale is fixed to every line's and pair's range: otherwise picking a line out
    // (its pair appearing) would rescale the chart under the pointer
    const withPairs = data.some((line) => line.pair);
    const span = withPairs
      ? data
          .flatMap((line) => [...line.points, ...(line.pair?.points ?? [])])
          .reduce((r, [, v]) => ({ min: Math.min(r.min, v), max: Math.max(r.max, v) }), { min: 1, max: 0 })
      : null;
    if (span) {
      priceOptions.autoscaleInfoProvider = () => ({
        priceRange: { minValue: Math.max(0, span.min), maxValue: Math.min(1, span.max) },
      });
    }
    const toLine = (series: ChartSeries): LineData[] =>
      series.points.map(([time, value]) => ({ time: time as UTCTimestamp, value }));

    const owner = new Map<ISeriesApi<"Line">, number>();
    data.forEach((line, i) => {
      // Pairs first, so a picked line is drawn over its pair
      let pair: ISeriesApi<"Line"> | null = null;
      if (line.pair) {
        pair = chart.addSeries(LineSeries, { ...priceOptions, visible: false, color: p.pair, lineWidth: 2 });
        pair.setData(toLine(line.pair));
        owner.set(pair, i);
      }
      pairRef.current.push(pair);
    });
    data.forEach((line, i) => {
      const series = chart.addSeries(LineSeries, { ...priceOptions, color: p.line, lineWidth: 1 });
      series.setData(toLine(line));
      seriesRef.current.push(series);
      owner.set(series, i);
    });

    chart.timeScale().fitContent();
    // Restore whatever the legend had selected before this rebuild.
    appliedHighlight.current = undefined;
    applyHighlightNow(hoveredRef.current);

    // Pointing at a line picks it out and shows its prices at that moment, in the kit's tooltip look.
    // The nearest line is found here, from the data: the library's own `hoveredSeries` stays empty
    // for these series (most of their points are collapsed flat runs), and `seriesData` holds only
    // the lines with a point at that exact moment.
    // A finger gets no crosshair from a tap (the library follows it only on a long press), so a tap
    // picks the nearest line itself, with a wider reach.
    const tip = tipRef.current;
    let lastPointer = "mouse";
    const pickAt = (point: { x: number; y: number } | undefined, time: number | undefined, reach: number) => {
      let hit: number | undefined;
      if (point && time !== undefined) {
        let best = reach;
        data.forEach((line, i) => {
          if (!visibleRef.current.has(i)) return;
          const v = valueAt(line.points, time);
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
        handleHover(null);
        return;
      }
      handleHover(hit);
      if (!tip) return;
      const line = data[hit];
      const main = valueAt(line.points, time);
      const pair = line.pair ? valueAt(line.pair.points, time) : undefined;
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
      tip.innerHTML = parts.join("");
      tip.classList.add("is-on");
      const W = container.clientWidth;
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      const x = Math.max(4, Math.min(W - tw - 4, point.x + 14));
      const y = point.y - th - 12 < 4 ? point.y + 16 : point.y - th - 12;
      tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    };
    const onMove = (param: MouseEventParams<Time>) => {
      // After a tap, the library's own events must not clear what the tap picked
      if (lastPointer !== "mouse" && !param.point) return;
      pickAt(param.point, typeof param.time === "number" ? param.time : undefined, HIT_PX);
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
    // Until the reader pans or zooms, every resize refits the lines to the plot: a chart created
    // while its column was still being laid out would otherwise keep its first, narrow bar spacing
    // and draw everything against the right edge.
    let moved = false;
    const markMoved = () => {
      moved = true;
    };
    container.addEventListener("wheel", markMoved, { passive: true });
    container.addEventListener("pointerdown", markMoved);
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (!box || box.width === 0 || box.height === 0) return;
      if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = null;
        chart.applyOptions({ width: Math.floor(box.width), height: Math.floor(box.height) });
        if (!moved) chart.timeScale().fitContent();
      });
    });
    observer.observe(container);

    return () => {
      chart.unsubscribeCrosshairMove(onMove);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointerup", onTap);
      container.removeEventListener("wheel", markMoved);
      container.removeEventListener("pointerdown", markMoved);
      observer.disconnect();
      if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
      chart.remove();
      seriesRef.current = [];
      pairRef.current = [];
    };
  }, [data, applyHighlightNow, handleHover, formatValue, keys]);

  // Recolour the lines, axis, grid and crosshair when the theme flips.
  const theme = useThemeStore((s) => s.theme);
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
