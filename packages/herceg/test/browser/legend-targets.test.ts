// Legend entries of a chart's own that target marks whole: marks of
// series, marks drawing their own layout, and marks of no series (a
// dendrogram), and the swatches annotations' entries draw.
import "./interactive.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { legend } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { dendrogram } from "../../src/marks/dendrogram.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { graph } from "../../src/marks/graph.ts";
import { line } from "../../src/marks/line.ts";
import type { Mark } from "../../src/marks/mark.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { text } from "../../src/marks/text.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { guidesOf } from "../../src/scene/scene.ts";
import { contractTest } from "../helpers/contracts.ts";
import { modelOf } from "./helpers.ts";

let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:640px;height:400px";
  document.body.append(host);
});
afterEach(() => host.remove());

const shares = table({ k: category(["a", "b"]), v: [1, 2] });
const links = table({ from: ["a", "b"], to: ["b", "c"] });
const cloud = table({ x: [0, 1], y: [1, 0], z: [0, 1] });
const merges = table({ first: [0, 2, 4], second: [1, 3, 5], height: [1, 2, 3] });

const mine = { entries: [{ key: "mine", label: "Mine", targets: [{ mark: "m" }] }] };

/**
 * How many items the chart's panels draw, by geometry: its count, or one
 * for a geometry without one. A 3D chart's box is not the mark's.
 */
function drawn(chart: Chart): number {
  const scene = modelOf(chart).scene(estimateText);
  return scene.panels
    .flatMap((panel) => panel.marks)
    .filter(({ key }) => !String(key).startsWith("box-"))
    .reduce((n, geometry) => n + ((geometry as { count?: number }).count ?? 1), 0);
}

async function mount(options: ChartOptions): Promise<Chart> {
  const chart = createChart(host, { locale: "en-US", renderer: "svg", ...options });
  await chart.loading;
  chart.render();
  return chart;
}

const press = (chart: Chart, label: string) => {
  [...chart.root.querySelectorAll("button")].find((b) => b.textContent === label)!.click();
  chart.render();
};

describe("an entry of the chart's own targeting a mark", () => {
  it.each<[string, () => Mark]>([
    ["pie", () => pie(shares, { category: "k", value: "v", id: "m" }) as never],
    ["treemap", () => treemap(shares, { path: ["k"], value: "v", id: "m" }) as never],
    ["graph", () => graph(links, { source: "from", target: "to", id: "m" }) as never],
    ["point3d", () => point3d(cloud, { x: "x", y: "y", z: "z", id: "m" }) as never],
  ])("hide a %s, which draws its own layout, whole", async (_, make) => {
    const chart = await mount({ marks: [make()], legend: mine });
    expect(drawn(chart)).toBeGreaterThan(0);
    press(chart, "Mine");
    expect(chart.getHiddenKeys()).toEqual(['{"mark":"m"}']);
    expect(drawn(chart)).toBe(0);
    chart.destroy();
  });

  it("hide a dendrogram, which has no series, whole", async () => {
    const leaves = table({ leaf: category(["a", "b", "c", "d"]), v: [1, 2, 3, 4] });
    const chart = await mount({
      marks: [
        bar(leaves, { x: "leaf", y: "v" }),
        dendrogram(merges, {
          first: "first",
          second: "second",
          height: "height",
          leaves: ["a", "b", "c", "d"],
          id: "m",
        }),
      ],
      guides: [legend({ include: [], ...mine })],
    });
    expect(drawn(chart)).toBeGreaterThan(4);
    press(chart, "Mine");
    // The four bars alone.
    expect(drawn(chart)).toBe(4);
    chart.destroy();
  });

  it("settle loading with the refusal of a target no mark is, found once a layout's code loads", async () => {
    const chart = createChart(host, {
      locale: "en-US",
      marks: [graph(links, { source: "from", target: "to" })],
      legend: { entries: [{ key: "x", label: "X", targets: [{ mark: "zz" }] }] },
    });
    const settled = await Promise.race([
      (chart.loading ?? Promise.resolve()).then(
        () => "resolved",
        () => "rejected",
      ),
      new Promise((resolve) => setTimeout(() => resolve("pending"), 3000)),
    ]);
    expect(settled).not.toBe("pending");
    chart.destroy();
  });
});

describe("an annotation's entry", () => {
  it("show text in the color its label draws in", async () => {
    const chart = await mount({
      marks: [
        line(cloud, { x: "x", y: "y" }),
        text({
          x: 0.5,
          y: 0.5,
          label: { text: "Note", style: { color: "#9467bd" } },
          legend: true,
        }),
      ],
    });
    const [legendGuide] = guidesOf(modelOf(chart).scene(estimateText), "legend");
    expect(legendGuide!.entries.find(({ label }) => label === "Note")?.color).toBe("#9467bd");
    chart.destroy();
  });
});

