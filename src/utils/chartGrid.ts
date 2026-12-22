/**
 * The chart library gives every distinct moment the same width, however far apart they are: drawn from
 * trades alone, a busy day is stretched and a quiet week squeezed to nothing. So every line is put on
 * one grid of evenly spaced slots, and the chart is given all the slots, the empty ones too.
 *
 * A trade is drawn in the first slot at or after it: at most one step late, never before it happened.
 */

type Point = [time: number, value: number];

/**
 * Five minutes: on a chart of two or more weeks that is far less than a pixel, and a third of what an
 * hourly candle hid. It only grows where a contest lasts so long that the empty slots would slow a
 * phone down (five minutes for up to 139 days).
 */
const STEPS = [300, 600, 900, 1800, 3600, 7200, 14400, 43200, 86400];
const MAX_SLOTS = 40_000;

export const gridStep = (from: number, to: number): number =>
  STEPS.find((step) => (to - from) / step <= MAX_SLOTS) ?? STEPS[STEPS.length - 1];

const slotOf = (time: number, step: number) => Math.ceil(time / step) * step;

/** Every slot from the first to the last moment given */
export function gridSlots(from: number, to: number, step: number): number[] {
  const slots: number[] = [];
  for (let t = slotOf(from, step); t <= slotOf(to, step); t += step) slots.push(t);
  return slots;
}

/** A price this far beyond both the one before and the one after it, and back within one slot, is shown */
const SPIKE = 0.02;

/**
 * A line's points on the grid: the price each slot closes with, given only where it changes, and the
 * line's last moment, so that it ends where the line does.
 *
 * Several trades can share a slot. If the price went far out and came back within one, the slot shows
 * how far it went and the next one where it came back to; the trade would otherwise not be on the
 * chart at all.
 */
export function onGrid(points: readonly Point[], step: number): Point[] {
  const out: Point[] = [];
  if (!(step > 0)) return out;
  const put = (slot: number, value: number) => {
    if (out[out.length - 1]?.[1] !== value) out.push([slot, value]);
  };
  let current: number | undefined;
  let cameBack: Point | undefined;
  for (let i = 0; i < points.length; ) {
    const slot = slotOf(points[i][0], step);
    let high = -Infinity;
    let low = Infinity;
    let close = points[i][1];
    for (; i < points.length && slotOf(points[i][0], step) === slot; i++) {
      close = points[i][1];
      high = Math.max(high, close);
      low = Math.min(low, close);
    }
    if (cameBack && cameBack[0] < slot) put(...cameBack);
    cameBack = undefined;
    const before = current ?? close;
    const above = high - Math.max(before, close);
    const below = Math.min(before, close) - low;
    if (Math.max(above, below) > SPIKE) {
      put(slot, above >= below ? high : low);
      cameBack = [slot + step, close];
    } else {
      put(slot, close);
    }
    current = close;
  }
  if (cameBack) put(...cameBack);
  const end = points.length ? slotOf(points[points.length - 1][0], step) : 0;
  const last = out[out.length - 1];
  if (last && last[0] < end) out.push([end, last[1]]);
  return out;
}
