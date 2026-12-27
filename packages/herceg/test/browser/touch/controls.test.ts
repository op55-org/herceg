// Controls in a page as phones have it: a finger, and no pointer finer
// (vitest.config.ts's browser-touch project, whose contexts emulate touch).

import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, userEvent } from "vitest/browser";
import { rowView } from "../../../src/data/row-view.ts";
import { table } from "../../../src/data/table.ts";
import type { BrushSelection } from "../../../src/dom/brushed.ts";
import type { ChartOptions } from "../../../src/dom/chart.ts";
import { createGrid } from "../../../src/dom/grid.ts";
import { createRemoteGrid } from "../../../src/dom/grid-remote.ts";
import { createGridModel } from "../../../src/grid/model.ts";
import { createRemoteGridModel } from "../../../src/grid/remote.ts";
import { GridSourceError } from "../../../src/grid/source.ts";
import { graph } from "../../../src/marks/graph.ts";
import { line } from "../../../src/marks/line.ts";
import { point3d } from "../../../src/marks/point3d.ts";
import { sunburst } from "../../../src/marks/sunburst.ts";
import { treemap } from "../../../src/marks/treemap.ts";
import { rangeNavigator } from "../../../src/model/navigator.ts";
import { contractTest } from "../../helpers/contracts.ts";
import { frame, host, mount, pointer } from "../interaction/helpers.ts";
import {
  actionsOf,
  leaveMouse,
  menuOf,
  shops,
  toolbarCases,
  toolbarOf,
  triggerOf,
} from "../toolbar-cases.ts";

const ended: (() => void)[] = [];
afterEach(() => {
  for (const end of ended.splice(0)) end();
});

/** Touches the middle of an element's box, and lifts. */
async function tap(element: Element): Promise<void> {
  const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const { left, top, width, height } = element.getBoundingClientRect();
  await commands.tap(frame.left + left + width / 2, frame.top + top + height / 2);
}

toolbarCases(44, 20);

contractTest(
  "interaction.toolbar.touch-size.engine",
  async () => {
    const families: [string, Partial<ChartOptions>, buttons: number][] = [
      ["map", { marks: [shops] }, 7],
      [
        "network",
        {
          marks: [
            graph(table({ from: ["a", "b"], to: ["b", "c"] }), { source: "from", target: "to" }),
          ],
        },
        7,
      ],
      [
        "tree",
        {
          marks: [
            sunburst(table({ region: ["Asia", "Asia"], country: ["Japan", "India"], n: [1, 2] }), {
              path: ["region", "country"],
              value: "n",
            }),
          ],
          drillRoot: '[0,"Asia"]',
        },
        2,
      ],
      [
        "3D",
        {
          marks: [point3d(table({ x: [0, 1], y: [1, 0], z: [0, 1] }), { x: "x", y: "y", z: "z" })],
        },
        7,
      ],
    ];
    for (const [family, options, buttons] of families) {
      const chart = await mount({
        width: 400,
        ...options,
        interaction: { zoom: true },
      } as ChartOptions);
      const sizes = actionsOf(chart.root).map((button) => {
        const { width, height } = button.getBoundingClientRect();
        return [width, height];
      });
      expect(sizes, family).toEqual(Array.from({ length: buttons }, () => [44, 44]));
    }
  },
  "gives the buttons of maps, networks, trees, and 3D charts 44 px for a finger",
);

