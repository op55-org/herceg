// Where what summaries keep to follow a store's selection lands in a page's
// bundle: in the selection followers' chunk (marks/selection-followers.ts),
// with the memberships' histories they read, loaded the first time a
// summary's selection changes and importing no first chunk (what it
// shared with one would be split out of that chunk into one more, which
// every page then loads); in first chunks only their admission to the
// binding's budget and the loader, of pages that draw a summary.
import { describe, expect, it } from "vitest";
import { bundle, holding, modulesOf, reached, sharedWith } from "../helpers/bundle.ts";

const HISTORIES = "/model/membership-changes.ts";
const CHANGES = "/marks/selection-changes.ts";
const COUNTS = "/marks/selected-counts.ts";
const RANKS = "/marks/rank-trees.ts";
const FOLLOWERS = "/marks/selection-followers.ts";
/** What every first chunk of a page drawing a summary holds of it: the loader and the admission. */
const LOADER = "/marks/summary-following.ts";
const BUDGET = "/marks/summary-budget.ts";
/** Groups' and totals' code, of which summaries' counts take compensated sums only. */
const GROUPS = "/data/group-levels.ts";
const LAZY = [HISTORIES, CHANGES, COUNTS, RANKS, FOLLOWERS];

/**
 * A page drawing `marks` of rows (`rows`) highlighting a store's selection;
 * through lineage, with `groups` of the rows' totals by "g" too.
 */
const page = (marks: string, through = false) => `
  import { bar, boxplot, category, createChart, groupRows, histogram, lineage, pie, rowSelection,
    rowView, selectionStore, sum, table, violin } from "herceg";
  export function render(element: HTMLElement, x: Float64Array, y: Float64Array) {
    const rows = table({ g: category(Array.from(x, (_, i) => "g" + (i % 4))), x, y });
    ${through ? 'const groups = groupRows(rowView(rows), { by: ["g"], ops: { total: sum("y") } }).table;' : ""}
    return createChart(element, {
      marks: [${marks}],
      rowSelection: rowSelection({ store: selectionStore(rows), channel: "brush"${through ? ", lineage" : ""} }),
    });
  }
`;

/** The modules of the followers' chunk of a bundle and what it imports, none of which a first chunk is. */
function followers({ outputs, first }: Awaited<ReturnType<typeof bundle>>): string[] {
  const [chunk, ...others] = holding(outputs, FOLLOWERS);
  expect(others).toEqual([]);
  const all = [...reached(outputs, chunk!)];
  expect(all.filter((path) => first.has(path))).toEqual([]);
  return all.flatMap((path) => modulesOf(outputs, path));
}

describe("followers of a store's selection in a page's bundle", () => {
  it.each([
    "herceg-line",
    "herceg-bar",
    "herceg-area",
    "herceg-scatter",
    "herceg-heatmap",
    "herceg-lineage",
  ])("are in no first chunk of %s, which draws no summary", async (entry) => {
    const { has } = await bundle({ entry });
    for (const module of [...LAZY, LOADER, BUDGET]) expect(has(module), module).toBe(false);
  });

  it("are in no first chunk of a page highlighting rows of marks that are no summary", async () => {
    const { has } = await bundle({ code: page('bar(rows, { x: "g", y: "y" })') });
    for (const module of [...LAZY, LOADER, BUDGET]) expect(has(module), module).toBe(false);
  });

  it.each([
    { marks: 'histogram(rows, { x: "x" })', own: [COUNTS] },
    { marks: 'boxplot(rows, { x: "g", y: "y" })', own: [RANKS] },
    { marks: 'violin(rows, { x: "g", y: "y" })', own: [RANKS] },
    { marks: 'pie(rows, { category: "g", value: "y" })', own: [COUNTS] },
  ])("of $marks load in a chunk of their own, with histories", async ({ marks, own }) => {
    const bundled = await bundle({ code: page(marks) });
    for (const module of [LOADER, BUDGET]) expect(bundled.has(module), module).toBe(true);
    for (const module of [...LAZY, GROUPS]) expect(bundled.has(module), module).toBe(false);
    const lazy = followers(bundled);
    for (const module of [...own, CHANGES, HISTORIES])
      expect(
        lazy.some((path) => path.endsWith(module)),
        module,
      ).toBe(true);
  });

  it("load apart beside lineage's statistics, importing no first chunk", async () => {
    const marks = 'histogram(rows, { x: "x" }), bar(groups, { x: "g", y: "total" })';
    const bundled = await bundle({ code: page(marks, true) });
    for (const module of LAZY) expect(bundled.has(module), module).toBe(false);
    followers(bundled);
  });

  it("load histories apart in herceg-lineage too, importing no first chunk", async () => {
    const { outputs, first } = await bundle({ entry: "herceg-lineage" });
    const [chunk, ...others] = holding(outputs, HISTORIES);
    expect(others).toEqual([]);
    expect(first.has(chunk!)).toBe(false);
    expect(sharedWith(outputs, chunk!, first)).toEqual([]);
  });
});
