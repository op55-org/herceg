// Compensated sums, which groups, totals, coverage, and summaries' counts
// keep as rows join and leave: a module of its own, so that marks counting
// a selection's weights take this one function and not the groups' code.

/**
 * Adds `value` to the sum of `group` in `high`, keeping in `low` what
 * rounding left out (Neumaier's compensated summation, whose correction is
 * exact), and adding to `error` what adding that to `low` rounded away
 * (exactly, by Knuth's two-sum): the sum is `high + low`, off from the
 * exact sum by at most `error` and one rounding. An overflow to an infinity
 * keeps no compensation, and its error is unknown (infinite).
 */
export function addCompensated(
  high: Float64Array,
  low: Float64Array,
  error: Float64Array,
  group: number,
  value: number,
) {
  const sum = high[group]!;
  const next = sum + value;
  high[group] = next;
  if (!Number.isFinite(next)) {
    error[group] = Number.POSITIVE_INFINITY;
    return;
  }
  const lost = Math.abs(sum) >= Math.abs(value) ? sum - next + value : value - next + sum;
  const before = low[group]!;
  const kept = before + lost;
  low[group] = kept;
  const back = kept - before;
  const dropped = before - (kept - back) + (lost - back);
  if (dropped !== 0) error[group]! += Math.abs(dropped);
}
