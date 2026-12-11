// A list whose length a source knows only roughly: windows that estimate
// it beside a null total, the grid sized by the estimate, and the true
// length taking over once a window gives it.

import { afterEach, describe, expect, it } from "vitest";
import { createRemoteGridModel, type RemoteGridModel } from "../../src/grid/remote.ts";
import { checkWindow, type GridSource, type RowsRequest } from "../../src/grid/source.ts";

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
