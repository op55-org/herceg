// Remote grids' windows in the browser: a window the source refuses on its
// own, shown and announced in the source's words, its rows not loaded,
// asked again only once it comes back into view or the grid is refreshed;
// and a list the source knows only roughly, described by its estimate,
// jumped across past the height browsers draw, until its true end.

import { afterEach, describe, expect, it } from "vitest";
import { createRemoteGrid, type RemoteGrid } from "../../src/dom/grid-remote.ts";
import { createRemoteGridModel, type RemoteGridModel } from "../../src/grid/remote.ts";
import { type GridSource, GridSourceError, type RowsRequest } from "../../src/grid/source.ts";

const ROW = 28;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function mount(source: GridSource, options: Record<string, unknown> = {}) {
  const host = document.createElement("div");
  host.style.cssText = "width:500px;height:300px";
  document.body.append(host);
  const model = createRemoteGridModel({
    source,
    locale: "en-US",
    columns: [{ field: "id" }],
    settleDelay: 0,
    ...options,
  } as never) as RemoteGridModel;
  const grid = createRemoteGrid(host, { model, ariaLabel: "Records" });
  const said: string[] = [];
  const live = grid.root.querySelector("[aria-live]")!;
  const observer = new MutationObserver(() => {
    const text = live.textContent?.trim();
    if (text) said.push(text);
  });
  observer.observe(live, { childList: true, characterData: true, subtree: true });
  cleanups.push(() => {
    observer.disconnect();
    grid.destroy();
    model.dispose();
    host.remove();
  });
  return { model, grid, said };
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const frames = async (count = 2) => {
  for (let i = 0; i < count; i++) await frame();
};

async function until(ready: () => boolean, ms = 5000): Promise<void> {
  const start = performance.now();
  while (!ready()) {
    if (performance.now() - start > ms) throw new Error("timed out");
    await frame();
  }
}

const scrollerOf = (grid: RemoteGrid) => grid.root.querySelector<HTMLElement>(".hg-scroller")!;
/** The mounted row shown as row `index` of the list (its header is row 1). */
const rowAt = (grid: RemoteGrid, index: number) =>
  grid.root.querySelector<HTMLElement>(`.hg-body [aria-rowindex="${index + 2}"]`);
const description = (grid: RemoteGrid) =>
  scrollerOf(grid)
    .getAttribute("aria-describedby")!
    .split(" ")
    .map((id) => document.getElementById(id)!.textContent)
    .join(" ");

describe("a window the source refuses on its own", () => {
  const SENTENCE = "Rows past the first 256 are read by scrolling to them.";

  /** Novi's source: 1000 records, refusing a window more than 256 rows past what it has read. */
  function bounded() {
    const asked: RowsRequest[] = [];
    let read = 0;
    const source: GridSource = {
      schema: { source: "t", version: "1", fields: { id: "number" }, key: "id" },
      async rows(request) {
        asked.push(request);
        if (request.offset > read + 256) throw new GridSourceError("window-refused", SENTENCE);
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
    return { source, asked, reset: () => (read = 0) };
  }

  it("shows the source's words alone, marks its rows not loaded, and asks again as they come back", async () => {
    const { source, asked, reset } = bounded();
    const { model, grid, said } = mount(source, { blockSize: 128 });
    await until(() => rowAt(grid, 0)?.textContent === "0");
    const askedFor = (offset: number) => asked.filter((request) => request.offset === offset);

    model.scrollTo({ top: 900 * ROW });
    await until(() => model.status.refused !== null);
    await frames();
    const notice = grid.root.querySelector<HTMLElement>(".hg-status")!;
    expect(notice.hidden).toBe(false);
    expect(notice.firstChild!.textContent).toBe(SENTENCE);
    expect(notice.querySelector("button")!.hidden).toBe(true);
    expect(said).toContain(SENTENCE);
    const refused = rowAt(grid, 900)!;
    expect(refused.dataset.state).toBe("refused");
    expect(refused.hasAttribute("aria-busy")).toBe(false);
    expect(refused.querySelector('[aria-colindex="1"]')!.textContent).toBe("Not loaded");
    // The rows before it still read.
    model.scrollTo({ top: 200 * ROW });
    await until(() => rowAt(grid, 200)?.textContent === "200");

    // Not asked again while it stays in view.
    model.scrollTo({ top: 900 * ROW });
    await until(() => askedFor(896).length === 2);
    await frames(6);
    expect(askedFor(896)).toHaveLength(2);
    expect(said.filter((text) => text === SENTENCE)).toHaveLength(2);

    // A refresh asks again.
    reset();
    model.refresh();
    await until(() => askedFor(896).length === 3);
    await until(() => model.status.refused !== null);

    // Read down to it, it comes back into view and loads.
    for (let top = 0; top <= 900; top += 100) {
      model.scrollTo({ top: top * ROW });
      await until(() => rowAt(grid, top)?.textContent === String(top));
    }
    expect(askedFor(896).length).toBeGreaterThan(3);
    await until(() => model.status.refused === null);
    await frames();
    expect(notice.hidden).toBe(true);
    expect(rowAt(grid, 900)!.dataset.state ?? "").toBe("");
  });
});

describe("a list known only roughly", () => {
  /** `rows` records (id = place), each window short of the end estimating `estimate` beside a null total. */
  function estimating(rows: number, estimate: number) {
    const asked: RowsRequest[] = [];
    const source: GridSource = {
      schema: { source: "t", version: "1", fields: { id: "number" }, key: "id" },
      async rows(request) {
        asked.push(request);
        const length = Math.max(0, Math.min(request.limit, rows - request.offset));
        const last = request.offset + length >= rows;
        return {
          kind: "rows",
          revision: request.revision,
          snapshot: "s1",
          parent: request.parent,
          offset: request.offset,
          length,
          ...(last ? { total: rows } : { total: null, estimate }),
          columns: { id: Float64Array.from({ length }, (_, i) => request.offset + i) },
        };
      },
    };
    return { source, asked };
  }

  it("is described by its estimate, reaches row 150,000 in one jump, and rests at its true end", async () => {
    const { source, asked } = estimating(280_000, 300_000);
    const { model, grid } = mount(source, { blockSize: 512, settleDelay: undefined });
    await until(() => rowAt(grid, 0)?.textContent === "0");
    const scroller = scrollerOf(grid);
    expect(scroller.getAttribute("aria-rowcount")).toBe("-1");
    expect(description(grid)).toMatch(/^About 300,000 rows\. Rows load as they come into view/);
    // Taller than browsers draw: the scroller holds the most they do.
    expect(scroller.scrollHeight).toBeLessThan(300_000 * ROW);

    const before = asked.length;
    model.scrollTo({ top: 150_000 * ROW });
    await until(() => rowAt(grid, 150_000)?.textContent === "150,000");
    expect(asked.length - before).toBeLessThanOrEqual(3);

    // To the end as the scroller goes: past the rows there are.
    scroller.scrollTop = scroller.scrollHeight;
    await until(() => model.status.total === 280_000);
    await until(() => rowAt(grid, 279_999)?.textContent === "279,999");
    expect(model.rowCount).toBe(280_000);
    expect(scroller.getAttribute("aria-rowcount")).toBe("280001");
    expect(description(grid)).toMatch(/^Rows load as they come into view/);
    // The view rests at the end.
    expect(model.top).toBe(model.contentHeight - model.viewportHeight);
  });

  it("describes the grid's rows where an expanded group's list is estimated", async () => {
    // One group of 200,123 records whose windows estimate 100,000 past the furthest read.
    const rows = 200_123;
    let read = 0;
    const source: GridSource = {
      schema: {
        source: "t",
        version: "1",
        fields: { id: "number", region: "category" },
        key: "id",
      },
      async rows(request) {
        if (request.parent.length === 0) {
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
        }
        const length = Math.max(0, Math.min(request.limit, rows - request.offset));
        read = Math.max(read, request.offset + length);
        const last = request.offset + length >= rows;
        return {
          kind: "rows",
          revision: request.revision,
          snapshot: "s1",
          parent: request.parent,
          offset: request.offset,
          length,
          ...(last ? { total: rows } : { total: null, estimate: Math.min(rows, read + 100_000) }),
          columns: {
            id: Float64Array.from({ length }, (_, i) => request.offset + i),
            region: { codes: new Int32Array(length), dictionary: ["a"] },
          },
        };
      },
    };
    const { model, grid } = mount(source, {
      blockSize: 512,
      columns: [{ field: "region" }, { field: "id" }],
      query: { group: { by: ["region"], aggregate: [{ op: "count", as: "n" }] } },
    });
    await until(() => rowAt(grid, 0)?.textContent?.includes("200,123") === true);
    const scroller = scrollerOf(grid);
    expect(scroller.getAttribute("aria-rowcount")).toBe("2");
    expect(description(grid)).toMatch(/^Rows load as they come into view/);
    model.setExpanded(["a"], true);
    await until(() => model.rowCount === 101_025);
    await frames();
    expect(scroller.getAttribute("aria-rowcount")).toBe("-1");
    expect(description(grid)).toMatch(/^About 101,025 rows\. Rows load as they come into view/);
    // The group's row says its count; its rows, theirs not known.
    expect(rowAt(grid, 0)!.textContent).toContain("200,123");
    await until(() => rowAt(grid, 1)?.getAttribute("aria-setsize") === "-1");
    expect(rowAt(grid, 1)!.getAttribute("aria-posinset")).toBe("1");
    model.setExpanded(["a"], false);
    await until(() => model.rowCount === 1);
    await frames();
    expect(scroller.getAttribute("aria-rowcount")).toBe("2");
    expect(description(grid)).toMatch(/^Rows load as they come into view/);
  });

  it("describes the grid's rows where a group's list is estimated, the groups' length not known", async () => {
    // 600 groups whose windows say no total before the last, and no estimate; the first
    // group's rows windows estimate.
    const groups = 600;
    const source: GridSource = {
      schema: {
        source: "t",
        version: "1",
        fields: { id: "number", region: "category" },
        key: "id",
      },
      async rows(request) {
        const base = {
          revision: request.revision,
          snapshot: "s1",
          parent: request.parent,
          offset: request.offset,
        };
        if (request.parent.length === 0) {
          const length = Math.max(0, Math.min(request.limit, groups - request.offset));
          const names = Array.from({ length }, (_, i) => `g${request.offset + i}`);
          return {
            ...base,
            kind: "groups",
            length,
            total: request.offset + length >= groups ? groups : null,
            columns: {
              region: { codes: Int32Array.from(names, (_, i) => i), dictionary: names },
              n: new Float64Array(length).fill(10_000),
            },
            rowCounts: new Float64Array(length).fill(10_000),
            childCounts: new Float64Array(length).fill(10_000),
          };
        }
        const length = Math.max(0, Math.min(request.limit, 10_000 - request.offset));
        return {
          ...base,
          kind: "rows",
          length,
          total: null,
          estimate: 3000,
          columns: {
            id: Float64Array.from({ length }, (_, i) => request.offset + i),
            region: { codes: new Int32Array(length), dictionary: [String(request.parent[0])] },
          },
        };
      },
    };
    const { model, grid } = mount(source, {
      blockSize: 128,
      columns: [{ field: "region" }, { field: "id" }],
      query: { group: { by: ["region"], aggregate: [{ op: "count", as: "n" }] } },
    });
    await until(() => rowAt(grid, 0)?.textContent?.includes("g0") === true);
    await frames();
    expect(model.status).toMatchObject({ total: null, estimate: null });
    expect(scrollerOf(grid).getAttribute("aria-rowcount")).toBe("-1");
    expect(description(grid)).toMatch(/^Rows load as they come into view/);
    model.setExpanded(["g0"], true);
    await until(() => model.estimatedRowCount !== null);
    await frames();
    expect(description(grid)).toMatch(
      new RegExp(`^About ${model.rowCount.toLocaleString("en-US")} rows\\. Rows load`),
    );
  });

  it("says its estimate in the grid's messages", async () => {
    const { source } = estimating(280_000, 300_000);
    const { grid } = mount(source, {
      blockSize: 512,
      locale: "de-DE",
      messages: {
        estimate: ({ count, of }: { count: number; of: string }) =>
          `Etwa ${count.toLocaleString("de-DE")} ${of === "rows" ? "Zeilen" : "Gruppen"}.`,
      },
    });
    await until(() => rowAt(grid, 0)?.textContent === "0");
    expect(description(grid)).toMatch(/^Etwa 300\.000 Zeilen\. Rows load/);
  });
});
