import { describe, expect, it, vi } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { derive } from "../../src/data/derive.ts";
import { orderedTable } from "../../src/data/ordered.ts";
import { fromRows, type TableChange, table } from "../../src/data/table.ts";

describe("table()", () => {
  it("adopts typed arrays without copying", () => {
    const x = new Float64Array([1, 2, 3]);
    const t = table({ x });
    expect(t.numbers("x")).toBe(x);
    expect(t.kind("x")).toBe("number");
  });

  it("converts plain arrays, dates, and strings", () => {
    const t = table({
      n: [1, null, 3],
      d: [new Date(0), new Date(1000), null],
      c: ["a", "b", "a"],
    });
    expect(Array.from(t.numbers("n"))).toEqual([1, Number.NaN, 3]);
    expect(t.kind("d")).toBe("time");
    expect(Array.from(t.numbers("d"))).toEqual([0, 1000, Number.NaN]);
    expect(t.categories("c").dictionary).toEqual(["a", "b"]);
    expect(Array.from(t.categories("c").codes)).toEqual([0, 1, 0]);
    expect(t.value("n", 1)).toBeNull();
    expect(t.value("c", 2)).toBe("a");
  });

  it("reads instants from ISO 8601 strings with an offset, Dates, and epoch milliseconds", () => {
    const day = Date.UTC(2026, 0, 21);
    const minutes = (n: number) => day + n * 60_000;
    const t = table({
      t: time([
        "2026-01-21T09:30:00Z",
        "2026-01-21 09:30:00.25+0530",
        " 2026-01-21T09:30-08 ",
        new Date(1000),
        2000,
        null,
      ]),
    });
    expect(Array.from(t.numbers("t"))).toEqual([
      minutes(570),
      minutes(240) + 250,
      minutes(1050),
      1000,
      2000,
      Number.NaN,
    ]);
    expect(t.clock("t")).toBe("local");
  });

  it("reads times without a zone as written, wherever it runs", () => {
    const written = ["2026-03-08", "2026-03-08T02:30", "2026-03-08 02:30:15.1239", "2026-03", null];
    // New York has no 02:30 that night.
    vi.stubEnv("TZ", "America/New_York");
    const t = table({ t: time(written) });
    vi.unstubAllEnvs();
    const at = Date.UTC(2026, 2, 8);
    expect(Array.from(t.numbers("t"))).toEqual([
      at,
      at + 150 * 60_000,
      at + 150 * 60_000 + 15_123,
      Date.UTC(2026, 2, 1),
      Number.NaN,
    ]);
    expect(t.clock("t")).toBe("UTC");
    const refused = ["2026-02-30", "2026-13-01", "2026-01-21T25:00", "2026-01-21T", "1/21/2026"];
    refused.push("2026-01-21T09:30+05:90", "2026-01-21T09:30+24:00", " 2026-1-21 ");
    for (const text of refused)
      expect(() => table({ t: time([text]) }), text).toThrow("row 0: expected an ISO 8601 time");
    expect(() => table({ t: time(["2026-01-21", "tomorrow"]) })).toThrow(
      'Column "t": row 1: expected an ISO 8601 time, a Date, or epoch milliseconds; received "tomorrow"',
    );
  });

  it("reads holes as missing, and times from any list Float64Array.from takes", () => {
    // biome-ignore lint/suspicious/noSparseArray: a hole is what is read.
    expect([...table({ v: [1, , 3] }).numbers("v")]).toEqual([1, Number.NaN, 3]);
    for (const values of [{ length: 2, 0: 5, 1: 6 }, new Set([5, 6])])
      expect([...table({ t: time(values as never) }).numbers("t")]).toEqual([5, 6]);
  });

  it("reads numbers as categories with category()", () => {
    const t = table({
      year: category([2025, 2024, 2025, Number.NaN, null]),
      status: category(new Int32Array([200, 404, 200, 200, 404])),
      v: [1, 2, 3, 4, 5],
    });
    expect(t.kind("year")).toBe("category");
    // In order of first appearance, labeled as String writes them; NaN is missing.
    expect(t.categories("year").dictionary).toEqual(["2025", "2024"]);
    expect(Array.from(t.categories("year").codes)).toEqual([0, 1, 0, -1, -1]);
    expect(t.categories("status").dictionary).toEqual(["200", "404"]);
    expect(t.value("status", 1)).toBe("404");
    t.appendRow({ year: 2023, status: "500", v: 6 });
    t.set("year", 0, 2026);
    expect(t.categories("year").dictionary).toEqual(["2025", "2024", "2023", "2026"]);
    expect(t.value("status", 5)).toBe("500");
  });

  it("rejects columns of different lengths", () => {
    expect(() => table({ a: [1, 2], b: [1] })).toThrow(/expected 2/);
  });

  it("rejects unsupported values", () => {
    expect(() => table({ a: [true] as unknown as number[] })).toThrow(/Unsupported/);
  });
});