describe("a finger on the toolbar", () => {
  it("shows hidden buttons with its first touch, and presses with the next", async () => {
    await leaveMouse();
    const chart = await mount({
      width: 390,
      height: 260,
      marks: [shops],
      interaction: { zoom: true },
    });
    const toolbar = toolbarOf(chart.root);
    const entered: string[] = [];
    chart.root.addEventListener("pointerenter", (event) => entered.push(event.pointerType));
    const clicks: Event[] = [];
    // In the capture phase, before the toolbar keeps the click from its button.
    chart.root.addEventListener("click", (event) => clicks.push(event), true);
    const zoomIn = actionsOf(chart.root)[0]!;
    expect(toolbar.style.opacity).toBe("0");
    await tap(zoomIn);
    await expect.poll(() => clicks.length).toBe(1);
    expect(entered).toEqual(["touch"]);
    expect(toolbar.style.opacity).toBe("1");
    expect(chart.getViewport().x).toBeNull();
    await tap(zoomIn);
    await expect.poll(() => clicks.length).toBe(2);
    expect(chart.getViewport().x).not.toBeNull();
  });

  it("forgets a touch cancelled, or pressed after by a mouse", async () => {
    await leaveMouse();
    const chart = await mount({
      width: 390,
      height: 260,
      marks: [shops],
      interaction: { zoom: true },
    });
    const { root } = chart;
    const zoomIn = actionsOf(root)[0]!;
    const touch = (type: string, init: PointerEventInit = {}) =>
      root.dispatchEvent(
        new PointerEvent(type, { pointerType: "touch", pointerId: 9, isPrimary: true, ...init }),
      );
    const click = () =>
      zoomIn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    const viewed = () => {
      const { x } = chart.getViewport();
      chart.setViewport({ x: null, y: null });
      return x !== null;
    };
    // Hidden when the touch began, whatever enters beside it.
    touch("pointerenter");
    touch("pointerenter", { pointerId: 10, isPrimary: false });
    root.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse", isPrimary: true }));
    click();
    expect(viewed()).toBe(false);
    // Once: the next click presses.
    click();
    expect(viewed()).toBe(true);
    // Another touch's click is its own: it presses, and the first's still does not.
    root.blur();
    await expect.poll(() => toolbarOf(root).style.opacity).toBe("0");
    touch("pointerenter");
    const clickOf = (pointerId: number) =>
      zoomIn.dispatchEvent(
        new PointerEvent("click", { bubbles: true, pointerId, pointerType: "touch", detail: 1 }),
      );
    clickOf(11);
    expect(viewed()).toBe(true);
    clickOf(9);
    expect(viewed()).toBe(false);
    clickOf(9);
    expect(viewed()).toBe(true);
    // The browser took the touch (to scroll, say), and no click came.
    root.blur();
    await expect.poll(() => toolbarOf(root).style.opacity).toBe("0");
    touch("pointerenter");
    // Another pointer's end, and a key's click, leave it as it is.
    touch("pointercancel", { pointerId: 11, pointerType: "pen" });
    zoomIn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(viewed()).toBe(true);
    click();
    expect(viewed()).toBe(false);
    root.blur();
    await expect.poll(() => toolbarOf(root).style.opacity).toBe("0");
    touch("pointerenter");
    touch("pointercancel");
    click();
    expect(viewed()).toBe(true);
    // Held without a click, then a mouse presses what shows.
    root.dispatchEvent(new PointerEvent("pointerleave"));
    await expect.poll(() => toolbarOf(root).style.opacity).toBe("0");
    touch("pointerenter");
    await userEvent.click(zoomIn);
    expect(viewed()).toBe(true);
  });

  it("clicks nothing of a map a pinch took it from, though it ends over the toolbar", async () => {
    const chart = await mount({
      width: 390,
      height: 260,
      marks: [shops],
      interaction: { zoom: true },
    });
    const clicks: unknown[] = [];
    chart.on("click", (click) => clicks.push(click));
    const box = actionsOf(chart.root)[0]!.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top - 1];
    // Which throws for fingers no touch screen made.
    vi.spyOn(chart.root, "setPointerCapture").mockImplementation(() => {});
    const target = document.elementFromPoint(x, y)!;
    const send = (type: string, pointerId: number, clientX: number, clientY: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerType: "touch",
          pointerId,
          isPrimary: pointerId === 9,
          clientX,
          clientY,
        }),
      );
    send("pointerdown", 9, x, y);
    const asked = vi.spyOn(document, "elementFromPoint");
    send("pointerdown", 10, x, y - 80);
    send("pointermove", 10, x, y - 120);
    // Two pixels onto the button, which would still be a click without the pinch.
    send("pointermove", 9, x, y + 2);
    await frame();
    expect(chart.getViewport().x).not.toBeNull();
    send("pointerup", 10, x, y - 120);
    send("pointermove", 9, x, y + 1);
    send("pointerup", 9, x, y + 1);
    await frame();
    expect(clicks).toEqual([]);
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
    // A tap where the pinch began still clicks.
    send("pointerdown", 9, x, y);
    send("pointerup", 9, x, y);
    expect(clicks).toHaveLength(1);
  });

  it("opens the menu, chooses in it, and closes it", async () => {
    const chart = await mount({
      width: 300,
      height: 200,
      marks: [shops],
      interaction: { zoom: true },
    });
    chart.root.focus();
    const [trigger, menu] = [triggerOf(chart.root), menuOf(chart.root)];
    await tap(trigger);
    await expect.poll(() => menu.hidden).toBe(false);
    await tap(trigger);
    await expect.poll(() => menu.hidden).toBe(true);
    await tap(trigger);
    await expect.poll(() => menu.hidden).toBe(false);
    await tap(actionsOf(chart.root)[0]!);
    await expect.poll(() => menu.hidden).toBe(true);
    expect(chart.getViewport().x).not.toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

/** That no two of the elements' boxes overlap, by more than a rounded pixel's edge. */
function expectApart(elements: readonly Element[]): void {
  const boxes = elements.map((element) => element.getBoundingClientRect());
  for (const [i, a] of boxes.entries())
    for (const b of boxes.slice(i + 1))
      expect(
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.05 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.05,
      ).toBe(false);
}

describe("a chart's own controls for a finger", () => {
  it("gives a legend's entries rows of 28 px that touch, in every legend", async () => {
    const names = Array.from({ length: 12 }, (_, i) => `service-${i}`);
    const data = table({
      t: [0, 1],
      ...Object.fromEntries(names.map((name, i) => [name, [i, i + 1]])),
    });
    for (const legend of [undefined, { columns: 3 }, { place: { side: "right" } }] as const) {
      const chart = await mount({
        width: 390,
        height: 400,
        marks: [line(data, { x: "t", y: names as never })],
        ...(legend && { legend }),
      } as ChartOptions);
      const buttons = [...chart.root.querySelectorAll('[aria-label="Legend"] button')];
      expect(buttons).toHaveLength(12);
      for (const button of buttons) expect(button.getBoundingClientRect().height).toBe(28);
      expectApart(buttons);
    }
  });

  it("leaves entries nobody presses their text's height", async () => {
    const at = [0, 1];
    const data = table({ at, a: at, b: at, c: at });
    const tops = async (legend: ChartOptions["legend"]) => {
      const { root } = await mount({
        width: 120,
        height: 300,
        marks: [line(data, { x: "at", y: ["a", "b", "c"] })],
        legend: { columns: 1, ...(legend as object) },
      } as ChartOptions);
      const said = [...root.querySelectorAll("text, button")].filter(({ textContent }) =>
        ["a", "b", "c"].includes(textContent!),
      );
      expect(said).toHaveLength(3);
      expectApart(said);
      return said.map((element) => {
        const { top, height } = element.getBoundingClientRect();
        return top + height / 2;
      });
    };
    const entries = ["a", "b", "c"].map((label) => ({ key: `own-${label}`, label }));
    const [first, second] = await tops({ include: [], entries });
    expect(second! - first!).toBeLessThan(24);
    const [top, next] = await tops({});
    expect(next! - top!).toBe(28);
  });

  it("gives the steps of a tree's path 44 px, side by side", async () => {
    const data = table({ a: ["Asia", "Asia"], b: ["Japan", "India"], c: ["x", "y"], n: [1, 2] });
    const chart = await mount({
      width: 390,
      marks: [treemap(data, { path: ["a", "b", "c"], value: "n" })],
      interaction: { zoom: true },
      drillRoot: '[0,"Asia","Japan"]',
    });
    const steps = [...chart.root.querySelectorAll("nav button")];
    expect(steps.map((step) => step.textContent)).toEqual(["All", "Asia"]);
    for (const step of steps) {
      const { width, height } = step.getBoundingClientRect();
      expect(height).toBe(44);
      expect(width).toBeGreaterThanOrEqual(24);
    }
    expectApart(steps);
  });

  it("gives a range navigator's edges 44 px, and as much to a narrow window between them", async () => {
    const t = Array.from({ length: 101 }, (_, i) => i);
    const chart = await mount({
      width: 390,
      marks: [line(table({ t, v: t }), { x: "t", y: "v" })],
      navigator: rangeNavigator(),
    });
    const parts = [...chart.root.querySelectorAll("[role=slider]")];
    const widths = () => parts.map((part) => part.getBoundingClientRect().width);
    const strip = parts[0]!.parentElement!.getBoundingClientRect();
    // The whole range: the edges reach inside, not off the strip.
    const [left, , right] = parts.map((part) => part.getBoundingClientRect());
    expect([widths()[0], widths()[2]]).toEqual([44, 44]);
    expect(left!.left).toBeCloseTo(strip.left, 1);
    expect(right!.right).toBeCloseTo(strip.right, 1);
    chart.setViewport({ x: [50, 51] });
    chart.render();
    for (const width of widths()) expect(width).toBeCloseTo(44, 1);
    expectApart(parts);
  });

  it("keeps a navigator's edges and window in reach at either end of a strip the chart cuts", async () => {
    const t = Array.from({ length: 101 }, (_, i) => i);
    const chart = await mount({
      width: 390,
      height: 300,
      marks: [line(table({ t, v: t }), { x: "t", y: "v" })],
      y: { show: false },
      navigator: rangeNavigator(),
      padding: 0,
    });
    const parts = [...chart.root.querySelectorAll("[role=slider]")];
    // Which throws for a finger no touch screen made.
    vi.spyOn(parts[0]!.parentElement!, "setPointerCapture").mockImplementation(() => {});
    const root = chart.root.getBoundingClientRect();
    /** Where a finger finds each part, along the chart: its first and last pixel. */
    const found = () => {
      const { top, height } = parts[0]!.getBoundingClientRect();
      const at = Array.from({ length: 390 }, (_, x) =>
        document.elementFromPoint(root.left + x + 0.5, top + height / 2),
      );
      return parts.map((part) => [at.indexOf(part), at.lastIndexOf(part)] as const);
    };
    const { left, right, width } = parts[0]!.parentElement!.getBoundingClientRect();
    expect(Math.max(left - root.left, root.right - right)).toBeLessThan(20);
    for (const range of [
      [0, 1],
      [99, 100],
    ] as const) {
      const show = () => {
        chart.setViewport({ x: [...range] });
        chart.render();
      };
      /** The range after a drag of part `i` by `by` pixels, from the middle of where it is found. */
      const dragged = (i: number, by: number) => {
        show();
        const [from, to] = found()[i]!;
        const x = (from + to) / 2;
        const part = parts[i]!;
        const send = (type: string, clientX: number) =>
          part.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerId: 9,
              pointerType: "touch",
              isPrimary: true,
              clientX: root.left + clientX,
            }),
          );
        send("pointerdown", x);
        send("pointermove", x + by);
        send("pointerup", x + by);
        return chart.getViewport().x!.map(Math.round);
      };
      show();
      const [first, middle, last] = found().map(([from, to]) => to - from + 1);
      expect(Math.min(first!, last!)).toBeGreaterThanOrEqual(24);
      expect(middle).toBeGreaterThanOrEqual(43);
      // A tenth of the strip, towards its middle, or from the window outwards.
      const by = (range[0] === 0 ? width : -width) / 10;
      expect(dragged(1, by)).toEqual(range[0] === 0 ? [10, 11] : [89, 90]);
      expect(dragged(range[0] === 0 ? 2 : 0, by)).toEqual(range[0] === 0 ? [0, 11] : [89, 100]);
    }
  });
});

