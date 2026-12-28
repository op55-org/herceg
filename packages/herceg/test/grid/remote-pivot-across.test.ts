// A remote pivot read in blocks of its keys across: which blocks are asked
// for as it scrolls, what cells not read yet say, what survives an answer
// that never comes, fails, or disagrees, and exports of blocks. Sources
// declare small blocks, but for the budget of a scroll through 512 keys.

import { afterEach, describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import type { PivotRequest, PivotWindow } from "../../src/grid/pivot-source.ts";
import {
  createRemotePivotModel,
  type RemotePivotModel,
  type RemotePivotModelOptions,
} from "../../src/grid/remote-pivot.ts";
import { type GridSource, GridSourceError } from "../../src/grid/source.ts";

const name = (letter: string, i: number) => `${letter}${String(i).padStart(3, "0")}`;

/** A record under each of `keys` keys for each of `rows` rows, of value `1000 × row + key`; none in row 1 under odd keys. */
function data(rows: number, keys: number) {
  const cells = Array.from({ length: rows * keys }, (_, i) => [Math.floor(i / keys), i % keys])
    .filter(([row, key]) => !(row === 1 && key! % 2 === 1))
    .map(([row, key]) => ({ row: row!, key: key! }));
  return table({
    down: category(cells.map(({ row }) => name("r", row))),
    across: category(cells.map(({ key }) => name("k", key))),
    v: cells.map(({ row, key }) => 1000 * row + key),
  });
}

interface Asked {
  readonly request: PivotRequest;
  readonly signal: AbortSignal;
  /** Lets a held answer through, or fails it. */
  go(): void;
  fail(error: Error): void;
}

/** A source of `rows` by `keys` that answers `across` keys at once, says what it is asked, and holds answers while `held`. */
function recorded(rows: number, keys: number, across: number) {
  const memory = memorySource(data(rows, keys));
  const asked: Asked[] = [];
  const released: string[] = [];
  const state = {
    held: false,
    change: (window: PivotWindow, _request: PivotRequest): PivotWindow => window,
  };
  const flight = { now: 0, most: 0 };
  const source: GridSource = {
    schema: { ...memory.schema, acrossBlockSize: across },
    rows: (request, signal) => memory.rows(request, signal),
    pivot(request, signal) {
      flight.most = Math.max(flight.most, ++flight.now);
      const answer = new Promise<PivotWindow>((resolve, reject) => {
        // Answered whether aborted or not, as a server might.
        const go = () =>
          resolve(
            memory
              .pivot(request, new AbortController().signal)
              .then((window) => state.change(window, request)),
          );
        asked.push({ request, signal, go, fail: reject });
        if (!state.held) go();
      });
      return answer.finally(() => {
        flight.now--;
      });
    },
    release: (snapshot) => {
      released.push(snapshot);
      memory.release(snapshot);
    },
  };
  /** The places asked for since the last call: the first row and the first key of each. */
  let from = 0;
  const places = () => {
    const since = asked.slice(from).map(({ request: r }) => [r.offset, r.acrossOffset]);
    from = asked.length;
    return since;
  };
  return { source, memory, asked, released, state, flight, places };
}

const PIVOT = {
  by: ["down"],
  across: "across",
  aggregate: [{ op: "sum", field: "v", as: "v" }],
  totals: true,
} as const;

const models: RemotePivotModel[] = [];
afterEach(() => {
  for (const m of models.splice(0)) m.dispose();
});

const COLUMN = 100;

/** A model of `keys` keys whose view shows ten rows, and the column down and five keys, of `COLUMN` px each. */
function model(
  source: GridSource,
  keys: number,
  options: Partial<RemotePivotModelOptions> & { pivot?: object } = {},
) {
  const { pivot, ...rest } = options;
  const m = createRemotePivotModel({
    source,
    query: { pivot: { ...PIVOT, maxKeys: keys, ...pivot } } as never,
    rowColumns: { down: { width: COLUMN } } as never,
    aggregates: { v: { width: COLUMN } },
    blockSize: 20,
    settleDelay: 5,
    locale: "en-US",
    ...rest,
  });
  models.push(m);
  m.setViewport(6 * COLUMN, 10 * m.rowHeight);
  return m;
}

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 2));
};
/** Lets planned requests be asked for, before any wait ends. */
const planned = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
/** Scrolls key `key` to the view's left edge. */
const toKey = (m: RemotePivotModel, key: number) => m.scrollTo({ left: (key + 1) * COLUMN });
const idOf = (m: RemotePivotModel, title: string) =>
  m.columns.find((column) => column.title === title)!.id;
