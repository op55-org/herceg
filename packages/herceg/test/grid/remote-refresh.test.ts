// A refresh keeps the view: expanded groups keep their places and lengths
// until windows of the new snapshot place them, and the row at the top
// stays there, by its record's key where the source locates it or the new
// snapshot has it near its place, else the row now at its place.

import { afterEach, describe, expect, it } from "vitest";
import { createRemoteGridModel, type RemoteGridModel } from "../../src/grid/remote.ts";
import type { GridSource, LocateRequest, RowsRequest } from "../../src/grid/source.ts";

const models: { dispose(): void }[] = [];
afterEach(() => {
  for (const model of models.splice(0)) model.dispose();
});

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 1));
};

/** A record: its id, and the fields it is grouped by. */
interface Row {
  readonly id: number;
  readonly region: string;
  readonly kind: string;
}

/** The records a snapshot holds, in order. */
type Snapshot = readonly Row[];

/** Records of groups `sizes` by region, ids from `first` on, their kinds taken in turn from `kinds`. */
function groups(sizes: readonly [string, number][], first = 0, kinds = ["x"]): Snapshot {
  let id = first;
  return sizes.flatMap(([region, rows]) =>
    Array.from({ length: rows }, () => ({ region, kind: kinds[id % kinds.length]!, id: id++ })),
  );
}

/** Category column of `values`. */
const category = (values: readonly string[]) => {
  const dictionary = [...new Set(values)];
  return { codes: Int32Array.from(values, (v) => dictionary.indexOf(v)), dictionary };
};

/**
 * Novi's source: it learns a list's length only from its last window, and
 * a group's header says how many rows it holds; groups come in the order
 * their first records do. Before its last window, the top level of groups
 * is estimated at `estimate`, and a group's rows at `rows(request)`, where
 * given. `next()` is the snapshot a refresh reads. With `locating`, it
 * says where a record is. While `gate.hold`, rows windows of groups wait
 * for `release()`.
 */
function source(
  first: Snapshot,
  options: {
    estimate?: number;
    locating?: boolean;
    rows?: (request: RowsRequest) => number;
  } = {},
) {
  const { estimate, locating = false } = options;
  let snapshots = 0;
  let current = first;
  const held = new Map<string, Snapshot>();
  const asked: RowsRequest[] = [];
  const located: LocateRequest[] = [];
  const gate = { hold: false, waiting: [] as (() => void)[] };
  const grid: GridSource = {
    schema: {
      source: "t",
      version: "1",
      fields: { id: "number", region: "category", kind: "category", v: "number" },
      key: "id",
    },
    async rows(request) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const snapshot = request.snapshot ?? `s${++snapshots}`;
      if (!held.has(snapshot)) held.set(snapshot, current);
      asked.push(request);
      const by = (request.query.group?.by ?? []) as readonly ("region" | "kind")[];
      const rows = held
        .get(snapshot)!
        .filter((row) => request.parent.every((key, level) => row[by[level]!] === key));
      const base = {
        revision: request.revision,
        snapshot,
        parent: request.parent,
        offset: request.offset,
      };
      const level = request.parent.length;
      if (level === by.length) {
        if (gate.hold && level > 0) await new Promise<void>((go) => gate.waiting.push(go));
        const some = rows.slice(request.offset, request.offset + request.limit);
        const last = some.length < request.limit;
        return {
          ...base,
          kind: "rows",
          length: some.length,
          total: last ? rows.length : null,
          ...(!last && level > 0 && options.rows && { estimate: options.rows(request) }),
          columns: {
            id: Float64Array.from(some, (row) => row.id),
            region: category(some.map((row) => row.region)),
            kind: category(some.map((row) => row.kind)),
            v: Float64Array.from(some, (row) => row.id * 10),
          },
        };
      }
      const field = by[level]!;
      const keys = [...new Set(rows.map((row) => row[field]))];
      const some = keys.slice(request.offset, request.offset + request.limit);
      const last = some.length < request.limit;
      const members = some.map((key) => rows.filter((row) => row[field] === key));
      const below = by[level + 1];
      return {
        ...base,
        kind: "groups",
        length: some.length,
        ...(last
          ? { total: keys.length }
          : { total: null, ...(level === 0 && estimate !== undefined && { estimate }) }),
        columns: {
          // The keys of the groups above, then theirs.
          ...Object.fromEntries(
            request.parent.map((key, at) => [by[at], category(some.map(() => String(key)))]),
          ),
          [field]: category(some),
          n: Float64Array.from(members, (m) => m.length),
        },
        rowCounts: Float64Array.from(members, (m) => m.length),
        childCounts: Float64Array.from(members, (m) =>
          below ? new Set(m.map((row) => row[below])).size : m.length,
        ),
      };
    },
  };
  if (locating)
    grid.locate = async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      located.push(request);
      const rows = held.get(request.snapshot)!;
      const by = (request.query.group?.by ?? []) as readonly ("region" | "kind")[];
      const row = rows.find(({ id }) => id === request.key);
      const answer = { revision: request.revision, snapshot: request.snapshot };
      if (!row) return { ...answer, address: null, ancestors: [] };
      const path = by.map((field) => row[field]);
      const under = (depth: number) =>
        rows.filter((other) => by.slice(0, depth).every((field) => other[field] === row[field]));
      return {
        ...answer,
        address: { parent: path, offset: under(by.length).indexOf(row) },
        ancestors: by.map((field, depth) => ({
          parent: path.slice(0, depth),
          offset: [...new Set(under(depth).map((other) => other[field]))].indexOf(row[field]),
        })),
      };
    };
  return {
    grid,
    asked,
    located,
    gate,
    release() {
      gate.hold = false;
      for (const go of gate.waiting.splice(0)) go();
    },
    next(snapshot: Snapshot) {
      current = snapshot;
    },
  };
}

