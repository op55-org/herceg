import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { describeInspection } from "../../src/dom/tooltip.ts";
import { estimateText } from "../../src/layout/text.ts";
import { custom } from "../../src/marks/custom.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { line } from "../../src/marks/line.ts";
import { text } from "../../src/marks/text.ts";
import { describeChart } from "../../src/model/describe.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { mapData } from "../helpers/empty-values.ts";

function build(config: ChartConfig) {
  const model = new ChartModel({ locale: "en-US", ...config }, undefined, staticCompilers());
  model.setSize(480, 320, 1);
  model.scene(estimateText);
  return model;
}

const titles = (svg: string) =>
  [...svg.matchAll(/<title>([^<]*)<\/title>/g)].map(([, value]) =>
    value!.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code))),
  );

describe("rows without value text", () => {
  it("titles Novi's ground by name alone and keeps the cities' values and item list", () => {
    const { ground, cities } = mapData();
    const marks = [
      geoshape(ground, { labelField: "name" }),
      geopoint(cities, {
        longitude: "lon",
        latitude: "lat",
        size: "customers",
        labelField: "city",
      }),
    ];
    const output = renderToSVG(
      { width: 480, height: 320, marks },
      { tooltip: "title", report: "items" },
    );
    expect(titles(output.output)).toEqual([
      "Region\nCroatia",
      "Region\nSerbia",
      "customers\nZagreb: 340",
      "customers\nSplit: 150",
    ]);
    expect(output.unlisted).toEqual([]);
    expect(output.items.map(({ mark, row, rows }) => ({ mark, row, rows }))).toEqual([
      { mark: 0, row: 0, rows: [0] },
      { mark: 0, row: 1, rows: [1] },
      { mark: 1, row: 0, rows: [0] },
      { mark: 1, row: 1, rows: [1] },
    ]);
    const model = build({ marks });
    const result = model.items!.result()!;
    expect(
      Array.from({ length: result.count }, (_, i) => {
        const item = result.item(i);
        return describeInspection(model.inspectItem(item.key)!);
      }),
    ).toEqual([
      "Region. Croatia",
      "Region. Serbia",
      "customers. Zagreb: 340",
      "customers. Split: 150",
    ]);
    expect(describeChart(model)).toContain("Map of 2 regions.");
  });

  it("keeps names when a value formatter or field mapping writes empty text", () => {
    const data = table({ x: [1, 2, 3], value: [0, 4, 8], note: ["", "yes", " "] });
    const options = {
      width: 480,
      height: 320,
      marks: [line(data, { x: "x", y: "value", tooltip: { fields: ["note"] } })],
    };
    expect(
      titles(renderToSVG({ ...options, y: { tooltipFormat: () => "" } }, { tooltip: "title" })),
    ).toEqual(["1\nvalue, note", "2\nvalue, note: yes", "3\nvalue, note:  "]);
    expect(
      titles(
        renderToSVG(
          {
            ...options,
            fields: { value: { mappings: [{ value: 4, text: "" }] } },
          },
          { tooltip: "title" },
        ),
      ),
    ).toEqual(["1\nvalue: 0, note", "2\nvalue, note: yes", "3\nvalue: 8, note:  "]);
  });

  it("reads a custom mark's label alone and preserves text annotations", () => {
    const data = table({ x: [1, 2], y: [3, 4] });
    const model = build({
      marks: [
        custom(data, {
          x: "x",
          y: "y",
          label: "Launch",
          pointText: () => "",
          draw({ series, x, y, item, circle }) {
            for (const s of series)
              for (let k = 0; k < s.length; k++) {
                const row = s.rowAt(k);
                item(s, row, () => circle(x(s.x[row]!), y(s.y[row]!), 4));
              }
          },
        }),
        text({ x: 1, y: 3, label: "Launch: " }),
      ],
    });
    const panel = model.panels()[0]!;
    expect(describeInspection(model.inspect(panel.x.map(1), panel.y.map(3))!)).toBe("1. Launch");
    expect(describeChart(model)).toContain("Launch: ");
  });
});
