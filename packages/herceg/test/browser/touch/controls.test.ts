// Controls in a page as phones have it: a finger, and no pointer finer
// (vitest.config.ts's browser-touch project, whose contexts emulate touch).

import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, userEvent } from "vitest/browser";
import { rowView } from "../../../src/data/row-view.ts";
import { table } from "../../../src/data/table.ts";
import type { ChartOptions } from "../../../src/dom/chart.ts";
import { createGrid } from "../../../src/dom/grid.ts";
import { createRemoteGrid } from "../../../src/dom/grid-remote.ts";
import { createGridModel } from "../../../src/grid/model.ts";
import { createRemoteGridModel } from "../../../src/grid/remote.ts";
import { GridSourceError } from "../../../src/grid/source.ts";
import { graph } from "../../../src/marks/graph.ts";
import { point3d } from "../../../src/marks/point3d.ts";
import { sunburst } from "../../../src/marks/sunburst.ts";
import { treemap } from "../../../src/marks/treemap.ts";
import { contractTest } from "../../helpers/contracts.ts";
import { frame, host, mount } from "../interaction/helpers.ts";
import {
  actionsOf,
  leaveMouse,
  menuOf,
  pressOverMap,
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

it("has a page whose primary pointer is a finger", () => {
  expect(matchMedia("(pointer: coarse)").matches).toBe(true);
});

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

  it("clicks nothing of a tree it pressed, whose events it keeps, over the toolbar", async () => {
    const chart = await mount({
      width: 300,
      height: 200,
      marks: [
        treemap(table({ region: ["Asia", "Asia"], country: ["Japan", "India"], n: [1, 2] }), {
          path: ["region", "country"],
          value: "n",
        }),
      ],
      drillRoot: '[0,"Asia"]',
      interaction: { zoom: true },
    });
    const clicks: unknown[] = [];
    chart.on("click", (click) => clicks.push(click));
    const box = actionsOf(chart.root)[0]!.getBoundingClientRect();
    const clientX = box.left + box.width / 2;
    // A touch's events all go to what it pressed, wherever the finger is.
    const pressed = document.elementFromPoint(clientX, box.top - 1)!;
    const press = (...offsets: number[]) => {
      const send = (type: string, dy: number) =>
        pressed.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerType: "touch",
            pointerId: 9,
            isPrimary: true,
            clientX,
            clientY: box.top + dy,
          }),
        );
      send("pointerdown", -1);
      for (const dy of offsets) send("pointermove", dy);
      send("pointerup", offsets.at(-1) ?? -1);
    };
    press(1);
    press(1, -1);
    expect(clicks).toEqual([]);
    press();
    expect(clicks).toHaveLength(1);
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

  it("presses an action of its menu over another subplot, whose own view stays", async () => {
    await pressOverMap(tap);
    await pressOverMap((element) => userEvent.click(element));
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
