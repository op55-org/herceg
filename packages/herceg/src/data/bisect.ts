// Binary searches: over positions (of how much of a text fits, of sorted
// series), and of ascending values. A search made for every row reads its
// values itself, in what it gives `bisect`: the searches of arrays read
// each kind of array through one line, which engines compile to slower
// code once it has seen more than a few kinds.

/**
 * The first of positions 0 to `length` for which `before` is false, it
 * being true for every position before that one and false from it on.
 */
export function bisect(length: number, before: (position: number) => boolean): number {
  let lo = 0;
  let hi = length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (before(mid)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First index whose value is >= `target` in an ascending array. */
export function lowerBound(
  values: ArrayLike<number>,
  target: number,
  start = 0,
  end = values.length,
): number {
  let lo = start;
  let hi = end;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First index whose value is > `target` in an ascending array. */
export function upperBound(
  values: ArrayLike<number>,
  target: number,
  start = 0,
  end = values.length,
): number {
  let lo = start;
  let hi = end;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid]! <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Where `value` is among the first `length` of ascending, distinct `values`, or -1. */
export function indexIn(values: ArrayLike<number>, value: number, length = values.length): number {
  const at = bisect(length, (k) => values[k]! < value);
  return at < length && values[at] === value ? at : -1;
}
