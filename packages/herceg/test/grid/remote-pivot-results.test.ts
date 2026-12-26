import { afterEach, describe, expect, it } from "vitest";
import { count, max, mean, only } from "../../src/data/aggregations.ts";
import { category, time } from "../../src/data/column.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { copied, copySettings } from "../../src/dom/grid-copy.ts";
import type { BaseGridModel } from "../../src/grid/base.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createGridModel } from "../../src/grid/model.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";
import { createRemoteGridModel } from "../../src/grid/remote.ts";
import { createRemotePivotModel } from "../../src/grid/remote-pivot.ts";

const models: { dispose(): void }[] = [];
afterEach(() => {
  for (const model of models.splice(0)) model.dispose();
});

const display = {
  mappings: [{ value: "red", text: "Crimson" }],
  several: "Mixed",
  missing: "Unknown",
};
const fields = { across: { mappings: [{ value: "E", text: "East" }] }, shade: display };
const aggregate = [
  { aggregate: "colour", as: "shade" },
  { op: "count", as: "records" },
] as const;
const pivot = { by: ["down"], across: "across", aggregate, totals: true } as const;

function colours(declared = false) {
  const data = table({
    down: category(["A", "A", "B", "B", "C", "D"]),
    across: category(["E", "W", "E", "E", "E", "W"]),
    colour: category(["red", "red", "red", "blue", null, "blue"]),
  });
  const source = memorySource(data, {
    aggregates: [
      {
        name: "colour",
        kind: "category",
        ...(declared && { display }),
        reduce(rows, table) {
          const { codes, dictionary } = table.categories("colour");
          const labels = new Set<string>();
          for (const row of rows) if (codes[row]! >= 0) labels.add(dictionary[codes[row]!]!);
          if (labels.size > 1) return { several: true };
          return labels.values().next().value ?? null;
        },
      },
    ],
  });
  models.push(source);
  return { source, data };
}

const copy = (model: unknown) =>
  copied(model as BaseGridModel, copySettings(undefined, "test")!).text;

