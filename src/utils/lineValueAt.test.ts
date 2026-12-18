import { describe, expect, it } from "vitest";
import { valueAt } from "./lineValueAt";

describe("valueAt (the chart's line under the pointer)", () => {
  // A flat run stored as its two ends, then a move over one 30-minute step
  const points: [number, number][] = [
    [1000, 0.4],
    [5000, 0.4],
    [6800, 0.7],
  ];

  it("reads a flat run between its two stored ends", () => {
    expect(valueAt(points, 3000)).toBe(0.4);
  });

  it("reads a point exactly, and the last one at the line's end", () => {
    expect(valueAt(points, 1000)).toBe(0.4);
    expect(valueAt(points, 6800)).toBe(0.7);
  });

  it("follows the drawn segment between two points", () => {
    expect(valueAt(points, 5900)).toBeCloseTo(0.55, 10);
  });

  it("has no value before the line starts or after it ends, or with no points", () => {
    expect(valueAt(points, 999)).toBeUndefined();
    expect(valueAt(points, 6801)).toBeUndefined();
    expect(valueAt([], 3000)).toBeUndefined();
  });
});
