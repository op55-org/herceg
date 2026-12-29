// Cells in the page: links in text cells (their schemes, focus, keys, and
// presses), kinds' DOM and what a screen reader reads of them, custom
// renderers' lifecycle (created once per cell element given the column,
// updated as it shows other rows, destroyed as it leaves) under scrolling,
// streaming, groups, column moves, replacement, and destroy, their signals
// and errors, control and composite keys, a framework's hand-off, columns
// without fields, remote grids' links, fields, and rows, and what contexts
// kept hold of once the grid moves on.
// biome-ignore-all lint/suspicious/noThenProperty: conditions' branches, as specs name them.
import { afterEach, describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";
import { count } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { type Schema, table } from "../../src/data/table.ts";
import { createPivotGrid } from "../../src/dom/grid-pivot.ts";
import { createRemoteGrid } from "../../src/dom/grid-remote.ts";
import { memorySource } from "../../src/grid/memory.ts";
import {
  barCell,
  chipCell,
  createGridModel,
  type GridModel,
  sparklineCell,
  symbolCell,
} from "../../src/grid/model.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";
import { createRemoteGridModel, type RemoteGridModel } from "../../src/grid/remote.ts";
import type { GridSource, RowsRequest, RowsWindow } from "../../src/grid/source.ts";
import {
  createGrid,
  type FrameworkCell,
  type GridCellContext,
  type GridCellRenderer,
  type GridOptions,
} from "../../src/grid.ts";
import { frame, until } from "./frames.ts";
import { accessibilityTree, collectGarbage } from "./helpers.ts";

const COMMAND = navigator.platform.startsWith("Mac") ? "Meta" : "Control";
const ROW = 28;

const hosts: HTMLElement[] = [];
const grids: { destroy(): void }[] = [];
const models: { dispose(): void }[] = [];
afterEach(async () => {
  for (const grid of grids.splice(0)) grid.destroy();
  for (const host of hosts.splice(0)) host.remove();
  for (const model of models.splice(0)) model.dispose();
});

function place(width = 600) {
  const element = document.createElement("div");
  element.style.cssText = `width:${width}px;height:400px`;
  document.body.append(element);
  hosts.push(element);
  return element;
}

function mount<S extends Schema>(model: GridModel<S>, options: Partial<GridOptions<S>> = {}) {
  const grid = createGrid(place(), { model, ariaLabel: "Cells", ...options });
  grids.push(grid);
  return grid;
}

function services(rows = 1000) {
  return table({
    id: Float64Array.from({ length: rows }, (_, i) => i),
    service: category(Array.from({ length: rows }, (_, i) => `svc${i}`)),
    latency: Float64Array.from({ length: rows }, (_, i) => (i % 5 === 4 ? Number.NaN : i % 100)),
  });
}

const cellsOf = (grid: { root: HTMLElement }, column: number) => [
  ...grid.root.querySelectorAll<HTMLElement>(`.hg-body [aria-colindex="${column}"]`),
];
/** The mounted cell of `column` (1-based) in the row of index `row`. */
const cellAt = (grid: { root: HTMLElement }, row: number, column: number) =>
  grid.root.querySelector<HTMLElement>(
    `.hg-body [aria-rowindex="${row + 2}"] [aria-colindex="${column}"]`,
  )!;

/** Errors reported while `run` runs (and the frames it waits for). */
async function reported(run: () => Promise<void> | void): Promise<unknown[]> {
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    errors.push(event.error);
    event.preventDefault();
  };
  window.addEventListener("error", onError);
  try {
    await run();
  } finally {
    window.removeEventListener("error", onError);
  }
  return errors;
}

/** A renderer writing `<text>` in a span, counting its views' creates, updates, and destroys. */
function counting(options: Partial<GridCellRenderer> = {}) {
  const counts = { create: 0, update: 0, destroy: 0 };
  const signals: AbortSignal[] = [];
  const contexts: GridCellContext[] = [];
  const renderer: GridCellRenderer = {
    ...options,
    create(host) {
      counts.create++;
      const span = host.ownerDocument.createElement("span");
      host.append(span);
      return {
        update(cell: GridCellContext) {
          counts.update++;
          for (const field of options.fields ?? []) cell.read(field as never);
          signals.push(cell.signal);
          contexts.push(cell);
          span.textContent = `<${cell.text}>`;
        },
        destroy() {
          counts.destroy++;
        },
      };
    },
  };
  return { counts, signals, contexts, renderer };
}

describe("links", () => {
  const linked = (rows = 1000) =>
    createGridModel({
      data: rowView(services(rows)),
      columns: [{ field: "id" }, { field: "service" }, { field: "latency" }],
      fields: { service: { link: { url: ["/s/", { value: true }] } } },
    });

  it("draw an anchor in a linked field's cells, opening a new browsing context", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
      fields: {
        service: {
          link: {
            url: ["https://example.com/s/", { value: true }],
            text: ["Open ", { value: true }],
          },
        },
      },
    });
    const grid = mount(model);
    const anchor = cellsOf(grid, 2)[0]!.querySelector("a")!;
    expect(anchor.getAttribute("href")).toBe("https://example.com/s/svc0");
    expect(anchor.target).toBe("_blank");
    expect(anchor.rel).toBe("noopener noreferrer");
    // The link's text is the cell's.
    expect(anchor.textContent).toBe("Open svc0");
    expect(cellsOf(grid, 2)[0]!.textContent).toBe("Open svc0");
    expect(model.cellAt(0, 1).link).toEqual({
      url: "https://example.com/s/svc0",
      text: "Open svc0",
    });
  });

  it("draw no link where values make a URL of a scheme links do not take", () => {
    const data = table({
      scheme: category(["https", "javascript", "mailto", "data"]),
    });
    const model = createGridModel({
      data: rowView(data),
      columns: [{ field: "scheme" }],
      fields: { scheme: { link: { url: [{ value: true }, ":example.com"] } } },
    });
    const grid = mount(model);
    const hrefs = cellsOf(grid, 1).map((cell) => cell.querySelector("a")?.getAttribute("href"));
    expect(hrefs).toEqual(["https:example.com", null, "mailto:example.com", null]);
    // Their text is written all the same.
    expect(cellsOf(grid, 1).map((cell) => cell.textContent)).toEqual([
      "https",
      "javascript",
      "mailto",
      "data",
    ]);
  });

  it("take the cell's roving focus, and arrows move it on as from the cell", async () => {
    const model = linked();
    const grid = mount(model);
    grid.focusCell(0, "service");
    const anchor = cellAt(grid, 0, 2).querySelector("a")!;
    expect(document.activeElement).toBe(anchor);
    expect(anchor.tabIndex).toBe(0);
    // The cell shows the focus its link holds.
    expect(getComputedStyle(cellAt(grid, 0, 2)).outlineStyle).toBe("solid");
    expect(getComputedStyle(cellAt(grid, 1, 2)).outlineStyle).toBe("none");
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(cellAt(grid, 0, 3));
    expect(anchor.tabIndex).toBe(-1);
    await userEvent.keyboard("{ArrowLeft}{ArrowDown}");
    expect(document.activeElement).toBe(cellAt(grid, 1, 2).querySelector("a"));
    expect(model.focus).toMatchObject({ rowIndex: 1, column: "service" });
  });

  it("follow their own Enter and presses, which neither select nor report a click", async () => {
    const model = linked();
    const grid = mount(model);
    const events: string[] = [];
    grid.on("cellClick", () => events.push("cellClick"));
    grid.on("rowClick", () => events.push("rowClick"));
    const followed: { row: number; modified: boolean }[] = [];
    grid.root.addEventListener("click", (event) => {
      const anchor = (event.target as Element).closest("a");
      if (!anchor) return;
      // Followed links would leave the test's page.
      event.preventDefault();
      followed.push({
        row: Number(anchor.closest("[role=row]")!.getAttribute("aria-rowindex")) - 2,
        modified: event.metaKey || event.ctrlKey,
      });
    });
    grid.focusCell(1, "service");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(cellAt(grid, 2, 2).querySelector("a")!);
    await userEvent.click(cellAt(grid, 3, 2).querySelector("a")!, { modifiers: [COMMAND] });
    expect(followed).toEqual([
      { row: 1, modified: false },
      { row: 2, modified: false },
      { row: 3, modified: true },
    ]);
    expect(events).toEqual([]);
    expect(model.selectedCount).toBe(0);
    // A press focuses the link's cell.
    expect(model.focus).toMatchObject({ rowIndex: 3, column: "service" });
    expect(document.activeElement).toBe(cellAt(grid, 3, 2).querySelector("a"));
    // Space on a link still selects its row.
    await userEvent.keyboard(" ");
    expect(model.isSelected(3)).toBe(true);
  });

  it("leave the focus on the cell when its link goes", () => {
    const data = services();
    const model = createGridModel({
      data: rowView(data),
      columns: [{ field: "id" }, { field: "latency" }],
      fields: { latency: { link: { url: ["/l/", { value: true }] } } },
    });
    const grid = mount(model);
    grid.focusCell(0, "latency");
    expect(document.activeElement?.tagName).toBe("A");
    // A missing value makes no link.
    data.set("latency", 0, Number.NaN);
    grid.render();
    const cell = cellAt(grid, 0, 2);
    expect(cell.querySelector("a")!.hasAttribute("href")).toBe(false);
    expect(document.activeElement).toBe(cell);
    expect(cell.tabIndex).toBe(0);
  });

  it("read as links, named by their text", async () => {
    mount(linked(3));
    const tree = (await accessibilityTree("grid", [])).map((line) => line.trim());
    const first = tree.indexOf('row "0 svc0 0"');
    expect(tree.slice(first + 3, first + 6)).toEqual([
      'gridcell "svc0"',
      'link "svc0"',
      'StaticText "svc0"',
    ]);
  });
});

