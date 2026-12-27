// The legend of a color ramp in the room it has: one line, two, or stacked,
// its ramp narrower, inside the chart in every place a legend goes.
import { describe, expect, it } from "vitest";
import { fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import { legend } from "../../src/guides/options.ts";
import { estimateText, textWidth } from "../../src/layout/text.ts";
import { columns, inset, panel, rows as rowsOf } from "../../src/layout.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import type { ChartConfig } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { GuideItem, RampItem, Rect, Scene, TextItem } from "../../src/scene/scene.ts";
import type { Place } from "../../src/spec/place.ts";
import { building } from "../helpers/build.ts";
import { drawnLines, legendOf, rampsOf } from "../helpers/guides.ts";

const build = building(600, 240, { compiled: true });

/** A map of two countries and their totals, whose ramp's ends read "4,120" and "412,300.5" by default. */
function map(
  options: {
    title?: string;
    colorType?: "log";
    colorMidpoint?: number;
    colorDomain?: [number, number];
  } = {},
) {
  const { title = "Sum of Total", ...ramp } = options;
  const country = (x: number, total: number) => ({
    type: "Feature" as const,
    properties: { [title]: total },
    geometry: {
      type: "Polygon" as const,
      coordinates: [
        [
          [x, 0],
          [x + 10, 0],
          [x + 10, 10],
          [x, 10],
          [x, 0],
        ],
      ],
    },
  });
  const countries = fromGeoJSON({
    type: "FeatureCollection",
    features: [country(0, 4120), country(10, 412300.5)],
  });
  return [geoshape(countries, { color: title, ...ramp })];
}

/** The box an item of a ramp's legend is painted in, around every line of a text. */
function boxOf(item: GuideItem): Rect {
  if (item.type === "ramp") return item;
  if (item.type !== "text") throw new Error(`a ramp's legend draws no ${item.type}`);
  if (item.box) return item.box;
  const { size } = item.paint;
  const width = textWidth(item.text, item.paint, estimateText);
  const lines = drawnLines([item]);
  return {
    x: item.anchor === "end" ? item.x - width : item.x,
    y: item.y - size / 2,
    width,
    height: lines.at(-1)!.y - item.y + size,
  };
}

/** What a ramp's legend draws: its title, unless blank, then its low and high values, and its ramp. */
function itemsOf(scene: Scene, index = 0) {
  const { items } = rampsOf(scene)[index]!;
  const texts = items.filter((item): item is TextItem => item.type === "text");
  const [high, low, title] = texts.reverse();
  const ramp = items.find((item): item is RampItem => item.type === "ramp");
  expect(items).toHaveLength(title ? 4 : 3);
  return { title, low: low!, ramp: ramp!, high: high! };
}

/** The boxes they are painted in; an untitled legend's title has none. */
function boxesOf(scene: Scene, index = 0) {
  const { title, low, ramp, high } = itemsOf(scene, index);
  return {
    ...(title && { title: boxOf(title) }),
    low: boxOf(low),
    ramp: boxOf(ramp),
    high: boxOf(high),
  } as { title: Rect; low: Rect; ramp: Rect; high: Rect };
}

const right = (box: Rect) => box.x + box.width;
const bottom = (box: Rect) => box.y + box.height;
const middle = (box: Rect) => box.y + box.height / 2;
const meet = (a: Rect, b: Rect) =>
  Math.min(right(a), right(b)) - Math.max(a.x, b.x) > 0.01 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.01;

/** Every part of the ramps' legends inside `area`, the chart between its margins by default, and none over another. */
function expectInside(
  scene: Scene,
  { x, y, width, height }: Rect = { x: 8, y: 0, width: scene.width - 16, height: scene.height },
) {
  for (const ramp of rampsOf(scene)) {
    const boxes = ramp.items.map(boxOf);
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(x - 0.01);
      expect(right(box)).toBeLessThanOrEqual(x + width + 0.01);
      expect(box.y).toBeGreaterThanOrEqual(y - 0.01);
      expect(bottom(box)).toBeLessThanOrEqual(y + height + 0.01);
    }
    boxes.forEach((box, i) => {
      for (const other of boxes.slice(i + 1)) expect(meet(box, other)).toBe(false);
    });
  }
}

