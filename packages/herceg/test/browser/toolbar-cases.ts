// What a chart's toolbar does at the size of its buttons for the page's
// primary pointer: proved for a mouse (toolbar.test.ts) and for a finger
// (touch/controls.test.ts), whose page has a pointer as blunt.

import "./interactive.ts";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { table } from "../../src/data/table.ts";
import type { Chart } from "../../src/dom/chart.ts";
import { Toolbar } from "../../src/dom/toolbar.ts";
import { columns, inset, panel, panels, rows } from "../../src/layout.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { sayIn } from "../../src/model/messages.ts";
import type { Rect } from "../../src/scene/scene.ts";
import { LIGHT } from "../../src/theme.ts";
import { modelOf, pageOrigin, realMouse } from "./helpers.ts";
import { frame, host, mount } from "./interaction/helpers.ts";

const places = table({ lon: [2, 151, -74], lat: [49, -34, 41] });
const position = { longitude: "lon", latitude: "lat" } as const;
/** A mark whose chart, zooming, has a toolbar of seven buttons; eight with a lasso. */
export const shops = geopoint(places, position);
export const toolbarOf = (root: Element) =>
  root.querySelector<HTMLElement>("[role=toolbar]:not([aria-label=Legend])")!;
/** The button a toolbar too wide for its chart becomes. */
export const triggerOf = (root: Element) =>
  root.querySelector<HTMLElement>("button[aria-haspopup=menu]")!;
export const menuOf = (root: Element) => root.querySelector<HTMLElement>("[role=menu]")!;
/** The toolbar's buttons shown, in its row or its menu, in order. */
export const actionsOf = (root: Element) =>
  [
    ...root.querySelectorAll<HTMLButtonElement>("[role=toolbar] button:not([aria-haspopup])"),
  ].filter((button) => button.style.display !== "none");
const active = () => document.activeElement?.getAttribute("aria-label");
const names = (root: Element) => actionsOf(root).map((b) => b.getAttribute("aria-label"));

export function expectInside(element: Element, root: Element) {
  const box = root.getBoundingClientRect();
  const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
  expect(Math.min(width, height)).toBeGreaterThan(0);
  expect(
    Math.min(left - box.left, top - box.top, box.right - right, box.bottom - bottom),
  ).toBeGreaterThanOrEqual(-0.01);
}

function overlap(a: Element, b: Element): boolean {
  return meets(a.getBoundingClientRect(), b.getBoundingClientRect());
}

/** Whether two boxes overlap, by more than a rounded pixel's edge. */
function meets(p: DOMRect, q: DOMRect): boolean {
  const edge = 0.01;
  return (
    p.left < q.right - edge &&
    q.left < p.right - edge &&
    p.top < q.bottom - edge &&
    q.top < p.bottom - edge
  );
}

/** That all of the action focused shows in the menu, or as much from its top as the menu is tall. */
async function expectFocusInView(menu: Element): Promise<void> {
  // WebKit may scroll to what takes the focus in a later task.
  await expect
    .poll(() => {
      const [entry, box] = [document.activeElement!, menu].map((e) => e.getBoundingClientRect());
      const bottom = Math.min(entry!.bottom, entry!.top + box!.height);
      return entry!.top >= box!.top - 1 && bottom <= box!.bottom + 1;
    })
    .toBe(true);
}

/**
 * A press, by `press`, on an action of a 3D chart's menu that lies over the
 * map above the chart: only the camera turns, the focus goes back to the
 * button, and neither the press nor the wheel over the menu reaches the map.
 */
