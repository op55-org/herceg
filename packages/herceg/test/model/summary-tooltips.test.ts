// Tooltips of marks whose items summarize rows (bins, hexagons, boxes,
// violins, contours) and of heatmap cells between edges: items named by the
// fields they group by, as the chart's displays name and write them, and
// their `content`, whose parts read what an item says of itself.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { contour } from "../../src/marks/contour.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { hexbin } from "../../src/marks/hexbin.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { tooltipWriters } from "../../src/marks/tooltip-writers.ts";
import { violin } from "../../src/marks/violin.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";

const start = Date.UTC(2026, 9, 1);
const hour = 3_600_000;
const dollars = { style: "currency", currency: "USD", maximumFractionDigits: 0 } as const;
const fields = {
  total: { label: "Total", format: dollars },
  discount: { label: "Discount", format: { number: ".0%" } },
  region: { label: "Region" },
  low: { label: "Total", format: dollars },
  high: { format: dollars },
  from: { label: "Discount", format: { number: ".0%" } },
  to: { format: { number: ".0%" } },
} as const;

const orders = table({
  total: [10, 12, 30, 35],
  discount: [0.01, 0.02, 0.12, 0.11],
  region: ["West", "West", "West", "West"],
  weight: [2, 3, 1, 1],
  at: time([start, start + hour, start + 2 * hour, start + 2 * hour]),
});
const cells = table({
  low: [0],
  high: [20],
  from: [0],
  to: [0.1],
  region: ["West"],
  orders: [3],
});
const grid = table({ x: [0, 1, 0, 1], y: [0, 0, 1, 1], total: [0, 10, 20, 40] });

function build(config: Partial<ChartConfig>) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config } as ChartConfig,
    undefined,
    staticCompilers(),
  );
  model.writers = tooltipWriters;
  model.setSize(600, 400, 1);
  model.scene(estimateText);
  return model;
}

/** What the tooltip says of the first item of the first series: its name, its text, and its content. */
function first(model: ChartModel): (string | undefined)[] {
  const inspector = model.inspectorOf(model.scene(estimateText).panels[0]!.key)!;
  const { mark, visible } = inspector.marks[0]!;
  const [s] = visible;
  const axis = mark.tooltip === "y" ? "y" : "x";
  const [point] = inspector.inspectAt(axis, s![axis][0]!, [s!], undefined, s, 0).points;
  return [point!.label, point!.text, point!.content?.map((run) => run.text).join("")];
}