/** `box` without `by` pixels at each edge. */
const inner = ({ x, y, width, height }: Rect, by = 8): Rect => ({
  x: x + by,
  y: y + by,
  width: width - 2 * by,
  height: height - 2 * by,
});

/** How many lines a ramp's legend goes on. */
const linesOf = (scene: Scene, index = 0) =>
  new Set(Object.values(boxesOf(scene, index)).map(middle)).size;

/** `config` in SVG and PDF, which refuse what they cannot lay out. */
const exported = (config: ChartConfig, width: number, height: number) => {
  expect(renderToSVG({ ...config, width, height })).toContain("</svg>");
  expect(renderToPDF({ ...config, width, height }).length).toBeGreaterThan(0);
};

const PLACES: Place[] = [
  { side: "top" },
  { side: "bottom" },
  { side: "left" },
  { side: "right" },
  { inside: "top-left" },
  { inside: "bottom-right" },
];

describe("a color ramp's legend", () => {
  it.each(PLACES)(
    "stays inside the chart at every width, with the plot beside it (%j)",
    (place) => {
      for (const width of [640, 480, 400, 300, 240, 180]) {
        const { scene } = build({ marks: map(), legend: { place } }, width);
        expect(rampsOf(scene)).toHaveLength(1);
        expectInside(scene);
        const { plot } = scene.panels[0]!;
        expect(plot.width).toBeGreaterThanOrEqual((width - 16) / 2 - 16);
        if ("inside" in place) expectInside(scene, inner(plot));
        else for (const box of Object.values(boxesOf(scene))) expect(meet(box, plot)).toBe(false);
      }
    },
  );

  it("is one line, its ramp narrower where the chart is", () => {
    const wide = boxesOf(build({ marks: map() }, 480).scene);
    expect(new Set(Object.values(wide).map(middle)).size).toBe(1);
    expect(wide.ramp.width).toBe(120);
    expect(wide.low.x).toBeCloseTo(right(wide.title) + 10);
    const narrow = boxesOf(build({ marks: map() }, 300).scene);
    expect(new Set(Object.values(narrow).map(middle)).size).toBe(1);
    expect(narrow.ramp.width).toBeGreaterThanOrEqual(60);
    expect(narrow.ramp.width).toBeLessThan(120);
    // All the room is taken before a line breaks.
    expect(right(narrow.high)).toBeCloseTo(292);
  });

  it("puts its title over its values where one line has no room, and its ramp over them where two have none", () => {
    const two = boxesOf(build({ marks: map() }, 240).scene);
    expect(middle(two.low)).toBe(middle(two.ramp));
    expect(middle(two.high)).toBe(middle(two.ramp));
    expect(middle(two.ramp)).toBeGreaterThan(middle(two.title) + 10);
    expect([two.title.x, two.low.x]).toEqual([8, 8]);
    expect(two.ramp.width).toBe(120);
    const stacked = boxesOf(build({ marks: map() }, 140).scene);
    expect(stacked.ramp.width).toBe(120);
    expect(middle(stacked.low)).toBe(middle(stacked.high));
    expect(middle(stacked.low)).toBeGreaterThan(middle(stacked.ramp));
    expect(middle(stacked.ramp)).toBeGreaterThan(middle(stacked.title));
    // The values under the ramp's ends.
    expect(stacked.low.x).toBe(stacked.ramp.x);
    expect(right(stacked.high)).toBeCloseTo(right(stacked.ramp));
  });

  it("puts the high value under the low one where they do not fit side by side", () => {
    const { scene } = build({ marks: map() }, 100);
    const { low, ramp, high } = boxesOf(scene);
    expect(middle(high)).toBeGreaterThan(middle(low));
    expect(ramp.width).toBe(84);
    expect(right(high)).toBeCloseTo(right(ramp));
    expectInside(scene);
  });

  it.each([
    ["a long title", { title: "Sum of Total over every order shipped this year" }],
    ["long values", { colorDomain: [-1e17, 1e17] as [number, number] }],
  ])("never takes from the plot as the chart widens (%s)", (_, options) => {
    for (const side of ["left", "right"] as const) {
      let last = 0;
      for (let width = 100; width <= 600; width++) {
        const { scene } = build({ marks: map(options), legend: { place: { side } } }, width);
        const { plot } = scene.panels[0]!;
        expect(plot.width).toBeGreaterThanOrEqual(last - 0.01);
        last = plot.width;
      }
    }
  });

  it("cuts a title wider than its room, which the description keeps whole", () => {
    const whole = "Sum of Total over every order shipped this year";
    for (const place of PLACES) {
      const { model, scene } = build({ marks: map({ title: whole }), legend: { place } }, 240);
      expect(itemsOf(scene).title!.text).toMatch(/^Sum of .*…$/);
      expect(rampsOf(scene)[0]!.title.text).toBe(whole);
      expect(model.legendSummaries().join()).toContain(whole);
      expectInside(scene);
    }
  });

  it("breaks a value wider than its room after its separators, every digit kept", () => {
    const [least, most] = ["-100,000,000,000,000,000", "100,000,000,000,000,000"];
    for (const side of ["left", "right"] as const) {
      const { model, scene } = build(
        { marks: map({ colorDomain: [-1e17, 1e17] }), legend: { place: { side } } },
        180,
      );
      const { low, high } = itemsOf(scene);
      for (const { text } of [low, high]) expect(text).toMatch(/^-?\d+,(\d{3},|\n)+\d{3}$/);
      const drawn = [low, high].map(({ text }) => text.replaceAll("\n", ""));
      expect(drawn).toEqual([least, most]);
      const [ramp] = rampsOf(scene);
      expect([ramp!.low.text, ramp!.high.text]).toEqual([least, most]);
      // Half the room at most, so that the map keeps the rest.
      for (const box of Object.values(boxesOf(scene))) expect(box.width).toBeLessThanOrEqual(82);
      const { plot } = scene.panels[0]!;
      expect(plot.width).toBeGreaterThanOrEqual(82 - 16);
      for (const box of Object.values(boxesOf(scene))) expect(meet(box, plot)).toBe(false);
      expectInside(scene);
      expect(describeChart(model)).toContain("Map of 2 regions");
      expect(describeChart(model)).toContain(`from ${least} to ${most}.`);
    }
  });

  /** A heatmap of two cells, whose ramp's ends are 1 and 2 by default. */
  const pair = (options: { label?: string; colorDomain?: [number, number]; panel?: string } = {}) =>
    heatmap(table({ x: ["a", "b"], y: ["a", "b"], v: [1, 2] }), {
      x: "x",
      y: "y",
      color: "v",
      label: "Load",
      ...options,
    });

  describe("breaks a value wider than its room", () => {
    /** The low and high values as drawn beside the plot of a chart `width` wide. */
    const drawn = (width: number, high: number, config: Partial<ChartConfig>, low = -high) => {
      const { scene } = build(
        {
          marks: [pair({ colorDomain: [low, high] })],
          legend: { place: { side: "right" } },
          ...config,
        },
        width,
      );
      expectInside(scene);
      const items = itemsOf(scene);
      return [items.low.text, items.high.text];
    };
    const format = (format: object) => ({ fields: { v: { format } } });

    it("where the room ends in digits without separators, its sign with the first", () => {
      const plain = format({ useGrouping: false });
      expect(drawn(180, 12345678901, plain)).toEqual(["-1234567890\n1", "12345678901"]);
      expect(drawn(100, 12345678901, plain)).toEqual(["-12345\n67890\n1", "12345\n67890\n1"]);
    });
  });

  it("draws no width below zero, and an empty value, in a chart too small for any", () => {
    const boxed = { tickLabel: { background: { fill: "#eee" }, padding: 4 } };
    for (const style of [{}, boxed])
      for (const least of ["1", ""])
        for (const height of [240, 100, 70, 40, 20]) {
          const config: ChartConfig = {
            marks: [pair()],
            fields: { v: { mappings: [{ value: 1, text: least }] } },
            legend: { place: { inside: "top-right" }, style },
          };
          const { model, scene } = build(config, 240, height);
          const first = boxesOf(scene);
          for (const width of [60, 50, 40, 20]) {
            model.setSize(width, height, 1);
            const { low, ramp, high } = itemsOf(model.scene(estimateText));
            expect([low.text, high.text]).toEqual([least, "2"]);
            expect(ramp.width).toBeGreaterThanOrEqual(0);
            const svg = renderToSVG({ ...config, width, height });
            expect(svg).not.toMatch(/(width|height)="-|NaN/);
            expect(renderToPDF({ ...config, width, height }).length).toBeGreaterThan(0);
          }
          model.setSize(240, height, 1);
          expect(boxesOf(model.scene(estimateText))).toEqual(first);
        }
  });

  it("makes room for every line of its values", () => {
    const cells = table({ x: ["a", "b"], y: ["a", "b"], v: [1, 2] });
    const config: ChartConfig = {
      marks: [heatmap(cells, { x: "x", y: "y", color: "v", label: "Load" })],
      fields: {
        v: {
          mappings: [
            { value: 1, text: "one\nunit" },
            { value: 2, text: "two\nunits" },
          ],
        },
      },
    };
    const boxed = { tickLabel: { background: { fill: "#eee" }, padding: 2 } };
    for (const place of PLACES)
      for (const style of [{}, boxed])
        for (const width of [180, 100]) {
          const { scene } = build({ ...config, legend: { place, style } }, width);
          const { low, high } = itemsOf(scene);
          expect([low.text, high.text]).toEqual(["one\nunit", "two\nunits"]);
          expectInside(scene);
        }
  });

  it("paints a title that fits as it is written, however its width rounds", () => {
    /** What a legend's title says in the static SVG of a chart. */
    const painted = (label: string, place: Place, width: number, height: number) => {
      const color = "#123456";
      const legend = { place, style: { legendTitle: { color } } };
      const svg = renderToSVG({ marks: [pair({ label })], legend, width, height });
      return svg.match(new RegExp(`<text[^>]*${color}[^>]*>([^<]*)`))?.[1];
    };
    for (const label of ["Rate", "Speed"])
      for (const place of PLACES)
        for (const height of [240, 50]) expect(painted(label, place, 640, height)).toBe(label);
    expect(painted("Requests per second", { side: "right" }, 200, 240)).toMatch(/^Reques.*…$/);
  });

  it("draws nothing for a blank title, and takes no line for it", () => {
    const cells = table({ x: ["a", "b"], y: ["a", "b"], v: [1, 2] });
    const style = { legendTitle: { background: { fill: "#123456" }, padding: 4 } };
    for (const place of PLACES) {
      const [titled, ...blank] = ["Load", "", "  "].map((label) => {
        const config: ChartConfig = {
          marks: [heatmap(cells, { x: "x", y: "y", color: "v", label })],
          legend: { place, style },
        };
        const svg = renderToSVG({ ...config, width: 240, height: 240 });
        expect(svg.includes("#123456")).toBe(label === "Load");
        const { scene } = build(config, 240);
        expect(rampsOf(scene)[0]!.title.text).toBe(label);
        expectInside(scene);
        expect(itemsOf(scene).title === undefined).toBe(label !== "Load");
        return boxesOf(scene);
      });
      if ("inside" in place) continue;
      // The values start a line, and the ramp a stack.
      for (const { low, ramp } of blank)
        if (place.side === "top" || place.side === "bottom") expect(low.x).toBeCloseTo(8);
        else expect(ramp.y).toBeLessThan(titled!.ramp.y - 20);
    }
  });

  it.each(["start", "center", "end"] as const)(
    "aligns its lines at their left, itself at the %s",
    (align) => {
      for (const side of ["top", "bottom"] as const) {
        const { scene } = build({ marks: map(), legend: { place: { side, align } } }, 240);
        const boxes = Object.values(boxesOf(scene));
        const { title, low } = boxesOf(scene);
        expect(title.x).toBeCloseTo(low.x);
        const [from, to] = [Math.min(...boxes.map(({ x }) => x)), Math.max(...boxes.map(right))];
        const room = { start: from - 8, center: (from + to) / 2 - 120, end: 232 - to };
        expect(room[align]).toBeCloseTo(0);
        expectInside(scene);
      }
    },
  );

  it("flows after series entries, onto a row of its own where it does not fit beside them", () => {
    const rows = table({ x: [0, 1, 2], a: [1, 2, 3], b: [3, 2, 1], load: [4120, 9000, 412300.5] });
    const marks = [
      line(rows, { x: "x", y: ["a", "b"] }),
      point(rows, { x: "x", y: "a", color: "load" }),
    ];
    for (const width of [640, 400, 300, 220]) {
      const { scene } = build({ marks }, width);
      const entries = legendOf(scene);
      expect(entries.length).toBeGreaterThan(1);
      expectInside(scene);
      const { title } = boxesOf(scene);
      const last = entries.at(-1)!;
      expect(title.x > last.x || middle(title) > last.y).toBe(true);
    }
  });

  it("stands beside another, or under it, each in the chart", () => {
    for (const place of PLACES)
      for (const align of ["start", "end"] as const)
        for (const width of [720, 360, 240]) {
          const placed = "side" in place ? { ...place, align } : place;
          const { scene } = build({ marks: both, legend: { place: placed } }, width);
          expect(rampsOf(scene)).toHaveLength(2);
          expectInside(scene);
          const [one, two] = [0, 1].map((k) => boxesOf(scene, k));
          for (const box of Object.values(one!))
            for (const other of Object.values(two!)) expect(meet(box, other)).toBe(false);
          // Each keeps its own lines together, whatever stands beside it.
          for (const { title, low, ramp } of [one!, two!])
            if (middle(title) !== middle(ramp))
              expect(title.x).toBeCloseTo(Math.min(low.x, ramp.x));
        }
  });

  const cells = table({ x: ["a", "b"], y: ["a", "b"], v: [4120, 412300.5], w: [0.25, 7000] });
  const totals = heatmap(cells, { x: "x", y: "y", color: "v", label: "Sum of Total" });
  const both = [totals, point(cells, { x: "x", y: "y", color: "w" })];

  const series = table({ x: [0, 1, 2], a: [1, 2, 3], b: [3, 2, 1], load: [4120, 9000, 412300.5] });

  describe.each(["left", "right"] as const)("%s of a plot too short for the stack", (side) => {
    const place = { side };
    /** The scene of `config`, which stays as it is drawn again, its legend in the chart and off the plot. */
    const drawn = (config: ChartConfig, width: number, height: number) => {
      const { model, scene } = build(config, width, height);
      expectInside(scene);
      const { plot } = scene.panels.find(({ key }) => key === "p") ?? scene.panels[0]!;
      rampsOf(scene).forEach((_, k) => {
        for (const box of Object.values(boxesOf(scene, k)))
          expect(right(box) <= plot.x || box.x >= right(plot)).toBe(true);
      });
      const again = model.scene(estimateText);
      expect(boxesOf(again)).toEqual(boxesOf(scene));
      expect(again.panels.map(({ plot }) => plot)).toEqual(scene.panels.map(({ plot }) => plot));
      return { model, scene, plot };
    };
    it("goes on two lines, then on one, as the chart's height asks", () => {
      const at = (mark: ChartConfig["marks"][number], height: number) => {
        const { scene, plot } = drawn({ marks: [mark], legend: { place } }, 480, height);
        return { lines: linesOf(scene), ramp: boxesOf(scene).ramp.width, plot: plot.width };
      };
      const [stack, two, one] = [80, 50, 40].map((height) => at(totals, height));
      expect([stack, two, one].map((form) => form!.lines)).toEqual([3, 2, 1]);
      // Between its values the ramp is as short as it goes, and the plot keeps half the chart.
      expect([stack, two, one].map((form) => form!.ramp)).toEqual([120, 40, 40]);
      expect(two!.plot).toBeGreaterThan(240);
      expect(one!.plot).toBeGreaterThan(190);
      // Short values leave it a stack's width.
      expect(at(pair(), 50).plot).toBeCloseTo(at(pair(), 80).plot);
    });

    it("keeps its values and leaves its title out where one line has no room", () => {
      const whole = (config: ChartConfig, width: number, height: number) => {
        const { model, scene, plot } = drawn(config, width, height);
        exported(config, width, height);
        const { title, low, high } = itemsOf(scene);
        expect([low.text, high.text]).toEqual(["4,120", "412,300.5"]);
        expect(rampsOf(scene)[0]!.title.text).toBe("Sum of Total");
        expect(describeChart(model)).toContain("Sum of Total");
        return { title, plot: plot.width, lines: linesOf(scene) };
      };
      const short = whole({ marks: map(), legend: { place } }, 200, 45);
      expect(short).toMatchObject({ title: undefined, lines: 2 });
      // As wide as its values side by side, and no wider.
      expect(short.plot).toBeGreaterThan(64);

      // A title whose box leaves it no room, then an ellipsis' room.
      const padded = { legendTitle: { background: { fill: "#eee" }, padding: 45 } };
      const config = { marks: map(), legend: { place, style: padded } };
      const [narrow, wide] = [210, 211].map((width) => whole(config, width, 80));
      expect([narrow!.title, wide!.title]).toEqual([undefined, undefined]);
      expect(wide!.plot).toBeCloseTo(narrow!.plot + 0.5);
    });
  });

  describe("inside a plot too short for the stack", () => {
    const corners: Place[] = [
      { inside: "top-left" },
      { inside: "top-right" },
      { inside: "bottom-left" },
      { inside: "bottom-right" },
    ];

    it.each(corners)("goes on fewer lines, with the legend it is part of (%j)", (place) => {
      const { scene } = build({ marks: both, legend: { place } }, 480, 120);
      const { plot } = scene.panels[0]!;
      expect(rampsOf(scene)).toHaveLength(2);
      expectInside(scene, inner(plot));
      for (const { title, ramp } of [boxesOf(scene, 0), boxesOf(scene, 1)])
        expect(middle(title)).toBe(middle(ramp));
      const entries = legendOf(scene);
      expect(entries.length).toBeGreaterThan(0);
      for (const { y } of entries) {
        expect(y - 6).toBeGreaterThanOrEqual(plot.y + 8);
        expect(y + 6).toBeLessThanOrEqual(bottom(plot) - 8);
      }
      // Where it has the height, it is stacked.
      const tall = boxesOf(build({ marks: both, legend: { place } }, 480, 320).scene);
      expect(middle(tall.title)).toBeLessThan(middle(tall.ramp));
    });
  });

  it("fits log and diverging ramps, their middles in place", () => {
    const log = rampsOf(build({ marks: map({ colorType: "log" }) }, 240).scene)[0]!;
    expect([log.low.text, log.high.text]).toEqual(["4,120", "412,300.5"]);
    const { model, scene } = build({ marks: map({ colorMidpoint: 100000 }) }, 240);
    const share = (100000 - 4120) / (412300.5 - 4120);
    const at = (scene: Scene) => {
      const { ramp } = itemsOf(scene);
      expect(ramp.stops.length % 2).toBe(1);
      expect(rampsOf(scene)[0]!.middle).toBeCloseTo(share, 10);
      expect(ramp.offsets[(ramp.stops.length - 1) / 2]).toBeCloseTo(share, 10);
      expect([ramp.offsets[0], ramp.offsets.at(-1)]).toEqual([0, 1]);
      expectInside(scene);
      return ramp.width;
    };
    expect(at(scene)).toBe(120);
    model.setSize(100, 240, 1);
    expect(at(model.scene(estimateText))).toBe(84);
    model.setSize(240, 240, 1);
    expect(at(model.scene(estimateText))).toBe(120);
  });

  describe("of a chart whose panels lack room", () => {
    const four = ["p", "q", "r", "s"];
    const days = table({
      site: ["a", "a", "b", "b", "c", "c"],
      day: ["Mon", "Tue", "Mon", "Tue", "Mon", "Tue"],
      kind: ["x", "x", "x", "x", "x", "x"],
      load: [1, 2, 3, 4, 5, 6],
    });
    const faceted = (columns: number): ChartConfig => ({
      marks: [heatmap(days, { x: "day", y: "kind", color: "load", label: "Load" })],
      facet: facet("site", { columns }),
    });
    /** The scenes of `config` at each of `sizes` in turn, each as drawn afresh and as it stays. */
    const resized = (config: ChartConfig, sizes: readonly (readonly [number, number])[]) => {
      const { model } = build(config, ...sizes[0]!);
      return sizes.map(([width, height]) => {
        model.setSize(width, height, 1);
        const seen = [
          model.scene(estimateText),
          model.scene(estimateText),
          build(config, width, height).scene,
        ].map((scene) => ({
          plots: scene.panels.map(({ plot }) => plot),
          ramps: rampsOf(scene).map(({ items }) => items.map(boxOf)),
        }));
        expect(seen[1]).toEqual(seen[0]);
        expect(seen[2]).toEqual(seen[0]);
        const scene = model.scene(estimateText);
        expectInside(scene);
        exported(config, width, height);
        const [ramp] = rampsOf(scene).map((_, k) => Math.round(boxesOf(scene, k).ramp.width));
        const least = Math.min(...scene.panels.map(({ plot }) => plot.width));
        return { ramp, least: Math.round(least) };
      });
    };

    it.each(["left", "right"] as const)("%s of them gives them its own", (side) => {
      const at = (width: number) => [width, 100] as const;
      const columned: ChartConfig = {
        marks: four.map((id) => pair({ panel: id })),
        panels: panels(
          columns(
            [1, 1, 1, 1],
            four.map((id) => panel(id)),
          ),
        ),
        guides: [legend({ place: { side }, maxShare: 1 / 3 })],
      };
      // Past its share at 399, whole again at 460.
      expect(resized(columned, [399, 400, 430, 460, 480, 399].map(at))).toEqual([
        { ramp: undefined, least: 67 },
        { ramp: 60, least: 48 },
        { ramp: 90, least: 48 },
        { ramp: 120, least: 48 },
        { ramp: 120, least: 53 },
        { ramp: undefined, least: 67 },
      ]);
      const single: ChartConfig = {
        marks: [pair({ panel: "p" })],
        panels: panels(panel("p")),
        guides: [legend({ place: { side }, maxShare: 0.55 })],
      };
      expect(resized(single, [175, 176, 175].map(at))).toEqual([
        { ramp: undefined, least: 139 },
        { ramp: 76, least: 48 },
        { ramp: undefined, least: 139 },
      ]);
      const wrapped = { ...faceted(3), legend: { place: { side }, maxShare: 0.5 } };
      const [before, after, wide] = resized(wrapped, [260, 280, 360].map(at));
      expect(before!.ramp).toBeUndefined();
      expect(after!.ramp).toBeGreaterThan(40);
      expect(after!.ramp).toBeLessThan(80);
      expect(wide!.ramp).toBe(120);
      expect([after!.least, wide!.least]).toEqual([48, 52]);
    });

    it("beside them gives as much as its height lets it, and another the rest", () => {
      const three = four.slice(1);
      const config: ChartConfig = {
        marks: three.map((id) =>
          heatmap(cells, { x: "x", y: "y", color: "v", colorDomain: [-1e13, 1e13], panel: id }),
        ),
        panels: panels(
          columns(
            [1, 1, 1],
            three.map((id) => panel(id)),
          ),
        ),
        guides: [legend({ place: { side: "right" } }), legend({ place: { side: "right" } })],
      };
      expect(resized(config, [[508, 135]])).toEqual([{ ramp: 192, least: 48 }]);
      expect(rampsOf(build(config, 508, 135).scene)).toHaveLength(2);
      // At the least width where both give all they can, which adds up to a fraction of a pixel.
      expect(rampsOf(build(config, 369, 135).scene)).toHaveLength(2);
    });

    it("beside them goes where it cannot give enough, only with a share", () => {
      const config = (options: { maxShare?: number }): ChartConfig => ({
        marks: four.map((id) => pair({ panel: id })),
        panels: panels(
          columns(
            [1, 1, 1, 1],
            four.map((id) => panel(id)),
          ),
        ),
        guides: [legend({ place: { side: "right" }, ...options })],
      });
      expect(resized(config({ maxShare: 1 }), [[370, 100]])).toEqual([
        { ramp: undefined, least: 60 },
      ]);
      expect(build(config({ maxShare: 1 }), 370, 100).model.omittedForRoom().omittedLegend).toBe(
        true,
      );
      expect(() => build(config({}), 370, 100)).toThrow(/needs at least \d+ px of width/);
      expect(resized(config({}), [[390, 100]])).toEqual([{ ramp: 50, least: 48 }]);
      const { model } = build(config({}), 390, 100);
      model.setSize(370, 100, 1);
      expect(() => model.scene(estimateText)).toThrow(/needs at least \d+ px of width/);
      model.setSize(480, 100, 1);
      expect(boxesOf(model.scene(estimateText)).ramp.width).toBe(120);
    });

    it.each(["top", "bottom"] as const)("%s of them goes on one line", (side) => {
      const lines = (config: ChartConfig, height: number) => {
        resized(config, [[240, height]]);
        return linesOf(build(config, 240, height).scene);
      };
      const stacked: ChartConfig = {
        marks: [
          heatmap(cells, { x: "x", y: "y", color: "v", label: "Sum of Total", panel: "p" }),
          line(series, { x: "x", y: "a", panel: "q" }),
        ],
        panels: panels(rowsOf([1, 1], [panel("p"), panel("q")])),
        legend: { place: { side } },
      };
      expect([160, 200].map((height) => lines(stacked, height))).toEqual([1, 2]);
      const wrapped = { ...faceted(1), legend: { place: { side } } };
      const narrow = [210, 215, 260].map((height) => {
        const { scene } = build(wrapped, 140, height);
        expect(renderToSVG({ ...wrapped, width: 140, height })).toContain("</svg>");
        return linesOf(scene);
      });
      expect(narrow).toEqual([1, 1, 2]);
    });
  });

  describe("of one panel", () => {
    const rows = table({ x: [0, 1, 2], y: [1, 2, 3], load: [4120, 9000, 412300.5] });
    const places: Place[] = [
      { side: "top", scope: "panel" },
      { side: "bottom", scope: "panel" },
      { side: "left", scope: "panel" },
      { side: "right", scope: "panel" },
      { inside: "top-left" },
      { inside: "bottom-right" },
    ];

    it.each(places)("fits its panel among subplots, first drawn as it stays (%j)", (place) => {
      const { model, scene } = build(
        {
          marks: [
            line(rows, { x: "x", y: "y", panel: "one" }),
            point(rows, { x: "x", y: "y", color: "load", panel: "two" }),
          ],
          panels: panels(columns([1, 1], [panel("one"), panel("two")])),
          guides: [legend({ panel: "two", place })],
        },
        480,
        320,
      );
      expect(rampsOf(scene)).toHaveLength(1);
      const [one, two] = scene.panels.map(({ plot }) => plot);
      expect(two!.width).toBeGreaterThan(60);
      if ("inside" in place) expectInside(scene, inner(two!));
      else {
        const x = right(one!);
        expectInside(scene, { x, y: 0, width: 480 - x, height: 320 });
        for (const box of Object.values(boxesOf(scene))) expect(meet(box, two!)).toBe(false);
      }
      const first = boxesOf(scene);
      for (let k = 0; k < 3; k++) expect(boxesOf(model.scene(estimateText))).toEqual(first);
    });

    it.each([0.5, 0.2])("fits an inset %d of its panel wide", (fraction) => {
      const { model, scene } = build(
        {
          marks: [
            line(rows, { x: "x", y: "y", panel: "one" }),
            point(rows, { x: "x", y: "y", color: "load", panel: "small" }),
          ],
          panels: panels(
            panel("one", [inset("small", { width: { fraction }, height: { px: 200 } })]),
          ),
          guides: [legend({ panel: "small", place: { inside: "top-left", inset: 2 } })],
        },
        480,
        320,
      );
      const { plot } = scene.panels.find(({ key }) => key === "small")!;
      expect(plot.width).toBeGreaterThan(20);
      expectInside(scene, inner(plot, 2));
      expect(boxesOf(scene).title.x).toBeCloseTo(plot.x + 2);
      const first = boxesOf(scene);
      expect(boxesOf(model.scene(estimateText))).toEqual(first);
    });
  });
});
