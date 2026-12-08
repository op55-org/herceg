import { describe, expect, it } from "vitest";
import { count, sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { derive } from "../../src/data/derive.ts";
import { col } from "../../src/data/expr.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { rowTotals } from "../../src/data/totals.ts";
import { sumCases } from "../helpers/sums.ts";

const ops = { s: sum("v"), n: count(), finite: count("v") };

describe("sums of recorded values", () => {
  it.each(sumCases)(
    "$name across groups, totals, pivots, and derivations",
    ({ values, sum: expected }) => {
      const t = table({
        g: category(values.map(() => "g")),
        p: category(values.map(() => "p")),
        v: values,
      });
      const view = rowView(t);
      const groups = groupRows(view, { by: ["g", "p"], ops });
      const totals = rowTotals(view, { ops });
      const pivot = pivotRows(view, { rows: "g", pivot: "p", ops, totals: true });
      const aggregate = derive(t).aggregate({ ops }).table();
      const grouped = derive(t)
        .aggregate({ by: ["g"], ops })
        .table();
      const rolled = derive(t)
        .rolling({ size: Math.max(1, values.length), ops: { s: sum("v"), finite: count("v") } })
        .table();
      const finite = values.filter((v) => typeof v === "number" && Number.isFinite(v)).length;
      for (const result of [totals.table, aggregate]) {
        expect(result.numbers("s")[0]).toEqual(expected);
        expect(result.numbers("n")[0]).toBe(values.length);
        expect(result.numbers("finite")[0]).toBe(finite);
      }
      expect(groups.table.length).toBe(values.length ? 1 : 0);
      expect(grouped.length).toBe(values.length ? 1 : 0);
      expect(rolled.length).toBe(values.length);
      const snapshot = pivot.read();
      expect(snapshot.columnTotal(-1, "s")).toEqual(expected);
      expect(snapshot.columnTotal(-1, "n")).toBe(values.length);
      if (values.length) {
        for (const result of [groups.table, groups.tableOf("g"), grouped])
          expect(result.numbers("s")[0]).toEqual(expected);
        expect(rolled.numbers("s")[values.length - 1]).toEqual(expected);
        expect(rolled.numbers("finite")[values.length - 1]).toBe(finite);
        expect(snapshot.value(0, snapshot.indexOf("p"), "s")).toEqual(expected);
        expect(pivot.rowTable.numbers("s")[0]).toEqual(expected);
        expect(snapshot.columnTotal(snapshot.indexOf("p"), "s")).toEqual(expected);
      } else {
        expect(snapshot.values).toEqual([]);
        expect(pivot.table.length).toBe(0);
      }
      groups.dispose();
      totals.dispose();
      pivot.dispose();
      view.dispose();
    },
  );

  it("follows the first finite append and last finite eviction while missing rows remain", () => {
    const t = table({ g: ["g", "g"], p: ["p", "p"], v: [null, Number.NaN] }, { maxRows: 2 });
    const view = rowView(t);
    const groups = groupRows(view, { by: ["g"], ops });
    const totals = rowTotals(view, { ops });
    const pivot = pivotRows(view, { rows: "g", pivot: "p", ops, totals: true });
    const aggregate = derive(t).aggregate({ ops }).table();
    const rolled = derive(t)
      .rolling({ size: 2, ops: { s: sum("v"), finite: count("v") } })
      .table();
    const check = (expected: number) => {
      for (const result of [groups.table, totals.table, aggregate])
        expect(result.numbers("s")[0]).toEqual(expected);
      expect(rolled.numbers("s")[rolled.length - 1]).toEqual(expected);
      const snapshot = pivot.read();
      expect(snapshot.value(0, 0, "s")).toEqual(expected);
      expect(pivot.rowTable.numbers("s")[0]).toEqual(expected);
      expect(snapshot.columnTotal(0, "s")).toEqual(expected);
      expect(snapshot.columnTotal(-1, "s")).toEqual(expected);
    };
    check(Number.NaN);
    for (const [value, expected] of [
      [0, 0],
      [4, 4],
      [Number.NaN, 4],
      [Infinity, Number.NaN],
    ] as const) {
      t.append({ g: ["g"], p: ["p"], v: [value] });
      check(expected);
    }
    t.replace(0, { v: [0] });
    check(0);
    t.replace(0, { v: [Number.NaN] });
    check(Number.NaN);
    groups.dispose();
    totals.dispose();
    pivot.dispose();
    view.dispose();
  });

  it.each([1, 2, 3])("keeps empty rolling windows missing across refills, size %i", (size) => {
    const values = [null, 0, 3, -3, Number.NaN, Infinity, -Infinity, 2, null];
    const t = table({ g: values.flatMap(() => ["a", "b"]), v: values.flatMap((v) => [v, v]) });
    const rolled = derive(t)
      .rolling({ by: ["g"], size, ops: { s: sum("v"), finite: count("v") } })
      .table();
    for (let i = 0; i < values.length; i++) {
      const finite = values
        .slice(Math.max(0, i - size + 1), i + 1)
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      const want = finite.length ? finite.reduce((a, b) => a + b, 0) : Number.NaN;
      for (const row of [i * 2, i * 2 + 1]) expect(rolled.numbers("s")[row]).toEqual(want);
    }
    const missing = derive(t)
      .filter(col("v").isMissing())
      .rolling({ size, ops: { s: sum("v"), finite: count("v") } })
      .aggregate({ ops: { s: sum("s"), n: count("s") } })
      .table();
    expect(missing.numbers("s")[0]).toBeNaN();
    expect(missing.numbers("n")[0]).toBe(0);
  });
});
