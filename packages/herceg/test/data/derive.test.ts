// Portable expressions and derived tables: each transform, incremental
// following of the source, and derived tables in specs.
import { describe, expect, it, vi } from "vitest";
import {
  count,
  distinct,
  first,
  last,
  max,
  mean,
  median,
  min,
  q1,
  q3,
  stdev,
  sum,
  variance,
} from "../../src/data/aggregations.ts";
import { category, encodedCategory, time } from "../../src/data/column.ts";
import { derive, deriveTable } from "../../src/data/derive.ts";
import { col, when } from "../../src/data/expr.ts";
import { compileExpression, type Expression } from "../../src/data/expression.ts";
import { groupRows } from "../../src/data/groups.ts";
import { lineageOf, sourceOf } from "../../src/data/lineage.ts";
import { orderedTable } from "../../src/data/ordered.ts";
import { quantile } from "../../src/data/quantile.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectWhere } from "../../src/data/selection.ts";
import { type Schema, Table, type TableChange, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { ChartModel } from "../../src/model/model.ts";
import type { RectGeometry } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec, TransformSpec } from "../../src/spec/spec.ts";

/** A field's values, missing ones as null. */
const values = <S extends Schema>(t: Table<S>, field: string) =>
  Array.from({ length: t.length }, (_, i) => (t as unknown as Table).value(field, i));

const readings = table({
  site: ["n", "s", "n", "s", "n", "e"],
  temp: [10, 20, Number.NaN, 30, 14, -5],
  hour: [0, 0, 1, 1, 2, 2],
});