describe("a finger on the brush", () => {
  it("resizes it from 20 px off its edge, and still moves a narrow one by its middle", async () => {
    const t = Array.from({ length: 101 }, (_, i) => i);
    const chart = await mount({
      width: 640,
      marks: [line(table({ t, v: t }), { x: "t", y: "v" })],
      interaction: { brush: { shape: "x", edit: true } },
    });
    const pixel = (x: number) => chart.toPixel(x, { axis: "x" })!;
    const finger = { pointerType: "touch", pointerId: 9 };
    /** The brush over 40 to `end` after a drag of 30 px from pixel `x`, as "start" or "end" moved. */
    const moved = (end: number, x: number) => {
      chart.select([40, end]);
      chart.render();
      pointer(chart, "pointerdown", x, 200, finger);
      pointer(chart, "pointermove", x + 30, 200, finger);
      pointer(chart, "pointerup", x + 30, 200, finger);
      const { x: range } = chart.selection as BrushSelection;
      const far = (at: number, was: number) => Math.abs(at - was) > 1;
      return [far(range![0], 40) && "start", far(range![1], end) && "end"].filter(Boolean);
    };
    expect(moved(80, pixel(40) - 20)).toEqual(["start"]);
    expect(moved(80, pixel(40) + 20)).toEqual(["start"]);
    expect(moved(80, pixel(80) + 20)).toEqual(["end"]);
    expect(moved(80, pixel(60))).toEqual(["start", "end"]);
    // About 30 px wide, less than either edge reaches past it.
    expect(moved(45, pixel(42.5))).toEqual(["start", "end"]);
    expect(moved(45, pixel(45) + 5)).toEqual(["end"]);
  });
});

