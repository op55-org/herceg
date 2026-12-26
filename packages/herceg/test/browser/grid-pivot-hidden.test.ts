// Pivots that ask for an aggregate without showing it (a count of records),
// local and remote grids alike: a header of the measure shown alone, a
// column menu of the columns the grid shows or the user hid, one shown by
// id, what a screen reader is told of them, and clicks that read how many
// records a cell is of.

import axe from "axe-core";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { count, sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { createPivotGrid } from "../../src/dom/grid-pivot.ts";
import { createRemotePivotGrid } from "../../src/dom/grid-remote-pivot.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";
import type { PivotWindow } from "../../src/grid/pivot-source.ts";
import type { GridPivotQuery } from "../../src/grid/query.ts";
import { createRemotePivotModel } from "../../src/grid/remote-pivot.ts";
import { frame, until } from "./frames.ts";

const made: (() => void)[] = [];
afterEach(() => {
  for (const undo of made.splice(0).reverse()) undo();
});

const orders = () =>
  table({
    region: category(["N", "N", "N", "S"]),
    side: category(["East", "East", "West", "East"]),
    amount: [5, 7, 30, 4],
  });
const options = { aggregates: { records: { hidden: true } }, locale: "en-US" } as const;

function host() {
  const element = document.createElement("div");
  element.style.cssText = "width:800px;height:300px";
  document.body.append(element);
  made.push(() => element.remove());
  return element;
}

/** Each grid of the orders, its count of records asked for and not shown. */
const GRIDS = {
  "a local pivot grid": async () => {
    const data = pivotRows(rowView(orders()), {
      rows: "region",
      pivot: "side",
      ops: { sales: sum("amount"), records: count() },
      totals: true,
    });
    const model = createPivotGridModel({ data, ...options });
    const grid = createPivotGrid(host(), { model, ariaLabel: "Sales" });
    made.push(
      () => model.dispose(),
      () => grid.destroy(),
    );
    return { model, grid };
  },
  "a remote pivot grid": async () => {
    const model = createRemotePivotModel({
      source: memorySource(orders()),
      query: {
        pivot: {
          by: ["region"],
          across: "side",
          aggregate: [
            { op: "sum", field: "amount", as: "sales" },
            { op: "count", as: "records" },
          ],
          totals: true,
        },
      } as never,
      ...options,
    });
    const grid = createRemotePivotGrid(host(), { model, ariaLabel: "Sales" });
    made.push(
      () => model.dispose(),
      () => grid.destroy(),
    );
    await until(() => model.status.total !== null);
    return { model, grid };
  },
};

type Root = { readonly root: HTMLElement };
const all = ({ root }: Root, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
const headers = (grid: Root) =>
  all(grid, "[role=columnheader] .hg-title").map((title) => title.textContent);
const headerOf = (grid: Root, title: string) =>
  all(grid, "[role=columnheader]").find(
    (cell) => cell.querySelector(".hg-title")!.textContent === title,
  )!;
/** The open menu's columns, and whether each shows. */
const listed = (grid: Root) =>
  all(grid, ".hg-menu [role=menuitemcheckbox]").map((item) => [
    item.textContent,
    item.getAttribute("aria-checked") === "true",
  ]);
const itemOf = (grid: Root, label: string) =>
  all(grid, ".hg-menu [role^=menuitem]").find((item) => item.textContent === label)!;
const said = ({ root }: Root) => root.querySelector(":scope > [aria-live]")!.textContent!.trim();
/** Every text written to the grid's live region from now on, whether another took its place or not. */
const hearing = ({ root }: Root) => {
  const heard: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const { addedNodes } of records)
      for (const node of addedNodes) heard.push(node.textContent!.trim());
  });
  observer.observe(root.querySelector(":scope > [aria-live]")!, { childList: true });
  made.push(() => observer.disconnect());
  return heard;
};

