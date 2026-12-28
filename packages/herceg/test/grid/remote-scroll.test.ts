// Remote grids scrolled on a clock of the test's: how far ahead they read as
// the scroll outruns the source's answers, with how many requests, and what
// becomes of those requests when the scroll stops or turns.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { table } from "../../src/data/table.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createRemoteGridModel, type RemoteGridModelOptions } from "../../src/grid/remote.ts";
import {
  type GridSource,
  GridSourceError,
  type RowsRequest,
  type RowsWindow,
} from "../../src/grid/source.ts";

const ROWS = 1_000_000;
const HEIGHT = 28;
const VIEW = 20;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** A source answering after `latency` ms, its first `cached` answers at once, or `alone`, working that long on one request at a time. */
function server(latency: number, alone = false, cached = 0) {
  const flying = new Set<number>();
  const asked: number[] = [];
  let [most, busy] = [0, 0];
  const source: GridSource = {
    schema: { source: "s", version: "1", fields: { id: "number" }, key: "id" },
    rows: (request: RowsRequest, signal) =>
      new Promise<RowsWindow>((resolve, reject) => {
        const { offset, limit } = request;
        asked.push(offset);
        flying.add(offset);
        most = Math.max(most, flying.size);
        busy = Math.max(busy, Date.now()) + latency;
        const timer = setTimeout(
          () => {
            flying.delete(offset);
            resolve({
              kind: "rows",
              revision: request.revision,
              snapshot: "a",
              parent: request.parent,
              offset,
              length: limit,
              total: ROWS,
              columns: { id: Float64Array.from({ length: limit }, (_, i) => offset + i) },
            });
          },
          asked.length <= cached ? 0 : alone ? busy - Date.now() : latency,
        );
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          flying.delete(offset);
          reject(new DOMException("aborted", "AbortError"));
        });
      }),
  };
  return { source, asked, flying, most: () => most };
}

async function open(source: GridSource, options: Partial<RemoteGridModelOptions> = {}) {
  const model = createRemoteGridModel({ source, columns: [{ field: "id" }], ...options } as never);
  model.setViewport(400, VIEW * HEIGHT);
  await vi.advanceTimersByTimeAsync(3000);
  /** Scrolls `rows` a second for `ms`, a frame every 16 ms; the share of rows in view that were blank. */
  const scroll = async (rows: number, ms: number) => {
    const from = model.top / HEIGHT;
    let blank = 0;
    for (let t = 16; t <= ms; t += 16) {
      model.scrollTo({ top: Math.round(from + (rows * t) / 1000) * HEIGHT });
      const first = Math.floor(model.top / HEIGHT);
      for (let i = first; i < first + VIEW; i++)
        if (model.row(i).kind === "placeholder") blank += 1;
      await vi.advanceTimersByTimeAsync(16);
    }
    return blank / VIEW / Math.floor(ms / 16);
  };
  return { model, scroll };
}