const cell = (m: RemotePivotModel, row: number, key: number) =>
  m.cellAt(row, idOf(m, name("k", key)));
/** What the view shows: its rows' cells, with their states, and the totals row's. */
function shown(m: RemotePivotModel) {
  const { rowStart, rowEnd, columnStart, columnEnd } = m.visibleRange({ rows: 0, columns: 0 });
  const columns = m.columnLayout.slice(columnStart, columnEnd).map((_, i) => columnStart + i);
  const read = ({ state, text }: { state: string; text: string }) => `${state} ${text}`;
  return [
    columns.map((c) => m.columnTitle(m.columnLayout[c]!.id)),
    ...Array.from({ length: rowEnd - rowStart }, (_, r) =>
      columns.map((c) => read(m.cellAt(rowStart + r, c))),
    ),
    columns.map((c) => read(m.totalsRow!.cellAt(c))),
  ];
}

describe("the blocks of keys a remote pivot asks for", () => {
  it("are one each through 512 keys, once the scrolling rests, with every column there from the first", async () => {
    const { source, asked, places } = recorded(12, 512, 64);
    const m = model(source, 512);
    await settle();
    expect(m.columnLayout).toHaveLength(514);
    expect(places()).toEqual([[0, 0]]);
    expect(asked[0]!.request).toMatchObject({ snapshot: null, acrossLimit: 64, acrossKeys: null });
    // Without a rest, however far: nothing.
    for (let key = 10; key < 500; key += 10) {
      toKey(m, key);
      await planned();
    }
    expect(places()).toEqual([]);
    await settle();
    expect(places()).toEqual([[0, 448]]);
    // Back, resting three times in each: each block once, and never again.
    for (let key = 500; key >= 0; key -= 20) {
      toKey(m, key);
      await settle();
    }
    expect(places()).toEqual([384, 320, 256, 192, 128, 64].map((across) => [0, across]));
    toKey(m, 300);
    await settle();
    expect(places()).toEqual([]);
    // Each names its own keys, of the one snapshot.
    for (const { request } of asked.slice(1))
      expect(request).toMatchObject({
        snapshot: expect.any(String),
        acrossLimit: 64,
        acrossKeys: Array.from({ length: 64 }, (_, i) => name("k", request.acrossOffset + i)),
      });
  });

  it("are only those in view and the focused row's with `ahead: false`", async () => {
    const { source, places } = recorded(100, 40, 10);
    const m = model(source, 40, { ahead: false });
    await settle();
    expect(places()).toEqual([[0, 0]]);
    // Sideways, near the next keys, then down and up, near other rows.
    toKey(m, 1);
    await settle();
    m.scrollTo({ top: 45 * m.rowHeight });
    await settle();
    m.scrollTo({ top: 41 * m.rowHeight });
    await settle();
    expect(places()).toEqual([[40, 0]]);
    m.focusCell(99, "down", { reveal: false });
    await settle();
    expect(places()).toEqual([[80, 0]]);
  });

  it("follow `ahead` as it changes, from the next question on, keeping those asked for", async () => {
    const { source, places, asked } = recorded(100, 40, 10);
    const m = model(source, 40);
    // As an application sets it by the sort: before the sorted rows are asked for.
    const stop = m.subscribe(() =>
      m.update({ ahead: !m.query.pivot.sort?.some((key) => "total" in key) }),
    );
    await settle();
    expect(places()).toEqual([
      [0, 0],
      [20, 0],
    ]);
    m.setQuery({ pivot: { ...m.query.pivot, sort: [{ total: "v", order: "descending" }] } });
    await settle();
    m.scrollTo({ top: 25 * m.rowHeight });
    await settle();
    expect(places()).toEqual([
      [0, 0],
      [20, 0],
    ]);
    stop();
    m.update({ ahead: true });
    await settle();
    expect(places()).toEqual([[40, 0]]);
    expect(asked.every(({ signal }) => !signal.aborted)).toBe(true);
    expect(() => m.update({ ahead: false, blockSize: 5 } as never)).toThrow(
      "update.blockSize: unknown option; use fields, totalsLabel, messages, or ahead",
    );
    // Refused whole: rows are still read ahead.
    m.scrollTo({ top: 45 * m.rowHeight });
    await settle();
    expect(places()).toEqual([[60, 0]]);
  });

  it("read one ahead the way of the last scroll: of keys once near, else of rows", async () => {
    const { source, places } = recorded(100, 40, 10);
    const m = model(source, 40);
    await settle();
    expect(places()).toEqual([
      [0, 0],
      [20, 0],
    ]);
    // Keys 1 to 5 in view: the next block starts within another view's width.
    toKey(m, 1);
    await settle();
    expect(places()).toEqual([[0, 10]]);
    // Down again: rows ahead, of the keys in view alone.
    m.scrollTo({ top: 25 * m.rowHeight });
    await settle();
    expect(places()).toEqual([[40, 0]]);
    // Over an edge between blocks: both.
    toKey(m, 17);
    await settle();
    expect(places()).toEqual([
      [20, 10],
      [20, 20],
    ]);
    // A focused row scrolled away, on a cell of no key, needs no cells of the keys in view.
    m.focusCell(0, "down", { reveal: false });
    toKey(m, 34);
    await settle();
    expect(places()).toEqual([[20, 30]]);
    // Blocks smaller than the view: those in view, and one ahead still.
    const small = recorded(12, 40, 2);
    const narrow = model(small.source, 40);
    await settle();
    small.places();
    toKey(narrow, 10);
    await settle();
    expect(small.places()).toEqual([10, 12, 14, 16].map((across) => [0, across]));
    // With no key in view, one block still brings the rows.
    narrow.setColumns(
      narrow.columns
        .filter(({ title }) => title.startsWith("k"))
        .map(({ id }) => ({ field: id, hidden: true })),
    );
    await settle();
    expect(small.places()).toEqual([]);
    small.memory.table.append({ down: ["r000"], across: ["k000"], v: [1] } as never);
    narrow.refresh();
    await settle();
    expect(small.places()).toEqual([
      [0, 0],
      [0, 10],
    ]);
    // Nor is one of keys ahead, scrolled sideways to a total between keys.
    const between = recorded(100, 30, 1);
    const totals = model(between.source, 30);
    await settle();
    const key = (i: number) => ({ field: idOf(totals, name("k", i)) });
    const rest = Array.from({ length: 30 }, (_, i) => i).filter((i) => i !== 11);
    totals.setColumns([...rest.map(key), { field: idOf(totals, "Total") }, key(11)]);
    totals.setViewport(COLUMN, 10 * totals.rowHeight);
    toKey(totals, 28);
    await settle();
    between.places();
    totals.scrollTo({ left: totals.left + COLUMN, top: 70 * totals.rowHeight });
    await settle();
    const { columnStart, columnEnd } = totals.visibleRange({ rows: 0, columns: 0 });
    expect(totals.columnLayout.slice(columnStart, columnEnd).map(({ title }) => title)).toEqual([
      "Total",
    ]);
    expect(new Set(between.places().map(([, across]) => across))).toEqual(new Set([29]));
  });

  it("ask once for the total of a focused key, with rows in view, wherever the grid scrolls since", async () => {
    const { source, asked, state, places } = recorded(100, 100, 10);
    const m = model(source, 100, { settleDelay: 0 });
    await settle();
    m.scrollTo({ top: 45 * m.rowHeight });
    await settle();
    places();
    state.held = true;
    const total = () => m.totalsRow!.cellAt(m.columnIndex(idOf(m, "k075")));
    m.focusCell(m.rowCount, idOf(m, "k075"), { reveal: false });
    await settle();
    expect([places(), total().state]).toEqual([[[40, 70]], "loading"]);
    const { signal, go } = asked.at(-1)!;
    m.scrollTo({ top: 0 });
    await settle();
    m.scrollTo({ top: 80 * m.rowHeight });
    await settle();
    expect(signal.aborted).toBe(false);
    go();
    await settle();
    // The sum of 1000 × row + 75 over every row but row 1.
    expect(total()).toMatchObject({ state: "value", text: "4,956,425" });
    m.scrollTo({ top: 20 * m.rowHeight });
    await settle();
    expect(places().filter(([, across]) => across === 70)).toEqual([]);
    // Scrolled past the last row, in a grid of no height yet: with the last rows.
    state.held = false;
    m.setViewport(6 * COLUMN, 0);
    m.scrollTo({ top: 100 * m.rowHeight });
    await settle();
    m.focusCell(m.rowCount, idOf(m, "k085"), { reveal: false });
    await settle();
    expect(m.totalsRow!.cellAt(m.columnIndex(idOf(m, "k085"))).state).toBe("value");
  });

  it("do not wait for a move of the focus, and hold on to a key pinned at the edge", async () => {
    const { source, places } = recorded(12, 40, 10);
    const m = model(source, 40, { settleDelay: 60_000 });
    await settle();
    places();
    m.focusCell(0, "down");
    m.moveFocus("rowEnd");
    m.moveFocus("left");
    await settle();
    expect(places()).toEqual([[0, 30]]);
    expect(cell(m, 0, 39)).toMatchObject({ state: "value", text: "39" });
    m.setColumns([
      { field: idOf(m, name("k", 15)), pin: "left" },
      ...m.columns.filter(({ title }) => title !== name("k", 15)),
    ]);
    await settle();
    expect(places()).toEqual([[0, 10]]);
    // Nor while a jump down waits, along the row focused before it.
    const far = recorded(120, 100, 10);
    const jumped = model(far.source, 100, { settleDelay: 60_000 });
    await settle();
    jumped.focusCell(0, "down");
    await settle();
    far.places();
    jumped.scrollTo({ top: 80 * jumped.rowHeight });
    await settle();
    expect(far.places()).toEqual([]);
    jumped.focusCell(0, idOf(jumped, "k075"));
    await settle();
    expect(far.places()[0]).toEqual([0, 70]);
  });

  it("start a new query at the first, then those in view, in the same place", async () => {
    const { source, asked, places, released } = recorded(12, 40, 10);
    const m = model(source, 40);
    await settle();
    toKey(m, 32);
    await settle();
    places();
    const { left } = m;
    m.setSort([{ field: idOf(m, name("k", 33)), order: "descending" }]);
    await settle();
    expect(places()).toEqual([
      [0, 0],
      [0, 30],
    ]);
    expect(asked.at(-2)!.request).toMatchObject({ snapshot: null, acrossKeys: null });
    expect([m.left, m.cellAt(0, idOf(m, name("k", 33))).text]).toEqual([left, "11,033"]);
    expect(released).toHaveLength(1);
    // Fewer keys than the place in view: the last of them, and no block past them.
    m.setQuery({ pivot: { ...PIVOT, maxKeys: 12 } } as never);
    await settle();
    expect(places()).toEqual([
      [0, 0],
      [0, 10],
    ]);
    expect(m.columnLayout).toHaveLength(14);
    expect(m.status.error).toBeNull();
  });

  it("leave requests of a view jumped away from, and their places for the new view's", async () => {
    const { source, asked, state, released } = recorded(100, 100, 10);
    const m = model(source, 100);
    await settle();
    state.held = true;
    const before = asked.length;
    toKey(m, 32);
    await settle();
    m.scrollTo({ top: 15 * m.rowHeight });
    await settle();
    expect(m.status.loading).toBe(2);
    const old = asked.slice(before);
    toKey(m, 92);
    await settle();
    expect(old.every(({ signal }) => signal.aborted)).toBe(true);
    const jumped = asked.slice(before + old.length);
    expect(jumped.map(({ request: r }) => [r.offset, r.acrossOffset])).toEqual([
      [0, 90],
      [20, 90],
    ]);
    // A new query with both out: each aborted, late answers dropped, the snapshot let go of once.
    m.refresh();
    state.held = false;
    for (const { go } of [...old, ...jumped]) go();
    await settle();
    expect(jumped.every(({ signal }) => signal.aborted)).toBe(true);
    expect(released).toEqual([jumped[0]!.request.snapshot]);
    expect(m.status).toMatchObject({ loading: 0, failed: 0, error: null });
    expect(cell(m, 0, 95).text).toBe("95");
  });
});

