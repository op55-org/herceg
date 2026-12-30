import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { colorbar, legend } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { inset, panel, rows } from "../../src/layout.ts";
import { bar } from "../../src/marks/bar.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import { describeChart } from "../../src/model/describe.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { rangeNavigator } from "../../src/model/navigator.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { reportOf } from "../../src/render/export-scene.ts";
import { omissions } from "../../src/render/omissions.ts";
import { guidesOf, type Scene } from "../../src/scene/scene.ts";
import type { LegendOptionsSpec } from "../../src/spec/guides.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { contractTest } from "../helpers/contracts.ts";

const data = table({ t: [0, 1, 2], North: [1, 2, 3], South: [3, 2, 1] });
const marks = [line(data, { x: "t", y: ["North", "South"] })];
function scene(config: ChartConfig, width = 640, height = 400, measure = estimateText) {
  const model = new ChartModel(config, undefined, staticCompilers());
  model.setSize(width, height, 1);
  return model.scene(measure);
}
const legends = (s: Scene) => guidesOf(s, "legend");
const plot = (s: Scene) => s.panels[0]!.plot;
const manyColumns: Record<string, number[]> = {
  t: [0, 1, 2],
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Series ${i}`, [i, i + 1, i + 2]])),
};
const many = table(manyColumns);
const names = [
  "Count, Delivered",
  "Count, Shipped",
  "Count, Paid",
  "Count, Cancelled",
  "Sum of Total, Delivered",
  "Sum of Total, Shipped",
  "Sum of Total, Paid",
  "Sum of Total, Cancelled",
];
const panelCard = (count: number, navigator = false): ChartConfig => ({
  padding: 0,
  legend: false,
  x: { show: false },
  y: { show: false },
  panels: panels(
    rows(
      Array(count).fill(1),
      Array.from({ length: count }, (_, i) => panel(`p${i}`)),
    ),
  ),
  marks: Array.from({ length: count }, (_, i) =>
    line(many, { x: "t", y: Array.from({ length: 12 }, (_, j) => `Series ${j}`), panel: `p${i}` }),
  ),
  ...(navigator && { navigator: rangeNavigator({ height: 48 }) }),
});

describe("a legend's largest share", () => {
  contractTest("legend.max-share.card", () => {
    const t = table({ g: names, s: names, v: names.map((_, i) => i + 1) });
    const at = (legend?: NonNullable<ChartConfig["legend"]>) =>
      scene(
        {
          ...(legend !== undefined && { legend }),
          marks: [bar(t, { x: "v", y: "g", series: "s" })],
        },
        240,
        160,
      );
    const full = at({ place: { side: "top" }, maxShare: 1 });
    const omitted = at({ place: { side: "top" }, maxShare: 1 / 3 });
    expect(legends(full)[0]!.entries).toHaveLength(8);
    expect(plot(full).y).toBeGreaterThan(100);
    expect(legends(omitted)).toHaveLength(0);
    expect(plot(omitted)).toEqual(plot(at(false)));
    // The chart's own legend leaves the plots a third unless told otherwise.
    expect(plot(at())).toEqual(plot(omitted));
    expect(legends(at({ room: 130 }))).toHaveLength(1);
  });

  contractTest("legend.max-share.threshold", () => {
    for (const side of ["top", "bottom", "left", "right"] as const) {
      const along = side === "top" || side === "bottom";
      const at = (options: LegendOptionsSpec) =>
        scene({
          marks,
          padding: 0,
          legend: { place: { side, offset: 6 }, title: "Sites\nby region", columns: 1, ...options },
        });
      const inset = (s: Scene) => {
        const p = plot(s);
        return { top: p.y, bottom: 400 - p.y - p.height, left: p.x, right: 640 - p.x - p.width }[
          side
        ];
      };
      const full = at({});
      // A room of 0 keeps the gap and offset, leaving just the full depth as the difference.
      const depth = inset(full) - inset(at({ room: 0 }));
      const track = depth + (along ? 8 : 16) + 6;
      const share = track / (along ? 400 : 640);
      expect(legends(at({ maxShare: share })), side).toHaveLength(1);
      expect(plot(at({ maxShare: share })), side).toEqual(plot(full));
      expect(legends(at({ maxShare: share - 1e-8 })), side).toHaveLength(0);
      expect(legends(at({ maxShare: share + 1e-8 })), side).toHaveLength(1);
    }
  });

  contractTest("legend.max-share.furniture", () => {
    const cells = table({ x: [0, 1], y: [0, 1], v: [1, 2] });
    const title = "A long chart title that wraps over several lines in this narrow card";
    const config: ChartConfig = {
      title,
      marks: [...marks, heatmap(cells, { id: "heat", x: "x", y: "y", color: "v" })],
      guides: [colorbar({ scale: { mark: "heat", channel: "color" }, place: { side: "bottom" } })],
    };
    const without = scene({ ...config, legend: false }, 240, 160);
    const omitted = scene({ ...config, legend: { title: "Locations", maxShare: 0.01 } }, 240, 160);
    const titleItem = guidesOf(without, "title")[0]!.items[0]!;
    expect(titleItem.type === "text" && titleItem.text.includes("\n")).toBe(true);
    expect(plot(omitted)).toEqual(plot(without));
    expect(omitted.guides).toEqual(without.guides);
    // Limits apply to each legend, not to the sum of their tracks.
    const split = scene({
      marks,
      legend: false,
      guides: [
        legend({ id: "big", title: "Sites", columns: 1, maxShare: 0.01 }),
        legend({ id: "small", maxShare: 1 }),
      ],
    });
    expect(legends(split).map((g) => g.key)).toEqual(["legend|id|small"]);
    expect(guidesOf(split, "caption")).toHaveLength(0);
  });

  it("says in its report and description that it left a legend out, not in the caption, which may take its room", () => {
    const names = Array.from({ length: 8 }, (_, i) => `Series ${i}`);
    const data = table({
      x: [0, 1],
      ...Object.fromEntries(names.map((name, i) => [name, [i || Number.NaN, 1]])),
    });
    const config: ChartConfig = {
      marks: [line(data, { x: "x", y: names as never })],
      omissionCaption: true,
    };
    const model = new ChartModel(config, undefined, staticCompilers());
    model.setSize(220, 132, 1);
    const read = () => {
      const drawn = model.scene(estimateText);
      return {
        drawn: legends(drawn).length > 0,
        reported: reportOf(model).omittedLegend,
        described: describeChart(model).includes("Legend omitted for lack of room."),
        caption: guidesOf(drawn, "caption")
          .flatMap(({ items }) => items.map((item) => (item.type === "text" ? item.text : "")))
          .join(" "),
      };
    };
    expect(read()).toEqual({
      drawn: false,
      reported: true,
      described: true,
      caption: "Not drawn: 1 observation missing Series 0.",
    });
    // Once nothing is missing the caption goes, and the legend has its room.
    data.replace(0, { "Series 0": [0] } as never);
    expect(read()).toEqual({ drawn: true, reported: undefined, described: false, caption: "" });
    expect(omissions({ ...config, legend: false, width: 220, height: 60 })).not.toHaveProperty(
      "omittedLegend",
    );
  });

  it("uses the room left by a wrapped title before allocating a chart legend", () => {
    const config: ChartConfig = {
      marks,
      padding: 0,
      x: { show: false },
      y: { show: false },
      title: "A long chart title that wraps over several lines in this narrow card",
      legend: false,
    };
    const without = scene(config, 240, 160);
    const at = (maxShare?: number) =>
      scene(
        { ...config, legend: { columns: 1, ...(maxShare !== undefined && { maxShare }) } },
        240,
        160,
      );
    const title = guidesOf(without, "title")[0]!.items[0]!;
    expect(title.type === "text" && title.text.includes("\n")).toBe(true);
    const cost = plot(at()).y - plot(without).y;
    const share = cost / plot(without).height;
    expect(share).toBeGreaterThan(0.3);
    expect(legends(at(0.3))).toHaveLength(0);
    expect(plot(at(0.3))).toEqual(plot(without));
    expect(legends(at(share))).toHaveLength(1);
    expect(legends(at(share - 1e-8))).toHaveLength(0);
  });

  contractTest("legend.max-share.chart-layout", () => {
    for (const side of ["top", "bottom", "left", "right"] as const) {
      for (const count of [1, 2]) {
        for (const navigator of [false, true]) {
          const config = panelCard(count, navigator);
          const height = count === 1 ? 160 : 300;
          const without = scene(config, 240, height);
          const omitted = scene(
            {
              ...config,
              guides: [legend({ columns: 1, place: { side }, maxShare: 0.01 })],
            },
            240,
            height,
          );
          expect(legends(omitted)).toHaveLength(0);
          expect(omitted.panels).toEqual(without.panels);
          expect(omitted.guides).toEqual(without.guides);
        }
      }
    }
  });

  contractTest("legend.max-share.refused", () => {
    for (const maxShare of [0, -1, 1.01, Number.NaN, Infinity, -Infinity, "0.3", null, true]) {
      const options = { maxShare } as LegendOptionsSpec;
      expect(() => scene({ marks, legend: options })).toThrow(
        "chart legend.maxShare: expected a finite number greater than 0 and at most 1; give a share such as 1 / 3",
      );
      expect(() => scene({ marks, guides: [{ type: "legend", ...options, show: false }] })).toThrow(
        "chart guides[0].maxShare:",
      );
      for (const extra of [{ legend: options }, { guides: [{ type: "legend", ...options }] }])
        expect(() => validateSpec({ version: 1, data: {}, marks: [], ...extra } as never)).toThrow(
          "maxShare: expected a finite number greater than 0 and at most 1;",
        );
    }
    for (const [extra, problem] of [
      [{ room: 0 }, "cannot be combined with room; drop room or maxShare"],
      [{ room: {} }, "cannot be combined with room; drop room or maxShare"],
      [
        { place: { side: "right", scope: "panel" } },
        "a limit applies to a legend beside the whole chart; drop maxShare, or place the legend beside the chart",
      ],
      [
        { place: { inside: "top" } },
        "a limit applies to a legend beside the whole chart; drop maxShare, or place the legend beside the chart",
      ],
    ] as const) {
      const options = { maxShare: 1 / 3, ...extra };
      expect(() => scene({ marks, legend: options })).toThrow(`chart legend.maxShare: ${problem}`);
      expect(() => scene({ marks, guides: [legend(options)] })).toThrow(
        `chart guides[0].maxShare: ${problem}`,
      );
      expect(() =>
        validateSpec({ version: 1, data: {}, marks: [], legend: options } as never),
      ).toThrow(`legend.maxShare: ${problem}`);
      expect(() =>
        validateSpec({
          version: 1,
          data: {},
          marks: [],
          guides: [{ type: "legend", ...options }],
        } as never),
      ).toThrow(`guides[0].maxShare: ${problem}`);
    }
    const layout = panels(panel("main", [inset("zoom")]));
    for (const target of ["main", "zoom"]) {
      for (const place of [undefined, { side: "right", scope: "chart" }] as const) {
        for (const show of [false, true]) {
          const options = { panel: target, ...(place && { place }), show, maxShare: 1 / 3 };
          const problem =
            "a limit applies to a legend beside the whole chart; drop maxShare, or place the legend beside the chart";
          expect(() =>
            scene({
              panels: layout,
              marks: [line(data, { x: "t", y: ["North", "South"], panel: target })],
              guides: [legend(options)],
            }),
          ).toThrow(`chart guides[0].maxShare: ${problem}`);
          expect(() =>
            validateSpec({
              version: 1,
              data: {},
              marks: [],
              panels: [{ id: "main" }, { id: "zoom" }],
              layout: { type: "panel", panel: "main", insets: [{ panel: "zoom" }] },
              guides: [{ type: "legend", ...options }],
            } as never),
          ).toThrow(`guides[0].maxShare: ${problem}`);
        }
      }
    }
  });
});
