// The control buttons share one toolbar across maps, networks, trees and 3D
// views, sized for the page's primary pointer: here a mouse, whose cases a
// finger's page proves too (touch/controls.test.ts).
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { table } from "../../src/data/table.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { line } from "../../src/marks/line.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { pageOrigin, realMouse } from "./helpers.ts";
import { frame, host, mount } from "./interaction/helpers.ts";
import {
  actionsOf,
  expectInside,
  leaveMouse,
  menuOf,
  shops,
  toolbarCases,
  toolbarOf,
  triggerOf,
} from "./toolbar-cases.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

it("has a page whose primary pointer is not a finger", () => {
  expect(matchMedia("(pointer: coarse)").matches).toBe(false);
});

toolbarCases(24, 16);

it("takes the size of the primary pointer as the chart is next drawn", async () => {
  // A tablet's trackpad, taken away and given back.
  const pointer = { matches: false } as MediaQueryList;
  const { matchMedia } = window;
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query === "(pointer: coarse)" ? pointer : matchMedia.call(window, query),
  );
  const chart = await mount({
    width: 300,
    height: 200,
    marks: [shops],
    interaction: { zoom: true },
  });
  const zoomIn = () => actionsOf(chart.root)[0]!.getBoundingClientRect();
  expect(zoomIn().width).toBe(24);
  // Seven buttons of 44 px do not fit in 300, and become the menu's.
  Object.assign(pointer, { matches: true });
  chart.update({ height: 210 });
  chart.render();
  expect(triggerOf(chart.root).getBoundingClientRect().width).toBe(44);
  await userEvent.click(triggerOf(chart.root));
  expect(zoomIn().height).toBeGreaterThanOrEqual(44);
  expectInside(menuOf(chart.root), chart.root);
  Object.assign(pointer, { matches: false });
  chart.update({ height: 200 });
  chart.render();
  expect(triggerOf(chart.root)).toBeNull();
  expect([zoomIn().width, zoomIn().height]).toEqual([24, 24]);
  expect(chart.root.contains(document.activeElement)).toBe(true);
});

it("is looked for as the pointer moves only in charts that may have one", async () => {
  const looked = vi.spyOn(Element.prototype, "closest");
  const looksIn = async (marks: Parameters<typeof mount>[0]["marks"]) => {
    const chart = await mount({ width: 300, height: 200, marks, interaction: { zoom: true } });
    const { left, top } = chart.root.getBoundingClientRect();
    looked.mockClear();
    chart.root.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, clientX: left + 150, clientY: top + 90 }),
    );
    return looked.mock.calls.some(([selector]) => /role=(menu|toolbar)/.test(selector));
  };
  expect(await looksIn([shops])).toBe(true);
  expect(await looksIn([line(table({ t: [0, 1], v: [1, 2] }), { x: "t", y: "v" })])).toBe(false);
});

it("leaves the points under its buttons to read, though not those under its menu", async () => {
  const lon: number[] = [];
  const lat: number[] = [];
  for (let x = -60; x <= 60; x += 2)
    for (let y = -60; y <= 60; y += 2) {
      lon.push(x);
      lat.push(y);
    }
  const chart = await mount({
    width: 300,
    height: 300,
    marks: [geopoint(table({ lon, lat }), { longitude: "lon", latitude: "lat", radius: 6 })],
    projection: "mercator",
    interaction: { zoom: true },
  });
  const { root } = chart;
  let read = false;
  chart.on("hover", ({ inspection }) => {
    read = !!inspection;
  });
  /** Whether the pointer on a control reads a point drawn under it. */
  const reads = async (control: HTMLElement) => {
    const page = pageOrigin(control);
    const { x, y } = control.getBoundingClientRect();
    const chartBox = root.getBoundingClientRect();
    const spots: [number, number][] = [];
    for (let dx = 4; dx < control.offsetWidth; dx += 4)
      for (let dy = 4; dy < control.offsetHeight; dy += 4) spots.push([dx, dy]);
    const drawn = spots.find(([dx, dy]) => chart.inspect(x + dx - chartBox.x, y + dy - chartBox.y));
    expect(drawn).toBeDefined();
    const [dx, dy] = drawn!;
    await realMouse({ type: "move", x: page.x + dx, y: page.y + dy });
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    await frame();
    chart.render();
    return read;
  };
  expect(await reads(actionsOf(root)[3]!)).toBe(true);
  // Too narrow for the row, the chart has one button, which reads as well.
  chart.update({ width: 170, height: 200 });
  chart.render();
  expect(await reads(triggerOf(root))).toBe(true);
  await userEvent.click(triggerOf(root));
  expect(menuOf(root).hidden).toBe(false);
  expect(await reads(actionsOf(root)[3]!)).toBe(false);
});

for (const place of ["the page", "a shadow root"])
  it(`takes no click of a captured press that reaches it, in ${place}`, async () => {
    const outer = host(300, 200);
    const inner = document.createElement("div");
    const within = place === "the page" ? outer : outer.attachShadow({ mode: "open" });
    within.append(inner);
    const cloud = table({ x: [0, 1], y: [1, 0], z: [0, 1] });
    const chart = await mount(
      { width: 300, height: 200, marks: [point3d(cloud, { x: "x", y: "y", z: "z" })] },
      inner,
    );
    const clicks: unknown[] = [];
    chart.on("click", (click) => clicks.push(click));
    const button = actionsOf(chart.root)[0]!;
    const origin = pageOrigin(button);
    const x = origin.x + button.offsetWidth / 2;
    const mouse = (type: "move" | "press" | "release", dy: number) =>
      realMouse({ type, x, y: origin.y + dy });
    /** Pressed a pixel above the button, moved, and released where the last move left it. */
    const press = async (...offsets: number[]) => {
      await mouse("move", -1);
      await mouse("press", -1);
      for (const dy of offsets) await mouse("move", dy);
      await mouse("release", offsets.at(-1) ?? -1);
      await frame();
    };
    const camera = chart.getCamera();
    // Moves too short to turn the chart, whose events the chart's root gets.
    await press(1);
    await press(1, -1);
    expect(clicks).toEqual([]);
    expect(chart.getCamera()).toEqual(camera);
    await press();
    expect(clicks).toHaveLength(1);
    // A longer one turns it, over the button and beyond, until released; no
    // page is asked what is under it, nor under a pointer that presses nothing.
    const asked = vi.spyOn(outer.shadowRoot ?? document, "elementFromPoint");
    await press(-20, 10, -40, 12);
    const turned = chart.getCamera();
    expect(turned).not.toEqual(camera);
    await mouse("move", -30);
    await frame();
    expect(chart.getCamera()).toEqual(turned);
    expect(asked).not.toHaveBeenCalled();
    expect(clicks).toHaveLength(1);
    await press();
    expect(clicks).toHaveLength(2);
  });

it("stays shown while the focus is in a chart in a shadow root", async () => {
  await leaveMouse();
  const outer = host(300, 200);
  const inner = document.createElement("div");
  outer.attachShadow({ mode: "open" }).append(inner);
  const chart = await mount(
    { width: 300, height: 200, marks: [shops], interaction: { zoom: true } },
    inner,
  );
  expect(toolbarOf(chart.root).style.opacity).toBe("0");
  chart.root.focus();
  expect(toolbarOf(chart.root).style.opacity).toBe("1");
  chart.root.dispatchEvent(new PointerEvent("pointerleave"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(toolbarOf(chart.root).style.opacity).toBe("1");
  chart.root.blur();
  await expect.poll(() => toolbarOf(chart.root).style.opacity).toBe("0");
});
