import { describe, expect, it, vi } from "vitest";
import { table } from "../../src/data/table.ts";
import { colorbar, legend } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { inset, panel, rows } from "../../src/layout.ts";
import { bar } from "../../src/marks/bar.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { rangeNavigator } from "../../src/model/navigator.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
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
    const t = table({ g: names, s: names, v: names.map((_, i) => i + 1) });
    const at = (legend: NonNullable<ChartConfig["legend"]>) =>
      scene({ legend, marks: [bar(t, { x: "v", y: "g", series: "s" })] }, 240, 160);
    const full = at({ place: { side: "top" } });
    const omitted = at({ place: { side: "top" }, maxShare: 1 / 3 });
    expect(legends(full)[0]!.entries).toHaveLength(8);
    expect(plot(full).y).toBeGreaterThan(100);
    expect(legends(omitted)).toHaveLength(0);
    expect(plot(omitted)).toEqual(plot(at(false)));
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

  it("tests chart legends in allocation order, after earlier legend tracks", () => {
    for (const side of ["top", "bottom", "left", "right"] as const) {
      const along = side === "top" || side === "bottom";
      const outer = legend({ id: "outer", columns: 1, place: { side } });
      const config: ChartConfig = {
        marks,
        padding: 0,
        x: { show: false },
        y: { show: false },
        title: "A long chart title that wraps over several lines in this narrow card",
        legend: false,
        guides: [outer],
      };
      const without = scene(config, 240, 160);
      const at = (maxShare?: number) =>
        scene(
          {
            ...config,
            guides: [
              legend({
                id: "inner",
                columns: 1,
                place: { side },
                ...(maxShare !== undefined && { maxShare }),
              }),
              outer,
            ],
          },
          240,
          160,
        );
      const span = (s: Scene) => (along ? plot(s).height : plot(s).width);
      const cost = span(without) - span(at());
      const share = cost / span(without);
      expect(legends(at(share)), side).toHaveLength(2);
      expect(
        legends(at(share - 1e-8)).map((g) => g.key),
        side,
      ).toEqual(["legend|id|outer"]);
      expect(plot(at(share - 1e-8)), side).toEqual(plot(without));
    }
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

  it("an omitted explicit legend keeps its claims on the automatic legend's entries", () => {
    const config: ChartConfig = { marks, padding: 0, x: { show: false }, y: { show: false } };
    const without = scene({ ...config, legend: false }, 320, 240);
    expect(legends(scene(config, 320, 240))[0]!.entries).toHaveLength(2);
    for (const side of ["top", "bottom", "left", "right"] as const) {
      const omitted = scene(
        { ...config, guides: [legend({ maxShare: 0.01, place: { side } })] },
        320,
        240,
      );
      expect(legends(omitted), side).toHaveLength(0);
      expect(omitted.panels, side).toEqual(without.panels);
    }
  });

  it("preserves deterministic panel layouts without maxShare", () => {
    const layouts = (["top", "bottom", "left", "right"] as const).flatMap((side) =>
      [false, true].map((navigator) => {
        const s = scene(
          {
            ...panelCard(2, navigator),
            guides: [legend({ panel: "p0", columns: 1, place: { side } })],
          },
          480,
          600,
        );
        return [side, navigator, s.panels.map(({ plot: p }) => [p.x, p.y, p.width, p.height])];
      }),
    );
    // Captured before the allocation fixes; exact coordinates on every side.
    expect(layouts).toEqual([
      [
        "top",
        false,
        [
          [0, 228, 480, 180],
          [0, 420, 480, 180],
        ],
      ],
      [
        "top",
        true,
        [
          [0, 228, 480, 150],
          [0, 390, 480, 150],
          [0, 550, 480, 48],
        ],
      ],
      [
        "bottom",
        false,
        [
          [0, 0, 480, 180],
          [0, 420, 480, 180],
        ],
      ],
      [
        "bottom",
        true,
        [
          [0, 0, 480, 150],
          [0, 390, 480, 150],
          [0, 550, 480, 48],
        ],
      ],
      [
        "left",
        false,
        [
          [79.7568, 0, 400.2432, 294],
          [79.7568, 306, 400.2432, 294],
        ],
      ],
      [
        "left",
        true,
        [
          [79.7568, 0, 400.2432, 264],
          [79.7568, 276, 400.2432, 264],
          [79.7568, 550, 400.2432, 48],
        ],
      ],
      [
        "right",
        false,
        [
          [0, 0, 400.2432, 294],
          [0, 306, 400.2432, 294],
        ],
      ],
      [
        "right",
        true,
        [
          [0, 0, 400.2432, 264],
          [0, 276, 400.2432, 264],
          [0, 550, 400.2432, 48],
        ],
      ],
    ]);
  });

  it("uses the existing text measurement", () => {
    const measure = vi.fn(estimateText);
    const full = scene({ marks, legend: { place: { side: "top" } } }, 640, 400, measure);
    const calls = measure.mock.calls.filter(
      ([text]) => text === "North" || text === "South",
    ).length;
    measure.mockClear();
    const bounded = scene(
      { marks, legend: { place: { side: "top" }, maxShare: 1 } },
      640,
      400,
      measure,
    );
    expect(
      measure.mock.calls.filter(([text]) => text === "North" || text === "South"),
    ).toHaveLength(calls);
    expect(plot(bounded)).toEqual(plot(full));
    expect(legends(bounded).map((g) => g.entries)).toEqual(legends(full).map((g) => g.entries));
  });

  contractTest("legend.max-share.refused", () => {
    for (const maxShare of [0, -1, 1.01, Number.NaN, Infinity, -Infinity, "0.3", null, true]) {
      const options = { maxShare } as LegendOptionsSpec;
      expect(() => scene({ marks, legend: options })).toThrow(
        "chart legend.maxShare: expected a finite number greater than 0 and at most 1; give a share such as 1 / 3",
      );
      expect(() => scene({ marks, guides: [legend({ ...options, show: false })] })).toThrow(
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
