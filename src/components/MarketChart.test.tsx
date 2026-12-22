import type { ChartLine } from "@/components/MarketChart";
import MarketChart from "@/components/MarketChart";
import { useThemeStore } from "@/stores/themeStore";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Look = { visible?: boolean; color?: string; lineWidth?: number; title?: string; lastValueVisible?: boolean };
type Range = { priceRange: { minValue: number; maxValue: number } } | null;
type Move = { point?: { x: number; y: number }; time?: number };

/**
 * The chart library needs a canvas. This stand-in keeps what each line was told, and does the one thing
 * that made pointing at a line slow: while the pointer is on the chart, every `applyOptions` of a line
 * reports the pointer's position again, as lightweight-charts 5 does (`_internal_updateCrosshair`).
 */
const lib = vi.hoisted(() => ({
  lines: [] as Array<{ look: Look & Record<string, unknown>; points: Array<{ time: number; value: number }>; order: number }>,
  restyled: 0,
  view: { from: 0, to: 100 },
  pointer: null as Move | null,
  onMove: null as ((move: Move) => void) | null,
}));
const HEIGHT = 400;

vi.mock("lightweight-charts", () => ({
  LineSeries: {},
  LineStyle: { SparseDotted: 4 },
  LineType: { WithSteps: 1 },
  TickMarkType: { DayOfMonth: 2 },
  createChart: () => {
    lib.lines = [];
    lib.pointer = null;
    return {
      applyOptions: () => {},
      remove: () => {},
      subscribeCrosshairMove: (fn: (move: Move) => void) => (lib.onMove = fn),
      unsubscribeCrosshairMove: () => (lib.onMove = null),
      timeScale: () => ({
        fitContent: () => {},
        setVisibleRange: () => {},
        getVisibleRange: () => null,
        getVisibleLogicalRange: () => lib.view,
        coordinateToTime: () => null,
      }),
      addSeries: (_type: unknown, options: Record<string, unknown>) => {
        const line = { look: { ...options }, points: [] as Array<{ time: number; value: number }>, order: lib.lines.length };
        lib.lines.push(line);
        return {
          setData: (points: typeof line.points) => {
            line.points = points;
            // The library measures all lines anew with each one that is added
            for (const { look } of lib.lines) (look.autoscaleInfoProvider as ((original: () => null) => null) | undefined)?.(() => null);
          },
          setSeriesOrder: (order: number) => (line.order = order),
          priceToCoordinate: (value: number) => (1 - value) * HEIGHT,
          applyOptions: (look: Look) => {
            lib.restyled++;
            Object.assign(line.look, look);
            if (lib.pointer) lib.onMove?.(lib.pointer);
          },
        };
      },
    };
  },
}));

const T = 1_760_000_100;
const COUNT = 98;
/** Flat lines, 0.10 to 0.876 of the price: line 97 is the highest */
const priceOf = (index: number) => 0.1 + index * 0.008;
const lines = (last = T + 86_400): ChartLine[] =>
  Array.from({ length: COUNT }, (_, i) => ({
    marketId: `0x${i}`,
    outcomeId: `0x${i}` as `0x${string}`,
    outcomeName: `owner/repo-${i}`,
    points: [[T, priceOf(i)], [last, priceOf(i)]],
    lastPrice: priceOf(i),
  }));

/** The stand-in's line with this index in the data (lines are added in drawing order) */
const lineOf = (index: number) => lib.lines.find((line) => line.points[0]?.value === priceOf(index))!;
const lookOf = ({ look: { visible, color, lineWidth, title, lastValueVisible } }: { look: Look }) => ({
  visible, color, lineWidth, title, lastValueVisible,
});
/** The lines that wear the picked look */
const picked = () => lib.lines.filter((line) => line.look.title).map((line) => line.look.title);
const tip = () => document.querySelector(".dp-ot-tip")!;
const tipText = () => (tip().classList.contains("is-on") ? tip().textContent : null);
const at = (index: number | null, x = 200): Move => ({
  point: { x, y: index === null ? 1 : (1 - priceOf(index)) * HEIGHT },
  time: T + 3600,
});
/** Ends with the microtasks done and no animation frame run */
const point = (index: number | null, x?: number) =>
  act(async () => {
    lib.pointer = at(index, x);
    lib.onMove!(lib.pointer);
  });
