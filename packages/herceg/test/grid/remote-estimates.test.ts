// A list whose length a source knows only roughly: windows that estimate
// it beside a null total, the grid sized by the estimate, and the true
// length taking over once a window gives it.

import { afterEach, describe, expect, it } from "vitest";
import { createRemoteGridModel, type RemoteGridModel } from "../../src/grid/remote.ts";
import { checkWindow } from "../../src/grid/remote-checks.ts";
import { type GridSource, GridSourceError, type RowsRequest } from "../../src/grid/source.ts";

const ROW = 28;

const models: RemoteGridModel[] = [];
afterEach(() => {
  for (const model of models.splice(0)) model.dispose();
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Lets answers arrive and the model plan again (after a jump's settling too). */
const settle = async () => {
  for (let i = 0; i < 6; i++) await wait(1);
};

/**
 * A source of `rows` records (id = place) that says its total only in its
 * last window or one past the end, and `estimate(request)` beside a null
 * total; grouped queries see the records as groups of ten.
 */
function estimating(rows: number, estimate: (request: RowsRequest) => number | undefined) {
  const asked: RowsRequest[] = [];
  const source: GridSource = {
    schema: { source: "t", version: "1", fields: { id: "number", ten: "number" }, key: "id" },
    async rows(request) {
      asked.push(request);
      const grouped = request.query.group !== undefined && request.parent.length === 0;
      const size = grouped ? Math.ceil(rows / 10) : rows;
      const length = Math.max(0, Math.min(request.limit, size - request.offset));
      const last = request.offset + length >= size;
      const ids = Float64Array.from({ length }, (_, i) => request.offset + i);
      const base = {
        revision: request.revision,
        snapshot: "s1",
        parent: request.parent,
        offset: request.offset,
        length,
        ...(last ? { total: size } : { total: null, estimate: estimate(request) }),
      };
      return grouped
        ? {
            ...base,
            kind: "groups",
            columns: { ten: ids.map((i) => i * 10) },
            rowCounts: new Float64Array(length).fill(10),
            childCounts: new Float64Array(length).fill(10),
          }
        : {
            ...base,
            kind: "rows",
            columns: { id: ids, ten: ids.map((i) => Math.floor(i / 10) * 10) },
          };
    },
  };
  return { source, asked };
}

function model(source: GridSource, options: { blockSize?: number; settleDelay?: number } = {}) {
  const m = createRemoteGridModel({
    source,
    locale: "en-US",
    columns: [{ field: "id" }],
    blockSize: 512,
    settleDelay: 0,
    ...options,
  });
  m.setViewport(600, 400);
  models.push(m);
  return m;
}

/** Where the view rests when scrolled to its end. */
const end = (m: RemoteGridModel) => m.contentHeight - m.viewportHeight;

describe("estimated lengths", () => {
  it("reaches row 150,000 with one scroll and a handful of windows (Novi's example)", async () => {
    const { source, asked } = estimating(300_000, () => 300_000);
    // Novi's settings: the default settling.
    const m = model(source, { settleDelay: undefined as never });
    await settle();
    expect(m.rowCount).toBe(300_000);
    expect(m.contentHeight).toBe(300_000 * ROW);
    expect(m.status).toMatchObject({ total: null, estimate: 300_000 });
    expect(m.exactRowCount).toBeNull();
    m.scrollTo({ top: 150_000 * ROW });
    await wait(200);
    expect(m.cellAt(150_000, 0).text).toBe("150,000");
    expect(asked.length).toBeLessThanOrEqual(6);
    // Asked where the view is, not read up to it.
    expect(asked.at(-1)!.offset).toBeGreaterThan(140_000);
  });

  it("follows an estimate that rises, then falls below what has been read", async () => {
    let said = 2000;
    const { source } = estimating(100_000, () => said);
    const m = model(source);
    await settle();
    expect(m.rowCount).toBe(2000);
    said = 5000;
    m.scrollTo({ top: 1500 * ROW });
    await settle();
    expect(m.rowCount).toBe(5000);
    // An estimate under what has been read: what has been read and a block more.
    said = 100;
    m.scrollTo({ top: 3000 * ROW });
    await settle();
    expect(m.status.estimate).toBe(100);
    // Blocks of 512 read up to the view and one past it, and a block more.
    expect(m.rowCount).toBeGreaterThan(3000);
    expect(m.rowCount).toBeLessThanOrEqual(3000 + 3 * 512);
    expect(m.rowCount % 512).toBe(0);
  });

  it("takes the true length below the estimate, rows past it gone, the view at rest", async () => {
    const { source } = estimating(280_000, () => 300_000);
    const m = model(source);
    await settle();
    m.focusCell(10, "id");
    m.select(10);
    m.scrollTo({ top: 295_000 * ROW });
    await settle();
    expect(m.status).toMatchObject({ total: 280_000, estimate: null });
    expect(m.rowCount).toBe(280_000);
    expect(m.exactRowCount).toBe(280_000);
    expect(m.top).toBe(end(m));
    await settle();
    expect(m.cellAt(279_999, 0).text).toBe("279,999");
    // Focus and selection keep their record.
    expect(m.focus?.rowIndex).toBe(10);
    expect(m.keyAt(10)).toBe(10);
    expect(m.isSelected(10)).toBe(true);
  });

  it("keeps the true length when an answer asked before it brings an estimate after it", async () => {
    // 600 records, answered when the test says: a window short of its limit gives the total.
    const pending: { request: RowsRequest; go: () => void }[] = [];
    const source: GridSource = {
      schema: { source: "t", version: "1", fields: { id: "number", ten: "number" }, key: "id" },
      rows: (request) =>
        new Promise((resolve) => {
          const length = Math.max(0, Math.min(request.limit, 600 - request.offset));
          const ids = Float64Array.from({ length }, (_, i) => request.offset + i);
          pending.push({
            request,
            go: () =>
              resolve({
                kind: "rows",
                revision: request.revision,
                snapshot: "s1",
                parent: request.parent,
                offset: request.offset,
                length,
                ...(length < request.limit ? { total: 600 } : { total: null, estimate: 10_000 }),
                columns: { id: ids, ten: ids.map((i) => Math.floor(i / 10) * 10) },
              }),
          });
        }),
    };
    const answer = async (offset: number) => {
      const at = pending.findIndex(({ request }) => request.offset === offset);
      expect(at).toBeGreaterThanOrEqual(0);
      pending.splice(at, 1)[0]!.go();
      await settle();
    };
    const m = model(source, { blockSize: 128 });
    await settle();
    await answer(0);
    expect(m.status).toMatchObject({ total: null, estimate: 10_000 });
    // A view across the last two windows.
    m.scrollTo({ top: 500 * ROW });
    await settle();
    // Two requests at a time: the window read ahead of the first, then the view's.
    await answer(128);
    // The last window answers first; the one before it, asked before it, after.
    await answer(512);
    expect(m.status).toMatchObject({ total: 600, estimate: null });
    await answer(384);
    expect(m.status).toMatchObject({ total: 600, estimate: null });
    expect(m.cellAt(400, 0).text).toBe("400");
  });

  it("refuses an answer asked before the total that holds rows past it", async () => {
    // Full windows, each answer's total as the test says.
    const pending: { request: RowsRequest; go: (total: number | null) => void }[] = [];
    const source: GridSource = {
      schema: { source: "t", version: "1", fields: { id: "number", ten: "number" }, key: "id" },
      rows: (request) =>
        new Promise((resolve) => {
          const ids = Float64Array.from({ length: request.limit }, (_, i) => request.offset + i);
          pending.push({
            request,
            go: (total) =>
              resolve({
                kind: "rows",
                revision: request.revision,
                snapshot: "s1",
                parent: request.parent,
                offset: request.offset,
                length: request.limit,
                ...(total === null ? { total: null, estimate: 10_000 } : { total }),
                columns: { id: ids, ten: ids.map((i) => Math.floor(i / 10) * 10) },
              }),
          });
        }),
    };
    const answer = async (offset: number, total: number | null) => {
      const at = pending.findIndex(({ request }) => request.offset === offset);
      expect(at).toBeGreaterThanOrEqual(0);
      pending.splice(at, 1)[0]!.go(total);
      await settle();
    };
    const m = model(source, { blockSize: 128 });
    await settle();
    await answer(0, null);
    m.scrollTo({ top: 500 * ROW });
    await settle();
    await answer(128, null);
    await answer(384, 600);
    // Rows 512 to 639, of a list of 600.
    await answer(512, null);
    expect(m.status).toMatchObject({ total: 600, estimate: null });
    expect(m.status.error).toMatchObject({ code: "invalid-response" });
    expect(m.rowIndexOfKey(610)).toBe(-1);
  });

  it("takes the true length above the estimate as the view reaches it", async () => {
    const { source } = estimating(2600, () => 2000);
    const m = model(source);
    await settle();
    expect(m.rowCount).toBe(2000);
    m.scrollTo({ top: end(m) });
    await settle();
    // Read past the estimate: what has been read and a block more.
    expect(m.rowCount).toBeGreaterThan(2000);
    expect(m.rowCount % 512).toBe(0);
    for (let scrolls = 0; scrolls < 4 && m.status.total === null; scrolls++) {
      m.scrollTo({ top: end(m) });
      await settle();
    }
    expect(m.status).toMatchObject({ total: 2600, estimate: null });
    expect(m.rowCount).toBe(2600);
    expect(m.cellAt(2599, 0).text).toBe("2,599");
  });

  it("keeps the rows in view as the estimate changes", async () => {
    let said = 50_000;
    const { source } = estimating(100_000, () => said);
    const m = model(source);
    await settle();
    m.scrollTo({ top: 20_000 * ROW });
    await settle();
    const top = m.top;
    said = 80_000;
    m.scrollTo({ top: 20_600 * ROW });
    await settle();
    m.scrollTo({ top });
    await settle();
    expect(m.rowCount).toBe(80_000);
    expect(m.top).toBe(top);
    expect(m.cellAt(Math.floor(top / ROW), 0).text).toBe((20_000).toLocaleString("en-US"));
  });

  it("estimates a grouped query's groups", async () => {
    const { source } = estimating(100_000, (request) =>
      request.parent.length === 0 ? 9000 : undefined,
    );
    const m = createRemoteGridModel({
      source,
      locale: "en-US",
      columns: [{ field: "ten" }, { field: "id" }],
      query: { group: { by: ["ten"], aggregate: [] } } as never,
      settleDelay: 0,
    });
    models.push(m);
    m.setViewport(600, 400);
    await settle();
    expect(m.status).toMatchObject({ total: null, estimate: 9000 });
    expect(m.rowCount).toBe(9000);
  });

  it("refuses an estimate beside a number total, and one that is not a count", () => {
    const request: RowsRequest = {
      query: { version: 1, source: "t" } as never,
      revision: 1,
      schemaVersion: "1",
      snapshot: null,
      parent: [],
      offset: 0,
      limit: 2,
      fields: ["id"],
    };
    const answer = (total: number | null, estimate: number) => ({
      kind: "rows" as const,
      revision: 1,
      snapshot: "s",
      parent: [],
      offset: 0,
      length: 2,
      total,
      estimate,
      columns: { id: Float64Array.of(0, 1) },
    });
    const kinds = { id: "number" };
    expect(() => checkWindow(answer(2, 2), request, "rows", kinds)).toThrow(
      /has an estimate beside its total/,
    );
    for (const bad of [-1, 1.5, Number.NaN, 2 ** 53])
      expect(() => checkWindow(answer(null, bad), request, "rows", kinds)).toThrow(
        /has an estimate of/,
      );
    expect(checkWindow(answer(null, 300_000), request, "rows", kinds).checked.estimate).toBe(
      300_000,
    );
  });

  it("refuses a total short of the rows its list's answers held", async () => {
    let total = 0;
    const { source } = estimating(100_000, () => 100_000);
    const lying: GridSource = {
      ...source,
      async rows(request, signal) {
        const answer = await source.rows(request, signal);
        return request.offset >= 2048
          ? {
              ...answer,
              length: 0,
              total,
              estimate: undefined,
              columns: { id: new Float64Array(0), ten: new Float64Array(0) },
            }
          : answer;
      },
    };
    total = 600;
    const m = model(lying);
    await settle();
    m.scrollTo({ top: 1000 * ROW });
    await settle();
    m.scrollTo({ top: 3000 * ROW });
    await settle();
    expect(m.status.error?.message).toMatch(/total of 600, short of the 1536 rows/);
  });
});

/**
 * Novi's source over one group "a" of `rows` records: it reads on from the
 * rows it has read, and refuses a window more than `reach` past them. A
 * window gives the total where it is the last; else, with `estimate`, null
 * and an estimate within reach, and without it, the group's count (in a
 * group) or null (not grouped).
 */
function readingOn(options: { rows?: number; reach?: number; estimate: boolean }) {
  const { rows = 200_123, reach = 100_000, estimate } = options;
  let read = 0;
  const asked: string[] = [];
  const window = (request: RowsRequest, withEstimate: boolean) => {
    if (request.offset > read + reach) {
      asked.push(`@${request.offset} refused`);
      throw new GridSourceError("window-refused", `More than ${reach} past the rows read.`);
    }
    const length = Math.max(0, Math.min(request.limit, rows - request.offset));
    read = Math.max(read, request.offset + length);
    asked.push(`@${request.offset} +${length}`);
    const last = length < request.limit;
    const total = last ? rows : withEstimate || request.parent.length === 0 ? null : rows;
    return {
      kind: "rows" as const,
      revision: request.revision,
      snapshot: "s1",
      parent: request.parent,
      offset: request.offset,
      length,
      total,
      ...(withEstimate && !last && { estimate: Math.min(rows, read + reach) }),
      columns: {
        id: Float64Array.from({ length }, (_, i) => request.offset + i),
        region: { codes: new Int32Array(length), dictionary: ["a"] },
      },
    };
  };
  const source: GridSource = {
    schema: { source: "t", version: "1", fields: { id: "number", region: "category" }, key: "id" },
    async rows(request) {
      await wait(0);
      if (request.query.group === undefined) return window(request, true);
      if (request.parent.length > 0) return window(request, estimate);
      const length = request.offset === 0 ? 1 : 0;
      return {
        kind: "groups",
        revision: request.revision,
        snapshot: "s1",
        parent: request.parent,
        offset: request.offset,
        length,
        total: 1,
        columns: {
          region: { codes: new Int32Array(length), dictionary: ["a"] },
          n: new Float64Array(length).fill(rows),
        },
        rowCounts: new Float64Array(length).fill(rows),
        childCounts: new Float64Array(length).fill(rows),
      };
    },
  };
  return { source, asked };
}

const byRegion = { group: { by: ["region"], aggregate: [{ op: "count", as: "n" }] } } as never;

function regional(source: GridSource, grouped: boolean) {
  const m = createRemoteGridModel({
    source,
    locale: "en-US",
    columns: [{ field: "id" }, { field: "region" }],
    query: grouped ? byRegion : {},
    blockSize: 512,
    settleDelay: 0,
  });
  m.setViewport(600, 400);
  models.push(m);
  return m;
}

/** The first row in view once the scrollbar is dragged to its end, and what it reads. */
async function atTheEnd(m: RemoteGridModel) {
  m.scrollTo({ top: m.contentHeight });
  await settle();
  const first = m.visibleRange({ rows: 0, columns: 0 }).rowStart;
  const row = m.row(first);
  return {
    first,
    kind: row.kind === "placeholder" ? `placeholder (${row.state})` : row.kind,
    text: m.cellAt(first, 0).text,
    refused: m.status.refused?.message ?? null,
  };
}

describe("estimated lengths of groups' lists", () => {
  it("keeps a group's rows within a source's reach as its windows estimate them (Novi's example)", async () => {
    // 1. Not grouped: the estimate keeps the list within reach.
    const flat = readingOn({ estimate: true });
    const m1 = regional(flat.source, false);
    await settle();
    expect(m1.rowCount).toBe(101_024);
    expect(m1.estimatedRowCount).toBe(101_024);
    expect(await atTheEnd(m1)).toEqual({
      first: 101_009,
      kind: "row",
      text: "101,009",
      refused: null,
    });
    expect(flat.asked).toEqual(["@0 +512", "@512 +512", "@100864 +512", "@101376 +512"]);

    // 2. Grouped, windows giving the group's count: the list is that long, its end refused.
    const counted = readingOn({ estimate: false });
    const m2 = regional(counted.source, true);
    await settle();
    m2.setExpanded(["a"], true);
    await settle();
    expect(m2.rowCount).toBe(200_124);
    expect(m2.exactRowCount).toBe(200_124);
    expect(m2.estimatedRowCount).toBeNull();
    expect(await atTheEnd(m2)).toMatchObject({ kind: "placeholder (refused)", text: "Not loaded" });

    // 3. Grouped, windows estimating: as the list not grouped, a group header more.
    const estimated = readingOn({ estimate: true });
    const m3 = regional(estimated.source, true);
    await settle();
    m3.setExpanded(["a"], true);
    await settle();
    expect(m3.rowCount).toBe(101_025);
    // The group's row still counts its rows.
    expect(m3.row(0)).toMatchObject({ kind: "group", rows: 200_123, expanded: true });
    expect(m3.cellAt(0, 0).text).toBe("a (200,123)");
    expect(m3.exactRowCount).toBeNull();
    expect(m3.estimatedRowCount).toBe(101_025);
    expect(m3.row(1)).toMatchObject({ setSize: -1 });
    expect(await atTheEnd(m3)).toEqual({
      first: 101_010,
      kind: "row",
      text: "101,009",
      refused: null,
    });
    expect(estimated.asked.filter((ask) => ask.includes("refused"))).toEqual([]);
  });
});

/**
 * Groups by region of `sizes` records each (ids from region index × 10⁶),
 * whose rows windows answer what `say` gives beside their rows (a total,
 * or null and an estimate) and, while `hold` holds, wait. Each refresh
 * reads a new snapshot of the same records.
 */
function groupsOf(
  sizes: Record<string, number>,
  say: (request: RowsRequest, rows: number) => { total: number | null; estimate?: number },
) {
  const regions = Object.keys(sizes);
  const asked: RowsRequest[] = [];
  let snapshots = 0;
  const gate = { hold: false, waiting: [] as (() => void)[] };
  const source: GridSource = {
    schema: { source: "t", version: "1", fields: { id: "number", region: "category" }, key: "id" },
    async rows(request) {
      await wait(0);
      if (gate.hold && request.parent.length > 0)
        await new Promise<void>((go) => gate.waiting.push(go));
      asked.push(request);
      const snapshot = request.snapshot ?? `s${++snapshots}`;
      const base = {
        revision: request.revision,
        snapshot,
        parent: request.parent,
        offset: request.offset,
      };
      if (request.parent.length === 0) {
        const some = regions.slice(request.offset, request.offset + request.limit);
        return {
          ...base,
          kind: "groups",
          length: some.length,
          total: regions.length,
          columns: {
            region: { codes: Int32Array.from(some, (_, i) => i), dictionary: some },
            n: Float64Array.from(some, (region) => sizes[region]!),
          },
          rowCounts: Float64Array.from(some, (region) => sizes[region]!),
          childCounts: Float64Array.from(some, (region) => sizes[region]!),
        };
      }
      const region = String(request.parent[0]);
      const rows = sizes[region]!;
      const length = Math.max(0, Math.min(request.limit, rows - request.offset));
      const first = regions.indexOf(region) * 1_000_000 + request.offset;
      return {
        ...base,
        kind: "rows",
        length,
        ...say(request, rows),
        columns: {
          id: Float64Array.from({ length }, (_, i) => first + i),
          region: { codes: new Int32Array(length), dictionary: [region] },
        },
      };
    },
  };
  const release = () => {
    gate.hold = false;
    for (const go of gate.waiting.splice(0)) go();
  };
  return { source, asked, gate, release };
}

/** A window's total where it is the last, else null and `estimate`. */
const lastOr =
  (estimate: (request: RowsRequest) => number) => (request: RowsRequest, rows: number) =>
    request.offset + request.limit >= rows
      ? { total: rows }
      : { total: null, estimate: estimate(request) };

function regionsGrid(source: GridSource) {
  const m = createRemoteGridModel({
    source,
    locale: "en-US",
    columns: [{ field: "id" }, { field: "region" }],
    query: byRegion,
    blockSize: 128,
    settleDelay: 0,
  });
  m.setViewport(600, 400);
  models.push(m);
  return m;
}

describe("a group's list sized by its windows' estimate", () => {
  it("grows with the estimate as rows are read, then takes the total a window gives", async () => {
    // Within reach: 1,000 rows past the furthest read.
    let read = 0;
    const { source } = groupsOf(
      { a: 5000, b: 3 },
      lastOr((request) => {
        read = Math.max(read, request.offset + request.limit);
        return Math.min(5000, read + 1000);
      }),
    );
    const m = regionsGrid(source);
    await settle();
    expect(m.rowCount).toBe(2);
    expect(m.exactRowCount).toBe(2);
    m.setExpanded(["a"], true);
    // The group's count until its first window answers.
    expect(m.rowCount).toBe(5002);
    expect(m.exactRowCount).toBe(5002);
    await settle();
    // Two blocks read: 256 + 1,000.
    expect(m.rowCount).toBe(1 + 1256 + 1);
    expect(m.exactRowCount).toBeNull();
    expect(m.row(1)).toMatchObject({ kind: "row", setIndex: 0, setSize: -1 });
    expect(m.status).toMatchObject({ total: 2, estimate: null });
    let before = m.rowCount;
    for (let scrolls = 0; scrolls < 12 && m.exactRowCount === null; scrolls++) {
      m.scrollTo({ top: end(m) });
      await settle();
      // Never past what the source reaches, never shorter than read.
      expect(m.rowCount).toBeGreaterThanOrEqual(before);
      expect(m.rowCount - 2).toBeLessThanOrEqual(Math.min(5000, read + 1000));
      before = m.rowCount;
    }
    expect(m.rowCount).toBe(5002);
    expect(m.exactRowCount).toBe(5002);
    expect(m.row(5000)).toMatchObject({ kind: "row", setIndex: 4999, setSize: 5000 });
    expect(m.cellAt(5000, 0).text).toBe("4,999");
    expect(m.cellAt(5001, 0).text).toBe("b (3)");
  });

  it("shrinks to the rows read as the estimate falls, focus and selection kept to what is there", async () => {
    let said = 3000;
    const { source } = groupsOf({ a: 50_000, b: 100 }, (request, rows) =>
      request.parent[0] === "b" || request.offset + request.limit >= rows
        ? { total: rows }
        : { total: null, estimate: said },
    );
    const m = regionsGrid(source);
    await settle();
    m.setExpanded(["a"], true);
    m.setExpanded(["b"], true);
    await settle();
    expect(m.rowCount).toBe(1 + 3000 + 1 + 100);
    // b's last records, in view at the end: one selected; a's row 1,999, not loaded, focused.
    m.scrollTo({ top: end(m) });
    await settle();
    const last = m.rowCount - 1;
    expect(m.keyAt(last)).toBe(1_000_099);
    m.select(last);
    m.focusCell(2000, "id", { reveal: false });
    expect(m.row(2000)).toMatchObject({ kind: "placeholder" });
    // An answer of a, past the rows read, estimates fewer than are read.
    said = 100;
    m.scrollTo({ top: 600 * ROW });
    await settle();
    const shown = m.rowCount - 102;
    // Read to the view and a block past it, and a block more.
    expect(shown).toBeGreaterThan(600);
    expect(shown).toBeLessThan(3000);
    expect(shown % 128).toBe(0);
    // b's record moved up with b, still selected; the focus is on a row there is.
    expect(m.rowIndexOfKey(1_000_099)).toBe(m.rowCount - 1);
    expect(m.isSelected(m.rowCount - 1)).toBe(true);
    expect(m.focus!.rowIndex).toBeLessThan(m.rowCount);
    expect(m.focus!.rowIndex).toBeGreaterThanOrEqual(0);
  });

  it.each([
    ["a total other than the group's count", "total", /changed its list's total/],
    ["rows past the group's count", "past", /holds rows past 1000, its list's total/],
  ] as const)("refuses %s, the group's list estimated", async (_, lie, message) => {
    // Rows windows estimate 600 rows of a group of 1,000; past row 512 they lie.
    const { source } = groupsOf({ a: 1000 }, () => ({ total: null, estimate: 600 }));
    const lying: GridSource = {
      ...source,
      async rows(request, signal) {
        const answer = await source.rows(request, signal);
        if (request.parent.length === 0 || request.offset < 512) return answer;
        if (lie === "total") return { ...answer, total: 900, estimate: undefined };
        const ids = Float64Array.from({ length: 128 }, (_, i) => request.offset + i);
        return {
          ...answer,
          length: 128,
          columns: { id: ids, region: { codes: new Int32Array(128), dictionary: ["a"] } },
        };
      },
    };
    const m = regionsGrid(lying);
    await settle();
    m.setExpanded(["a"], true);
    await settle();
    expect(m.rowCount).toBe(1 + 600);
    for (let scrolls = 0; scrolls < 6 && !m.status.error; scrolls++) {
      m.scrollTo({ top: end(m) });
      await settle();
    }
    expect(m.status.error).toMatchObject({ code: "invalid-response", message });
  });

  it("keeps the total a window gave when an answer asked before it estimates after it", async () => {
    // A group of 600 rows whose windows answer when the test says: the last gives the total.
    const pending: { request: RowsRequest; go: () => void }[] = [];
    const { source } = groupsOf(
      { a: 600 },
      lastOr(() => 10_000),
    );
    const deferred: GridSource = {
      ...source,
      rows: (request, signal) =>
        request.parent.length === 0
          ? source.rows(request, signal)
          : new Promise((resolve) =>
              pending.push({ request, go: () => resolve(source.rows(request, signal)) }),
            ),
    };
    const answer = async (offset: number) => {
      const at = pending.findIndex(({ request }) => request.offset === offset);
      expect(at).toBeGreaterThanOrEqual(0);
      pending.splice(at, 1)[0]!.go();
      await settle();
    };
    const m = regionsGrid(deferred);
    await settle();
    m.setExpanded(["a"], true);
    await settle();
    // An estimate past the group's count: the count bounds the list.
    await answer(0);
    expect([m.rowCount, m.exactRowCount]).toEqual([1 + 600, null]);
    await answer(128);
    expect([m.rowCount, m.exactRowCount]).toEqual([1 + 600, null]);
    // A view across the last two windows.
    m.scrollTo({ top: 500 * ROW });
    await settle();
    await answer(512);
    expect([m.rowCount, m.exactRowCount]).toEqual([1 + 600, 601]);
    // Asked before the total came, it estimates: the total stands.
    await answer(384);
    expect([m.rowCount, m.exactRowCount]).toEqual([1 + 600, 601]);
    expect(m.cellAt(400, 0).text).toBe("399");
  });

  it("takes the group's count as the total once its rows are read up to it, in whole blocks", async () => {
    // 1,024 records in full windows of 128: none is short of its limit, so none gives the
    // total; the list, bounded by the count, asks for none past it.
    const { source, asked } = groupsOf({ a: 1024 }, () => ({ total: null, estimate: 2000 }));
    const m = regionsGrid(source);
    await settle();
    m.setExpanded(["a"], true);
    await settle();
    expect([m.rowCount, m.exactRowCount, m.estimatedRowCount]).toEqual([1025, null, 1025]);
    m.scrollTo({ top: end(m) });
    await settle();
    expect([m.rowCount, m.exactRowCount, m.estimatedRowCount]).toEqual([1025, 1025, null]);
    expect(m.row(1024)).toMatchObject({ kind: "row", setSize: 1024 });
    expect(asked.filter((r) => r.parent.length > 0).every((r) => r.offset < 1024)).toBe(true);
  });

  it("estimates a group's groups below as a group's rows", async () => {
    // One region of 5,000 kinds of two records each; kinds' windows estimate.
    let read = 0;
    let estimate = 0;
    const source: GridSource = {
      schema: {
        source: "t",
        version: "1",
        fields: { id: "number", region: "category", kind: "number" },
        key: "id",
      },
      async rows(request) {
        await wait(0);
        const base = {
          revision: request.revision,
          snapshot: "s1",
          parent: request.parent,
          offset: request.offset,
        };
        const level = request.parent.length;
        if (level === 2) {
          const kind = request.parent[1] as number;
          const length = request.offset === 0 ? 2 : 0;
          return {
            ...base,
            kind: "rows",
            length,
            total: 2,
            columns: {
              id: Float64Array.from({ length }, (_, i) => kind * 2 + i),
              region: { codes: new Int32Array(length), dictionary: ["a"] },
              kind: new Float64Array(length).fill(kind),
            },
          };
        }
        const groups = level === 0 ? 1 : 5000;
        const length = Math.max(0, Math.min(request.limit, groups - request.offset));
        const last = request.offset + length >= groups;
        if (level === 1) {
          read = Math.max(read, request.offset + length);
          estimate = Math.min(groups, read + 1000);
        }
        return {
          ...base,
          kind: "groups",
          length,
          ...(last || level === 0 ? { total: groups } : { total: null, estimate }),
          columns: {
            region: { codes: new Int32Array(length), dictionary: ["a"] },
            ...(level === 1 && {
              kind: Float64Array.from({ length }, (_, i) => request.offset + i),
            }),
            n: new Float64Array(length).fill(level === 0 ? 10_000 : 2),
          },
          rowCounts: new Float64Array(length).fill(level === 0 ? 10_000 : 2),
          childCounts: new Float64Array(length).fill(level === 0 ? 5000 : 2),
        };
      },
    };
    const m = createRemoteGridModel({
      source,
      locale: "en-US",
      columns: [{ field: "id" }, { field: "kind" }],
      query: {
        group: { by: ["region", "kind"], aggregate: [{ op: "count", as: "n" }] },
      } as never,
      blockSize: 128,
      settleDelay: 0,
    });
    m.setViewport(600, 400);
    models.push(m);
    await settle();
    m.setExpanded(["a"], true);
    await settle();
    expect(m.rowCount).toBe(1 + estimate);
    expect(estimate).toBeLessThan(5000);
    expect(m.exactRowCount).toBeNull();
    expect(m.row(0)).toMatchObject({ kind: "group", rows: 10_000 });
    m.setExpanded(["a", 3], true);
    await settle();
    expect(m.rowCount).toBe(1 + estimate + 2);
    expect(m.cellAt(5, 0).text).toBe("6");
    for (let scrolls = 0; scrolls < 12 && m.exactRowCount === null; scrolls++) {
      m.scrollTo({ top: end(m) });
      await settle();
    }
    expect(m.rowCount).toBe(1 + 5000 + 2);
    expect(m.exactRowCount).toBe(5003);
  });
});