describe("expressions", () => {
  const evaluate = (e: Expression, t: Table = readings as unknown as Table) => {
    const compiled = compileExpression(e, t);
    return Array.from({ length: t.length }, (_, i) => compiled.at(i));
  };

  it("compares, combines, and computes", () => {
    expect(evaluate(col("temp").gt(12).toJSON())).toEqual([false, true, false, true, true, false]);
    expect(evaluate(col("site").eq("n").and(col("temp").lt(12)).toJSON())).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(evaluate(col("temp").mul(1.8).add(32).toJSON())[0]).toBeCloseTo(50);
    expect(evaluate(["abs", ["field", "temp"]])[5]).toBe(5);
    expect(evaluate(["max", ["field", "temp"], 12])[0]).toBe(12);
    expect(evaluate(col("site").isIn("e", "s").toJSON())).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
    expect(evaluate(when(col("temp").ge(15), "warm", "cool").toJSON())).toEqual([
      "cool",
      "warm",
      "cool",
      "warm",
      "cool",
      "cool",
    ]);
  });

  it("treats missing values as missing", () => {
    // NaN compares false, except as unequal, and is found by isMissing.
    expect(evaluate(col("temp").gt(0).toJSON())[2]).toBe(false);
    expect(evaluate(col("temp").ne(1).toJSON())[2]).toBe(true);
    expect(evaluate(col("temp").isMissing().toJSON())).toEqual([
      false,
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(evaluate(["==", ["field", "temp"], null])[2]).toBe(true);
    const sparse = table({ k: category(["a", null]) }) as unknown as Table;
    expect(evaluate(col("k").isMissing().toJSON(), sparse)).toEqual([false, true]);
    // A category value no row holds matches nothing.
    expect(evaluate(col("site").eq("west").toJSON())).toEqual(Array(6).fill(false));
  });

  it("compare numbers either way round, missing ones false except as unequal", () => {
    const t = table({ a: [1, 2, Number.NaN, 3, Number.NaN], b: [2, 2, 1, Number.NaN, Number.NaN] });
    const at = (row: number, field: "a" | "b") => t.value(field, row) as number | null;
    const operators = {
      "==": (x: number, y: number) => x === y,
      "!=": (x: number, y: number) => x !== y,
      "<": (x: number, y: number) => x < y,
      "<=": (x: number, y: number) => x <= y,
      ">": (x: number, y: number) => x > y,
      ">=": (x: number, y: number) => x >= y,
    };
    const expected = (op: keyof typeof operators, x: number | null, y: number | null) =>
      x === null || y === null ? op === "!=" : operators[op](x, y);
    for (const op of Object.keys(operators) as (keyof typeof operators)[]) {
      const rows = [0, 1, 2, 3, 4];
      const field = (name: string): Expression => ["field", name];
      expect(evaluate([op, field("a"), 2], t as never)).toEqual(
        rows.map((row) => expected(op, at(row, "a"), 2)),
      );
      expect(evaluate([op, 2, field("a")], t as never)).toEqual(
        rows.map((row) => expected(op, 2, at(row, "a"))),
      );
      expect(evaluate([op, field("a"), field("b")], t as never)).toEqual(
        rows.map((row) => expected(op, at(row, "a"), at(row, "b"))),
      );
      expect(evaluate([op, ["+", field("a"), 1], ["*", field("b"), 1]], t as never)).toEqual(
        rows.map((row) => {
          const [x, y] = [at(row, "a"), at(row, "b")];
          return expected(op, x === null ? null : x + 1, y);
        }),
      );
    }
  });

  it("match categories by code, and combine any number of tests", () => {
    const t = table({ k: category(["a", null, "b", "c", "a"]), v: [1, 2, 3, 4, 5] });
    const tested = (e: Expression) => evaluate(e, t as never);
    expect(tested(col("k").isIn("a", "zzz").toJSON())).toEqual([true, false, false, false, true]);
    expect(tested(col("k").isIn("c", null).toJSON())).toEqual([false, true, false, true, false]);
    const [low, odd, notB] = [col("v").lt(5), col("v").ne(2).and(col("v").ne(4)), col("k").ne("b")];
    expect(tested(low.and(odd).toJSON())).toEqual([true, false, true, false, false]);
    expect(tested(low.and(odd).and(notB).toJSON())).toEqual([true, false, false, false, false]);
    expect(tested(["or", low.toJSON(), odd.toJSON(), notB.toJSON()])).toEqual(Array(5).fill(true));
    expect(tested(["or", col("v").gt(4).toJSON(), col("k").eq("b").toJSON()])).toEqual([
      false,
      false,
      true,
      false,
      true,
    ]);
    expect(tested(["-", ["field", "v"], 1])).toEqual([0, 1, 2, 3, 4]);
    expect(tested(["/", ["field", "v"], 2])).toEqual([0.5, 1, 1.5, 2, 2.5]);
    expect(tested(["%", ["field", "v"], 2])).toEqual([1, 0, 1, 0, 1]);
  });

  it("give booleans from and and or, false where an operand is missing", () => {
    const missing: Expression = ["if", false, true, null];
    const t = table({ v: [1] }) as unknown as Table;
    for (const e of [
      ["and", missing, true],
      ["and", true, missing],
      ["or", false, missing],
      ["or", missing, false],
    ] as Expression[]) {
      expect(evaluate(e, t)).toEqual([false]);
      expect(evaluate(["missing", e], t)).toEqual([false]);
    }
    expect(evaluate(["or", missing, true], t)).toEqual([true]);
  });

  it("compare times, signed zeros, and infinities as numbers", () => {
    const start = Date.UTC(2026, 0, 1);
    const t = table({
      at: time([start, start + 1000, Number.NaN]),
      v: [-0, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
    }) as unknown as Table;
    expect(evaluate([">=", ["field", "at"], start + 1], t)).toEqual([false, true, false]);
    expect(evaluate(["<", start + 1, ["field", "at"]], t)).toEqual([false, true, false]);
    expect(evaluate(["==", ["field", "v"], 0], t)).toEqual([true, false, false]);
    expect(evaluate([">", ["field", "v"], 1e308], t)).toEqual([false, true, false]);
    expect(evaluate(["<", ["field", "v"], -1e308], t)).toEqual([false, false, true]);
  });

  it("name the calendar bucket holding a time on a zone's clock", () => {
    const t = table({
      placed: time([
        Date.parse("2025-01-31T23:00Z"),
        Date.parse("2025-02-01T03:00Z"), // 22:00 on 31 January in New York
        Number.NaN,
        Date.parse("2025-11-02T06:30Z"), // 01:30 EST, the second 01:30
      ]),
    }) as unknown as Table;
    const month = col("placed").bucket("month", { timeZone: "America/New_York" });
    expect(month.toJSON()).toEqual([
      "bucket",
      ["field", "placed"],
      "month",
      "America/New_York",
      "mon",
    ]);
    expect(evaluate(month.toJSON(), t)).toEqual([
      Date.parse("2025-01-01T05:00Z"),
      Date.parse("2025-01-01T05:00Z"),
      Number.NaN,
      Date.parse("2025-11-01T04:00Z"),
    ]);
    expect(evaluate(col("placed").bucket("month").toJSON(), t).slice(0, 2)).toEqual([
      Date.parse("2025-01-01T00:00Z"),
      Date.parse("2025-02-01T00:00Z"),
    ]);
    // The repeated hour is one bucket, keyed at 01:00 EDT.
    const hour = col("placed").bucket("hour", { timeZone: "America/New_York" });
    expect(evaluate(hour.eq(Date.parse("2025-11-02T05:00Z")).toJSON(), t)).toEqual([
      false,
      false,
      false,
      true,
    ]);
    expect(evaluate(hour.isMissing().toJSON(), t)).toEqual([false, false, true, false]);
    const bad = (unit: unknown, zone: unknown, weekStart: unknown) => () =>
      compileExpression(["bucket", ["field", "placed"], unit, zone, weekStart] as never, t);
    expect(bad("days", "UTC", "mon")).toThrow(
      /"bucket": expected a unit, "year", .*"minute"; received "days"/,
    );
    for (const zone of ["local", "+05:00", "Mars/Olympus", 3])
      expect(bad("day", zone, "mon")).toThrow(/"bucket": expected "UTC" or an IANA time zone/);
    expect(bad("week", "UTC", "monday")).toThrow(/"bucket": expected a week start, "sun", /);
    expect(() => compileExpression(["bucket", ["field", "placed"], "day"] as never, t)).toThrow(
      /"bucket": expected 4 operands; received 2/,
    );
    expect(() =>
      compileExpression(["bucket", "2025-01-01", "day", "UTC", "mon"] as never, t),
    ).toThrow(/"bucket": expected number operands; received string/);
  });

  it("names what is wrong", () => {
    const t = readings as unknown as Table;
    expect(() => compileExpression(["field", "wind"], t)).toThrow(
      /expression: no field "wind".*"site"/,
    );
    expect(() => compileExpression([">", ["field", "site"], 3], t)).toThrow(
      /">": compares string with number; give both sides one type/,
    );
    expect(() => compileExpression(["and", ["field", "temp"]], t)).toThrow(
      /"and": expected boolean operands; received number/,
    );
    expect(() => compileExpression(["sqrt"], t)).toThrow(/"sqrt": expected 1 operand; received 0/);
    expect(() => compileExpression(when(true, "a", 1).toJSON(), t)).toThrow(
      /"if": branches give string and number/,
    );
    expect(() => compileExpression(["frobnicate", 1] as never, t)).toThrow(
      /expression: no operator "frobnicate"/,
    );
  });
});

describe("transforms", () => {
  it("numbers calculated labels as they first appear, missing ones none, recalculated too", () => {
    const t = table({ v: [5, 1, 5, 9, 1] });
    const label = when(col("v").gt(8), null, when(col("v").gt(4), "high", "low"));
    const labelled = derive(t).calculate("label", label).table();
    const read = () => {
      const { codes, dictionary } = labelled.categories("label");
      return [[...codes].slice(0, labelled.length), [...dictionary]];
    };
    expect(read()).toEqual([
      [0, 1, 0, -1, 1],
      ["high", "low"],
    ]);
    t.reset({ v: [1, 9, 5] });
    expect(read()).toEqual([
      [0, -1, 1],
      ["low", "high"],
    ]);
  });

  it("filters and calculates", () => {
    const warm = derive(readings)
      .filter(col("temp").gt(12))
      .calculate("f", col("temp").mul(1.8).add(32))
      .calculate("label", when(col("temp").ge(25), "hot", "warm"))
      .table();
    expect(values(warm, "temp")).toEqual([20, 30, 14]);
    expect(values(warm, "f")).toEqual([68, 86, 57.2].map((v) => expect.closeTo(v, 9)));
    expect(warm.kind("label")).toBe("category");
    expect(values(warm, "label")).toEqual(["warm", "hot", "warm"]);
  });

  it("bins numbers and times by step, count, start, and edges", () => {
    const t = table({
      v: [0.1, 0.25, 0.3, 0.95, Number.NaN],
      at: time([0, 59_999, 60_000, 125_000, 180_000]),
    });
    expect(
      values(
        derive(t)
          .bin("v", { bins: { step: 0.1 } })
          .table(),
        "v",
      ),
    ).toEqual([0.1, 0.2, 0.3, 0.9, null]);
    expect(
      values(
        derive(t)
          .bin("v", { bins: { step: 0.5, start: -0.25 }, as: "b" })
          .table(),
        "b",
      ),
    ).toEqual([-0.25, 0.25, 0.25, 0.75, null]);
    // About 10 round bins over the extent by default.
    expect(values(derive(t).bin("v").table(), "v")).toEqual([0.1, 0.2, 0.3, 0.9, null]);
    const minutes = derive(t)
      .bin("at", { bins: { step: 60_000 } })
      .table();
    expect(minutes.kind("at")).toBe("time");
    expect(values(minutes, "at")).toEqual([0, 0, 60_000, 120_000, 180_000]);
    // Edges as histograms take them, the last bin holding its right edge;
    // values outside them, or below an explicit start, are in no bin.
    const edges = derive(t)
      .bin("v", { bins: [0, 0.25, 1], end: "to" })
      .table();
    expect(values(edges, "v")).toEqual([0, 0.25, 0.25, 0.25, null]);
    expect(values(edges, "to")).toEqual([0.25, 1, 1, 1, null]);
    const narrow = derive(t)
      .bin("v", { bins: [0.2, 0.3], as: "b", end: "e" })
      .table();
    expect(values(narrow, "b")).toEqual([null, 0.2, 0.2, null, null]);
    expect(values(narrow, "v")).toEqual([0.1, 0.25, 0.3, 0.95, null]);
    const started = derive(t)
      .bin("v", { bins: { step: 0.5, start: 0.2 }, end: "to" })
      .table();
    expect(values(started, "v")).toEqual([null, 0.2, 0.2, 0.7, null]);
    expect(values(started, "to")).toEqual([null, 0.7, 0.7, 1.2, null]);
  });

  it("bins with the edges a histogram of the values has", () => {
    const t = table({ v: Float64Array.from({ length: 200 }, (_, i) => Math.sin(i) * 37 + 50) });
    const binned = derive(t).bin("v", { bins: 12, end: "to" }).table();
    const starts = new Set(values(binned, "v"));
    // Round edges covering every value: none is left out.
    expect(values(binned, "v").every((v) => v !== null)).toBe(true);
    expect([...starts].every((v) => Number.isInteger((v as number) / 5))).toBe(true);
  });

  it("aggregates groups with every operation", () => {
    const t = table({
      g: ["a", "a", "b", "a", "b", "b"],
      v: [1, 2, 10, 4, 20, Number.NaN],
    });
    const result = derive(t)
      .aggregate({
        by: ["g"],
        ops: {
          n: count(),
          values: count("v"),
          sum: sum("v"),
          mean: mean("v"),
          median: median("v"),
          min: min("v"),
          max: max("v"),
          q1: q1("v"),
          q3: q3("v"),
          sd: stdev("v"),
          var: variance("v"),
          distinct: distinct("v"),
          first: first("v"),
          last: last("v"),
        },
      })
      .table();
    expect(values(result, "g")).toEqual(["a", "b"]);
    const row = (i: number) =>
      Object.fromEntries(result.fields().map((f) => [f, result.value(f, i)]));
    expect(row(0)).toMatchObject({
      n: 3,
      sum: 7,
      median: 2,
      min: 1,
      max: 4,
      distinct: 3,
      first: 1,
      last: 4,
    });
    expect(row(0).mean).toBeCloseTo(7 / 3);
    expect(row(0).q1).toBeCloseTo(1.5);
    expect(row(0).q3).toBeCloseTo(3);
    expect(row(0).var).toBeCloseTo(7 / 3);
    expect(row(0).sd).toBeCloseTo(Math.sqrt(7 / 3));
    // Missing values are left out of every operation but count without a field.
    expect(row(1)).toMatchObject({
      n: 3,
      values: 2,
      sum: 30,
      mean: 15,
      min: 10,
      max: 20,
      last: null,
    });
    // Without groups, one row; with several fields, one per combination.
    expect(
      values(
        derive(t)
          .aggregate({ ops: { n: count() } })
          .table(),
        "n",
      ),
    ).toEqual([6]);
    const pairs = table({ a: ["x", "x", "y"], b: [1, 2, 1], v: [1, 1, 1] });
    expect(
      derive(pairs)
        .aggregate({ by: ["a", "b"], ops: { n: count() } })
        .table().length,
    ).toBe(3);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    // An operation named as a grouping field replaces it.
    const counted = derive(t)
      .aggregate({ by: ["g"], ops: { g: count() } })
      .table();
    expect(values(counted, "g")).toEqual([3, 3]);
  });

  it("gives a zero result as 0, not -0, whatever order rows come in", () => {
    const signed = table({ v: [-0, 0, -0] });
    const rolled = (["sum", "mean", "min", "max"] as const).map((op) => ({
      op,
      field: "v",
      as: op,
    }));
    const placed = (["median", "q1", "q3"] as const).map((op) => ({ op, field: "v", as: op }));
    const read = (derived: Table) => derived.fields().map((f) => Array.from(derived.numbers(f)));
    const source = signed as unknown as Table;
    const aggregate = [...rolled, ...placed];
    expect(read(deriveTable(source, [{ aggregate }]))).toEqual(aggregate.map(() => [0]));
    const windows = read(deriveTable(source, [{ rolling: rolled, size: 2 }]));
    expect(windows.slice(1)).toEqual(rolled.map(() => [0, 0, 0]));
  });

  it("rolls trailing windows within groups", () => {
    const t = table({
      g: ["a", "b", "a", "a", "b", "a"],
      v: [1, 10, 3, Number.NaN, 20, 8],
    });
    const rolled = derive(t)
      .rolling({
        size: 2,
        by: ["g"],
        ops: {
          avg: { op: "mean", field: "v" },
          lo: { op: "min", field: "v" },
          hi: { op: "max", field: "v" },
          n: { op: "count", field: "v" },
        },
      })
      .table();
    // Group a: 1, 3, NaN, 8 → windows {1}, {1,3}, {3,NaN}, {NaN,8}.
    expect(values(rolled, "avg")).toEqual([1, 10, 2, 3, 15, 8]);
    expect(values(rolled, "lo")).toEqual([1, 10, 1, 3, 10, 8]);
    expect(values(rolled, "hi")).toEqual([1, 10, 3, 3, 20, 8]);
    expect(values(rolled, "n")).toEqual([1, 1, 2, 1, 2, 1]);
    // Long windows keep minimum and maximum exact.
    const walk = table({ v: [5, 1, 4, 2, 8, 0, 7] });
    const lows = derive(walk)
      .rolling({ size: 3, ops: { lo: { op: "min", field: "v" } } })
      .table();
    expect(values(lows, "lo")).toEqual([5, 1, 1, 1, 2, 0, 0]);
  });

  it("follows appends and drops through rolling windows as computing every row does, naming the rows changed", () => {
    const source = table({ v: Float64Array.from({ length: 40 }, (_, i) => 1 / (i + 1)) });
    const steps = () =>
      derive(source)
        .rolling({ size: 4, ops: { m: { op: "mean", field: "v" } } })
        .calculate("gap", col("v").sub(col("m")))
        .rolling({ size: 3, ops: { sd: { op: "stdev", field: "gap" } } })
        .table();
    const rolled = steps();
    const heard: TableChange[] = [];
    rolled.subscribe((change) => heard.push(change));
    for (let i = 0; i < 5; i++)
      source.transaction(() => {
        source.append({ v: [1 / 3 + i] });
        source.dropFirst(i);
      });
    const whole = steps();
    for (const field of ["m", "gap", "sd"] as const)
      expect(rolled.numbers(field)).toEqual(whole.numbers(field));
    // Rows whose windows lost dropped rows: 3 and 2 of the two windows.
    expect(heard.slice(0, 2)).toEqual([
      { dropped: 0, appended: 1, updated: null, fields: [], reset: false },
      {
        dropped: 1,
        appended: 1,
        updated: { start: 0, end: 5 },
        fields: ["m", "gap", "sd"],
        reset: false,
      },
    ]);
  });

  it("rolls windows to the same digits in one pipeline, through tables made on the way, and following", () => {
    const source = table({ v: [0, 0, 0, 4, 3, 1e20, -1e20, 1] }, { maxRows: 8 });
    const window = { size: 3, ops: { s: { op: "sum", field: "v" } } } as const;
    const again = { size: 2, ops: { t: { op: "mean", field: "s" } } } as const;
    const some = col("s").ne(5);
    const made = derive(source).rolling(window).table();
    const ways = () => [
      derive(source).rolling(window).rolling(again).filter(some).table(),
      derive(derive(source).rolling(window).table()).rolling(again).filter(some).table(),
      derive(derive(made).rolling(again).table()).filter(some).table(),
    ];
    const followed = ways();
    source.append({ v: [7, 0.1] });
    source.append({ v: [0.7] });
    const [first, ...others] = [...followed, ...ways()].map((t) => values(t as never, "t"));
    for (const other of others) expect(other).toEqual(first);
  });

  it("adds whole numbers up exactly in every window, and values whose sum overflows by their mean", () => {
    const v = [0, 0, 0, 4, 3, 7, 11];
    const sums = (values: number[]) =>
      derive(table({ v: values })).rolling({ size: 3, ops: { s: { op: "sum", field: "v" } } });
    for (let from = 0; from < 3; from++)
      expect(values(sums(v.slice(from)).table(), "s").slice(-4)).toEqual([4, 7, 14, 21]);
    const [, , huge] = values(sums([9e307, 9e307, -8e307]).table(), "s");
    expect(Number(huge) / 1e308).toBeCloseTo(1);
  });

  it("keeps labels in the source's order as rows it dropped in turns renumber them", () => {
    const labels = Array.from({ length: 73 }, (_, i) => String(i));
    const codes = Int32Array.from([0, 1, 2, 3, 4, 5]);
    const source = table(
      { v: [1, 2, 3, 4, 5, 6], k: encodedCategory(codes, labels) },
      { maxRows: 6 },
    );
    const rolled = derive(source)
      .rolling({ size: 2, ops: { s: { op: "sum", field: "v" } } })
      .table();
    source.transaction(() => {
      source.append({ v: [7], k: ["0"] });
      source.append({ v: [8], k: ["1"] });
    });
    expect(values(rolled, "s")).toEqual([3, 7, 9, 11, 13, 15]);
    expect(rolled.categories("k").dictionary).toEqual(source.categories("k").dictionary);
  });

  it("reads a change once when made inside the transaction that makes it", () => {
    const source = table({ v: [1, 2, 3, 4, 5, 6] }, { maxRows: 6 });
    const rolled: Table[] = [];
    source.transaction(() => {
      source.append({ v: [7] });
      const { m } = { m: { op: "mean", field: "v" } } as const;
      rolled.push(derive(source).rolling({ size: 2, ops: { m } }).table() as never);
    });
    expect(values(rolled[0]!, "v")).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it("computes the rows an edit reaches alone, unless a filter takes other rows", () => {
    const source = table({ v: Float64Array.from({ length: 30 }, (_, i) => i) });
    const kept = derive(source).filter(col("v").gt(4)).calculate("w", col("v").mul(2)).table();
    const rolled = derive(source)
      .rolling({ size: 3, ops: { m: { op: "mean", field: "v" } } })
      .table();
    const heard: string[] = [];
    for (const [name, t] of Object.entries({ kept, rolled }))
      (t as unknown as Table).subscribe(({ reset, updated }) =>
        heard.push(`${name} ${reset ? "anew" : `${updated!.start}-${updated!.end}`}`),
      );
    source.set("v", 10, 49);
    expect([kept.value("w", 5), rolled.value("m", 12)]).toEqual([98, 24]);
    source.set("v", 10, 0);
    expect(kept.length).toBe(24);
    source.replace(3, { v: [9, 9] });
    expect(values(kept, "v").slice(0, 3)).toEqual([9, 9, 5]);
    expect(heard).toEqual([
      "kept 5-6",
      "rolled 10-13",
      "kept anew",
      "rolled 10-13",
      "kept anew",
      "rolled 3-7",
    ]);
  });

  it("keeps labels apart from the source's, which grow and are forgotten on their own", () => {
    const labels = (name: string, n: number) => Array.from({ length: n }, (_, i) => name + i);
    const source = table({ k: labels("a", 100), v: Float64Array.from({ length: 100 }, () => 1) });
    const kept = derive(source).filter(col("v").gt(0)).table();
    const sorted = derive(source).sort("k").table();
    kept.append({ k: ["own"], v: [1] });
    expect(source.categories("k").dictionary).toHaveLength(100);
    source.append({ k: ["next"], v: [2] });
    expect(kept.categories("k").dictionary.slice(100)).toEqual(["own", "next"]);
    // The source forgets every label but the last two; tables made of it keep theirs.
    source.replace(100, { k: ["edited"] });
    const before = values(kept, "k");
    source.dropFirst(99);
    expect(source.categories("k").dictionary).toEqual(["a99", "edited"]);
    expect(values(kept, "k")).toEqual(before.slice(-2));
    expect(values(sorted, "k")).toEqual(["a99", "edited"]);
  });

  it("sorts stably, missing values last", () => {
    const t = table({ k: category(["b", null, "a", "b"]), v: [2, 1, Number.NaN, 0] });
    expect(values(derive(t).sort("v").table(), "v")).toEqual([0, 1, 2, null]);
    expect(values(derive(t).sort("v", "descending").table(), "v")).toEqual([2, 1, 0, null]);
    expect(values(derive(t).sort("k").table(), "v")).toEqual([null, 2, 0, 1]);
  });

  it("names the step that fails", () => {
    expect(() =>
      derive(readings).filter(col("temp").gt(0)).calculate("x", col("wind")).table(),
    ).toThrow(/transform\[1\] \(calculate\): expression: no field "wind"/);
    expect(() => deriveTable(readings as unknown as Table, [{ filter: ["+", 1, 2] }])).toThrow(
      /true or false expression/,
    );
  });
});

describe("edge cases", () => {
  it("bins from fractional starts and by tiny steps", () => {
    const offset = table({ v: [1000000000.25, 1000000001.25, 1000000001.75] });
    expect(
      values(
        derive(offset)
          .bin("v", { bins: { step: 1, start: 1000000000.25 } })
          .table(),
        "v",
      ),
    ).toEqual([1000000000.25, 1000000001.25, 1000000001.25]);
    const tiny = table({ v: [1e-16, 2e-16, 3e-16, 3.5e-16] });
    expect(
      values(
        derive(tiny)
          .bin("v", { bins: { step: 1e-16 } })
          .table(),
        "v",
      ),
    ).toEqual([1e-16, 2e-16, 3e-16, 3e-16]);
    const tinier = table({ v: [1e-300, 2.5e-300] });
    expect(
      values(
        derive(tinier)
          .bin("v", { bins: { step: 1e-300 } })
          .table(),
        "v",
      ),
    ).toEqual([1e-300, 2e-300]);
    // Steps that are not short decimals keep their own edges.
    const thirds = table({ v: [0.5, 1, 1.5] });
    expect(
      values(
        derive(thirds)
          .bin("v", { bins: { step: 1 / 3 } })
          .table(),
        "v",
      ),
    ).toEqual([1 / 3, 1, 4 / 3]);
  });

  it("rejects bin options the spec loader rejects", () => {
    const t = table({ v: [1, 2, 3] });
    const binned = (bins: unknown, end?: string) => () =>
      derive(t)
        .bin("v", { bins: bins as number, ...(end && { end }) })
        .table();
    expect(binned(0)).toThrow(/\(bin\): bins: expected a whole number of at least 1; received 0/);
    expect(binned(2.5)).toThrow(/bins: .*received 2\.5/);
    expect(binned({ step: 0 })).toThrow(/bins\.step: expected a positive number; received 0/);
    expect(binned({ step: Number.POSITIVE_INFINITY })).toThrow(/step: .*received Infinity/);
    expect(binned({ step: 1, start: Number.NaN })).toThrow(
      /bins\.start: expected a finite number; received NaN/,
    );
    expect(binned([1, 1])).toThrow(/bins\[1\]: expected a number above 1/);
    expect(binned(3, "v")).toThrow(/end: "v" also names the bins' starts/);
  });

  it("bins exact integers and constant data", () => {
    const stamps = table({ at: time([1767225600001, 1767225600006, 1767225600011]) });
    expect(
      values(
        derive(stamps)
          .bin("at", { bins: { step: 1 } })
          .table(),
        "at",
      ),
    ).toEqual([1767225600001, 1767225600006, 1767225600011]);
    expect(
      values(
        derive(stamps)
          .bin("at", { bins: { step: 5 } })
          .table(),
        "at",
      ),
    ).toEqual([1767225600000, 1767225600005, 1767225600010]);
    // One value: a bin 1 wide around it, as a histogram's.
    expect(
      values(
        derive(table({ x: [5.5] }))
          .bin("x")
          .table(),
        "x",
      ),
    ).toEqual([5]);
    const empty = table({ x: new Float64Array(0) });
    const binned = derive(empty).bin("x").table();
    empty.append({ x: [3.2] });
    expect(values(binned, "x")).toEqual([2.7]);
  });

  it("rolls huge and nearly equal values without cancellation", () => {
    const near = table({ v: [1e12, 1e12 + 1, 1e12 + 2] });
    const sd = derive(near)
      .rolling({ size: 2, ops: { sd: { op: "stdev", field: "v" } } })
      .table();
    expect(values(sd, "sd")).toEqual([
      null,
      expect.closeTo(Math.SQRT1_2, 9),
      expect.closeTo(Math.SQRT1_2, 9),
    ]);
    const spike = table({ v: [1e16, 1, 1, 1] });
    const avg = derive(spike)
      .rolling({ size: 2, ops: { m: { op: "mean", field: "v" } } })
      .table();
    expect(values(avg, "m")).toEqual([1e16, 5e15, 1, 1]);
    const sums = derive(spike)
      .rolling({ size: 2, ops: { s: { op: "sum", field: "v" } } })
      .table();
    expect(values(sums, "s")).toEqual([1e16, 1e16 + 1, 2, 2]);
    // Squares and sums of huge values overflow; their spread and mean do not.
    const huge = table({ v: [1e160, 1e160, 1e160], w: [1e308, 1e308, 1e308] });
    const spread = derive(huge)
      .rolling({
        size: 2,
        ops: { sd: { op: "stdev", field: "v" }, m: { op: "mean", field: "w" } },
      })
      .table();
    expect(values(spread, "sd")).toEqual([null, 0, 0]);
    expect(values(spread, "m")).toEqual([1e308, 1e308, 1e308]);
    // Squared deviations a double holds stay finite on the way: this spread
    // squares past the largest double before its weight of a half. Values
    // whose differences pass the largest double overflow (a known limit).
    const wide = table({ v: [1e308, -1e308], w: [0, 1.4e154] });
    const finite = derive(wide)
      .rolling({
        size: 2,
        ops: { m: { op: "mean", field: "v" }, sd: { op: "stdev", field: "w" } },
      })
      .table();
    expect(values(finite, "m")).toEqual([1e308, -Infinity]);
    const [none, deviation] = values(finite, "sd") as [null, number];
    expect(none).toBeNull();
    expect(deviation / (1.4e154 * Math.SQRT1_2)).toBeCloseTo(1, 12);
  });

  it("keeps one row for ungrouped aggregates of nothing", () => {
    const t = table({ v: [1, 2] });
    const none = derive(t)
      .filter(col("v").gt(10))
      .aggregate({ ops: { n: count(), total: sum("v"), avg: mean("v") } })
      .table();
    expect([values(none, "n"), values(none, "total"), values(none, "avg")]).toEqual([
      [0],
      [null],
      [null],
    ]);
  });

  it("keeps unusual field names, missing branches, and only real operators", () => {
    const odd = table({ ["__proto__"]: [1, 2], v: [3, 4] } as never) as unknown as Table;
    const copy = deriveTable(odd, [{ filter: [">", ["field", "v"], 0] }]);
    expect(copy.fields()).toContain("__proto__");
    odd.append({ ["__proto__"]: [5], v: [6] } as never);
    expect(copy.length).toBe(3);
    const labels = derive(readings)
      .calculate("hot", when(col("temp").gt(15), "hot", null))
      .calculate("cool", when(col("temp").gt(15), null, "cool"))
      .table();
    expect([labels.kind("hot"), labels.kind("cool")]).toEqual(["category", "category"]);
    expect(values(labels, "hot")).toEqual([null, "hot", null, "hot", null, null]);
    expect(values(labels, "cool")).toEqual(["cool", null, "cool", null, "cool", "cool"]);
    expect(() =>
      compileExpression(["constructor", 1, 2] as never, readings as unknown as Table),
    ).toThrow(/expression: no operator "constructor"/);
  });
});

describe("following the source", () => {
  it("appends and drops rows through row-by-row pipelines", () => {
    const source = table({ x: [1, 2, 3], v: [5, 50, 7] }, { maxRows: 4 });
    const small = derive(source).filter(col("v").lt(10)).calculate("w", col("v").mul(2)).table();
    expect(values(small, "x")).toEqual([1, 3]);
    let changes = 0;
    small.subscribe(() => changes++);
    source.append({ x: [4], v: [8] });
    expect(values(small, "x")).toEqual([1, 3, 4]);
    expect(values(small, "w")).toEqual([10, 14, 16]);
    // The window drops x 1 and 2: their derived rows go, the others stay.
    source.append({ x: [5, 6], v: [90, 1] });
    expect(values(small, "x")).toEqual([3, 4, 6]);
    expect(changes).toBeGreaterThan(0);
  });

  it("recomputes aggregates, and everything after replacements", () => {
    const source = table({ g: ["a", "b"], v: [1, 2] });
    const totals = derive(source)
      .aggregate({ by: ["g"], ops: { total: sum("v") } })
      .table();
    source.append({ g: ["a"], v: [10] });
    expect(values(totals, "total")).toEqual([11, 2]);
    source.reset({ g: category(["c"]), v: [3] });
    expect(values(totals, "g")).toEqual(["c"]);
    const doubled = derive(source).calculate("w", col("v").mul(2)).table();
    source.set("v", 0, 4);
    expect(values(doubled, "w")).toEqual([8]);
  });

  it("adds appended rows to an aggregate's groups as computing every row does", () => {
    const batch = (from: number, n: number) => {
      const at = Array.from({ length: n }, (_, i) => from + i);
      return {
        t: at.map((i) => i * 7),
        // Sums only compensation keeps, zeros of both signs, and missing values.
        v: at.map((i) => [0.1, 1e16, -1e16, -0, Number.NaN, i][i % 6]!),
        g: at.map((i) => (i % 5 === 4 ? null : `g${i % 40 > 30 ? i : i % 3}`)),
      };
    };
    const aggregate = [
      { op: "count", as: "n" },
      ...(["sum", "mean", "min", "max", "first", "last", "stdev"] as const).map((op) => ({
        op,
        field: "v",
        as: op,
      })),
      { op: "max", field: "g", as: "label" },
      { op: "last", field: "g", as: "latest" },
    ] as const;
    const kind = ["if", [">", ["field", "v"], 0], "up", "down"] as const;
    const pipelines: TransformSpec[][] = [
      [{ aggregate, by: ["g"] }],
      [{ aggregate }],
      [{ bin: "t", bins: { step: 100 } }, { aggregate, by: ["t"] }, { sort: "sum" }],
      [{ filter: [">", ["field", "v"], 0] }, { aggregate, by: ["g"] }],
      [
        { calculate: kind, as: "kind" },
        { aggregate, by: ["kind", "g"] },
        { aggregate: [{ op: "sum", field: "n", as: "all" }], by: ["kind"] },
      ],
      [{ aggregate: [{ op: "median", field: "v", as: "mid" }], by: ["g"] }],
    ];
    const source = table(batch(0, 60)) as unknown as Table;
    const following = pipelines.map((steps) => deriveTable(source, steps));
    const all = (t: Table) =>
      t
        .fields()
        .map((f) => [f, values(t, f), t.kind(f) === "category" && t.categories(f).dictionary]);
    let next = 60;
    const append = (n: number) => {
      source.append(batch(next, n));
      next += n;
    };
    const changes = [
      ...[1, 2, 30, 1].map((n) => () => append(n)),
      () => source.set("v", 3, 5),
      ...[1, 1, 4].map((n) => () => append(n)),
      () => source.dropFirst(10),
      ...[1, 1, 4].map((n) => () => append(n)),
      () =>
        source.transaction(() => {
          append(2);
          append(3);
        }),
    ];
    for (const change of changes) {
      change();
      for (const [i, steps] of pipelines.entries())
        expect(all(following[i]!)).toEqual(all(deriveTable(source, steps)));
    }
  });

  it("keeps the labels of equal calculations apart as rows are added", () => {
    const label = ["field", "k"] as const;
    const source = table({ x: [0, 1, 1, 1, 1, 1, 1, 1], k: ["b", ..."aaaaaaa"] });
    const following = deriveTable(source as unknown as Table, [
      { calculate: label, as: "before" },
      { filter: [">", ["field", "x"], 0] },
      { calculate: label, as: "after" },
      { aggregate: [{ op: "count", as: "n" }], by: ["after"] },
    ]);
    for (let i = 0; i < 3; i++) {
      source.append({ x: [1], k: ["a"] });
      expect(following.categories("after").dictionary).toEqual(["a"]);
      expect(values(following, "n")).toEqual([8 + i]);
    }
  });

  it("hold every row once when a listener before them writes as it hears a change", () => {
    // The listener's write reaches the derived table before the change it answers.
    const answered = (source: Table, write: (source: Table) => void) => {
      let once = true;
      source.subscribe(() => {
        if (!once) return;
        once = false;
        write(source);
      });
      return deriveTable(source, []);
    };
    const plain = table({ t: [1, 3] }) as unknown as Table;
    const copy = answered(plain, (t) => t.append({ t: [5] }));
    plain.append({ t: [4] });
    expect(values(copy, "t")).toEqual([1, 3, 4, 5]);
    const ordered = orderedTable({ t: [1, 3] }, { orderBy: "t" }) as unknown as Table;
    const merged = answered(ordered, (t) => t.append({ t: [2] }));
    ordered.transaction(() => ordered.append({ t: [4] }));
    expect(values(merged, "t")).toEqual([1, 2, 3, 4]);
    // Later changes follow as before.
    plain.append({ t: [6] });
    expect(values(copy, "t")).toEqual([1, 3, 4, 5, 6]);
  });

  it("hold every row once when made inside a transaction", () => {
    const source = table({ t: [1] }, { maxRows: 3 }) as unknown as Table;
    let copy: Table | undefined;
    source.transaction(() => {
      source.append({ t: [2] });
      copy = deriveTable(source, []);
      source.append({ t: [3] });
    });
    expect(values(copy!, "t")).toEqual([1, 2, 3]);
    source.append({ t: [4] });
    expect(values(copy!, "t")).toEqual([2, 3, 4]);
    // An ordered source moves rows the table read.
    const ordered = orderedTable({ t: [1] }, { orderBy: "t" }) as unknown as Table;
    let late: Table | undefined;
    ordered.transaction(() => {
      ordered.append({ t: [3] });
      late = deriveTable(ordered, []);
      ordered.append({ t: [2] });
    });
    expect(values(late!, "t")).toEqual([1, 2, 3]);
  });

  it("gives, read after changes nothing listened to, what a table that followed each gives", () => {
    const by = { by: ["k"] };
    const total = { aggregate: [{ op: "sum", field: "v", as: "total" }], ...by } as const;
    const pipelines: TransformSpec[][] = [
      [total],
      [{ aggregate: [{ op: "median", field: "v", as: "mid" }] }],
      [{ calculate: ["if", [">", ["field", "v"], 50], "high", ["field", "k"]], as: "k" }, total],
      [{ sort: "k" }],
      [{ bin: "v", bins: 6, end: "to" }],
      [{ rolling: [{ op: "max", field: "v", as: "top" }], size: 3, ...by }],
      // These keep their rows' identities, and labels in the order they came.
      [{ rolling: [{ op: "mean", field: "v", as: "mean" }], size: 3 }],
      [{ filter: [">", ["field", "v"], 30] }],
    ];
    let seed = 5;
    const random = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    let named = 0;
    const batch = (n: number) => ({
      v: Array.from({ length: n }, () => random(100) || Number.NaN),
      k: Array.from({ length: n }, () => (random(3) ? `new${named++}` : `k${random(5)}`)),
    });
    const source = table(batch(20), { maxRows: 24 }) as unknown as Table;
    // Hears each change before the derived tables do.
    let early = () => {};
    source.subscribe(() => early());
    const read = pipelines.map((steps) => deriveTable(source, steps));
    const followed = pipelines.map((steps) => deriveTable(source, steps));
    const shown = (t: Table, held: readonly [number, number][]) => [
      t.length,
      ...t
        .fields()
        .map((f) =>
          t.kind(f) === "category"
            ? [values(t, f), [...t.categories(f).dictionary]]
            : [values(t, f), t.extent(f), t.isSorted(f)],
        ),
      held.map(([identity, generation]) => t.positionOf(identity, generation)),
      sourceOf(t, ["<", ["field", "v"], 40])?.condition,
    ];
    // What is read first of a table that waited brings the rest up to date.
    const numbers = read.map((t) => t.fields().find((f) => t.kind(f) === "number")!);
    const firsts: ((t: Table, field: string) => unknown)[] = [
      (t) => t.length,
      (t, field) => t.extent(field),
      (t, field) => t.isSorted(field),
      (t, field) => t.value(field, 0),
      (t) => sourceOf(t, ["<", ["field", "v"], 40])?.condition,
    ];
    const identities = [read, followed].map((all) => all.map((): [number, number][] => []));
    // Whether each waits, with nothing listening, and what listeners of it and of the one followed heard.
    const waits = pipelines.map((_, i) => i < 6);
    const listening = read.map(() => undefined as { stop(): void; heard: number } | undefined);
    const heard = followed.map(() => 0);
    for (const [i, t] of followed.entries()) t.subscribe(() => heard[i]!++);
    const listen = (i: number, told: boolean) => {
      const had = listening[i];
      had?.stop();
      listening[i] = undefined;
      if (had) return;
      // A listener that joins while a change is told to others hears of it, unless the table has it already.
      const listener = { heard: heard[i]! + (told && waits[i] ? 1 : 0), stop: () => {} };
      listener.stop = read[i]!.subscribe(() => listener.heard++);
      listening[i] = listener;
    };
    // Checked once the change is told: a table that waits has it before any listener hears.
    const checks: (() => void)[] = [];
    let step = 0;
    early = () => {
      const i = random(read.length * 3);
      if (i >= read.length) return;
      if (!random(3)) listen(i, true);
      else if (waits[i] && !listening[i]) {
        const now = shown(read[i]!, []);
        checks.push(() => expect(now, `step ${step}, early ${i}`).toEqual(shown(followed[i]!, [])));
      } else expect(shown(read[i]!, [])).toEqual(shown(followed[i]!, []));
    };
    // Between the writes of a transaction, tables are as they were before it.
    const within = () => {
      for (const i of read.keys()) {
        if (random(3)) continue;
        if (!random(4)) listen(i, false);
        const pair = [read, followed].map((all, side) => shown(all[i]!, identities[side]![i]!));
        expect(pair[0], `step ${step}, within ${i}`).toEqual(pair[1]);
      }
    };
    const writes: (() => void)[] = [
      () => source.append(batch(1 + random(3))),
      () => source.append(batch(1)),
      () => source.dropFirst(random(4)),
      () => source.set("v", random(source.length), random(100)),
      () => source.replace(random(source.length - 3), batch(3)),
      () => source.setColumn("k", batch(source.length).k),
      () => source.reset(batch(20)),
      () =>
        source.transaction(() => {
          within();
          source.append(batch(2));
          within();
          source.set("k", 0, `new${named++}`);
          source.dropFirst(1);
          within();
        }),
    ];
    let renumbered = 0;
    for (; step < 600; step++) {
      writes[random(random(4) ? 5 : writes.length)]!();
      for (const check of checks.splice(0)) check();
      renumbered = Math.max(renumbered, source.categories("k").revision);
      for (const [i, t] of read.entries()) {
        expect(listening[i]?.heard ?? heard[i], `step ${step}, heard ${i}`).toBe(heard[i]);
        if (!random(6)) listen(i, false);
        if (random(4)) continue;
        const first = firsts[(step + i) % firsts.length]!;
        expect(first(t, numbers[i]!), `step ${step}, pipeline ${i}, first`).toEqual(
          first(followed[i]!, numbers[i]!),
        );
        const [before, version] = [t.version, followed[i]!.version];
        const pair = [t, followed[i]!].map((one, side) => shown(one, identities[side]![i]!));
        expect(pair[0], `step ${step}, pipeline ${i}`).toEqual(pair[1]);
        expect([t.version, followed[i]!.version]).toEqual([before, version]);
        for (const [side, one] of [t, followed[i]!].entries())
          if (one.length > 0) identities[side]![i]!.push([one.identity(0), one.generation]);
      }
    }
    expect(renumbered).toBeGreaterThan(0);
  });

  it("compute nothing for changes nothing reads or listens to", () => {
    const source = table({ k: ["a", "b"], v: [1, 2] });
    const totals = derive(source)
      .aggregate({ by: ["k"], ops: { total: sum("v") } })
      .table();
    expect(totals.isSorted("total")).toBe(true);
    const made = vi.spyOn(Table.prototype, "reset");
    try {
      for (let i = 0; i < 5; i++) source.append({ k: ["a"], v: [1] });
      expect(made).toHaveBeenCalledTimes(0);
      expect(totals.isSorted("total")).toBe(false);
      const { version } = totals;
      expect(made).toHaveBeenCalledTimes(1);
      expect([values(totals, "total"), totals.version]).toEqual([[6, 2], version]);
      expect(made).toHaveBeenCalledTimes(1);
      const stop = totals.subscribe(() => {});
      source.append({ k: ["a"], v: [1] });
      expect(made).toHaveBeenCalledTimes(2);
      stop();
      source.append({ k: ["a"], v: [1] });
      expect(made).toHaveBeenCalledTimes(2);
    } finally {
      made.mockRestore();
    }
  });

  it("tells listeners that come between changes of those after them, once each", () => {
    const source = table({ k: ["a", "b"], v: [1, 2] });
    const ops = { total: sum("v") };
    let early: (() => void) | undefined;
    // Hears each change before the derived tables do.
    source.subscribe(() => early?.());
    const totals = derive(source)
      .aggregate({ by: ["k"], ops })
      .table();
    const other = derive(source).sort("v").table();
    const heard: string[] = [];
    const listen = (name: string) =>
      totals.subscribe(({ reset }) => heard.push(`${name} ${reset} ${totals.value("total", 0)}`));
    const add = (v: number) => source.append({ k: ["a"], v: [v] });
    add(10);
    const stop = listen("late");
    expect([totals.value("total", 0), heard]).toEqual([11, []]);
    add(100);
    expect(heard.splice(0)).toEqual(["late true 111"]);
    stop();
    // Whether it was read since the change before or not, a table is, between the
    // writes of a transaction, as it was before them.
    let total = 111;
    for (const reads of [false, true]) {
      add(1);
      if (reads) expect(totals.value("total", 0)).toBe(total + 1);
      let stop = () => {};
      source.transaction(() => {
        add(1);
        expect(totals.value("total", 0)).toBe(total + 1);
        stop = listen("within");
        add(1);
        expect([totals.value("total", 0), heard]).toEqual([total + 1, []]);
      });
      total += 3;
      expect(heard.splice(0)).toEqual([`within true ${total}`]);
      stop();
    }
    // As a listener hears of a change, a table that waited has it, read before or
    // not: one that then listens to it hears of the changes after.
    for (const reads of [false, true]) {
      const [first, second] = [0, 1].map(() =>
        derive(source)
          .aggregate({ by: ["k"], ops })
          .table(),
      ) as [typeof totals, typeof totals];
      const told: string[] = [];
      const join = (name: string, t: typeof totals) => {
        const tell = () => told.push(`${name} ${t.value("total", 0)}`);
        t.subscribe(tell);
        tell();
      };
      add(1);
      if (reads) expect([first.length, second.length]).toEqual([2, 2]);
      early = () => {
        early = undefined;
        join("first", first);
      };
      const once = other.subscribe(() => {
        once();
        join("second", second);
      });
      add(1);
      expect(told.splice(0)).toEqual([`first ${total + 2}`, `second ${total + 2}`]);
      add(1);
      total += 3;
      expect(told).toEqual([`first ${total}`, `second ${total}`]);
    }
  });

  it("compute every row at the next read after one that threw", () => {
    const source = table({ v: [2] });
    const sorted = derive(source).sort("v").table();
    const read = vi.spyOn(source, "numbers").mockImplementation(() => {
      throw new Error("no numbers");
    });
    source.append({ v: [1] });
    expect(() => sorted.length).toThrow("no numbers");
    expect(() => sorted.subscribe(() => {})).toThrow("no numbers");
    expect(() => sorted.transaction(() => {})).toThrow("no numbers");
    // The source is written all the same.
    source.transaction(() => source.append({ v: [3] }));
    read.mockRestore();
    expect(values(sorted, "v")).toEqual([1, 2, 3]);
    source.append({ v: [0] });
    let told = 0;
    sorted.subscribe(() => told++);
    source.append({ v: [4] });
    expect([values(sorted, "v"), told]).toEqual([[0, 1, 2, 3, 4], 1]);
    // Its length is that of the source, when its other values are written over.
    const copy = derive(source).sort("v").table();
    source.append({ v: [5] });
    copy.setColumn("v", [9, 9, 9, 9, 9, 9]);
    expect(copy.length).toBe(6);
  });

  it("follows a table that waits to be read, through whatever stands on it", () => {
    const source = table({ k: ["b", "a", "b"], v: [1, 2, 3] });
    const totals = derive(source)
      .aggregate({ by: ["k"], ops: { total: sum("v") } })
      .table();
    // Taken in turn: each stands on a table of its own nothing else listens to.
    const stand = () => derive(source).sort("v", "descending").table();
    const again = derive(totals).filter(col("total").gt(5)).table();
    const view = rowView(stand(), { filter: col("k").eq("b") });
    const groups = groupRows(rowView(stand()), { by: ["k"], ops: { n: count() } });
    const selected = stand();
    const store = selectionStore(selected);
    store.set("picked", selectWhere(col("v").gt(2)));
    const picked = rowView(selected, { selection: { store, channels: ["picked"] } });
    const row = (v: number) => source.append({ k: ["b"], v: [v] });
    for (const v of [4, 5, 6]) row(v);
    expect(values(again, "total")).toEqual([19]);
    expect(view.length).toBe(5);
    expect(values(groups.table, "n")).toEqual([5, 1]);
    expect(picked.length).toBe(4);
    source.set("k", 0, "a");
    expect(values(again, "total")).toEqual([18]);
    expect([view.length, picked.length]).toEqual([4, 4]);
    expect(values(groups.table, "n")).toEqual([4, 2]);
  });

  it("does not share storage with its source", () => {
    const source = table({ v: Float64Array.of(1, 2, 3) });
    const copy = derive(source).sort("v").table();
    source.set("v", 0, 99);
    // The derived table changed only through its own recomputation.
    expect(values(copy, "v")).toEqual([2, 3, 99]);
  });
});

describe("lineage", () => {
  it("records each derived table's source and the steps that made it", () => {
    const sales = table({ day: [0, 1, 2], region: ["N", "S", "N"], amount: [5, 6, 7] });
    const north = derive(sales).filter(col("region").eq("N"));
    const daily = derive(north.table()).aggregate({ by: ["day"], ops: { total: sum("amount") } });
    const totals = daily.table();
    const lineage = (of: object) => lineageOf(of as Table);
    const near = lineage(totals)!;
    expect(near.steps).toEqual(daily.transforms);
    expect(lineage(near.source)).toMatchObject({ source: sales, steps: north.transforms });
    expect(lineage(sales)).toBeUndefined();
    // A table made elsewhere from another, by steps of its own, has none.
    expect(lineage(table({ day: [0] }, { origin: sales as unknown as Table }))).toBeUndefined();
  });
});

describe("source conditions", () => {
  /** The rows of `t` where `condition` holds. */
  const where = (of: object, condition: Expression | null | undefined) => {
    if (condition === null || condition === undefined) return null;
    const t = of as Table;
    const holds = compileExpression(condition, t);
    return Array.from({ length: t.length }, (_, i) => i).filter((i) => holds.at(i));
  };
  const days = () =>
    table({
      day: [0, 3, 7, 10, 14, 20, 29, 30, Number.NaN, 35, -2],
      region: ["N", "S", "N", "S", "N", "N", "S", "N", "S", "N", "S"],
      amount: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    });

  // Steps that keep every row in its place: a condition holds for a derived
  // row exactly where its rewrite holds for the source row behind it.
  const aligned = (
    steps: (
      d: ReturnType<typeof derive<Table<{ day: "number"; region: "category"; amount: "number" }>>>,
    ) => { table(): object },
    conditions: Expression[],
    source = days(),
  ) => {
    const derived = steps(derive(source)).table();
    for (const condition of conditions) {
      const rewritten = sourceOf(derived as unknown as Table, condition);
      expect(rewritten?.condition, JSON.stringify(condition)).not.toBeNull();
      expect(where(source, rewritten!.condition), JSON.stringify(condition)).toEqual(
        where(derived, condition),
      );
    }
  };

  it("write calculated fields as their expressions, truth values as 1 and 0", () => {
    aligned(
      (d) => d.calculate("double", col("amount").mul(2)).calculate("big", col("amount").gt(9)),
      [
        ["==", ["field", "double"], 16],
        ["==", ["field", "big"], 1],
        ["and", ["==", ["field", "big"], 0], ["==", ["field", "region"], "N"]],
      ],
    );
    // A truth value an `if` leaves missing stays missing.
    const flag = ["field", "flag"] as const;
    aligned(
      (d) => d.calculate("flag", when(col("day").gt(7), true, null)),
      [
        ["==", flag, 0],
        ["==", flag, 1],
        ["missing", flag],
        ["!=", flag, 1],
      ],
    );
    // A calculation of nothing is missing everywhere, as its rewrite says.
    const none = deriveTable(days() as unknown as Table, [{ calculate: null, as: "n" }]);
    expect(sourceOf(none, ["missing", ["field", "n"]])?.condition).toEqual(["missing", null]);
    // A field named "" is a field like any other.
    aligned(
      (d) => d.calculate("", 42),
      [
        ["==", ["field", "day"], 7],
        ["==", ["field", ""], 42],
      ],
    );
  });

  it("write bins of a width as the edges their starts compare with", () => {
    const week = ["field", "week"] as const;
    aligned(
      (d) => d.bin("day", { bins: { step: 7 }, as: "week" }),
      [
        ["==", week, 7],
        ["==", week, 8],
        ["!=", week, 7],
        [">=", week, 3],
        [">", week, 7],
        ["<", week, 14],
        ["<=", week, 13],
        ["and", [">=", week, 5], ["<=", week, 10]],
        ["==", week, null],
        ["!=", week, null],
        ["missing", week],
        ["in", week, 0, 28],
        ["not", ["==", week, 7]],
        [">", 14, week],
      ],
    );
    aligned(
      (d) => d.bin("day", { bins: { step: 7, start: 3 } }),
      [
        ["==", ["field", "day"], 3],
        ["<", ["field", "day"], 10],
        [">=", ["field", "day"], -100],
        ["==", ["field", "day"], null],
      ],
    );
  });

  it("write bins of edges or a count as their edges, the last holding its right edge", () => {
    const month = ["field", "month"] as const;
    const edged = [
      ["==", month, 20],
      ["==", month, 30],
      ["and", [">=", month, 5], ["<=", month, 10]],
      ["<", month, 25],
      [">=", month, 20],
      ["missing", month],
      ["!=", month, 0],
    ] as Expression[];
    aligned((d) => d.bin("day", { bins: [0, 10, 20, 30], as: "month" }), edged);
    const source = days();
    const counted = derive(source).bin("day", { bins: 3, as: "month" }).table();
    const starts = [...new Set(values(counted, "month").filter((v) => v !== null))] as number[];
    aligned(
      (d) => d.bin("day", { bins: 3, as: "month" }),
      starts.flatMap((start): Expression[] => [
        ["==", month, start],
        [">", month, start],
        ["<=", month, start],
      ]),
    );
    // The bin's start, as a value group says it, is its interval on the day.
    expect(sourceOf(counted as unknown as Table, ["==", month, starts[0]!])?.condition).toEqual([
      "and",
      [">=", ["field", "day"], starts[0]],
      ["<", ["field", "day"], starts[1]],
    ]);
  });

  it("refuse what reads a bin otherwise than compared with a number, or its end", () => {
    const binned = derive(days())
      .bin("day", { bins: { step: 7 }, as: "week", end: "until" })
      .table() as unknown as Table;
    for (const condition of [
      ["==", ["+", ["field", "week"], 1], 8],
      ["==", ["field", "until"], 14],
      [">", ["field", "week"], ["field", "amount"]],
    ] as Expression[])
      expect(sourceOf(binned, condition)?.condition).toBeNull();
  });

  it("add filters, keep groups through aggregates and sorts, and give null for rolling windows", () => {
    const source = days();
    const totals = derive(source)
      .filter(col("amount").gt(5))
      .bin("day", { bins: [0, 10, 20, 30], as: "month" })
      .aggregate({ by: ["month", "region"], ops: { total: sum("amount") } })
      .sort("total")
      .table() as unknown as Table;
    const group = [
      "and",
      ["==", ["field", "month"], 10],
      ["==", ["field", "region"], "N"],
    ] as Expression;
    const back = sourceOf(totals, group)!;
    expect(back.condition).toEqual([
      "and",
      [
        "and",
        ["and", [">=", ["field", "day"], 10], ["<", ["field", "day"], 20]],
        ["==", ["field", "region"], "N"],
      ],
      [">", ["field", "amount"], 5],
    ]);
    // The rows behind the group: the north's days 10 to 20, of amounts above 5.
    expect(where(source, back.condition)).toEqual([4]);
    // An aggregate's results name no rows of its source.
    expect(sourceOf(totals, [">", ["field", "total"], 9])?.condition).toBeNull();
    const rolled = derive(source)
      .rolling({ size: 2, ops: { mean: mean("amount") } })
      .table() as unknown as Table;
    expect(sourceOf(rolled, ["==", ["field", "region"], "N"])?.condition).toBeNull();
  });

  it("name the table derived from first of all; a table made elsewhere is not derived", () => {
    const sales = table(
      { day: [0, 1, 2], region: ["N", "S", "N"], amount: [5, 6, 7] },
      { name: "sales" },
    );
    expect(sourceOf(sales as unknown as Table, true)).toBeUndefined();
    const north = derive(sales).filter(col("region").eq("N")).table() as unknown as Table;
    const late = derive(north).filter(col("day").gt(0)).table() as unknown as Table;
    expect(sourceOf(late, ["==", ["field", "amount"], 7])).toEqual({
      table: "sales",
      condition: [
        "and",
        ["and", ["==", ["field", "amount"], 7], [">", ["field", "day"], 0]],
        ["==", ["field", "region"], "N"],
      ],
    });
    // Its rows are its own: conditions end there, by its name.
    const elsewhere = table({ day: [0, 1] }, { origin: sales as unknown as Table, name: "copy" });
    expect(sourceOf(elsewhere as unknown as Table, true)).toBeUndefined();
    const above = derive(elsewhere).sort("day").table() as unknown as Table;
    expect(sourceOf(above, true)).toEqual({ table: "copy", condition: true });
  });
});

describe("derived tables in specs", () => {
  const spec = (transform: unknown, source = "raw"): ChartSpec => ({
    data: {
      raw: { columns: { g: ["a", "b", "a"], v: [1, 2, 3] } },
      totals: { source, transform } as never,
    },
    marks: [{ type: "bar", data: "totals", x: "g", y: "total" }],
  });

  it("loads them after their sources and charts them", () => {
    const { config, tables } = loadSpec(
      spec([{ aggregate: [{ op: "sum", field: "v", as: "total" }], by: ["g"] }]),
    );
    expect(values(tables.get("totals")!, "total")).toEqual([4, 2]);
    const model = new ChartModel({ locale: "en-US", ...config });
    model.setSize(400, 200, 1);
    const rects = model.scene(estimateText).panels[0]!.marks[0] as RectGeometry;
    expect(rects.count).toBe(2);
    // Appending to the source in the browser updates the chart's data.
    tables.get("raw")!.append({ g: ["b"], v: [5] } as never);
    expect(values(tables.get("totals")!, "total")).toEqual([4, 7]);
  });

  it("rejects unknown sources, cycles, and malformed steps", () => {
    expect(() => loadSpec(spec([], "nope"))).toThrow(/data\.totals\.source: no table "nope"/);
    const cycle: ChartSpec = {
      data: { a: { source: "b", transform: [] }, b: { source: "a", transform: [] } } as never,
      marks: [],
    };
    expect(() => loadSpec(cycle)).toThrow(/data\.a\.source: the table derives from itself/);
    expect(() => loadSpec(spec([{ explode: true }]))).toThrow(/a transform \(filter/);
    // Unknown step options are reported like any others; two transforms in a step are refused.
    const filter = [">", ["field", "v"], 1];
    expect(() => loadSpec(spec([{ filter, as: "x" }]), [], { unknown: "error" })).toThrow(
      /transform\[0\]\.as: not a property/,
    );
    expect(() => loadSpec(spec([{ filter, sort: "v" }]))).toThrow(
      /a step is one transform, here filter/,
    );
    expect(() =>
      loadSpec(spec([{ rolling: [{ op: "median", field: "v", as: "m" }], size: 2 }])),
    ).toThrow(/rolling\[0\]\.op/);
    expect(() => loadSpec(spec([{ calculate: ["+", ["field", "v"], 1] }]))).toThrow(
      /\.as: required/,
    );
  });
});

// The builder's types follow the steps; a misspelled field is a compile error.
// Checked by the compiler only, never run.
export function typeChecks() {
  derive(readings)
    .calculate("f", col("temp").mul(2))
    .aggregate({ by: ["site"], ops: { avg: mean("f") } })
    .table()
    .numbers("avg");
  // @ts-expect-error "wind" is not a field of readings.
  derive(readings).bin("wind", { bins: { step: 1 } });
  // The bins' ends keep their field's kind.
  derive(readings).bin("temp", { bins: 5, as: "from", end: "to" }).table().numbers("to");
  // @ts-expect-error aggregates read number fields only.
  derive(readings).aggregate({ ops: { m: mean("site") } });
  // Text makes a category field, which is not a number.
  // @ts-expect-error "label" is a category.
  derive(readings).calculate("label", "hot").table().numbers("label");
  derive(readings)
    .calculate("label", when(col("temp").gt(0), "a", "b"))
    .table()
    .categories("label");
  const counted = derive(readings)
    .aggregate({ by: ["site"], ops: { site: count() } })
    .table();
  counted.numbers("site");
  // @ts-expect-error "site" holds counts, which replaced the grouping field.
  counted.categories("site");
}

describe("the clock of times", () => {
  const written = () =>
    table({
      day: time(["2026-01-30", "2026-02-02", "2026-02-20"]),
      site: ["n", "s", "n"],
    });

  it("goes with values of a time, and not with arithmetic", () => {
    const source = written();
    const ops = { from: min("day"), to: last("day"), n: count() } as const;
    const t = derive(source)
      .bin("day", { bins: { step: 86_400_000 * 7 }, as: "week", end: "until" })
      .calculate("same", col("day"))
      .calculate("next", col("day").add(86_400_000))
      .table();
    const clocks = (of: Table) => Object.fromEntries(of.fields().map((f) => [f, of.clock(f)]));
    const each = { day: "UTC", site: undefined, week: "UTC", until: "UTC", same: "UTC" };
    expect(clocks(t as never)).toEqual({ ...each, next: undefined });
    expect(t.kind("next")).toBe("number");
    const sums = { from: "UTC", to: "UTC", n: undefined };
    expect(
      clocks(
        derive(source)
          .aggregate({ by: ["site"], ops })
          .table() as never,
      ),
    ).toEqual({
      site: undefined,
      ...sums,
    });
    expect(clocks(groupRows(rowView(source), { by: ["day"], ops }).table as never)).toEqual({
      day: "UTC",
      ...sums,
    });
  });

  it("reaches tables made from one without values yet", () => {
    const source = table({ day: time([]), v: [] as number[] });
    const kept = derive(source).filter(col("v").gt(0)).table();
    const groups = groupRows(rowView(source), { by: ["day"], ops: { to: max("day") } });
    source.append({ day: ["2026-01-30", "2026-01-31"], v: [1, 2] });
    source.append({ day: ["2026-02-01"], v: [3] });
    expect([kept.clock("day"), kept.length]).toEqual(["UTC", 3]);
    expect([groups.table.clock("day"), groups.table.clock("to")]).toEqual(["UTC", "UTC"]);
  });
});