describe("named results in remote pivots", () => {
  it("reads a pivot locally and remotely with the same descriptions, results, totals, copy and exports", async () => {
    const { data, source } = colours();
    const view = rowView(data);
    const grouped = pivotRows(view, {
      rows: "down",
      pivot: "across",
      ops: { shade: only("colour"), records: count() },
      totals: true,
    });
    const local = createPivotGridModel({ data: grouped, fields });
    const remote = createRemotePivotModel({ source, query: { pivot }, fields });
    models.push(local, remote, grouped, view);
    local.setViewport(1000, 400);
    remote.setViewport(1000, 400);
    await expect.poll(() => remote.status.total).toBe(4);
    const columns = local.columns.map(({ pivot }) => pivot);
    expect(columns).toEqual([
      { part: "down", field: "down" },
      ...["E", "W"].flatMap((value) =>
        ["shade", "records"].map((aggregate) => ({
          part: "cell",
          aggregate,
          across: { value, label: value === "E" ? "East" : "W" },
        })),
      ),
      { part: "total", aggregate: "shade" },
      { part: "total", aggregate: "records" },
    ]);
    expect(remote.columns.map(({ pivot }) => pivot)).toEqual(columns);
    for (let i = 0; i < columns.length; i++) {
      for (let row = 0; row < 4; row++) expect(remote.cellAt(row, i)).toEqual(local.cellAt(row, i));
      expect(remote.totalsRow!.cellAt(i)).toEqual(local.totalsRow!.cellAt(i));
    }
    for (const values of ["text", "raw"] as const) {
      const options = { format: "tsv", values } as const;
      const text = await (await exportGrid(remote, options)).text();
      expect(text).toBe(await (await exportGrid(local, options)).text());
      expect(text).toContain(values === "raw" ? "B\t\t2" : "B\tMixed\t2");
      expect(text).toContain(values === "raw" ? "A\tred\t1" : "A\tCrimson\t1");
    }
    for (const model of [local, remote]) {
      expect(model.cellAt(0, 1)).toMatchObject({
        state: "value",
        value: "red",
        text: "Crimson",
        kind: "category",
      });
      expect(model.cellAt(1, 1)).toMatchObject({ state: "several", text: "Mixed", value: null });
      expect(model.cellAt(2, 1)).toMatchObject({ state: "missing", text: "Unknown", value: null });
      expect(model.cellAt(3, 1)).toMatchObject({ state: "absent", text: "", value: undefined });
      expect(model.totalsRow!.cellAt(5)).toMatchObject({ state: "several", text: "Mixed" });
      model.focusCell(1, model.columns[1]!.id);
      expect(copy(model)).toBe("Mixed");
      const records = model.columns[2]!.id;
      expect(model.proposeSort(records).pivot).toEqual(model.columns[2]!.pivot);
      model.setColumns(
        model.columns.map((column) => ({
          ...column,
          hidden: column.pivot.part !== "down" && column.pivot.aggregate === "records",
        })),
      );
      expect(model.columnLayout).toHaveLength(4);
      expect(model.cellAt(0, records)).toMatchObject({ state: "value", value: 1 });
      expect(model.cellAt(1, records)).toMatchObject({ state: "value", value: 2 });
      expect(model.cellAt(3, records).state).toBe("absent");
      expect(() => model.cellAt(0, "unknown")).toThrow(
        /cellAt: no pivot column "unknown"; give an id from model.columns/,
      );
      model.update({ fields: {} });
      expect(model.columns[1]!.pivot).toMatchObject({ across: { value: "E", label: "E" } });
    }
  });

  it("uses a declaration alone, then overrides individual settings through the alias", async () => {
    const { source } = colours(true);
    const model = createRemotePivotModel({ source, query: { pivot } });
    models.push(model);
    model.setViewport(1000, 400);
    await expect.poll(() => model.status.total).toBe(4);
    const texts = () => [0, 1, 2].map((i) => model.cellAt(i, 1).text);
    expect(texts()).toEqual(["Crimson", "Mixed", "Unknown"]);
    model.update({ fields: [{ match: "shade", several: "Many", missing: "None" }] });
    expect(texts()).toEqual(["Crimson", "Many", "None"]);
    model.update({ fields: { shade: { mappings: false, several: false } } });
    expect(texts()).toEqual(["red", "Several values", "Unknown"]);
  });

  it("rejects invalid declaration displays at their schema path", () => {
    const { data } = colours();
    for (const display of [21, [], { match: "different" }]) {
      const source = memorySource(data, {
        aggregates: [
          { name: "colour", kind: "category", display: display as never, reduce: () => "red" },
        ],
      });
      models.push(source);
      expect(() => createRemotePivotModel({ source, query: { pivot } })).toThrow(
        /source\.schema\.aggregates\[0\]\.display(?:\.match)?:/,
      );
    }
  });

  it("refuses conflicting result displays before committing a group or totals change", async () => {
    const data = table({ down: ["A"], amount: [1] });
    const source = memorySource(data, {
      key: "amount",
      aggregates: [
        { name: "score", kind: "number", display: { min: 10 }, reduce: () => 15 },
        { name: "colour", kind: "category", reduce: () => "red" },
      ],
    });
    models.push(source);
    const aggregate = [{ aggregate: "score", as: "value" }];
    const query = { group: { by: ["down"], aggregate } } as const;
    const columns = [{ field: "down" }, { field: "amount", aggregate: "value" }] as const;
    const fields = { value: { max: 5 } };
    const conflict =
      /min 10 \(source\.schema\.aggregates\[0\]\.display\) is not below max 5 \(fields\.value\)/;
    expect(() => createRemoteGridModel({ source, columns, fields, query })).toThrow(conflict);
    expect(() => createRemoteGridModel({ source, columns, fields, totals: aggregate })).toThrow(
      conflict,
    );
    const model = createRemoteGridModel({ source, columns, query, totals: aggregate });
    models.push(model);
    model.setViewport(500, 300);
    await expect.poll(() => model.totalsRow?.state).toBe("loaded");
    model.select(0);
    const selection = model.selectionStore.revision;
    const read = () => [model.textAt(0, 1), model.totalsRow!.cellAt(1).text];
    expect(read()).toEqual(["15", "15"]);
    let notices = 0;
    model.subscribe(() => notices++);
    expect(() => model.update({ fields })).toThrow(conflict);
    expect(read()).toEqual(["15", "15"]);
    expect(model.selectionStore.revision).toBe(selection);
    expect(model.selectionState(0)).toBe("all");
    expect(notices).toBe(0);

    const other = createRemoteGridModel({ source, columns, fields });
    models.push(other);
    const previous = other.query;
    expect(() => other.setQuery(query)).toThrow(conflict);
    expect(() => other.update({ totals: aggregate })).toThrow(conflict);
    expect(other.query).toBe(previous);
    expect(other.totalsRow).toBeNull();
    other.update({ fields: [{ match: "value", format: { number: ".1f" } }] });
    expect(() =>
      other.setQuery({
        group: { by: ["down"], aggregate: [{ aggregate: "colour", as: "value" }] },
      }),
    ).toThrow(/fields\[0\]\.format.*holds categories/);
  });

  it("keeps counts hidden as new keys arrive and preserves explicit layouts", async () => {
    const { data, source } = colours();
    const view = rowView(data);
    const grouped = pivotRows(view, {
      rows: "down",
      pivot: "across",
      ops: { shade: only("colour"), records: count() },
      totals: true,
    });
    const aggregates = { records: { hidden: true } };
    const local = createPivotGridModel({ data: grouped, aggregates });
    const remote = createRemotePivotModel({ source, query: { pivot }, aggregates });
    models.push(local, remote, grouped, view);
    for (const model of [local, remote]) model.setViewport(1000, 400);
    await expect.poll(() => remote.status.total).toBe(4);
    for (const model of [local, remote]) {
      expect(model.columnLayout).toHaveLength(4);
      const east = model.columns[2]!;
      expect(east.hidden).toBe(true);
      expect(model.cellAt(0, east.id).value).toBe(1);
      model.setColumnVisible(east.id, true);
    }
    data.append({ down: ["A"], across: ["North"], colour: ["blue"] });
    remote.refresh();
    await expect.poll(() => remote.columns.length).toBe(9);
    for (const model of [local, remote]) {
      expect(model.columnLayout).toHaveLength(6);
      const counts = model.columns.filter(
        ({ pivot }) => pivot.part !== "down" && pivot.aggregate === "records",
      );
      expect(counts.map(({ hidden }) => !!hidden)).toEqual([false, true, true, true]);
      const north = counts.find(
        ({ pivot }) => pivot.part === "cell" && pivot.across.value === "North",
      )!;
      expect(north.hidden).toBe(true);
      expect(model.cellAt(0, north.id).value).toBe(1);
    }
  });

  it("reads named number and time results as local only, including every total and both exports", async () => {
    const data = table({
      down: ["A", "B", "B", "C"],
      across: ["E", "E", "E", "E"],
      amount: [1, 2, 3, NaN],
      at: time(Float64Array.of(0, 0, 86400000, NaN)),
    });
    const view = rowView(data);
    const grouped = pivotRows(view, {
      rows: "down",
      pivot: "across",
      ops: { value: only("amount"), date: only("at") },
      totals: true,
    });
    const reduce = (value: number) => (rows: Uint32Array) =>
      rows.length > 1 ? ({ several: true } as const) : rows[0] === 0 ? value : null;
    const source = memorySource(data, {
      aggregates: [
        { name: "amount", kind: "number", reduce: reduce(1) },
        { name: "at", kind: "time", reduce: reduce(0) },
      ],
    });
    const fields = {
      value: { format: { number: ",.2f" }, several: "Amounts", missing: "No amount" },
      date: { format: { time: "%Y-%m-%d" }, several: "Dates", missing: "No date" },
    };
    const aggregate = [
      { aggregate: "amount", as: "value" },
      { aggregate: "at", as: "date" },
    ];
    const local = createPivotGridModel({ data: grouped, fields, timeZone: "UTC" });
    const remote = createRemotePivotModel({
      source,
      query: { pivot: { ...pivot, aggregate } },
      fields,
      timeZone: "UTC",
    });
    models.push(local, remote, source, grouped, view);
    for (const model of [local, remote]) model.setViewport(1000, 400);
    await expect.poll(() => remote.status.total).toBe(3);
    // Alike but for the records, which the remote pivot's query does not count.
    const uncounted = { records: undefined };
    for (let col = 1; col < 5; col++) {
      for (let row = 0; row < 3; row++)
        expect(remote.cellAt(row, col)).toEqual({ ...local.cellAt(row, col), ...uncounted });
      expect(remote.totalsRow!.cellAt(col)).toEqual({
        ...local.totalsRow!.cellAt(col),
        ...uncounted,
      });
    }
    for (const model of [local, remote]) {
      expect([0, 1, 2].map((i) => model.textAt(i, 1))).toEqual(["1.00", "Amounts", "No amount"]);
      expect([0, 1, 2].map((i) => model.textAt(i, 2))).toEqual(["1970-01-01", "Dates", "No date"]);
      model.focusCell(1, model.columns[2]!.id);
      expect(copy(model)).toBe("Dates");
    }
    for (const values of ["text", "raw"] as const) {
      const options = { format: "tsv", values } as const;
      expect(await (await exportGrid(remote, options)).text()).toBe(
        await (await exportGrid(local, options)).text(),
      );
    }
  });

  it("reads grouped category results like local only", async () => {
    const { data, source } = colours();
    const view = rowView(data);
    const groups = groupRows(view, { by: ["down"], ops: { shade: only("colour") } });
    const columns = [{ field: "down" }, { field: "colour", aggregate: "shade" }] as const;
    const local = createGridModel({ data: view, groups, columns, fields: { colour: display } });
    const remote = createRemoteGridModel({
      source,
      query: { group: { by: ["down"], aggregate } },
      columns,
      fields: { shade: display },
    });
    models.push(local, remote, groups, view);
    for (const model of [local, remote]) model.setViewport(1000, 400);
    await expect.poll(() => remote.row(0).kind).toBe("group");
    for (let row = 0; row < 4; row++) {
      const { state, value, text, kind } = local.cellAt(row, 1);
      expect(remote.cellAt(row, 1)).toMatchObject({ state, value, text, kind });
    }
    for (const values of ["text", "raw"] as const) {
      const options = { format: "tsv", values } as const;
      expect(await (await exportGrid(remote, options)).text()).toBe(
        await (await exportGrid(local, options)).text(),
      );
    }
  });

  it("sorts by a category result at the source, with several before missing and absent in either order", async () => {
    const { source } = colours();
    const model = createRemotePivotModel({ source, query: { pivot } });
    models.push(model);
    model.setViewport(1000, 400);
    await expect.poll(() => model.status.total).toBe(4);
    const column = model.columns[5]!;
    for (const order of ["ascending", "descending"] as const) {
      model.setSort([{ field: column.id, order }]);
      expect(model.query.pivot.sort).toEqual([{ total: "shade", order }]);
      await expect.poll(() => model.row(0).kind).toBe("row");
      expect([0, 1, 2, 3].map((row) => model.cellAt(row, "down").value)).toEqual(
        order === "ascending" ? ["D", "A", "B", "C"] : ["A", "D", "B", "C"],
      );
      model.setSort([{ field: model.columns[1]!.id, order }]);
      expect(model.query.pivot.sort).toEqual([{ across: "E", aggregate: "shade", order }]);
      await expect.poll(() => model.row(0).kind).toBe("row");
      expect([0, 1, 2, 3].map((row) => model.cellAt(row, "down").value)).toEqual([
        "A",
        "B",
        "C",
        "D",
      ]);
    }
  });

  it.each(["ascending", "descending"] as const)(
    "sorts missing times after several values in %s order",
    async (order) => {
      const data = table({
        down: ["A", "B", "C", "D", "E"],
        across: ["E", "E", "E", "E", "E"],
        id: [0, 1, 2, 3, 4],
      });
      const results = [0, Infinity, 9e15, { several: true }, null] as const;
      const source = memorySource(data, {
        aggregates: [
          { name: "date", kind: "time", reduce: (rows) => results[rows[0]!]! },
          { name: "amount", kind: "number", reduce: () => Infinity },
        ],
      });
      const aggregate = [{ aggregate: "date" }, { aggregate: "amount" }];
      const grouped = createRemoteGridModel({
        source,
        columns: [
          { field: "down" },
          { field: "id", aggregate: "date" },
          { field: "across", aggregate: "amount" },
        ],
        query: { group: { by: ["down"], aggregate, sort: [{ field: "date", order }] } },
      });
      const remote = createRemotePivotModel({
        source,
        query: {
          pivot: {
            ...pivot,
            totals: false,
            aggregate,
            sort: [{ across: "E", aggregate: "date", order }],
          },
        },
      });
      models.push(source, grouped, remote);
      for (const model of [grouped, remote]) {
        model.setViewport(700, 300);
        await expect.poll(() => model.status.total).toBe(5);
        expect([0, 1, 2, 3, 4].map((i) => model.cellAt(i, 0).value)).toEqual([
          "A",
          "D",
          "B",
          "C",
          "E",
        ]);
        expect(model.cellAt(0, 1)).toMatchObject({ state: "value", value: 0 });
        expect(model.cellAt(0, 2)).toMatchObject({ state: "value", value: Infinity });
        expect(model.cellAt(1, 1)).toMatchObject({ state: "several", value: null });
        for (const i of [2, 3, 4])
          expect(model.cellAt(i, 1)).toMatchObject({ state: "missing", value: null, text: "" });
        model.update({ fields: { date: { missing: "No date" } } });
        expect([2, 3, 4].map((i) => model.textAt(i, 1))).toEqual(["No date", "No date", "No date"]);
      }
    },
  );

  it("accepts equivalent encodings of missing time results across pivot pages", async () => {
    const data = table({
      down: Array.from({ length: 20 }, (_, i) => i),
      across: Array<string>(20).fill("X"),
    });
    const source = memorySource(data, {
      aggregates: [{ name: "date", kind: "time", reduce: () => null }],
    });
    const read = source.pivot.bind(source);
    source.pivot = async (request, signal) => {
      const answer = await read(request, signal);
      if (!request.offset) return answer;
      const value = request.offset === 8 ? 9e15 : ({ number: "+infinity" } as const);
      return {
        ...answer,
        rows: answer.rows.map((row) => ({ ...row, cells: [[value]], rowTotals: [value] })),
        columnTotals: [[value]],
        grandTotal: [value],
      };
    };
    const model = createRemotePivotModel({
      source,
      blockSize: 8,
      query: { pivot: { ...pivot, aggregate: [{ aggregate: "date" }] } },
      fields: { date: { missing: "No date" } },
    });
    models.push(model, source);
    model.setViewport(500, 800);
    await expect.poll(() => model.row(16).kind).toBe("row");
    expect(model.status.error).toBeNull();
    for (const column of [1, 2]) {
      for (const row of [0, 8, 16])
        expect(model.cellAt(row, column)).toMatchObject({ state: "missing", text: "No date" });
      expect(model.totalsRow!.cellAt(column)).toMatchObject({ state: "missing", text: "No date" });
    }
  });

  it.each(["ascending", "descending"] as const)(
    "orders only, maximum and mean time results alike in local and remote grids (%s)",
    async (order) => {
      const data = table({
        down: ["A", "B", "C", "C", "D", "E", "F", "G"],
        across: ["X", "X", "X", "X", "X", "X", "Y", "X"],
        at: time([0, 9e15, 0, 1, NaN, 2, NaN, Infinity]),
      });
      const view = rowView(data);
      const ops = { date: only("at"), latest: max("at"), average: mean("at") };
      const groups = groupRows(view, { by: ["down"], ops });
      const matrix = pivotRows(view, { rows: "down", pivot: "across", ops });
      const source = memorySource(data, {
        aggregates: [
          {
            name: "date",
            kind: "time",
            reduce: (rows, table) =>
              rows.length > 1 ? { several: true } : table.numbers("at")[rows[0]!]!,
          },
        ],
      });
      const aggregate = [
        { aggregate: "date" },
        { op: "max", field: "at", as: "latest" },
        { op: "mean", field: "at", as: "average" },
      ] as const;
      const columns = [
        { field: "down" },
        { field: "at", id: "date", aggregate: "date" },
        { field: "at", id: "latest", aggregate: "latest" },
        { field: "at", id: "average", aggregate: "average" },
      ] as const;
      const localGroups = createGridModel({ data: view, groups, columns });
      const localPivot = createPivotGridModel({ data: matrix });
      const group = { by: ["down"], aggregate } as const;
      const remoteGroups = createRemoteGridModel({ source, columns, query: { group } });
      const remotePivot = createRemotePivotModel({
        source,
        query: { pivot: { ...pivot, aggregate, totals: false } },
      });
      const grids = [localGroups, remoteGroups, localPivot, remotePivot];
      models.push(...grids, groups, matrix, view, source);
      for (const grid of grids) grid.setViewport(900, 400);
      await expect.poll(() => remotePivot.status.total).toBe(7);
      for (const [i, field] of ["date", "latest", "average"].entries()) {
        const sort = [{ field, order }];
        localGroups.setGroupSort(sort);
        remoteGroups.setQuery({ group: { ...group, sort } });
        for (const grid of [localPivot, remotePivot])
          grid.setSort([{ field: grid.columns[i + 1]!.id, order }]);
        await expect.poll(() => remoteGroups.row(0).kind).toBe("group");
        await expect.poll(() => remotePivot.row(0).kind).toBe("row");
        const values = field === "date" ? ["A", "E"] : ["A", "C", "E"];
        if (order === "descending") values.reverse();
        if (field === "date") values.push("C");
        for (const grid of grids) {
          const pivoted = grid === localPivot || grid === remotePivot;
          const missing = pivoted ? ["B", "D", "G", "F"] : ["B", "D", "F", "G"];
          expect(Array.from({ length: 7 }, (_, row) => grid.cellAt(row, 0).value)).toEqual([
            ...values,
            ...missing,
          ]);
          if (field === "date") expect(grid.cellAt(2, 1).state).toBe("several");
          expect(grid.cellAt(3, i + 1).state).toBe("missing");
          expect(grid.cellAt(6, i + 1).state).toBe(pivoted ? "absent" : "missing");
        }
      }
    },
  );

  it("writes an external source's out-of-range times as missing without a display", async () => {
    const data = table({ down: ["A", "B"], id: [1, 2] });
    const source = memorySource(data, {
      aggregates: [{ name: "date", kind: "time", reduce: () => null }],
    });
    const rows = source.rows.bind(source);
    source.rows = async (request, signal) => {
      const answer = await rows(request, signal);
      return { ...answer, columns: { ...answer.columns, date: Float64Array.of(Infinity, 9e15) } };
    };
    const model = createRemoteGridModel({
      source,
      columns: [{ field: "down" }, { field: "id", aggregate: "date" }],
      query: { group: { by: ["down"], aggregate: [{ aggregate: "date" }] } },
    });
    models.push(source, model);
    model.setViewport(500, 300);
    await expect.poll(() => model.status.total).toBe(2);
    for (const i of [0, 1])
      expect(model.cellAt(i, 1)).toMatchObject({ state: "missing", value: null, text: "" });
  });

  it("uses the default and declared several text for named numbers and times", async () => {
    const { data } = colours();
    const reduce = () => ({ several: true }) as const;
    const source = memorySource(data, {
      aggregates: [
        { name: "amount", kind: "number", reduce },
        { name: "latest", kind: "time", display: { several: "Many dates" }, reduce },
      ],
    });
    const aggregate = [{ aggregate: "amount" }, { aggregate: "latest" }];
    const model = createRemotePivotModel({ source, query: { pivot: { ...pivot, aggregate } } });
    models.push(source, model);
    model.setViewport(1000, 400);
    await expect.poll(() => model.status.total).toBe(4);
    for (const i of [1, 3, 5]) {
      for (const read of [
        (j: number) => model.cellAt(0, j),
        (j: number) => model.totalsRow!.cellAt(j),
      ]) {
        expect(read(i)).toMatchObject({
          state: "several",
          kind: "number",
          text: "Several values",
          value: null,
        });
        expect(read(i + 1)).toMatchObject({
          state: "several",
          kind: "time",
          text: "Many dates",
          value: null,
        });
      }
    }
  });

  it("writes a group's named category result and its total through the declared display", async () => {
    const { source } = colours(true);
    const model = createRemoteGridModel({
      source,
      columns: [{ field: "down" }, { field: "colour", aggregate: "shade" }],
      query: { group: { by: ["down"], aggregate, sort: [{ field: "shade" }] } },
      totals: aggregate,
    });
    models.push(model);
    model.setViewport(500, 300);
    await expect.poll(() => model.totalsRow?.state).toBe("loaded");
    expect([0, 1, 2, 3].map((i) => model.textAt(i, 1))).toEqual([
      "blue",
      "Crimson",
      "Mixed",
      "Unknown",
    ]);
    expect(model.cellAt(1, 1)).toMatchObject({ kind: "category", state: "value", value: "red" });
    expect(model.cellAt(2, 1)).toMatchObject({ state: "several", value: null });
    expect(model.cellAt(3, 1)).toMatchObject({ state: "missing", value: null });
    expect(model.totalsRow!.cellAt(1)).toMatchObject({ state: "several", text: "Mixed" });
    model.focusCell(2, "colour");
    expect(copy(model)).toBe("Mixed");
    const text = await (await exportGrid(model, { format: "tsv" })).text();
    expect(text).toContain("B (2)\tMixed");
    expect(text).toContain("Total\tMixed");
    const raw = await (await exportGrid(model, { format: "tsv", values: "raw" })).text();
    expect(raw).toContain("A\tred\r\nB\t\r\nC\t\r\nTotal\t\r\n");

    model.setQuery({ filter: ["==", ["field", "down"], "A"] });
    await expect.poll(() => model.totalsRow?.state).toBe("loaded");
    expect(model.totalsRow!.cellAt(1)).toMatchObject({
      kind: "category",
      state: "value",
      value: "red",
      text: "Crimson",
    });
    model.setQuery({ filter: ["==", ["field", "down"], "C"] });
    await expect.poll(() => model.totalsRow?.state).toBe("loaded");
    expect(model.totalsRow!.cellAt(1)).toMatchObject({
      kind: "category",
      state: "missing",
      value: null,
      text: "Unknown",
    });
  });
});
