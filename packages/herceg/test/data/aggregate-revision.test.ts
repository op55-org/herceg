import { expect, it } from "vitest";
import { only } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";

it("revises groups and pivot folds on state-only changes before notifying", () => {
  const t = table(
    { g: category(["a", "a"]), p: category(["x", "x"]), owner: category([null, null]) },
    { maxRows: 2 },
  );
  const view = rowView(t);
  const ops = { who: only("owner") };
  const groups = groupRows(view, { by: ["g"], ops });
  const pivot = pivotRows(view, { rows: "g", pivot: "p", ops, totals: true });
  let revision = groups.revision;
  const states: string[] = [];
  groups.subscribe(() => {
    expect(groups.revision).toBeGreaterThan(revision);
    states.push(groups.result(0, "who").state);
  });
  for (const [owner, state] of [
    [["A", "B"], "several"],
    [[null, null], "none"],
  ] as const) {
    t.append({ g: ["a", "a"], p: ["x", "x"], owner });
    expect(states.at(-1)).toBe(state);
    const read = pivot.read();
    for (const row of [0, -1])
      for (const column of [0, -1]) expect(read.result(row, column, "who")).toEqual({ state });
    revision = groups.revision;
  }
  pivot.dispose();
  groups.dispose();
  view.dispose();
});
