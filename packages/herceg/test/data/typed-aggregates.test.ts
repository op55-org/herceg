// Aggregates that keep their field's kind (first, last, min, max, and only
// over categories, numbers, and times), and the state of a result: none,
// one, several, or absent for a pivot's combination no row holds.
import { describe, expect, it } from "vitest";
import { count, first, last, max, min, only, sum } from "../../src/data/aggregations.ts";
import { category, encodedCategory, time } from "../../src/data/column.ts";
import { relationTo } from "../../src/data/contributors.ts";
import { derive } from "../../src/data/derive.ts";
import { tableOrder } from "../../src/data/group-levels.ts";
import { groupRows, levelsOf } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { rowTotals } from "../../src/data/totals.ts";

describe("pivots of text", () => {
  it("take first and max of a category field, and write its text (Novi's case)", () => {
    const t = table({
      r: category(["a", "b"]),
      p: category(["x", "x"]),
      name: category(["one", "two"]),
    });
    const firsts = pivotRows(rowView(t), { rows: "r", pivot: "p", ops: { who: first("name") } });
    expect(firsts.read().value(0, 0, "who")).toBe("one");
    expect(firsts.read().value(1, 0, "who")).toBe("two");
    const most = pivotRows(rowView(t), { rows: "r", pivot: "p", ops: { who: max("name") } });
    expect(most.read().value(0, 0, "who")).toBe("one");
    expect(most.read().value(1, 0, "who")).toBe("two");
    expect(most.table.kind("who")).toBe("category");
  });

  it("tell one value, several, none, and an absent combination apart with only", () => {
    const t = table({
      r: category(["a", "a", "a", "b", "b", "c", "c", "d"]),
      p: category(["x", "x", "x", "x", "x", "x", "x", "y"]),
      name: category(["A", null, "A", "A", "B", null, null, "Several"]),
    });
    const pivot = pivotRows(rowView(t), {
      rows: "r",
      pivot: "p",
      ops: { who: only("name"), n: count() },
    });
    const crosstab = pivot.read();
    const [x, y] = [crosstab.indexOf("x"), crosstab.indexOf("y")];
    expect(crosstab.result(0, x, "who")).toEqual({ state: "one", value: "A" });
    expect(crosstab.value(0, x, "who")).toBe("A");
    expect(crosstab.result(1, x, "who")).toEqual({ state: "several" });
    expect(crosstab.value(1, x, "who")).toBeNull();
    expect(crosstab.result(2, x, "who")).toEqual({ state: "none" });
    expect(crosstab.value(2, x, "who")).toBeNull();
    expect(crosstab.result(0, y, "who")).toEqual({ state: "absent" });
    expect(crosstab.cell(0, y)).toBe(-1);
    expect(crosstab.value(0, y, "who")).toBeUndefined();
    // A real "Several" is a value like any other.
    expect(crosstab.result(3, y, "who")).toEqual({ state: "one", value: "Several" });
    // A sum of many rows is one result.
    expect(crosstab.result(0, x, "n")).toEqual({ state: "one", value: 3 });
  });

  it("fold the totals of only, first, and last by the winning rows' places in the view", () => {
    // Rows a hold the first and last row; b's rows are between them.
    const t = table({
      r: category(["a", "b", "b", "a"]),
      p: category(["x", "x", "x", "x"]),
      name: category(["A1", "B1", "B2", "A2"]),
      team: category(["T", "T", "U", "T"]),
      at: time([4, 3, 2, 1]),
    });
    const ops = { lead: first("name"), tail: last("name"), team: only("team") };
    const pivot = pivotRows(rowView(t), { rows: "r", pivot: "p", ops, totals: true });
    const crosstab = pivot.read();
    expect(crosstab.result(-1, 0, "lead")).toEqual({ state: "one", value: "A1" });
    expect(crosstab.result(-1, 0, "tail")).toEqual({ state: "one", value: "A2" });
    expect(crosstab.result(-1, -1, "tail")).toEqual({ state: "one", value: "A2" });
    expect(crosstab.columnTotal(0, "tail")).toBe("A2");
    // A row's totals: its own rows'.
    expect(crosstab.result(1, -1, "tail")).toEqual({ state: "one", value: "B2" });
    expect(crosstab.result(0, -1, "team")).toEqual({ state: "one", value: "T" });
    expect(crosstab.result(1, -1, "team")).toEqual({ state: "several" });
    expect(crosstab.result(-1, -1, "team")).toEqual({ state: "several" });

    // Sorted by time, the view puts the rows the other way round.
    const sorted = pivotRows(rowView(t, { sort: [{ field: "at" }] }), {
      rows: "r",
      pivot: "p",
      ops,
      totals: true,
    });
    expect(sorted.read().result(-1, 0, "lead")).toEqual({ state: "one", value: "A2" });
    expect(sorted.read().result(-1, -1, "tail")).toEqual({ state: "one", value: "A1" });
    expect(sorted.read().result(1, 0, "lead")).toEqual({ state: "one", value: "B2" });
  });

  it("refuse other operations over text, and shapes", () => {
    const t = table({ r: category(["a"]), name: category(["one"]) });
    expect(() =>
      pivotRows(rowView(t), { rows: "r", pivot: "name", ops: { s: sum("name" as never) } }),
    ).toThrow('pivotRows ops.s: field "name" is a category; sum takes numbers or times');
    expect(only("name")).toEqual({ op: "only", field: "name" });
    expect(min("name")).toEqual({ op: "min", field: "name" });
    expect(last("name")).toEqual({ op: "last", field: "name" });
  });
});

