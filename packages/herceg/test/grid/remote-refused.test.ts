// A window a source refuses on its own ("window-refused"): its rows show
// as not loaded while the rest of the list reads on, it is not asked again
// while it stays in view, and it is asked again as it comes back after
// leaving the view, as the query changes, and on a refresh.

import { afterEach, describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createRemoteGridModel, type RemoteGridModel } from "../../src/grid/remote.ts";
import { createRemotePivotModel, type RemotePivotModel } from "../../src/grid/remote-pivot.ts";
import { type GridSource, GridSourceError, type RowsRequest } from "../../src/grid/source.ts";

const ROW = 28;
const BOUND = 256;
const SENTENCE = "Rows past the first 256 are read by scrolling to them.";

const models: { dispose(): void }[] = [];
afterEach(() => {
  for (const model of models.splice(0)) model.dispose();
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 1));
};

/**
 * Novi's source: 1000 records, and a window more than 256 rows past what it
 * has read is refused on its own, until the rows before it are read.
 * `fail(request)` fails a request otherwise.
 */
function bounded(fail: (request: RowsRequest) => boolean = () => false) {
  const asked: RowsRequest[] = [];
  let read = 0;
  const source: GridSource = {
    schema: { source: "t", version: "1", fields: { id: "number" }, key: "id" },
    async rows(request) {
      asked.push(request);
      if (fail(request)) throw new GridSourceError("unavailable", "The warehouse is busy");
      if (request.offset > read + BOUND) throw new GridSourceError("window-refused", SENTENCE);
      const length = Math.min(request.limit, 1000 - request.offset);
      read = Math.max(read, request.offset + length);
      return {
        kind: "rows",
        revision: request.revision,
        snapshot: "s1",
        parent: request.parent,
        offset: request.offset,
        length,
        total: 1000,
        columns: { id: Float64Array.from({ length }, (_, i) => request.offset + i) },
      };
    },
  };
  return { source, asked };
}

function model(source: GridSource): RemoteGridModel {
  const m = createRemoteGridModel({
    source,
    locale: "en-US",
    columns: [{ field: "id" }],
    blockSize: 128,
    settleDelay: 0,
  });
  m.setViewport(400, 300);
  models.push(m);
  return m;
}

/** The offsets asked for since `from`. */
const offsets = (asked: RowsRequest[], from = 0) => asked.slice(from).map(({ offset }) => offset);