function model(grid: GridSource, by: readonly string[]): RemoteGridModel {
  const m = createRemoteGridModel({
    source: grid,
    query: by.length > 0 ? { group: { by, aggregate: [{ op: "count", as: "n" }] } } : {},
    columns: [{ field: "id" }, { field: "region" }, { field: "v" }],
    blockSize: 128,
    settleDelay: 0,
    locale: "en-US",
  });
  m.setViewport(600, 400);
  models.push(m);
  return m;
}

/** What the row at the top shows. */
function top(m: RemoteGridModel): string {
  const first = Math.floor(m.top / m.rowHeight);
  const row = m.row(first);
  return row.kind === "group"
    ? `group ${JSON.stringify(row.key)}`
    : row.kind === "row"
      ? `record ${String(row.key)}`
      : `a placeholder (${row.state})`;
}

/** Scrolls down to `row` a few screens at a time, as a person reads on. */
async function readTo(m: RemoteGridModel, row: number) {
  for (let at = 0; at <= row; at += 100) {
    m.scrollTo({ top: m.rowHeight * Math.min(at, row) });
    await settle();
  }
  m.scrollTo({ top: m.rowHeight * row });
  await settle();
}

const NOVI: [string, number][] = [
  ["a", 100],
  ["b", 10_000],
  ["c", 100],
  ["d", 100],
];

