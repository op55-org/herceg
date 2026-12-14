// The control buttons share one toolbar across maps, networks, trees and 3D views.
import "./interactive.ts";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { table } from "../../src/data/table.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { frame, mount } from "./interaction/helpers.ts";

const shops = geopoint(table({ lon: [2, 151, -74], lat: [49, -34, 41] }), {
  longitude: "lon",
  latitude: "lat",
});
const control = "button[aria-haspopup=menu]";
const active = () => document.activeElement?.getAttribute("aria-label");

function inside(element: Element, root: Element) {
  const box = root.getBoundingClientRect();
  const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
  expect(Math.min(width, height)).toBeGreaterThan(0);
  expect(
    Math.min(left - box.left, top - box.top, box.right - right, box.bottom - bottom),
  ).toBeGreaterThanOrEqual(-0.01);
}

describe("the toolbar in a narrow chart", () => {
  for (const [width, height] of [
    [120, 90],
    [80, 80],
  ] as const)
    it(`keeps the map menu and its scroll area inside ${width} × ${height}`, async () => {
      const chart = await mount({
        width,
        height,
        renderer: "canvas",
        marks: [shops],
        projection: { type: "mercator", fit: "world" },
        basemap: {
          tiles: "/tiles/light/{z}/{x}/{y}.png",
          attribution: { text: "Local map credit" },
        },
        interaction: { zoom: true },
      });
      const next = document.createElement("input");
      chart.root.after(next);
      chart.root.focus();
      const toolbar = chart.root.querySelector<HTMLElement>("[role=toolbar]")!;
      inside(toolbar, chart.root);
      expect(toolbar.getBoundingClientRect().width).toBe(24);
      const trigger = toolbar.querySelector<HTMLElement>(control)!;
      trigger.focus();
      await userEvent.keyboard("{ArrowDown}");
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      const menu = toolbar.querySelector<HTMLElement>("[role=menu]")!;
      inside(menu, chart.root);
      expect(menu.scrollHeight).toBeGreaterThan(menu.clientHeight);
      expect(active()).toBe("Zoom in");
      await userEvent.keyboard("{ArrowUp}");
      expect(active()).toBe("Show the whole map");
      expect(menu.scrollTop).toBeGreaterThan(0);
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
    });

  it("collapses and expands on resize, keeping the row's actions, order and toggle state", async () => {
    const chart = await mount({
      width: 400,
      height: 180,
      marks: [shops],
      interaction: { zoom: true, brush: "lasso" },
    });
    const toolbar = chart.root.querySelector<HTMLElement>("[role=toolbar]")!;
    const names = () =>
      [...toolbar.querySelectorAll<HTMLButtonElement>("button:not([aria-haspopup])")].map((b) =>
        b.getAttribute("aria-label"),
      );
    const row = names();
    expect(row[0]).toBe("Lasso");
    toolbar.querySelector("button")!.focus();
    chart.update({ width: 120 });
    chart.render();
    const trigger = toolbar.querySelector<HTMLElement>(control)!;
    expect(document.activeElement).toBe(trigger);
    await userEvent.click(trigger);
    await userEvent.click(trigger);
    await frame();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(trigger);
    expect(names()).toEqual(row);
    const lasso = toolbar.querySelector<HTMLElement>("[role=menuitemcheckbox]")!;
    expect(lasso.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(lasso);
    expect(lasso.getAttribute("aria-checked")).toBe("false");
    chart.update({ width: 400 });
    chart.render();
    expect(toolbar.querySelector(control)).toBeNull();
    expect(names()).toEqual(row);
    expect(toolbar.querySelector("button")!.getAttribute("aria-pressed")).toBe("false");
    inside(toolbar, chart.root);
  });

  it("leaves the buttons out where even one cannot fit, keeping the keys", async () => {
    const chart = await mount({
      width: 120,
      height: 90,
      marks: [shops],
      interaction: { zoom: true },
    });
    const toolbar = chart.root.querySelector<HTMLElement>("[role=toolbar]")!;
    await userEvent.click(toolbar.querySelector<HTMLElement>(control)!);
    expect(active()).toBe("Zoom in");
    chart.update({ height: 20 });
    chart.render();
    expect(getComputedStyle(toolbar).display).toBe("none");
    expect(document.activeElement).toBe(chart.root);
    await userEvent.keyboard("{+}");
    await frame();
    expect(chart.getViewport().x).not.toBeNull();
    chart.update({ width: 20, height: 100 });
    chart.render();
    expect(getComputedStyle(toolbar).display).toBe("none");
    chart.update({ width: 24, height: 24 });
    chart.render();
    inside(toolbar, chart.root);
  });

  it("collapses the chart-wide 3D controls too", async () => {
    const chart = await mount({
      width: 90,
      height: 100,
      marks: [point3d(table({ x: [1], y: [1], z: [1] }), { x: "x", y: "y", z: "z" })],
    });
    const trigger = chart.root.querySelector<HTMLElement>(control)!;
    inside(trigger, chart.root);
    await userEvent.click(trigger);
    inside(chart.root.querySelector("[role=menu]")!, chart.root);
  });
});