describe("a remote pivot's cells by block", () => {
  it("say the same as those of a pivot read whole, wherever it is scrolled", async () => {
    const [whole, blocks] = [100, 7].map((across) => model(recorded(70, 100, across).source, 100));
    for (const [row, key] of [
      [0, 0],
      [0, 4],
      [33, 4],
      [60, 60],
      [17, 95],
      [1, 50],
    ] as const) {
      for (const m of [whole!, blocks!]) {
        m.scrollTo({ top: row * m.rowHeight });
        toKey(m, key);
      }
      await settle();
      expect(shown(blocks!)).toEqual(shown(whole!));
      expect(shown(blocks!).flat().join()).not.toMatch(/loading|failed/);
    }
  });

  it("say they are loading, failed, or refused in rows otherwise shown, and are asked for again", async () => {
    const { source, asked, state, places } = recorded(12, 40, 10);
    const m = model(source, 40);
    await settle();
    places();
    state.held = true;
    toKey(m, 22);
    await settle();
    const unread = { value: undefined, kind: null };
    const loading = { ...unread, state: "loading", text: "…", name: "Loading…" };
    const versions = [m.row(1).version];
    // The row's key and total are known, and its cell under another block's odd key is none.
    expect(m.row(1)).toMatchObject({ kind: "row", key: ["r001"] });
    expect([m.cellAt(1, "down").text, cell(m, 1, 2).text, cell(m, 1, 3).state]).toEqual([
      "r001",
      "1,002",
      "absent",
    ]);
    expect(cell(m, 1, 23)).toMatchObject(loading);
    const total = () => m.totalsRow!.cellAt(m.columnIndex(idOf(m, name("k", 23))));
    expect(total()).toMatchObject(loading);
    const totals = [m.totalsRow!.version];
    const step = () => {
      versions.push(m.row(1).version);
      totals.push(m.totalsRow!.version);
    };

    // The block in view; the one ahead of it is never answered.
    const last = () => asked.findLast(({ request }) => request.acrossOffset === 20)!;
    last().fail(new GridSourceError("unavailable", "The server is down"));
    await settle();
    step();
    const notLoaded = { ...unread, text: "Not loaded" };
    expect(cell(m, 1, 23)).toMatchObject({ ...notLoaded, state: "failed" });
    expect(total()).toMatchObject({ ...notLoaded, state: "failed" });
    expect(m.status).toMatchObject({ failed: 1, totals: "loaded" });

    m.retry();
    await settle();
    step();
    expect(cell(m, 1, 23)).toMatchObject(loading);
    last().fail(new GridSourceError("window-refused", "Too far"));
    await settle();
    step();
    expect(cell(m, 1, 23)).toMatchObject({ ...notLoaded, state: "refused" });
    // Out of view and back: asked again.
    toKey(m, 0);
    await settle();
    expect(m.status.refused).toBeNull();
    toKey(m, 22);
    await settle();
    last().go();
    await settle();
    step();
    expect([cell(m, 1, 22).text, cell(m, 1, 23).state, total().text]).toEqual([
      "1,022",
      "absent",
      // Every row's but row 1's: 1000 × (0 + 2 + 3 + … + 11) + 11 × 23.
      "65,253",
    ]);
    expect(places().filter(([, across]) => across === 20)).toHaveLength(3);
    // The DOM grid writes a row's cells again as its version moves, and the totals row's alike.
    expect(new Set(versions).size).toBe(versions.length);
    expect(new Set(totals).size).toBe(totals.length);
  });

  it("keep a row's keys and its selection while the cache lets all of its cells go", async () => {
    const { source, state } = recorded(40, 100, 10);
    const m = model(source, 100, { cachedBlocks: 1 });
    // Rows of two blocks, of which the cache keeps one block of cells.
    m.scrollTo({ top: 15 * m.rowHeight });
    await settle();
    m.select(17);
    toKey(m, 42);
    await settle();
    state.held = true;
    toKey(m, 92);
    await settle();
    expect(m.status.blocks).toBeLessThan(2);
    expect([17, 22].map((row) => [m.row(row).kind, m.rowValues(row)("down")])).toEqual([
      ["row", "r017"],
      ["row", "r022"],
    ]);
    expect([17, 22].map((row) => m.selectionState(row))).toEqual(["all", "none"]);
  });

  it("count a row's keys once in the cache, until its last block goes", async () => {
    // 20 rows a block, with keys of 2,000 bytes; 200 cells of about 8 beside them.
    const long = ({ rows: read, ...window }: PivotWindow) => ({
      ...window,
      rows: read.map((row) => ({ ...row, key: [`${row.key[0]}${"x".repeat(996)}`] })),
    });
    const across = async (m: RemotePivotModel) => {
      for (const key of [0, 12, 24]) {
        toKey(m, key);
        await settle();
      }
    };
    const one = recorded(20, 30, 10);
    one.state.change = long;
    const short = model(one.source, 30);
    await across(short);
    expect(short.status.blocks).toBe(3);
    expect(short.status.bytes).toBeGreaterThan(40_000);
    expect(short.status.bytes).toBeLessThan(50_000);
    // Two blocks of rows left above the view, in a cache with room for the
    // keys of one of them, then for cells alone.
    for (const [cacheBytes, left] of [
      [50_000, 1],
      [10_000, 0],
    ] as const) {
      const { source, state } = recorded(100, 30, 10);
      state.change = long;
      const m = model(source, 30, { cacheBytes });
      m.setViewport(32 * COLUMN, 10 * m.rowHeight);
      await settle();
      expect([0, 20].map((row) => m.row(row).kind)).toContain("row");
      m.scrollTo({ top: 50 * m.rowHeight });
      await settle();
      expect([0, 20].filter((row) => m.row(row).kind === "row")).toHaveLength(left);
      expect(m.row(50).kind).toBe("row");
    }
    // Nor do they stay for a block that failed: while they are in view alone, and counted.
    const { source, asked, state } = recorded(100, 30, 10);
    state.change = long;
    const m = model(source, 30, { cacheBytes: 2000 });
    await settle();
    state.held = true;
    toKey(m, 24);
    await settle();
    expect(m.row(0).kind).toBe("row");
    expect(m.status.bytes).toBeGreaterThan(40_000);
    for (const { fail } of asked) fail(new Error("The server is down"));
    await settle();
    expect(m.row(0).kind).toBe("row");
    state.held = false;
    m.scrollTo({ top: 70 * m.rowHeight });
    await settle();
    expect(m.row(0).kind).toBe("placeholder");
  });

  it("stay where a snapshot expires, and the others fail", async () => {
    const { source, memory, places } = recorded(12, 40, 10);
    const m = model(source, 40);
    await settle();
    memory.table.append({ down: ["r000"], across: ["k000"], v: [1] } as never);
    toKey(m, 22);
    await settle();
    expect(m.status.error).toMatchObject({ code: "snapshot-expired" });
    expect([cell(m, 0, 2).text, cell(m, 0, 23).state, cell(m, 0, 35).state]).toEqual([
      "2",
      "failed",
      "failed",
    ]);
    places();
    m.retry();
    await settle();
    expect(places()).toEqual([
      [0, 0],
      [0, 20],
    ]);
    expect(cell(m, 0, 23).text).toBe("23");
  });

  it("are refused where a block's rows are not those of the others", async () => {
    const { source, state } = recorded(12, 40, 10);
    const m = model(source, 40);
    await settle();
    state.change = (window) => ({ ...window, rows: [...window.rows].reverse() });
    toKey(m, 22);
    await settle();
    expect(m.status.error?.message).toContain("says other rows from 0");
    expect([cell(m, 0, 2).text, cell(m, 0, 23).state]).toEqual(["2", "failed"]);
  });
});