describe("a remote grid scrolled", () => {
  it.each([
    // An ordinary scroll takes no more requests at once than a grid at rest may have.
    { rows: 300, latency: 400, blank: 0, most: 2 },
    { rows: 1000, latency: 400, blank: 0.2, most: 4 },
    { rows: 5000, latency: 100, blank: 0.5, most: 4 },
    // Answers that came from a cache do not hide how long the others take.
    { rows: 1000, latency: 400, cached: 2, blank: 0.25, most: 4 },
    // Given, `maxRequests` is the most there are.
    { rows: 1000, latency: 400, blank: 0.85, most: 1, options: { maxRequests: 1 } },
    // A server answering one at a time is asked for no more than it answers.
    { rows: 1000, latency: 200, alone: true, blank: 0.8, most: 4 },
  ])(
    "$rows rows a second over answers of $latency ms leaves at most $blank of them blank",
    async (c) => {
      const { source, asked, most } = server(c.latency, c.alone, c.cached);
      const { model, scroll } = await open(source, c.options);
      const before = asked.length;
      expect(await scroll(c.rows, 4000)).toBeLessThanOrEqual(c.blank);
      expect(most()).toBeLessThanOrEqual(c.most);
      // None twice, and few beyond the blocks passed.
      expect(new Set(asked).size).toBe(asked.length);
      expect(asked.length - before).toBeLessThanOrEqual((c.rows * 4) / 128 + 5);
      model.dispose();
    },
  );

  it("drops what it read ahead for as it stops or turns, and asks for the rows in view", async () => {
    const { source, flying } = server(400);
    const { model, scroll } = await open(source);
    const near = () =>
      [...flying].every((offset) => Math.abs(offset + 64 - model.top / HEIGHT) < 4 * 128);
    // So fast that it asks for where the view will be, not where it is.
    await scroll(5000, 2000);
    expect(near()).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    expect(near()).toBe(true);
    await vi.advanceTimersByTimeAsync(450);
    expect(model.row(Math.floor(model.top / HEIGHT)).kind).toBe("row");
    await scroll(3000, 1000);
    await scroll(-300, 64);
    expect(near()).toBe(true);
    model.dispose();
  });

  it("asks once for each small group's rows ahead, though they fail at once and its cache holds one block", async () => {
    const memory = memorySource(
      table({
        g: Array.from({ length: 30 }, (_, i) => `g${Math.floor(i / 3)}`),
        id: Float64Array.from({ length: 30 }, (_, i) => i),
      }),
      { key: "id" },
    );
    let calls = 0;
    let down = false;
    const source: GridSource = {
      ...memory,
      rows: async (request, signal) => {
        // Asked without end, it stops answering, so that the test can say so.
        if (++calls > 200) await new Promise(() => {});
        if (down) throw new GridSourceError("unavailable", "down");
        await new Promise((resolve) => setTimeout(resolve, 40));
        return memory.rows(request, signal);
      },
    };
    const { model } = await open(source, {
      query: { group: { by: ["g"], aggregate: [{ op: "count", as: "n" }] } },
      blockSize: 10,
      cachedBlocks: 1,
    } as never);
    model.setViewport(400, 2 * HEIGHT);
    for (let g = 0; g < 10; g++) model.setExpanded([`g${g}`], true);
    await vi.advanceTimersByTimeAsync(1000);
    down = true;
    await vi.advanceTimersByTimeAsync(200);
    calls = 0;
    for (const row of [1, 3, 5, 9, 14]) {
      model.scrollTo({ top: row * HEIGHT });
      await vi.advanceTimersByTimeAsync(18);
    }
    expect(calls).toBeGreaterThan(0);
    // A list for each group, at most once each as it comes into view and once ahead.
    expect(calls).toBeLessThanOrEqual(20);
    model.dispose();
  });

  it("looks up only the rows near the view and those it reads, however far ahead that is", async () => {
    const { source } = server(30_000);
    const model = createRemoteGridModel({ source, columns: [{ field: "id" }] });
    model.setViewport(400, VIEW * HEIGHT);
    await vi.advanceTimersByTimeAsync(31_000);
    const looked = vi.spyOn(model as unknown as { placeOf(row: number): unknown }, "placeOf");
    for (let step = 1; step < 20; step++) {
      model.scrollTo({ top: step * 250 * HEIGHT });
      looked.mockClear();
      await vi.advanceTimersByTimeAsync(16);
      expect(looked.mock.calls.length).toBeLessThan(40);
    }
    model.dispose();
  });

  it("reads no further ahead than its cache holds", async () => {
    const { source, asked } = server(400);
    // A block of 128 numbers takes 1 KiB: two besides those the view wants.
    const cacheBytes = 2 * 1024;
    const { model, scroll } = await open(source, { cacheBytes });
    let most = 0;
    model.subscribe(() => {
      most = Math.max(most, model.status.bytes);
    });
    await scroll(1000, 4000);
    // In view (two at most), one ahead, and the cache's.
    expect(most).toBeLessThanOrEqual(3 * 1024 + cacheBytes);
    expect(new Set(asked).size).toBe(asked.length);
    model.dispose();
  });
});