describe("bars", () => {
  it("draw from 0 to each value within the records' extent, none for missing values", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "latency", cell: barCell() }],
    });
    const grid = mount(model);
    // Values end at 98 (every fifth is missing).
    expect(model.cellAt(1, 1).bar).toEqual([0, 1 / 98]);
    expect(model.cellAt(4, 1).bar).toBeUndefined();
    const cell = cellsOf(grid, 2)[1]!;
    const bar = cell.querySelector<HTMLElement>(".hg-bar")!;
    expect(bar.style.getPropertyValue("--hg-bar-end")).toBe(String(1 / 98));
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(cell.textContent).toBe("1");
    expect(cellsOf(grid, 2)[4]!.querySelector<HTMLElement>(".hg-bar")!.hidden).toBe(true);
  });

  it("span their part of the cell, in the column's color, over a track when asked", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [
        { field: "id" },
        {
          field: "latency",
          width: 216,
          cell: barCell({ domain: [-20, 20], track: true }),
          encode: { color: [{ condition: { when: col("latency").gt(5), then: "#cc0000" } }] },
        },
      ],
    });
    const grid = mount(model);
    const cell = cellAt(grid, 10, 2);
    expect(cell.dataset.cell).toBe("bar");
    expect(cell.hasAttribute("data-track")).toBe(true);
    const bar = cell.querySelector<HTMLElement>(".hg-bar")!;
    // 10 from a base of 0 within -20 to 20: from the middle to 75% of the 200 pixels inside the padding.
    const box = bar.getBoundingClientRect();
    const left = box.left - cell.getBoundingClientRect().left;
    expect([Math.round(left), Math.round(box.width)]).toEqual([8 + 100, 50]);
    expect(bar.style.getPropertyValue("--hg-bar-color")).toBe("#cc0000");
    // The bar, not the text, takes the color.
    expect(getComputedStyle(cell).color).not.toBe("rgb(204, 0, 0)");
    expect(
      cellAt(grid, 3, 2)
        .querySelector<HTMLElement>(".hg-bar")!
        .style.getPropertyValue("--hg-bar-color"),
    ).toBe("");
    // Behind the text, which stays above it.
    expect(getComputedStyle(bar).zIndex).toBe("-1");
    expect(getComputedStyle(cell, "::before").content).toBe('""');
  });

  it("refuse fields that are not numbers", () => {
    expect(() =>
      createGridModel({
        data: rowView(services()),
        // @ts-expect-error A bar of categories.
        columns: [{ field: "service", cell: barCell() }],
      }),
    ).toThrow(
      'grid columns[0].cell: bar cells draw numbers; "service" holds categories; give a number field, or chipCell()',
    );
  });
});

