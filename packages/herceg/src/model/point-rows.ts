// The table rows a point a mark draws stands for: its row, the rows a
// summary's point summarizes (a bin, a box) in its panel, or every row of
// a heatmap's cell with a value. Clicks' row selections
// (model/selected-rows.ts) and click targets' `rows()` (model/provenance.ts)
// read a point's; SVG exports listing their items read a series' points at
// once (render/items.ts), alike. It imports no code, so the picking chunk
// takes it without sharing a module with charts' first chunks.

import type { HoldRows } from "../marks/layout-mark.ts";
import type { Mark } from "../marks/mark.ts";
import type { Series } from "../marks/series.ts";
import { facetsOf } from "./item-conditions.ts";
import type { ChartModel, DrawnPanel } from "./model.ts";

/** Whether a row of `mark`'s table is of panel `panel`: of its facet values, where the facet splits the mark. */
export function inPanel(model: ChartModel, panel: string, mark: Mark): (row: number) => boolean {
  const facets = facetsOf(model, panel, mark).map(({ field, ...group }) => {
    const { codes, dictionary } = mark.table!.categories(field as never);
    const code = dictionary.indexOf((group as { value: string }).value);
    return (row: number) => codes[row] === code;
  });
  return (row) => facets.every((holds) => holds(row));
}

/** The positions of the rows of `mark`'s table that point `position` of `series`, drawn in `panel`, stands for. */
export function pointRows(
  model: ChartModel,
  mark: Mark,
  series: Series,
  position: number,
  panel: DrawnPanel,
): Uint32Array {
  return pointRowsOf(model, mark, series, [position], panel).get(position)!;
}

/**
 * The rows each of `positions` of `series`, drawn in `panel`, stands for:
 * in one pass over the series or the mark's rows where the mark can say
 * where a row counts (a heatmap's cells, by where rows stand; summaries
 * whose points split their rows, `Mark.summaries`), else point by point.
 * `hold` counts them all as they are read.
 */
export function pointRowsOf(
  model: ChartModel,
  mark: Mark,
  series: Series,
  positions: readonly number[],
  panel: DrawnPanel,
  hold: HoldRows = () => {},
): Map<number, Uint32Array> {
  const table = mark.table!;
  const at = (k: number) => (series.rows === undefined ? k : series.rows[k]!);
  const out = new Map<number, Uint32Array>();
  if (!mark.summarizes && mark.tooltip !== "cell") {
    for (const position of positions) {
      hold(1);
      out.set(position, Uint32Array.of(at(position)));
    }
    return out;
  }
  const found = new Map<number, number[]>();
  const push = (position: number, row: number) => {
    hold(1);
    found.get(position)!.push(row);
  };
  if (!mark.summarizes) {
    // Every row drawn in a cell (with a value), not only the one whose value
    // it shows; positions in one cell share the first's.
    const cells = new Map<number, Map<number, number>>();
    const shared = new Map<number, number>();
    for (const position of positions) {
      const row = at(position);
      const across = cells.get(series.x[row]!) ?? new Map<number, number>();
      cells.set(series.x[row]!, across);
      const first = across.get(series.y[row]!);
      if (first !== undefined) shared.set(position, first);
      else {
        across.set(series.y[row]!, position);
        found.set(position, []);
      }
    }
    const values = table.numbers((mark.spec as unknown as { color: string }).color as never);
    const scale = panel.y ?? panel.yRight!;
    for (let k = 0; k < series.length; k++) {
      const other = at(k);
      const position = cells.get(series.x[other]!)?.get(series.y[other]!);
      if (
        position !== undefined &&
        Number.isFinite(values[other]!) &&
        (mark.shows?.(series, other, scale, panel.x) ?? true)
      )
        push(position, other);
    }
    for (const [position, first] of shared) {
      hold(found.get(first)!.length);
      out.set(position, Uint32Array.from(found.get(first)!));
    }
  } else {
    const held = inPanel(model, panel.key, mark);
    // The rows the mark reads: a view's, or every row of its table.
    const read = mark.rows?.().positions;
    const length = read ? read.length : table.length;
    const each = (visit: (row: number) => void) => {
      for (let k = 0; k < length; k++) {
        const row = read ? read[k]! : k;
        if (held(row)) visit(row);
      }
    };
    const summaryOf = mark.members ? undefined : mark.summaries?.(series);
    for (const position of positions) found.set(position, []);
    if (summaryOf)
      each((row) => {
        const position = summaryOf(row);
        if (found.has(position)) push(position, row);
      });
    else
      for (const position of positions) {
        // A summary that lists its points' rows (a hexagon's, in its panel) names them itself.
        const count = mark.memberCount?.(series, position);
        if (count !== undefined) hold(count);
        const listed = mark.members?.(series, position);
        if (listed) {
          if (count === undefined) hold(listed.length);
          found.delete(position);
          out.set(position, listed);
        } else if (mark.summarized) {
          const member = mark.summarized(series, position);
          each((row) => {
            if (member(row)) push(position, row);
          });
        }
        // A summary that names no rows of its own (a contour's band, of a grid it interpolates) stands for none.
      }
  }
  for (const [position, rows] of found) out.set(position, Uint32Array.from(rows));
  return out;
}
