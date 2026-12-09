import { describe, expect, it } from "vitest";
import { count, sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { rowTotals } from "../../src/data/totals.ts";
import type { GridTotalsLabel } from "../../src/grid/base.ts";
import type { PlacedColumn } from "../../src/grid/columns.ts";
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
      const ids = ["team-label"];
      const options = { column: ids, text: "Gesamt" };
      const model = make(options);
      try {
        ids.splice(0);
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

    it("updates a snapshotted membership list in displayed and exported order", async () => {
      const model = make();
      try {
        model.setViewport(600, 300);
        await expect.poll(() => model.totalsRow!.state).toBe("loaded");
        const row = model.totalsRow!;
        const version = row.version;
        const ids = ["team-label", "average", "sum", "absent"];
        const options = { column: ids, text: "Gesamt" };
        model.update({ totalsLabel: options });
        ids.splice(0);
        options.text = "Changed";
        expect(row.version).toBeGreaterThan(version);
        expect(row.name).toBe("Gesamt");
        expect(row.textAt(0)).toBe("Gesamt");
        model.moveColumn("team-label", "average");
        expect(row.label).toBe(0);
        expect(row.textAt(0)).toBe("Gesamt");
        expect(model.columnLayout[0]!.id).toBe("team-label");
        model.pinColumn("average", "left");
        expect(model.columnLayout[row.label]!.id).toBe("average");
        model.setColumnVisible("average", false);
        expect(model.columnLayout[row.label]!.id).toBe("team-label");
        for (const format of ["csv", "tsv"] as const) {
          const sep = format === "csv" ? "," : "\t";
          for (const subset of [
            ["sum", "average", "team-label"],
            ["team-label", "average"],
            ["sum"],
          ]) {
            const output = await (await exportGrid(model, { format, columns: subset })).text();
            expect(
              output
                .split("\r\n")
                .filter((line) => line !== "")
                .at(-1),
            ).toBe(
              (subset.length === 3
                ? ["7", "Gesamt", ""]
                : subset.length === 2
                  ? ["Gesamt", ""]
                  : ["7"]
              ).join(sep),
            );
          }
        }
        model.update({ totalsLabel: { column: [] } });
        expect(row.label).toBe(-1);
        expect(row.name).toBe("Total");
        model.update({ totalsLabel: { column: "absent" } });
        expect(row.label).toBe(-1);
        model.update({ totalsLabel: { column: ["sum", "absent"] } });
        expect(row.label).toBe(-1);
        model.update({ totalsLabel: undefined });
        expect(model.columnLayout[row.label]!.id).toBe("team-label");
        model.setColumns([{ field: "count", id: "sum", aggregate: "sum" }]);
        expect(row.label).toBe(-1);
      } finally {
        if ("dispose" in model) model.dispose();
      }
    });

    it("replaces the whole setting, preserves omissions, and rejects combined updates atomically", async () => {
      const model = make({ column: "team-label", text: "Gesamt" });
      try {
        model.setViewport(600, 300);
        await expect.poll(() => model.totalsRow!.state).toBe("loaded");
        const row = model.totalsRow!;
        const version = row.version;
        let notified = 0;
        const stop = model.subscribe(() => notified++);
        expect(() =>
          model.update({
            totalsLabel: { text: "Rejected" },
            encode: { fill: { field: "absent" } } as never,
          }),
        ).toThrow();
        expect(notified).toBe(0);
        expect(row.version).toBe(version);
        expect(row.label).toBe(1);
        expect(row.name).toBe("Gesamt");
        model.update({ totalsLabel: { text: "Next" } });
        expect(notified).toBe(1);
        expect(row.label).toBe(0);
        expect(row.textAt(0)).toBe("Next");
        model.update({ fields: undefined });
        expect(row.name).toBe("Next");
        model.update({ totalsLabel: { column: "team-label" } });
        expect(row.name).toBe("Total");
        expect(row.textAt(1)).toBe("Total");
        stop();
      } finally {
        if ("dispose" in model) model.dispose();
      }
    });

    it("keeps the label settings captured by an export across a later update", async () => {
      const model = make({ column: ["team-label"], text: "Captured" });
      try {
        const exporting = exportGrid(model, { columns: ["sum", "team-label"] });
        model.update({ totalsLabel: { column: null, text: "Later" } });
        const output = await (await exporting).text();
        expect(output.trimEnd().split("\r\n").at(-1)).toBe("7,Captured");
        expect(model.totalsRow!.name).toBe("Later");
      } finally {
        if ("dispose" in model) model.dispose();
      }
    });

    it("enables totals and their label atomically, and rejects invalid totals without changing either", async () => {
      const model = make();
      try {
        const totals =
          "totals" in model ? model.totals : [{ op: "sum", field: "count", as: "sum" }];
        model.update({ totals: null });
        let notified = 0;
        const stop = model.subscribe(() => notified++);
        model.update({
          totals: totals as never,
          totalsLabel: { column: ["team-label"], text: "Together" },
        });
        expect(notified).toBe(1);
        stop();
        await expect.poll(() => model.totalsRow!.state).toBe("loaded");
        const row = model.totalsRow!;
        const version = row.version;
        const unlisten = model.subscribe(() => notified++);
        expect(() =>
          model.update({ totals: {} as never, totalsLabel: { text: "Rejected" } }),
        ).toThrow();
        unlisten();
        expect(notified).toBe(1);
        expect(model.totalsRow).toBe(row);
        expect(row.version).toBe(version);
        expect(row.name).toBe("Together");
        expect(row.textAt(1)).toBe("Together");
        expect(row.textAt(2)).toBe("7");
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
  it("does not label a column whose aggregate belongs only to groups", async () => {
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
    model.moveColumn("label", "team");
    for (const totalsLabel of [undefined, { column: ["label", "team"] }]) {
      model.update({ totalsLabel });
      expect(model.totalsRow!.label).toBe(1);
      expect(model.totalsRow!.textAt(1)).toBe("Total");
      const output = await (await exportGrid(model, { columns: ["label", "team"] })).text();
      expect(output.trimEnd().split("\r\n").at(-1)).toBe(",Total");
    }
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
      model.setColumnVisible("team", true);
      model.update({ totalsLabel: { column: ["absent", "team"], text: "Next" } });
      expect(row.label).toBe(0);
      expect(row.textAt(0)).toBe("Next");
      expect(row.name).toBe("Next");
    });
  }
});

it("keeps remote blocks, query, selection, scroll and pending totals on a label-only update", async () => {
  const t = table({
    team: category(Array.from({ length: 100 }, (_, i) => `T${i}`)),
    n: Array.from({ length: 100 }, (_, i) => i),
  });
  const memory = memorySource(t, { key: "n" });
  let rows = 0;
  let totals = 0;
  let release = () => {};
  let pending: AbortSignal | undefined;
  const model = createRemoteGridModel({
    source: {
      schema: memory.schema,
      rows: (request, signal) => {
        rows++;
        return memory.rows(request, signal);
      },
      totals: (request, signal) => {
        totals++;
        pending = signal;
        return new Promise((resolve, reject) => {
          release = () => memory.totals(request, signal).then(resolve, reject);
        });
      },
    },
    totals: [{ op: "sum", field: "n", as: "sum" }],
    columns: [{ field: "team" }, { field: "n", aggregate: "sum" }],
    settleDelay: 0,
    locale: "en-US",
  });
  try {
    model.setSort([{ field: "n", order: "descending" }]);
    model.setViewport(200, 80);
    await expect.poll(() => model.textAt(0, 1)).toBe("99");
    await expect.poll(() => totals).toBeGreaterThan(0);
    model.select(0);
    model.scrollTo({ top: 28, left: 20 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const before = {
      rows,
      totals,
      query: model.query,
      sort: model.sort,
      top: model.top,
      left: model.left,
      ref: model.row(0).ref,
    };
    const row = model.totalsRow!;
    const version = row.version;
    let notified = 0;
    const stop = model.subscribe(() => notified++);
    expect(() =>
      model.update({
        totalsLabel: { text: "Rejected" },
        totals: [{ op: "sum", field: "absent", as: "sum" }] as never,
      }),
    ).toThrow();
    expect(notified).toBe(0);
    expect(row.name).toBe("Total");
    expect(pending!.aborted).toBe(false);
    model.update({ totalsLabel: { column: ["team"], text: "Gesamt" } });
    expect(notified).toBe(1);
    stop();
    expect(row.version).toBeGreaterThan(version);
    expect(row.name).toBe("Gesamt");
    expect(row.state).toBe("loading");
    expect(pending!.aborted).toBe(false);
    expect(model.query).toBe(before.query);
    expect(model.sort).toEqual(before.sort);
    expect(model.selectionState(0)).toBe("all");
    expect(model.top).toBe(before.top);
    expect(model.left).toBe(before.left);
    expect(model.row(0).ref).toEqual(before.ref);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect({ rows, totals }).toEqual({ rows: before.rows, totals: before.totals });
    release();
    await expect.poll(() => row.state).toBe("loaded");
    expect(row.textAt(0)).toBe("Gesamt");
    expect(row.textAt(1)).toBe("4,950");
    model.update({ totals: null });
    model.update({ totalsLabel: { column: ["team"], text: "Later" } });
    expect(model.totalsRow).toBeNull();
    model.update({ totals: [{ op: "sum", field: "n", as: "sum" }] });
    expect(model.totalsRow!.textAt(0)).toBe("Later");
  } finally {
    model.dispose();
  }
});

describe("pivot totals word", () => {
  for (const several of [false, true]) {
    for (const row of [false, true]) {
      for (const columns of [false, true]) {
        it(`names ${several ? "grouped" : "single"} total headings (row ${row}, columns ${columns})`, async () => {
          const pivot = pivotRows(rowView(data()), {
            rows: "team",
            pivot: "average",
            ops: several ? { sum: sum("count"), n: count() } : { sum: sum("count") },
            totals: row && columns ? true : { row, columns },
          });
          const model = createPivotGridModel({
            data: pivot,
            totalsLabel: { text: "Gesamt" },
            aggregates: { sum: { title: "Sum" }, n: { title: "Count" } },
          });
          const ids = model.columnLayout.map((one) => one.id);
          const totalIds = ids.slice(-(several ? 2 : 1));
          const layout = () => model.columnLayout as readonly PlacedColumn[];
          const check = async (word: string, label: string | null) => {
            const titles = ids.map((id) => model.columnTitle(id));
            if (columns) {
              expect(titles.slice(-totalIds.length)).toEqual(
                several ? [`${word}, Sum`, `${word}, Count`] : [word],
              );
              expect(
                layout()
                  .slice(-totalIds.length)
                  .map((one) => one.title),
              ).toEqual(several ? ["Sum", "Count"] : [word]);
              expect(
                layout()
                  .slice(-totalIds.length)
                  .map((one) => one.headings.map((h) => h.title)),
              ).toEqual(several ? [[word], [word]] : [[]]);
            } else {
              expect(titles.join(" | ")).not.toContain(word);
            }
            expect(model.totalsRow === null).toBe(!row);
            if (row) {
              expect(model.totalsRow!.name).toBe(word);
              expect(model.totalsRow!.textAt(0)).toBe(label ?? "");
              if (columns)
                expect(model.totalsRow!.textAt(ids.length - (several ? 2 : 1))).toBe("7");
            }
            const csv = await (await exportGrid(model)).text();
            expect(csv.split("\r\n")[0]).toBe(
              titles.map((title) => (title.includes(",") ? `"${title}"` : title)).join(","),
            );
            expect(model.columnLayout.map((one) => one.id)).toEqual(ids);
          };
          await check("Gesamt", "Gesamt");
          const headingIds = layout().map((one) => one.headings.map((h) => h.id));
          model.resizeColumn(ids[1]!, 175);
          model.focusCell(0, ids[1]!);
          model.setSort([{ field: ids[1]!, order: "descending" }]);
          model.select(0);
          const sort = model.sort;
          const selection = model.selectionStore.get(model.channel);
          model.update({ totalsLabel: { text: "Ensemble" } });
          await check("Ensemble", "Ensemble");
          expect(model.columnLayout[1]!.width).toBe(175);
          expect(model.focus?.column).toBe(ids[1]);
          expect(model.sort).toEqual(sort);
          expect(model.selectionStore.get(model.channel)).toBe(selection);
          expect(layout().map((one) => one.headings.map((h) => h.id))).toEqual(headingIds);
          expect(() =>
            model.update({
              totalsLabel: { text: "Rejected" },
              fields: [{ match: "count", format: { maximumFractionDigits: -1 } }] as never,
            }),
          ).toThrow();
          await check("Ensemble", "Ensemble");
          model.update({ totalsLabel: { text: "Gesamt", column: null } });
          await check("Gesamt", null);
          model.update({ totalsLabel: { text: "" } });
          await check("Total", "");
          model.update({ totalsLabel: undefined });
          await check("Total", "Total");
        });
      }
    }
  }
});

it("captures both pivot export headings and footer before a totals word update", async () => {
  const model = createPivotGridModel({
    data: pivotRows(rowView(data()), {
      rows: "team",
      pivot: "average",
      ops: { sum: sum("count"), n: count() },
      totals: true,
    }),
    totalsLabel: { text: "Gesamt" },
  });
  const exporting = exportGrid(model);
  model.update({ totalsLabel: { text: "Next" } });
  const output = await (await exporting).text();
  expect(output.split("\r\n")[0]).toContain('"Gesamt, sum","Gesamt, n"');
  expect(output.split("\r\n").filter(Boolean).at(-1)).toMatch(/^Gesamt,/);
  expect(model.totalsRow!.name).toBe("Next");
  expect(model.columnTitle(model.columnLayout.at(-1)!.id)).toBe("Next, n");
});