describe("a refresh", () => {
  it("keeps a grouped grid's view, with no jump while loading (Novi's example)", async () => {
    const { grid, asked } = source(groups(NOVI));
    const m = model(grid, ["region"]);
    await settle();
    m.setExpanded(["b"], true);
    await settle();
    await readTo(m, 2_900);
    expect(top(m)).toBe("record 2998");
    expect([m.top, m.rowCount]).toEqual([81_200, 10_004]);
    const before = asked.length;
    m.refresh();
    // At once: as long as before, the same offset, a placeholder at the top.
    expect([m.top, m.rowCount]).toEqual([81_200, 10_004]);
    expect(top(m)).toBe("a placeholder (loading)");
    await settle();
    await settle();
    expect(top(m)).toBe("record 2998");
    expect([m.top, m.rowCount]).toEqual([81_200, 10_004]);
    expect(m.isExpanded(["b"])).toBe(true);
    // The groups' window first, then the rows in view of "b".
    const after = asked
      .slice(before)
      .map((r) => `${r.snapshot} [${r.parent.join("/")}] @${r.offset}`);
    expect(after[0]).toBe("null [] @0");
    expect(after.slice(1)).toContain("s2 [b] @2816");
    expect(after.slice(1)).not.toContain("s2 [b] @0");
  });

  it("keeps the same record at the top when a group above grows", async () => {
    const { grid, next } = source(groups(NOVI));
    const m = model(grid, ["region"]);
    await settle();
    m.setExpanded(["a"], true);
    m.setExpanded(["b"], true);
    await settle();
    await readTo(m, 1_000);
    const shown = top(m);
    expect(shown).toMatch(/^record /);
    const id = Number(shown.slice(7));
    // "a" grows by 50 rows: ids of "b" and after stay theirs.
    const grown = groups(NOVI);
    next([...grown.slice(0, 100), ...groups([["a", 50]], 20_000), ...grown.slice(100)]);
    m.refresh();
    await settle();
    await settle();
    expect(top(m)).toBe(`record ${id}`);
    expect(m.top).toBe((1_000 + 50) * m.rowHeight);
  });
  it("keeps nested groups open, at their places and lengths, the record at the top too", async () => {
    const { grid, asked } = source(groups(NOVI, 0, ["x", "y"]));
    const m = model(grid, ["region", "kind"]);
    await settle();
    m.setExpanded(["b"], true);
    await settle();
    m.setExpanded(["b", "x"], true);
    await settle();
    await readTo(m, 1_500);
    const before = { top: m.top, rows: m.rowCount, shown: top(m) };
    expect(before.shown).toMatch(/^record /);
    m.refresh();
    expect([m.top, m.rowCount]).toEqual([before.top, before.rows]);
    const at = asked.length;
    await settle();
    await settle();
    expect({ top: m.top, rows: m.rowCount, shown: top(m) }).toEqual(before);
    expect([m.isExpanded(["b"]), m.isExpanded(["b", "x"])]).toEqual([true, true]);
    // The rows in view were asked for once their groups were placed, and not from the start.
    const parents = asked.slice(at).map((r) => `[${r.parent.join("/")}] @${r.offset}`);
    expect(parents).not.toContain("[b/x] @0");
  });

  it("shows the row now at the top's place where its record is gone", async () => {
    const { grid, next } = source(groups(NOVI));
    const m = model(grid, ["region"]);
    await settle();
    m.setExpanded(["b"], true);
    await settle();
    await readTo(m, 2_900);
    expect(top(m)).toBe("record 2998");
    next(groups(NOVI).filter((row) => row.id !== 2_998));
    m.refresh();
    await settle();
    await settle();
    expect([m.top, m.rowCount, top(m)]).toEqual([81_200, 10_003, "record 2999"]);
  });

  it("closes a group the new snapshot lacks, the record at the top kept", async () => {
    const { grid, next } = source(groups(NOVI));
    const m = model(grid, ["region"]);
    await settle();
    m.setExpanded(["a"], true);
    m.setExpanded(["b"], true);
    await settle();
    await readTo(m, 1_000);
    const shown = top(m);
    expect(shown).toMatch(/^record /);
    // "a" and its 100 rows are gone; "b" moves up 101 rows.
    next(groups(NOVI).filter((row) => row.region !== "a"));
    m.refresh();
    await settle();
    await settle();
    // Its rows go; it stays asked open, as under a filter that leaves it out.
    expect(m.rowCount).toBe(3 + 10_000);
    expect(m.row(0)).toMatchObject({ kind: "group", key: ["b"], expanded: true });
    expect(m.isExpanded(["a"])).toBe(true);
    expect(m.expandedKeys()).toEqual([["a"], ["b"]]);
    expect(top(m)).toBe(shown);
    expect(m.top).toBe((1_000 - 101) * m.rowHeight);
  });

  it("closes the group the view is in once the new snapshot lacks it, the list as long as it says", async () => {
    const { grid, next } = source(groups(NOVI));
    const m = model(grid, ["region"]);
    await settle();
    m.setExpanded(["b"], true);
    await settle();
    await readTo(m, 2_900);
    next(groups(NOVI).filter((row) => row.region !== "b"));
    m.refresh();
    await settle();
    await settle();
    expect(m.rowCount).toBe(3);
    expect([0, 1, 2].map((i) => m.row(i))).toMatchObject([
      { key: ["a"] },
      { key: ["c"] },
      { key: ["d"] },
    ]);
    expect(m.status.error).toBeNull();
  });

  it("holds the length of groups known by an estimate, and the view in one", async () => {
    // 300 groups of 30 rows, estimated at 400 before the last window.
    const sizes = Array.from({ length: 300 }, (_, i): [string, number] => [`g${1_000 + i}`, 30]);
    const { grid } = source(groups(sizes), { estimate: 400 });
    const m = model(grid, ["region"]);
    await settle();
    expect(m.rowCount).toBe(400);
    m.setExpanded(["g1100"], true);
    await settle();
    await readTo(m, 115);
    const before = { top: m.top, rows: m.rowCount, shown: top(m) };
    expect(before.shown).toMatch(/^record 30\d\d$/);
    expect(before.rows).toBe(430);
    m.refresh();
    expect([m.top, m.rowCount]).toEqual([before.top, before.rows]);
    await settle();
    await settle();
    expect({ top: m.top, rows: m.rowCount, shown: top(m) }).toEqual(before);
  });

  it("holds the length of a group's rows known by an estimate until its own windows answer", async () => {
    // "b" counts 10,000 rows; its windows estimate 1,000 past the furthest read.
    let read = 0;
    const { grid, gate, release, next } = source(groups(NOVI), {
      rows: (request) => {
        read = Math.max(read, request.offset + request.limit);
        return Math.min(10_000, read + 1_000);
      },
    });
    const m = model(grid, ["region"]);
    await settle();
    m.setExpanded(["b"], true);
    await settle();
    await readTo(m, 2_900);
    const before = { top: m.top, rows: m.rowCount, shown: top(m) };
    expect(before.shown).toBe("record 2998");
    expect(before.rows).toBeLessThan(4 + 10_000);
    expect(m.exactRowCount).toBeNull();
    // A group "a0" comes before "b", which moves down a place.
    next([
      ...groups(NOVI).slice(0, 100),
      ...groups([["a0", 5]], 50_000),
      ...groups(NOVI).slice(100),
    ]);
    gate.hold = true;
    m.refresh();
    expect([m.top, m.rowCount]).toEqual([before.top, before.rows]);
    await settle();
    await settle();
    // Placed by the groups' window a place down, the view with it: as long
    // as it was, while its own windows wait.
    expect(m.row(2)).toMatchObject({ kind: "group", key: ["b"], expanded: true });
    expect([m.top, m.rowCount]).toEqual([before.top + m.rowHeight, before.rows + 1]);
    expect(m.exactRowCount).toBeNull();
    release();
    await settle();
    await settle();
    expect({ top: m.top, rows: m.rowCount, shown: top(m) }).toEqual({
      top: before.top + m.rowHeight,
      rows: before.rows + 1,
      shown: before.shown,
    });
  });

  it("keeps an ungrouped grid's record at the top as rows come before it, near its place", async () => {
    const { grid, next } = source(groups(NOVI));
    const m = model(grid, []);
    await settle();
    await readTo(m, 2_900);
    expect(top(m)).toBe("record 2900");
    next([...groups([["a", 20]], 50_000), ...groups(NOVI)]);
    m.refresh();
    await settle();
    await settle();
    expect(top(m)).toBe("record 2900");
    expect(m.top).toBe(2_920 * m.rowHeight);
  });

  it("keeps the record at the top where the source locates it, far from its place", async () => {
    const { grid, next, located } = source(groups(NOVI), { locating: true });
    const m = model(grid, []);
    await settle();
    await readTo(m, 300);
    expect(top(m)).toBe("record 300");
    next([...groups([["a", 300]], 50_000), ...groups(NOVI)]);
    m.refresh();
    await settle();
    await settle();
    expect(located.map(({ key }) => key)).toEqual([300]);
    expect(top(m)).toBe("record 300");
    expect(m.top).toBe(600 * m.rowHeight);
  });

  for (const at of [10, 0])
    it(`keeps the record at the top in a group the source locates in another window, from place ${at}`, async () => {
      // 256 groups of 2 rows, "b" of 400 among them; the refresh moves it to place 140.
      const names = Array.from({ length: 256 }, (_, i) => (i === at ? "b" : `g${1_000 + i}`));
      const all = groups(names.map((name): [string, number] => [name, name === "b" ? 400 : 2]));
      const { grid, next } = source(all, { locating: true });
      const m = model(grid, ["region"]);
      await settle();
      m.setExpanded(["b"], true);
      await settle();
      await readTo(m, 300);
      // Its record `ordinal` of "b": from place 0, the view goes to the top while "b" is away.
      const ordinal = 300 - at - 1;
      expect(top(m)).toBe(`record ${at * 2 + ordinal}`);
      const rest = names.filter((name) => name !== "b");
      const order = [...rest.slice(0, 140), "b", ...rest.slice(140)];
      next(order.flatMap((name) => all.filter((row) => row.region === name)));
      m.refresh();
      await settle();
      await settle();
      expect(m.row(140)).toMatchObject({ kind: "group", key: ["b"], expanded: true });
      expect(top(m)).toBe(`record ${at * 2 + ordinal}`);
      expect(m.top).toBe((141 + ordinal) * m.rowHeight);
    });

  it("takes a located group's count as its total when its rows were read up to it first", async () => {
    // "b" of 256 rows, whose windows estimate 1,000, moves from place 10 to place 140.
    const names = Array.from({ length: 256 }, (_, i) => (i === 10 ? "b" : `g${1_000 + i}`));
    const all = groups(names.map((name): [string, number] => [name, name === "b" ? 256 : 2]));
    const { grid, next } = source(all, { locating: true, rows: () => 1_000 });
    // Once the refresh is asked, the groups' window placing "b" and b's window past its rows wait.
    let waits = false;
    const waiting: { request: RowsRequest; go: () => void }[] = [];
    const answer = (level: number) =>
      waiting
        .splice(
          waiting.findIndex(({ request }) => request.parent.length === level),
          1,
        )[0]!
        .go();
    const deferred: GridSource = {
      ...grid,
      async rows(request, signal) {
        if (waits && request.offset === (request.parent.length === 0 ? 128 : 256))
          await new Promise<void>((go) => waiting.push({ request, go }));
        return grid.rows(request, signal);
      },
    };
    const m = model(deferred, ["region"]);
    await settle();
    m.setExpanded(["b"], true);
    await settle();
    await readTo(m, 250);
    expect(top(m)).toBe("record 259");
    const rest = names.filter((name) => name !== "b");
    const order = [...rest.slice(0, 140), "b", ...rest.slice(140)];
    next(order.flatMap((name) => all.filter((row) => row.region === name)));
    waits = true;
    m.refresh();
    await settle();
    await settle();
    // Located, "b" has its rows read to 256 before its count is known: estimated.
    expect(waiting).toHaveLength(2);
    expect(m.exactRowCount).toBeNull();
    // The groups' window gives its count, which the rows read reach: no window past them is needed.
    answer(0);
    await settle();
    await settle();
    expect(m.row(140)).toMatchObject({ kind: "group", key: ["b"], expanded: true });
    expect(m.row(141 + 255)).toMatchObject({ kind: "row", key: 255 + 20, setSize: 256 });
    expect([m.rowCount, m.exactRowCount, m.estimatedRowCount]).toEqual([512, 512, null]);
    expect(top(m)).toBe("record 259");
    answer(1);
    await settle();
    expect([m.rowCount, m.exactRowCount]).toEqual([512, 512]);
  });

  it("keeps the record at the top through a second refresh before the first one's rows came", async () => {
    const { grid, next } = source(groups(NOVI));
    const m = model(grid, []);
    await settle();
    await readTo(m, 2_900);
    next([...groups([["a", 20]], 50_000), ...groups(NOVI)]);
    m.refresh();
    expect(top(m)).toBe("a placeholder (loading)");
    m.refresh();
    await settle();
    await settle();
    expect(top(m)).toBe("record 2900");
    expect(m.top).toBe(2_920 * m.rowHeight);
  });

  it("leaves the view where the user moves it before the new rows come", async () => {
    const { grid, next } = source(groups(NOVI));
    const m = model(grid, []);
    await settle();
    await readTo(m, 2_900);
    next([...groups([["a", 20]], 50_000), ...groups(NOVI)]);
    // Away and back again.
    m.refresh();
    m.scrollTo({ top: 100 * m.rowHeight });
    m.scrollTo({ top: 2_900 * m.rowHeight });
    await settle();
    await settle();
    expect([m.top, top(m)]).toEqual([2_900 * m.rowHeight, "record 2880"]);
    // A cell focused, and the next refresh keeps the row now at the top.
    next([...groups([["a", 40]], 50_000), ...groups(NOVI)]);
    m.refresh();
    m.focusCell(2_905, "id");
    await settle();
    await settle();
    expect([m.top, top(m)]).toEqual([2_900 * m.rowHeight, "record 2860"]);
    // Scrolled sideways, it keeps it still.
    next([...groups([["a", 60]], 50_000), ...groups(NOVI)]);
    m.refresh();
    m.scrollTo({ left: 10 });
    await settle();
    await settle();
    expect([m.top, top(m)]).toEqual([2_920 * m.rowHeight, "record 2860"]);
  });
});
