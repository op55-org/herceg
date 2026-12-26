import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { sum } from "../../src/data/aggregations.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { createGrid, type GridSortEvent } from "../../src/dom/grid.ts";
import { createPivotGrid } from "../../src/dom/grid-pivot.ts";
import { createRemoteGrid } from "../../src/dom/grid-remote.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createGridModel } from "../../src/grid/model.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";
import { createRemoteGridModel } from "../../src/grid/remote.ts";
import { frames } from "./frames.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanups.splice(0).reverse()) stop();
});
function host() {
  const element = document.createElement("div");
  element.style.width = "500px";
  element.style.height = "260px";
  document.body.append(element);
  cleanups.push(() => element.remove());
  return element;
}
const header = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`[role=columnheader][data-column="${id}"]`) ??
  [...root.querySelectorAll<HTMLElement>("[role=columnheader]")].find(
    (cell) => cell.firstChild?.textContent === id,
  )!;
const values = (root: HTMLElement) =>
  [...root.querySelectorAll(".hg-body [role=row]")].map((row) => row.textContent);
function local(sortMode: "auto" | "manual" = "manual") {
  const data = rowView(table({ value: [30, 10, 20], other: [2, 3, 1] }));
  const model = createGridModel({
    data,
    sortMode,
    columns: [{ field: "value" }, { field: "other" }, { id: "action", text: ["Open"] }],
  });
  const grid = createGrid(host(), { model, ariaLabel: "Manual" });
  cleanups.push(() => {
    grid.destroy();
    model.dispose();
  });
  return { data, model, grid };
}