describe("a window refused on its own", () => {
  it("shows its rows as not loaded, and the rest of the list reads on (Novi's example)", async () => {
    const { source } = bounded();
    const m = model(source);
    await settle();
    m.scrollTo({ top: 900 * ROW });
    await settle();
    expect(m.row(900)).toMatchObject({ kind: "placeholder", state: "refused" });
    expect(m.cellAt(900, 0)).toMatchObject({ state: "refused", text: "Not loaded" });
    expect(m.status).toMatchObject({ error: null, failed: 0, starting: false });
    expect(m.status.refused?.message).toBe(SENTENCE);
    // The rest of the list still reads.
    m.scrollTo({ top: 0 });
    await settle();
    expect(m.cellAt(5, 0).text).toBe("5");
  });

  it("is not asked again while in view, and is as it comes back after leaving", async () => {
    const { source, asked } = bounded();
    const m = model(source);
    await settle();
    m.scrollTo({ top: 900 * ROW });
    await settle();
    const refusedAt = asked.length;
    expect(offsets(asked)).toContain(896);
    // Scrolling within the view, and planning again, asks nothing.
    m.scrollTo({ top: 905 * ROW });
    await settle();
    m.retry();
    await settle();
    expect(offsets(asked, refusedAt)).not.toContain(896);
    expect(m.row(905)).toMatchObject({ state: "refused" });
    // Back to the top, then down through the rows before it: served now.
    m.scrollTo({ top: 0 });
    await settle();
    for (let row = 100; row <= 900; row += 100) {
      m.scrollTo({ top: row * ROW });
      await settle();
    }
    expect(m.cellAt(900, 0).text).toBe("900");
    expect(m.status.refused).toBeNull();
  });

  it("asks a window refused ahead of the view again as it comes into view", async () => {
    // The block ahead of the view (384 to 511) is refused the first time.
    let refuse = true;
    const { source, asked } = bounded();
    const once: GridSource = {
      ...source,
      rows(request, signal) {
        if (refuse && request.offset === 384) {
          refuse = false;
          asked.push(request);
          return Promise.reject(new GridSourceError("window-refused", SENTENCE));
        }
        return source.rows(request, signal);
      },
    };
    const m = model(once);
    await settle();
    m.scrollTo({ top: 200 * ROW });
    await settle();
    m.scrollTo({ top: 300 * ROW });
    await settle();
    expect(offsets(asked)).toContain(384);
    // Ahead of the rows rendered, it is not the grid's refusal.
    expect(m.status.refused).toBeNull();
    // Not asked again while it waits ahead of the view.
    const before = asked.length;
    m.scrollTo({ top: 310 * ROW });
    await settle();
    expect(offsets(asked, before)).not.toContain(384);
    m.scrollTo({ top: 390 * ROW });
    await settle();
    expect(offsets(asked, before)).toContain(384);
    expect(m.cellAt(390, 0).text).toBe("390");
  });

  it("is asked again for a new query and on a refresh", async () => {
    const { source, asked } = bounded();
    const m = model(source);
    await settle();
    m.scrollTo({ top: 900 * ROW });
    await settle();
    let from = asked.length;
    m.refresh();
    await settle();
    expect(offsets(asked, from)).toContain(896);
    from = asked.length;
    m.setQuery({ filter: [">=", ["field", "id"], 0] } as never);
    await settle();
    expect(offsets(asked, from)).toContain(896);
  });

  it("leaves failed windows to their retry, and says both", async () => {
    let failing = true;
    const { source, asked } = bounded((request) => failing && request.offset === 256);
    const m = model(source);
    await settle();
    m.scrollTo({ top: 260 * ROW });
    await settle();
    expect(m.status.error?.message).toBe("The warehouse is busy");
    expect(m.row(260)).toMatchObject({ state: "failed" });
    m.scrollTo({ top: 900 * ROW });
    await settle();
    expect(m.status.error?.message).toBe("The warehouse is busy");
    expect(m.status.refused?.message).toBe(SENTENCE);
    // Trying again asks for the failed window, not the refused one in view.
    failing = false;
    m.retry();
    await settle();
    const from = asked.length;
    m.scrollTo({ top: 260 * ROW });
    await settle();
    expect(offsets(asked, from)).toContain(256);
    expect(offsets(asked, from)).not.toContain(896);
    expect(m.status.error).toBeNull();
    expect(m.cellAt(260, 0).text).toBe("260");
  });

  it("lets another window start the snapshot when a new query's first is refused", async () => {
    const asked: RowsRequest[] = [];
    // Each snapshot is read from its start: a new query starts over.
    let snapshots = 0;
    let read = 0;
    const source: GridSource = {
      schema: { source: "t", version: "1", fields: { id: "number" }, key: "id" },
      async rows(request) {
        if (request.snapshot === null) read = 0;
        asked.push(request);
        if (request.offset > read + BOUND) throw new GridSourceError("window-refused", SENTENCE);
        const length = Math.min(request.limit, 1000 - request.offset);
        read = Math.max(read, request.offset + length);
        return {
          kind: "rows",
          revision: request.revision,
          snapshot: request.snapshot ?? `s${++snapshots}`,
          parent: request.parent,
          offset: request.offset,
          length,
          total: 1000,
          columns: { id: Float64Array.from({ length }, (_, i) => request.offset + i) },
        };
      },
    };
    const m = model(source);
    await settle();
    for (let row = 200; row <= 900; row += 200) {
      m.scrollTo({ top: row * ROW });
      await settle();
    }
    m.scrollTo({ top: 900 * ROW });
    await settle();
    expect(m.cellAt(900, 0).text).toBe("900");
    m.setQuery({ filter: [">=", ["field", "id"], 0] } as never);
    await settle();
    // Not busy for good, nor refreshed: the refused rows wait for the view.
    expect(m.status).toMatchObject({ starting: false, error: null, loading: 0 });
    expect(m.status.refused?.message).toBe(SENTENCE);
    // Nor on retry, which leaves them to the view too.
    const before = asked.length;
    m.retry();
    await settle();
    expect(asked.length).toBe(before);
    m.scrollTo({ top: 0 });
    await settle();
    expect(m.cellAt(0, 0).text).toBe("0");
    for (let row = 200; row <= 900; row += 200) {
      m.scrollTo({ top: row * ROW });
      await settle();
    }
    m.scrollTo({ top: 900 * ROW });
    await settle();
    expect(m.cellAt(900, 0).text).toBe("900");
  });

  it("asks failed windows again in place beside a refused one, before any snapshot", async () => {
    const asked: RowsRequest[] = [];
    let refusing = false;
    let failing = false;
    const source: GridSource = {
      schema: { source: "t", version: "1", fields: { id: "number" }, key: "id" },
      async rows(request) {
        asked.push(request);
        // The first window refused, every other failing: no snapshot starts.
        if (refusing && request.offset === 0) throw new GridSourceError("window-refused", SENTENCE);
        if (failing && request.offset > 0)
          throw new GridSourceError("unavailable", "The warehouse is busy");
        const length = Math.min(request.limit, 1000 - request.offset);
        return {
          kind: "rows",
          revision: request.revision,
          snapshot: request.snapshot ?? "s1",
          parent: request.parent,
          offset: request.offset,
          length,
          total: 1000,
          columns: { id: Float64Array.from({ length }, (_, i) => request.offset + i) },
        };
      },
    };
    const m = model(source);
    await settle();
    // The view across the first two windows: one refused, one failed.
    m.scrollTo({ top: 120 * ROW });
    await settle();
    refusing = failing = true;
    m.refresh();
    await settle();
    expect(m.status.refused?.message).toBe(SENTENCE);
    expect(m.status.error?.message).toBe("The warehouse is busy");
    failing = false;
    const from = asked.length;
    m.retry();
    await settle();
    expect(offsets(asked, from)).toContain(128);
    expect(offsets(asked, from)).not.toContain(0);
    expect(m.cellAt(130, 0).text).toBe("130");
    expect(m.row(120)).toMatchObject({ state: "refused" });
  });
});

