// What an update keeps of the marks it replaces (marks/replace.ts): marks
// taking over what others worked out draw as marks made afresh do, whatever
// changed between the two.
import { expect, it } from "vitest";
import { type Table, table } from "../../src/data/table.ts";
import {
  bar,
  boxen,
  boxplot,
  contour,
  facet,
  fromMatrix,
  graph,
  hexbin,
  histogram,
  line3d,
  point3d,
  radar,
  rowView,
  rug,
  sankey,
  surface,
  violin,
} from "../../src/index.ts";
import { estimateText } from "../../src/layout/text.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { replaceMarks } from "../../src/marks/replace.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderSvg } from "../../src/render/svg.ts";
import { seeded } from "../helpers/random.ts";

function rows(): Table {
  const random = seeded(4);
  const pick = (names: string[]) =>
    Array.from({ length: 300 }, () => names[Math.floor(random() * names.length)]!);
  return table({
    x: Float64Array.from({ length: 300 }, () => 1 + 9 * random()),
    y: Float64Array.from({ length: 300 }, () => 1 + 9 * random() ** 2),
    from: pick(["a", "b", "c"]),
    to: pick(["d", "e", "f"]),
    part: pick(["one", "two"]),
  }) as unknown as Table;
}
const more = { x: [2, 40], y: [30, 3], from: ["c", "b"], to: ["g", "d"], part: ["two", "one"] };

const field = () =>
  fromMatrix(
    {
      x: [0, 1, 2, 3, 4],
      y: [0, 1, 2, 3],
      z: Float64Array.from({ length: 20 }, (_, k) => Math.sin(k * 1.7) * 5),
    },
    { x: "x", y: "y" },
  ) as unknown as Table;

const drawn = (chart: ChartModel) => {
  chart.scene(estimateText);
  return renderSvg(chart.scene(estimateText));
};
const chartOf = (config: ChartConfig) => {
  const chart = new ChartModel(config, undefined, staticCompilers());
  chart.setSize(500, 300, 1);
  return chart;
};

type Make = (data: Table, options: object) => ChartMark;
const over = (make: unknown, options: object) => (data: Table, more: object) =>
  (make as (data: Table, options: object) => ChartMark)(data, { ...options, ...more });
const fills = [{ fill: "#123456" }, { color: "#654321" }, { fillOpacity: 0.3 }];
const ramps = [{ colors: ["#000", "#fff"] }, { colorDomain: [0, 3] }];
/** Each kind of mark that hands on what it worked out: looks, then options its data is read by. */
const kinds: Record<string, [Make, looks: object[], data: object[], make?: () => Table]> = {
  contour: [
    over(contour, { x: "x", y: "y", color: "z" }),
    [...ramps, { stroke: "#123456" }],
    [{ thresholds: [0, 2] }, { x: "y", y: "x" }, { variant: "bands" }],
    field,
  ],
  rug: [over(rug, { x: "x" }), [{ stroke: "#123456" }], [{ x: "y" }, { series: "part" }]],
  histogram: [over(histogram, { x: "x" }), fills, [{ bins: 3 }, { color: "part" }, { x: "y" }]],
  "2D histogram": [over(histogram, { x: "x", y: "y" }), ramps, [{ bins: 4 }, { threshold: 2 }]],
  hexbin: [over(hexbin, { x: "x", y: "y" }), ramps, [{ bins: 5 }, { minCount: 3 }]],
  boxplot: [over(boxplot, { x: "from", y: "y" }), fills, [{ whiskers: 0.1 }, { color: "part" }]],
  boxen: [over(boxen, { x: "from", y: "y" }), fills, [{ widthMethod: "linear" }, { y: "x" }]],
  violin: [over(violin, { x: "from", y: "y" }), fills, [{ bandwidth: 3 }, { series: "part" }]],
  radar: [
    over(radar, { category: "from", value: "y" }),
    [{ fillOpacity: 0.6 }],
    [{ reduce: "sum" }, { series: "part" }],
  ],
  sankey: [
    over(sankey, { source: "from", target: "to" }),
    [{ labels: false }],
    [{ value: "x" }, { nodeWidth: 40 }],
  ],
  graph: [
    over(graph, { source: "from", target: "to", layout: "circular" }),
    [{ labels: false }],
    [{ value: "x" }, { directed: true }, { layout: "force" }],
  ],
};

for (const [name, [make, looks, data, tabled = rows]] of Object.entries(kinds))
  it(`draws a ${name} replaced by one of other options as one made afresh`, () => {
    for (const split of [false, true]) {
      if (split && tabled === field) continue;
      for (const changed of [...looks, ...data]) {
        const source = tabled();
        const config = (mark: ChartMark): ChartConfig => ({
          marks: [mark],
          ...(split && { facet: facet(source as never, { field: "part" } as never) }),
        });
        let mark = make(source, {});
        // One chart takes marks as an update does, the other each as it is made.
        const [chart, plain] = [chartOf(config(mark)), chartOf(config(make(source, {})))];
        const said = `${JSON.stringify(changed)}${split ? ", in panels" : ""}`;
        const first = drawn(chart);
        expect(drawn(plain)).toBe(first);
        const change = (options: object) => {
          mark = replaceMarks([make(source, options)], [mark])[0]!;
          chart.update(config(mark));
          plain.update(config(make(source, options)));
          const now = drawn(chart);
          expect(now, said).toBe(drawn(plain));
          return now;
        };
        const now = change(changed);
        if (!split) expect(now, said).not.toBe(first);
        change({});
        if (tabled === field) continue;
        source.append(more as never);
        change(changed);
        change({});
      }
    }
  });

