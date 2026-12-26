// Rows whose extremes, categories, and closest places are all in a few that a
// view or a provider leaves out, so what a mark reads of those shows.

import { encodedCategory, time } from "../../src/data/column.ts";
import { type Schema, type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { describeChart } from "../../src/model/describe.ts";
import { ChartModel } from "../../src/model/model.ts";
import { renderToSVG } from "../../src/render/static.ts";

const DAY = 86_400_000;
const january = Date.UTC(2024, 0, 1);

/**
 * Rows 1 and 5 hold the extremes of every number field, the only rows of
 * region X, host z, and February, and the closest positions; KEPT leaves
 * them out.
 */
const ROWS = {
  t: [1, 1.5, 3, 5, 7, 7.2, 9, 11],
  v: [5, 100, 7, 3, 9, -50, 4, 6],
  w: [1, 40, 3, 4, 5, 0.1, 7, 8],
  low: [4, 90, 6, 2, 8, -60, 3, 5],
  high: [6, 110, 8, 4, 10, -40, 5, 7],
  day: [0, 40, 2, 3, 5, 45, 9, 12].map((d) => january + d * DAY),
  region: ["N", "X", "S", "N", "S", "X", "E", "N"],
  host: ["a", "z", "b", "a", "b", "z", "a", "b"],
};
export const KEPT = [0, 2, 3, 4, 6, 7];

/**
 * A table of the rows at `positions`, or of every row. Categories keep
 * every value in their dictionaries: colors follow dictionaries, not rows,
 * so a value has one color whatever rows show it.
 */
export function rowsAt(positions?: readonly number[]): Table<Schema> {
  const at = <T>(values: readonly T[]) => (positions ? positions.map((i) => values[i]!) : values);
  const categories = (values: readonly string[]) => {
    const dictionary = [...new Set(values)];
    return encodedCategory(
      Int32Array.from(at(values), (value) => dictionary.indexOf(value)),
      dictionary,
    );
  };
  return table({
    t: at(ROWS.t),
    v: at(ROWS.v),
    w: at(ROWS.w),
    low: at(ROWS.low),
    high: at(ROWS.high),
    day: time(at(ROWS.day)),
    region: categories(ROWS.region),
    host: categories(ROWS.host),
  }) as unknown as Table<Schema>;
}

/** What a chart of the mark draws and says: its static SVG and its description. */
export function drawn(mark: ChartMark) {
  const options = { marks: [mark], width: 480, height: 320, locale: "en-US", timeZone: "UTC" };
  const model = new ChartModel(options);
  model.setSize(480, 320, 1);
  // Described as drawn: marks summarize the series of the scene.
  model.scene(estimateText);
  // Each render numbers its ids anew; elements apart, so failures show which differ.
  const svg = renderToSVG(options)
    .replace(/herceg-svg-\d+/g, "herceg-svg")
    .split("><");
  return { svg, description: describeChart(model) };
}
