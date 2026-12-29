// A remote grid between a new sort or filter and its first rows: the rows
// drawn before stay, dimmed, as a picture alone. The dangerous points: a
// press, a key, or an edit reaching a row of the wrong query, an answer coming
// late or past the filter's end, a count of the last query's rows, and a
// query that fails.

import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { table } from "../../src/data/table.ts";
import { createRemoteGrid, type RemoteGridOptions } from "../../src/dom/grid-remote.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createRemoteGridModel } from "../../src/grid/remote.ts";
import {
  type GridSource,
  GridSourceError,
  type RowsRequest,
  type RowsWindow,
} from "../../src/grid/source.ts";
import { frame, until } from "./frames.ts";

const COUNT = 1000;
type Fields = { id: "number"; v: "number"; w: "number" };
const data = table(
  {
    id: Float64Array.from({ length: COUNT }, (_, i) => i),
    v: Float64Array.from({ length: COUNT }, (_, i) => (i * 7) % COUNT),
    w: new Float64Array(COUNT),
  },
  { name: "t" },
);

let clean = () => {};
afterEach(() => clean());

/** A grid of 1,000 rows, sorted by id, whose later answers wait: `answer(k)` lets the kth request since through, `fail(k)` refuses it. */
async function mount(options: Partial<RemoteGridOptions<Fields>> = {}) {
  const inner = memorySource(data, { key: "id" });
  const asked: { request: RowsRequest; settle: (error?: Error) => void }[] = [];
  let waiting = false;
  let last: RowsRequest;
  let cached: RowsWindow | null = null;
  const source: GridSource<Fields> = {
    schema: inner.schema,
    rows: async (request, signal) => {
      last = request;
      const at = cached;
      cached = null;
      if (at) return { ...at, revision: request.revision };
      if (waiting)
        await new Promise<void>((resolve, reject) =>
          asked.push({ request, settle: (error) => (error ? reject(error) : resolve()) }),
        );
      // An aborted request answers all the same: late.
      return inner.rows(request, waiting ? new AbortController().signal : signal);
    },
  };
  const host = document.createElement("div");
  host.style.cssText = "width:400px;height:300px";
  document.body.append(host);
  const model = createRemoteGridModel({ source, columns: [{ field: "id" }, { field: "v" }] });
  const grid = createRemoteGrid(host, { model, ariaLabel: "Rows", ...options });
  clean = () => {
    grid.destroy();
    model.dispose();
    host.remove();
  };
  const body = () => [...grid.root.querySelectorAll<HTMLElement>(".hg-body [role=row]")];
  const texts = () =>
    body()
      .slice(0, 5)
      .map((row) => row.textContent);
  await until(() => model.status.loading === 0 && model.status.blocks > 0);
  await frame();
  waiting = true;
  return {
    model,
    grid,
    body,
    texts,
    asked,
    /** Reads the window in view of another query, for the source to answer its next request with at once. */
    cache: async (query: Partial<Pick<RowsRequest["query"], "sort" | "filter">>) => {
      const offset = Math.floor(model.top / model.rowHeight / 128) * 128;
      const request = { ...last, query: { ...last.query, ...query }, snapshot: null, offset };
      cached = await inner.rows(request as RowsRequest, new AbortController().signal);
    },
    /** Scrolls to a row, and reads the rows there. */
    readTo: async (row: number) => {
      model.scrollTo({ top: row * model.rowHeight });
      await until(() => {
        for (const { settle } of asked) settle();
        const drawn = body();
        return (
          model.status.loading === 0 &&
          drawn.some((one) => one.getAttribute("aria-rowindex") === String(row + 2)) &&
          drawn.every(({ dataset }) => !dataset.state)
        );
      });
      asked.length = 0;
    },
    answer: (k: number) => asked[k]!.settle(),
    fail: (k: number) => asked[k]!.settle(new GridSourceError("unavailable", "The server is down")),
  };
}

const FIRST = ["00", "17", "214", "321", "428"];
const LOADING = Array(5).fill("Loading…");
const byV = [{ field: "v", order: "descending" }] as const;
const byId = [{ field: "id", order: "descending" }] as const;
const from = (id: number) => [">=", ["field", "id"], id] as const;

