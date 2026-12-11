import { afterEach, describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { type Chart, createChart } from "../../src/dom/chart.ts";
import { measurer } from "../../src/dom/measurers.ts";
import { legend } from "../../src/guides/options.ts";
import { panel, rows } from "../../src/layout.ts";
import { line } from "../../src/marks/line.ts";
import { rangeNavigator } from "../../src/model/navigator.ts";
import { panels } from "../../src/model/panels.ts";
import { EXPORT_SCENE, type ExportsScene } from "../../src/render/export-scene.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { guidesOf, type Scene } from "../../src/scene/scene.ts";
import { contractTest } from "../helpers/contracts.ts";

// Allow ResizeObserver and its scheduled frame more than the default 1 s on loaded CI.
const resizePoll = { timeout: 5000 };

const mounted: Chart[] = [];
afterEach(() => {
  for (const chart of mounted.splice(0)) {
    const host = chart.root.parentElement;
    chart.destroy();
    host?.remove();
  }
});
const data = table({ t: [0, 1, 2], North: [1, 2, 3], South: [3, 2, 1] });
const scene = (chart: Chart) => (chart as unknown as ExportsScene)[EXPORT_SCENE]((s: Scene) => s);
const buttons = (chart: Chart) =>
  [...chart.root.querySelectorAll("button")].filter((b) =>
    ["North", "South"].includes(b.textContent ?? ""),
  );
const svgLabels = (svg: string, names = ["North", "South"]) =>
  [...new DOMParser().parseFromString(svg, "image/svg+xml").querySelectorAll("text")]
    .filter((t) => names.includes(t.textContent ?? ""))
    .map((t) => t.textContent);

describe("a mounted legend's share", () => {
  it.each(["top", "bottom", "left", "right"] as const)(
    "omitting a %s chart legend preserves the plots and navigator",
    async (side) => {
      const names = Array.from({ length: 12 }, (_, i) => `Series ${i}`);
      const values: Record<string, number[]> = {
        t: [0, 1, 2],
        ...Object.fromEntries(names.map((name, i) => [name, [i, i + 1, i + 2]])),
      };
      const data = table(values);
      for (const count of [1, 2]) {
        for (const navigator of [false, true]) {
          const host = document.createElement("div");
          host.style.cssText = `width:240px;height:${count === 1 ? 160 : 300}px`;
          document.body.append(host);
          const config = {
            animation: false as const,
            padding: 0,
            legend: false as const,
            x: { show: false },
            y: { show: false },
            panels: panels(
              rows(
                Array(count).fill(1),
                Array.from({ length: count }, (_, i) => panel(`p${i}`)),
              ),
            ),
            marks: Array.from({ length: count }, (_, i) =>
              line(data, { x: "t", y: names, panel: `p${i}` }),
            ),
            ...(navigator && { navigator: rangeNavigator({ height: 48 }) }),
          };
          const chart = createChart(host, config);
          mounted.push(chart);
          for (let loading = chart.loading; loading; loading = chart.loading) await loading;
          chart.render();
          const without = scene(chart);
          chart.update({
            ...config,
            guides: [legend({ place: { side }, columns: 1, maxShare: 0.01 })],
          });
          for (let loading = chart.loading; loading; loading = chart.loading) await loading;
          chart.render();
          expect(guidesOf(scene(chart), "legend")).toHaveLength(0);
          expect(
            [...chart.root.querySelectorAll("button")].filter((b) =>
              names.includes(b.textContent ?? ""),
            ),
          ).toHaveLength(0);
          expect(scene(chart).panels.map((p) => p.plot)).toEqual(without.panels.map((p) => p.plot));
          expect(svgLabels(chart.toSVG(), names)).toHaveLength(0);
        }
      }
    },
  );

  it.each([false, true])(
    "returns focus to the chart when a focused legend disappears (another=%s)",
    async (another) => {
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;left:0;top:0;width:640px;height:400px";
      document.body.append(host);
      const chart = createChart(host, {
        animation: false,
        marks: [line(data, { x: "t", y: ["North", "South"] })],
        legend: false,
        guides: [
          legend({ id: "limited", columns: 1, maxShare: 0.2 }),
          ...(another ? [legend({ id: "kept" })] : []),
        ],
      });
      mounted.push(chart);
      for (let loading = chart.loading; loading; loading = chart.loading) await loading;
      chart.render();
      await expect.poll(() => buttons(chart).length).toBe(another ? 4 : 2);
      buttons(chart)[0]!.focus();
      expect(document.activeElement).toBe(buttons(chart)[0]);
      host.style.width = "240px";
      host.style.height = "160px";
      await expect.poll(() => buttons(chart).length, resizePoll).toBe(another ? 2 : 0);
      expect(document.activeElement).toBe(chart.root);
    },
  );

  it("keeps the surviving legend's buttons and focus as other legends disappear and return", async () => {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:0;top:0;width:640px;height:400px";
    document.body.append(host);
    const chart = createChart(host, {
      animation: false,
      marks: [line(data, { x: "t", y: ["North", "South"] })],
      legend: false,
      guides: [legend({ id: "limited", columns: 1, maxShare: 0.2 }), legend({ id: "kept" })],
    });
    mounted.push(chart);
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    chart.render();
    await expect.poll(() => buttons(chart).length).toBe(4);
    const kept = buttons(chart)[2]!;
    kept.focus();
    for (const [width, height, count] of [
      [240, 160, 2],
      [640, 400, 4],
      [240, 160, 2],
    ] as const) {
      host.style.width = `${width}px`;
      host.style.height = `${height}px`;
      await expect.poll(() => buttons(chart).length, resizePoll).toBe(count);
      expect(buttons(chart)).toContain(kept);
      expect(document.activeElement).toBe(kept);
    }
  });

  contractTest("legend.max-share.resize", async () => {
    for (const side of ["top", "bottom", "left", "right"] as const) {
      for (const asGuide of [false, true]) {
        const host = document.createElement("div");
        host.style.cssText = "position:fixed;left:0;top:0;width:640px;height:400px";
        document.body.append(host);
        const options = { place: { side }, columns: 1, maxShare: 0.2 };
        const config = {
          animation: false as const,
          renderer: "svg" as const,
          marks: [line(data, { x: "t", y: ["North", "South"] })],
          ...(asGuide
            ? { legend: false as const, guides: [legend(options)] }
            : { legend: options }),
        };
        const chart = createChart(host, config);
        mounted.push(chart);
        for (let loading = chart.loading; loading; loading = chart.loading) await loading;
        chart.render();
        await expect.poll(() => buttons(chart).length).toBe(2);
        buttons(chart)[0]!.click();
        chart.render();
        const hidden = chart.getHiddenKeys();
        expect(hidden).toHaveLength(1);
        const external = chart.getLegend();
        for (const [width, height, count] of [
          [240, 160, 0],
          [640, 400, 2],
          [240, 160, 0],
          [640, 400, 2],
        ] as const) {
          host.style.width = `${width}px`;
          host.style.height = `${height}px`;
          await expect
            .poll(() => buttons(chart).length, {
              ...resizePoll,
              message: `${side} guide=${asGuide} ${width}x${height}`,
            })
            .toBe(count);
          expect(guidesOf(scene(chart), "legend").flatMap((g) => g.entries)).toHaveLength(count);
          expect(svgLabels(chart.toSVG())).toHaveLength(count);
          expect(
            svgLabels(
              renderToSVG({ ...config, width, height }, { measureText: measurer(document) }),
            ),
          ).toHaveLength(count);
          expect(chart.getHiddenKeys()).toEqual(hidden);
          expect(chart.getLegend()).toEqual(external);
          if (count) expect(buttons(chart)[0]!.getAttribute("aria-pressed")).toBe("false");
        }
        // An external control can show a series while its built-in legend is absent.
        host.style.width = "240px";
        host.style.height = "160px";
        await expect.poll(() => buttons(chart).length, resizePoll).toBe(0);
        chart.setVisibility(hidden, true);
        chart.render();
        expect(chart.getHiddenKeys()).toEqual([]);
      }
    }
  });
});