describe("chips", () => {
  it("fill by the column's color, their text black or white, whichever contrasts more", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [
        { field: "id" },
        {
          field: "latency",
          cell: chipCell(),
          encode: {
            color: [
              { condition: { when: col("latency").gt(5), then: "#000080" } },
              { value: "#ffff66" },
            ],
          },
        },
      ],
    });
    const grid = mount(model);
    const chip = (row: number) => cellAt(grid, row, 2).querySelector<HTMLElement>(".hg-chip")!;
    expect(chip(10).textContent).toBe("10");
    expect(getComputedStyle(chip(10)).backgroundColor).toBe("rgb(0, 0, 128)");
    expect(getComputedStyle(chip(10)).color).toBe("rgb(255, 255, 255)");
    expect(getComputedStyle(chip(2)).backgroundColor).toBe("rgb(255, 255, 102)");
    expect(getComputedStyle(chip(2)).color).toBe("rgb(0, 0, 0)");
    // A missing value writes its text without a chip.
    expect(chip(4).hasAttribute("data-none")).toBe(true);
    expect(getComputedStyle(chip(4)).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  });

  /** Whether the text of row `row`'s chip in `column` is black or white, opaque; else its color. */
  const chipInk = (grid: { root: HTMLElement }, column: number, row = 0) => {
    const color = getComputedStyle(
      cellAt(grid, row, column).querySelector<HTMLElement>(".hg-chip")!,
    ).color;
    const numbers = color.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
    // In sRGB or linear channels.
    const [r = 0, g = 0, b = 0, alpha = 1] = color.startsWith("color(")
      ? numbers
      : [...numbers.slice(0, 3).map((n) => n / 255), numbers[3]];
    const sum = r + g + b;
    return alpha !== 1 ? color : sum === 0 ? "black" : sum === 3 ? "white" : color;
  };

  it("ink translucent chips over their cell's fill, in selected rows too", async () => {
    document.documentElement.style.setProperty("--test-chip", "rgb(0 0 0 / 0.5)");
    try {
      const black = { fill: { value: "#000000" } };
      const model = createGridModel({
        data: rowView(services()),
        columns: [
          {
            field: "id",
            cell: chipCell(),
            encode: { ...black, color: { value: "rgba(0, 0, 0, 0.5)" } },
          },
          {
            field: "service",
            cell: chipCell(),
            encode: { ...black, color: { value: "var(--test-chip)" } },
          },
        ],
      });
      const grid = mount(model, { theme: "light" });
      // Half black over black, not over the surface: white.
      expect([chipInk(grid, 1), chipInk(grid, 2)]).toEqual(["white", "white"]);
      model.select(0, "only");
      grid.render();
      expect([chipInk(grid, 1), chipInk(grid, 2)]).toEqual(["white", "white"]);
    } finally {
      document.documentElement.style.removeProperty("--test-chip");
    }
  });

  it("ink default chips over their faint fill, and take currentColor as the text's color", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [
        { field: "id", cell: chipCell() },
        { field: "service", cell: chipCell(), encode: { fill: { value: "#777777" } } },
        { field: "latency", cell: chipCell(), encode: { color: { value: "currentColor" } } },
      ],
    });
    const grid = mount(model, { theme: "light" });
    // The faint chip over white is light; over the gray fill, dark enough for white text.
    expect([chipInk(grid, 1), chipInk(grid, 2)]).toEqual(["black", "white"]);
    const chip = cellAt(grid, 0, 3).querySelector<HTMLElement>(".hg-chip")!;
    expect(getComputedStyle(chip).backgroundColor).toBe(getComputedStyle(grid.root).color);
    expect(chipInk(grid, 3)).toBe("white");
  });

  it("drop their fill and take the row's system colors under forced colors", async (context) => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id", cell: chipCell() }, { field: "service" }],
    });
    const grid = mount(model, { theme: "light" });
    model.select(0, "only");
    grid.render();
    if (!(await commands.forcedColors(true))) {
      await commands.forcedColors(false);
      context.skip("this engine emulates no forced colors");
    }
    try {
      for (const row of [0, 1]) {
        const chip = getComputedStyle(cellAt(grid, row, 1).querySelector(".hg-chip")!);
        const cell = getComputedStyle(cellAt(grid, row, 1));
        // Transparent (forced colors keep the system color's channels).
        expect(chip.backgroundColor).toMatch(/^rgba\(\d+, \d+, \d+, 0\)$/);
        // Highlight's text in the selected row, the page's text in the other.
        expect(chip.color).toBe(cell.color);
      }
    } finally {
      await commands.forcedColors(false);
    }
  });

  it("ink translucent chips over the theme's surface, as themes change too", async () => {
    document.documentElement.style.setProperty("--test-chip", "rgb(0 0 0 / 0.5)");
    try {
      const model = createGridModel({
        data: rowView(services()),
        columns: [
          { field: "id", cell: chipCell(), encode: { color: { value: "rgba(0, 0, 0, 0.5)" } } },
          { field: "service", cell: chipCell(), encode: { color: { value: "var(--test-chip)" } } },
        ],
      });
      const grid = mount(model, { theme: "light" });
      const ink = (column: number) => chipInk(grid, column);
      // Half black over white is a gray black text suits, whether the grid or the page reads it.
      expect([ink(1), ink(2)]).toEqual(["black", "black"]);
      grid.update({ theme: "dark" });
      grid.render();
      expect([ink(1), ink(2)]).toEqual(["white", "white"]);
    } finally {
      document.documentElement.style.removeProperty("--test-chip");
    }
  });
});

describe("symbols", () => {
  it("draw a shape before the text by the symbol channel, none for missing values", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [
        { field: "id" },
        { field: "service", cell: symbolCell(), encode: { symbol: { field: "service" } } },
        { field: "latency", cell: symbolCell({ text: false }) },
      ],
    });
    const grid = mount(model);
    const path = (row: number, column: number) =>
      cellAt(grid, row, column).querySelector("svg.hg-symbol path")!.getAttribute("d");
    // Symbols in turn, by first appearance: a circle, then a square.
    expect(path(0, 2)).toMatch(/^M-4\.51 0a/);
    expect(path(1, 2)).toMatch(/^M-?[\d.]+ -?[\d.]+L/);
    expect(path(0, 2)).not.toBe(path(1, 2));
    expect(cellAt(grid, 0, 2).textContent).toBe("svc0");
    const missing = cellAt(grid, 4, 3).querySelector<SVGElement>("svg.hg-symbol")!;
    expect(missing.style.visibility).toBe("hidden");
    // Without text, the hidden text names the cell.
    expect(cellAt(grid, 1, 3).textContent).toBe("");
    expect(cellAt(grid, 1, 3).getAttribute("aria-label")).toBe("1");
  });

  it("read as their text, the shapes hidden", async () => {
    const model = createGridModel({
      data: rowView(services(3)),
      columns: [
        { field: "service", cell: symbolCell() },
        { field: "latency", cell: symbolCell({ text: false }) },
        { field: "id", cell: chipCell() },
      ],
    });
    mount(model);
    // Firefox gives the chip's span a node of its own, named by nothing.
    const tree = (await accessibilityTree("grid", []))
      .map((line) => line.trim())
      .filter((line) => line !== 'generic ""');
    const first = tree.indexOf('row "svc0 0 0"');
    // The symbol and the chip are not read: a symbol without text reads as its label.
    expect(tree.slice(first + 1, first + 6)).toEqual([
      'gridcell "svc0"',
      'StaticText "svc0"',
      'gridcell "0"',
      'gridcell "0"',
      'StaticText "0"',
    ]);
  });
});