describe.each(Object.entries(GRIDS))("%s of one measure and a hidden count", (_, make) => {
  it("has one header row, and names its columns by their keys", async () => {
    const { grid } = await make();
    await frame();
    expect(headers(grid)).toEqual(["region", "East", "West", "Total"]);
    expect(all(grid, ".hg-band")).toEqual([]);
    // The header, two rows, and the totals row.
    const scroller = grid.root.querySelector("[role=grid]")!;
    expect(scroller.getAttribute("aria-rowcount")).toBe("4");
    expect(scroller.getAttribute("aria-colcount")).toBe("4");
    const rows = all(grid, ".hg-body [role=row]");
    expect(rows.map((row) => row.getAttribute("aria-rowindex"))).toEqual(["2", "3"]);
    // Named by its text: no name of its own says a heading over it.
    expect(headerOf(grid, "East").hasAttribute("aria-label")).toBe(false);
    const { violations } = await axe.run(grid.root, { resultTypes: ["violations"] });
    expect(violations.map(({ id }) => id)).toEqual([]);
  });

  it("lists in its menu the columns it shows, or the user hid", async () => {
    const { model, grid } = await make();
    await frame();
    model.focusCell(-1, model.columns[1]!.id);
    grid.root.querySelector<HTMLElement>("[role=grid]")!.focus();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(grid.root.querySelector(".hg-menu")!.getAttribute("aria-label")).toBe("East column");
    expect(listed(grid)).toEqual([
      ["region", true],
      ["East", true],
      ["West", true],
      ["Total", true],
    ]);
    // Hidden from its own menu, and brought back from another's.
    await userEvent.click(itemOf(grid, "Hide column"));
    expect(said(grid)).toBe("East hidden");
    await until(() => headers(grid).length === 3);
    expect(headers(grid)).toEqual(["region", "West", "Total"]);
    await userEvent.click(headerOf(grid, "West"), { button: "right" });
    expect(listed(grid)[1]).toEqual(["East", false]);
    await userEvent.click(itemOf(grid, "East"));
    expect(said(grid)).toBe("East shown");
    await until(() => headers(grid).length === 4);
    expect(headers(grid)).toEqual(["region", "East", "West", "Total"]);
  });

  it("shows a count by id beside its measure, listing it while it shows", async () => {
    const { model, grid } = await make();
    const records = model.columns.find(({ title }) => title === "East, records")!;
    model.setColumnVisible(records.id, true);
    await frame();
    expect(headers(grid)).toEqual(["region", "East", "East, records", "West", "Total"]);
    expect(all(grid, ".hg-band")).toEqual([]);
    expect(grid.root.querySelector("[role=grid]")!.getAttribute("aria-rowcount")).toBe("4");
    model.focusCell(-1, records.id);
    grid.root.querySelector<HTMLElement>("[role=grid]")!.focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(said(grid)).toBe("East, records, column 4 of 5");

    await userEvent.click(headerOf(grid, "West"), { button: "right" });
    expect(listed(grid)).toEqual([
      ["region", true],
      ["East", true],
      ["West", true],
      ["East, records", true],
      ["Total", true],
    ]);
    // Hidden there, it goes from the menu, which stays open with the focus.
    itemOf(grid, "East, records").focus();
    await userEvent.keyboard(" ");
    expect(said(grid)).toBe("East, records hidden");
    expect(listed(grid).map(([label]) => label)).toEqual(["region", "East", "West", "Total"]);
    const menu = grid.root.querySelector(".hg-menu")!;
    expect(menu.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{Escape}");
    await until(() => headers(grid).length === 4);
    expect(headers(grid)).toEqual(["region", "East", "West", "Total"]);
  });

  it("names a hidden count it is sorted by", async () => {
    const { model, grid } = await make();
    await frame();
    const records = model.columns.find(({ title }) => title === "East, records")!;
    model.setSort([{ field: records.id, order: "descending" }]);
    await until(() => said(grid) !== "");
    expect(said(grid)).toBe("Sorted by East, records, descending");
  });

  it("leaves it out of a CSV file of the grid, and writes it where its column is named", async () => {
    const { model } = await make();
    const written = async (options = {}) => (await exportGrid(model as never, options)).text();
    expect(await written()).toBe(
      "region,East,West,Total\r\nN,12,30,42\r\nS,4,,4\r\nTotal,16,30,46\r\n",
    );
    const [region, , records] = model.columns.map(({ id }) => id);
    expect(await written({ columns: [region, records] })).toBe(
      'region,"East, records"\r\nN,2\r\nS,1\r\nTotal,3\r\n',
    );
  });

  it("tells a click on one record from one on several, and from none", async () => {
    const { model, grid } = await make();
    const read: unknown[] = [];
    grid.on("cellClick", ({ rowIndex, column, pivot }) => {
      const { records, state } = model.cellAt(rowIndex, column);
      read.push([pivot?.part, state, records]);
    });
    await until(() => all(grid, ".hg-body [role=gridcell]").length === 8);
    const cells = all(grid, ".hg-body [role=row]").map((row) => [
      ...row.querySelectorAll<HTMLElement>("[role=gridcell]"),
    ]);
    // N's two orders in the East and its one in the West; S's none in the West, and its total.
    for (const cell of [cells[0]![1]!, cells[0]![2]!, cells[1]![2]!, cells[1]![3]!])
      await userEvent.click(cell);
    expect(read).toEqual([
      ["cell", "value", 2],
      ["cell", "value", 1],
      ["cell", "absent", 0],
      ["total", "value", 1],
    ]);
  });
});

describe("a remote pivot grid sorted by a count it does not show", () => {
  const sales = { op: "sum", field: "amount", as: "sales" } as const;
  const count = { op: "count", as: "orders" } as const;
  const query = (pivot: object) =>
    ({ pivot: { by: ["region"], across: "side", aggregate: [sales, count], ...pivot } }) as never;

  /** A grid of sales alone, drawn; a gate its next answers wait at; and one to answer with at once. */
  async function open() {
    const memory = memorySource(orders());
    const gate = { opened: Promise.resolve(), ready: null as PivotWindow | null };
    const model = createRemotePivotModel({
      source: {
        schema: memory.schema,
        rows: memory.rows.bind(memory),
        async pivot(request, signal) {
          if (gate.ready) return { ...gate.ready, revision: request.revision };
          await gate.opened;
          return memory.pivot(request, signal);
        },
      },
      query: query({ aggregate: [sales] }),
      aggregates: { orders: { title: "Orders", hidden: true } },
    });
    const grid = createRemotePivotGrid(host(), { model, ariaLabel: "Sales" });
    made.push(
      () => model.dispose(),
      () => grid.destroy(),
    );
    await until(() => model.status.total !== null);
    await frame();
    expect(said(grid)).toBe("");
    return { model, grid, gate, memory };
  }

  it("says the column's name before an answer does, not its id", async () => {
    const { model, grid, gate } = await open();
    const heard = hearing(grid);
    let answer = () => {};
    gate.opened = new Promise((resolve) => {
      answer = resolve;
    });
    // One query adds the count and sorts by it, under one key and under one the table lacks.
    model.setQuery(
      query({
        sort: [
          { across: "East", aggregate: "orders", order: "descending" },
          { across: "North", aggregate: "orders" },
        ],
      }),
    );
    await until(() => said(grid) !== "");
    const sorted = "Sorted by East, Orders, descending, then North, Orders, ascending";
    expect(said(grid)).toBe(sorted);
    expect(model.status.total).toBeNull();
    answer();
    await until(() => model.status.total === 2);
    await frame();
    expect(headers(grid)).toEqual(["region", "East", "West"]);
    expect(heard).toEqual([sorted]);
  });

  it("says the sort and the keys left out together, where one draw learns of both", async () => {
    const { model, grid, gate, memory } = await open();
    const heard = hearing(grid);
    const sorted = query({
      maxKeys: 1,
      sort: [{ across: "West", aggregate: "orders", order: "descending" }],
    });
    const { schema } = memory;
    gate.ready = await memory.pivot(
      {
        query: { version: 1, source: schema.source, ...(sorted as object) } as GridPivotQuery,
        revision: 1,
        schemaVersion: schema.version,
        snapshot: null,
        offset: 0,
        limit: 128,
      },
      new AbortController().signal,
    );
    model.setQuery(sorted);
    // The answer is there already: no frame comes between the query and it.
    for (let i = 0; i < 100 && model.status.total === null; i++) await Promise.resolve();
    expect(model.status).toMatchObject({ total: 2, truncated: true });
    expect(said(grid)).toBe("");
    await until(() => said(grid) !== "");
    const both = "Sorted by West, Orders, descending. Showing 1 of 2 side keys.";
    expect(said(grid)).toBe(both);
    expect(headers(grid)).toEqual(["region", "East"]);
    // Written once: a later draw with nothing new leaves it, and a later sort takes its place.
    grid.render();
    expect(said(grid)).toBe(both);
    model.setQuery(query({ maxKeys: 1, sort: [{ field: "region" }] }));
    await until(() => said(grid) !== both);
    await frame();
    expect(heard).toEqual([both, "Sorted by region, ascending"]);
  });
});
