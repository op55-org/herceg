import { describe, expect, it } from "vitest";
import { sum } from "../../src/data/aggregations.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { createGridModel } from "../../src/grid/model.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";

const source = () => table({ team: ["z", "a", "z"], value: [30, 10, 20] });

describe("manual grid ordering", () => {
  it("proposes without committing, acknowledges snapshots without changing the incoming query or order", () => {
    const data = rowView(source());
    const model = createGridModel({
      data,
      sortMode: "manual",
      columns: [{ field: "team" }, { field: "value" }],
    });
    const query = data.query;
    const revision = model.revision;
    const proposal = model.proposeSort("value");
    expect(proposal).toEqual({
      sort: [{ field: "value", order: "ascending" }],
      column: "value",
      additive: false,
      revision,
    });
    expect(Object.isFrozen(proposal)).toBe(true);
    expect(model.sort).toEqual([]);
    expect(model.revision).toBe(revision);
    expect(Object.isFrozen(proposal.sort[0])).toBe(true);
    model.setSort(proposal.sort);
    expect(model.revision).toBeGreaterThan(revision);
    expect(model.sort).toEqual(proposal.sort);
    expect(data.query).toBe(query);
    expect([0, 1, 2].map((i) => model.textAt(i, 1))).toEqual(["30", "10", "20"]);
    model.cycleSort("value");
    expect(model.sort).toEqual([{ field: "value", order: "descending" }]);
    model.cycleSort("value");
    expect(model.sort).toEqual([]);
    expect(data.query).toBe(query);
    expect(() => model.setSort([{ field: "absent" }] as never)).toThrow(/Unknown field/);
  });

  it("keeps Shift priority and bases declined or delayed proposals on the last commit", () => {
    const model = createGridModel({
      data: rowView(source()),
      sortMode: "manual",
      columns: [{ field: "team" }, { field: "value" }],
    });
    const first = model.proposeSort("value");
    expect(model.proposeSort("value")).toEqual(first);
    model.setSort([{ field: "team" }]);
    const next = model.proposeSort("value", { additive: true });
    expect(next.sort).toEqual([{ field: "team" }, { field: "value", order: "ascending" }]);
    model.setSort(next.sort);
    expect(model.proposeSort("team", { additive: true }).sort).toEqual([
      { field: "team", order: "descending" },
      { field: "value", order: "ascending" },
    ]);
    expect(first.sort).toEqual([{ field: "value", order: "ascending" }]);
  });

  it("proposes aggregate group keys and acknowledges both without moving groups or their rows", () => {
    const data = rowView(source());
    const groups = groupRows(data, { by: ["team"], ops: { total: sum("value") } });
    const model = createGridModel({
      data,
      groups,
      sortMode: "manual",
      columns: [{ field: "team" }, { field: "value", aggregate: "total" }],
    });
    model.expandAll();
    const before = Array.from({ length: model.rowCount }, (_, i) => model.textAt(i, 0));
    const proposal = model.proposeSort("value");
    expect(proposal.groupSort).toEqual([{ field: "total", order: "ascending" }]);
    expect(model.groupSort).toEqual([]);
    model.setGroupSort(proposal.groupSort!);
    model.setSort(proposal.sort);
    expect(model.sort).toEqual(proposal.sort);
    expect(model.groupSort).toEqual(proposal.groupSort);
    expect(Array.from({ length: model.rowCount }, (_, i) => model.textAt(i, 0))).toEqual(before);
    expect(data.query.sort).toBeUndefined();
    expect(model.proposeSort("team", { additive: true }).groupSort).toEqual([
      { field: "total", order: "ascending" },
      { field: "team", order: "ascending" },
    ]);
  });

  it("validates pivot generated ids and preserves source and pivot row order", () => {
    const data = rowView(table({ team: ["z", "a"], kind: ["x", "x"], value: [30, 10] }));
    const pivot = pivotRows(data, { rows: "team", pivot: "kind", ops: { total: sum("value") } });
    const model = createPivotGridModel({ data: pivot, sortMode: "manual" });
    const id = model.columnLayout[1]!.id;
    const proposal = model.proposeSort(id);
    expect(proposal).toMatchObject({
      sort: [{ field: id, order: "ascending" }],
      column: id,
      additive: false,
    });
    const before = [model.textAt(0, 0), model.textAt(1, 0)];
    model.setSort(proposal.sort);
    expect(model.sort).toEqual(proposal.sort);
    expect([model.textAt(0, 0), model.textAt(1, 0)]).toEqual(before);
    expect(data.query.sort).toBeUndefined();
    expect(() => model.setSort([{ field: "not-generated" }])).toThrow(/no field/);
  });
});
