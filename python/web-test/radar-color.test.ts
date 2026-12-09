// A Python-built spec and its static SVG, drawn by Python's mounted runtime.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { type Browser, chromium, firefox, webkit } from "playwright";
import { beforeAll, describe, expect, it } from "vitest";
import type { Chart } from "../../packages/herceg/src/dom/chart.ts";
import type { ChartSpec } from "../../packages/herceg/src/spec/spec.ts";
import { createFirefoxAppData } from "../../scripts/browser/firefox.ts";

declare global {
  interface Window {
    hercegPython: { render(element: HTMLElement, spec: ChartSpec, buffers: string[]): Chart };
  }
}

const python = new URL("..", import.meta.url).pathname;
const runtime = readFileSync(new URL("../src/herceg/static/herceg.js", import.meta.url), "utf8");
let examples: { spec: ChartSpec; buffers: string[]; svg: string; paint: string; title: string }[];

beforeAll(() => {
  examples = JSON.parse(
    execFileSync(
      "uv",
      [
        "run",
        "--group",
        "dev",
        "python",
        "-c",
        `
import base64, json
import herceg as hg
rows = {"skill": ["a", "b", "c"], "score": [1, 2, 3]}
scale = {"color": hg.OrdinalScale(domain=["score", "Overall"], map={"score": "#111111", "Overall": "#222222"})}
settings = {"width": 480, "height": 300, "renderer": "svg", "legend": True}
charts = [
    (hg.Chart(rows, **settings, scales=scale, fields={"score": hg.FieldDisplay(label="Puntaje")}).radar("skill", "score"), "#111111", "Puntaje"),
    (hg.radar(rows, "skill", "score", label="Overall", scales=scale, **settings), "#222222", "Overall"),
    (hg.radar(rows, "skill", "score", color="#abcdef", scales=scale, **settings), "#abcdef", "score"),
    (hg.radar(rows, "skill", "score", color="#111111", **settings), "#111111", "score"),
]
result = []
for chart, paint, title in charts:
    spec, buffers = chart.to_spec()
    result.append({"spec": spec, "buffers": [base64.b64encode(b).decode("ascii") for b in buffers], "svg": chart.to_svg(), "paint": paint, "title": title})
print(json.dumps(result))
`,
      ],
      { cwd: python, encoding: "utf8" },
    ),
  );
});

const engines: Record<string, () => Promise<Browser>> = {
  chromium: () => chromium.launch({ channel: "chrome" }),
  firefox: () => firefox.launch({ env: createFirefoxAppData().env }),
  webkit: () => webkit.launch(),
};

for (const engine of process.env.HERCEG_BROWSERS?.split(",") ?? Object.keys(engines)) {
  describe(engine, () => {
    it("matches the Python static polygon, outline, points, and legend swatch", async () => {
      const browser = await engines[engine]!();
      try {
        const page = await browser.newPage();
        await page.setContent('<div id="chart" style="width:480px;height:300px"></div>');
        await page.addScriptTag({ content: runtime });
        for (const example of examples) {
          const result = await page.evaluate(async (serialized) => {
            const { spec, buffers, svg, title } = JSON.parse(serialized) as {
              spec: ChartSpec;
              buffers: string[];
              svg: string;
              title: string;
            };
            const chart = window.hercegPython.render(
              document.getElementById("chart")!,
              spec,
              buffers,
            );
            await chart.ready;
            const paints = (root: Element) =>
              [...root.querySelectorAll("path")]
                .filter((path) => path.getAttribute("fill-opacity") === "0.15")
                .map((path) => path.getAttribute("fill"));
            const polygon = paints(chart.root);
            const reference = paints(
              new DOMParser().parseFromString(svg, "image/svg+xml").documentElement,
            );
            const paths = [...chart.root.querySelectorAll("svg path")];
            const outline = paths.find(
              (path) => path.hasAttribute("stroke") && path.getAttribute("stroke-width") !== "1",
            );
            const dot = paths.find((path) => /a3 3/.test(path.getAttribute("d") ?? ""));
            const swatch = [...chart.root.querySelectorAll("button")]
              .find((button) => button.textContent?.trim() === title)
              ?.querySelector("span")?.style.backgroundColor;
            chart.destroy();
            return {
              polygon,
              reference,
              outline: outline?.getAttribute("stroke"),
              dot: dot?.getAttribute("fill"),
              swatch,
            };
          }, JSON.stringify(example));
          expect(result.polygon).toEqual([example.paint]);
          expect(result.polygon).toEqual(result.reference);
          expect(result.outline).toBe(example.paint);
          expect(result.dot).toBe(example.paint);
          const rgb = example.paint
            .slice(1)
            .match(/../g)!
            .map((pair) => Number.parseInt(pair, 16));
          expect(result.swatch).toBe(`rgb(${rgb.join(", ")})`);
        }
      } finally {
        await browser.close();
      }
    });
  });
}