describe("options", () => {
  it("a function making a table does not take are refused, naming those it takes", () => {
    const columns = { x: [1, 2] };
    const typo = { maxRow: 1 };
    const message = (more = "") => `maxRow: no such option; it takes ${more}maxRows, name, origin`;
    expect(() => table(columns, typo as object)).toThrow(`table ${message()}`);
    expect(() => fromRows([{ x: 1 }], typo as object)).toThrow(
      `fromRows ${message("fields, types, ")}`,
    );
    expect(() => orderedTable(columns, { orderBy: "x", ...typo })).toThrow(
      `orderedTable ${message("orderBy, ")}`,
    );
    expect(() => derive(table(columns)).table({ maxRows: 1 } as object)).toThrow(
      "derive table maxRows: no such option; it takes name",
    );
  });
});

describe("append", () => {
  it("appends batches and grows capacity", () => {
    const t = table({ x: new Float64Array([0]), y: new Float64Array([10]) });
    for (let i = 1; i < 200; i++) t.append({ x: [i], y: [10 + i] });
    expect(t.length).toBe(200);
    expect(t.numbers("x")[199]).toBe(199);
    expect(t.numbers("y")[0]).toBe(10);
    expect(t.byteLength).toBeLessThanOrEqual(200 * 1.5 * 8 * 2 + 16);
  });

  it("never writes into adopted arrays", () => {
    const x = new Float64Array([1, 2, 3, 4]);
    const t = table({ x });
    t.dropFirst(3);
    t.append({ x: [5] });
    t.set("x", 0, 99);
    expect(Array.from(x)).toEqual([1, 2, 3, 4]);
    expect(Array.from(t.numbers("x"))).toEqual([99, 5]);
  });

  it("keeps a rolling window with maxRows", () => {
    const t = table({ x: [] as number[] }, { maxRows: 5 });
    for (let i = 0; i < 100; i++) t.appendRow({ x: i });
    expect(Array.from(t.numbers("x"))).toEqual([95, 96, 97, 98, 99]);
    expect(t.rowOffset).toBe(95);
    // Capacity stays bounded by the window, not by the number of appends.
    expect(t.byteLength).toBeLessThanOrEqual(64 * 8);
  });

  it("requires every field with equal lengths", () => {
    const t = table({ x: [1], y: [2] });
    expect(() => t.append({ x: [1] } as never)).toThrow(/all 2 fields/);
    expect(() => t.append({ x: [1, 2], y: [1] })).toThrow(/expected 2/);
  });

  it("takes times as ISO 8601 strings and Dates", () => {
    const t = table({ t: time(new Float64Array([0])), v: [1] });
    t.appendRow({ t: "1970-01-01T00:00:01Z", v: 2 });
    t.append({ t: [new Date(2000), "1970-01-01T00:00:03.000Z"], v: [3, 4] });
    t.set("t", 0, "1970-01-01T00:00:00.500Z");
    expect(Array.from(t.numbers("t"))).toEqual([500, 1000, 2000, 3000]);
    t.dropBefore("t", "1970-01-01T00:00:02Z");
    expect(t.length).toBe(2);
  });

  it("holds instants or times without a zone, as its first value is, and refuses the other", () => {
    const dates = table({ t: time([null, "2026-01-21"]), v: [1, 2] });
    const instants = table({ t: time([new Date(0)]), v: [1] });
    const noInstant = /holds times without a zone, and .* is an instant/;
    const noZone = /holds instants, and "2026-01-21" has no zone/;
    expect(() => time([1]) && table({ t: time(["2026-01-21", 5]) })).toThrow(noInstant);
    expect(() => dates.append({ t: ["2026-01-22", new Date(5)], v: [1, 2] })).toThrow(noInstant);
    expect(() => dates.append({ t: new Float64Array([5]), v: [1] })).toThrow(noInstant);
    expect(() => dates.set("t", 0, "2026-01-21T00:00Z")).toThrow(noInstant);
    expect(() => dates.reset({ t: time([5]), v: [1] })).toThrow(/must keep field "t" of times/);
    expect(() => instants.appendRow({ t: "2026-01-21", v: 1 })).toThrow(noZone);
    expect([dates.version, instants.version, dates.length]).toEqual([0, 0, 2]);
    // Tagged numbers, and rows without a time, fit.
    dates.append({ t: time(new Float64Array([5]), { naive: true }), v: [1] });
    dates.append({ t: [null], v: [1] });
    expect(dates.value("t", 2)).toBe(5);
    // A column that starts empty is what its first value says, and stays so.
    const late = orderedTable({ t: time([]), v: [] as number[] }, { orderBy: "t" });
    expect(late.clock("t")).toBeUndefined();
    late.append({ t: ["2026-01-22", "2026-01-21"], v: [2, 1] });
    late.reset({ t: [], v: [] });
    // Rows a full table never takes say nothing.
    const last = table({ t: time([]), v: [] as number[] }, { maxRows: 1 });
    last.append({ t: new Float64Array([5, Number.NaN]), v: [1, 2] });
    expect(last.clock("t")).toBeUndefined();
    expect(late.clock("t")).toBe("UTC");
  });

  it("changes nothing when a value is not of its field's kind", () => {
    const t = table({ t: time([0, 1]), v: [1, 2], c: ["a", "b"] }, { maxRows: 2 });
    const changes: TableChange[] = [];
    t.subscribe((change) => changes.push(change));
    // A batch that would drop rows to make room fails before dropping any.
    expect(() => t.append({ t: [2, "later"], v: [3, 4], c: ["c", "d"] })).toThrow(
      'append "t": row 1: expected an ISO 8601 time, a Date, or epoch milliseconds; received "later"',
    );
    expect(() => t.append({ t: [2], v: ["3" as never], c: ["c"] })).toThrow(
      'append "v": row 0: expected a number; received "3"',
    );
    expect(() => t.replace(0, { t: ["2026-13-45"] })).toThrow(/^replace "t": row 0: expected/);
    // Categories take strings and numbers only.
    expect(() => t.append({ t: [2], v: [3], c: [Object.create(null)] })).toThrow(
      'append "c": row 0: expected a string or number; received {}',
    );
    expect(() => t.replace(0, { c: [true as never] })).toThrow(
      /^replace "c": row 0: expected a string/,
    );
    expect(t.categories("c").dictionary).toEqual(["a", "b"]);
    expect(t.length).toBe(2);
    expect(Array.from(t.numbers("t"))).toEqual([0, 1]);
    expect(Array.from(t.numbers("v"))).toEqual([1, 2]);
    expect(changes).toEqual([]);
    // Dates are read as Date reads them, so what was checked is what is written.
    class Fickle extends Date {
      #reads = 0;
      override getTime(): number {
        if (this.#reads++ > 0) throw new Error("read twice");
        return super.getTime();
      }
    }
    t.append({ t: [new Fickle(5)], v: [5], c: ["e"] });
    expect(t.value("t", 1)).toBe(5);
  });

  it("makes empty arrays number fields, and says how to start text when text arrives", () => {
    // An empty array carries no element type, whatever its TypeScript type.
    const t = table({ label: [] as string[], at: [] as number[], tag: category([]) });
    expect(t.kind("label")).toBe("number");
    expect(t.kind("tag")).toBe("category");
    const fix = "; an empty array makes a number column, so start text with category([])";
    expect(() => t.append({ label: ["peak"], at: [1], tag: ["a"] })).toThrow(
      `append "label": row 0: expected a number; received "peak"${fix}`,
    );
    expect(() => t.reset({ label: ["peak"], at: [1], tag: ["a"] })).toThrow(
      `reset() must keep field "label" as number${fix}`,
    );
    // Once the table has rows, text is plainly of the wrong kind.
    t.append({ label: [null as never], at: [1], tag: ["a"] });
    expect(() => t.append({ label: ["peak"], at: [2], tag: ["b"] })).toThrow(
      'append "label": row 0: expected a number; received "peak"',
    );
    expect(() => t.append({ label: ["peak"], at: [2], tag: ["b"] })).not.toThrow(fix);
    expect(() => t.set("label", 0, "peak")).not.toThrow(fix);
    t.append({ label: [3], at: [2], tag: ["b"] });
    expect(t.categories("tag").dictionary).toEqual(["a", "b"]);
    // An empty column made as times is plainly of the wrong kind for text.
    const times = table({ date: time([]) });
    expect(() => times.reset({ date: category(["peak"]) })).toThrow(
      'reset() must keep field "date" as time',
    );
    expect(() => times.reset({ date: category(["peak"]) })).not.toThrow(fix);
  });

  it("extends category dictionaries", () => {
    const t = table({ c: ["a"] });
    t.append({ c: ["b", null, "a"] });
    expect(t.categories("c").dictionary).toEqual(["a", "b"]);
    expect(Array.from(t.categories("c").codes)).toEqual([0, 1, -1, 0]);
  });

  it("reports changes to subscribers", () => {
    const t = table({ x: [1, 2, 3] }, { maxRows: 4 });
    const changes: TableChange[] = [];
    const unsubscribe = t.subscribe((change) => changes.push(change));
    t.append({ x: [4, 5] });
    t.set("x", 0, 7);
    unsubscribe();
    t.dropFirst(1);
    expect(changes).toEqual([
      { dropped: 1, appended: 2, updated: null, fields: [], reset: false },
      { dropped: 0, appended: 0, updated: { start: 0, end: 1 }, fields: ["x"], reset: false },
    ]);
    expect(t.version).toBe(3);
  });
});

describe("drops and updates", () => {
  it("drops rows before a value of a sorted field", () => {
    const t = table({ t: [10, 20, 30, 40], v: [1, 2, 3, 4] });
    t.dropBefore("t", 25);
    expect(Array.from(t.numbers("t"))).toEqual([30, 40]);
    expect(Array.from(t.numbers("v"))).toEqual([3, 4]);
    expect(t.rowOffset).toBe(2);
  });

  it("refuses dropBefore on unsorted fields", () => {
    const t = table({ t: [3, 1, 2] });
    expect(() => t.dropBefore("t", 2)).toThrow(/sorted/);
  });

  it("replaces ranges and whole columns", () => {
    const t = table({ x: [1, 2, 3, 4] });
    t.replace(1, { x: [20, 30] });
    expect(Array.from(t.numbers("x"))).toEqual([1, 20, 30, 4]);
    t.setColumn("x", [5, 6, 7, 8]);
    expect(Array.from(t.numbers("x"))).toEqual([5, 6, 7, 8]);
    expect(() => t.replace(3, { x: [1, 2] })).toThrow(/out of bounds/);
    expect(() => t.setColumn("x", [1])).toThrow(/needs 4/);
  });

  it("resets all data and keeps the schema", () => {
    const t = table({ x: [1, 2], c: ["a", "b"] });
    t.reset({ x: [3, 4, 5], c: ["z", "z", "y"] });
    expect(t.length).toBe(3);
    expect(t.categories("c").dictionary).toEqual(["z", "y"]);
    expect(() => t.reset({ x: ["no"], c: ["a"] } as never)).toThrow(/keep field "x"/);
  });

  it("accepts numeric arrays when resetting time fields", () => {
    const t = table({ t: time(new Float64Array([1, 2])) });
    t.reset({ t: new Float64Array([3, 4, 5]) });
    expect(t.kind("t")).toBe("time");
    expect(t.length).toBe(3);
  });
});

describe("sortedness and extents", () => {
  it("tracks sortedness across appends", () => {
    const t = table({ x: [1, 2, 3] });
    expect(t.isSorted("x")).toBe(true);
    t.append({ x: [3, 4] });
    expect(t.isSorted("x")).toBe(true);
    t.append({ x: [0] });
    expect(t.isSorted("x")).toBe(false);
  });

  it("treats NaN as unsorted", () => {
    expect(table({ x: [1, Number.NaN, 3] }).isSorted("x")).toBe(false);
  });

  it("computes extents of finite values", () => {
    const t = table({ y: [3, Number.NaN, -1, Number.POSITIVE_INFINITY, 7] });
    expect(t.extent("y")).toEqual([-1, 7]);
    expect(table({ y: [Number.NaN] }).extent("y")).toBeUndefined();
    t.append({ y: [100] });
    expect(t.extent("y")).toEqual([-1, 100]);
    // Rows that leave take their values with them.
    t.dropFirst(3);
    expect(t.extent("y")).toEqual([7, 100]);
  });

  it("follows a rolling window's extremes as they leave", () => {
    const t = table({ y: [9, 5, 1, 4] }, { maxRows: 4 });
    const seen = [t.extent("y")];
    for (const y of [6, 3, 2, -1]) {
      t.append({ y: [y] });
      seen.push(t.extent("y"));
    }
    expect(seen).toEqual([
      [1, 9],
      [1, 6],
      [1, 6],
      [2, 6],
      [-1, 6],
    ]);
    // A zero is 0, read anew or kept through a drop.
    t.append({ y: [-0, 0, 1, -0] });
    expect(t.extent("y")).toEqual([0, 1]);
    t.append({ y: [2] });
    expect(t.extent("y")).toEqual([0, 2]);
  });

  it("computes extents of rows that come after none, or none finite", () => {
    const t = table({ y: [Number.NaN, Number.NaN] });
    expect(t.extent("y")).toBeUndefined();
    t.append({ y: [2] });
    expect(t.extent("y")).toEqual([2, 2]);
    t.dropFirst(3);
    expect(t.extent("y")).toBeUndefined();
  });
});

describe("fromRows()", () => {
  it("converts row objects into columns", () => {
    const rows = [
      { when: new Date(1000), value: 1, host: "a", nested: { skip: true } },
      { when: new Date(2000), value: 2, host: "b", nested: { skip: true } },
    ];
    const t = fromRows(rows);
    expect(t.fields()).toEqual(["when", "value", "host"]);
    expect(t.kind("when")).toBe("time");
    expect(Array.from(t.numbers("value"))).toEqual([1, 2]);
    expect(t.categories("host").dictionary).toEqual(["a", "b"]);
  });

  it("reads properties as the kinds `types` gives them", () => {
    const rows = [
      { at: 1_000, iso: "1970-01-01T00:00:02Z", status: 200, value: 1 },
      { at: 3_000, iso: null, status: 404, value: 2 },
    ];
    const t = fromRows(rows, { types: { at: "time", iso: "time", status: "category" } });
    expect([t.kind("at"), t.kind("iso"), t.kind("status"), t.kind("value")]).toEqual([
      "time",
      "time",
      "category",
      "number",
    ]);
    expect(Array.from(t.numbers("iso"))).toEqual([2000, Number.NaN]);
    expect(t.categories("status").dictionary).toEqual(["200", "404"]);
    // Strings stay categories unless typed as times.
    expect(fromRows(rows).kind("iso")).toBe("category");
    expect(() => fromRows(rows, { types: { at: "date" } as never })).toThrow(
      'fromRows types.at: expected "number", "time", or "category"; received "date"',
    );
    expect(() => fromRows([{ at: "soon" }], { types: { at: "time" } })).toThrow(
      'fromRows "at": row 0: expected an ISO 8601 time',
    );
    // Rows are read some at a time, whichever field they are read for.
    const many = Array.from({ length: 600 }, (_, i) => ({ i, half: i / 2 }));
    expect(Array.from(fromRows(many).numbers("half"))).toEqual(many.map(({ half }) => half));
    expect(() => fromRows([...many, { i: "x" as never, half: 0 }])).toThrow(
      'fromRows "i": row 600: expected a number; received "x"',
    );
  });

  it("finds fields in every row, in the order met, by their first value", () => {
    class Order {
      id = "a";
      get total() {
        return 1;
      }
    }
    const rows = [
      { at: 1, note: null },
      { late: 7, at: 2, flag: true, note: null },
      { at: 3, flag: false, label: "x", when: new Date(5) },
    ];
    const t = fromRows<Record<string, unknown>>(rows);
    expect(t.fields().map((field) => [field, t.kind(field)])).toEqual([
      ["at", "number"],
      ["note", "number"],
      ["late", "number"],
      ["label", "category"],
      ["when", "time"],
    ]);
    expect(Array.from(t.numbers("late"))).toEqual([Number.NaN, 7, Number.NaN]);
    expect([0, 1, 2].map((row) => t.value("label", row))).toEqual([null, null, "x"]);
    // An object's own properties, as they stand in it, and what is picked from it.
    expect(fromRows([new Order()]).fields()).toEqual(["id"]);
    expect(fromRows([new Order()], { fields: ["total"] }).numbers("total")[0]).toBe(1);
  });

  it("takes names every object has as a row's where they are its own", () => {
    const rows = JSON.parse(
      '[{"driver":"HAM"},{"driver":"VER","constructor":"Red Bull","__proto__":3}]',
    );
    const t = fromRows<Record<string, unknown>>(rows);
    expect(t.fields()).toEqual(["driver", "constructor", "__proto__"]);
    expect([0, 1].map((row) => t.value("constructor", row))).toEqual([null, "Red Bull"]);
    expect([0, 1].map((row) => t.value("__proto__", row))).toEqual([null, 3]);
  });

  it("makes the fields types declares, whatever the rows have", () => {
    const types = { at: "time", status: "category" } as const;
    const empty = fromRows([] as { at: string; status: number }[], { types });
    expect([empty.length, empty.kind("at"), empty.kind("status")]).toEqual([0, "time", "category"]);
    const lacking = fromRows<Record<string, unknown>>([{ v: 1 }], { types });
    expect(lacking.fields()).toEqual(["v", "at", "status"]);
    expect(lacking.value("status", 0)).toBeNull();
    // Fields still pick, of what a table holds.
    expect(() => fromRows([{ v: true }], { fields: ["v"] as never })).toThrow(
      'fromRows fields: "v" holds no numbers, strings, or Dates; leave it out',
    );
    expect(fromRows([{ v: 1 }], { fields: ["v"], types: types }).fields()).toEqual(["v"]);
  });
});

describe("row identities", () => {
  it("keep a row's identity across appends and drops, until a reset", () => {
    const t = table({ x: [1, 2, 3] }, { maxRows: 3 });
    expect([0, 1, 2].map((p) => t.identity(p))).toEqual([0, 1, 2]);
    t.append({ x: [4] });
    // Row 1 then is row 0 now: the same identity.
    expect(t.identity(0)).toBe(1);
    expect(t.positionOf(1, 0)).toBe(0);
    expect(t.positionOf(3, 0)).toBe(2);
    // Dropped, not yet added, or of another generation: none.
    expect(t.positionOf(0, 0)).toBe(-1);
    expect(t.positionOf(4, 0)).toBe(-1);
    expect(t.positionOf(1.5, 0)).toBe(-1);
    t.reset({ x: [9, 8] });
    expect(t.generation).toBe(1);
    expect(t.identity(0)).toBe(0);
    expect(t.positionOf(1, 0)).toBe(-1);
    expect(t.positionOf(1, 1)).toBe(1);
  });
});
