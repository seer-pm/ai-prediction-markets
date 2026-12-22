import { describe, expect, it } from "vitest";
import { gridSlots, gridStep, onGrid } from "./chartGrid";
import { valueAt } from "./lineValueAt";

const DAY = 86400;

describe("the chart's time grid", () => {
  it("has as many slots in a quiet day as in a busy one", () => {
    const slots = gridSlots(0, 3 * DAY, 300);
    const inDay = (d: number) => slots.filter((t) => t >= d * DAY && t < (d + 1) * DAY).length;
    expect([inDay(0), inDay(1), inDay(2)]).toEqual([288, 288, 288]);
  });

  it("is five minutes for four and a half months, then wider, never more than 40,000 slots", () => {
    expect(gridStep(0, 138 * DAY)).toBe(300);
    expect(gridStep(0, 140 * DAY)).toBe(600);
    for (const days of [1, 100, 300, 1000, 3000]) expect((days * DAY) / gridStep(0, days * DAY)).toBeLessThanOrEqual(40_000);
  });

  it("draws a trade at most one step late and never before it happened", () => {
    expect(onGrid([[601, 0.4], [1200, 0.5]], 300)).toEqual([[900, 0.4], [1200, 0.5]]);
  });

  it("shows the last price of a slot, and the line's end", () => {
    expect(onGrid([[10, 0.4], [310, 0.41], [320, 0.42], [3000, 0.42]], 300)).toEqual([[300, 0.4], [600, 0.42], [3000, 0.42]]);
  });

  it("shows how far a price went that came back within the slot", () => {
    // Zcash Round 2, 20 December 06:42: traded at 51.8% for four seconds
    expect(onGrid([[10, 0.25], [310, 0.518], [314, 0.22]], 300)).toEqual([[300, 0.25], [600, 0.518], [900, 0.22]]);
    // with a trade right after it, that one's price follows instead
    expect(onGrid([[10, 0.25], [310, 0.518], [314, 0.22], [700, 0.3]], 300)).toEqual([[300, 0.25], [600, 0.518], [900, 0.3]]);
    // an ordinary move is not one
    expect(onGrid([[10, 0.25], [310, 0.4], [314, 0.5]], 300)).toEqual([[300, 0.25], [600, 0.5]]);
  });

  it("leaves an empty line empty", () => {
    expect(onGrid([], 300)).toEqual([]);
    expect(onGrid([[1000, 0.4]], 0)).toEqual([]);
  });
});

describe("valueAt (the chart's line under the pointer)", () => {
  const points: [number, number][] = [[1000, 0.4], [5000, 0.4], [6800, 0.7]];

  it("holds a price until the next one", () => {
    expect(valueAt(points, 1000)).toBe(0.4);
    expect(valueAt(points, 3000)).toBe(0.4);
    expect(valueAt(points, 5900)).toBe(0.4);
    expect(valueAt(points, 6800)).toBe(0.7);
  });

  it("has no value outside the line, nor for a line with no points", () => {
    expect(valueAt(points, 999)).toBeUndefined();
    expect(valueAt(points, 6801)).toBeUndefined();
    expect(valueAt([], 3000)).toBeUndefined();
  });
});
