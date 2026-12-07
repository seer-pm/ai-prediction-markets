import { ChartLegend, type LegendEntry } from "@/components/ChartLegend";
import { Card, CardHeader, EmptyState } from "@/components/ui";
import { ChartSeries } from "@/types";
import { cssVar, useThemeStore } from "@/stores/themeStore";
import { withAlpha } from "@/utils/color";
import {
  createChart,
  type AutoscaleInfo,
  IChartApi,
  ISeriesApi,
  LineData,
  LineSeries,
  LineStyle,
  UTCTimestamp,
} from "lightweight-charts";
import React, {
  ReactElement,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import ErrorBoundary from "./ErrorBoundary";

/**
 * Series colours, led by the InfoFi chart palette (violet, blue, magenta, ochre), then extended
 * with hues held to a middle lightness so every line reads at 1px on both the light and the dark
 * ground and no single one dominates.
 */
const SERIES_COLORS = [
  "#7D33FF",
  "#2F8FCC",
  "#C2489A",
  "#B08A3E",
  "#1E9E6A",
  "#E0684A",
  "#5A6BE0",
  "#9C6FF2",
  "#3BA7B8",
  "#D4577A",
  "#8A8F2E",
  "#A05AD8",
  "#4C88D9",
  "#C97A2B",
];

/** A price as the winner prints it: percent, one decimal */
const formatPricePct = (value: number) => {
  const p = value * 100;
  if (!Number.isFinite(p) || Math.abs(p) < 1e-9) return "0%";
  // Small weights keep their precision rather than all reading "0.0%" (the winner writes "<0.1%")
  if (Math.abs(p) < 0.1) return "<0.1%";
  return `${p.toFixed(Math.abs(p) < 1 ? 2 : 1)}%`;
};

/** Axis, grid and crosshair colours come from the theme tokens, read when the theme changes. */
const chromeOptions = () => {
  const axis = cssVar("--chart-axis") || "#5C5C66";
  const grid = cssVar("--chart-grid") || "#E6E6EB";
  const line = cssVar("--text-3") || "#8E8E99";
  // The library picks the label's text colour for contrast, so the body ink works in both themes.
  const label = cssVar("--text-body") || "#3A3A43";
  return {
    layout: { textColor: axis },
    grid: {
      vertLines: { color: grid, style: LineStyle.SparseDotted },
      horzLines: { color: grid, style: LineStyle.SparseDotted },
    },
    crosshair: {
      vertLine: { color: line, labelBackgroundColor: label },
      horzLine: { color: line, labelBackgroundColor: label },
    },
    timeScale: { borderColor: grid },
  };
};

type Props = {
  /** Already resampled by the background job — see `ChartSeries`. Draw it, don't rebuild it. */
  data: ChartSeries[];
  totalVolumeMarket?: string | ReactElement;
  /** Current pool depth, printed beside the volume figure in the header. */
  liquidity?: string | ReactElement;
  title?: string;
  eyebrow?: string;
  description?: string;
  actions?: ReactNode;
  /** How a series' latest price reads in the legend. Weights by default. */
  formatValue?: (value: number) => string;
};

function truncateOutcomeName(name: string, maxLength = 14) {
  if (!name) return "";

  if (name.length <= maxLength) return name;

  return name.slice(0, maxLength - 2) + "…";
}

/* ================================
   COMPONENT
================================ */
const MarketChart = React.memo(function MarketChart({
  data,
  totalVolumeMarket,
  liquidity,
  title = "Price history",
  eyebrow,
  description,
  actions,
  formatValue = formatPricePct,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Line">[]>([]);
  const seriesTitles = useRef<string[]>([]);

  // Series drawn on the chart, by index into `data`.
  const [visible, setVisible] = useState<Set<number>>(
    () => new Set(data.map((_, index) => index)),
  );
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

  const legendEntries: LegendEntry[] = useMemo(
    () =>
      data.map((series, index) => ({
        index,
        name: series.outcomeName,
        color: SERIES_COLORS[index % SERIES_COLORS.length],
        value: series.lastPrice,
      })),
    [data],
  );

  const appliedHighlight = useRef<number | null | undefined>(undefined);
  const highlightFrame = useRef<number | null>(null);

  /**
   * Pulls one series forward and pushes the rest back. With forty overlapping
   * lines, picking one out of the tangle is otherwise guesswork.
   */
  const applyHighlightNow = useCallback((target: number | null) => {
    seriesRef.current.forEach((series, index) => {
      if (!series) return;
      const isVisible = visibleRef.current.has(index);
      if (!isVisible) {
        series.applyOptions({
          visible: false,
          lastValueVisible: false,
          title: "",
        });
        return;
      }

      const baseColor = SERIES_COLORS[index % SERIES_COLORS.length];
      const isHovered = target === index;
      const resting = target === null;

      series.applyOptions({
        visible: true,
        lineWidth: resting ? 2 : isHovered ? 3 : 1,
        color: resting || isHovered ? baseColor : withAlpha(baseColor, 0.18),
        title: isHovered ? (seriesTitles.current[index] ?? "") : "",
        lastValueVisible: isHovered,
        priceLineVisible: false,
      });
    });
  }, []);

  /**
   * Dragging the cursor down a hundred-row legend fires an enter event per row,
   * and each one would otherwise re-apply options to every series — thousands
   * of redraws for a gesture the eye reads as one. Collapse to one update per
   * frame, and skip it entirely when nothing actually changed.
   */
  const applyHighlight = useCallback(
    (target: number | null) => {
      if (highlightFrame.current !== null) {
        cancelAnimationFrame(highlightFrame.current);
      }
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
      if (highlightFrame.current !== null)
        cancelAnimationFrame(highlightFrame.current);
    },
    [],
  );

  const handleHover = useCallback(
    (index: number | null) => {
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
      const next = nextVisible
        ? new Set(data.map((_, index) => index))
        : new Set<number>();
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

    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { color: "transparent" },
        textColor: chromeOptions().layout.textColor,
        // The winner's charts label axes in the body face (chartkit.css), not a mono
        fontFamily: '"Host Grotesk", system-ui, sans-serif',
        fontSize: 12,
      },
      grid: chromeOptions().grid,
      crosshair: chromeOptions().crosshair,
      // Day ticks only, and the lines run to the right edge (no empty bars after the last price)
      timeScale: {
        timeVisible: false,
        rightOffset: 0,
        borderColor: chromeOptions().timeScale.borderColor,
      },
      rightPriceScale: { borderVisible: false },
    });

    chartRef.current = chart;

    data.forEach((outcomeData, i) => {
      const series = chart.addSeries(LineSeries, {
        color: SERIES_COLORS[i % SERIES_COLORS.length],
        lineWidth: 2,
        // Nothing on the price scale at rest: the legend is the readout, and a
        // hundred stacked labels made the right edge unreadable. The name comes
        // back only for the series being hovered.
        title: "",
        lastValueVisible: false,
        priceLineVisible: false,
        // Prices as the winner prints them: percent, never below 0% or above 100%
        priceFormat: {
          type: "custom",
          minMove: 0.0001,
          formatter: (price: number) =>
            `${(Math.abs(price) < 0.0005 ? 0 : price * 100).toFixed(1)}%`,
        },
        autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
          const res = original();
          if (res?.priceRange) {
            res.priceRange.minValue = Math.max(0, res.priceRange.minValue);
            res.priceRange.maxValue = Math.min(1, res.priceRange.maxValue);
          }
          return res;
        },
      });

      seriesRef.current.push(series);
      seriesTitles.current.push(truncateOutcomeName(outcomeData.outcomeName));

      const lineData: LineData[] = outcomeData.points.map(([time, value]) => ({
        time: time as UTCTimestamp,
        value,
      }));

      series.setData(lineData);
    });

    chart.timeScale().fitContent();
    // Restore whatever the legend had selected before this rebuild.
    appliedHighlight.current = undefined;
    applyHighlightNow(hoveredRef.current);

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
        chart.applyOptions({
          width: Math.floor(box.width),
          height: Math.floor(box.height),
        });
        if (!moved) chart.timeScale().fitContent();
      });
    });
    observer.observe(container);

    return () => {
      container.removeEventListener("wheel", markMoved);
      container.removeEventListener("pointerdown", markMoved);
      observer.disconnect();
      if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
      chart.remove();
      seriesRef.current = [];
      seriesTitles.current = [];
    };
  }, [data, applyHighlightNow]);

  // Recolour the axis, grid and crosshair when the theme flips; the series keep their hues.
  const theme = useThemeStore((s) => s.theme);
  useEffect(() => {
    chartRef.current?.applyOptions(chromeOptions());
  }, [theme]);

  return (
    <Card flush>
      <CardHeader
        eyebrow={eyebrow}
        title={title}
        description={description}
        actions={
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-4 gap-y-2">
            {totalVolumeMarket && (
              <span className="text-body text-ink-3">{totalVolumeMarket}</span>
            )}
            {liquidity && (
              <span className="text-body text-ink-3">{liquidity}</span>
            )}
            {actions}
          </div>
        }
      />

      <ErrorBoundary
        fallback={(error) => (
          <EmptyState
            title="The chart could not be drawn"
            description={error.message}
          />
        )}
      >
        {/* Chart and legend sit side by side above md; the legend drops
            underneath as a short scrollable band on narrow screens. */}
        <div className="flex flex-col gap-4 p-6 md:h-[440px] md:flex-row">
          <div className="h-[300px] min-w-0 md:h-full md:flex-1">
            <div ref={containerRef} className="size-full" />
          </div>

          <div className="h-64 shrink-0 md:h-full md:w-60">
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
    </Card>
  );
});

export default MarketChart;
