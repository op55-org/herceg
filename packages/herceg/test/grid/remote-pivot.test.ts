// Remote pivots: the reference source's answers to Novi's pivot and the
// design's worked example, named aggregates at every level, a source's own
// text order, and the windowed model over them (generated columns, the
// bound, the notice, sorting by header, selection, blocks of one snapshot,
// and failures). Expected values are written out by hand.

import { afterEach, describe, expect, it } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { validateGridQuery } from "../../src/grid/pivot-query.ts";
import {
  checkPivotWindow,
  type PivotRequest,
  type PivotWindow,
} from "../../src/grid/pivot-source.ts";
import type { GridPivotQuery, GridRecordQuery } from "../../src/grid/query.ts";
import {
  createRemotePivotModel,
  type RemotePivotModel,
  type RemotePivotModelOptions,
} from "../../src/grid/remote-pivot.ts";
import { remoteSelectionStore } from "../../src/grid/remote-selection.ts";
import { type GridSource, GridSourceError, type RowsRequest } from "../../src/grid/source.ts";

const DAY = 86_400_000;
const JAN = Date.UTC(2025, 0, 1);
const FEB = Date.UTC(2025, 1, 1);
const MAR = Date.UTC(2025, 2, 1);
const APR = Date.UTC(2025, 3, 1);

/** Novi's orders: six, twenty days apart from 1 January 2025 UTC. */
const orders = () =>
  table({
    id: [1, 2, 3, 4, 5, 6],
    placed: time([0, 20, 40, 60, 80, 100].map((d) => JAN + d * DAY)),
    region: category(["N", "S", "N", "S", "N", "S"]),
    amount: [10, 20, 30, 40, 50, 60],
  });

/** 300 regions, each with an order in January and one in February. */
const regions = () => {
  const n = 600;
  return table({
    id: Array.from({ length: n }, (_, i) => i),
    placed: time(Array.from({ length: n }, (_, i) => (i % 2 === 0 ? JAN : FEB))),
    region: category(Array.from({ length: n }, (_, i) => `r${String(i >> 1).padStart(3, "0")}`)),
    amount: Array.from({ length: n }, (_, i) => i),
  });
};

const MONTH = { field: "placed", unit: "month" } as const;
const SALES = [{ op: "sum", field: "amount", as: "sales" }] as const;
/** Novi's pivot: regions down, months across, sums. */
const NOVI = { by: ["region"], across: MONTH, aggregate: SALES } as const;

const signal = new AbortController().signal;

const request = (source: GridSource, pivot: object, extra: Partial<PivotRequest> = {}) =>
  ({
    query: { version: 1, source: source.schema.source, pivot } as GridPivotQuery,
    revision: 1,
    schemaVersion: source.schema.version,
    snapshot: null,
    offset: 0,
    limit: 100,
    ...extra,
  }) satisfies PivotRequest;

/** A window of a pivot from a new snapshot, released after. */
const ask = async (source: GridSource, pivot: object, extra: Partial<PivotRequest> = {}) => {
  const answer = await source.pivot!(request(source, pivot, extra), signal);
  source.release?.(answer.snapshot);
  const { snapshot: _, revision: __, kind: ___, ...rest } = answer;
  return rest;
};

describe("the reference source's pivots", () => {
  it("answer Novi's pivot, with totals only as asked", async () => {
    const source = memorySource(orders(), { key: "id" });
    expect(await ask(source, NOVI)).toEqual({
      offset: 0,
      length: 2,
      total: 2,
      across: [JAN, FEB, MAR, APR],
      acrossCount: 4,
      truncated: false,
      rows: [
        { key: ["N"], cells: [[10], [30], [50], null] },
        { key: ["S"], cells: [[20], null, [40], [60]] },
      ],
    });
    const totals = await ask(source, { ...NOVI, totals: true });
    expect(totals.rows.map(({ rowTotals }) => rowTotals)).toEqual([[90], [120]]);
    expect([totals.columnTotals, totals.grandTotal]).toEqual([[[30], [30], [90], [60]], [210]]);
    // Each alone: the totals row, or the total columns; the grand total is
    // where they meet, so it comes with both.
    const row = await ask(source, { ...NOVI, totals: { row: true } });
    expect([row.rows[0]!.rowTotals, row.columnTotals, row.grandTotal]).toEqual([
      undefined,
      [[30], [30], [90], [60]],
      undefined,
    ]);
    const columns = await ask(source, { ...NOVI, totals: { columns: true } });
    expect([columns.rows[1]!.rowTotals, columns.columnTotals]).toEqual([[120], undefined]);
  });

  it("answer the design's worked example: two months kept, sorted on February", async () => {
    const source = memorySource(orders(), { key: "id" });
    const pivot = {
      ...NOVI,
      totals: true,
      maxKeys: 2,
      sort: [{ across: FEB, aggregate: "sales", order: "descending" }],
    };
    const first = await source.pivot!(request(source, pivot, { limit: 1 }), signal);
    expect(first).toMatchObject({
      offset: 0,
      length: 1,
      total: 2,
      across: [JAN, FEB],
      acrossCount: 4,
      truncated: true,
      rows: [{ key: ["N"], cells: [[10], [30]], rowTotals: [90] }],
      columnTotals: [[30], [30]],
      grandTotal: [210],
    });
    // The second row from the same snapshot: South has no February orders, and
    // its total still counts March and April.
    const second = await source.pivot!(
      request(source, pivot, { offset: 1, limit: 1, snapshot: first.snapshot }),
      signal,
    );
    source.release(first.snapshot);
    expect(second.rows).toEqual([{ key: ["S"], cells: [[20], null], rowTotals: [120] }]);
    expect([second.across, second.columnTotals, second.grandTotal]).toEqual([
      first.across,
      first.columnTotals,
      first.grandTotal,
    ]);
  });

  it("keep the last keys in descending order, and say how many there are", async () => {
    const source = memorySource(orders(), { key: "id" });
    const answer = await ask(source, { ...NOVI, acrossOrder: "descending", maxKeys: 2 });
    expect([answer.across, answer.acrossCount, answer.truncated]).toEqual([[APR, MAR], 4, true]);
    expect(answer.rows).toEqual([
      { key: ["N"], cells: [null, [50]] },
      { key: ["S"], cells: [[60], [40]] },
    ]);
  });

  it("take sort keys across as JSON carries them: infinities spelled out", () => {
    const schema = memorySource(orders(), { key: "id" }).schema;
    const sorted = (across: unknown) => ({
      version: 1,
      source: schema.source,
      pivot: {
        by: ["region"],
        across: "amount",
        aggregate: SALES,
        sort: [{ across, aggregate: "sales" }],
      },
    });
    // A bare infinity would cross JSON as null, another key.
    for (const bare of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN])
      expect(() => validateGridQuery(sorted(bare), schema)).toThrow(
        'an infinity as { number: "+infinity" }',
      );
    // A function's tag would not cross it at all.
    const callable = Object.assign(() => {}, { number: "+infinity" });
    expect(() => validateGridQuery(sorted(callable), schema)).toThrow("pivot.sort[0].across");
    const spelled = validateGridQuery(sorted({ number: "-infinity" }), schema);
    expect(JSON.parse(JSON.stringify(spelled))).toEqual(spelled);
  });

  it("refuse places past the safe integers", async () => {
    const source = memorySource(orders(), { key: "id" });
    await expect(ask(source, NOVI, { offset: 2 ** 53 })).rejects.toMatchObject({
      code: "invalid-query",
    });
  });
});

