// Tick and nice-domain arithmetic for linear values, after d3-array's
// approach: steps are 1, 2, or 5 times a power of ten, and ticks are computed
// as integer multiples of the step to avoid accumulating rounding errors.
// With a finest step (`TicksSpec.finest`), steps are 1, 2, or 5 times a
// power of ten of it, its multiples counted from 0.

const E10 = Math.sqrt(50);
const E5 = Math.sqrt(10);
const E2 = Math.sqrt(2);

/**
 * Tick spacing for about `count` ticks across [start, stop]; with a step
 * `finest`, a round number of them, at least one.
 */
export function tickStep(start: number, stop: number, count: number, finest = 0): number {
  const raw = Math.abs(stop - start) / Math.max(1, count);
  if (finest) {
    // A step too small to count spans in leaves them as they are.
    const multiples = Math.max(1, tickStep(0, raw / finest, 1));
    if (!Number.isFinite(multiples)) return tickStep(0, raw, 1);
    const step = multiple(multiples, finest);
    // A large quantum can overflow when coarsened; it is still eligible itself.
    return Number.isFinite(step) ? step : finest;
  }
  let step = 10 ** Math.floor(Math.log10(raw));
  const error = raw / step;
  if (error >= E10) step *= 10;
  else if (error >= E5) step *= 5;
  else if (error >= E2) step *= 2;
  return step;
}

/**
 * About `count` round values within [start, stop], ascending; with a step
 * `finest`, multiples of it alone, none where the domain holds none.
 */
export function linearTicks(start: number, stop: number, count: number, finest = 0): number[] {
  if (!(Number.isFinite(start) && Number.isFinite(stop)) || count <= 0) return [];
  if (start === stop && !finest) return [start];
  const lo = Math.min(start, stop);
  const hi = Math.max(start, stop);
  const step = tickStep(lo, hi, count, finest);
  // Subnormal or overflowing spans have no usable step; show the ends,
  // which are no multiples of a finest step.
  const ends = finest ? [] : [lo, hi];
  if (!(step > 0) || !Number.isFinite(step)) return ends;
  // Dividing by the inverse keeps values like 0.3 exact; a finest step's
  // multiples are found within float noise of the ends (0.9 / 0.3).
  const inverse = step < 1 && !finest ? Math.round(1 / step) : 0;
  const slack = finest ? 1e-9 : 0;
  const first = inverse ? Math.ceil(lo * inverse) : Math.ceil(lo / step - slack);
  const last = inverse ? Math.floor(hi * inverse) : Math.floor(hi / step + slack);
  // When the step is below the precision of the values, multiples of it are
  // not representable; fall back to the domain ends.
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last - first > 1000)
    return ends;
  const ticks: number[] = [];
  for (let i = first; i <= last; i++) {
    const value = inverse ? i / inverse : finest ? multiple(i, step) : i * step;
    if (!finest || (value >= lo && value <= hi)) ticks.push(value);
  }
  return ticks;
}

/**
 * How far apart, as a share of them, values still count as one that was
 * rounded: averages of a million equal numbers differ by up to 3e-11.
 */
const ROUNDING = 1e-10;

/**
 * The extent values are shown over: theirs, or `one` value where only
 * rounding tells its ends apart. Averages of equal numbers over groups of
 * different sizes differ in their last digits, which would swing from end
 * to end of an axis or a ramp. Whole numbers are exact, so milliseconds
 * since 1970 stay apart.
 */
export function shownExtent(
  [lo, hi]: readonly [number, number],
  one: number = lo,
): [number, number] {
  const exact = Number.isSafeInteger(lo) && Number.isSafeInteger(hi);
  const rounded = !exact && hi - lo <= ROUNDING * Math.max(Math.abs(lo), Math.abs(hi));
  return rounded ? [one, one] : [lo, hi];
}

/** Extends [start, stop] outward to multiples of the tick step (of a round number of `finest`). */
export function niceDomain(
  start: number,
  stop: number,
  count: number,
  finest = 0,
): [number, number] {
  if (!(Number.isFinite(start) && Number.isFinite(stop)) || start === stop) return [start, stop];
  const reversed = stop < start;
  let lo = reversed ? stop : start;
  let hi = reversed ? start : stop;
  let previous = 0;
  // Rounding can change the step; repeat until it is stable.
  for (let i = 0; i < 10; i++) {
    const step = tickStep(lo, hi, count, finest);
    if (step === previous) break;
    if (finest) {
      // Multiples as ticks find them, so 0.3 stays at 0.3 by tenths; ends
      // past the largest number keep the domain as it was.
      const first = Math.floor(lo / step + 1e-9);
      const last = Math.ceil(hi / step - 1e-9);
      // Past the integers a double holds, the step's multiples there are not
      // representable; the domain stays as it was.
      if (!Number.isSafeInteger(first - 1) || !Number.isSafeInteger(last + 1)) break;
      const ends: [number, number] = [multiple(first, step), multiple(last, step)];
      // Slack can find a nearby multiple on the inside of an end. Only
      // exact matches may stay there; otherwise use the next one outward.
      if (ends[0] > lo) ends[0] = multiple(first - 1, step);
      if (ends[1] < hi) ends[1] = multiple(last + 1, step);
      // Ends that overflow, or that still fall inside, keep the domain as it was.
      if (!ends.every(Number.isFinite) || ends[0] > lo || ends[1] < hi) break;
      [lo, hi] = ends;
    } else {
      // Multiples of a step near the values' precision (99.9 and the next
      // double) can round to inside the domain, or both ends to one value.
      lo = Math.min(lo, Math.floor(lo / step) * step);
      hi = Math.max(hi, Math.ceil(hi / step) * step);
    }
    previous = step;
  }
  return reversed ? [hi, lo] : [lo, hi];
}

/** The `i`-th multiple of a finest step's `step`, tidied of float noise (3 × 0.1 is 0.3). */
function multiple(i: number, step: number): number {
  const raw = i * step;
  if (Number.isSafeInteger(raw) || !Number.isFinite(raw)) return raw + 0;
  // A decimal product needs at most the step's digits plus the integer's.
  // Preserve those digits; only the extra multiplication noise may go.
  const digits = step.toExponential().split("e")[0]!.replace(".", "").length;
  const precision = Math.min(17, digits + Math.floor(Math.log10(Math.abs(i))) + 1);
  const tidy = Number(raw.toPrecision(precision));
  return Math.abs(tidy - raw) <= step * 1e-9 ? tidy : raw;
}

/** Number of decimals needed to print multiples of `step` exactly. */
export function stepDecimals(step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) return 0;
  for (let decimals = 0; decimals < 15; decimals++) {
    const scaled = step * 10 ** decimals;
    if (Math.abs(scaled - Math.round(scaled)) <= 1e-9 * scaled) return decimals;
  }
  return 15;
}