/** A seeded generator of numbers in [0, 1). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Value = string | number | null;

/** Rows of `count`: a region and a key to group and pivot by, and an owner, a score, and a time to aggregate. */
function rows(count: number, seed: number) {
  const next = random(seed);
  const pick = <T>(choices: readonly T[]) => choices[Math.floor(next() * choices.length)]!;
  return Array.from({ length: count }, () => ({
    region: pick(["eu", "us", "ap", null]),
    key: pick(["web", "api", "db"]),
    // Labels in no lexical order, and a few owners per region, so that some agree.
    owner: pick(["zed", "Ann", "bob", "Ann", null, "émile", "10", "9"]),
    score: pick([3, -1, 0, -0, 2.5, Number.POSITIVE_INFINITY, Number.NaN, 7]),
    at: pick([5000, 1000, Number.NaN, 3000, 1000]),
    rank: Math.floor(next() * 50),
  }));
}

type Row = ReturnType<typeof rows>[number];

const FIELDS = ["owner", "score", "at"] as const;
const OPS = ["first", "last", "min", "max", "only"] as const;
const MAKERS = { first, last, min, max, only };
/** Each operation of each field, named `op_field`. */
const ALL = Object.fromEntries(
  FIELDS.flatMap((field) => OPS.map((op) => [`${op}_${field}`, MAKERS[op](field)])),
) as Record<string, { readonly op: (typeof OPS)[number]; readonly field: (typeof FIELDS)[number] }>;

/** A table of rows, its owner's dictionary in no lexical order. */
function tableOf(data: readonly Row[], maxRows?: number) {
  const t = table(
    {
      region: category([] as string[]),
      key: category([] as string[]),
      owner: category([] as string[]),
      score: new Float64Array(0),
      at: time(new Float64Array(0)),
      rank: new Float64Array(0),
    },
    maxRows === undefined ? {} : { maxRows },
  );
  append(t, data);
  return t;
}

function append(t: ReturnType<typeof tableOf>, data: readonly Row[]) {
  if (data.length === 0) return;
  t.append({
    region: data.map((row) => row.region),
    key: data.map((row) => row.key),
    owner: data.map((row) => row.owner),
    score: data.map((row) => row.score),
    at: data.map((row) => row.at),
    rank: data.map((row) => row.rank),
  });
}

/** A value of a row, null for missing; a missing number is NaN in the table. */
function valueAt(t: ReturnType<typeof tableOf>, field: string, position: number): Value {
  if (field === "owner") return t.value("owner", position);
  return (t as unknown as { numbers(field: string): ArrayLike<number> }).numbers(field)[position]!;
}

/** What an operation over the values of some rows (in the view's order) holds, plainly. */
function reference(values: readonly Value[], op: (typeof OPS)[number]) {
  const missing = (value: Value) =>
    value === null || (typeof value === "number" && Number.isNaN(value));
  if (op === "first" || op === "last") {
    const value = values.length === 0 ? null : values[op === "first" ? 0 : values.length - 1]!;
    return missing(value) ? { state: "none" } : { state: "one", value };
  }
  const held = values.filter(
    (value): value is string | number =>
      !missing(value) && (typeof value === "string" || Number.isFinite(value)),
  );
  if (held.length === 0) return { state: "none" };
  if (op === "only") {
    const distinct = new Set(held);
    return distinct.size === 1 ? { state: "one", value: held[0] } : { state: "several" };
  }
  let best = held[0]!;
  for (const value of held) if (op === "min" ? value < best : value > best) best = value;
  return { state: "one", value: best };
}