describe("custom renderers", () => {
  it("create once per cell element, update as rows scroll by, and destroy with the grid", async () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const { counts, signals, renderer } = counting();
    const grid = mount(model, { cells: { service: renderer } });
    expect(cellsOf(grid, 2)[0]!.textContent).toBe("<svc0>");
    expect(cellsOf(grid, 2)[0]!.getAttribute("aria-label")).toBe("svc0");
    // Away from the top, as many rows are mounted wherever the grid is scrolled.
    model.scrollTo({ top: ROW * 100 });
    grid.render();
    const mounted = cellsOf(grid, 2).length;
    expect(counts.create).toBe(mounted);
    const updates = counts.update;
    model.scrollTo({ top: ROW * 300 });
    grid.render();
    expect(counts.create).toBe(mounted);
    expect(counts.update).toBe(updates + mounted);
    // Every update but each element's last was superseded.
    expect(signals.filter((signal) => !signal.aborted)).toHaveLength(mounted);
    grid.destroy();
    expect(counts.destroy).toBe(mounted);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(signals[0]!.reason).toMatchObject({ name: "AbortError" });
  });

  it("update as rows change while data streams, not as rows arrive past the view", () => {
    const data = services();
    const model = createGridModel({
      data: rowView(data),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const { counts, renderer } = counting({ fields: ["latency"] });
    const grid = mount(model, { cells: { service: renderer } });
    const { create, update } = counts;
    const mounted = cellsOf(grid, 2).length;
    // Rows past the view arrive.
    data.append({ id: Float64Array.of(1000), service: ["svc1000"], latency: Float64Array.of(1) });
    grid.render();
    expect(counts).toEqual({ create, update, destroy: 0 });
    // A row's value changes, then a field its renderer reads: that row's view alone draws again.
    data.set("service", 2, "renamed");
    grid.render();
    data.set("latency", 3, -1);
    grid.render();
    // A field it does not read.
    data.set("id", 4, -1);
    grid.render();
    expect(counts).toEqual({ create, update: update + 2, destroy: 0 });
    expect(cellAt(grid, 2, 2).textContent).toBe("<renamed>");
    // Rows dropped before the view move every row up: each cell shows another row.
    data.dropFirst(1);
    grid.render();
    expect(counts).toEqual({ create, update: update + 2 + mounted, destroy: 0 });
    expect(cellAt(grid, 0, 2).textContent).toBe("<svc1>");
  });

  it("update where a value was read again since, and as rows leave the view", () => {
    const data = services(3);
    const model = createGridModel({
      data: rowView(data, { filter: col("latency").lt(1000) }),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const { counts, contexts, renderer } = counting({ fields: ["latency"] });
    const grid = mount(model, { cells: { service: renderer } });
    for (const { row } of contexts) expect(row.setSize).toBe(3);
    const { update } = counts;
    // A listener of the page's reads the new value before the grid draws it.
    data.set("latency", 0, 99);
    expect(contexts[0]!.read("latency" as never)).toBe(99);
    grid.render();
    expect(counts.update).toBe(update + 1);
    expect(contexts.at(-1)!.row.setSize).toBe(3);
    data.set("latency", 2, 5000);
    grid.render();
    expect(contexts.slice(-2).map(({ row }) => row.setSize)).toEqual([2, 2]);
  });

  it("update as a sparkline's data changes where its summary stays", () => {
    const series = table({ id: [0, 0, 0, 0], x: [0, 1, 2, 3], y: [1, 9, 4, 5] });
    const cell = sparklineCell({ data: series, key: "id", x: "x", y: "y" });
    const { counts, renderer } = counting();
    const model = createGridModel({
      data: rowView(services(3)),
      columns: [{ field: "id" }, { id: "trend", cell }],
    });
    const grid = mount(model, { cells: { trend: renderer } });
    const { update } = counts;
    series.set("y", 2, 6);
    grid.render();
    expect(counts.update).toBe(update + 3);
  });

  it("keep their views as columns move, and destroy them as columns hide", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }, { field: "latency" }],
    });
    const { counts, renderer } = counting();
    const grid = mount(model, { cells: { service: renderer } });
    const views = counts.create;
    model.moveColumn("service", "id");
    grid.render();
    expect(counts).toMatchObject({ create: views, destroy: 0 });
    expect(cellAt(grid, 0, 1).textContent).toBe("<svc0>");
    model.setColumnVisible("service", false);
    grid.render();
    expect(counts.destroy).toBe(views);
    model.setColumnVisible("service", true);
    grid.render();
    expect(counts.create).toBe(views * 2);
  });

  it("draw a draw asked for by a renderer in the next frame, not inside the one drawing", async () => {
    const view = rowView(services());
    const model = createGridModel({ data: view, columns: [{ field: "id" }, { field: "service" }] });
    const seen: { id: unknown; text: string }[] = [];
    let armed = false;
    const grid = mount(model, {
      cells: {
        service: {
          create: (host) => ({
            update(cell) {
              seen.push({ id: cell.row.ref.id, text: cell.text });
              host.textContent = cell.text;
              if (armed && cell.rowIndex === 302) {
                armed = false;
                view.setQuery({ sort: [{ field: "id", order: "descending" }] });
                grid.render();
              }
            },
          }),
        },
      },
    });
    armed = true;
    model.scrollTo({ top: ROW * 300 });
    grid.render();
    await frame();
    await frame();
    // Every context's text is its own row's: ids are rows' identities, and service "svc<id>".
    expect(seen.length).toBeGreaterThan(cellsOf(grid, 2).length);
    expect(seen.filter(({ id, text }) => text !== `svc${id}`)).toEqual([]);
    expect(cellAt(grid, 300, 2).textContent).toBe("svc699");
  });

  it("draw nothing more once a renderer destroys the grid", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const counts = { create: 0, destroy: 0 };
    const signals: AbortSignal[] = [];
    let grid!: { destroy(): void; render(): void };
    let armed = false;
    grid = mount(model, {
      cells: {
        service: {
          create: () => {
            counts.create++;
            return {
              update(cell) {
                signals.push(cell.signal);
                if (armed && cell.rowIndex === 302) grid.destroy();
              },
              destroy() {
                counts.destroy++;
              },
            };
          },
        },
      },
    });
    armed = true;
    model.scrollTo({ top: ROW * 300 });
    grid.render();
    expect(counts.destroy).toBe(counts.create);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it("destroy the views of a renderer replaced, and leave others be", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const first = counting();
    const kept = counting();
    const grid = mount(model, { cells: { service: first.renderer, id: kept.renderer } });
    const views = first.counts.create;
    const second = counting();
    grid.update({ cells: { service: second.renderer, id: kept.renderer } });
    grid.render();
    expect(first.counts.destroy).toBe(views);
    expect(second.counts.create).toBe(views);
    expect(kept.counts).toMatchObject({ create: views, destroy: 0 });
    expect(cellAt(grid, 0, 2).querySelectorAll(".hg-host")).toHaveLength(1);
  });

  it("read the fields they name until superseded, and refuse others", () => {
    const data = services();
    const model = createGridModel({
      data: rowView(data),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const read: unknown[] = [];
    const contexts: GridCellContext[] = [];
    let error: unknown;
    const grid = mount(model, {
      cells: {
        service: {
          fields: ["latency"],
          create: () => ({
            update(cell) {
              contexts.push(cell);
              read.push(cell.read("latency"));
              try {
                cell.read("id");
              } catch (thrown) {
                error = thrown;
              }
            },
          }),
        },
      },
    });
    expect(read.slice(0, 5)).toEqual([0, 1, 2, 3, null]);
    expect(String(error)).toContain(
      'grid cells.service: read("id") reads a field the renderer does not name; give fields: ["latency", "id"]',
    );
    data.set("service", 0, "renamed");
    grid.render();
    expect(() => contexts[0]!.read("latency")).toThrow(
      'grid cells.service: read("latency") after its update was superseded; check cell.signal before reading',
    );
  });

  it("report a throwing view once, its cell writing its text until it leaves the column", async () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    let created = 0;
    let updates = 0;
    let grid!: { render(): void; root: HTMLElement };
    const errors = await reported(async () => {
      grid = mount(model, {
        cells: {
          service: {
            create(host) {
              // The first view made fails at every update.
              const broken = created++ === 0;
              return {
                update(cell) {
                  updates++;
                  if (broken) throw new Error("no draw");
                  host.textContent = `<${cell.text}>`;
                },
              };
            },
          },
        },
      });
      for (const top of [ROW * 50, 0, ROW * 120]) {
        model.scrollTo({ top });
        grid.render();
      }
    });
    expect(errors.map(String)).toEqual(["Error: no draw"]);
    // The others went on drawing as their cells showed other rows; the one that failed writes text.
    expect(updates).toBeGreaterThan(cellsOf(grid, 2).length * 3);
    const failed = cellsOf(grid, 2).filter((cell) => !cell.textContent?.startsWith("<"));
    expect(failed).toHaveLength(1);
    expect(failed[0]!.textContent).toMatch(/^svc\d+$/);
    expect(failed[0]!.querySelector<HTMLElement>(".hg-host")!.hidden).toBe(true);
  });

  it("report a create that throws, and draw the rest", async () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    let created = 0;
    let grid!: { root: HTMLElement };
    const errors = await reported(() => {
      grid = mount(model, {
        cells: {
          service: {
            create(host) {
              if (created++ === 0) throw new Error("no view");
              return {
                update(cell) {
                  host.textContent = `<${cell.text}>`;
                },
              };
            },
          },
        },
      });
    });
    expect(errors.map(String)).toEqual(["Error: no view"]);
    const texts = cellsOf(grid, 2).map((cell) => cell.textContent);
    expect(texts.filter((text) => !text?.startsWith("<"))).toHaveLength(1);
  });

  it("refuse a column the grid lacks, and what is not a renderer", () => {
    const model = createGridModel({ data: rowView(services()), columns: [{ field: "id" }] });
    expect(() => mount(model, { cells: { opne: counting().renderer } })).toThrow(
      'createGrid cells.opne: no column "opne"; the columns are "id"',
    );
    expect(() => mount(model, { cells: { id: {} as never } })).toThrow(
      "createGrid cells.id: expected a renderer, { create(host) }",
    );
    expect(() =>
      mount(model, { cells: { id: { ...counting().renderer, interaction: "button" } as never } }),
    ).toThrow(
      'createGrid cells.id.interaction: expected "text", "control", or "composite"; received "button"',
    );
    // A refused update changes nothing.
    const { counts, renderer } = counting();
    const grid = mount(model, { cells: { id: renderer } });
    expect(() => grid.update({ cells: { di: renderer } })).toThrow(
      'grid.update cells.di: no column "di"; the columns are "id"',
    );
    grid.render();
    expect(counts.destroy).toBe(0);
  });
});