export async function pressOverMap(press: (element: Element) => Promise<void>): Promise<void> {
  const chart = await mount({
    width: 170,
    height: 260,
    panels: panels([{ id: "map" }, { id: "cloud" }], rows(2, [panel("map"), panel("cloud")])),
    marks: [
      geopoint(places, { ...position, panel: "map" }),
      point3d(table({ x: [0, 1], y: [1, 0], z: [0, 1] }), {
        x: "x",
        y: "y",
        z: "z",
        panel: "cloud",
      }),
    ],
    interaction: { zoom: true },
  });
  const map = chart.getPanels().find(({ key }) => key === "map")!.plot;
  const [toolbar] = [
    ...chart.root.querySelectorAll<HTMLElement>("[role=toolbar]:not([aria-label=Legend])"),
  ].filter((one) => one.getAttribute("aria-label")!.startsWith("View"));
  const trigger = triggerOf(toolbar!);
  /** The first action whose middle lies over the map. */
  const over = () => {
    const entry = actionsOf(chart.root).find((one) => {
      const { top, height } = one.getBoundingClientRect();
      const middle = top + height / 2 - chart.root.getBoundingClientRect().top;
      return toolbar!.contains(one) && middle > map.y && middle < map.y + map.height;
    });
    expect(entry).toBeDefined();
    return entry!;
  };
  const views = () => [chart.getViewport({ panel: "map" }), chart.getCamera({ panel: "cloud" })];
  // Seen before it is pressed: a first touch only shows it.
  trigger.focus();
  await userEvent.keyboard("{Enter}");
  const before = views();
  await wheel(over(), chart);
  await frame();
  expect(views()).toEqual(before);
  expect(menuOf(toolbar!).hidden).toBe(false);
  await press(over());
  await expect.poll(() => menuOf(toolbar!).hidden).toBe(true);
  await frame();
  const [view, camera] = views();
  expect(view).toEqual(before[0]);
  expect(camera).not.toEqual(before[1]);
  expect(document.activeElement).toBe(trigger);
}

/** A toolbar of `count` buttons, placed by the test, in a box of its own. */
function bare(count: number, width: number, height: number): [HTMLElement, Toolbar] {
  const root = host(width, height);
  root.style.position = "relative";
  root.tabIndex = 0;
  const toolbar = new Toolbar(
    root,
    () => sayIn(undefined, "en-US"),
    () => "Map",
    Array.from({ length: count }, (_, i) => ({ label: () => `Action ${i}`, glyph: "", act() {} })),
  );
  toolbar.style(LIGHT);
  return [root, toolbar];
}

/**
 * Places a toolbar of `bare` in a chart: in a plot (by default all of it),
 * clear of credits' strips and of the boxes of insets over the plot.
 */
function place(
  toolbar: Toolbar,
  [width, height]: readonly [number, number],
  { plot, credits, insets = [] }: { plot?: Rect; credits?: Rect[]; insets?: Rect[] } = {},
): void {
  const own = { state: "own", key: "own", plot: plot ?? { x: 0, y: 0, width, height } };
  const boxes = insets.map((cover, i) => ({ key: `inset ${i}`, cover }));
  toolbar.place({ width, height, reserved: credits, painted: [own, ...boxes] }, own);
}

/** Where an element's box is in a chart's. */
function boxIn(root: Element, element: Element): Rect {
  const { left, top } = root.getBoundingClientRect();
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x: x - left, y: y - top, width, height };
}

/** Whether two boxes of a chart overlap, by more than a rounded pixel's edge. */
const cross = (a: Rect, b: Rect) =>
  meets(new DOMRect(a.x, a.y, a.width, a.height), new DOMRect(b.x, b.y, b.width, b.height));

/** Moves the mouse other tests pressed with off the page's top, where charts go. */
export function leaveMouse(): Promise<void> {
  return realMouse({ type: "move", x: 1, y: window.innerHeight - 1 });
}

/** Turns the wheel over an element with Ctrl held, as zooms a map under it. */
async function wheel(element: Element, chart: Chart): Promise<void> {
  const origin = pageOrigin(element);
  const { width, height } = element.getBoundingClientRect();
  const heard: Event[] = [];
  // Nothing of the chart's takes it, and Firefox on Linux would zoom the page
  // with it, for every test after.
  const hear = (event: Event) => {
    heard.push(event);
    event.preventDefault();
  };
  chart.root.addEventListener("wheel", hear, { once: true, passive: false });
  await realMouse({
    type: "wheel",
    x: origin.x + width / 2,
    y: origin.y + height / 2,
    deltaY: -200,
    ctrl: true,
  });
  await expect.poll(() => heard.length).toBe(1);
}