describe("exports of a remote pivot by block", () => {
  const read = async (blob: Blob) => (await blob.text()).trim().split("\r\n");

  it("write every key, each window once, two requests at most, and the totals of them all", async () => {
    const whole = model(recorded(45, 25, 100).source, 25);
    const { source, places, flight } = recorded(45, 25, 10);
    const m = model(source, 25);
    await settle();
    places();
    flight.most = 0;
    const rows = await read(await exportGrid(m, { values: "raw" }));
    expect(rows).toEqual(await read(await exportGrid(whole, { values: "raw" })));
    expect(rows).toHaveLength(47);
    expect(places()).toEqual([0, 20, 40].flatMap((row) => [0, 10, 20].map((key) => [row, key])));
    expect(flight.most).toBe(2);
    // Columns of one block, and of none.
    await exportGrid(m, { columns: ["down", idOf(m, "k013"), idOf(m, "k011")] });
    expect(places()).toEqual([0, 20, 40].map((row) => [row, 10]));
    await exportGrid(m, { columns: ["down"] });
    expect(places()).toEqual([0, 20, 40].map((row) => [row, 0]));
  });

  it("start with the window that names the keys, before the grid's first answer", async () => {
    const { source, asked, state, released } = recorded(15, 25, 10);
    state.held = true;
    const m = model(source, 25);
    await planned();
    // The grid's own opener stays out until the export is written.
    state.held = false;
    let own = "";
    state.change = (window) => {
      own ||= window.snapshot;
      return window;
    };
    const rows = await read(await exportGrid(m, { values: "raw" }));
    expect(rows).toHaveLength(17);
    expect(
      asked.map(({ request: { snapshot, acrossOffset } }) => [snapshot, acrossOffset]),
    ).toEqual([
      [null, 0],
      [null, 0],
      [own, 10],
      [own, 20],
    ]);
    expect(released).toEqual([own]);
    asked[0]!.go();
    await settle();
    expect(cell(m, 0, 2).text).toBe("2");
  });

  it("fail where a page's totals are not those the grid shows", async () => {
    const { source, state } = recorded(3, 4, 10);
    const m = model(source, 4);
    await settle();
    state.change = (window) => ({
      ...window,
      columnTotals: [[999_999], ...window.columnTotals!.slice(1)],
    });
    await expect(exportGrid(m)).rejects.toThrow(/totals/);
    // Those it comes to show while the export reads, too.
    const late = recorded(3, 20, 10);
    const wide = model(late.source, 20);
    await settle();
    late.state.held = true;
    const exported = expect(exportGrid(wide)).rejects.toThrow(/totals/);
    await settle();
    const read = late.asked.slice(-2);
    toKey(wide, 14);
    await settle();
    late.asked.at(-1)!.go();
    await settle();
    expect(wide.totalsRow!.cellAt(wide.columnIndex(idOf(wide, "k010"))).state).toBe("value");
    late.state.change = (window, { acrossOffset }) =>
      acrossOffset === 10
        ? { ...window, columnTotals: [[999_999], ...window.columnTotals!.slice(1)] }
        : window;
    for (const { go } of read) go();
    await exported;
  });

  it("fail where a block disagrees with those read before it, whichever answers first", async () => {
    const { source, state, asked } = recorded(15, 25, 10);
    const m = model(source, 25);
    await settle();
    state.held = true;
    state.change = (window, { acrossOffset }) =>
      acrossOffset === 10 ? { ...window, rows: [...window.rows].reverse() } : window;
    const before = asked.length;
    const exported = exportGrid(m);
    const failed = expect(exported).rejects.toThrow("says other rows from 0");
    await settle();
    expect(asked).toHaveLength(before + 2);
    asked.at(-1)!.go();
    await settle();
    asked.at(-2)!.go();
    await failed;
  });
});
