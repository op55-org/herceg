// A remote grid between a sort and its first rows: the rows drawn before
// stay, dimmed, as a picture alone. The dangerous points: a press, a key, or
// an edit reaching a row of the wrong order, an answer coming late, and a
// sort that fails.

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
type Fields = { id: "number"; v: "number" };
const data = table(
  {
    id: Float64Array.from({ length: COUNT }, (_, i) => i),
    v: Float64Array.from({ length: COUNT }, (_, i) => (i * 7) % COUNT),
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
      if (cached) return { ...cached, revision: request.revision };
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
    /** Reads the first rows in another order, for the source to answer with at once from now on. */
    cache: async (sort: NonNullable<RowsRequest["query"]["sort"]>) => {
      const request = { ...last, query: { ...last.query, sort }, snapshot: null, offset: 0 };
      cached = await inner.rows(request, new AbortController().signal);
    },
    answer: (k: number) => asked[k]!.settle(),
    fail: (k: number) => asked[k]!.settle(new GridSourceError("unavailable", "The server is down")),
  };
}

const FIRST = ["00", "17", "214", "321", "428"];
const LOADING = Array(5).fill("Loading…");
const byV = [{ field: "v", order: "descending" }] as const;
const byId = [{ field: "id", order: "descending" }] as const;

describe("a remote grid's rows while a new sort loads", () => {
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

  it("go when the sort fails, or the rows are filtered meanwhile", async () => {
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
    model.setQuery({ ...model.query, filter: [">", ["field", "id"], 500] });
    await frame();
    expect(texts()).toEqual(LOADING);
    // Sorted again before the filter answers: the rows are not of its query.
    model.setSort(byV);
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
        await cache(byId);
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
    await cache(byId);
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