describe("named aggregates", () => {
  // One order in the North, three in the South: the mean of every order
  // (32.5) is not the mean of the regions' means (25), and two regions'
  // customers (1 and 3) are three customers together, not four.
  const data = () =>
    table({
      id: [1, 2, 3, 4],
      placed: time([JAN, JAN, FEB, FEB]),
      region: category(["N", "S", "S", "S"]),
      customer: category(["a", "b", "a", "c"]),
      amount: [10, 20, 40, 60],
    });
  const NAMED = [{ aggregate: "average" }, { aggregate: "customers", as: "buyers" }] as const;
  const named = () =>
    memorySource(data(), {
      key: "id",
      aggregates: [
        {
          name: "average",
          kind: "number",
          display: { label: "Average amount" },
          reduce: (rows, t) => {
            const amount = t.numbers("amount");
            let sum = 0;
            for (const row of rows) sum += amount[row]!;
            return rows.length === 0 ? Number.NaN : sum / rows.length;
          },
        },
        {
          name: "customers",
          kind: "number",
          reduce: (rows, t) => {
            const { codes } = t.categories("customer");
            return new Set(Array.from(rows, (row) => codes[row])).size;
          },
        },
      ],
    });

  it("are declared in the schema, without how the source computes them", () => {
    expect(named().schema.aggregates).toEqual([
      { name: "average", kind: "number", display: { label: "Average amount" } },
      { name: "customers", kind: "number" },
    ]);
    // A display's words go in the display.
    expect(() =>
      memorySource(data(), {
        aggregates: [{ name: "n", kind: "number", label: "N", reduce: () => 0 } as never],
      }),
    ).toThrow(
      "memorySource aggregates[0].label: not part of a declaration; give name, kind, display, and reduce",
    );
  });

  it("keeps prototype methods alongside object-literal reducers", async () => {
    class Producer {
      name = "held";
      kind = "number" as const;
      reduce(rows: Uint32Array) {
        return rows.length;
      }
    }
    const source = memorySource(data(), {
      aggregates: [
        new Producer(),
        { name: "double", kind: "number", reduce: (rows) => 2 * rows.length },
      ],
    });
    try {
      const answer = await ask(source, {
        ...NOVI,
        aggregate: [{ aggregate: "held", as: "n" }, { aggregate: "double" }],
        totals: true,
      });
      expect(answer.rows[0]!.cells[0]).toEqual([1, 2]);
      expect(answer.grandTotal).toEqual([4, 8]);
    } finally {
      source.dispose();
    }
  });

  it("rejects a reducer returning a value of the wrong kind", async () => {
    const source = memorySource(data(), {
      aggregates: [{ name: "colour", kind: "category", reduce: () => 42 } as never],
    });
    try {
      await expect(ask(source, { ...NOVI, aggregate: [{ aggregate: "colour" }] })).rejects.toThrow(
        /aggregate "colour": reduce gave 42; give a label/,
      );
    } finally {
      source.dispose();
    }
  });

  it("are computed from the records at every level of a pivot", async () => {
    const answer = await ask(named(), {
      by: ["region"],
      across: MONTH,
      aggregate: NAMED,
      totals: true,
    });
    expect(answer.rows).toEqual([
      { key: ["N"], cells: [[10, 1], null], rowTotals: [10, 1] },
      {
        key: ["S"],
        cells: [
          [20, 1],
          [50, 2],
        ],
        rowTotals: [40, 3],
      },
    ]);
    // February's customers are a and c; every order's are a, b, and c.
    expect(answer.columnTotals).toEqual([
      [15, 2],
      [50, 2],
    ]);
    expect(answer.grandTotal).toEqual([32.5, 3]);
  });

  it("are computed from the records in a group query and its totals too", async () => {
    const source = named();
    const query = {
      version: 1,
      source: source.schema.source,
      group: { by: ["region"], aggregate: NAMED },
    } as GridRecordQuery;
    const rows: RowsRequest = {
      query,
      revision: 1,
      schemaVersion: source.schema.version,
      snapshot: null,
      parent: [],
      offset: 0,
      limit: 10,
      fields: [],
    };
    const groups = await source.rows(rows, signal);
    expect(groups.kind).toBe("groups");
    expect(Array.from(groups.columns.average as Float64Array)).toEqual([10, 40]);
    expect(Array.from(groups.columns.buyers as Float64Array)).toEqual([1, 3]);
    const totals = await source.totals(
      {
        query,
        revision: 1,
        schemaVersion: source.schema.version,
        snapshot: groups.snapshot,
        aggregate: NAMED,
      },
      signal,
    );
    source.release(groups.snapshot);
    expect(Array.from(totals.columns.average as Float64Array)).toEqual([32.5]);
    expect(Array.from(totals.columns.buyers as Float64Array)).toEqual([3]);
  });

  it("show as value columns of a remote pivot, written by their display", async () => {
    const m = model({
      source: named(),
      query: { pivot: { by: ["region"], across: MONTH, aggregate: NAMED, totals: true } },
    });
    await settle();
    expect(titles(m)).toEqual([
      "region",
      "Average amount",
      "buyers",
      "Average amount",
      "buyers",
      "Average amount",
      "buyers",
    ]);
    expect(texts(m)).toEqual([
      ["N", "10", "1", "", "", "10", "1"],
      ["S", "20", "1", "50", "2", "40", "3"],
    ]);
    expect(totalsTexts(m)).toEqual(["Total", "15", "2", "50", "2", "32.5", "3"]);
  });
});

describe("a source's own text order", () => {
  // One region, with a customer under every key across.
  const window = (across: (string | null)[]): PivotWindow => ({
    kind: "pivot",
    revision: 1,
    snapshot: "s1",
    offset: 0,
    length: 1,
    total: 1,
    across,
    truncated: false,
    rows: [{ key: ["N"], cells: across.map(() => [1]) }],
  });
  const pivot = { by: ["region"], across: "customer", aggregate: [{ op: "count", as: "n" }] };
  const schema = (textOrder: "utf16" | "source") => ({
    fields: { region: "category", customer: "category" } as const,
    textOrder,
  });
  const query = {
    query: { version: 1, source: "orders", pivot } as GridPivotQuery,
    revision: 1,
    schemaVersion: "1",
    snapshot: null,
    offset: 0,
    limit: 10,
  } satisfies PivotRequest;

  it("is taken for keys across, which are still none twice and missing last", () => {
    // A case-insensitive collation puts "b" before "C".
    const keys = ["a", "b", "C", null];
    expect(() => checkPivotWindow(window(keys), query, schema("utf16"))).toThrow(
      "keys across out of ascending order",
    );
    expect(checkPivotWindow(window(keys), query, schema("source")).meta.across).toEqual(keys);
    expect(() => checkPivotWindow(window(["a", "b", "a"]), query, schema("source"))).toThrow(
      'the key across "a" of "customer" twice',
    );
    expect(() => checkPivotWindow(window([null, "a"]), query, schema("source"))).toThrow(
      "out of ascending order",
    );
  });

  it("holds the rows and keys a pivot can have, whatever the order", () => {
    const answer = window(["a", "b"]);
    const checked = (changed: Partial<PivotWindow>) => () =>
      checkPivotWindow({ ...answer, ...changed }, query, schema("source"));
    expect(checked({ length: 0, total: 0, rows: [] })).toThrow("has keys across but no rows");
    expect(checked({ across: [], rows: [{ key: ["N"], cells: [] }] })).toThrow(
      "has 1 rows but no keys across",
    );
    expect(checked({ rows: [{ key: ["N"], cells: [null, null] }] })).toThrow(
      "with no cell, though no keys across were left out",
    );
  });
});

