// The grouped scenario's groups, which every grid that groups shows: one
// level over c0 (8 labels and the rows missing it), all collapsed, in the
// order they first appear. A group's row names it and counts its rows under
// c0 ("active (39,583)") and writes the sum of its n1 under n1, as n1's
// cells are written; its other cells are blank. n1 holds integers, so every
// grid's sums are exact in whatever order it adds and takes away.

import { FORMAT, formatLabel, formatNumber } from "./fixture.ts";
import type { Expected, Reference } from "./reference.ts";

export const GROUP_BY = "c0";
export const GROUP_SUM = "n1";

const countFormat = new Intl.NumberFormat(FORMAT.locale);

/** A group's text under the grouping field. */
export function groupText(label: string | undefined, count: number): string {
  return `${formatLabel(label)} (${countFormat.format(count)})`;
}

/** What a correct frame shows: a row per group, worked out from the rows now. */
export function groupedExpectation(reference: Reference): Expected {
  const by = reference.fieldIndex(GROUP_BY);
  const summed = reference.fieldIndex(GROUP_SUM);
  const groups = new Map<string | undefined, { count: number; sum: number }>();
  for (let id = reference.start; id < reference.end; id++) {
    const label = reference.value(id, by) as string | undefined;
    let group = groups.get(label);
    if (!group) {
      group = { count: 0, sum: 0 };
      groups.set(label, group);
    }
    group.count++;
    group.sum += reference.value(id, summed) as number;
  }
  const rows = [...groups];
  return {
    count: rows.length,
    fields: reference.fields.length,
    idAt: (index) => index,
    text(index, field) {
      const [label, { count, sum }] = rows[index]!;
      if (field === by) return groupText(label, count);
      return field === summed ? formatNumber(sum) : "";
    },
    top: 0,
    left: 0,
  };
}