describe("control and composite cells", () => {
  const buttons = (count: number, interaction: "control" | "composite", tag = "button") => {
    const pressed: string[] = [];
    const renderer: GridCellRenderer = {
      interaction,
      create(host) {
        const made = Array.from({ length: count }, (_, i) => {
          const button = host.ownerDocument.createElement(tag);
          if (tag === "input") (button as HTMLInputElement).type = "button";
          button.addEventListener("click", () => pressed.push(`${button.dataset.row}:${i}`));
          host.append(button);
          return button;
        });
        return {
          update(cell) {
            made.forEach((button, i) => {
              button.textContent = `${cell.text} ${i}`;
              button.dataset.row = String(cell.rowIndex);
            });
          },
        };
      },
    };
    return { pressed, renderer };
  };

  function mounted(count: number, interaction: "control" | "composite") {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }, { field: "latency" }],
    });
    const { pressed, renderer } = buttons(count, interaction);
    const grid = mount(model, { cells: { service: renderer } });
    const events: string[] = [];
    grid.on("cellClick", () => events.push("cellClick"));
    grid.on("rowClick", () => events.push("rowClick"));
    return { model, grid, pressed, events };
  }

  it("give a control cell's focus to its control, whose Enter and Space are its own", async () => {
    const { model, grid, pressed, events } = mounted(1, "control");
    const button = (row: number) => cellAt(grid, row, 2).querySelector("button")!;
    // Out of the tab order but where the focus is.
    expect(
      [...cellsOf(grid, 2)].map((cell) => cell.querySelector("button")!.tabIndex),
    ).not.toContain(0);
    grid.focusCell(1, "service");
    expect(document.activeElement).toBe(button(1));
    expect(button(1).tabIndex).toBe(0);
    await userEvent.keyboard("{Enter} ");
    expect(pressed).toEqual(["1:0", "1:0"]);
    expect(events).toEqual([]);
    expect(model.selectedCount).toBe(0);
    // Arrows stay the grid's.
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(button(2));
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(cellAt(grid, 2, 3));
    // A press is the control's, and focuses its cell.
    await userEvent.click(button(5));
    expect(pressed.at(-1)).toBe("5:0");
    expect(events).toEqual([]);
    expect(model.focus).toMatchObject({ rowIndex: 5, column: "service" });
  });

  it("move into a composite cell with Enter or F2, and back with Escape", async () => {
    const { model, grid, pressed, events } = mounted(2, "composite");
    const controls = (row: number) => [...cellAt(grid, row, 2).querySelectorAll("button")];
    grid.focusCell(1, "service");
    // The cell holds the focus, its controls out of the tab order.
    expect(document.activeElement).toBe(cellAt(grid, 1, 2));
    expect(controls(1).map((button) => button.tabIndex)).toEqual([-1, -1]);
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(controls(1)[0]);
    // Inside, the keys are the controls': arrows move nothing of the grid's.
    await userEvent.keyboard("{ArrowDown} ");
    expect(model.focus).toMatchObject({ rowIndex: 1, column: "service" });
    expect(pressed).toEqual(["1:0"]);
    expect(events).toEqual([]);
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(cellAt(grid, 1, 2));
    await userEvent.keyboard("{ArrowDown}{F2}");
    expect(document.activeElement).toBe(controls(2)[0]);
    // An Escape a control takes for itself stays its own.
    controls(2)[0]!.addEventListener("keydown", (event) => {
      if (event.key === "Escape") event.preventDefault();
    });
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(controls(2)[0]);
  });

  it.each(["button", "input"])(
    "keep the focus of a %s pressed as its element is given another row",
    async (tag) => {
      const view = rowView(services(), { filter: ["<", ["field", "id"], 1] });
      const model = createGridModel({
        data: view,
        columns: [{ field: "id" }, { field: "service" }],
      });
      const grid = mount(model, { cells: { service: buttons(1, "composite", tag).renderer } });
      grid.focusCell(0, "service");
      await userEvent.keyboard("{Enter}");
      const button = document.activeElement as HTMLElement;
      let blurs = 0;
      button.addEventListener("blur", () => blurs++);
      const text = button.textContent;
      view.setQuery({ filter: ["==", ["field", "id"], 5] });
      grid.render();
      expect(button.textContent).not.toBe(text);
      expect([document.activeElement, blurs]).toEqual([button, 0]);
    },
  );

  it("keep an editor open, half typed, as its column and others are pinned, moved, and unpinned", async () => {
    const renderer: GridCellRenderer = {
      interaction: "composite",
      create(host) {
        const input = host.ownerDocument.createElement("input");
        host.append(input);
        return {
          update({ text }) {
            if (!input.value) input.value = text;
          },
        };
      },
    };
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }, { field: "latency" }],
    });
    const grid = mount(model, { cells: { service: renderer } });
    grid.focusCell(2, "service");
    await userEvent.keyboard("{Enter}half");
    const input = document.activeElement as HTMLInputElement;
    const typed = input.value;
    expect(typed).toContain("half");
    let blurs = 0;
    input.addEventListener("blur", () => blurs++);
    const row = grid.root.querySelector('.hg-body [aria-rowindex="4"]')!;
    const lefts = () =>
      [...row.querySelectorAll("[role=gridcell]")].map((cell) =>
        Math.round(cell.getBoundingClientRect().left - row.getBoundingClientRect().left),
      );
    const width = model.viewportWidth;
    const changes: [() => void, number[]][] = [
      [() => model.pinColumn("service", "left"), [0, 120, 240]],
      [() => model.pinColumn("id", "left"), [0, 120, 240]],
      [() => model.moveColumn("service", "id"), [0, 120, 240]],
      [() => model.pinColumn("service", "right"), [0, 120, width - 120]],
      [() => model.pinColumn("service", null), [0, 120, 240]],
    ];
    for (const [change, placed] of changes) {
      change();
      grid.render();
      expect(lefts()).toEqual(placed);
      expect([document.activeElement === input, input.value, blurs]).toEqual([true, typed, 0]);
    }
  });

  it("leave the grid with Tab from inside a composite cell, as from the cell", async () => {
    const { grid } = mounted(2, "composite");
    // An input: WebKit leaves buttons out of the Tab order.
    const after = document.createElement("input");
    document.body.append(after);
    try {
      grid.focusCell(1, "service");
      await userEvent.keyboard("{Enter}");
      await userEvent.keyboard("{Tab}");
      expect(document.activeElement).toBe(after);
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      expect(document.activeElement).toBe(cellAt(grid, 1, 2));
    } finally {
      after.remove();
    }
  });

  it("leave a control cell's focus on the cell while its control is disabled", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const grid = mount(model, {
      cells: {
        service: {
          interaction: "control",
          create(host) {
            const button = host.ownerDocument.createElement("button");
            host.append(button);
            return {
              update(cell) {
                button.textContent = cell.text;
                button.disabled = cell.rowIndex === 1;
              },
            };
          },
        },
      },
    });
    grid.focusCell(1, "service");
    expect(document.activeElement).toBe(cellAt(grid, 1, 2));
    expect(cellAt(grid, 1, 2).tabIndex).toBe(0);
    grid.focusCell(2, "service");
    expect(document.activeElement).toBe(cellAt(grid, 2, 2).querySelector("button"));
  });

  it("pass over hidden inputs and controls hidden by CSS for a cell's focus", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const grid = mount(model, {
      cells: {
        service: {
          interaction: "control",
          create(host) {
            const document = host.ownerDocument;
            const hidden = document.createElement("input");
            hidden.type = "hidden";
            const undrawn = document.createElement("button");
            undrawn.style.display = "none";
            const unseen = document.createElement("button");
            unseen.style.visibility = "hidden";
            const button = document.createElement("button");
            button.className = "shown";
            host.append(hidden, undrawn, unseen, button);
            return {
              update(cell) {
                button.textContent = cell.text;
              },
            };
          },
        },
      },
    });
    grid.focusCell(1, "service");
    expect(document.activeElement).toBe(cellAt(grid, 1, 2).querySelector(".shown"));
  });

  it("read their controls, not the cell's text", async () => {
    const model = createGridModel({
      data: rowView(services(2)),
      columns: [{ field: "service" }, { field: "id" }],
    });
    mount(model, { cells: { service: buttons(1, "control").renderer } });
    const tree = (await accessibilityTree("grid", [])).map((line) => line.trim());
    const first = tree.indexOf('row "svc0 0 0"');
    expect(tree.slice(first + 1, first + 4)).toEqual([
      'gridcell "svc0 0"',
      'generic ""',
      'button "svc0 0"',
    ]);
  });
});