describe("manual header sort requests", () => {
  it("reports one frozen pointer proposal; declined and delayed intents keep committed arrows and row order", async () => {
    const { data, model, grid } = local();
    const events: GridSortEvent<typeof model>[] = [];
    grid.on("sortRequest", (event) => events.push(event));
    grid.focusCell(-1, "value");
    const before = values(grid.root);
    const query = data.query;
    await userEvent.click(header(grid.root, "value"));
    expect(events).toEqual([
      {
        column: "value",
        sort: [{ field: "value", order: "ascending" }],
        additive: false,
        revision: model.revision,
      },
    ]);
    expect(Object.isFrozen(events[0])).toBe(true);
    expect(Object.isFrozen(events[0]!.sort)).toBe(true);
    expect(Object.isFrozen(events[0]!.sort[0])).toBe(true);
    // The pointer may update focus; proposing leaves all ordering state alone.
    expect(events[0]!.revision).toBe(model.revision);
    await frames();
    expect(model.sort).toEqual([]);
    expect(header(grid.root, "value").hasAttribute("aria-sort")).toBe(false);
    expect(values(grid.root)).toEqual(before);
    // Decline, then accept a later request after a frame.
    await userEvent.click(header(grid.root, "value"));
    expect(events).toHaveLength(2);
    expect(events[1]!.sort).toEqual(events[0]!.sort);
    await frames();
    model.setSort(events[1]!.sort);
    await frames();
    expect(header(grid.root, "value").getAttribute("aria-sort")).toBe("ascending");
    expect(header(grid.root, "value").querySelector(".hg-sort")!.textContent).toBe("▲");
    expect(grid.root.querySelector("[aria-live]")!.textContent).toBe("Sorted by value, ascending");
    expect(values(grid.root)).toEqual(before);
    expect(data.query).toBe(query);
    expect(events).toHaveLength(2);
    model.setSort([{ field: "other", order: "descending" }]);
    await frames();
    expect(events).toHaveLength(2);
    expect(header(grid.root, "other").getAttribute("aria-sort")).toBe("descending");
    expect(grid.root.querySelector("[aria-live]")!.textContent).toBe("Sorted by other, descending");
  });

  it("reports keyboard intent once, preserves Shift priority, and never requests for column controls", async () => {
    const { model, grid } = local();
    const events: GridSortEvent<typeof model>[] = [];
    grid.on("sortRequest", (event) => {
      events.push(event);
      model.setSort(event.sort);
    });
    grid.focusCell(-1, "value");
    await userEvent.keyboard("{Enter}");
    grid.focusCell(-1, "other");
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await frames();
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      additive: true,
      sort: [
        { field: "value", order: "ascending" },
        { field: "other", order: "ascending" },
      ],
    });
    expect(header(grid.root, "value").getAttribute("aria-sort")).toBe("ascending");
    expect(header(grid.root, "other").hasAttribute("aria-sort")).toBe(false);
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    expect(events).toHaveLength(4);
    expect(model.sort).toEqual([{ field: "value", order: "ascending" }]);
    grid.focusCell(-1, "action");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(header(grid.root, "action"));
    grid.focusCell(-1, "value");
    await userEvent.keyboard("{Alt>}{ArrowRight}{/Alt}");
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(header(grid.root, "value").querySelector<HTMLElement>(".hg-resize")!);
    await userEvent.click(
      header(grid.root, "value").querySelector<HTMLElement>(".hg-menu-button")!,
    );
    expect(events).toHaveLength(4);
  });

  it("reports group keys and generated pivot ids, keeping both views in incoming order on acknowledgement", async () => {
    const data = rowView(table({ team: ["z", "a"], kind: ["x", "x"], value: [30, 10] }));
    const model = createGridModel({
      data,
      sortMode: "manual",
      groups: groupRows(data, { by: ["team"], ops: { total: sum("value") } }),
      columns: [{ field: "team" }, { field: "value", aggregate: "total" }],
    });
    const grid = createGrid(host(), { model, ariaLabel: "Grouped" });
    cleanups.push(() => {
      grid.destroy();
      model.dispose();
    });
    const before = values(grid.root);
    let event: GridSortEvent<typeof model> | undefined;
    grid.on("sortRequest", (next) => {
      event = next;
      model.setGroupSort(next.groupSort!);
      model.setSort(next.sort);
    });
    await userEvent.click(header(grid.root, "value"));
    await frames();
    expect(event!.groupSort).toEqual([{ field: "total", order: "ascending" }]);
    expect(Object.isFrozen(event!.groupSort![0])).toBe(true);
    expect(values(grid.root)).toEqual(before);
    const pivotModel = createPivotGridModel({
      data: pivotRows(data, { rows: "team", pivot: "kind", ops: { total: sum("value") } }),
      sortMode: "manual",
    });
    const pivot = createPivotGrid(host(), { model: pivotModel, ariaLabel: "Pivot" });
    cleanups.push(() => {
      pivot.destroy();
      pivotModel.dispose();
    });
    const id = pivotModel.columnLayout[1]!.id;
    const pivotBefore = values(pivot.root);
    const requested: GridSortEvent[] = [];
    pivot.on("sortRequest", (next) => {
      requested.push(next);
      pivotModel.setSort(next.sort);
    });
    pivot.focusCell(-1, id);
    await userEvent.keyboard("{Enter}");
    await frames();
    expect(requested).toMatchObject([{ column: id, sort: [{ field: id, order: "ascending" }] }]);
    expect(requested[0]!.pivot).toEqual(pivotModel.columns[1]!.pivot);
    expect(values(pivot.root)).toEqual(pivotBefore);
    expect(pivot.root.querySelector('[aria-sort="ascending"]')).not.toBeNull();
  });

  it("makes no remote request on a gesture and one on acceptance", async () => {
    const memory = memorySource(table({ id: [0, 1, 2], value: [30, 10, 20] }), { key: "id" });
    let calls = 0;
    const model = createRemoteGridModel({
      sortMode: "manual",
      source: {
        ...memory,
        rows: (request, signal) => {
          calls++;
          return memory.rows(request, signal);
        },
      },
      columns: [{ field: "id" }, { field: "value" }],
    });
    const grid = createRemoteGrid(host(), { model, ariaLabel: "Remote" });
    cleanups.push(() => {
      grid.destroy();
      model.dispose();
    });
    await expect.poll(() => model.textAt(0, 1)).toBe("30");
    const before = calls;
    const events: GridSortEvent<typeof model>[] = [];
    grid.on("sortRequest", (next) => events.push(next));
    await userEvent.click(header(grid.root, "value"));
    await frames();
    expect(calls).toBe(before);
    expect(events).toHaveLength(1);
    expect(model.sort).toEqual([]);
    model.setSort(events[0]!.sort);
    await expect.poll(() => model.textAt(0, 1)).toBe("10");
    expect(calls).toBe(before + 1);
    expect(events).toHaveLength(1);
    await frames();
    expect(header(grid.root, "value").getAttribute("aria-sort")).toBe("ascending");
  });

  it("keeps automatic sorting as the default behavior and announces programmatic commits", async () => {
    const { model, grid } = local("auto");
    const events: GridSortEvent[] = [];
    grid.on("sortRequest", (next) => events.push(next));
    await userEvent.click(header(grid.root, "value"));
    await frames();
    expect(model.textAt(0, 0)).toBe("10");
    expect(events).toEqual([]);
    model.setSort([{ field: "value", order: "descending" }]);
    await frames();
    expect(grid.root.querySelector("[aria-live]")!.textContent).toBe("Sorted by value, descending");
  });
});

describe("the announcement of a sort", () => {
  it("names a field by the column that shows it, never by one whose id is alike", async () => {
    const data = () => table({ value: [30, 10, 20], other: [2, 3, 1] });
    // The column called "value" shows the other field.
    const columns = [{ id: "value", field: "other", title: "Others" }] as const;
    const model = createGridModel({ data: rowView(data()), columns });
    const remote = createRemoteGridModel({ source: memorySource(data()), columns });
    const grids = [
      createGrid(host(), { model, ariaLabel: "Local" }),
      createRemoteGrid(host(), { model: remote, ariaLabel: "Remote" }),
    ];
    cleanups.push(() => {
      for (const grid of grids) grid.destroy();
      model.dispose();
      remote.dispose();
    });
    await frames();
    for (const [i, sorted] of [model, remote].entries()) {
      const said = () => grids[i]!.root.querySelector("[aria-live]")!.textContent;
      for (const [field, name] of [
        ["value", "value"],
        ["other", "Others"],
      ] as const) {
        sorted.setSort([{ field }]);
        await expect.poll(said).toBe(`Sorted by ${name}, ascending`);
      }
    }
  });
});
