// Grids in pages written right to left (`dir="rtl"`): their columns stand,
// scroll, and answer keys and drags as in any other page, and each cell's
// text reads in its own direction.

import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { count, sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { groupRows } from "../../src/data/groups.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { rowTotals } from "../../src/data/totals.ts";
import { createGrid, type Grid } from "../../src/dom/grid.ts";
import { createGridModel } from "../../src/grid/model.ts";
import { frames } from "./frames.ts";
import { pageOrigin, realMouse } from "./helpers.ts";

const viewport = { width: window.innerWidth, height: window.innerHeight };
beforeAll(() => page.viewport(800, 600));
afterAll(() => page.viewport(viewport.width, viewport.height));

const undo: (() => void)[] = [];
afterEach(() => {
  for (const each of undo.splice(0).reverse()) each();
});

function hostIn(dir: "ltr" | "rtl", size: string): HTMLElement {
  const host = document.createElement("div");
  host.style.cssText = size;
  const part = document.createElement("div");
  part.dir = dir;
  part.append(host);
  document.body.append(part);
  undo.push(() => part.remove());
  return host;
}

type Placed = Pick<Grid["model"], "columnLayout" | "focus">;

/** Where every cell drawn stands in the grid, its columns as they are, and how far it scrolled. */
const placed = ({ root, model }: Pick<Grid, "root"> & { model: Placed }) => {
  const { left, top } = root.getBoundingClientRect();
  const cells = root.querySelectorAll("[role=gridcell],.hg-header [role=row]>*,.hg-resize");
  return {
    columns: model.columnLayout.map(({ id, width }) => `${id} ${width}`),
    focus: model.focus?.column,
    scrolled: root.querySelector(".hg-scroller")!.scrollLeft,
    cells: [...cells].map((cell) => {
      const box = cell.getBoundingClientRect();
      return [box.left - left, box.top - top, box.width];
    }),
  };
};

/** What a grid wider than its host shows as it is scrolled, moved through by keys, and dragged. */
async function play(dir: "ltr" | "rtl") {
  const host = hostIn(dir, "width:500px;height:250px");
  const rows = Float64Array.from({ length: 50 }, (_, i) => i);
  const data = table({ a: rows, b: rows, c: rows, d: rows, e: rows, f: rows, g: rows });
  const view = rowView(data);
  const model = createGridModel({
    data: view,
    totals: rowTotals(view, { ops: { d: sum("d") } }),
    columns: [
      { field: "a", pin: "left", width: 80 },
      { field: "b", heading: "Both" },
      { field: "c", heading: "Both" },
      { field: "d", aggregate: "d" },
      { field: "e" },
      { field: "f" },
      { field: "g", pin: "right", width: 90 },
    ],
  });
  const grid = createGrid(host, { model, ariaLabel: "Letters" });
  undo.push(() => grid.destroy());
  const header = (field: string) =>
    [...grid.root.querySelectorAll(".hg-head")].find(
      (cell) => cell.querySelector(".hg-title")!.textContent === field,
    )!;
  /** Drags from `x` pixels past the left of an element, `by` pixels. */
  const drag = async (element: Element, x: number, by: number) => {
    const from = pageOrigin(element);
    const y = from.y + 10;
    await realMouse({ type: "move", x: from.x + x, y });
    await realMouse({ type: "press", x: from.x + x, y });
    for (const part of [0.5, 1]) await realMouse({ type: "move", x: from.x + x + by * part, y });
    await realMouse({ type: "release", x: from.x + x + by, y });
  };
  const seen: Record<string, ReturnType<typeof placed>> = {};
  const see = async (step: string) => {
    await frames();
    seen[step] = placed(grid);
  };
  await see("drawn");
  grid.focusCell(0, "e");
  await see("scrolled to a column");
  await userEvent.keyboard("{ArrowRight}");
  await see("moved right by a key");
  await userEvent.keyboard("{Home}{ArrowRight}");
  await see("moved right from the first column");
  await drag(header("b").querySelector(".hg-resize")!, 2, 40);
  await see("widened a column");
  await drag(header("g").querySelector(".hg-resize")!, 2, -30);
  await see("widened a column pinned right");
  await drag(header("b"), 60, 180);
  await see("moved a column right");
  await userEvent.click(header("a"), { button: "right" });
  const menu = grid.root.querySelector(".hg-menu")!.getBoundingClientRect();
  return { seen, menu: menu.left - grid.root.getBoundingClientRect().left };
}

it("stands, scrolls, and follows keys and drags as in a page written left to right", async () => {
  const expected = await play("ltr");
  for (const each of undo.splice(0).reverse()) each();
  const { seen, menu } = await play("rtl");
  expect(seen).toEqual(expected.seen);
  expect(menu).toBe(expected.menu);
  // The steps did what they are named for.
  expect(seen["scrolled to a column"]!.scrolled).toBeGreaterThan(0);
  expect(seen["moved right by a key"]!.focus).toBe("f");
  expect(seen["moved a column right"]!.columns).toEqual([
    "a 80",
    "c 120",
    "b 160",
    "d 120",
    "e 120",
    "f 120",
    "g 120",
  ]);
});

it("reads each cell's text in its own direction, at the right", async () => {
  // Text, and two of its characters, the first painted left of the second.
  const cases = [
    ["مرحبا!", "!", "م"],
    ["שלום (א)?", "?", "ש"],
    ["Hello, world!", "d", "!"],
    ["C++", "C", "+"],
    ["-5.5", "-", "5"],
    ["2024-01-02 10:30", "2", ":"],
  ] as const;
  // Inside a shadow root, whose grid takes the direction of the page around it.
  const inside = document.createElement("div");
  inside.style.cssText = "width:100%;height:100%";
  hostIn("rtl", "width:720px;height:300px").attachShadow({ mode: "open" }).append(inside);
  const data = table({
    text: category(cases.map(([text]) => text)),
    group: category(cases.map(() => "iPhone!")),
    change: Float64Array.from(cases, (_, i) => -1 - i),
  });
  const view = rowView(data);
  const model = createGridModel({
    data: view,
    groups: groupRows(view, { by: ["group"], ops: { n: count() } }),
    columns: [
      { field: "group", width: 160 },
      { field: "text", title: "القيمة!", width: 200 },
      { id: "drawn", width: 200 },
      { field: "change", title: "التغير!", pin: "right" },
    ],
    locale: "en-US",
  });
  model.expandAll();
  // A renderer's plain text reads as a cell's own does.
  const grid = createGrid(inside, {
    model,
    ariaLabel: "Texts",
    cells: {
      drawn: {
        fields: ["text"],
        create: (element) => ({
          update({ read }) {
            element.textContent = String(read("text"));
          },
        }),
      },
    },
  });
  undo.push(() => grid.destroy());

  const at = (cell: Element, character: string) => {
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent!.indexOf(character);
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      return range.getBoundingClientRect();
    }
    throw new Error(`no ${character} in ${cell.textContent}`);
  };
  const reads = (cell: Element, left: string, right: string) => {
    const [a, b] = [at(cell, left), at(cell, right)];
    expect(a.left, `${cell.textContent}: ${left} before ${right}`).toBeLessThan(b.left);
  };
  const right = (cell: Element) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return cell.getBoundingClientRect().right - range.getBoundingClientRect().right;
  };

  const [names, texts, drawings, changes] = [1, 2, 3, 4].map((column) => [
    ...grid.root.querySelectorAll(`.hg-body [aria-colindex="${column}"]`),
  ]) as [Element[], Element[], Element[], Element[]];
  cases.forEach(([text, first, second], i) => {
    const cell = texts[i + 1]!;
    expect(cell.textContent).toBe(text);
    reads(cell, first, second);
    reads(drawings[i + 1]!, first, second);
    expect(right(cell), text).toBeCloseTo(8, 0);
    // Digits line up at the right, the sign before them.
    reads(changes[i + 1]!, "-", String(i + 1));
    expect(right(changes[i + 1]!)).toBeCloseTo(8, 0);
  });
  const titles = grid.root.querySelectorAll(".hg-title");
  reads(titles[1]!, "!", "ا");
  reads(titles[3]!, "!", "ا");
  // A group's toggle stands at the right, before its name, and its rows are indented from there.
  const toggleFirst = (name: Element) => {
    const toggle = name.querySelector(".hg-controls")!.getBoundingClientRect();
    expect(toggle.left).toBeGreaterThanOrEqual(at(name, "i").right);
  };
  toggleFirst(names[0]!);
  expect(right(names[1]!)).toBeGreaterThan(30);
  // So it does over a first column of numbers.
  model.pinColumn("change", null);
  model.moveColumn("change", "group");
  await frames();
  toggleFirst(grid.root.querySelector('.hg-body [aria-colindex="1"]')!);
});