describe("a grid's controls for a finger", () => {
  it("has entries 44 px tall in a column's menu", () => {
    const model = createGridModel({
      data: rowView(table({ id: [1, 2], ms: [3, 4] })),
      columns: [{ field: "id" }, { field: "ms" }],
    });
    const grid = createGrid(host(600, 300), { model, ariaLabel: "Requests" });
    ended.push(() => grid.destroy());
    grid.root
      .querySelector("[role=columnheader]")!
      .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    const entries = [...grid.root.querySelectorAll("[role=menu] [role^=menuitem]")];
    expect(entries.length).toBeGreaterThan(5);
    for (const entry of entries) expect(entry.getBoundingClientRect().height).toBe(44);
  });

  it("tries again with a button 44 px tall, under the rows", async () => {
    const model = createRemoteGridModel({
      source: {
        schema: { source: "down", version: "1", fields: { id: "number" }, key: "id" },
        rows: () => Promise.reject(new GridSourceError("unavailable", "The server is down")),
      },
      columns: [{ field: "id" }],
    });
    const grid = createRemoteGrid(host(600, 300), { model, ariaLabel: "Requests" });
    ended.push(() => {
      grid.destroy();
      model.dispose();
    });
    const button = grid.root.querySelector<HTMLElement>(".hg-status button")!;
    await expect.poll(() => button.getBoundingClientRect().height).toBe(44);
    const scroller = grid.root.querySelector(".hg-scroller")!;
    await expect
      .poll(() => scroller.getBoundingClientRect().bottom)
      .toBeLessThanOrEqual(
        grid.root.querySelector(".hg-status")!.getBoundingClientRect().top + 0.5,
      );
  });
});
