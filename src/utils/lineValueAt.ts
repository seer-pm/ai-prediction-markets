/**
 * A chart line's value at a moment, as the chart draws it: in steps, each price holding until the next
 * point; nothing before the line's first point or after its last. MarketChart uses it to find the line
 * under the pointer and to fill the tooltip.
 */
export function valueAt(points: readonly [number, number][], t: number): number | undefined {
  if (!points.length || t < points[0][0] || t > points[points.length - 1][0]) return undefined;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid][0] <= t) lo = mid;
    else hi = mid - 1;
  }
  return points[lo][1];
}