describe("a remote grid's rows while a new sort or filter loads", () => {
  it("stay in place, out of reach, until the last sort asked for answers", async () => {
    const { model, grid, body, texts, asked, answer } = await mount();
    const heard: string[] = [];
    for (const type of ["select", "rowClick", "cellClick"] as const)
      grid.on(type, () => heard.push(type));
    const places = body().map((row) => row.getBoundingClientRect().top);
    model.setSort(byV);
    await frame();
    expect(texts()).toEqual(FIRST);
    expect(body().map((row) => row.getBoundingClientRect().top)).toEqual(places);
    expect(body().every((row) => row.inert && row.getAttribute("aria-busy") === "true")).toBe(true);
    const scroller = grid.root.querySelector(".hg-scroller")!;
    expect(scroller.getAttribute("aria-busy")).toBe("true");
    const header = grid.root.querySelector('[role=columnheader][aria-colindex="2"]')!;
    expect(header.getAttribute("aria-sort")).toBe("descending");

    // A press where a row is drawn, and one a script makes on its cell, reach none.
    const box = body()[1]!.getBoundingClientRect();
    const at = scroller.getBoundingClientRect();
    await userEvent.click(scroller, { position: { x: 20, y: box.top - at.top + 10 } });
    body()[1]!.querySelector<HTMLElement>("[role=gridcell]")!.click();
    expect(heard).toEqual([]);
    expect(model.selectedCount).toBe(0);
    expect(texts()).toEqual(FIRST);
    // The keyboard goes by the new order's places: the row focused says it is loading.
    grid.focusCell(2, "id");
    expect(texts()).toEqual([FIRST[0], FIRST[1], "Loading…", FIRST[3], FIRST[4]]);
    await userEvent.keyboard(" ");
    expect(model.selectedCount).toBe(0);

    // The first sort's answer comes after another sort: it is dropped.
    model.setSort(byId);
    await frame();
    answer(0);
    await frame();
    expect(texts()[0]).toBe(FIRST[0]);
    expect(model.status.starting).toBe(true);
    answer(1);
    await until(() => texts()[0] !== FIRST[0]);
    expect(texts()).toEqual(["999993", "998986", "997979", "996972", "995965"]);
    expect(body().some((row) => row.inert || row.dataset.outdated)).toBe(false);
    expect(asked.map(({ request }) => request.query.sort)).toEqual([byV, byId, byId]);
  });

  it("stay the same through a filter typed letter by letter, the focus in its box", async () => {
    const { model, grid, body, texts, asked, answer } = await mount();
    const box = document.createElement("input");
    grid.root.parentElement!.before(box);
    box.focus();
    const scroller = grid.root.querySelector(".hg-scroller")!;
    const height = scroller.scrollHeight;
    const rows = body();
    const dimmed: string[] = [];
    const observer = new MutationObserver((changes) => {
      for (const { target } of changes) dimmed.push((target as HTMLElement).ariaRowIndex!);
    });
    observer.observe(grid.root, { subtree: true, attributeFilter: ["data-outdated", "inert"] });
    // Each a new query, the second with a sort too.
    model.setQuery({ filter: from(9) });
    await frame();
    model.setQuery({ filter: from(97), sort: byId });
    await frame();
    model.setQuery({ filter: from(970), sort: byId });
    await frame();
    // Late, and out of order.
    answer(1);
    answer(0);
    await frame();
    expect(texts()).toEqual(FIRST);
    expect(body()).toEqual(rows);
    expect([scroller.scrollHeight, scroller.getAttribute("aria-rowcount")]).toEqual([height, "-1"]);
    // Dimmed once each, never undimmed between letters.
    expect(dimmed.length).toBe(2 * rows.length);
    observer.disconnect();
    answer(2);
    await until(() => texts()[0] !== FIRST[0]);
    expect(texts()[0]).toBe("999993");
    expect(scroller.getAttribute("aria-rowcount")).toBe("31");
    expect(scroller.scrollHeight).toBeLessThan(height);
    expect(asked).toHaveLength(3);
    expect(document.activeElement).toBe(box);
    box.remove();
  });

  it("stay with their scrollbar until the rows of a filter shorter than the reader's place come", async () => {
    const { model, grid, body, asked, answer, readTo } = await mount();
    const scroller = grid.root.querySelector(".hg-scroller")!;
    await readTo(500);
    const shown = () => ({
      height: scroller.scrollHeight,
      top: scroller.scrollTop,
      count: scroller.getAttribute("aria-rowcount"),
      busy: scroller.getAttribute("aria-busy"),
      loading: body().some((row) => row.dataset.state !== undefined),
      dimmed: body().some((row) => row.dataset.outdated !== undefined),
    });
    const before = shown();
    model.setQuery({ filter: from(960) });
    await frame();
    // Its first window is past the filter's 40 rows.
    answer(0);
    await until(() => asked.length > 1);
    await frame();
    expect(shown()).toEqual({ ...before, count: "-1", busy: "true", dimmed: true });
    // Filtered again there, to 350 rows: as long as it still shows.
    model.setQuery({ filter: from(650) });
    await frame();
    expect(shown().height).toBe(before.height);
    answer(2);
    // The block in view, and the one before it, which is answered first.
    await until(() => asked.length > 4);
    expect(asked.slice(3).map(({ request }) => request.offset)).toEqual([256, 128]);
    answer(4);
    await until(() => model.status.blocks === 1);
    await frame();
    expect(shown()).toEqual({ ...before, count: "-1", busy: "true", dimmed: true });
    answer(3);
    await until(() => !shown().dimmed);
    expect(shown()).toMatchObject({ count: "351", busy: null, loading: false });
    expect(shown().height).toBeLessThan(before.height);
    expect(shown().top).toBe(350 * model.rowHeight - model.viewportHeight);
    // Its rows asked for anew, for another column, show as loading: the wait is over.
    model.setColumns([{ field: "id" }, { field: "w" }]);
    await frame();
    expect(model.rowCount).toBe(350);
    expect(shown().loading).toBe(true);
  });

  it.each([
    ["filters", { filter: from(300) }, { filter: from(200) }],
    ["sorts", { sort: byV }, { sort: byId }],
  ])("stay through %s answered but never drawn", async (_, first, second) => {
    const { model, grid, body, cache, readTo } = await mount();
    await readTo(300);
    const shown = () => [
      grid.root.querySelector(".hg-scroller")!.scrollHeight,
      model.top,
      ...body().map((row) => row.textContent),
    ];
    const before = shown();
    await cache(first);
    model.setQuery(first);
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    expect(model.status.total).toBe("filter" in first ? 700 : COUNT);
    model.setQuery(second);
    await frame();
    expect(shown()).toEqual(before);
    expect(body().every((row) => row.dataset.outdated)).toBe(true);
  });

  it("go as a filter finds none", async () => {
    const { model, grid, body, answer } = await mount();
    model.setQuery({ filter: from(COUNT) });
    await frame();
    expect(body().length).toBeGreaterThan(0);
    answer(0);
    await until(() => body().length === 0);
    expect(grid.root.querySelector(".hg-scroller")!.getAttribute("aria-rowcount")).toBe("1");
  });

  it("go when the sort fails, or the rows are grouped", async () => {
    const { model, grid, texts, asked, fail } = await mount();
    model.setSort(byV);
    await frame();
    fail(0);
    await until(() => texts()[0] === "Couldn't load rows");
    expect(texts()).toEqual(Array(5).fill("Couldn't load rows"));
    grid.root.querySelector<HTMLElement>(".hg-status button")!.click();
    await until(() => {
      for (const { settle } of asked) settle();
      return texts()[0] === "857999";
    });

    model.setSort(byId);
    await frame();
    expect(texts()[0]).toBe("857999");
    model.setQuery({ filter: from(500), group: { by: ["w"], aggregate: [] } });
    await frame();
    expect(texts()).toEqual(LOADING);
    // Filtered again before the groups come: the rows are not of its query.
    model.setQuery({ ...model.query, filter: from(600) });
    await frame();
    expect(texts()).toEqual(LOADING);
  });

  it("go for a refresh", async () => {
    const { model, texts } = await mount();
    model.setSort(byV);
    await frame();
    expect(texts()).toEqual(FIRST);
    model.refresh();
    await frame();
    expect(texts()).toEqual(LOADING);
  });

  /** A grid whose cells of `v` hold an input, that of record 3 with a 5 typed in: what it saves, on `change` and `blur`. */
  async function edited(listener = (_: HTMLInputElement) => {}) {
    const saved: [event: string, id: number, text: string][] = [];
    const mounted = await mount({
      cells: {
        v: {
          interaction: "composite",
          fields: ["id"],
          create(host) {
            const input = host.ownerDocument.createElement("input");
            host.append(input);
            let id = Number.NaN;
            const save = ({ type }: Event) => {
              saved.push([type, id, input.value]);
              listener(input);
            };
            input.addEventListener("change", save);
            input.addEventListener("blur", save);
            return {
              update(cell) {
                id = cell.read("id") as number;
                input.value = cell.text;
              },
              destroy() {
                input.removeEventListener("change", save);
                input.removeEventListener("blur", save);
              },
            };
          },
        },
      },
    });
    mounted.grid.focusCell(3, "v");
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("5");
    const text = (document.activeElement as HTMLInputElement).value;
    expect(text).toHaveLength(3);
    return { ...mounted, saved, text };
  }

  /** What takes an edited cell's row away, by when it does. */
  const goes: [string, (g: Awaited<ReturnType<typeof mount>>) => unknown][] = [
    ["a sort", ({ model }) => model.setSort(byId)],
    [
      "a sort answered before a frame",
      async ({ model, cache }) => {
        await cache({ sort: byId });
        model.setSort(byId);
        for (let turn = 0; turn < 20; turn++) await Promise.resolve();
        expect(model.keyAt(3)).toBe(COUNT - 4);
      },
    ],
    [
      "a sort once its row is out of view",
      async ({ model }) => {
        model.scrollTo({ top: 60 * model.rowHeight });
        await frame();
        model.setSort(byId);
      },
    ],
    [
      "a filter",
      ({ model }) => model.setQuery({ ...model.query, filter: [">", ["field", "id"], 500] }),
    ],
    ["the grid's end", ({ grid }) => grid.destroy()],
  ];
  it.each(goes)("save an edit to its own record: %s", async (_, go) => {
    const { saved, text, ...mounted } = await edited();
    await go(mounted);
    await frame();
    expect(saved).toEqual([
      ["change", 3, text],
      ["blur", 3, text],
    ]);
  });

  it("are not edited where saving focuses the editor again", async () => {
    const { model, grid, saved, text, cache } = await edited((input) => input.focus());
    await cache({ sort: byId });
    model.setSort(byId);
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    grid.render();
    await frame();
    expect(saved).toEqual([
      ["change", 3, text],
      ["blur", 3, text],
    ]);
    expect(document.activeElement!.getAttribute("role")).toBe("columnheader");
  });

  it("stay out of reach where saving an edit changes the grid", async () => {
    let save = () => {};
    const { model, grid, body } = await edited(() => save());
    model.scrollTo({ top: 60 * model.rowHeight });
    await frame();
    save = () => model.selectAll();
    model.setSort(byId);
    grid.render();
    const kept = () => body().filter((row) => row.dataset.outdated);
    for (let drawn = 0; drawn < 2; drawn++, await frame()) {
      expect(kept().length).toBeGreaterThan(10);
      expect(body().filter((row) => row.querySelector("input") && !row.inert)).toEqual([]);
      expect(document.activeElement!.getAttribute("role")).toBe("columnheader");
    }
  });

  it("leave the focus on the grid's cell as an edited column goes", async () => {
    let save = () => {};
    const { model } = await edited(() => save());
    save = () => model.selectAll();
    model.setColumns([{ field: "id" }]);
    await frame();
    await frame();
    expect(model.focus).toMatchObject({ rowIndex: 3, column: "id" });
    expect(document.activeElement!.getAttribute("role")).toBe("gridcell");
    expect(document.activeElement!.textContent).toBe("3");
  });
});