const models: RemotePivotModel[] = [];
afterEach(() => {
  for (const m of models.splice(0)) m.dispose();
});

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

type ModelOptions = Omit<RemotePivotModelOptions, "source" | "query"> & {
  source?: GridSource;
  query?: object;
};

const model = ({ source, query, ...options }: ModelOptions = {}) => {
  const m = createRemotePivotModel({
    source: source ?? memorySource(orders(), { key: "id" }),
    query: (query ?? { pivot: NOVI }) as RemotePivotModelOptions["query"],
    locale: "en-US",
    ...options,
  });
  m.setViewport(800, 600);
  models.push(m);
  return m;
};

/** An export's lines, each a list of its cells. */
const csv = async (blob: Blob) =>
  (await blob.text())
    .split("\r\n")
    .filter((line) => line !== "")
    .map((line) => line.split(","));

const titles = (m: RemotePivotModel) => m.columnLayout.map(({ title }) => title);
const texts = (m: RemotePivotModel, rows = m.rowCount) =>
  Array.from({ length: rows }, (_, r) => m.columnLayout.map((_, c) => m.textAt(r, c)));
const totalsTexts = (m: RemotePivotModel) =>
  m.columnLayout.map((_, c) => m.totalsRow!.cellAt(c).text);
const width = (m: RemotePivotModel, id: string) =>
  m.columnLayout.find((column) => column.id === id)?.width;
const idOf = (m: RemotePivotModel, title: string) =>
  m.columnLayout.find((column) => column.title === title)!.id;

/**
 * A source that records the pivots asked of it, the snapshots it answered
 * from and released, and the most requests in flight at once; while
 * `gate.held`, its answers wait.
 */
const recorded = (data = orders(), change: (window: PivotWindow) => PivotWindow = (w) => w) => {
  const memory = memorySource(data, { key: "id" });
  const asked: PivotRequest[] = [];
  const answered: string[] = [];
  const released: string[] = [];
  const flight = { now: 0, most: 0 };
  const gate: { held: Promise<void> | null; open(): void } = { held: null, open() {} };
  const hold = () => {
    gate.held = new Promise((resolve) => {
      gate.open = () => {
        gate.held = null;
        resolve();
      };
    });
  };
  const source: GridSource = {
    schema: memory.schema,
    rows: (request, signal) => memory.rows(request, signal),
    pivot: async (request, signal) => {
      asked.push(request);
      flight.most = Math.max(flight.most, ++flight.now);
      try {
        if (gate.held) await gate.held;
        const answer = change(await memory.pivot(request, signal));
        answered.push(answer.snapshot);
        return answer;
      } finally {
        flight.now--;
      }
    },
    release: (snapshot) => {
      released.push(snapshot);
      memory.release(snapshot);
    },
  };
  return { source, memory, asked, answered, released, flight, gate, hold };
};

/** A source whose answers wait to be let through, in order. */
const held = () => {
  const memory = memorySource(orders(), { key: "id" });
  const pending: { request: PivotRequest; go: () => void; fail: (error: unknown) => void }[] = [];
  const source: GridSource = {
    schema: memory.schema,
    rows: (request, signal) => memory.rows(request, signal),
    pivot: (request) =>
      new Promise((resolve, reject) => {
        pending.push({
          request,
          // Answered whether aborted or not, as a server might.
          go: () => resolve(memory.pivot(request, new AbortController().signal)),
          fail: reject,
        });
      }),
    release: (snapshot) => memory.release(snapshot),
  };
  return { source, pending };
};