/** Proves the toolbar with buttons `size` pixels wide and high, their icons `glyph`. */
export function toolbarCases(size: number, glyph: number): void {
  /** The width of the map's seven buttons in a row, 2 px apart. */
  const row = 7 * (size + 2) - 2;

  describe(`the toolbar's buttons, ${size} px`, () => {
    it(`are ${size} × ${size} in a row, and one button where the row is wider than the chart`, async () => {
      const chart = await mount({
        width: row,
        height: 260,
        marks: [shops],
        interaction: { zoom: true },
      });
      const toolbar = toolbarOf(chart.root);
      expect(triggerOf(chart.root)).toBeNull();
      expect(toolbar.getBoundingClientRect().width).toBe(row);
      for (const button of actionsOf(chart.root)) {
        const { width, height, left, top } = button.getBoundingClientRect();
        expect([width, height]).toEqual([size, size]);
        // Its icon in its middle.
        const icon = button.querySelector("svg")!.getBoundingClientRect();
        expect([icon.width, icon.height]).toEqual([glyph, glyph]);
        expect(icon.left - left).toBeCloseTo((size - glyph) / 2, 1);
        expect(icon.top - top).toBeCloseTo((size - glyph) / 2, 1);
      }
      expectInside(toolbar, chart.root);
      chart.update({ width: row - 1 });
      chart.render();
      const trigger = triggerOf(chart.root).getBoundingClientRect();
      expect([trigger.width, trigger.height]).toEqual([size, size]);
      expectInside(toolbar, chart.root);
      await userEvent.click(triggerOf(chart.root));
      for (const entry of actionsOf(chart.root))
        expect(entry.getBoundingClientRect().height).toBeGreaterThanOrEqual(size);
    });

    for (const [width, height, credit] of [
      [120, 90, "Local map credit"],
      [80, 80, undefined],
    ] as const)
      it(`keep the map menu and its scroll area inside ${width} × ${height}`, async () => {
        const chart = await mount({
          width,
          height,
          renderer: "canvas",
          marks: [shops],
          projection: { type: "mercator", fit: "world" },
          ...(credit && {
            basemap: { tiles: "/tiles/light/{z}/{x}/{y}.png", attribution: { text: credit } },
          }),
          interaction: { zoom: true },
        });
        const next = document.createElement("input");
        chart.root.after(next);
        chart.root.focus();
        expectInside(toolbarOf(chart.root), chart.root);
        expect(toolbarOf(chart.root).getBoundingClientRect().width).toBe(size);
        const trigger = triggerOf(chart.root);
        trigger.focus();
        await userEvent.keyboard("{ArrowDown}");
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
        const menu = menuOf(chart.root);
        expectInside(menu, chart.root);
        expect(menu.scrollHeight).toBeGreaterThan(menu.clientHeight);
        // Down reaches every action, in the row's order, scrolling each into the menu.
        for (const name of names(chart.root)) {
          expect(active()).toBe(name);
          await expectFocusInView(menu);
          await userEvent.keyboard("{ArrowDown}");
        }
        expect(active()).toBe("Zoom in");
        await userEvent.keyboard("{ArrowUp}");
        expect(active()).toBe("Show the whole map");
        await expect.poll(() => menu.scrollTop).toBeGreaterThan(0);
        await userEvent.keyboard("{ArrowDown}{Escape}");
        expect(document.activeElement).toBe(trigger);
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
        await userEvent.keyboard("{Enter}");
        expect(active()).toBe("Zoom in");
        await userEvent.keyboard("{Enter}");
        await frame();
        expect(chart.getViewport().x).not.toBeNull();
        expect(document.activeElement).toBe(trigger);
        await userEvent.keyboard(" ");
        expect(active()).toBe("Zoom in");
        await userEvent.keyboard("{Tab}");
        expect(document.activeElement).toBe(next);
        expect(menu.hidden).toBe(true);
        next.remove();
      });

    it("are left out where even one cannot fit, keeping the keys", async () => {
      const chart = await mount({
        width: 120,
        height: 90,
        marks: [shops],
        interaction: { zoom: true },
      });
      const toolbar = toolbarOf(chart.root);
      await userEvent.click(triggerOf(chart.root));
      expect(active()).toBe("Zoom in");
      chart.update({ height: size - 1 });
      chart.render();
      expect(getComputedStyle(toolbar).display).toBe("none");
      expect(document.activeElement).toBe(chart.root);
      await userEvent.keyboard("{+}");
      await frame();
      expect(chart.getViewport().x).not.toBeNull();
      chart.update({ width: size - 1, height: 100 });
      chart.render();
      expect(getComputedStyle(toolbar).display).toBe("none");
      chart.update({ width: size, height: size });
      chart.render();
      expectInside(toolbar, chart.root);
    });
  });
}