describe("framework cells", () => {
  /** A framework of `model`'s cells that draws their text when told, as a fake adapter would. */
  function framework<S extends Schema>(_model: GridModel<S>) {
    const draws: {
      cells: readonly FrameworkCell<S>[];
      released: readonly HTMLElement[];
      frame: boolean;
    }[] = [];
    const commit = (cells: readonly FrameworkCell<S>[]) => {
      for (const cell of cells) {
        cell.host.textContent = `[${cell.context.text}]`;
        cell.drawn();
      }
    };
    return {
      draws,
      commit,
      cells: {
        draw(cells: readonly FrameworkCell<S>[], released: readonly HTMLElement[], frame: boolean) {
          draws.push({ cells, released, frame });
        },
      },
    };
  }

  it("hand cells over on the first draw, each showing its text until drawn", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const fake = framework(model);
    const grid = mount(model, { cells: { service: { framework: fake.cells } } });
    expect(fake.draws).toHaveLength(1);
    const [first] = fake.draws;
    expect(first!.frame).toBe(false);
    expect(first!.cells).toHaveLength(cellsOf(grid, 2).length);
    const cell = cellAt(grid, 0, 2);
    expect(cell.textContent).toBe("svc0");
    expect(cell.querySelector<HTMLElement>(".hg-host")!.hidden).toBe(true);
    fake.commit(first!.cells);
    expect(cell.textContent).toBe("[svc0]");
    expect(cell.getAttribute("aria-label")).toBe("svc0");
  });

  it("hand later cells over in the grid's frame, and ignore what is drawn late", async () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const fake = framework(model);
    const grid = mount(model, { cells: { service: { framework: fake.cells } } });
    fake.commit(fake.draws[0]!.cells);
    // A draw from code waits for the frame.
    model.scrollTo({ top: ROW * 200 });
    grid.render();
    expect(fake.draws).toHaveLength(1);
    await until(() => fake.draws.length === 2);
    const second = fake.draws[1]!;
    expect(second.frame).toBe(true);
    const shown = cellsOf(grid, 2);
    expect(second.cells).toHaveLength(shown.length);
    const handedTo = (draw: (typeof fake.draws)[number], cell: HTMLElement) =>
      draw.cells.find((one) => cell.contains(one.host))!;
    // Each cell shows its own row's text until drawn, never the row it showed.
    expect(shown[0]!.querySelector<HTMLElement>(".hg-host")!.hidden).toBe(true);
    expect(shown[0]!.innerText).toBe(handedTo(second, shown[0]!).context.text);
    // Scrolled again before the framework drew: the earlier acknowledgements are stale.
    model.scrollTo({ top: ROW * 400 });
    await until(() => fake.draws.length === 3);
    fake.commit(second.cells);
    expect(shown[0]!.querySelector<HTMLElement>(".hg-host")!.hidden).toBe(true);
    fake.commit(fake.draws[2]!.cells);
    expect(shown[0]!.innerText).toBe(`[${handedTo(fake.draws[2]!, shown[0]!).context.text}]`);
  });

  it("hand a framework its hosts to let go of when the grid is destroyed", () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const fake = framework(model);
    const grid = mount(model, { cells: { service: { framework: fake.cells } } });
    const hosts = fake.draws[0]!.cells.map((cell) => cell.host);
    // Updates handed but not drawn when the grid goes are dropped.
    model.scrollTo({ top: ROW * 300 });
    grid.render();
    grid.destroy();
    const last = fake.draws.at(-1)!;
    expect(last.cells).toEqual([]);
    // Every host goes, those whose first update was still to be handed too.
    expect(hosts.every((host) => last.released.includes(host))).toBe(true);
    expect(new Set(last.released).size).toBe(last.released.length);
  });

  it("let go of the grid and model though a framework keeps its cells", async () => {
    const kept: FrameworkCell[] = [];
    const refs = await (async () => {
      const data = services();
      const model = createGridModel({
        data: rowView(data),
        columns: [{ field: "id" }, { field: "service" }],
      });
      const grid = createGrid(place(), {
        model,
        ariaLabel: "Cells",
        cells: {
          service: {
            fields: ["latency"],
            framework: { draw: (cells) => void kept.push(...cells) },
          },
        },
      });
      grid.destroy();
      model.dispose();
      return { grid: new WeakRef(grid), model: new WeakRef(model), data: new WeakRef(data) };
    })();
    expect(kept.length).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) {
      await frame();
      await collectGarbage();
    }
    expect([refs.grid.deref(), refs.model.deref(), refs.data.deref()]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // Acknowledging after the grid went does nothing.
    kept[0]!.drawn();
  });

  it("keep one tab stop as a framework draws a focused control cell's row again", async () => {
    const data = services();
    const model = createGridModel({
      data: rowView(data),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const draws: FrameworkCell[][] = [];
    // Each commit replaces the cell's button, as a framework remounting it would.
    const commit = (cells: readonly FrameworkCell[]) => {
      for (const cell of cells) {
        const button = document.createElement("button");
        button.textContent = cell.context.text;
        cell.host.replaceChildren(button);
        cell.drawn();
      }
    };
    const grid = mount(model, {
      cells: {
        service: {
          interaction: "control",
          framework: { draw: (cells) => void draws.push([...cells]) },
        },
      },
    });
    commit(draws[0]!);
    grid.focusCell(1, "service");
    expect(document.activeElement?.textContent).toBe("svc1");
    // The table changes: every row's cells are handed again, drawn in the next frame.
    data.set("service", 1, "renamed");
    grid.render();
    await until(() => draws.length === 2);
    commit(draws[1]!);
    expect(document.activeElement?.textContent).toBe("renamed");
    const tabbable = [...grid.root.querySelectorAll<HTMLElement>(".hg-body button")].filter(
      (button) => button.tabIndex === 0,
    );
    expect(tabbable).toHaveLength(1);
  });

  it("move a focused control cell's focus into its control once drawn", async () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const draws: FrameworkCell[][] = [];
    const grid = mount(model, {
      cells: {
        service: {
          interaction: "control",
          framework: { draw: (cells) => void draws.push([...cells]) },
        },
      },
    });
    grid.focusCell(0, "service");
    const cell = cellAt(grid, 0, 2);
    expect(document.activeElement).toBe(cell);
    const handed = draws
      .flat()
      .filter((one) => one.context.rowIndex === 0)
      .at(-1)!;
    const button = document.createElement("button");
    button.textContent = "Open";
    handed.host.append(button);
    handed.drawn();
    expect(document.activeElement).toBe(button);
    expect([button.tabIndex, cell.tabIndex]).toEqual([0, -1]);
  });

  it("report a throwing framework draw, and keep drawing the grid", async () => {
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    let grid!: { root: HTMLElement; destroy(): void };
    const released: number[] = [];
    const errors = await reported(() => {
      grid = mount(model, {
        cells: {
          service: {
            framework: {
              draw(_cells, gone) {
                released.push(gone.length);
                throw new Error("no commit");
              },
            },
          },
        },
      });
      expect(cellAt(grid, 0, 2).textContent).toBe("svc0");
      expect(cellAt(grid, 0, 1).textContent).toBe("0");
      // Letting go of hosts is a draw too: its error is reported, and the grid goes all the same.
      grid.destroy();
    });
    expect(errors.map(String)).toEqual(["Error: no commit", "Error: no commit"]);
    // The first draw lets go of nothing; the last, of every host.
    expect(released[0]).toBe(0);
    expect(released[1]).toBeGreaterThan(0);
    expect(grid.root.isConnected).toBe(false);
  });
});

