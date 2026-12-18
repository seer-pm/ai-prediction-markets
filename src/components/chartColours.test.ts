import { describe, expect, it } from "vitest";
import { COLOURED, colourSlots } from "./chartColours";

const line = (outcomeName: string, lastPrice: number | null) => ({ outcomeName, lastPrice });

describe("the price chart's coloured lines", () => {
  it("colours the eight highest latest prices, highest in slot 1, by data index", () => {
    const data = Array.from({ length: 20 }, (_, i) => line(`r${i}`, (i * 37) % 20 / 20));
    const slots = colourSlots(data);
    expect(slots.size).toBe(COLOURED);
    const byPrice = [...data.keys()].sort((a, b) => (data[b].lastPrice ?? 0) - (data[a].lastPrice ?? 0));
    expect([...slots.entries()].sort((a, b) => a[1] - b[1]).map(([index]) => index)).toEqual(byPrice.slice(0, 8));
  });

  it("colours every line when there are eight or fewer, a line that never traded last", () => {
    const slots = colourSlots([line("a", 0.2), line("b", null), line("c", 0.5)]);
    expect([...slots.entries()].sort((x, y) => x[0] - y[0])).toEqual([[0, 1], [1, 2], [2, 0]]);
  });

  it("breaks a tie by name, so a redraw keeps each line's colour", () => {
    expect(colourSlots([line("b", 0.5), line("a", 0.5)]).get(1)).toBe(0);
  });
});