/** A result with -0 as 0: they tie as values, and either may stand for both. */
function signless<R>(result: R): R {
  const { value } = result as { value?: unknown };
  return (value === 0 ? { ...result, value: 0 } : result) as R;
}

/** The positions a view shows, in its order. */
function shown(view: { read(): { indices?: ArrayLike<number> | undefined; length: number } }) {
  const { indices, length } = view.read();
  return Array.from({ length }, (_, i) => (indices ? indices[i]! : i));
}

/** Every aggregate's result over `positions`, by name, plainly. */
function expectedOf(t: ReturnType<typeof tableOf>, positions: readonly number[]) {
  return Object.fromEntries(
    FIELDS.flatMap((field) =>
      OPS.map((op) => [
        `${op}_${field}`,
        signless(
          reference(
            positions.map((p) => valueAt(t, field, p)),
            op,
          ),
        ),
      ]),
    ),
  );
}

describe("aggregates that keep their field's kind", () => {
  it("in groups and totals, as a plain reading of the view's rows says, streaming or made anew", () => {
    for (const sorted of [false, true]) {
      const data = rows(900, sorted ? 7 : 8);
      const t = tableOf(data.slice(0, 50), 300);
      const query = sorted
        ? { sort: [{ field: "rank" as const, order: "descending" as const }] }
        : {};
      const view = rowView(t, query);
      const groups = groupRows(view, { by: ["region"], ops: ALL });
      const totals = rowTotals(view, { ops: ALL });
      for (let from = 50; from < data.length; from += 61) {
        append(t, data.slice(from, from + 61));
        // An edit of the order's field moves first and last rows.
        if (sorted && from % 3 === 0) t.set("rank", 7, 99 - (from % 50));
        const positions = shown(view);
        const fresh = groupRows(rowView(t, query), { by: ["region"], ops: ALL });
        expect(groups.length).toBe(fresh.length);
        for (let group = 0; group < groups.length; group++) {
          const key = groups.keyOf(group)[0]!;
          const mine = positions.filter((p) => t.value("region", p) === key);
          const want = expectedOf(t, mine);
          const other = fresh.indexOf([key]);
          for (const name of Object.keys(ALL)) {
            expect(signless(groups.result(group, name)), `${name} of ${key}`).toEqual(want[name]);
            expect(signless(fresh.result(other, name))).toEqual(want[name]);
            const result = want[name]!;
            expect(signless({ value: groups.table.value(name, group) }).value).toEqual(
              result.state === "one" ? result.value : null,
            );
          }
        }
        const every = expectedOf(t, positions);
        for (const name of Object.keys(ALL))
          expect(signless(totals.result(name)), `${name} of every row`).toEqual(every[name]);
      }
    }
  });

  it("in pivots' cells, row totals, column totals, and grand totals", () => {
    for (const seed of [3, 4]) {
      const data = rows(600, seed);
      const t = tableOf(data.slice(0, 100));
      const view = rowView(t, { sort: [{ field: "rank" }] });
      const pivot = pivotRows(view, {
        rows: "region",
        pivot: "key",
        ops: ALL,
        totals: true,
      });
      for (let from = 100; from <= data.length; from += 125) {
        append(t, data.slice(from, from + 125));
        const crosstab = pivot.read();
        expect(crosstab.dense).toBe(true);
        const positions = shown(view);
        const keyOf = (p: number) => t.value("key", p);
        for (let row = 0; row < crosstab.rowCount; row++) {
          const region = crosstab.rowKey(row);
          const mine = positions.filter((p) => t.value("region", p) === region);
          const total = expectedOf(t, mine);
          crosstab.values.forEach((value, index) => {
            const cell = mine.filter((p) => keyOf(p) === value);
            const want = cell.length === 0 ? null : expectedOf(t, cell);
            for (const name of Object.keys(ALL))
              expect(
                signless(crosstab.result(row, index, name)),
                `${name} of ${region} × ${value}`,
              ).toEqual(want ? want[name] : { state: "absent" });
          });
          for (const name of Object.keys(ALL))
            expect(signless(crosstab.result(row, -1, name))).toEqual(total[name]);
        }
        crosstab.values.forEach((value, index) => {
          const want = expectedOf(
            t,
            positions.filter((p) => keyOf(p) === value),
          );
          for (const name of Object.keys(ALL))
            expect(signless(crosstab.result(-1, index, name)), `${name} of ${value}`).toEqual(
              want[name],
            );
        });
        const every = expectedOf(t, positions);
        for (const name of Object.keys(ALL))
          expect(signless(crosstab.result(-1, -1, name))).toEqual(every[name]);
      }
    }
  });

  it("in sparse pivots, absent combinations apart from those of no value", () => {
    // Each region holds rows of one key alone: far fewer combinations than rows × values.
    const data = rows(4000, 5).map((row, i) => ({
      ...row,
      region: `r${i % 2000}`,
      key: `k${(i * 7) % 600}`,
    }));
    const t = tableOf(data);
    const pivot = pivotRows(rowView(t), {
      rows: "region",
      pivot: "key",
      ops: { team: only("owner") },
      totals: { row: true },
    });
    const crosstab = pivot.read();
    expect(crosstab.dense).toBe(false);
    const positions = shown(pivot.view);
    const byRow = new Map<string, number[]>();
    for (const p of positions) {
      const key = `${t.value("region", p)} ${t.value("key", p)}`;
      byRow.set(key, [...(byRow.get(key) ?? []), p]);
    }
    for (let row = 0; row < crosstab.rowCount; row += 37)
      crosstab.values.forEach((value, index) => {
        const cell = byRow.get(`${crosstab.rowKey(row)} ${value}`);
        expect(signless(crosstab.result(row, index, "team"))).toEqual(
          cell ? expectedOf(t, cell).only_owner : { state: "absent" },
        );
      });
    crosstab.values.forEach((value, index) => {
      const cell = positions.filter((p) => t.value("key", p) === value);
      expect(crosstab.result(-1, index, "team")).toEqual(expectedOf(t, cell).only_owner);
    });
  });

  it("go from several to one to none as a rolling window moves", () => {
    const t = table({ g: category(["a", "a"]), owner: category(["A", "B"]) }, { maxRows: 3 });
    const groups = groupRows(rowView(t), { by: ["g"], ops: { owner: only("owner") } });
    const totals = rowTotals(rowView(t), { ops: { owner: only("owner") } });
    const states = () => [groups.result(0, "owner"), totals.result("owner")];
    expect(states()).toEqual([{ state: "several" }, { state: "several" }]);
    t.append({ g: ["a"], owner: ["B"] });
    expect(states()).toEqual([{ state: "several" }, { state: "several" }]);
    t.append({ g: ["a"], owner: ["B"] });
    expect(states()).toEqual([
      { state: "one", value: "B" },
      { state: "one", value: "B" },
    ]);
    t.append({ g: ["a", "a", "a"], owner: [null, null, null] });
    expect(states()).toEqual([{ state: "none" }, { state: "none" }]);
    expect(groups.table.value("owner", 0)).toBeNull();
  });

  it("compare labels by their text, not their codes, and dates by their time", () => {
    const t = table({
      g: category(["a", "a", "a"]),
      // A dictionary in no lexical order.
      who: encodedCategory(Int32Array.of(0, 1, 2), ["zed", "Ann", "bob"]),
      at: time([Date.UTC(2024, 5, 1), Date.UTC(2023, 0, 1), Date.UTC(2025, 1, 1)]),
    });
    const groups = groupRows(rowView(t), {
      by: ["g"],
      ops: { low: min("who"), high: max("who"), early: min("at"), late: max("at") },
    });
    expect(groups.result(0, "low")).toEqual({ state: "one", value: "Ann" });
    expect(groups.result(0, "high")).toEqual({ state: "one", value: "zed" });
    expect(groups.result(0, "early")).toEqual({ state: "one", value: Date.UTC(2023, 0, 1) });
    expect(groups.table.kind("late")).toBe("time");
    expect(groups.table.kind("high")).toBe("category");
  });

  it("stop at a limit holding their results, whatever the table does after", () => {
    const t = table({
      r: category(["a", "a", "b"]),
      p: category(["x", "x", "x"]),
      who: category(["A", "B", "C"]),
      rank: [3, 1, 2],
    });
    const pivot = pivotRows(rowView(t, { sort: [{ field: "rank" }] }), {
      rows: "r",
      pivot: "p",
      ops: { lead: first("who"), team: only("who") },
      totals: true,
      limits: { generatedColumns: 4 },
    });
    const read = () => [
      pivot.read().result(-1, 0, "lead"),
      pivot.read().result(-1, -1, "team"),
      pivot.read().result(0, 0, "lead"),
    ];
    const before = read();
    expect(before).toEqual([
      { state: "one", value: "B" },
      { state: "several" },
      { state: "one", value: "B" },
    ]);
    t.append({ r: ["c"], p: ["y"], who: ["D"], rank: [0] });
    expect(pivot.failure?.limit).toBe("generatedColumns");
    // The order's field changes in place: the stopped pivot never reads it.
    t.set("rank", 0, -5);
    t.set("rank", 1, 9);
    expect(read()).toEqual(before);
  });

  it("stop at a limit holding their results under a sort given after they were made", () => {
    const t = table({
      r: category(["a", "b"]),
      p: category(["x", "x"]),
      who: category(["A", "B"]),
      rank: [2, 1],
    });
    const view = rowView(t);
    const pivot = pivotRows(view, {
      rows: "r",
      pivot: "p",
      ops: { lead: first("who") },
      totals: true,
      limits: { generatedColumns: 2 },
    });
    view.setQuery({ sort: [{ field: "rank" }] });
    expect(pivot.read().result(0, 0, "lead")).toEqual({ state: "one", value: "A" });
    t.set("p", 0, "y");
    expect(pivot.failure?.limit).toBe("generatedColumns");
    // The totals are first read once the order's field changed: still B, first by rank when it stopped.
    t.set("rank", 0, -1);
    t.set("rank", 1, 9);
    expect([pivot.read().result(-1, 0, "lead"), pivot.read().result(-1, -1, "lead")]).toEqual([
      { state: "one", value: "B" },
      { state: "one", value: "B" },
    ]);
  });

  it("fold a sorted pivot's totals before its tables' listeners can stop it", () => {
    const t = table({
      r: category(["a", "b"]),
      p: category(["x", "x"]),
      who: category(["A", "B"]),
      rank: [2, 1],
    });
    const pivot = pivotRows(rowView(t, { sort: [{ field: "rank" }] }), {
      rows: "r",
      pivot: "p",
      ops: { lead: first("who") },
      totals: true,
      limits: { generatedColumns: 2 },
    });
    // A listener of the pivot's table changes the order's field, then stops the pivot.
    const stop = pivot.table.subscribe(() => {
      stop();
      t.set("rank", 2, 10);
      t.append({ r: ["d"], p: ["y"], who: ["D"], rank: [9] });
    });
    t.append({ r: ["c"], p: ["x"], who: ["C"], rank: [0] });
    expect(pivot.failure?.limit).toBe("generatedColumns");
    expect(pivot.read().result(-1, -1, "lead")).toEqual({ state: "one", value: "C" });
  });

  it("retains only frozen result labels on disposal, regardless of source cardinality", () => {
    const retained = (length: number) => {
      const t = table({
        g: category(Array.from({ length }, (_, i) => `g${i % 2}`)),
        p: category(Array.from({ length }, (_, i) => `p${i % 4}`)),
        owner: category(Array.from({ length }, (_, i) => `owner-${i}`)),
        rank: Float64Array.from({ length }, (_, i) => i),
      });
      const view = rowView(t, { sort: [{ field: "rank", order: "descending" }] });
      const ops = { lead: first("owner"), tail: last("owner") };
      const totals = rowTotals(view, { ops: { lead: first("owner") } });
      const groups = groupRows(view, { by: ["g", "p"], ops });
      const pivot = pivotRows(view, { rows: "g", pivot: "p", ops, totals: true });
      const groupValues = () =>
        [0, 1].map((depth) =>
          Array.from({ length: groups.countAt(depth) }, (_, group) => [
            groups.result(group, "lead", depth),
            groups.result(group, "tail", depth),
          ]),
        );
      const pivotValues = () => {
        const read = pivot.read();
        return Array.from({ length: read.rowCount + 1 }, (_, r) =>
          Array.from({ length: read.values.length + 1 }, (_, c) => [
            read.result(r - 1, c - 1, "lead"),
            read.result(r - 1, c - 1, "tail"),
          ]),
        );
      };
      const before = [groupValues(), pivotValues()]; // caches column and grand folds
      expect(totals.result("lead")).toEqual({ state: "one", value: `owner-${length - 1}` });
      totals.dispose();
      groups.dispose();
      pivot.dispose();
      view.setQuery({});
      t.reset({ g: [], p: [], owner: [], rank: [] });
      expect(totals.result("lead")).toEqual({ state: "one", value: `owner-${length - 1}` });
      expect([groupValues(), pivotValues()]).toEqual(before);
      // Four leaves need first and last labels; parents and pivot folds reuse those labels.
      expect(levelsOf(groups as never)[0]!.aggregates[0]!.labels).toHaveLength(8);
      const bytes = [totals.byteLength, groups.byteLength, pivot.byteLength];
      expect(bytes.every((size) => size < 30_000)).toBe(true);
      view.dispose();
      return bytes;
    };
    expect(retained(100_000)).toEqual(retained(100));
  });

  it("let go of the view's order once disposed, keeping their results", () => {
    const t = table({ g: category(["a", "a"]), who: category(["A", "B"]), rank: [2, 1] });
    const groups = groupRows(rowView(t, { sort: [{ field: "rank" }] }), {
      by: ["g"],
      ops: { lead: first("who") },
    });
    expect(groups.result(0, "lead")).toEqual({ state: "one", value: "B" });
    groups.dispose();
    expect(levelsOf(groups as never).every((level) => level.order === tableOrder)).toBe(true);
    expect(groups.table.value("lead", 0)).toBe("B");
  });

  it("refuse only in derived tables, and keep a category's kind through their other operations", () => {
    const t = table({ g: category(["a", "a", "b"]), who: category(["zed", null, "Ann"]) });
    const derived = derive(t)
      .aggregate({
        by: ["g"],
        ops: { lead: first("who"), tail: last("who"), low: min("who"), high: max("who") },
      })
      .table();
    expect(derived.kind("lead")).toBe("category");
    expect(
      [0, 1].map((row) => [
        derived.value("lead", row),
        derived.value("tail", row),
        derived.value("low", row),
        derived.value("high", row),
      ]),
    ).toEqual([
      ["zed", null, "zed", "zed"],
      ["Ann", "Ann", "Ann", "Ann"],
    ]);
  });

  it("measure nothing of a category through lineage, building nothing to tell", () => {
    const t = table({
      g: category(["a", "a", "b"]),
      who: category(["zed", null, "Ann"]),
      v: [1, 2, 3],
    });
    const ops = { lead: first("who"), most: max("v"), sole: only("who") };
    const groups = groupRows(rowView(t), { by: ["g"], ops });
    const grouped = relationTo(groups.table, t)!;
    expect(grouped.measureOf("lead")).toBeUndefined();
    expect(grouped.measureOf("most")).toEqual({ op: "max", field: "v" });
    // Its contributors are the rows holding a label.
    expect(grouped.count(0, "sole")).toBe(1);
    expect(grouped.measureOf("sole")).toBeUndefined();
    const derived = relationTo(
      derive(t)
        .aggregate({ by: ["g"], ops: { lead: first("who"), most: max("v") } })
        .table(),
      t,
    )!;
    expect(derived.measureOf("lead")).toBeUndefined();
    expect(derived.measureOf("most")).toEqual({ op: "max", field: "v" });
    expect(derived.byteLength).toBe(0);
  });

  it("keep a missing group's raw null key, apart from a missing or several result", () => {
    const t = table({
      r: category(["a", null, null, "a"]),
      p: category([null, null, "x", "x"]),
      who: category(["(none)", "Ann", "Bo", null]),
    });
    const pivot = pivotRows(rowView(t), {
      rows: "r",
      pivot: "p",
      ops: { who: only("who") },
      totals: { row: true },
    });
    const crosstab = pivot.read();
    expect([0, 1].map((row) => crosstab.rowKey(row))).toEqual(["a", null]);
    // Missing pivot values come last.
    expect(crosstab.values).toEqual(["x", null]);
    const missing = crosstab.indexOf(null);
    // A real "(none)" is one value of the missing pivot value's column, never its key.
    expect(crosstab.result(0, missing, "who")).toEqual({ state: "one", value: "(none)" });
    expect(crosstab.result(1, missing, "who")).toEqual({ state: "one", value: "Ann" });
    expect(crosstab.result(0, crosstab.indexOf("x"), "who")).toEqual({ state: "none" });
    expect(crosstab.result(1, -1, "who")).toEqual({ state: "several" });
    expect(crosstab.result(-1, missing, "who")).toEqual({ state: "several" });
    const groups = groupRows(rowView(t), { by: ["r"], ops: { who: only("who") } });
    expect(groups.keyOf(1)).toEqual([null]);
    expect(groups.result(1, "who")).toEqual({ state: "several" });
    expect(groups.table.value("who", 1)).toBeNull();
  });
});