describe("columns without fields", () => {
  const data = () =>
    table({
      id: Float64Array.from({ length: 50 }, (_, i) => i),
      service: category(Array.from({ length: 50 }, (_, i) => `svc${i}`)),
    });

  it("draw their text without a renderer: made so, set so, or left without one", () => {
    const model = createGridModel({
      data: rowView(data()),
      columns: [{ field: "id" }, { id: "open", text: ["Open ", { field: "service" }] }],
    });
    const grid = mount(model);
    expect(cellAt(grid, 3, 2).textContent).toBe("Open svc3");
    model.setColumns([{ field: "id" }, { id: "go", text: ["Go to ", { field: "id" }] }]);
    grid.render();
    expect(cellAt(grid, 3, 2).textContent).toBe("Go to 3");
    grid.update({ cells: { go: counting().renderer } });
    grid.render();
    expect(cellAt(grid, 3, 2).textContent).toBe("<Go to 3>");
    grid.update({ cells: undefined });
    grid.render();
    expect(cellAt(grid, 3, 2).textContent).toBe("Go to 3");
    expect(cellAt(grid, 3, 2).querySelector(".hg-host")).toBeNull();
  });
});

describe("pivot grids", () => {
  it("refuse custom renderers, on create and on update", () => {
    const t = table({
      region: category(["r0", "r1"]),
      service: category(["s0", "s1"]),
    });
    const model = createPivotGridModel({
      data: pivotRows(rowView(t), { rows: "region", pivot: "service", ops: { n: count() } }),
    });
    models.push(model);
    const refusal =
      "cells: pivot grids take no custom renderers (their rows are combinations, not records); drop cells";
    expect(() =>
      createPivotGrid(place(), { model, cells: { region: counting().renderer } } as never),
    ).toThrow(`createPivotGrid ${refusal}`);
    const grid = createPivotGrid(place(), { model, ariaLabel: "Pivot" });
    grids.push(grid);
    expect(() => grid.update({ cells: { region: counting().renderer } } as never)).toThrow(
      `grid.update ${refusal}`,
    );
  });
});

