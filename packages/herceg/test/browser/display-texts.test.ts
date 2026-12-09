// A field display's mapped text in the live chart: on a canvas and in SVG,
// the figure's description, the legend's buttons, the tooltip with its
// fields (a missing value written as the display's missing text), and what
// the live region says as the keyboard moves name no mapped key.
import { afterEach, describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { axis } from "../../src/guides/options.ts";
import { bar } from "../../src/marks/bar.ts";
import { point } from "../../src/marks/point.ts";
import { facet } from "../../src/model/facet.ts";

const KEYS = ["KEY_ALPHA", "KEY_BETA", "KEY_GAMMA"];
const fields = [
  {
    match: { field: ["g", "h"] },
    missing: "Unknown",
    mappings: KEYS.map((value, i) => ({ value, text: ["Apples", "Bananas", "Cherries"][i]! })),
  },
  { match: "v", format: { style: "unit" as const, unit: "kilobyte" as const } },
];
const [A, B, C] = KEYS as [string, string, string];
const rows = table({
  g: category([A, B, C, A]),
  // Row 3, of series A (which the keyboard walks), misses h.
  h: category([B, C, A, null]),
  x: [1, 2, 3, 4],
  v: [3, 5, 2, 6],
});

const charts: Chart[] = [];
afterEach(() => {
  for (const chart of charts.splice(0)) {
    chart.destroy();
    chart.root.parentElement?.remove();
  }
});

function mount(options: ChartOptions): Chart {
  const host = document.createElement("div");
  host.style.cssText = "width:600px;height:320px";
  document.body.append(host);
  const chart = createChart(host, options);
  charts.push(chart);
  return chart;
}

/** What the chart's element says to people: its text, and its labels and descriptions. */
function said(root: Element): string {
  const attributes = [...root.querySelectorAll("*")].flatMap((element) =>
    ["aria-label", "aria-description", "aria-roledescription", "title", "alt"].flatMap(
      (name) => element.getAttribute(name) ?? [],
    ),
  );
  return `${root.textContent} ${attributes.join(" ")}`;
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

describe("field displays' text in the live chart", () => {
  it.each(["canvas", "svg"] as const)(
    "%s: writes no mapped key in its description, legend, tooltip, or announcements",
    async (renderer) => {
      const chart = mount({
        renderer,
        locale: "en-US",
        fields,
        marks: [point(rows, { x: "x", y: "v", color: "g", tooltip: { fields: ["h"] } })],
      });
      await chart.loading;
      chart.root.focus();
      const heard: string[] = [];
      const tooltips: string[] = [];
      for (let i = 0; i < 4; i++) {
        chart.root.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        );
        await frame();
        heard.push(chart.root.querySelector("[aria-live]")!.textContent ?? "");
        tooltips.push(said(chart.root));
      }
      const all = [...heard, ...tooltips].join("\n");
      expect(KEYS.filter((key) => all.includes(key))).toEqual([]);
      // The row missing h says the display's missing text; values take their format.
      expect(all).toContain("Unknown");
      expect(all).toContain("kB");
      expect(all).toContain("Apples");
    },
  );

  it("labels every band and names facets by their text", async () => {
    const chart = mount({
      renderer: "svg",
      locale: "en-US",
      fields,
      facet: facet("h"),
      guides: [axis({ scale: "x", labels: { overlap: "show" } })],
      marks: [bar(rows, { x: "g", y: "v" })],
    });
    await chart.loading;
    await frame();
    const written = said(chart.root);
    expect(KEYS.filter((key) => written.includes(key))).toEqual([]);
    expect(written).toContain("Cherries");
  });
});