const row = (index: number) => screen.getByTitle(new RegExp(`^owner/repo-${index} ·`));

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  // No frame ever comes: what the tests see is there before the browser draws
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(500);
  lib.view = { from: 0, to: 100 };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("pointing at a line", () => {
  it("looks for the nearest line once, not once for every line it restyles", async () => {
    render(<MarketChart data={lines()} />);
    let rebuilt = 0;
    const observer = new MutationObserver((records) => (rebuilt += records.length));
    observer.observe(tip(), { childList: true });
    await point(40);
    expect(tipText()).toContain("owner/repo-40");
    expect(picked()).toEqual(["repo-40"]);
    expect(rebuilt).toBe(1);

    // A drag's step is reported from where the pointer was, and again from where it is
    await act(async () => {
      lib.onMove!(at(50));
      lib.onMove!((lib.pointer = at(60)));
    });
    expect(tipText()).toContain("owner/repo-60");
    expect(rebuilt).toBe(2);
    // Along the same line the tooltip follows
    const place = (tip() as HTMLElement).style.transform;
    await point(60, 90);
    expect((tip() as HTMLElement).style.transform).not.toBe(place);
    observer.disconnect();
  });

  it("does not take a move over the chart before a refresh for one over the chart after it", async () => {
    const { rerender } = render(<MarketChart data={lines()} />);
    await point(40);
    lib.onMove!(at(60));
    rerender(<MarketChart data={lines(T + 90_000)} />);
    await act(async () => {});
    expect(picked()).toEqual(["repo-40"]);
  });

  it("restyles only the two lines that change when another one is picked", async () => {
    render(<MarketChart data={lines()} />);
    await point(40);
    const raised = lineOf(40).order;
    lib.restyled = 0;
    await point(60);
    expect(lib.restyled).toBe(2);
    expect(picked()).toEqual(["repo-60"]);
    expect(lineOf(60).look).toMatchObject({ lineWidth: 4, lastValueVisible: true });
    expect(lineOf(60).order).toBe(raised);
    // The one before looks like any other line again
    expect(lookOf(lineOf(40))).toEqual(lookOf(lineOf(41)));
  });

  it("gives every line its own look back when the pointer leaves the lines", async () => {
    render(<MarketChart data={lines()} />);
    const before = lib.lines.map(lookOf);
    await point(90);
    expect(lib.lines.map(lookOf)).not.toEqual(before);
    await point(null);
    expect(lib.lines.map(lookOf)).toEqual(before);
    expect(tipText()).toBeNull();
  });

  it("keeps the picked line, in the new colours, when the theme changes", async () => {
    document.documentElement.style.setProperty("--chart-1", "#111111");
    render(<MarketChart data={lines()} />);
    await point(40);
    const dimmed = lineOf(10).look.color;
    document.documentElement.style.setProperty("--chart-1", "#222222");
    act(() => useThemeStore.getState().toggle());
    expect(lineOf(10).look.color).not.toBe(dimmed);
    expect(picked()).toEqual(["repo-40"]);
    document.documentElement.style.removeProperty("--chart-1");
  });

  it("styles the lines of a refreshed chart like the one before it", async () => {
    const { rerender } = render(<MarketChart data={lines()} />);
    const before = lib.lines.map(lookOf);
    rerender(<MarketChart data={lines(T + 90_000)} />);
    expect(lib.lines.map(lookOf)).toEqual(before);
  });
});

describe("the legend while the pointer rests on the chart", () => {
  it("lets go of a line that is hidden under the pointer", async () => {
    render(<MarketChart data={lines()} />);
    await point(40);
    await act(async () => { fireEvent.click(screen.getByText("Hide all")); });
    expect(tipText()).toBeNull();
    expect(picked()).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByText("Show all")); });
    expect(tipText()).toContain("owner/repo-40");
    expect(picked()).toEqual(["repo-40"]);
  });

  it("keeps the line under the pointer picked when another row gets the keyboard's focus", async () => {
    render(<MarketChart data={lines()} />);
    await point(40);
    await act(async () => { fireEvent.focus(row(70)); });
    expect(picked()).toEqual(["repo-40"]);
    expect(row(40).className).toContain("is-hover");
  });

  it("picks the row's line when the pointer is not on the chart", async () => {
    render(<MarketChart data={lines()} />);
    await act(async () => { fireEvent.mouseEnter(row(70)); });
    expect(picked()).toEqual(["repo-70"]);
    await act(async () => { fireEvent.click(row(70)); });
    expect(lineOf(70).look.visible).toBe(false);
  });
});

describe("the price scale", () => {
  const provider = (index: number) => lineOf(index).look.autoscaleInfoProvider as (original: () => Range) => Range;

  it("asks for a line's lowest and highest price again when the view changes, and only then", () => {
    render(<MarketChart data={lines()} />);
    const read = vi.fn((): Range => ({ priceRange: { minValue: 0.2, maxValue: 0.3 } }));
    expect(provider(40)(read)).toEqual({ priceRange: { minValue: 0.2, maxValue: 0.3 } });
    provider(40)(read);
    expect(read).toHaveBeenCalledTimes(1);
    // Each line keeps its own, and none keeps what it was told while the lines were still being added
    const other = vi.fn((): Range => ({ priceRange: { minValue: -1, maxValue: 2 } }));
    expect(provider(41)(other)).toEqual({ priceRange: { minValue: 0, maxValue: 1 } });

    lib.view = { from: 20, to: 100 };
    read.mockReturnValue({ priceRange: { minValue: 0.25, maxValue: 0.3 } });
    expect(provider(40)(read)).toEqual({ priceRange: { minValue: 0.25, maxValue: 0.3 } });
    lib.view = { from: 20, to: 80 };
    provider(40)(read);
    expect(read).toHaveBeenCalledTimes(3);
  });
});