describe("remote grids", () => {
  const HOSTS = ["web", "api", "db"];

  /** `rows` rows computed from their place; answers keep weak references to their columns. */
  function synthetic(rows: number) {
    const requests: RowsRequest[] = [];
    const answered: WeakRef<object>[] = [];
    const source: GridSource = {
      schema: {
        source: "synthetic",
        version: "1",
        fields: { id: "number", v: "number", host: "category" },
        key: "id",
      },
      rows: (request) => {
        requests.push(request);
        const length = Math.max(0, Math.min(request.limit, rows - request.offset));
        const id = Float64Array.from({ length }, (_, i) => request.offset + i);
        const columns = {
          id,
          v: id.map((x) => (x * 7919) % 1000),
          host: { codes: Int32Array.from(id, (x) => x % 3), dictionary: HOSTS },
        };
        answered.push(new WeakRef(columns.v));
        return Promise.resolve<RowsWindow>({
          kind: "rows",
          revision: request.revision,
          snapshot: request.snapshot ?? "s",
          parent: request.parent,
          offset: request.offset,
          length,
          total: rows,
          columns: Object.fromEntries(
            Object.entries(columns).filter(([field]) => request.fields.includes(field)),
          ),
        });
      },
    };
    return { source, requests, answered };
  }

  function remote(
    source: GridSource,
    options: {
      columns: object[];
      fields?: object;
      cells?: object;
      blockSize?: number;
      cachedBlocks?: number;
    },
    kept = true,
  ) {
    const { cells, ...settings } = options;
    const model = createRemoteGridModel({
      source,
      ...settings,
    } as never) as unknown as RemoteGridModel;
    const grid = createRemoteGrid(place(), {
      model,
      ariaLabel: "Requests",
      ...(cells && { cells }),
    } as never);
    if (kept) {
      grids.push(grid);
      models.push(model);
    }
    return { model, grid };
  }

  it("link cells from the fields their links read, asking for them", async () => {
    const { source, requests } = synthetic(1000);
    const { grid } = remote(source, {
      columns: [{ field: "v" }],
      fields: { v: { link: { url: ["/hosts/", { field: "host" }, "/", { value: true }] } } },
    });
    await until(() => cellAt(grid, 1, 1)?.querySelector("a[href]") !== null);
    expect(requests[0]!.fields).toEqual(expect.arrayContaining(["host", "v"]));
    expect(cellAt(grid, 1, 1).querySelector("a")!.getAttribute("href")).toBe("/hosts/api/919");
  });

  it("ask for renderers' and texts' fields, and read them in renderers", async () => {
    const { source, requests } = synthetic(1000);
    const read: unknown[] = [];
    const { grid } = remote(source, {
      columns: [{ field: "id" }, { id: "open", text: ["Open ", { field: "v" }] }],
      cells: {
        open: {
          fields: ["host"],
          create: (host: HTMLElement) => ({
            update(cell: GridCellContext) {
              read.push(cell.read("host"));
              host.textContent = cell.text;
            },
          }),
        },
      },
    });
    await until(() => cellAt(grid, 1, 2)?.textContent === "Open 919");
    expect(requests[0]!.fields).toEqual(expect.arrayContaining(["host", "id", "v"]));
    expect(read.slice(0, 3)).toEqual(["web", "api", "db"]);
  });

  it("read the digits a source sent beside its doubles in renderers, and none in local grids", async () => {
    const { source } = synthetic(1000);
    const digits: Pick<GridSource, "rows"> = {
      async rows(request, signal) {
        const answer = await source.rows(request, signal);
        const v = answer.columns.v as Float64Array | undefined;
        // Digits longer than a double's: 0's are its own.
        const exact = (x: number) => (x === 0 ? "0" : `${x}.000000000000000001`);
        return v ? { ...answer, digits: { v: Array.from(v, exact) } } : answer;
      },
    };
    const read: unknown[] = [];
    const { grid } = remote(
      { ...source, ...digits },
      {
        columns: [{ field: "id" }, { field: "v" }],
        cells: {
          v: {
            fields: ["v", "host"],
            create: (host: HTMLElement) => ({
              update(cell: GridCellContext) {
                read.push([
                  cell.read("v"),
                  cell.readDigits("v"),
                  cell.readDigits("host"),
                  cell.digits,
                ]);
                host.textContent = cell.text;
              },
            }),
          },
        },
      },
    );
    await until(() => read.length >= 2);
    expect(read[1]).toEqual([919, "919.000000000000000001", undefined, "919.000000000000000001"]);
    expect(cellAt(grid, 1, 2).textContent).toBe("919");
    // A field the renderer does not name is refused, by the reader's name.
    const local: unknown[] = [];
    const model = createGridModel({
      data: rowView(services()),
      columns: [{ field: "id" }, { field: "service" }],
    });
    const reading: GridCellRenderer = {
      fields: ["latency"],
      create: () => ({
        update(cell) {
          local.push(cell.readDigits("latency"));
          try {
            cell.readDigits("id");
          } catch (error) {
            local.push((error as Error).message);
          }
        },
      }),
    };
    mount(model, { cells: { service: reading } });
    expect(local[0]).toBeUndefined();
    expect(local[1]).toMatch(/readDigits\("id"\) reads a field the renderer does not name/);
  });

  it("refuse bars without both ends", () => {
    const { source } = synthetic(10);
    expect(() => remote(source, { columns: [{ field: "v", cell: barCell() }] })).toThrow(
      "remote grid columns[0].cell: a bar's ends come from every row, which a remote grid does not hold; give domain, or fields.v min and max",
    );
  });

  it("match rows by their refs' scope and id: kept as blocks reload, new after a query", async () => {
    const memory = memorySource(
      table({
        id: Float64Array.from({ length: 2000 }, (_, i) => i),
        v: Float64Array.from({ length: 2000 }, (_, i) => (i * 7919) % 1000),
      }),
      { key: "id" },
    );
    const { contexts, renderer } = counting();
    const { model, grid } = remote(memory, {
      columns: [{ field: "id" }, { field: "v" }],
      cells: { v: renderer },
      blockSize: 50,
      cachedBlocks: 1,
    });
    const first = () =>
      contexts.findLast((context) => context.text === "0" && context.rowIndex === 0);
    await until(() => first() !== undefined);
    const before = first()!.row.ref;
    // Each context's ref is its own: a scope and an id, no more.
    expect(Object.keys(before)).toEqual(["scope", "id"]);
    // Its second block too: the cache drops a block only once two are out of
    // view, so with the second still loading the first would stay.
    await until(() => model.row(50).kind === "row");
    // Far away and back: the first block was evicted and loaded again, its rows the same rows.
    model.scrollTo({ top: ROW * 1500 });
    // The first block goes once the new window's blocks have loaded, which
    // may be after row 1500's own block.
    await until(() => model.row(1500).kind === "row" && model.row(0).kind === "placeholder");
    const seen = contexts.length;
    model.scrollTo({ top: 0 });
    await until(
      () => contexts.length > seen && model.row(0).kind === "row" && first() !== contexts[0],
    );
    const again = first()!.row.ref;
    expect([again.scope, again.id]).toEqual([before.scope, before.id]);
    // Another query's rows are other rows, though their ids are the same.
    model.setQuery({ sort: [{ field: "v", order: "descending" }] });
    await until(() => contexts.at(-1)!.row.ref.scope !== before.scope);
    grid.render();
    expect(cellAt(grid, 0, 2).textContent).toBe("<999>");
  });

  it("let go of every block, and of the grid and model, though renderers keep their contexts", async () => {
    const { source, answered } = synthetic(100_000);
    const kept: GridCellContext[] = [];
    const renderer = {
      create: (host: HTMLElement) => ({
        update(cell: GridCellContext) {
          kept.push(cell);
          host.textContent = cell.text;
        },
      }),
    };
    const settings = { columns: [{ field: "id" }, { field: "v" }], blockSize: 50, cachedBlocks: 2 };
    // A disposed model a test (or a framework's state) still holds lets go of its blocks.
    const held = remote(source, { ...settings, cells: { v: renderer } });
    await until(() => kept.length > 0);
    held.grid.destroy();
    held.model.dispose();
    const refs = await (async () => {
      const { model, grid } = remote(source, { ...settings, cells: { v: renderer } }, false);
      await until(
        () => model.row(0).kind === "row" && kept.at(-1)!.row.ref.scope !== kept[0]!.row.ref.scope,
      );
      // A new query, then far away: the first query's blocks go, and the first blocks are evicted.
      model.setQuery({ sort: [{ field: "v", order: "descending" }] });
      await until(() => model.row(0).kind === "row");
      for (const top of [ROW * 20_000, ROW * 60_000]) {
        model.scrollTo({ top });
        await until(() => model.row(Math.floor(top / ROW)).kind === "row");
      }
      grid.destroy();
      model.dispose();
      return { grid: new WeakRef(grid), model: new WeakRef(model) };
    })();
    expect(kept.length).toBeGreaterThan(0);
    // Read only after collecting: `deref` keeps what it returns until the page's task ends.
    for (let i = 0; i < 3; i++) {
      await frame();
      await collectGarbage();
    }
    expect(answered.filter((ref) => ref.deref() !== undefined)).toEqual([]);
    expect([refs.grid.deref(), refs.model.deref()]).toEqual([undefined, undefined]);
    expect(kept.at(-1)!.text).not.toBe("");
  });
});

describe("contexts kept", () => {
  it("hold no table of a linked column once the grid and model go", async () => {
    const kept: GridCellContext[] = [];
    const table = await (async () => {
      const data = services();
      const view = rowView(data);
      const model = createGridModel({
        data: view,
        columns: [{ field: "id" }, { field: "service" }],
        fields: { service: { link: { url: ["/s/", { value: true }] } } },
      });
      const grid = createGrid(place(), {
        model,
        ariaLabel: "Cells",
        cells: {
          id: {
            fields: ["latency"],
            create: () => ({
              update(cell) {
                kept.push(cell);
              },
            }),
          },
        },
      });
      grid.destroy();
      model.dispose();
      view.dispose();
      return new WeakRef(data);
    })();
    expect(kept.length).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) {
      await frame();
      await collectGarbage();
    }
    expect(table.deref()).toBeUndefined();
    expect(Object.keys(kept[0]!.column).sort()).toEqual([
      "align",
      "field",
      "headings",
      "id",
      "kind",
      "pinned",
      "title",
      "width",
      "x",
    ]);
  });
});
