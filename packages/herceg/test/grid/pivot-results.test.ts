// What a pivot grid writes of a cell's result: a value, the field's missing
// text where the rows hold none, its several text where they hold several,
// and nothing where no row has the combination; the same in accessible
// cells, copy, and export, and sorted values first, then several, missing,
// and absent.
import { describe, expect, it } from "vitest";
import { count, first, max, only } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { rowTotals } from "../../src/data/totals.ts";
import { copied, copySettings } from "../../src/dom/grid-copy.ts";
import type { BaseGridModel } from "../../src/grid/base.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { createGridModel } from "../../src/grid/model.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";

/** Owners by team and month: one, several, none, and an absent combination. */
function owners() {
  return table({
    team: category(["red", "red", "blue", "blue", "green", "gold", "gold"]),
    month: category(["jan", "jan", "jan", "jan", "jan", "jan", "feb"]),
    owner: category(["Ann", null, "Ann", "Bob", null, "Cy", "Cy"]),
  });
}

const tsv = async (blob: Blob) =>
  (await blob.text())
    .split("\r\n")
    .filter((line) => line !== "")
    .map((line) => line.split("\t"));

describe("pivot grids of results", () => {
  it("write one value, several, none, and absent, in cells, copy, and exports", async () => {
    const pivot = pivotRows(rowView(owners()), {
      rows: "team",
      pivot: "month",
      ops: { owner: only("owner") },
      totals: { row: true },
    });
    const model = createPivotGridModel({
      data: pivot,
      fields: { owner: { missing: "Unrecorded" } },
      locale: "en-US",
    });
    model.setViewport(600, 400);
    const text = (row: number) => [1, 2].map((column) => model.textAt(row, column));
    // Columns: team, then jan and feb (the dictionary's order).
    expect(text(0)).toEqual(["Ann", ""]);
    expect(text(1)).toEqual(["Several values", ""]);
    expect(text(2)).toEqual(["Unrecorded", ""]);
    expect(text(3)).toEqual(["Cy", "Cy"]);
    expect(model.cellAt(1, 1)).toMatchObject({ state: "several", value: null, kind: "category" });
    expect(model.cellAt(2, 1)).toMatchObject({ state: "missing", value: null });
    expect(model.cellAt(0, 2)).toMatchObject({ state: "absent", value: undefined, text: "" });
    // The totals row: every row's owners in January are several.
    expect(model.totalsRow!.cellAt(1)).toMatchObject({ state: "several", text: "Several values" });
    expect(model.totalsRow!.cellAt(2)).toMatchObject({ state: "value", value: "Cy" });

    model.focusCell(1, model.columnLayout[1]!.id);
    const settings = copySettings(undefined, "test")!;
    expect(copied(model as unknown as BaseGridModel, settings).text).toBe("Several values");

    const written = await tsv(await exportGrid(model, { format: "tsv" }));
    expect(written.slice(1)).toEqual([
      ["red", "Ann", ""],
      ["blue", "Several values", ""],
      ["green", "Unrecorded", ""],
      ["gold", "Cy", "Cy"],
      ["Total", "Several values", "Cy"],
    ]);
    // Raw values hold no state: several and none are missing.
    const raw = await tsv(await exportGrid(model, { format: "tsv", values: "raw" }));
    expect(raw.slice(1, 4)).toEqual([
      ["red", "Ann", ""],
      ["blue", "", ""],
      ["green", "", ""],
    ]);
  });

  it("write several as the aggregate's display says, else its field's", () => {
    const pivot = pivotRows(rowView(owners()), {
      rows: "team",
      pivot: "month",
      ops: { who: only("owner"), n: count() },
    });
    const fieldOnly = createPivotGridModel({
      data: pivot,
      fields: { owner: { several: "Shared" } },
      locale: "en-US",
    });
    fieldOnly.setViewport(600, 400);
    expect(fieldOnly.textAt(1, 1)).toBe("Shared");
    const own = createPivotGridModel({
      data: pivot,
      fields: { owner: { several: "Shared" }, who: { several: "Several owners" } },
      locale: "en-US",
    });
    own.setViewport(600, 400);
    expect(own.textAt(1, 1)).toBe("Several owners");
    // The aggregate's own reset takes the default back.
    const reset = createPivotGridModel({
      data: pivot,
      fields: { owner: { several: "Shared" }, who: { several: false } },
      locale: "en-US",
    });
    reset.setViewport(600, 400);
    expect(reset.textAt(1, 1)).toBe("Several values");
  });

  it("check an aggregate's display merged with its field's", () => {
    const t = table({ g: category(["a", "a", "b"]), p: category(["x", "x", "x"]), v: [2, 4, 8] });
    const pivot = pivotRows(rowView(t), { rows: "g", pivot: "p", ops: { top: max("v") } });
    // Bounds from the field complete the aggregate's percent thresholds.
    const merged = createPivotGridModel({
      data: pivot,
      fields: {
        v: { min: 0, max: 10 },
        top: { thresholds: { mode: "percent", steps: [{ value: 50, color: "red" }] } },
      },
      locale: "en-US",
    });
    merged.setViewport(600, 400);
    expect(merged.textAt(0, 1)).toBe("4");
    // The aggregate's own min passes the field's max: refused once merged.
    expect(() =>
      createPivotGridModel({
        data: pivot,
        fields: { v: { min: 0, max: 10 }, top: { min: 20 } },
        locale: "en-US",
      }).setViewport(600, 400),
    ).toThrow(/min 20 .* is not below max 10/);
  });

  it("sort values by their raw kind, then several, missing, and absent", () => {
    const pivot = pivotRows(rowView(owners()), {
      rows: "team",
      pivot: "month",
      ops: { owner: only("owner") },
    });
    const model = createPivotGridModel({ data: pivot, locale: "en-US" });
    model.setViewport(600, 400);
    const id = model.columnLayout[2]!.id;
    const teams = () => Array.from({ length: model.rowCount }, (_, row) => model.textAt(row, 0));
    // February: gold's Cy; the other teams have no February rows.
    model.setSort([{ field: id, order: "descending" }]);
    expect(teams()).toEqual(["gold", "red", "blue", "green"]);
    const jan = model.columnLayout[1]!.id;
    model.setSort([{ field: jan }]);
    expect(teams()).toEqual(["red", "gold", "blue", "green"]);
    model.setSort([{ field: jan, order: "descending" }]);
    expect(teams()).toEqual(["gold", "red", "blue", "green"]);
  });
});

