import "./interactive.ts";
import { afterEach, describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { type Chart, createChart } from "../../src/dom/chart.ts";
import { radar } from "../../src/marks/radar.ts";
import { modelOf } from "./helpers.ts";

const charts: Chart[] = [];
const hosts: HTMLElement[] = [];
afterEach(() => {
  for (const chart of charts.splice(0)) chart.destroy();
  for (const host of hosts.splice(0)) host.remove();
});

const data = table({ skill: ["a", "b", "c"], score: [1, 2, 3] });
const color = {
  type: "ordinal" as const,
  domain: ["score", "Overall"],
  map: { score: "#111111", Overall: "#222222" },
};

describe("radar polygon color", () => {
  for (const label of [undefined, "Overall"])
    it(`uses the scale's ${label ?? "score"} paint and toggles the polygon through its swatch`, async () => {
      const host = document.createElement("div");
      host.style.cssText = "width:480px;height:300px";
      document.body.append(host);
      hosts.push(host);
      const chart = createChart(host, {
        renderer: "svg",
        legend: true,
        scales: { color },
        marks: [radar(data, { category: "skill", value: "score", ...(label && { label }) })],
      });
      charts.push(chart);
      await chart.ready;
      const paint = label ? "#222222" : "#111111";
      const polygons = () => chart.root.querySelectorAll('path[fill-opacity="0.15"]');
      expect([...polygons()].map((path) => path.getAttribute("fill"))).toEqual([paint]);
      const button = [...chart.root.querySelectorAll("button")].find((button) =>
        button.textContent?.includes(label ?? "score"),
      )!;
      expect(button.querySelector("span")?.style.backgroundColor).toBe(
        label ? "rgb(34, 34, 34)" : "rgb(17, 17, 17)",
      );
      const model = modelOf(chart);
      const raw = model.items!.stepItem(undefined, 1)!;
      expect(JSON.parse(raw)).toEqual([0, label ?? "score", "a"]);
      button.click();
      chart.render();
      expect(polygons()).toHaveLength(0);
      expect(model.inspectItem(raw)).toBeUndefined();
      button.click();
      chart.render();
      expect([...polygons()].map((path) => path.getAttribute("fill"))).toEqual([paint]);
      expect(model.items?.stepItem(undefined, 1)).toBe(raw);
    });
  it("keeps an empty polygon's named swatch and visibility when data arrives", async () => {
    const host = document.createElement("div");
    host.style.cssText = "width:480px;height:300px";
    document.body.append(host);
    hosts.push(host);
    const empty = table({ skill: category([]), score: [] as number[] });
    const chart = createChart(host, {
      renderer: "svg",
      legend: true,
      fields: { score: { label: "Puntaje" } },
      scales: { color },
      marks: [radar(empty, { category: "skill", value: "score", color: "#abcdef" })],
    });
    charts.push(chart);
    await chart.ready;
    const button = [...chart.root.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Puntaje",
    )!;
    expect(button.querySelector("span")?.style.backgroundColor).toBe("rgb(171, 205, 239)");
    button.click();
    chart.render();
    empty.append({ skill: ["a", "b", "c"], score: [1, 2, 3] });
    chart.render();
    expect(chart.root.querySelectorAll('path[fill-opacity="0.15"]')).toHaveLength(0);
    button.click();
    chart.render();
    expect(chart.getHiddenKeys()).toEqual([]);
    expect(JSON.parse(modelOf(chart).items!.stepItem(undefined, 1)!)).toEqual([0, "score", "a"]);
    expect(chart.root.querySelector('path[fill-opacity="0.15"]')?.getAttribute("fill")).toBe(
      "#abcdef",
    );
    expect(button.querySelector("span")?.style.backgroundColor).toBe("rgb(171, 205, 239)");
  });
});
