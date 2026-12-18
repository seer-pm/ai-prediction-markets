/** How many lines of the price chart get a colour of their own: the categorical palette's eight slots */
export const COLOURED = 8;

/**
 * Which lines are coloured, and in which slot: the highest latest prices, by data index (MarketChart).
 * Every line when there are eight or fewer. Ties go by name, so the set is fixed for a data set and
 * hiding a line in the legend never repaints the others.
 */
export function colourSlots(data: ReadonlyArray<{ lastPrice: number | null; outcomeName: string }>): Map<number, number> {
  const order = data
    .map((s, index) => ({ index, v: s.lastPrice ?? -Infinity, name: s.outcomeName }))
    .sort((a, b) => (b.v !== a.v ? b.v - a.v : a.name.localeCompare(b.name)));
  return new Map(order.slice(0, COLOURED).map((o, slot) => [o.index, slot]));
}