describe("tooltips of marks that summarize rows", () => {
  it("name items by the fields they group by, and write what they say of themselves", () => {
    const [xy, total] = [{ x: "total", y: "discount" }, { x: "total" }] as const;
    const bins = { x: { step: 20, start: 0 }, y: { step: 0.05, start: 0 } };
    const wide = { step: 20, start: 0 };
    const count = [{ measure: "count" }] as const;
    const shows = [{ measure: "value" }, " of ", ...count] as const;
    const binned = [{ field: "total" }, " / ", { field: "discount" }, " / ", ...shows] as const;
    const spread = [{ field: "region" }, " ", { measure: "median" }, " of ", ...count] as const;
    for (const [mark, ...expected] of [
      // A count is of rows, whatever the bin measures.
      [
        histogram(orders, { ...xy, bins, weight: "weight", tooltip: { content: binned } }),
        "Total $0 – $20, Discount 0% – 5%",
        "5",
        "$0 – $20 / 0% – 5% / 5 of 2",
      ],
      [
        hexbin(orders, {
          ...xy,
          bins: 1,
          aggregate: { op: "sum", field: "weight" },
          tooltip: { content: shows },
        }),
        "Total $10, Discount 1%",
        "5 from 2 rows",
        "5 of 2",
      ],
      [
        heatmap(cells, { x1: "low", x2: "high", y1: "from", y2: "to", color: "orders" }),
        "Total $0 – $20, Discount 0% – 10%",
        "3",
        undefined,
      ],
      [
        heatmap(cells, { x1: "low", x2: "high", y: "region", color: "orders" }),
        "Total $0 – $20, Region West",
        "3",
        undefined,
      ],
      // The heading holds the x of cells at one.
      [heatmap(cells, { x: "low", y: "region", color: "orders" }), "West", "3", undefined],
      [
        heatmap(cells, { x: "region", y1: "from", y2: "to", color: "orders" }),
        "Discount 0% – 10%",
        "3",
        undefined,
      ],
      [histogram(orders, { ...total, bins: wide }), "Total $0 – $20", "2", undefined],
      [
        histogram(orders, { ...total, bins: wide, label: "Orders" }),
        "Orders, Total $0 – $20",
        "2",
        undefined,
      ],
      [
        histogram(orders, {
          ...total,
          bins: wide,
          series: "region",
          weight: "weight",
          tooltip: { content: [{ field: "region" }, " ", { field: "total" }, " ", ...count] },
        }),
        "West, Total $0 – $20",
        "5",
        "West $0 – $20 2",
      ],
      [
        boxplot(orders, { x: "region", y: "total", tooltip: { content: spread } }),
        "Total",
        "median $21, quartiles $12 to $31, whiskers $10 to $35, 4 values",
        "West $21 of 4",
      ],
      // Times are written as times, by a format that writes numbers too.
      [
        boxen(orders, {
          x: "region",
          y: "at",
          tooltip: { content: [{ measure: "low", format: {} }] },
        }),
        "at",
        expect.stringContaining("median"),
        "10/1/2026",
      ],
      [
        violin(orders, {
          x: "region",
          y: "total",
          tooltip: { content: [...spread, " to ", { measure: "max" }] },
        }),
        "Total",
        "median $21, quartiles $12 to $31, values from $10 to $35, 4 values",
        "West $21 of 4 to $35",
      ],
      ...(["lines", "bands"] as const).map(
        (variant) =>
          [
            contour(grid, {
              x: "x",
              y: "y",
              color: "total",
              variant,
              thresholds: [15, 30],
              tooltip: { content: [{ field: "total" }] },
            }),
            "Total",
            variant === "lines" ? "$15" : "$15 – $30",
            variant === "lines" ? "$15" : "$15 – $30",
          ] as const,
      ),
    ] as const)
      expect(first(build({ marks: [mark], fields }))).toEqual(expected);
  });

  it("add up a cumulative bar's bins, and write what it shows as its axis does, or in a format", () => {
    const mark = histogram(orders, {
      x: "total",
      bins: { step: 10, start: 0 },
      cumulative: true,
      weight: "weight",
      tooltip: {
        content: [
          ...[{ field: "total" }, ": ", { measure: "count" }, " / ", { measure: "value" }, " / "],
          { measure: "value", format: { number: ".2f" } },
        ] as const,
      },
    });
    const model = build({ marks: [mark], y: { tooltipFormat: { number: ",.1f" } } });
    const [s] = model.series();
    const [point] = model.inspectorOf("")!.inspectAt("x", 35, [s!], undefined, s, 3).points;
    expect(point!.content!.map((run) => run.text).join("")).toBe("0 – 40: 4 / 7.0 / 7.00");
    expect([point!.label, point!.text]).toEqual(["total 0 – 40", "cumulative 7.0"]);
  });

  describe("follow each chart's own displays where charts share a mark", () => {
    const [xy, splits] = [
      { x: "total", y: "discount", bins: 1 },
      { facet: facet("region") },
    ] as const;
    // In a split chart too, whose panels' cells are counted apart.
    it.each([
      [
        "a histogram",
        histogram(orders, xy),
        {},
        "$0 – $50, Discount 0% – 20%",
        "0 – 50, discount 0 – 0.2",
      ],
      [
        "a split histogram",
        histogram(orders, xy),
        splits,
        "$0 – $50, Discount 0% – 20%",
        "0 – 50, discount 0 – 0.2",
      ],
      ["a hexbin", hexbin(orders, xy), {}, "$10, Discount 1%", "10, discount 0.01"],
      ["a split hexbin", hexbin(orders, xy), splits, "$10, Discount 1%", "10, discount 0.01"],
    ])("%s", (_, mark, split, named, plain) => {
      const one = build({ marks: [mark], fields, ...split });
      const two = build({ marks: [mark], ...split });
      expect([first(one)[0], first(two)[0], first(one)[0]]).toEqual([
        `Total ${named}`,
        `total ${plain}`,
        `Total ${named}`,
      ]);
    });
  });

  it.each([
    ["count", undefined, "2 / 2", "3 / 3"],
    ["sum", { op: "sum", field: "v" }, "12 from 2 rows / 2", "22 from 3 rows / 3"],
  ] as const)(
    "read a hexbin's %s as drawn, where another chart drew rows added since",
    (_, aggregate, before, after) => {
      const data = table({ x: [2, 2], y: [2, 2], v: [5, 7] });
      const mark = hexbin(data, {
        x: "x",
        y: "y",
        bins: 4,
        extent: { x: [0, 4], y: [0, 4] },
        ...(aggregate && { aggregate }),
        tooltip: { content: [{ value: true }, " / ", { measure: "count" }] },
      });
      const [one, two] = [build({ marks: [mark] }), build({ marks: [mark] })];
      const { plot } = two.panels()[0]!;
      const read = () =>
        two
          .inspect(plot.x + plot.width / 2, plot.y + plot.height / 2, "nearest")
          ?.points[0]?.content?.map((run) => run.text)
          .join("");
      data.append({ x: [2], y: [2], v: [10] });
      one.scene(estimateText);
      expect(read()).toBe(before);
      two.scene(estimateText);
      expect(read()).toBe(after);
    },
  );

  it("describe charts by the same names", () => {
    const marks = [
      histogram(orders, {
        x: "total",
        y: "discount",
        bins: { x: { step: 20, start: 0 }, y: { step: 0.05, start: 0 } },
        weight: "weight",
      }),
    ];
    expect(describeChart(build({ marks, fields }))).toContain(
      "2 by 3 bins of Total from $0 to $40 and Discount from 0% to 15%; the fullest, Total $0 – $20 and Discount 0% – 5%, holds weight 5",
    );
    const split = histogram(orders, { x: "total", bins: 1, series: "region" });
    expect(describeChart(build({ marks: [split], fields }))).toContain(
      "West: 4 values of Total in 1 bin from $0 to $50",
    );
    const edges = heatmap(cells, { x1: "low", x2: "high", y: "region", color: "orders" });
    expect(describeChart(build({ marks: [edges], fields }))).toContain(
      "highest 3 at Total $0 – $20, West",
    );
  });

  it("name facets' bins by the chart's displays too, and none twice", () => {
    const named = (label: string) => {
      const marks = [histogram(orders, { x: "total", bins: 1, label })];
      const model = build({ marks, fields, facet: facet("region") });
      return [first(model)[0], describeChart(model)];
    };
    const [sales, described] = named("Sales");
    expect(sales).toBe("Sales, Total $0 – $50");
    expect(described).toContain("Sales: 4 values of Total in 1 bin");
    expect(named("Total")[0]).toBe("Total $0 – $50");
  });

  it("read the field that color splits by, and none of a color", () => {
    const tooltip = { content: [{ field: "region" }] } as const;
    const by = { color: "region", tooltip } as const;
    const boxes = { x: "region", y: "total" } as const;
    for (const mark of [
      histogram(orders, { x: "total", ...by }),
      boxplot(orders, { ...boxes, ...by }),
    ])
      expect(first(build({ marks: [mark] }))[2]).toBe("West");
    expect(() => histogram(orders, { x: "total", color: "#f00", tooltip })).toThrow(
      'histogram tooltip.content[0].field: expected "total"; received "region"',
    );
  });

  it("leave no punctuation where a name is empty", () => {
    const mark = histogram(orders, { x: "total", bins: 1, label: "" });
    const model = build({ marks: [mark], fields });
    expect(first(model)[0]).toBe("Total $0 – $50");
    expect(describeChart(model)).toContain(" 4 values of Total in 1 bin");
    expect(describeChart(model)).not.toContain(": 4 values");
    expect(first(build({ marks: [mark], fields: { total: { label: "" } } }))[0]).toBe("0 – 50");
  });

  it("refuse parts their items do not say", () => {
    const [x, y] = ["region", "total"] as const;
    const content = (part: object) => ({ content: ["n", part] }) as never;
    const made = (tooltip: object) => () => violin(orders, { x, y, tooltip: tooltip as never });
    const kinds = "expected text or one of field, series, value, label, measure; received";
    for (const [make, message] of [
      [
        made(content({ field: "discount" })),
        'violin tooltip.content[1].field: expected "region"; received "discount"',
      ],
      [
        made(content({ measure: "low" })),
        'violin tooltip.content[1].measure: expected "min" or "q1" or "median" or "q3" or "max" or "count"; received "low"',
      ],
      [
        () => histogram(orders, { x: y, y, tooltip: content({ field: y }) }),
        'histogram tooltip.content[1].field: "total" is on both axes; give { series: true }',
      ],
      [
        () =>
          contour(grid, { x: "x", y: "y", color: "total", tooltip: content({ measure: "count" }) }),
        "contour tooltip.content[1].measure: a contour has no measures",
      ],
      [
        made({ fields: [x] }),
        "violin tooltip.fields: a violin summarizes rows; give content or heading",
      ],
      [
        made({ total: true }),
        "violin tooltip.total: a violin summarizes rows; give content or heading",
      ],
      [
        made({ heading: false }),
        "violin tooltip.heading: expected a list of parts; received false",
      ],
      [made({ content: [] }), "violin tooltip.content: expected a list of parts; received []"],
      [
        made(content({ field: x, measure: "count" })),
        `violin tooltip.content[1]: ${kinds} field and measure`,
      ],
    ] as const)
      expect(make).toThrow(message);
    // A format of the wrong kind, as the spec loads.
    const spec = (measure: string, format: object) =>
      ({
        data: { d: { columns: { k: ["a", "b"], v: [1, 2] } } },
        marks: [{ type: "boxplot", x: "k", y: "v", tooltip: { content: [{ measure, format }] } }],
      }) as unknown as ChartSpec;
    expect(() => loadSpec(spec("median", { time: "%H" }))).toThrow(
      'boxplot tooltip.content[0].format: "median" holds numbers; give a number format',
    );
    expect(() => loadSpec(spec("max", {}))).toThrow("marks[0].tooltip.content[0].measure");
    // The spec refuses a part of two kinds whatever it does with names it does not know.
    const two = {
      data: { d: { columns: { v: [1, 2] } } },
      marks: [
        { type: "histogram", x: "v", tooltip: { content: [{ field: "v", measure: "count" }] } },
      ],
    } as unknown as ChartSpec;
    expect(() => loadSpec(two, [], { unknown: "ignore" })).toThrow(
      `marks[0].tooltip.content[0]: ${kinds} field and measure`,
    );
  });

  it("place a log axis over automatic bins that start at 0, reporting the first bin's rows", () => {
    for (const axis of ["x", "y"] as const) {
      const values = table({ v: [1, 40, 60, 90] });
      const mark = histogram(values, axis === "x" ? { x: "v", bins: 4 } : { y: "v", bins: 4 });
      const model = build({ marks: [mark], [axis]: { type: "log" } });
      expect(model.scene(estimateText).panels[0]!.marks[0]).toMatchObject({
        kind: "rect",
        count: 3,
      });
      expect(describeChart(model)).toContain(
        "Not drawn: 1 row in bins of v that start at or below zero on a log scale.",
      );
    }
  });
});
