import { describe, expect, it } from "vitest";
import { sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { type Table, table } from "../../src/data/table.ts";
import { rowTotals } from "../../src/data/totals.ts";
import type { GridTotalsLabel } from "../../src/grid/base.ts";
import type { GridColumn } from "../../src/grid/columns.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createGridModel } from "../../src/grid/model.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";
import { createRemoteGridModel } from "../../src/grid/remote.ts";

const AVERAGE = "Average is not totalled";
const TEAM = "Team is not totalled";
const data = () => table({ average: [1.5, 2.5], team: category(["A", "B"]), count: [3, 4] });
type Data = ReturnType<typeof data> extends Table<infer S> ? S : never;
const columns: readonly GridColumn<Data>[] = [
  { field: "average", noTotalName: AVERAGE },
  { field: "team", noTotalName: TEAM },
  { field: "count", aggregate: "count", noTotalName: "Never read: the column has a total" },
];

/** Each shown column's totals cell: its text and name. */
const cells = (model: { readonly columnLayout: readonly unknown[]; totalsRow: unknown }) => {
  const row = model.totalsRow as { cellAt(i: number): { text: string; name?: string } };
  return model.columnLayout.map((_, c) => [row.cellAt(c).text, row.cellAt(c).name]);
};
const lastLine = async (model: Parameters<typeof exportGrid>[0], format: "csv" | "tsv") =>
  (await (await exportGrid(model, { format })).text()).trimEnd().split("\r\n").at(-1);

for (const kind of ["local", "remote"] as const) {
  const make = (totalsLabel?: GridTotalsLabel, given: readonly GridColumn<Data>[] = columns) => {
    const t = data();
    const view = rowView(t);
    // Columns of any of the table's fields and aggregates: checked when the model is made.
    const options = { columns: given as never, totalsLabel, locale: "en-US" };
    return kind === "local"
      ? createGridModel({
          ...options,
          data: view,
          totals: rowTotals(view, { ops: { count: sum("count") } }),
        })
      : createRemoteGridModel({
          ...options,
          source: memorySource(t),
          totals: [{ op: "sum", field: "count", as: "count" }],
        });
  };
  const ready = async (model: ReturnType<typeof make>) => {
    model.setViewport(600, 300);
    await expect.poll(() => model.totalsRow!.state).toBe("loaded");
  };

  describe(`${kind} totals cells without a total`, () => {
    it("are named by their columns, and not where they show a total or the label", async () => {
      const model = make({ column: "team" });
      try {
        await ready(model);
        expect(cells(model)).toEqual([
          ["", AVERAGE],
          ["Total", undefined],
          ["7", undefined],
        ]);
        // The name is no text: export and copy write the cells as shown.
        expect(await lastLine(model, "csv")).toBe(",Total,7");
        expect(await lastLine(model, "tsv")).toBe("\tTotal\t7");
      } finally {
        model.dispose();
      }
    });

    it("are named where the label is suppressed or blank", async () => {
      for (const totalsLabel of [{ column: null }, { text: "" }]) {
        const model = make(totalsLabel);
        try {
          await ready(model);
          expect(cells(model)).toEqual([
            ["", AVERAGE],
            ["", TEAM],
            ["7", undefined],
          ]);
          expect(model.totalsRow!.name).toBe("Total");
        } finally {
          model.dispose();
        }
      }
    });

    it("keep the name with the column as it moves, hides, and pins, and through updates", async () => {
      const model = make({ column: ["team", "average"] });
      try {
        await ready(model);
        model.moveColumn("average", null);
        model.pinColumn("average", "right");
        expect(model.columnLayout.map(({ id }) => id)).toEqual(["team", "count", "average"]);
        expect(cells(model)[2]).toEqual(["", AVERAGE]);
        // Hidden, the label moves to the next column in the list, and gives way to its name.
        model.setColumnVisible("team", false);
        expect(cells(model)).toEqual([
          ["7", undefined],
          ["Total", undefined],
        ]);
        model.setColumnVisible("team", true);
        model.update({ totalsLabel: { column: null }, fields: { average: { label: "Mean" } } });
        expect(cells(model)).toEqual([
          ["", TEAM],
          ["7", undefined],
          ["", AVERAGE],
        ]);
        model.setColumns([{ id: "average", field: "average", noTotalName: "Not totalled" }]);
        expect(cells(model)).toEqual([["", "Not totalled"]]);
        model.setColumns([{ id: "average", field: "average" }]);
        expect(cells(model)).toEqual([["", undefined]]);
      } finally {
        model.dispose();
      }
    });

    it("take a name in columns without a field, and refuse a name that is no text", () => {
      const model = make({ column: null }, [
        { id: "open", text: ["Open"], noTotalName: "No total" },
      ]);
      try {
        expect(cells(model)).toEqual([["", "No total"]]);
      } finally {
        model.dispose();
      }
      const at = kind === "local" ? "grid" : "remote grid";
      expect(() => make(undefined, [{ field: "average", noTotalName: 3 as never }])).toThrow(
        `${at} columns[0].noTotalName: expected text; received 3`,
      );
      const empty = make({ column: null }, [{ field: "average", noTotalName: "" }]);
      try {
        expect(cells(empty)).toEqual([["", undefined]]);
      } finally {
        empty.dispose();
      }
    });
  });
}

it("names a remote column's cell by its total, not its name, while the total loads", async () => {
  let answer: () => void = () => {};
  const memory = memorySource(data());
  const model = createRemoteGridModel({
    source: {
      schema: memory.schema,
      rows: (request, signal) => memory.rows(request, signal),
      totals: (request, signal) =>
        new Promise((resolve, reject) => {
          answer = () => memory.totals(request, signal).then(resolve, reject);
        }),
    },
    columns,
    totals: [{ op: "sum", field: "count", as: "count" }],
  });
  try {
    model.setViewport(600, 300);
    await expect.poll(() => model.totalsRow!.state).toBe("loading");
    expect(cells(model)[2]).toEqual(["", undefined]);
    // Answers the latest request: one asked before the first window named the snapshot is dropped.
    await expect
      .poll(() => {
        answer();
        return model.totalsRow!.state;
      })
      .toBe("loaded");
    expect(cells(model)[2]).toEqual(["7", undefined]);
  } finally {
    model.dispose();
  }
});

it("names a column whose aggregate is the groups' alone", () => {
  const view = rowView(data());
  const model = createGridModel({
    data: view,
    groups: groupRows(view, { by: ["team"], ops: { groupSum: sum("count") } }),
    totals: rowTotals(view, { ops: { total: sum("count") } }),
    columns: [
      { field: "team" },
      { field: "count", aggregate: "groupSum", noTotalName: "Counts are subtotalled only" },
    ],
  });
  expect(cells(model)).toEqual([
    ["Total", undefined],
    ["", "Counts are subtotalled only"],
  ]);
});

describe("pivot totals cells without a total", () => {
  const make = (totalsLabel?: GridTotalsLabel, noTotalName: unknown = "Every team") =>
    createPivotGridModel({
      data: pivotRows(rowView(data()), {
        rows: "team",
        pivot: "average",
        ops: { sum: sum("count") },
        totals: true,
      }),
      rowColumn: { noTotalName: noTotalName as string },
      totalsLabel,
    });

  it("name the rows column's cell where it shows no label", async () => {
    expect(cells(make())[0]).toEqual(["Total", undefined]);
    const model = make({ column: null });
    // The rows column, each average's column, and the total column.
    expect(cells(model)).toEqual([
      ["", "Every team"],
      ["3", undefined],
      ["4", undefined],
      ["7", undefined],
    ]);
    expect(await lastLine(model, "csv")).toBe(",3,4,7");
  });

  it("refuse a name that is no text", () => {
    expect(() => make(undefined, 3)).toThrow(
      "pivot grid rowColumn.noTotalName: expected text; received 3",
    );
  });
});
