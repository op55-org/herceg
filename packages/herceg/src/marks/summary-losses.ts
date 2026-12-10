// What marks summarizing rows (bins, boxes) leave out of a faceted chart:
// rows the facets place in no panel. The marks count what they leave out
// of each panel's rows as they summarize them (`Mark.omissions`); the
// chart asks them for these, which only they bring (`Mark.inNoPanel`).

import type { Table } from "../data/table.ts";
import type { Facet } from "../model/facet.ts";
import type { Tally } from "../model/omissions.ts";
import { hiddenRows } from "./hidden.ts";
import { type Mark, type MarkKey, seriesKey } from "./mark.ts";
import type { Series } from "./series.ts";

/**
 * Counts into `tally` the rows of summary mark `id` (bins, boxes) that
 * `facet` places in no panel, by the facet field they lack first, of those
 * it means to draw (`drawn`), but rows of series the legend hides (`shown`
 * false for their keys) or hides by a value: the mark counts what it
 * leaves out of each panel's rows (`Mark.omissions`).
 */
export function inNoPanel(
  mark: Mark,
  id: MarkKey,
  series: readonly Series[],
  shown: (key: string) => boolean,
  visibility: Iterable<string>,
  drawn: ((row: number) => boolean) | undefined,
  facet: Facet,
  tally: Tally,
  keeps: (table: Table, field: string) => boolean,
): void {
  const rows = mark.rows?.();
  if (!rows) return;
  const { table, positions } = rows;
  const field = mark.identity?.field;
  const split =
    field !== undefined && table.has(field) && table.kind(field) === "category"
      ? table.categories(field)
      : undefined;
  // Of the split field's values, the missing category's last.
  const hides = split && [...split.dictionary, null].map((name) => !shown(seriesKey(id, name)));
  if (!split && series.length > 0 && !series.some((s) => shown(s.key))) return;
  const byValue = hiddenRows(visibility, id, table);
  const length = positions ? positions.length : table.length;
  facet.lost(
    table,
    (each) => {
      for (let k = 0; k < length; k++) {
        const row = positions ? positions[k]! : k;
        if (hides) {
          const code = split!.codes[row]!;
          if (hides[code < 0 ? hides.length - 1 : code]) continue;
        }
        if ((drawn && !drawn(row)) || byValue?.(row)) continue;
        each(row);
      }
    },
    tally,
    keeps,
  );
}