/** Proves where the toolbar of buttons `size` pixels wide goes, and its menu: alike at every size. */
export function toolbarPlaces(size: number): void {
  /** The width of the map's seven buttons in a row, 2 px apart. */
  const row = 7 * (size + 2) - 2;

  describe("where the toolbar goes", () => {
    it("collapse and expand on resize, keeping the row's actions, order and toggle state", async () => {
      const chart = await mount({
        width: 400,
        height: 180,
        marks: [shops],
        interaction: { zoom: true, brush: "lasso" },
      });
      const toolbar = toolbarOf(chart.root);
      const order = names(chart.root);
      expect(order[0]).toBe("Lasso");
      toolbar.querySelector("button")!.focus();
      chart.update({ width: 120 });
      chart.render();
      const trigger = triggerOf(chart.root);
      expect(document.activeElement).toBe(trigger);
      await userEvent.click(trigger);
      await userEvent.click(trigger);
      await frame();
      expect(document.activeElement).toBe(trigger);
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      await userEvent.click(trigger);
      expect(names(chart.root)).toEqual(order);
      const lasso = toolbar.querySelector<HTMLElement>("[role=menuitemcheckbox]")!;
      expect(lasso.getAttribute("aria-checked")).toBe("true");
      await userEvent.click(lasso);
      expect(lasso.getAttribute("aria-checked")).toBe("false");
      chart.update({ width: 400 });
      chart.render();
      expect(triggerOf(chart.root)).toBeNull();
      expect(names(chart.root)).toEqual(order);
      expect(toolbar.querySelector("button")!.getAttribute("aria-pressed")).toBe("false");
      expectInside(toolbar, chart.root);
    });

    it("open their menu above, or beside with the chart's height where it does not fit above", async () => {
      const chart = await mount({
        width: row - 1,
        height: 500,
        marks: [shops],
        interaction: { zoom: true },
      });
      const [trigger, menu] = [triggerOf(chart.root), menuOf(chart.root)];
      await userEvent.click(trigger);
      expect(menu.scrollHeight).toBe(menu.clientHeight);
      expect(menu.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        trigger.getBoundingClientRect().top,
      );
      await userEvent.keyboard("{End}");
      expect(active()).toBe("Show the whole map");
      // The menu open as the chart gets smaller goes where it has more
      // room, with the action focused in view.
      chart.update({ height: 100 });
      chart.render();
      expect(menu.hidden).toBe(false);
      expect(menu.getBoundingClientRect().height).toBe(100);
      expect(overlap(menu, trigger)).toBe(false);
      expectInside(menu, chart.root);
      expect(active()).toBe("Show the whole map");
      await expectFocusInView(menu);
      // Drawn again, it stays where it was scrolled to.
      menu.scrollTop = 30;
      chart.update({ title: "Shops" });
      chart.render();
      expect(menu.scrollTop).toBe(30);
      await userEvent.click(trigger);
      expect(menu.hidden).toBe(true);
    });

    for (const width of [row - 1, 120])
      it(`keep their open menu off a long credit, in a map ${width} px wide`, async () => {
        const chart = await mount({
          width,
          height: 240,
          marks: [shops],
          projection: { type: "mercator", fit: "world" },
          basemap: {
            tiles: "/tiles/light/{z}/{x}/{y}.png",
            attribution: {
              text: "© Test cartographers and the many contributors to their street data",
              url: "https://example.com/credit",
            },
          },
          interaction: { zoom: true },
        });
        const link = chart.root.querySelector<HTMLElement>("a")!;
        const [trigger, menu] = [triggerOf(chart.root), menuOf(chart.root)];
        await userEvent.click(trigger);
        expect(menu.hidden).toBe(false);
        expectInside(menu, chart.root);
        expect(link.getClientRects().length).toBeGreaterThan(1);
        expect(overlap(menu, link)).toBe(false);
        expect(overlap(trigger, link)).toBe(false);
        // Every action shows whole above it, one after another.
        for (const name of names(chart.root)) {
          expect(active()).toBe(name);
          await expectFocusInView(menu);
          await userEvent.keyboard("{ArrowDown}");
        }
      });

    it("place their open menu again as the boxes to keep clear change", async () => {
      const [width, height] = [200, 200];
      const size = [width, height] as const;
      const [root, toolbar] = bare(12, width, height);
      const box = (y: number) => ({ x: 0, y, width: 60, height: 20 });
      const menu = () => {
        const { left, top } = root.getBoundingClientRect();
        const { x, y, right, bottom } = menuOf(root).getBoundingClientRect();
        return { left: x - left, top: y - top, right: right - left, bottom: bottom - top };
      };
      place(toolbar, size);
      await userEvent.click(triggerOf(root));
      expect(menu()).toMatchObject({ top: 0, bottom: height });
      const at = triggerOf(root).getBoundingClientRect();
      // The taller side of a box across the menu, and not across the button.
      place(toolbar, size, { credits: [box(150)] });
      expect(menu()).toMatchObject({ top: 0, bottom: 150 });
      place(toolbar, size, { credits: [box(30)] });
      expect(menu()).toMatchObject({ top: 50, bottom: height });
      expect(triggerOf(root).getBoundingClientRect()).toEqual(at);
      // One over all of the chart leaves no room for the button, nor its menu.
      expect(root.contains(document.activeElement)).toBe(true);
      place(toolbar, size, { credits: [{ x: 0, y: 0, width, height }] });
      expect(toolbar.element.offsetWidth).toBe(0);
      expect(document.activeElement).toBe(root);
      // Given room again, it is back with its menu closed.
      place(toolbar, size);
      expect(triggerOf(root).offsetWidth).toBeGreaterThan(0);
      expect(menuOf(root).hidden).toBe(true);
      toolbar.dispose();
    });

    it("fit their open menu between credits beside the button, where nowhere wider is clear", async () => {
      // A credit over most of the subplot on the left, beside the button.
      const [width, height] = [200, 120];
      const [root, toolbar] = bare(7, width, height);
      const credit = { x: 0, y: 20, width: 100, height: 93 };
      const plot = { x: 110, y: 0, width: 90, height };
      place(toolbar, [width, height], { plot, credits: [credit] });
      triggerOf(root).focus();
      await userEvent.keyboard("{Enter}");
      const menu = menuOf(root);
      expectInside(menu, root);
      const box = boxIn(root, menu);
      expect(cross(box, credit)).toBe(false);
      expect(box.height).toBe(height);
      expect(box.width).toBeGreaterThanOrEqual(size);
      await userEvent.keyboard("{End}");
      expect(active()).toBe("Action 6");
      await expectFocusInView(menu);
      await userEvent.keyboard("{Escape}");
      expect(menu.hidden).toBe(true);
      expect(document.activeElement).toBe(triggerOf(root));
      toolbar.dispose();
    });

    it("give up their distance from a credit before their place, then their place", () => {
      const chart = [80, 80] as const;
      const [root, toolbar] = bare(7, ...chart);
      const { element } = toolbar;
      const at = (credit: Rect) => {
        place(toolbar, chart, { credits: [credit] });
        return element.offsetWidth === 0 ? undefined : boxIn(root, element);
      };
      const button = { width: size, height: size };
      const under = (y: number) => ({ x: 0, y, width: 80, height: 80 - y });
      expect(at(under(size + 9))).toEqual({ x: 80 - 6 - size, y: 3, ...button });
      expect(at(under(size + 2))).toEqual({ x: 80 - 6 - size, y: 0, ...button });
      expect(at(under(size))).toEqual({ x: 80 - 6 - size, y: 0, ...button });
      expect(at(under(size - 1))).toBeUndefined();
      // Beside one as tall as the chart, on either side of it.
      const beside = (x: number, width: number) => ({ x, y: 0, width, height: 80 });
      expect(at(beside(0, 80 - size))).toEqual({ x: 80 - size, y: 80 - 6 - size, ...button });
      expect(at(beside(size, 80 - size))).toEqual({ x: 0, y: 80 - 6 - size, ...button });
      expect(at(beside(size - 1, 81 - size))).toBeUndefined();
      expect(at(beside(0, 81 - size))).toBeUndefined();
      toolbar.dispose();
    });

    it("are left out of a map whose credit leaves them no room, keeping its keys and wheel", async () => {
      const chart = await mount({
        width: 80,
        height: 120,
        marks: [shops],
        projection: { type: "mercator", fit: "world" },
        basemap: {
          tiles: "/tiles/light/{z}/{x}/{y}.png",
          attribution: { text: "Local map credit", url: "https://example.com/credit" },
        },
        interaction: { zoom: true },
      });
      await chart.ready;
      const toolbar = toolbarOf(chart.root);
      /** The credit's strip in a chart as tall as asked, and whether the button shows. */
      const at = (height: number): [Rect, shown: boolean] => {
        chart.update({ height });
        chart.render();
        const { strip } = modelOf(chart).items!.panels[0]!.result.basemap!.credit!;
        return [strip, getComputedStyle(toolbar).display !== "none"];
      };
      let height = 120;
      let [strip, shown] = at(height);
      expect(chart.root.querySelector("a")!.getClientRects().length).toBeGreaterThan(0);
      // Shorter and shorter, it shows above the credit while there is room for one button.
      for (; strip.y >= size; [strip, shown] = at(--height)) {
        expect(shown, `${height} px tall`).toBe(true);
        expectInside(toolbar, chart.root);
        expect(boxIn(chart.root, toolbar)).toMatchObject({ width: size, height: size });
        expect(cross(boxIn(chart.root, toolbar), strip)).toBe(false);
      }
      expect(shown).toBe(false);
      // Shown again, its menu scrolls above the credit too.
      [strip, shown] = at(height + 1);
      expect(shown).toBe(true);
      triggerOf(chart.root).focus();
      await userEvent.keyboard("{Enter}{End}");
      expect(active()).toBe("Show the whole map");
      await expectFocusInView(menuOf(chart.root));
      expect(cross(boxIn(chart.root, menuOf(chart.root)), strip)).toBe(false);
      [strip, shown] = at(height);
      expect(shown).toBe(false);
      expect(document.activeElement).toBe(chart.root);
      await userEvent.keyboard("{+}");
      await frame();
      const { x } = chart.getViewport();
      expect(x).not.toBeNull();
      const origin = pageOrigin(chart.root);
      const over = { x: origin.x + 40, y: origin.y + strip.y / 2 };
      await realMouse({ type: "wheel", ...over, deltaY: -200, ctrl: true });
      await expect.poll(() => chart.getViewport().x).not.toEqual(x);
    });

    it("keep a map's and its inset's apart, each to be pressed", async () => {
      const chart = await mount({
        width: 260,
        height: 220,
        padding: 0,
        marks: ["main", "detail"].map((id) => geopoint(places, { ...position, panel: id })),
        panels: panels(
          panel("main", [
            inset("detail", {
              place: { inside: "bottom-right", inset: 0 },
              width: { px: 120 },
              height: { px: 96 },
            }),
          ]),
        ),
        interaction: { zoom: true },
      });
      const { left, right, bottom } = chart.root.getBoundingClientRect();
      const toolbars = [
        ...chart.root.querySelectorAll<HTMLElement>("[role=toolbar]:not([aria-label=Legend])"),
      ];
      expect(toolbars).toHaveLength(2);
      const own = toolbars[1]!.getBoundingClientRect();
      expect(own.left - left).toBeGreaterThanOrEqual(260 - 120);
      expect(own.right).toBeLessThanOrEqual(right);
      expect(own.bottom).toBeLessThanOrEqual(bottom);
      // The map's is above the inset's box, not only its buttons.
      expect(boxIn(chart.root, toolbars[0]!).y + size).toBeLessThanOrEqual(220 - 96);
      for (const toolbar of toolbars)
        for (const button of toolbar.querySelectorAll<HTMLElement>("button")) {
          if (button.offsetWidth === 0) continue;
          const { x, y, width, height } = button.getBoundingClientRect();
          const hit = document.elementFromPoint(x + width / 2, y + height / 2);
          expect(button.contains(hit)).toBe(true);
        }
    });

    it("go left of an inset as tall as their plot, or above it", () => {
      const chart = [row + 200, 400] as const;
      const [root, toolbar] = bare(7, ...chart);
      const wide = { width: row, height: size };
      const right = chart[0] - 100;
      place(toolbar, chart, { insets: [{ x: right, y: 300, width: 100, height: 100 }] });
      expect(boxIn(root, toolbar.element)).toEqual({
        x: chart[0] - 6 - row,
        y: 300 - 6 - size,
        ...wide,
      });
      place(toolbar, chart, { insets: [{ x: right, y: 0, width: 100, height: 400 }] });
      expect(boxIn(root, toolbar.element)).toEqual({
        x: right - 6 - row,
        y: 400 - 6 - size,
        ...wide,
      });
      // One button where the row fits on no side of it.
      place(toolbar, chart, { insets: [{ x: 150, y: 0, width: row + 50, height: 400 }] });
      expect(boxIn(root, toolbar.element)).toMatchObject({ x: 150 - 6 - size, width: size });
      toolbar.dispose();
    });

    it("keep to their plot, and are left out of one too small for a button", () => {
      const [root, toolbar] = bare(7, 400, 400);
      const { element } = toolbar;
      for (const [width, height, wide] of [
        [row, size, row],
        [row + 4, size + 3, row],
        [row - 1, 200, size],
        [size, 100, size],
        [size + 5, size + 9, size],
        [size - 1, 200, 0],
        [200, size - 1, 0],
      ] as const) {
        place(toolbar, [400, 400], { plot: { x: 30, y: 40, width, height } });
        const origin = root.getBoundingClientRect();
        const { left, top, right, bottom } = element.getBoundingClientRect();
        expect(element.offsetWidth, `${width} × ${height}`).toBe(wide);
        if (wide === 0) continue;
        expect(left - origin.left).toBeGreaterThanOrEqual(30);
        expect(top - origin.top).toBeGreaterThanOrEqual(40);
        expect(right - origin.left).toBe(30 + width - Math.min(6, width - wide));
        expect(bottom - origin.top).toBe(40 + height - Math.min(6, height - size));
      }
      // Above a credit at the plot's foot, but not out of the plot.
      const plot = { x: 0, y: 200, width: 200, height: 100 };
      place(toolbar, [400, 400], { plot, credits: [{ ...plot, y: 280 }] });
      expect(element.offsetTop).toBe(280 - 6 - size);
      place(toolbar, [400, 400], { plot, credits: [plot] });
      expect(element.offsetWidth).toBe(0);
      toolbar.dispose();
    });

    it("collapse in a subplot narrower than their row, out of its neighbor", async () => {
      const chart = await mount({
        width: 2 * row - 20,
        height: 200,
        marks: ["a", "b"].map((id) => geopoint(places, { ...position, panel: id })),
        panels: panels([{ id: "a" }, { id: "b" }], columns(2, [panel("a"), panel("b")])),
        interaction: { zoom: true },
      });
      const toolbars = [
        ...chart.root.querySelectorAll<HTMLElement>("[role=toolbar]:not([aria-label=Legend])"),
      ];
      expect(toolbars).toHaveLength(2);
      for (const toolbar of toolbars) {
        expect(toolbar.getBoundingClientRect().width).toBe(size);
        expectInside(toolbar, chart.root);
      }
      expect(overlap(toolbars[0]!, toolbars[1]!)).toBe(false);
    });

    it("stay in their own subplot, wide beside narrow and short under tall", async () => {
      for (const layout of [
        columns([4, 1], [panel("a"), panel("b")]),
        rows([4, 1], [panel("a"), panel("b")]),
      ]) {
        const chart = await mount({
          width: row + 120,
          height: 300,
          marks: ["a", "b"].map((id) => geopoint(places, { ...position, panel: id })),
          panels: panels([{ id: "a" }, { id: "b" }], layout),
          interaction: { zoom: true },
        });
        const origin = chart.root.getBoundingClientRect();
        const toolbars = [
          ...chart.root.querySelectorAll<HTMLElement>("[role=toolbar]:not([aria-label=Legend])"),
        ];
        expect(toolbars).toHaveLength(2);
        chart.getPanels().forEach(({ plot }, i) => {
          const box = toolbars[i]!.getBoundingClientRect();
          const fits = Math.min(plot.width, plot.height) >= size;
          expect(box.width > 0).toBe(fits);
          if (!fits) return;
          expect(box.left - origin.left).toBeGreaterThanOrEqual(plot.x - 0.01);
          expect(box.right - origin.left).toBeLessThanOrEqual(plot.x + plot.width + 0.01);
          expect(box.top - origin.top).toBeGreaterThanOrEqual(plot.y - 0.01);
          expect(box.bottom - origin.top).toBeLessThanOrEqual(plot.y + plot.height + 0.01);
        });
      }
    });

    it("collapse in a narrow 3D chart too", async () => {
      const chart = await mount({
        width: 90,
        height: 100,
        marks: [point3d(table({ x: [1], y: [1], z: [1] }), { x: "x", y: "y", z: "z" })],
      });
      const trigger = triggerOf(chart.root);
      expectInside(trigger, chart.root);
      await userEvent.click(trigger);
      expectInside(menuOf(chart.root), chart.root);
    });
  });
}