describe("legend: false", () => {
  it.each(["map", "points"])(
    "removes %s keys, DOM and hit targets, keeping external controls",
    async (kind) => {
      const data = table({ x: [0, 1], y: [1, 2], n: [100, 200], kind: category(["A", "B"]) });
      const marks =
        kind === "map"
          ? [geopoint(data, { longitude: "x", latitude: "y", size: "n", series: "kind" })]
          : [point(data, { x: "x", y: "y", size: "n", series: "kind" })];
      const chart = await mount({ marks, legend: false, animation: false });
      try {
        const external = chart.getLegend();
        expect(external).toHaveLength(2);
        expect(chart.root.querySelectorAll("button")).toHaveLength(0);
        expect(modelOf(chart).legendSummaries()).toEqual([]);
        chart.update({ legend: true });
        for (let loading = chart.loading; loading; loading = chart.loading) await loading;
        chart.render();
        const button = chart.root.querySelector("button")!;
        const rect = button.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const clicks: (string | undefined)[] = [];
        chart.on("click", ({ target }) => clicks.push(target?.kind));
        chart.update({ legend: false });
        chart.render();
        const group = chart.root.querySelector<HTMLElement>('[aria-label="Legend"]')!;
        expect(group.hidden).toBe(true);
        expect(group.childElementCount).toBe(0);
        expect(chart.root.querySelectorAll("button")).toHaveLength(0);
        const scene = modelOf(chart).scene(estimateText);
        for (const key of ["legend", "key", "ramp"] as const)
          expect(guidesOf(scene, key)).toEqual([]);
        const description = chart.root.querySelector(
          `#${chart.root.getAttribute("aria-describedby")}`,
        )!;
        await expect
          .poll(() => description.textContent, { timeout: 3000 })
          .not.toContain("Size shows");
        expect(
          [...chart.root.querySelectorAll("svg text")].map((t) => t.textContent),
        ).not.toContain("n");
        // A click at an old button's position no longer reports a legend entry.
        document.elementFromPoint(x, y)!.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            clientX: x,
            clientY: y,
          }),
        );
        expect(clicks).toEqual([]);
        expect(chart.getLegend()).toEqual(external);
        expect(chart.getHiddenKeys()).toEqual([]);
        chart.setVisibility([external[0]!.key], false);
        chart.render();
        expect(chart.getHiddenKeys()).toContain(external[0]!.key);
        expect(chart.getLegend().map(({ color }) => color)).toEqual(
          external.map(({ color }) => color),
        );
        expect(chart.root.querySelectorAll("button")).toHaveLength(0);
      } finally {
        chart.destroy();
      }
    },
  );
});

describe("legend exclude", () => {
  contractTest(
    "legend.exclude.live",
    async () => {
      for (const kind of ["a map", "points"]) {
        const data = table({ x: [0, 1], y: [1, 2], n: [100, 200], kind: category(["A", "B"]) });
        const options = { size: "n", series: "kind", id: "m" } as const;
        const marks =
          kind === "a map"
            ? [geopoint(data, { longitude: "x", latitude: "y", ...options })]
            : [point(data, { x: "x", y: "y", ...options })];
        const size = { mark: "m", channel: "size" } as const;
        const chart = await mount({ marks, legend: { exclude: [size] }, animation: false });
        try {
          const texts = () =>
            [...chart.root.querySelectorAll("svg text")].map((t) => t.textContent);
          const description = chart.root.querySelector(
            `#${chart.root.getAttribute("aria-describedby")}`,
          )!;
          expect(texts()).not.toContain("n");
          expect([...chart.root.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
            "A",
            "B",
          ]);
          await expect.poll(() => description.textContent, { timeout: 3000 }).toMatch(/^\S/);
          expect(description.textContent).not.toContain("Size shows");
          expect(guidesOf(modelOf(chart).scene(estimateText), "key")).toEqual([]);
          // Its entries still hide and show what they stand for.
          press(chart, "A");
          expect(chart.getHiddenKeys()).toHaveLength(1);
          press(chart, "A");
          expect(chart.getHiddenKeys()).toEqual([]);
          // Left out whole, the mark leaves no button, while its entries stay the chart's.
          const external = chart.getLegend();
          chart.update({ legend: { exclude: [{ mark: "m" }] } });
          for (let loading = chart.loading; loading; loading = chart.loading) await loading;
          chart.render();
          expect(chart.root.querySelectorAll("button")).toHaveLength(0);
          expect(chart.getLegend()).toEqual(external);
          // Listed again, the key comes back.
          chart.update({ legend: { include: [size] } });
          for (let loading = chart.loading; loading; loading = chart.loading) await loading;
          chart.render();
          expect(texts()).toContain("n");
          await expect
            .poll(() => description.textContent, { timeout: 3000 })
            .toContain("Size shows n");
        } finally {
          chart.destroy();
        }
      }
    },
    "a legend leaves a size key out of the chart's DOM and description, its entries' buttons hiding and showing what they did",
  );
});