describe("the refusal a grid reports", () => {
  it("is of rows the grid renders, and none once they are read again (Novi's example)", async () => {
    const ROWS = 100_000;
    const FAR = 2_000;
    let read = 0;
    const source: GridSource = {
      schema: { source: "t", version: "1", fields: { id: "number" }, key: "id" },
      async rows(request) {
        if (request.offset > read + FAR)
          throw new GridSourceError(
            "window-refused",
            `Scroll down to rows past ${read} to read them.`,
          );
        const length = Math.max(0, Math.min(request.limit, ROWS - request.offset));
        read = Math.max(read, request.offset + length);
        return {
          kind: "rows",
          revision: request.revision,
          snapshot: "s1",
          parent: request.parent,
          offset: request.offset,
          length,
          total: ROWS,
          columns: { id: Float64Array.from({ length }, (_, i) => request.offset + i) },
        };
      },
    };
    const m = createRemoteGridModel({
      source,
      columns: [{ field: "id" }],
      blockSize: 512,
      settleDelay: 0,
      locale: "en-US",
    });
    m.setViewport(600, 400);
    models.push(m);
    await settle();
    const says = (row: number) => [m.cellAt(row, 0).text, m.status.refused?.message ?? null];
    expect(says(0)).toEqual(["0", null]);
    m.scrollTo({ top: ROW * 50_000 });
    await settle();
    expect(says(50_000)).toEqual(["Not loaded", "Scroll down to rows past 1024 to read them."]);
    m.scrollTo({ top: 0 });
    await settle();
    expect(says(0)).toEqual(["0", null]);
    m.scrollTo({ top: ROW * 300 });
    await settle();
    expect(says(300)).toEqual(["300", null]);
    // Back among them: asked again, and refused again.
    m.scrollTo({ top: ROW * 50_000 });
    await settle();
    expect(says(50_000)).toEqual(["Not loaded", "Scroll down to rows past 1024 to read them."]);
  });

  it("is of a window still rendered once another leaves", async () => {
    // Windows at 576 and 608 refused, each in its own words; the rest read.
    const source: GridSource = {
      schema: { source: "t", version: "1", fields: { id: "number" }, key: "id" },
      async rows(request) {
        if (request.offset === 576 || request.offset === 608)
          throw new GridSourceError("window-refused", `Not at ${request.offset}.`);
        const length = Math.min(request.limit, 1000 - request.offset);
        return {
          kind: "rows",
          revision: request.revision,
          snapshot: "s1",
          parent: request.parent,
          offset: request.offset,
          length,
          total: 1000,
          columns: { id: Float64Array.from({ length }, (_, i) => request.offset + i) },
        };
      },
    };
    const m = createRemoteGridModel({
      source,
      columns: [{ field: "id" }],
      blockSize: 16,
      settleDelay: 0,
      locale: "en-US",
    });
    m.setViewport(400, 300);
    models.push(m);
    await settle();
    // Both rendered: the one asked last is said.
    m.scrollTo({ top: ROW * 596 });
    await settle();
    expect([m.row(580).kind, m.row(612).kind]).toEqual(["placeholder", "placeholder"]);
    expect(["Not at 576.", "Not at 608."]).toContain(m.status.refused?.message);
    // Up: 608 leaves, 576 is said.
    m.scrollTo({ top: ROW * 570 });
    await settle();
    expect(m.status.refused?.message).toBe("Not at 576.");
    // Down: 576 leaves, 608 is asked again and said.
    m.scrollTo({ top: ROW * 616 });
    await settle();
    expect(m.status.refused?.message).toBe("Not at 608.");
    m.scrollTo({ top: ROW * 300 });
    await settle();
    expect(m.status.refused).toBeNull();
  });
});

