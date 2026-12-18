/**
 * A chart line's value at a moment, as lightweight-charts draws it: straight between its points (a
 * flat run is stored as its two ends, see `ChartSeries`), nothing before its first point or after
 * its last. MarketChart uses it to find the line under the pointer and to fill the tooltip.
 */
export function valueAt(points: [number, number][], t: number): number | undefined {
  if (!points.length || t < points[0][0] || t > points[points.length - 1][0]) return undefined;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid][0] <= t) lo = mid;
    else hi = mid - 1;
  }
  const [t0, v0] = points[lo];
  const next = points[lo + 1];
  if (!next || t0 === t) return v0;
  const [t1, v1] = next;
  return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
}
