import { describe, expect, it } from "vitest";
import { sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { rowTotals } from "../../src/data/totals.ts";
import type { GridTotalsLabel } from "../../src/grid/base.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createGridModel } from "../../src/grid/model.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";
import { createRemoteGridModel } from "../../src/grid/remote.ts";

const data = () => table({ average: [1, 2], team: category(["A", "B"]), count: [3, 4] });
const columns = [
  { field: "average" },
  { field: "team", id: "team-label" },
  { field: "count", id: "sum", aggregate: "sum" },
] as const;

for (const kind of ["local", "remote"] as const) {
  const make = (totalsLabel?: GridTotalsLabel) => {
    const t = data();
    const view = rowView(t);
    const options = { columns, totalsLabel, locale: "en-US" };
    return kind === "local"
      ? createGridModel({
          ...options,
          data: view,
          totals: rowTotals(view, { ops: { sum: sum("count") } }),
        })
      : createRemoteGridModel({
          ...options,
          source: memorySource(t),
          totals: [{ op: "sum", field: "count", as: "sum" }],
        });
  };

  describe(`${kind} totals labels`, () => {
    const cases: { options?: GridTotalsLabel; texts: string[]; label: number }[] = [
      { texts: ["Total", "", "7"], label: 0 },
      { options: { column: "team-label" }, texts: ["", "Total", "7"], label: 1 },
      { options: { column: "team-label", text: "Gesamt" }, texts: ["", "Gesamt", "7"], label: 1 },
      { options: { text: "Gesamt" }, texts: ["Gesamt", "", "7"], label: 0 },
      { options: { column: null }, texts: ["", "", "7"], label: -1 },
      { options: { text: "" }, texts: ["", "", "7"], label: 0 },
      { options: { column: "sum" }, texts: ["", "", "7"], label: -1 },
      { options: { column: "absent" }, texts: ["", "", "7"], label: -1 },
      // IDs, not field names, identify a column.
      { options: { column: "team" }, texts: ["", "", "7"], label: -1 },
    ];
    for (const { options, texts, label } of cases) {
      it(`places and exports ${JSON.stringify(options)}`, async () => {
        const model = make(options);
        try {
          model.setViewport(600, 300);
          await expect.poll(() => model.totalsRow!.state).toBe("loaded");
          expect(model.columnLayout.map((_, c) => model.totalsRow!.textAt(c))).toEqual(texts);
          expect(model.totalsRow!.label).toBe(label);
          expect(model.totalsRow!.name).toBe(options?.text || "Total");
          for (const format of ["csv", "tsv"] as const) {
            for (const values of ["text", "raw"] as const) {
              const output = await (await exportGrid(model, { format, values })).text();
              expect(output.trimEnd().split("\r\n").at(-1)).toBe(
                texts.join(format === "csv" ? "," : "\t"),
              );
            }
          }
        } finally {
          if ("dispose" in model) model.dispose();
        }
      });
    }

    it("keeps the chosen id through moves, hides it without fallback, and snapshots the options", async () => {
      const options = { column: "team-label", text: "Gesamt" };
      const model = make(options);
      try {
        options.column = "average";
        options.text = "Changed";
        model.setViewport(600, 300);
        await expect.poll(() => model.totalsRow!.state).toBe("loaded");
        const row = model.totalsRow!;
        expect(row.label).toBe(1);
        expect(row.textAt(1)).toBe("Gesamt");
        model.moveColumn("team-label", null);
        expect(row.label).toBe(2);
        expect(row.textAt(2)).toBe("Gesamt");
        model.setColumnVisible("team-label", false);
        expect(row.label).toBe(-1);
        expect(model.columnLayout.map((_, c) => row.textAt(c))).toEqual(["", "7"]);
        model.setColumnVisible("team-label", true);
        expect(row.label).toBe(2);
        // Exports resolve against the requested columns, including explicitly requested hidden ones.
        model.setColumnVisible("team-label", false);
        const output = await (await exportGrid(model, { columns: ["sum", "team-label"] })).text();
        expect(output.trimEnd().split("\r\n").at(-1)).toBe("7,Gesamt");
        const subset = await (await exportGrid(model, { columns: ["average", "sum"] })).text();
        expect(subset.trimEnd().split("\r\n").at(-1)).toBe(",7");
        model.setColumns([
          { field: "average" },
          { field: "count", id: "team-label", aggregate: "sum" },
        ]);
        expect(row.label).toBe(-1);
        expect(row.textAt(1)).toBe("7");
      } finally {
        if ("dispose" in model) model.dispose();
      }
    });

    it("escapes custom labels as text even in raw exports", async () => {
      const model = make({ column: "team-label", text: "=SUM(A1)" });
      try {
        const output = await (await exportGrid(model, { values: "raw" })).text();
        expect(output.trimEnd().split("\r\n").at(-1)).toBe(",'=SUM(A1),7");
      } finally {
        if ("dispose" in model) model.dispose();
      }
    });
  });
}

describe("totals label boundaries", () => {
  it("does not label a column whose aggregate belongs only to groups", () => {
    const view = rowView(data());
    const model = createGridModel({
      data: view,
      groups: groupRows(view, { by: ["team"], ops: { groupSum: sum("count") } }),
      totals: rowTotals(view, { ops: { total: sum("count") } }),
      columns: [{ field: "team" }, { field: "count", id: "label", aggregate: "groupSum" }],
      totalsLabel: { column: "label", text: "Gesamt" },
    });
    expect(model.totalsRow!.label).toBe(-1);
    expect(model.totalsRow!.textAt(1)).toBe("");
  });

  it("does not enable a totals row by configuring its label", () => {
    const view = rowView(data());
    expect(
      createGridModel({ data: view, columns: [], totalsLabel: { text: "Gesamt" } }).totalsRow,
    ).toBeNull();
    const remote = createRemoteGridModel({
      source: memorySource(data()),
      columns: [],
      totalsLabel: { text: "Gesamt" },
    });
    try {
      expect(remote.totalsRow).toBeNull();
    } finally {
      remote.dispose();
    }
    expect(
      createPivotGridModel({
        data: pivotRows(view, { rows: "team", pivot: "average", ops: { sum: sum("count") } }),
        totalsLabel: { text: "Gesamt" },
      }).totalsRow,
    ).toBeNull();
  });
});

describe("pivot totals labels", () => {
  it("does not overwrite a generated aggregate column", () => {
    const pivot = pivotRows(rowView(data()), {
      rows: "team",
      pivot: "average",
      ops: { sum: sum("count") },
      totals: true,
    });
    const original = createPivotGridModel({ data: pivot });
    const column = original.columnLayout[1]!.id;
    const model = createPivotGridModel({ data: pivot, totalsLabel: { column, text: "Gesamt" } });
    expect(model.totalsRow!.label).toBe(-1);
    expect(model.totalsRow!.textAt(1)).toBe("3");
  });

  for (const column of [undefined, "team", null, "average", "absent"]) {
    it(`places and exports a label in ${String(column)}`, async () => {
      const model = createPivotGridModel({
        data: pivotRows(rowView(data()), {
          rows: "team",
          pivot: "average",
          ops: { sum: sum("count") },
          totals: true,
        }),
        totalsLabel: { ...(column !== undefined && { column }), text: "Gesamt" },
      });
      const row = model.totalsRow!;
      const labelled = column === undefined || column === "team";
      expect(row.label).toBe(labelled ? 0 : -1);
      expect(row.textAt(0)).toBe(labelled ? "Gesamt" : "");
      const totals = model.columnLayout.map((_, c) => row.textAt(c));
      const output = await (await exportGrid(model)).text();
      expect(output.trimEnd().split("\r\n").at(-1)).toBe(totals.join(","));
      model.setColumnVisible("team", false);
      expect(row.label).toBe(-1);
    });
  }
});