describe("grids of groups' and totals' results", () => {
  it("write a group's and the totals' one value as cells do, several, and none", () => {
    const t = table({
      team: category(["red", "red", "blue", "blue", "green"]),
      owner: category(["Ann", "Annie", "Bob", "Bob", null]),
    });
    const view = rowView(t);
    const ops = { owner: only("owner"), lead: first("owner") };
    const model = createGridModel({
      data: view,
      groups: groupRows(view, { by: ["team"], ops }),
      totals: rowTotals(view, { ops }),
      columns: [
        { field: "team" },
        { field: "owner", aggregate: "owner" },
        { field: "owner", id: "lead", aggregate: "lead" },
      ],
      // Two owners written alike are still two owners.
      fields: {
        owner: {
          mappings: [
            { value: "Ann", text: "A." },
            { value: "Annie", text: "A." },
          ],
          missing: "Nobody",
          several: "Shared",
        },
      },
      locale: "en-US",
    });
    model.setViewport(600, 400);
    const groupTexts = [0, 1, 2].map((row) => [1, 2].map((column) => model.textAt(row, column)));
    expect(groupTexts).toEqual([
      ["Shared", "A."],
      ["Bob", "Bob"],
      ["Nobody", "Nobody"],
    ]);
    expect(model.cellAt(0, 1)).toMatchObject({ state: "several", value: null, kind: "category" });
    expect(model.cellAt(1, 1)).toMatchObject({ state: "value", value: "Bob" });
    expect(model.cellAt(2, 2)).toMatchObject({ state: "missing", value: null });
    expect(model.totalsRow!.cellAt(1)).toMatchObject({ state: "several", text: "Shared" });
    expect(model.totalsRow!.cellAt(2)).toMatchObject({ state: "value", value: "Ann", text: "A." });
  });
});