describe("remote pivot models", () => {
  it("open at the left edge with the field down pinned and total columns after the keys", async () => {
    const keys = Array.from({ length: 40 }, (_, i) => `k${String(i).padStart(2, "0")}`);
    const wide = table({
      id: keys.map((_, i) => i),
      down: category(keys.map((_, i) => (i % 2 === 0 ? "a" : "b"))),
      across: category(keys),
      amount: keys.map((_, i) => i),
    });
    const m = model({
      source: memorySource(wide, { key: "id" }),
      query: { pivot: { by: ["down"], across: "across", aggregate: SALES, totals: true } },
    });
    m.setColumns([{ field: "down", pin: "left" }]);
    await settle();
    expect(m.columnLayout.length).toBe(42);
    expect(m.left).toBe(0);
  });

  it("restore a whole saved layout before the first answer, however few columns are generated yet", async () => {
    const keys = Array.from({ length: 64 }, (_, i) => `k${String(i).padStart(2, "0")}`);
    const wide = table({
      id: keys.map((_, i) => i),
      down: category(keys.map((_, i) => (i % 2 === 0 ? "a" : "b"))),
      across: category(keys),
      amount: keys.map((_, i) => i),
    });
    const options = {
      source: memorySource(wide, { key: "id" }),
      query: {
        pivot: {
          by: ["down"],
          across: "across",
          aggregate: [...SALES, { op: "count", as: "records" }],
          totals: true,
        },
      },
      aggregates: { records: { hidden: true } },
    } as const;
    const first = model(options);
    await settle();
    // The field down, two columns for each of 64 keys, and two totals.
    expect(first.columns).toHaveLength(131);
    // Every width of its own, one column pinned, one count shown, and one key moved to the end.
    const [moved, ...rest] = first.columns.slice(1);
    const saved = [first.columns[0]!, ...rest, moved!].map(({ id, hidden }, i) => ({
      field: id,
      id,
      width: 100 + i,
      ...(i === 0 && { pin: "left" as const }),
      ...(hidden && i !== 5 && { hidden }),
    }));
    expect(saved.filter(({ hidden }) => hidden)).toHaveLength(64);
    const layout = (m: RemotePivotModel) =>
      m.columns.map(({ id, width, pin, hidden }) => ({ id, width, pin, hidden }));
    const wanted = saved.map(({ id, width, pin, hidden }) => ({ id, width, pin, hidden }));

    const second = model(options);
    second.setColumns(saved);
    // Generated again before the answer, which must not forget them either.
    second.update({ messages: {} });
    expect(second.columns).toHaveLength(3);
    await settle();
    expect(layout(second)).toEqual(wanted);

    // An export asked for before the first answer lays its columns out so too.
    const third = model(options);
    third.setColumns(saved);
    const exported = await exportGrid(third);
    expect(await exported.text()).toBe(await (await exportGrid(second)).text());
  });

  it("hold a layout given for its keys however many others come between", async () => {
    // 64 keys of a set, as many others in the next, one in the third.
    const across = (["a", "b", "c"] as const).flatMap((set) =>
      Array.from({ length: set === "c" ? 1 : 64 }, (_, i) => ({ set, key: `${set}${i + 10}` })),
    );
    const source = memorySource(
      table({
        id: across.map((_, i) => i),
        down: category(across.map(() => "x")),
        set: category(across.map(({ set }) => set)),
        across: category(across.map(({ key }) => key)),
        amount: across.map((_, i) => i),
      }),
      { key: "id" },
    );
    const of = (set: string) => ({
      filter: ["==", ["field", "set"], set],
      pivot: {
        by: ["down"],
        across: "across",
        aggregate: [...SALES, { op: "count", as: "records" }],
        totals: true,
      },
    });
    const m = model({
      source,
      query: of("a") as never,
      aggregates: { records: { hidden: true } },
    });
    await settle();
    expect(m.columns).toHaveLength(131);
    const named = (title: string) => m.columns.find((column) => column.title === title)!;
    // Every width of its own, a key moved to the end, a hidden count shown, a sum hidden.
    const [shown, hid] = [named("a10, records").id, named("a11").id];
    const [moved, ...rest] = m.columns.slice(1);
    m.setColumns(
      [m.columns[0]!, ...rest, moved!].map(({ id, hidden }, i) => ({
        field: id,
        id,
        width: 100 + i,
        ...((id === shown ? false : id === hid || hidden) && { hidden: true }),
      })),
    );
    // One the user changes afterwards keeps the change.
    m.resizeColumn(shown, 333);
    m.setColumnVisible(named("a12").id, false);
    const layout = () =>
      m.columns.map(({ id, width, pin, hidden }) => ({ id, width, pin, hidden }));
    const wanted = layout();
    for (const [set, columns] of [
      ["b", 131],
      ["c", 5],
      ["a", 131],
    ] as const) {
      m.setQuery(of(set) as never);
      await settle();
      expect(m.columns).toHaveLength(columns);
    }
    expect(named("a10, records")).toMatchObject({ width: 333 });
    expect(named("a10, records").hidden).toBeUndefined();
    expect([named("a11").hidden, named("a12").hidden]).toEqual([true, true]);
    expect(layout()).toEqual(wanted);
  });

  it("remember the last columns that went, and all of a layout given", async () => {
    const keys = Array.from({ length: 100 }, (_, i) => `k${String(i).padStart(2, "0")}`);
    const source = memorySource(
      table({
        id: keys.map((_, i) => i),
        down: category(keys.map(() => "x")),
        across: category(keys),
        amount: keys.map((_, i) => i),
      }),
      { key: "id" },
    );
    const of = (filter?: unknown) =>
      ({
        ...(filter !== undefined && { filter }),
        pivot: { by: ["down"], across: "across", aggregate: SALES, maxKeys: 100 },
      }) as never;
    for (const [saved, hidden] of [
      [false, ["k99"]],
      [true, ["k00", "k99"]],
    ] as const) {
      const m = model({ source, query: of() });
      await settle();
      for (const title of ["k00", "k99"])
        m.setColumnVisible(m.columns.find((column) => column.title === title)!.id, false);
      if (saved) m.setColumns(m.columns);
      m.setQuery(of(["==", ["field", "across"], "k50"]));
      await settle();
      expect(titles(m)).toEqual(["down", "k50"]);
      m.setQuery(of());
      await settle();
      expect(m.columns).toHaveLength(101);
      expect(m.columns.filter((column) => column.hidden).map(({ title }) => title)).toEqual(hidden);
    }
  });

  describe("a layout given for keys that come and go one by one", () => {
    const query = (keys: readonly string[], totals = false) =>
      ({
        filter: ["in", ["field", "across"], ...keys],
        pivot: {
          by: ["down"],
          across: "across",
          aggregate: [...SALES, { op: "count", as: "records" }],
          totals,
        },
      }) as never;
    const options = () => {
      const keys = ["A", "B", "C", "D"];
      const rows = table({
        id: keys.map((_, i) => i),
        down: category(keys.map(() => "x")),
        across: category(keys),
        amount: keys.map((_, i) => i),
      });
      return {
        source: memorySource(rows, { key: "id" }),
        aggregates: { records: { hidden: true } },
      };
    };
    const shown = (m: RemotePivotModel) => m.columnLayout.map(({ title }) => title);
    const layout = (m: RemotePivotModel) =>
      m.columns.map(({ title, width, hidden }) => [title, width, hidden]);
    const show = async (m: RemotePivotModel, ...keys: string[]) => {
      m.setQuery(query(keys));
      await settle();
      return shown(m);
    };
    /** The columns by title, of these widths in turn, as `setColumns` takes them. */
    const laid = (m: RemotePivotModel, titles: readonly string[]) =>
      titles.map((title, i) => {
        const { id, hidden } = m.columns.find((column) => column.title === title)!;
        return { field: id, id, width: 100 + i, ...(hidden && { hidden }) };
      });
    const both = (...keys: string[]) => keys.flatMap((key) => [key, `${key}, records`]);

    it("keeps its order, widths and hidden columns", async () => {
      const m = model({ ...options(), query: query(["A", "B"]) });
      await settle();
      m.setColumns(laid(m, ["down", ...both("B", "A")]));
      const given = layout(m);
      expect(shown(m)).toEqual(["down", "B", "A"]);
      // B leaves first, so what is left is in the order of the keys.
      expect(await show(m, "A")).toEqual(["down", "A"]);
      expect(await show(m, "C")).toEqual(["down", "C"]);
      expect(await show(m, "A", "B")).toEqual(["down", "B", "A"]);
      expect(layout(m)).toEqual(given);
      // The other of the two first, and one it does not name among them.
      expect(await show(m, "B")).toEqual(["down", "B"]);
      expect(await show(m, "C")).toEqual(["down", "C"]);
      expect(await show(m, "A", "B", "C")).toEqual(["down", "B", "A", "C"]);
      expect(await show(m, "A", "C")).toEqual(["down", "A", "C"]);
      expect(await show(m, "A", "B")).toEqual(["down", "B", "A"]);
      expect(layout(m)).toEqual(given);
    });

    it("keeps the order the user moves its columns to later", async () => {
      const m = model({ ...options(), query: query(["A", "B", "D"]) });
      await settle();
      m.setColumns(laid(m, ["down", ...both("D", "B", "A")]));
      const move = (title: string, before: string) => {
        const id = (named: string) => m.columns.find((column) => column.title === named)!.id;
        for (const each of both(title)) m.moveColumn(id(each), id(before));
      };
      // While D is away: it goes back after the column it followed.
      expect(await show(m, "A", "B")).toEqual(["down", "B", "A"]);
      move("A", "B");
      expect(shown(m)).toEqual(["down", "A", "B"]);
      expect(await show(m, "B")).toEqual(["down", "B"]);
      expect(await show(m, "C")).toEqual(["down", "C"]);
      expect(await show(m, "A", "B")).toEqual(["down", "A", "B"]);
      expect(await show(m, "A", "B", "D")).toEqual(["down", "D", "A", "B"]);
      // Moved again with all of them there, then every one gone and back in turn.
      move("B", "D");
      const wanted = ["down", "B", "D", "A"];
      expect(shown(m)).toEqual(wanted);
      for (const keys of ["A", "C", "DA", "B", "C"]) await show(m, ...keys);
      expect(await show(m, "A", "B", "D")).toEqual(wanted);
      expect(m.columns.map(({ title }) => title)).toEqual(["down", ...both("B", "D", "A")]);
      // A new layout takes its place, order and all.
      m.setColumns(laid(m, ["down", ...both("A", "B", "D")]));
      for (const keys of ["D", "C"]) await show(m, ...keys);
      expect(await show(m, "A", "B", "D")).toEqual(["down", "A", "B", "D"]);
    });

    it("leaves an export under way the order it started with", async () => {
      const first = model({ ...options(), query: query(["A", "B"], true) });
      await settle();
      const saved = laid(first, ["down", ...both("B", "A"), "Total", "Total, records"]);
      const m = model({ ...options(), query: query(["A", "B"], true) });
      m.setColumns(saved);
      const exported = exportGrid(m);
      // Before any answer: the total goes first, then a layout of another order.
      const total = saved[5]!.id;
      m.moveColumn(total, "down");
      const moved = exportGrid(m);
      m.setColumns([...saved].reverse());
      const header = async (blob: Promise<Blob>) => (await (await blob).text()).split("\r\n")[0];
      expect(await header(exported)).toBe("down,B,A,Total");
      expect(await header(moved)).toBe("Total,down,B,A");
      await settle();
      expect(shown(m)).toEqual(["Total", "A", "B", "down"]);
    });
  });

  describe("columns whose query changes its aggregates", () => {
    const sales = SALES[0];
    const records = { op: "count", as: "records" } as const;
    const largest = { op: "max", field: "amount", as: "largest" } as const;
    const query = (aggregate: readonly object[], keys: readonly string[] = ["A", "B"]) =>
      ({
        filter: ["in", ["field", "across"], ...keys],
        pivot: { by: ["down"], across: "across", aggregate, totals: true },
      }) as never;
    const pivotOf = async (aggregate: readonly object[], hidden = false) => {
      const keys = ["A", "B", "C"];
      const rows = table({
        id: keys.map((_, i) => i),
        down: category(keys.map(() => "x")),
        across: category(keys),
        amount: keys.map((_, i) => i),
      });
      const m = model({
        source: memorySource(rows, { key: "id" }),
        query: query(aggregate),
        aggregates: { records: { hidden } },
      });
      await settle();
      return m;
    };
    /** Every column, hidden ones too: its key and its aggregate. */
    const names = (m: RemotePivotModel) =>
      m.columns.map(({ pivot }) =>
        pivot.part === "down"
          ? pivot.field
          : `${pivot.part === "cell" ? pivot.across.label : "Total"} ${pivot.aggregate}`,
      );
    const idOf = (m: RemotePivotModel, name: string) => m.columns[names(m).indexOf(name)]!.id;
    const header = async (m: RemotePivotModel) =>
      (await (await exportGrid(m)).text()).split("\r\n")[0];
    /** Moves these columns before `before`, in turn. */
    const move = (m: RemotePivotModel, before: string, ...moved: string[]) => {
      for (const name of moved) m.moveColumn(idOf(m, name), idOf(m, before));
    };

    it.each([
      [true, "down,A,B,Total"],
      [
        false,
        'down,"A, records","A, sales","B, records","B, sales","Total, records","Total, sales"',
      ],
    ])(
      "follow its new order where the user moved none (a count hidden: %s)",
      async (hidden, csv) => {
        const m = await pivotOf([sales, records], hidden);
        m.resizeColumn(idOf(m, "Total sales"), 222);
        m.setQuery(query([records, sales]));
        expect(names(m)).toEqual(["down", "Total records", "Total sales"]);
        // An export asked for before the answer lays its columns out as the answered grid does.
        const pending = header(m);
        await settle();
        const wanted = ["A", "B", "Total"].flatMap((key) => [`${key} records`, `${key} sales`]);
        expect(names(m)).toEqual(["down", ...wanted]);
        expect(m.columns.at(-1)).toMatchObject({ width: 222 });
        expect([await pending, await header(m)]).toEqual([csv, csv]);
        // And with another key at once.
        m.setQuery(query([sales, records], ["A", "B", "C"]));
        await settle();
        expect(names(m)).toEqual([
          "down",
          ...["A", "B", "C", "Total"].flatMap((key) => [`${key} sales`, `${key} records`]),
        ]);
      },
    );

    it("follow the other order of its keys", async () => {
      const m = await pivotOf([sales]);
      m.setQuery({
        pivot: {
          by: ["down"],
          across: "across",
          aggregate: [sales],
          acrossOrder: "descending",
          totals: true,
        },
      } as never);
      await settle();
      expect(names(m)).toEqual(["down", "C sales", "B sales", "A sales", "Total sales"]);
    });

    it("keep totals the user moved where they are", async () => {
      const m = await pivotOf([sales, records], true);
      move(m, "A sales", "Total sales", "Total records");
      const moved = names(m);
      expect(moved.slice(0, 4)).toEqual(["down", "Total sales", "Total records", "A sales"]);
      m.setQuery(query([records, sales]));
      expect(names(m)).toEqual(["down", "Total sales", "Total records"]);
      const pending = header(m);
      await settle();
      expect(names(m)).toEqual(moved);
      expect([await pending, await header(m)]).toEqual(["down,Total,A,B", "down,Total,A,B"]);
    });

    it("keep the order of a layout given, with a new aggregate beside its key's others", async () => {
      const m = await pivotOf([sales]);
      m.setColumns(
        ["down", "B sales", "A sales", "Total sales"].map((name) => {
          const id = idOf(m, name);
          return { field: id, id };
        }),
      );
      m.setQuery(query([sales, records]));
      const pending = header(m);
      await settle();
      const beside = (...aggregates: string[]) => [
        "down",
        ...["B", "A", "Total"].flatMap((key) => aggregates.map((name) => `${key} ${name}`)),
      ];
      expect(names(m)).toEqual(beside("sales", "records"));
      expect(await pending).toBe(await header(m));
      // One before the others, and two after them at once.
      m.setQuery(query([largest, sales]));
      await settle();
      expect(names(m)).toEqual(beside("largest", "sales"));
      m.setQuery(query([sales, largest, records]));
      await settle();
      expect(names(m).filter((name) => /sales/.test(name))).toEqual(beside("sales").slice(1));
    });

    it("put a key that a layout given does not name before its totals, whatever their order now", async () => {
      const m = await pivotOf([sales, records]);
      m.setColumns(m.columns.map(({ id }) => ({ field: id, id })));
      m.setQuery(query([records, sales], ["A", "B", "C"]));
      await settle();
      const [saved, own] = [
        ["sales", "records"],
        ["records", "sales"],
      ];
      expect(names(m)).toEqual([
        "down",
        ...[
          ["A", saved],
          ["B", saved],
          ["C", own],
          ["Total", saved],
        ].flatMap(([key, order]) => (order as string[]).map((name) => `${key} ${name}`)),
      ]);
    });

    it("put a new key before all of the totals, in whichever order the user has them", async () => {
      const m = await pivotOf([sales, records]);
      move(m, "Total sales", "Total records");
      m.setQuery(query([sales, records], ["A", "B", "C"]));
      await settle();
      expect(names(m).slice(-4)).toEqual(["C sales", "C records", "Total records", "Total sales"]);
    });
  });

  it("show Novi's pivot: a column per region field, month, and total", async () => {
    const m = model();
    expect(m.status).toMatchObject({ starting: true, total: null, truncated: null });
    await settle();
    expect(titles(m)).toEqual(["region", "Jan 2025", "Feb 2025", "Mar 2025", "Apr 2025"]);
    expect(texts(m)).toEqual([
      ["N", "10", "30", "50", ""],
      ["S", "20", "", "40", "60"],
    ]);
    // No record of the South in February: absent, not missing.
    expect(m.cellAt(1, 2)).toMatchObject({ state: "absent", text: "" });
    expect(m.totalsRow).toBeNull();
    expect(m.status).toMatchObject({ total: 2, truncated: false, totals: null, error: null });
    expect(m.notice).toBeNull();

    const totals = model({ query: { pivot: { ...NOVI, totals: true } } });
    await settle();
    expect(titles(totals).at(-1)).toBe("Total");
    expect(texts(totals)).toEqual([
      ["N", "10", "30", "50", "", "90"],
      ["S", "20", "", "40", "60", "120"],
    ]);
    expect(totalsTexts(totals)).toEqual(["Total", "30", "30", "90", "60", "210"]);
    expect(totals.status.totals).toBe("loaded");
  });

  it("show the worked example, sorted on February, with the notice", async () => {
    const m = model({
      query: {
        pivot: {
          ...NOVI,
          totals: true,
          maxKeys: 2,
          sort: [{ across: FEB, aggregate: "sales", order: "descending" }],
        },
      },
    });
    await settle();
    expect(titles(m)).toEqual(["region", "Jan 2025", "Feb 2025", "Total"]);
    expect(texts(m)).toEqual([
      ["N", "10", "30", "90"],
      ["S", "20", "", "120"],
    ]);
    expect(totalsTexts(m)).toEqual(["Total", "30", "30", "210"]);
    expect(m.sort).toEqual([{ field: idOf(m, "Feb 2025"), order: "descending" }]);
    expect(m.status.truncated).toBe(true);
    expect(m.notice).toBe("Showing 2 of 4 month keys. Totals include all months.");
    // Without total columns, only the count; without a count, the design's words.
    m.setQuery({ pivot: { ...NOVI, maxKeys: 2 } } as never);
    await settle();
    expect(m.notice).toBe("Showing 2 of 4 month keys.");
    const uncounted = model({
      source: recorded(orders(), ({ acrossCount: _, ...window }) => window).source,
      query: { pivot: { ...NOVI, maxKeys: 2, totals: true } },
    });
    await settle();
    expect(uncounted.notice).toBe("Showing the first 2 month keys. Totals include all months.");
  });

  it("keep the last months in descending order, and count them in the notice", async () => {
    const m = model({ query: { pivot: { ...NOVI, acrossOrder: "descending", maxKeys: 3 } } });
    await settle();
    expect(titles(m)).toEqual(["region", "Apr 2025", "Mar 2025", "Feb 2025"]);
    expect(texts(m)).toEqual([
      ["N", "", "50", "30"],
      ["S", "60", "40", ""],
    ]);
    expect(m.notice).toBe("Showing 3 of 4 month keys.");
    // At exactly the cap nothing was left out.
    m.setQuery({ pivot: { ...NOVI, acrossOrder: "descending", maxKeys: 4 } } as never);
    await settle();
    expect([m.status.truncated, m.notice]).toEqual([false, null]);
  });

  it("refuse more generated columns than the limit, which an option raises", () => {
    const many = Array.from({ length: 17 }, (_, i) => ({
      op: "sum",
      field: "amount",
      as: `s${i}`,
    }));
    // 64 keys across (the default) of 17 aggregates are 1,088 columns.
    expect(() => model({ query: { pivot: { ...NOVI, aggregate: many } } })).toThrow(
      "remote pivot grid query.pivot.maxKeys: 64 keys across of 17 aggregates make 1088 columns, past the grid's limit of 1024; lower maxKeys, or raise limits.generatedColumns",
    );
    expect(() =>
      model({ query: { pivot: { ...NOVI, aggregate: many, maxKeys: 60 } } }),
    ).not.toThrow();
    expect(() =>
      model({
        query: { pivot: { ...NOVI, aggregate: many } },
        limits: { generatedColumns: 1088 },
      }),
    ).not.toThrow();
    // A query refused later changes nothing.
    const m = model({ query: { pivot: { ...NOVI, maxKeys: 8 } }, limits: { generatedColumns: 8 } });
    expect(() => m.setQuery({ pivot: { ...NOVI, maxKeys: 9 } } as never)).toThrow(
      "9 keys across of 1 aggregates make 9 columns, past the grid's limit of 8",
    );
    expect(m.query.pivot.maxKeys).toBe(8);
    expect(() => model({ limits: { generatedColumns: 0 } })).toThrow(
      "remote pivot grid limits.generatedColumns: expected a whole number of columns, 1 or more; received 0",
    );
  });

  it("refuse options a pivot does not take, a source without pivots, and records", () => {
    const source = memorySource(orders(), { key: "id" });
    expect(() => model({ columns: [] } as never)).toThrow(
      "remote pivot grid columns: its columns are generated; lay them out with setColumns",
    );
    expect(() => model({ totals: {} } as never)).toThrow("give pivot.totals");
    expect(() =>
      model({ source: { schema: source.schema, rows: (r, s) => source.rows(r, s) } }),
    ).toThrow("remote pivot grid source: the source answers no pivots");
    expect(() => model({ query: { group: { by: ["region"], aggregate: [] } } })).toThrow(
      "show records with createRemoteGridModel",
    );
    const m = model();
    expect(() => m.update({ totals: {} } as never)).toThrow("give pivot.totals to setQuery");
    expect(() => m.setExpanded()).toThrow("do not expand");
  });

  it("sort by a header in a new query: a value, a total, a field down", async () => {
    const { source, asked } = recorded();
    const m = model({ source, query: { pivot: { ...NOVI, totals: true } } });
    await settle();
    m.cycleSort(idOf(m, "Feb 2025"));
    expect(m.query.pivot.sort).toEqual([{ across: FEB, aggregate: "sales", order: "ascending" }]);
    await settle();
    // Ascending, absent last: the North's 30, then the South with no February.
    expect(texts(m).map((row) => row[0])).toEqual(["N", "S"]);
    m.cycleSort(idOf(m, "Total"));
    expect(m.query.pivot.sort).toEqual([{ total: "sales", order: "ascending" }]);
    m.cycleSort(idOf(m, "Total"));
    expect(m.query.pivot.sort).toEqual([{ total: "sales", order: "descending" }]);
    await settle();
    expect(texts(m).map((row) => row[0])).toEqual(["S", "N"]);
    expect(m.sort).toEqual([{ field: idOf(m, "Total"), order: "descending" }]);
    m.cycleSort("region", { additive: true });
    expect(m.query.pivot.sort).toEqual([
      { total: "sales", order: "descending" },
      { field: "region", order: "ascending" },
    ]);
    await settle();
    // Each sort shown read from a new snapshot, from its first row; those
    // replaced at once were never asked for.
    expect(asked.map(({ revision, snapshot, offset }) => [revision, snapshot, offset])).toEqual([
      [1, null, 0],
      [2, null, 0],
      [4, null, 0],
      [5, null, 0],
    ]);
    expect(() => m.setSort([{ field: "nope" }])).toThrow(
      'remote pivot grid setSort[0].field: no column "nope"; sort by a column\'s id',
    );
  });

  it("keep a month's sort while a filter hides it, and its column's layout when it returns", async () => {
    const m = model({
      query: { pivot: { ...NOVI, sort: [{ across: FEB, aggregate: "sales" }] } },
    });
    await settle();
    const feb = idOf(m, "Feb 2025");
    m.setColumns([{ field: feb, width: 222 }]);
    expect(width(m, feb)).toBe(222);
    // The North's February is its only one: filtered out, the month goes.
    m.setQuery({
      filter: ["!=", ["field", "amount"], 30],
      pivot: { ...NOVI, sort: m.query.pivot.sort },
    } as never);
    await settle();
    expect(titles(m)).toEqual(["region", "Jan 2025", "Mar 2025", "Apr 2025"]);
    expect(m.sort).toEqual([{ field: feb, order: "ascending" }]);
    // Sorted by the hidden month still; then by another column.
    m.setSort([...m.sort, { field: "region", order: "descending" }]);
    expect(m.query.pivot.sort).toEqual([
      { across: FEB, aggregate: "sales", order: "ascending" },
      { field: "region", order: "descending" },
    ]);
    m.setQuery({ pivot: NOVI } as never);
    await settle();
    expect(titles(m)).toEqual(["region", "Jan 2025", "Feb 2025", "Mar 2025", "Apr 2025"]);
    expect(width(m, feb)).toBe(222);
  });

  it("show the last answer's columns until a new sort's first answer", async () => {
    const { source, pending } = held();
    const m = model({ source });
    await settle();
    pending.shift()!.go();
    await settle();
    expect(titles(m)).toHaveLength(5);
    m.cycleSort(idOf(m, "Jan 2025"));
    await settle();
    // The new query's columns are those of the old answer meanwhile.
    expect(titles(m)).toEqual(["region", "Jan 2025", "Feb 2025", "Mar 2025", "Apr 2025"]);
    expect(m.row(0).kind).toBe("placeholder");
    pending.shift()!.go();
    await settle();
    expect(texts(m).map((row) => row[1])).toEqual(["10", "20"]);
  });

  it("select a row's records, as the filter and its keys down keep them", async () => {
    const store = remoteSelectionStore(memorySource(orders(), { key: "id" }).schema);
    const filter = [">", ["field", "amount"], 15];
    const m = model({
      selectionStore: store,
      source: memorySource(orders(), { key: "id" }),
      query: { filter, pivot: NOVI },
    });
    await settle();
    m.select(1);
    expect(store.get("grid-rows")).toEqual({
      kind: "matching",
      where: ["and", filter, ["==", ["field", "region"], "S"]],
      include: [],
      except: [],
    });
    expect([m.selectionState(0), m.selectionState(1)]).toEqual(["none", "all"]);
    expect(m.selectedCount).toBeNull();
    // The row alone, toggled, clears; a range is refused, and said why.
    m.select(1, "toggle");
    expect(store.get("grid-rows")).toBeNull();
    m.select(0);
    m.select(1, "range");
    expect(m.message?.text).toBe(
      "A pivot's rows select their records one row at a time; select a row by itself",
    );
    expect(store.get("grid-rows")).toMatchObject({
      where: ["and", filter, ["==", ["field", "region"], "N"]],
    });
    m.selectAll();
    expect(store.get("grid-rows")).toMatchObject({ where: filter });
    expect([m.selectionState(0), m.selectionState(1)]).toEqual(["all", "all"]);
    // Another filter: the selection stays the store's, but no longer of these rows.
    m.setQuery({ pivot: NOVI } as never);
    await settle();
    expect(store.get("grid-rows")).toMatchObject({ where: filter });
    expect([m.selectionState(0), m.selectionState(1)]).toEqual(["none", "none"]);
    // Selections made elsewhere are not the pivot's to show.
    store.set("grid-rows", { kind: "keys", keys: [1, 3] });
    expect([m.selectionState(0), m.selectedCount]).toEqual(["none", 2]);
    expect(m.clearSelection()).toBe(true);
    expect(store.get("grid-rows")).toBeNull();
  });

  it("refuse to select a row still loading", async () => {
    const { source, pending } = held();
    const m = model({ source });
    await settle();
    m.select(0);
    expect(m.message?.text).toBe("Rows still loading cannot be selected");
    pending.shift()!.go();
  });

  it("read the rows in blocks of one snapshot as they come into view", async () => {
    const { source, asked, released } = recorded(regions());
    const m = model({ source, blockSize: 100 });
    m.setViewport(800, 300);
    await settle();
    expect(m.rowCount).toBe(300);
    expect(asked.map(({ offset, snapshot }) => [offset, snapshot === null])).toEqual([
      [0, true],
      [100, false],
    ]);
    const snapshot = asked[1]!.snapshot;
    expect(texts(m, 1)).toEqual([["r000", "0", "1"]]);
    m.scrollTo({ top: 250 * m.rowHeight });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await settle();
    expect(m.textAt(299, 0)).toBe("r299");
    expect([m.textAt(299, 1), m.textAt(299, 2)]).toEqual(["598", "599"]);
    expect(asked.slice(2).every((request) => request.snapshot === snapshot)).toBe(true);
    expect(released).toEqual([]);
    m.dispose();
    await settle();
    expect(released).toEqual([snapshot]);
  });

  it.each([
    [21, [0, 4, 20]],
    [20, [0, 4]],
  ])(
    "read the last block of %i rows with the focus on the totals, unless it is full",
    async (n, offsets) => {
      const ids = Array.from({ length: n }, (_, i) => i);
      const region = category(ids.map(() => "N"));
      const { source, asked } = recorded(
        table({ id: ids, placed: time(ids), region, amount: ids }),
      );
      const aggregate = [{ op: "count", as: "n" }];
      const m = model({
        source,
        query: { pivot: { by: ["id"], across: "region", aggregate, totals: true } },
        blockSize: 4,
        settleDelay: 0,
      });
      m.setViewport(400, 28);
      await settle();
      m.focusCell(m.rowCount, "id", { reveal: false });
      await settle();
      expect(asked.map(({ offset }) => offset)).toEqual(offsets);
      expect(m.status.blocks).toBe(offsets.length);
    },
  );

  it("say a snapshot expired, and read a new one on retry", async () => {
    const data = regions();
    const m = model({ source: recorded(data).source, blockSize: 100 });
    m.setViewport(800, 300);
    await settle();
    expect(m.textAt(0, 0)).toBe("r000");
    // A region added where the records live: the snapshot read so far is gone.
    data.append({ id: [600], placed: [JAN], region: ["a"], amount: [5] } as never);
    m.scrollTo({ top: 250 * m.rowHeight });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await settle();
    expect(m.status.error).toMatchObject({ code: "snapshot-expired" });
    expect(m.row(250)).toMatchObject({ kind: "placeholder", state: "failed" });
    m.retry();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await settle();
    expect(m.status).toMatchObject({ error: null, total: 301 });
    expect(m.textAt(250, 0)).toBe("r249");
  });

  it("refuse an answer that disagrees with the snapshot's others, or is malformed", async () => {
    let calls = 0;
    const { source } = recorded(orders(), (window) =>
      calls++ === 0 ? window : { ...window, across: window.across.slice(0, 3) },
    );
    const m = model({ source, blockSize: 1 });
    m.setViewport(800, 60);
    await settle();
    expect(m.row(0).kind).toBe("row");
    expect(m.row(1)).toMatchObject({ kind: "placeholder", state: "failed" });
    expect(m.status.error).toMatchObject({ code: "invalid-response" });

    const bad = model({
      source: recorded(orders(), (window) => ({ ...window, rows: window.rows.slice(1) })).source,
    });
    await settle();
    expect(bad.status.error?.message).toMatch(/^The pivot's answer lists 1 rows for 2/);
    expect(bad.row(0)).toMatchObject({ kind: "placeholder", state: "failed" });
    expect(bad.cellAt(0, 0).text).toBe("Couldn't load rows");
  });

  it("drop a stale answer, and release the snapshot it started", async () => {
    const { source, pending } = held();
    const released: string[] = [];
    const release = source.release!;
    source.release = (snapshot) => {
      released.push(snapshot);
      release(snapshot);
    };
    const m = model({ source });
    await settle();
    const stale = pending.shift()!;
    m.setQuery({ pivot: { ...NOVI, maxKeys: 2 } } as never);
    stale.go();
    await settle();
    expect(released).toHaveLength(1);
    pending.shift()!.go();
    await settle();
    expect(titles(m)).toEqual(["region", "Jan 2025", "Feb 2025"]);
  });

  it("say a source's error, and ask again on retry", async () => {
    const { source, pending } = held();
    const m = model({ source });
    await settle();
    pending.shift()!.fail(new GridSourceError("unavailable", "The server is down"));
    await settle();
    expect(m.status.error).toMatchObject({ code: "unavailable" });
    expect(m.status.totals).toBeNull();
    m.retry();
    await settle();
    pending.shift()!.go();
    await settle();
    expect(m.status.error).toBeNull();
    expect(m.textAt(0, 0)).toBe("N");
  });
});

describe("exportGrid of a remote pivot", () => {
  /** A CSV's rows (none of these cells are quoted). */
  // Sorted by the total, largest first: r299 (598 + 599) down to r000 (0 + 1).
  const SORTED = { ...NOVI, totals: true, sort: [{ total: "sales", order: "descending" }] };

  it("writes the whole sorted pivot from pages of the grid's snapshot, two at most at a time", async () => {
    const { source, asked, answered, flight } = recorded(regions());
    const m = model({ source, query: { pivot: SORTED }, blockSize: 100 });
    m.setViewport(800, 300);
    await settle();
    const before = asked.length;
    flight.most = 0;
    const rows = await csv(await exportGrid(m, { values: "raw" }));
    expect(rows[0]).toEqual(["region", "Jan 2025", "Feb 2025", "Total"]);
    expect(rows).toHaveLength(302);
    expect(rows[1]).toEqual(["r299", "598", "599", "1197"]);
    expect(rows[300]).toEqual(["r000", "0", "1", "1"]);
    // Every January's even amounts, every February's odd ones: once, at the end.
    expect(rows[301]).toEqual(["Total", "89700", "90000", "179700"]);
    const ours = asked.slice(before);
    expect(ours.map(({ offset }) => offset)).toEqual([0, 100, 200]);
    expect(ours.every(({ snapshot }) => snapshot === answered[0])).toBe(true);
    expect(flight.most).toBeLessThanOrEqual(2);
    // Without the columns hidden, and the totals row where not asked for.
    m.setColumns([{ field: idOf(m, "Feb 2025"), hidden: true }]);
    const shown = await csv(await exportGrid(m, { totals: false, values: "raw" }));
    expect(shown[0]).toEqual(["region", "Jan 2025", "Total"]);
    expect(shown.at(-1)).toEqual(["r000", "0", "1"]);
    expect(shown[1]).toEqual(["r299", "598", "1197"]);
    expect(shown).toHaveLength(301);
  });

  it("holds the snapshot across a new query, and releases it once the export ends", async () => {
    const { source, released, answered, hold, gate } = recorded(regions());
    const m = model({ source, query: { pivot: SORTED }, blockSize: 100 });
    await settle();
    hold();
    const exported = exportGrid(m, { values: "raw", headers: false });
    m.setQuery({ pivot: NOVI } as never);
    await settle();
    expect(released).toEqual([]);
    gate.open();
    const rows = await csv(await exported);
    // The pivot the grid showed as the export began, sorted by its total.
    expect(rows[0]).toEqual(["r299", "598", "599", "1197"]);
    expect(rows).toHaveLength(301);
    await settle();
    expect(released).toEqual([answered[0]]);
  });

  it("reads a pivot not yet answered from a snapshot of its own, and releases it", async () => {
    const { source, asked, released } = recorded();
    const m = model({ source, query: { pivot: { ...NOVI, totals: true } } });
    const rows = await csv(await exportGrid(m));
    expect(rows).toEqual([
      ["region", "Jan 2025", "Feb 2025", "Mar 2025", "Apr 2025", "Total"],
      ["N", "10", "30", "50", "", "90"],
      ["S", "20", "", "40", "60", "120"],
      ["Total", "30", "30", "90", "60", "210"],
    ]);
    await settle();
    // The export's snapshot and the grid's: one each, the export's let go.
    expect(asked.map(({ snapshot }) => snapshot)).toEqual([null, null]);
    expect(released).toHaveLength(1);
    expect(texts(m)[0]).toEqual(["N", "10", "30", "50", "", "90"]);
  });

  it("lays out a pivot not yet answered as the grid will, hiding a column hidden before it went", async () => {
    const { source, pending } = held();
    const m = model({ source });
    await settle();
    pending.shift()!.go();
    await settle();
    m.setColumns([{ field: idOf(m, "Feb 2025"), hidden: true }]);
    // The North's February is its only one: filtered out, the month goes.
    m.setQuery({ filter: ["!=", ["field", "amount"], 30], pivot: NOVI } as never);
    await settle();
    pending.shift()!.go();
    await settle();
    expect(titles(m)).toEqual(["region", "Jan 2025", "Mar 2025", "Apr 2025"]);
    // Back again: exported before the grid's answer, the month stays hidden.
    m.setQuery({ pivot: NOVI } as never);
    await settle();
    const exported = exportGrid(m);
    await settle();
    expect(pending).toHaveLength(2);
    pending.pop()!.go();
    expect(await csv(await exported)).toEqual([
      ["region", "Jan 2025", "Mar 2025", "Apr 2025"],
      ["N", "10", "50", ""],
      ["S", "20", "40", "60"],
    ]);
    pending.shift()!.go();
    await settle();
    expect(titles(m)).toEqual(["region", "Jan 2025", "Mar 2025", "Apr 2025"]);
    expect(m.columns.find(({ title }) => title === "Feb 2025")?.hidden).toBe(true);
  });

  it("refuses records and selections, and fails when the snapshot expires", async () => {
    const data = regions();
    const m = model({ source: recorded(data).source, blockSize: 100 });
    await settle();
    for (const rows of ["records", "selected"] as const)
      await expect(exportGrid(m, { rows })).rejects.toThrow(
        'exportGrid rows: a remote pivot exports its rows, not records or a selection; give rows: "shown"',
      );
    const exported = exportGrid(m, { headers: false });
    data.append({ id: [600], placed: [JAN], region: ["a"], amount: [5] } as never);
    await expect(exported).rejects.toMatchObject({ code: "snapshot-expired" });
  });

  it("stops when aborted, and releases what it held", async () => {
    const { source, released, answered, hold } = recorded(regions());
    const m = model({ source, blockSize: 100 });
    await settle();
    hold();
    const controller = new AbortController();
    const exported = exportGrid(m, { signal: controller.signal });
    await settle();
    controller.abort();
    await expect(exported).rejects.toMatchObject({ name: "AbortError" });
    m.dispose();
    await settle();
    expect(released).toEqual([answered[0]]);
  });
});