it("draws 3D marks kept through a chart's other options as a chart made with those does", () => {
  const spots = table({ x: [1, 2, Number.NaN, 3.5], y: [1, 2, 1, 2.5], z: [-3, 0, 4, 2] });
  const elsewhere = table({ x: [0, 1, 2, 3], y: [3, 2, 1, 0], z: [1, 1, 2, 2] });
  const [axes, wire] = [{ x: "x", y: "y", z: "z" } as const, { wireframe: true }];
  const grid = field();
  const made = (): ChartMark[] => [
    surface(grid as never, { ...axes, ...wire } as never),
    point3d(spots, { ...axes, fill: "red" }),
    point3d(elsewhere, { ...axes, fill: "blue" }),
    line3d(spots, { ...axes, stroke: "green" }),
  ];
  const others: [Partial<ChartConfig>, keep?: number[]][] = [
    [{ z: { domain: [-2, 3] } }],
    [{ boxAspect: [1, 2, 3] }],
    [{ y: { type: "log", domain: [0.5, 3] } }],
    [{ theme: "dark" }],
    [{}, [0, 1]],
    [{}, [0, 2, 1, 3]],
  ];
  const marks = made();
  const chart = chartOf({ marks });
  const first = drawn(chart);
  for (const [other, keep = [0, 1, 2, 3]] of [...others, ...others.toReversed()]) {
    const config = (of: readonly ChartMark[]) => ({ ...other, marks: keep.map((i) => of[i]!) });
    chart.update(config(marks));
    const now = drawn(chart);
    expect(now, JSON.stringify([other, keep])).toBe(drawn(chartOf(config(made()))));
    expect(now).not.toBe(first);
  }
});

it("leaves a mark another chart draws as that chart reads it", () => {
  const source = rows();
  const box = (fill: string) => boxplot(source as never, { x: "from", y: "y", fill } as never);
  const [red, blue] = [box("red"), box("blue")] as unknown as ChartMark[];
  const [first, second] = [chartOf({ marks: [red!] }), chartOf({ marks: [blue!] })];
  drawn(first);
  const before = drawn(second);
  const { plot } = second.scene(estimateText).panels[0]!;
  // Down the middle of each of the three boxes.
  const read = () =>
    Array.from({ length: 30 }, (_, i) =>
      second.inspect(plot.x + (plot.width * ((i % 3) + 0.5)) / 3, plot.y + (plot.height * i) / 30),
    );
  const said = JSON.stringify(read());
  expect(said).toContain("median");
  first.update({ marks: replaceMarks([blue!], [red!]) });
  expect(drawn(first)).toBe(before);
  // Read before it draws again: by what it drew.
  expect(JSON.stringify(read())).toBe(said);
});

it("keeps the mark in an equal one's place, by its id or else its order, of the same rows", () => {
  const source = rows();
  const options = { x: "from", y: "y", labels: { content: ["n ", { value: true }] } };
  const mark = (data: unknown, more: object = {}) =>
    bar(data as Table<never>, { ...options, ...more } as never) as unknown as ChartMark;
  const old = mark(source);
  const kept = (made: ChartMark) => replaceMarks([made], [old])[0] === old;
  expect(kept(mark(source, { labels: { content: ["n ", { value: true }] } }))).toBe(true);
  expect(kept(mark(source, { labels: { content: ["n ", { value: false }] } }))).toBe(false);
  expect(kept(mark(source, { fill: "red" }))).toBe(false);
  // Alike in all but what they read: another table, or some of the rows.
  expect(kept(mark(rows()))).toBe(false);
  expect(kept(mark(rowView(source as never)))).toBe(false);
  const [a, b] = [mark(source, { id: "a" }), mark(source, { id: "b" })];
  expect(replaceMarks([mark(source, { id: "b" }), mark(source, { id: "a" })], [a, b])).toEqual([
    b,
    a,
  ]);
});

it("keeps two marks two, where one given again stands beside its equal", () => {
  const data = table({ x: ["a", "a", "b", "b"], y: [1, 2, 3, 4] });
  const box = (fill: string) => boxplot(data, { x: "x", y: "y", fill }) as unknown as ChartMark;
  const blue = box("blue");
  const last = [box("red"), blue];
  const next = replaceMarks([blue, box("blue")], last);
  expect(new Set(next).size).toBe(2);
  // Nor one twice, for a chart that held it twice.
  expect(new Set(replaceMarks([box("blue"), box("blue")], [blue, blue])).size).toBe(2);
});