describe("a remote pivot's window refused on its own", () => {
  it("shows its rows as not loaded until they come back into view", async () => {
    const data = table({
      id: Float64Array.from({ length: 2000 }, (_, i) => i),
      kind: category(Array.from({ length: 2000 }, (_, i) => (i % 2 ? "odd" : "even"))),
    });
    const memory = memorySource(data, { key: "id" });
    let read = 0;
    const asked: number[] = [];
    const source: GridSource = {
      schema: memory.schema,
      rows: (request, signal) => memory.rows(request, signal),
      async pivot(request, signal) {
        asked.push(request.offset);
        if (request.offset > read + BOUND) throw new GridSourceError("window-refused", SENTENCE);
        read = Math.max(read, request.offset + request.limit);
        return memory.pivot!(request, signal);
      },
    };
    const m: RemotePivotModel = createRemotePivotModel({
      source,
      locale: "en-US",
      query: {
        pivot: { by: ["id"], across: "kind", aggregate: [{ op: "count", as: "n" }] },
      } as never,
      blockSize: 128,
      settleDelay: 0,
    });
    m.setViewport(400, 300);
    models.push(m);
    await settle();
    m.scrollTo({ top: 1500 * ROW });
    await settle();
    expect(m.row(1500)).toMatchObject({ kind: "placeholder", state: "refused" });
    expect(m.cellAt(1500, 0)).toMatchObject({ state: "refused", text: "Not loaded" });
    expect(m.status).toMatchObject({ error: null, starting: false });
    expect(m.status.refused?.message).toBe(SENTENCE);
    const before = asked.length;
    m.scrollTo({ top: 1505 * ROW });
    await settle();
    expect(asked.slice(before)).not.toContain(1408);
    for (let row = 0; row <= 1500; row += 200) {
      m.scrollTo({ top: row * ROW });
      await settle();
    }
    m.scrollTo({ top: 1500 * ROW });
    await settle();
    expect(m.cellAt(1500, 0).text).toBe("1,500");
  });

  it("leaves a first window refused to the view on retry", async () => {
    const data = table({
      id: Float64Array.from({ length: 2000 }, (_, i) => i),
      kind: category(Array.from({ length: 2000 }, (_, i) => (i % 2 ? "odd" : "even"))),
    });
    const memory = memorySource(data, { key: "id" });
    const asked: number[] = [];
    const source: GridSource = {
      schema: memory.schema,
      rows: (request, signal) => memory.rows(request, signal),
      async pivot(request, signal) {
        asked.push(request.offset);
        // It starts no snapshot for now, and says so of each window.
        if (request.snapshot === null) throw new GridSourceError("window-refused", SENTENCE);
        return memory.pivot!(request, signal);
      },
    };
    const m: RemotePivotModel = createRemotePivotModel({
      source,
      locale: "en-US",
      query: {
        pivot: { by: ["id"], across: "kind", aggregate: [{ op: "count", as: "n" }] },
      } as never,
      blockSize: 128,
      settleDelay: 0,
    });
    m.setViewport(400, 300);
    models.push(m);
    await settle();
    expect(asked).toEqual([0]);
    expect(m.status).toMatchObject({ error: null, starting: false });
    expect(m.status.refused?.message).toBe(SENTENCE);
    const before = asked.length;
    m.retry();
    await settle();
    expect(asked.length).toBe(before);
    expect(m.status.refused?.message).toBe(SENTENCE);
  });

  it("asks failed windows again in place beside a refused one, before any snapshot", async () => {
    const data = table({
      id: Float64Array.from({ length: 2000 }, (_, i) => i),
      kind: category(Array.from({ length: 2000 }, (_, i) => (i % 2 ? "odd" : "even"))),
    });
    const memory = memorySource(data, { key: "id" });
    const asked: number[] = [];
    let refusing = false;
    let failing = false;
    const source: GridSource = {
      schema: memory.schema,
      rows: (request, signal) => memory.rows(request, signal),
      async pivot(request, signal) {
        asked.push(request.offset);
        if (refusing && request.offset === 0) throw new GridSourceError("window-refused", SENTENCE);
        if (failing && request.offset > 0)
          throw new GridSourceError("unavailable", "The warehouse is busy");
        return memory.pivot!(request, signal);
      },
    };
    const m: RemotePivotModel = createRemotePivotModel({
      source,
      locale: "en-US",
      query: {
        pivot: { by: ["id"], across: "kind", aggregate: [{ op: "count", as: "n" }] },
      } as never,
      blockSize: 128,
      settleDelay: 0,
    });
    m.setViewport(400, 300);
    models.push(m);
    await settle();
    m.scrollTo({ top: 120 * m.rowHeight });
    await settle();
    refusing = failing = true;
    m.refresh();
    await settle();
    expect(m.status.refused?.message).toBe(SENTENCE);
    expect(m.status.error?.message).toBe("The warehouse is busy");
    failing = false;
    const from = asked.length;
    m.retry();
    await settle();
    expect(asked.slice(from)).toContain(128);
    expect(asked.slice(from)).not.toContain(0);
    expect(m.textAt(130, 0)).toBe("130");
  });
});
