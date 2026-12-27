// Remote pivot grids in the browser: generated headers with bucket labels,
// sorting by a header in a new query, a row's records selected by
// keyboard, copy, the truncation notice, and loading, empty, and failed
// states, announced.

import axe from "axe-core";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { category, time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { createRemotePivotGrid, type RemotePivotGrid } from "../../src/dom/grid-remote-pivot.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import type { PivotRequest } from "../../src/grid/pivot-source.ts";
import {
  createRemotePivotModel,
  type RemotePivotModel,
  type RemotePivotModelOptions,
} from "../../src/grid/remote-pivot.ts";
import { remoteSelectionStore } from "../../src/grid/remote-selection.ts";
import { type GridSource, GridSourceError } from "../../src/grid/source.ts";
import { frame, until } from "./frames.ts";
import { collectGarbage } from "./helpers.ts";

const COMMAND = navigator.platform.startsWith("Mac") ? "Meta" : "Control";
const DAY = 86_400_000;
const JAN = Date.UTC(2025, 0, 1);
const FEB = Date.UTC(2025, 1, 1);

/** Novi's orders: six, twenty days apart from 1 January 2025 UTC. */
const orders = () =>
  table({
    id: [1, 2, 3, 4, 5, 6],
    placed: time([0, 20, 40, 60, 80, 100].map((d) => JAN + d * DAY)),
    region: category(["N", "S", "N", "S", "N", "S"]),
    amount: [10, 20, 30, 40, 50, 60],
  });

const NOVI = {
  by: ["region"],
  across: { field: "placed", unit: "month" },
  aggregate: [{ op: "sum", field: "amount", as: "sales" }],
} as const;

/** The reference source, its answers held while `paused` and refused while `failing`. */
function orderSource() {
  const memory = memorySource(orders(), { key: "id" });
  const pending = new Set<() => void>();
  const state = { paused: false, failing: false };
  const source: GridSource = {
    schema: memory.schema,
    rows: (request, signal) => memory.rows(request, signal),
    pivot: (request: PivotRequest, signal) =>
      new Promise((resolve, reject) => {
        const answer = () => {
          pending.delete(answer);
          if (state.failing) reject(new GridSourceError("unavailable", "The server is down"));
          else resolve(memory.pivot(request, signal));
        };
        pending.add(answer);
        queueMicrotask(() => {
          if (!state.paused && pending.has(answer)) answer();
        });
      }),
    release: (snapshot) => memory.release(snapshot),
  };
  return {
    source,
    state,
    resume() {
      state.paused = false;
      for (const answer of pending) answer();
    },
  };
}

const grids: { destroy(): void; root: HTMLElement }[] = [];
const models: { dispose(): void }[] = [];
afterEach(() => {
  for (const grid of grids.splice(0)) {
    const host = grid.root.parentElement;
    grid.destroy();
    host?.remove();
  }
  for (const model of models.splice(0)) model.dispose();
});

function mount(options: Partial<RemotePivotModelOptions> & { query?: object } = {}): {
  grid: RemotePivotGrid;
  model: RemotePivotModel;
} {
  const host = document.createElement("div");
  host.style.cssText = "width:700px;height:300px";
  document.body.append(host);
  const model = createRemotePivotModel({
    source: orderSource().source,
    locale: "en-US",
    ...options,
    query: (options.query ?? { pivot: NOVI }) as RemotePivotModelOptions["query"],
  });
  const grid = createRemotePivotGrid(host, { model, ariaLabel: "Sales by region" });
  grids.push(grid);
  models.push(model);
  return { grid, model };
}

const scrollerOf = (grid: RemotePivotGrid) => grid.root.querySelector<HTMLElement>(".hg-scroller")!;
/** Headers' titles, without their sort marks. */
const headers = (grid: RemotePivotGrid) =>
  [...grid.root.querySelectorAll<HTMLElement>("[role=columnheader] .hg-title")].map((title) =>
    title.textContent!.trim(),
  );
const headerOf = (grid: RemotePivotGrid, title: string) =>
  [...grid.root.querySelectorAll<HTMLElement>("[role=columnheader]")].find(
    (cell) => cell.querySelector(".hg-title")!.textContent!.trim() === title,
  )!;
/** Body rows' cells, in DOM order. */
const body = (grid: RemotePivotGrid) =>
  [...grid.root.querySelectorAll<HTMLElement>(".hg-body [role=row]")].map((row) =>
    [...row.querySelectorAll("[role=gridcell],[role=rowheader]")].map((cell) =>
      cell.textContent!.trim(),
    ),
  );
const said = (grid: RemotePivotGrid) =>
  grid.root.querySelector(":scope > [aria-live]")!.textContent?.trim();
const notice = (grid: RemotePivotGrid) => grid.root.querySelector<HTMLElement>(".hg-status")!;

async function violations(root: HTMLElement) {
  const results = await axe.run(root, { resultTypes: ["violations"] });
  return results.violations.map(({ id, nodes }) => `${id}: ${nodes.length}`);
}

describe("remote pivot grids in the browser", () => {
  it("head their columns with the months, and show cells and totals", async () => {
    const { grid, model } = mount({ query: { pivot: { ...NOVI, totals: true } } });
    await until(() => model.status.total !== null);
    grid.render();
    expect(headers(grid)).toEqual([
      "region",
      "Jan 2025",
      "Feb 2025",
      "Mar 2025",
      "Apr 2025",
      "Total",
    ]);
    expect(body(grid)).toEqual([
      ["N", "10", "30", "50", "", "90"],
      ["S", "20", "", "40", "60", "120"],
    ]);
    const totals = [...grid.root.querySelectorAll(".hg-totals [role=gridcell]")];
    expect(totals.map((cell) => cell.textContent)).toEqual([
      "Total",
      "30",
      "30",
      "90",
      "60",
      "210",
    ]);
    // Two rows, the header, and the totals row.
    expect(scrollerOf(grid).getAttribute("aria-rowcount")).toBe("4");
    expect(notice(grid).hidden).toBe(true);
    expect(await violations(grid.root)).toEqual([]);
  });

  it("shows and copies mapped labels, several values and wide category keys, and identifies a click", async () => {
    const key = "9007199254740993";
    const source = memorySource(
      table({
        id: category([key, key, "9007199254740994"]),
        region: category(["E", "E", "E"]),
        colour: category(["red", "blue", "red"]),
      }),
      {
        aggregates: [
          {
            name: "colour",
            kind: "category",
            display: { mappings: [{ value: "red", text: "Crimson" }], several: "Mixed" },
            reduce: (rows) => (rows.length > 1 ? { several: true } : "red"),
          },
        ],
      },
    );
    models.push(source);
    const { grid, model } = mount({
      source,
      query: {
        pivot: { by: ["id"], across: "region", aggregate: [{ aggregate: "colour" }], totals: true },
      },
      fields: { region: { mappings: [{ value: "E", text: "East" }] } },
    });
    await until(() => model.status.total === 2);
    grid.render();
    expect(body(grid)).toEqual([
      [key, "Mixed", "Mixed"],
      ["9007199254740994", "Crimson", "Crimson"],
    ]);
    expect(headers(grid)).toEqual(["id", "East", "Total"]);
    expect(grid.root.querySelector(".hg-totals")!.textContent).toContain("Mixed");
    expect(await violations(grid.root)).toEqual([]);
    const copied: string[] = [];
    const listen = (e: ClipboardEvent) => copied.push(e.clipboardData!.getData("text/plain"));
    document.addEventListener("copy", listen);
    try {
      scrollerOf(grid).focus();
      const copy = `{${COMMAND}>}c{/${COMMAND}}`;
      await userEvent.keyboard(`{ArrowDown}${copy}{ArrowRight}${copy}{ArrowDown}${copy}`);
      expect(copied).toEqual([key, "Mixed", "Crimson"]);
      const clicks: unknown[] = [];
      grid.on("cellClick", ({ pivot }) => clicks.push(pivot));
      grid.on("rowClick", ({ pivot }) => clicks.push(pivot));
      await userEvent.keyboard("{Enter}");
      expect(clicks).toEqual([model.columns[1]!.pivot, model.columns[1]!.pivot]);
      expect(clicks[0]).toEqual({
        part: "cell",
        aggregate: "colour",
        across: { value: "E", label: "East" },
      });
    } finally {
      document.removeEventListener("copy", listen);
    }
  });

  it("writes and copies exact digits where the source gives them, beside results without any", async () => {
    const memory = memorySource(
      table({
        id: [1, 2, 3],
        region: category(["E", "E", "W"]),
        side: category(["a", "b", "a"]),
        amount: [2 ** 53, 1234, 5],
      }),
      { key: "id" },
    );
    models.push(memory);
    const { grid, model } = mount({
      source: {
        schema: memory.schema,
        rows: memory.rows.bind(memory),
        async pivot(request, signal) {
          const answer = await memory.pivot(request, signal);
          const [first, ...rest] = answer.rows;
          return {
            ...answer,
            rows: [{ ...first!, cellDigits: [["9007199254740993"], null] }, ...rest],
          };
        },
      },
      query: {
        pivot: {
          by: ["region"],
          across: "side",
          aggregate: [{ op: "sum", field: "amount", as: "sum" }],
        },
      },
    });
    await until(() => model.status.total === 2);
    grid.render();
    expect(body(grid)).toEqual([
      ["E", "9,007,199,254,740,993", "1,234"],
      ["W", "5", ""],
    ]);
    const copied: string[] = [];
    const listen = (e: ClipboardEvent) => copied.push(e.clipboardData!.getData("text/plain"));
    document.addEventListener("copy", listen);
    try {
      model.focusCell(0, model.columns[1]!.id);
      scrollerOf(grid).focus();
      const copy = `{${COMMAND}>}c{/${COMMAND}}`;
      await userEvent.keyboard(`${copy}{ArrowRight}${copy}{ArrowLeft}{ArrowDown}${copy}`);
      expect(copied).toEqual(["9,007,199,254,740,993", "1,234", "5"]);
    } finally {
      document.removeEventListener("copy", listen);
    }
    // A CSV file mixes them alike: as text, and raw.
    const csv = async (values: "text" | "raw") => (await exportGrid(model, { values })).text();
    expect(await csv("text")).toBe('region,a,b\r\nE,"9,007,199,254,740,993","1,234"\r\nW,5,\r\n');
    expect(await csv("raw")).toBe("region,a,b\r\nE,9007199254740993,1234\r\nW,5,\r\n");
  });

  it("sort by a header in a new query: a month's values, then the total", async () => {
    const { grid, model } = mount({ query: { pivot: { ...NOVI, totals: true } } });
    await until(() => model.status.total !== null);
    grid.render();
    await userEvent.click(headerOf(grid, "Feb 2025"));
    expect(model.query.pivot.sort).toEqual([
      { across: FEB, aggregate: "sales", order: "ascending" },
    ]);
    await until(() => model.row(0).kind === "row");
    grid.render();
    expect(headerOf(grid, "Feb 2025").getAttribute("aria-sort")).toBe("ascending");
    // Ascending, absent last: the North, then the South with no February.
    expect(body(grid).map((row) => row[0])).toEqual(["N", "S"]);
    await userEvent.click(headerOf(grid, "Total"));
    await userEvent.click(headerOf(grid, "Total"));
    await until(() => model.row(0).kind === "row");
    grid.render();
    expect(model.query.pivot.sort).toEqual([{ total: "sales", order: "descending" }]);
    expect(headerOf(grid, "Total").getAttribute("aria-sort")).toBe("descending");
    expect(headerOf(grid, "Feb 2025").hasAttribute("aria-sort")).toBe(false);
    expect(body(grid).map((row) => row[0])).toEqual(["S", "N"]);
  });

  it("select a row's records by keyboard, refuse ranges, and copy cells, not records", async () => {
    const store = remoteSelectionStore(orderSource().source.schema);
    const { grid, model } = mount({ selectionStore: store });
    await until(() => model.status.total !== null);
    grid.render();
    scrollerOf(grid).focus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown} ");
    expect(model.focus).toMatchObject({ rowIndex: 1, column: "region" });
    const rows = grid.root.querySelectorAll<HTMLElement>(".hg-body [role=row]");
    expect([...rows].map((row) => row.getAttribute("aria-selected"))).toEqual(["false", "true"]);
    expect(store.get("grid-rows")).toMatchObject({ where: ["==", ["field", "region"], "S"] });
    await userEvent.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(said(grid)).toBe(
      "A pivot's rows select their records one row at a time; select a row by itself",
    );
    // Copy writes the focused cell; a selection stands for records it does not show.
    let copied: string | null = null;
    const listen = (event: ClipboardEvent) => {
      copied = event.clipboardData!.getData("text/plain");
    };
    document.addEventListener("copy", listen);
    try {
      await userEvent.keyboard(`{${COMMAND}>}c{/${COMMAND}}`);
      expect(said(grid)).toBe(
        "A pivot's selected rows stand for its records, which it shows only as aggregates; copy a cell, or export the grid",
      );
      await userEvent.keyboard("{Escape}");
      expect(store.get("grid-rows")).toBeNull();
      await userEvent.keyboard(`{ArrowRight}{${COMMAND}>}c{/${COMMAND}}`);
      expect(copied).toBe("10");
    } finally {
      document.removeEventListener("copy", listen);
    }
  });

  it("say keys across were left out, under the rows, and announce it", async () => {
    const { grid, model } = mount({ query: { pivot: { ...NOVI, totals: true, maxKeys: 2 } } });
    await until(() => model.status.total !== null);
    grid.render();
    const status = notice(grid);
    expect(status.hidden).toBe(false);
    // The note alone: no failure, so no button to try again.
    const button = status.querySelector("button")!;
    expect(button.hidden).toBe(true);
    expect(status.textContent!.replace(button.textContent!, "")).toBe(
      "Showing 2 of 4 month keys. Totals include all months.",
    );
    expect(said(grid)).toBe("Showing 2 of 4 month keys. Totals include all months.");
    await frame();
    expect(scrollerOf(grid).getBoundingClientRect().bottom).toBeLessThanOrEqual(
      status.getBoundingClientRect().top + 0.5,
    );
    model.setQuery({ pivot: NOVI } as never);
    await until(() => model.status.total !== null);
    grid.render();
    expect(status.hidden).toBe(true);
  });

  it("show rows loading, none, and failed, and try again", async () => {
    const { source, state, resume } = orderSource();
    state.paused = true;
    const { grid, model } = mount({ source });
    grid.render();
    const scroller = scrollerOf(grid);
    expect(scroller.getAttribute("aria-busy")).toBe("true");
    const first = grid.root.querySelector<HTMLElement>(".hg-body [role=row]")!;
    expect(first.getAttribute("aria-busy")).toBe("true");
    expect(first.textContent).toContain("Loading…");
    resume();
    await until(() => model.status.total === 2);
    grid.render();
    expect(scroller.hasAttribute("aria-busy")).toBe(false);
    // A filter no order passes: no rows, and only the column down.
    model.setQuery({ filter: [">", ["field", "amount"], 100], pivot: NOVI } as never);
    await until(() => model.status.total === 0);
    grid.render();
    expect(body(grid)).toEqual([]);
    expect(headers(grid)).toEqual(["region"]);
    expect(notice(grid).hidden).toBe(true);
    // Failing: said, shown, and asked again.
    state.failing = true;
    model.setQuery({ pivot: NOVI } as never);
    await until(() => model.status.error !== null);
    grid.render();
    expect(said(grid)).toBe("Some cells could not load: The server is down");
    const button = notice(grid).querySelector("button")!;
    expect([notice(grid).hidden, button.hidden, button.textContent]).toEqual([
      false,
      false,
      "Try again",
    ]);
    state.failing = false;
    await userEvent.click(button);
    await until(() => model.status.total === 2);
    grid.render();
    expect(notice(grid).hidden).toBe(true);
    expect(body(grid)[0]![0]).toBe("N");
  });

  it("scroll across keys whose cells load in blocks: cells say so, then show, and the headers stay", async () => {
    const keys = Array.from({ length: 300 }, (_, i) => `k${String(i).padStart(3, "0")}`);
    const memory = memorySource(
      table({
        down: category(keys.flatMap(() => ["N", "S"])),
        across: category(keys.flatMap((key) => [key, key])),
        v: keys.flatMap((_, i) => [i, 1000 + i]),
      }),
    );
    const held: { answer(): void; fail(): void }[] = [];
    let holding = false;
    const source: GridSource = {
      schema: memory.schema,
      rows: (request, signal) => memory.rows(request, signal),
      pivot: (request, signal) =>
        new Promise((resolve, reject) => {
          const answer = () => resolve(memory.pivot(request, signal));
          const fail = () => reject(new GridSourceError("unavailable", "The server is down"));
          if (holding) held.push({ answer, fail });
          else answer();
        }),
      release: (snapshot) => memory.release(snapshot),
    };
    const { grid, model } = mount({
      source,
      settleDelay: 0,
      query: {
        pivot: {
          by: ["down"],
          across: "across",
          aggregate: [{ op: "sum", field: "v", as: "v" }],
          totals: true,
          maxKeys: 300,
        },
      },
    });
    await until(() => model.status.total === 2);
    grid.render();
    const scroller = scrollerOf(grid);
    expect(scroller.getAttribute("aria-colcount")).toBe("302");
    /** The cells of key `key`: its two rows' and the totals row's. */
    const cellsOf = (key: string) => {
      const column = model.columnLayout.findIndex(({ title }) => title === key);
      return [
        ...grid.root.querySelectorAll<HTMLElement>(
          `[role=gridcell][aria-colindex="${column + 1}"]`,
        ),
      ];
    };
    const marks = (key: string) =>
      cellsOf(key).map((cell) => [
        cell.textContent,
        cell.getAttribute("aria-label"),
        cell.getAttribute("aria-busy"),
        cell.getAttribute("data-state"),
      ]);

    holding = true;
    scroller.scrollLeft = scroller.scrollWidth;
    await until(() => held.length > 0);
    grid.render();
    expect(headers(grid).slice(-2)).toEqual(["k299", "Total"]);
    expect(scroller.getAttribute("aria-colcount")).toBe("302");
    const loading = ["…", "Loading…", "true", "loading"];
    expect(marks("k299")).toEqual([loading, loading, loading]);
    // Their row is there, with its total.
    expect(cellsOf("Total")[0]!.textContent).toBe("44,850");
    expect(cellsOf("k299")[0]!.closest("[role=row]")!.hasAttribute("aria-busy")).toBe(false);
    expect(await violations(grid.root)).toEqual([]);

    held.pop()!.fail();
    await until(() => model.status.failed > 0);
    grid.render();
    const failed = ["Not loaded", null, null, "failed"];
    expect(marks("k299")).toEqual([failed, failed, failed]);
    expect(said(grid)).toBe("Some cells could not load: The server is down");
    // Trying again keeps the cells that failed in view.
    await userEvent.click(notice(grid).querySelector("button")!);
    await until(() => held.length > 0);
    held.pop()!.answer();
    await until(() => cellsOf("k299")[0]?.textContent === "299");
    expect(marks("k299")).toEqual(
      ["299", "1,299", "1,598"].map((text) => [text, null, null, null]),
    );
    // A total focused while its block loads stays the active cell, and copies once it is there.
    const id = model.columnLayout.find(({ title }) => title === "k150")!.id;
    model.focusCell(2, id);
    await until(() => held.length > 0);
    grid.render();
    expect(document.activeElement).toBe(cellsOf("k150")[2]);
    expect(marks("k150")[2]).toEqual(loading);
    held.pop()!.answer();
    await until(() => cellsOf("k150")[2]?.textContent === "1,300");
    expect(document.activeElement).toBe(cellsOf("k150")[2]);
    const copied: string[] = [];
    const listen = (e: ClipboardEvent) => copied.push(e.clipboardData!.getData("text/plain"));
    document.addEventListener("copy", listen);
    try {
      await userEvent.keyboard(`{${COMMAND}>}c{/${COMMAND}}`);
      expect(copied).toEqual(["1,300"]);
    } finally {
      document.removeEventListener("copy", listen);
    }
  });

  it("let go of a model no one keeps, though never disposed", async () => {
    const store = remoteSelectionStore(orderSource().source.schema);
    const ref = await (async () => {
      const model = createRemotePivotModel({
        source: orderSource().source,
        selectionStore: store,
        query: { pivot: NOVI } as never,
      });
      model.setViewport(400, 280);
      await until(() => model.row(0).kind === "row");
      return new WeakRef(model);
    })();
    for (let i = 0; i < 3; i++) {
      await frame();
      await collectGarbage();
    }
    expect(store.revision).toBe(0);
    expect(ref.deref()).toBeUndefined();
  });
});
