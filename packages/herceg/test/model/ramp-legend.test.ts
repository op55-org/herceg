// The legend of a color ramp in the room it has: one line, two, or stacked,
// its ramp narrower, inside the chart in every place a legend goes.
import { describe, expect, it } from "vitest";
import { fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import { axis, legend } from "../../src/guides/options.ts";
import { estimateText, textWidth } from "../../src/layout/text.ts";
import { columns, inset, panel, rows as rowsOf } from "../../src/layout.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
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

  it("is as wide in a column at every width, so that the plot takes what a chart gains", () => {
    const at = (width: number, place: Place) => {
      const { scene } = build({ marks: map(), legend: { place } }, width);
      const { title, low, ramp, high } = boxesOf(scene);
      expect(middle(title)).toBeLessThan(middle(ramp));
      expect(middle(ramp)).toBeLessThan(middle(low));
      expect(middle(low)).toBe(middle(high));
      return [ramp.width, scene.panels[0]!.plot.width];
    };
    for (const place of PLACES.slice(2)) {
      const [ramp, plot] = at(300, place);
      expect(ramp).toBe(120);
      expect(at(640, place)).toEqual([120, plot! + 340]);
    }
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

    it("before its exponent, which keeps its sign and digits", () => {
      const scientific = format({ notation: "scientific" });
      expect(drawn(120, 1.23e-5, scientific, -1.23e-12)).toEqual(["-1.23\nE-12", "1.23E-5"]);
      expect(drawn(80, 1.23e-5, scientific, -1.23e-12)).toEqual(["-1.23\nE-12", "1.23\nE-5"]);
      const swedish = drawn(120, 1.23e-5, { locale: "sv-SE", ...scientific }, -1.23e-12);
      expect(swedish).toEqual(["−1,23\n×10^−12", "1,23\n×10^−5"]);
    });

    it("after the separators of its thousands, in every script's digits", () => {
      expect(drawn(180, 123456789, { locale: "ar-EG" })).toEqual([
        "\u061c-١٢٣٬٤٥٦٬\n٧٨٩",
        "١٢٣٬٤٥٦٬٧٨٩",
      ]);
      expect(drawn(120, 123456789, { locale: "hi-IN" })).toEqual([
        "-12,34,\n56,789",
        "12,34,\n56,789",
      ]);
      // Spaces that separate them end a line, and are not drawn there.
      expect(drawn(120, 123456789, { locale: "fr-FR" })).toEqual([
        "-123\n456\u202f789",
        "123\u202f456\n789",
      ]);
    });

    it("before its unit, sooner than in its number", () => {
      const speed = format({ style: "unit", unit: "kilometer-per-hour" });
      for (const width of [180, 140])
        expect(drawn(width, 1234567, speed, 0)).toEqual(["0 km/h", "1,234,567\nkm/h"]);
      expect(drawn(120, 1234567, speed, 0)).toEqual(["0 km/h", "1,234,\n567\nkm/h"]);
      const french = drawn(150, 1234567, { locale: "fr-FR", ...speed }, 0);
      expect(french[1]).toBe("1\u202f234\u202f567\nkm/h");
    });

    it("after its number, whole, before a percent or degree sign", () => {
      const percent = format({ style: "percent", minimumFractionDigits: 2 });
      expect(drawn(100, 0.1234, percent)).toEqual(["-12.34\n%", "12.34\n%"]);
      expect(drawn(100, 0.1234, { locale: "fa-IR", ...percent })[1]).toBe("۱۲٫۳۴\n٪");
      const celsius = format({ style: "unit", unit: "celsius", unitDisplay: "narrow" });
      expect(drawn(110, 0.123, celsius)).toEqual(["-0.123\n°C", "0.123\n°C"]);
      const euros = format({ style: "currency", currency: "EUR", minimumFractionDigits: 0 });
      expect(drawn(112, 12345, { locale: "de-DE", ...euros })).toEqual(["-12.345\n€", "12.345\n€"]);
    });

    it("in its digits, not between them and a currency with its sign", () => {
      const code = (currency: string) =>
        format({ style: "currency", currency, currencyDisplay: "code" });
      expect(drawn(180, 123456.78, code("USD"))).toEqual([
        "-USD\u00a0123,\n456.78",
        "USD\u00a0123,\n456.78",
      ]);
      const { v } = code("USD").fields;
      const accounting = { fields: { v: { format: { ...v.format, currencySign: "accounting" } } } };
      expect(drawn(180, 123456.78, accounting as Partial<ChartConfig>)[0]).toBe(
        "(USD\u00a0123,\n456.78)",
      );
      const rials = { locale: "fa-IR", ...format({ style: "currency", currency: "IRR" }) };
      const lines = drawn(220, 123456789, rials).map((text) => text.split("\n"));
      expect(lines.map((parts) => parts.at(-1))).toEqual(["۴۵۶٬۷۸۹", "۴۵۶٬۷۸۹"]);
      expect(lines[0]![0]).toMatch(/−.*ریال.*۱۲۳٬$/);
      // Without a sign, a word goes before its digits are parted.
      expect(drawn(120, 123456, code("USD"))[1]).toBe("USD\n123,\n456.00");
    });

    it("before the digits its fraction goes with, where they fit together", () => {
      const code = format({ style: "currency", currency: "USD", currencyDisplay: "code" });
      expect(drawn(120, 123456.78, code)).toEqual([
        "-USD\u00a01\n23,\n456.78",
        "USD\n123,\n456.78",
      ]);
      // Too narrow for both, the fraction stands alone, as thousands do.
      expect(drawn(88, 123456.78, code)[1]).toBe("USD\n123,\n456.\n78");
      const thousands = format({ minimumFractionDigits: 3 });
      expect(drawn(90, 123456.789, thousands)[1]).toBe("123,\n456.\n789");
    });

    it("on no more lines where it has more room", () => {
      const fields = {
        v: { format: { notation: "scientific", maximumFractionDigits: 9 } },
      } as const;
      const config: ChartConfig = {
        marks: [pair({ colorDomain: [-1.123456789e-12, 1.123456789e-5], panel: "p" })],
        panels: panels(panel("p")),
        guides: [legend({ panel: "p", place: { side: "right", scope: "panel" } })],
        fields,
      };
      let last = Number.POSITIVE_INFINITY;
      const { model } = build(config, 170, 400);
      for (let width = 170; width <= 300; width++) {
        model.setSize(width, 400, 1);
        const { low, high } = itemsOf(model.scene(estimateText));
        const lines = low.text.split("\n").length + high.text.split("\n").length;
        expect(lines).toBeLessThanOrEqual(last);
        last = lines;
      }
      expect(last).toBe(2);
      // Heights its lines just fit render at every width too, resized or drawn anew.
      for (const width of [174, 175, 190]) {
        model.setSize(width, 150, 1);
        const resized = model.scene(estimateText);
        expectInside(resized);
        expect(boxesOf(resized)).toEqual(boxesOf(build(config, width, 150).scene));
        expect(renderToSVG({ ...config, width, height: 150 })).toContain("E-12");
      }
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
    for (const label of ["Rate", "Age", "kg", "A", "Speed", "Weight"])
      for (const place of PLACES)
        for (const height of [240, 50, 40]) expect(painted(label, place, 640, height)).toBe(label);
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

  it("draws nothing for a title its room cuts to nothing", () => {
    const config: ChartConfig = {
      marks: [pair({ label: "H" })],
      legend: {
        place: { inside: "top-left" },
        style: { legendTitle: { background: { fill: "#123456" }, padding: 3 } },
      },
    };
    expect(renderToSVG({ ...config, width: 60, height: 240 })).not.toContain("#123456");
    const { scene } = build(config, 60);
    expect(itemsOf(scene).title).toBeUndefined();
    expect(rampsOf(scene)[0]!.title.text).toBe("H");
    expect(renderToSVG({ ...config, width: 240, height: 240 })).toContain("#123456");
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

  it("fits under a legend's title, and in its paints and boxes", () => {
    const big = { fontSize: 18 };
    const boxed = { background: { fill: "#eee" }, padding: 4 };
    for (const place of PLACES)
      for (const style of [
        {},
        { legendTitle: big, tickLabel: big },
        { legendTitle: boxed, tickLabel: boxed },
      ]) {
        const { scene } = build({ marks: map(), legend: { place, title: "Totals", style } }, 300);
        expect(rampsOf(scene)).toHaveLength(1);
        expectInside(scene);
      }
  });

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

  const cells = table({ x: ["a", "b"], y: ["a", "b"], v: [4120, 412300.5], w: [0.25, 7000] });
  const totals = heatmap(cells, { x: "x", y: "y", color: "v", label: "Sum of Total" });
  const both = [totals, point(cells, { x: "x", y: "y", color: "w" })];
  /** A panel with its legend beside it. */
  const panelled = (side: "left" | "right" = "right"): ChartConfig => ({
    marks: [pair({ panel: "p" })],
    panels: panels(panel("p")),
    guides: [legend({ panel: "p", place: { side, scope: "panel" } })],
  });

  it("stands beside another, or under it, each in the chart", () => {
    for (const place of PLACES)
      for (const align of ["start", "center", "end"] as const)
        for (const width of [720, 480, 360, 240]) {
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

  const series = table({ x: [0, 1, 2], a: [1, 2, 3], b: [3, 2, 1], load: [4120, 9000, 412300.5] });
  /** Two series, and points a ramp colors. */
  const withSeries = {
    marks: [
      line(series, { x: "x", y: ["a", "b"] }),
      point(series, { x: "x", y: "a", color: "load", id: "load" }),
    ],
  };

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

    it("has room for its title on one line before a longer ramp", () => {
      const { scene, plot } = drawn({ marks: [pair()], legend: { place } }, 240, 40);
      expect(linesOf(scene)).toBe(1);
      expect(itemsOf(scene).title!.text).toBe("Load");
      const { ramp } = boxesOf(scene);
      expect(ramp.width).toBeGreaterThan(40);
      expect(ramp.width).toBeLessThan(60);
      const untitled = drawn({ marks: [pair({ label: "" })], legend: { place } }, 240, 40);
      expect(untitled.plot.width).toBeCloseTo(plot.width);
    });

    it.each<[string, () => ChartConfig, number[], number]>([
      ["a map", () => ({ marks: map() }), [40, 56, 70], 100],
      ["a heatmap", () => ({ marks: [totals] }), [40, 56, 70], 100],
      ["long values", () => ({ marks: [pair({ colorDomain: [0, 1e14] })] }), [40, 56, 70], 100],
      ["a panel", () => panelled(side), [54, 70, 84], 180],
    ])("never takes from the plot as the chart widens (%s)", (what, make, heights, from) => {
      const config = { legend: { place }, ...make() };
      for (const height of heights) {
        let last = 0;
        for (let width = from; width <= 320; width++) {
          const { model, scene } = build(config, width, height);
          const { plot } = scene.panels[0]!;
          expect(plot.width).toBeGreaterThanOrEqual(Math.max(last - 0.01, 10));
          last = plot.width;
          if (what === "a map") expect(describeChart(model)).toContain("Map of 2 regions");
        }
        // Whole and beside the plot once it has the room.
        drawn(config, 320, height);
      }
      for (const width of [264, 265]) exported(config, width, 56);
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

    it("goes by the height the plots have, which labels in boxes and legends that are left out change", () => {
      const tickLabel = { background: { fill: "#eee" }, padding: 14 };
      const boxed: ChartConfig = {
        marks: [pair()],
        legend: { place },
        y: { style: { tickLabel } },
      };
      const { scene } = drawn(boxed, 480, 60);
      expect(itemsOf(scene).title!.y).toBeGreaterThan(24);
      expect(linesOf(scene)).toBe(1);
      exported(boxed, 480, 60);

      const config = (maxShare: number): ChartConfig => ({
        ...withSeries,
        legend: { place: { side: "top" }, maxShare },
        guides: [legend({ include: [{ mark: "load", channel: "color" }], place })],
      });
      const [kept, dropped] = [1, 0.01].map((share) => drawn(config(share), 480, 80));
      expect([linesOf(kept!.scene), linesOf(dropped!.scene)]).toEqual([2, 3]);
    });

    it("counts the chart's title, its own, and its series entries", () => {
      const titled = { title: "Traffic", legend: { title: "Requests", place } };
      for (const mark of [pair(), totals])
        for (const height of [70, 80, 100, 120]) drawn({ marks: [mark], ...titled }, 480, height);
      const below = { text: "Traffic", place: { side: "bottom" } } as const;
      for (const height of [64, 80])
        drawn({ marks: [totals], title: below, legend: { place } }, 480, height);
      for (const height of [44, 60, 80]) {
        const { scene } = drawn({ marks: [totals], padding: 10, legend: { place } }, 480, height);
        for (const box of Object.values(boxesOf(scene))) expect(bottom(box)).toBeLessThan(height);
      }
    });

    it("holds two ramps and a series entry", () => {
      for (const height of [80, 120]) {
        const { scene } = drawn({ marks: both, legend: { place } }, 480, height);
        const [entry] = legendOf(scene);
        expect(entry!.y - 6).toBeGreaterThanOrEqual(0);
        expect(entry!.y).toBeLessThan(middle(boxesOf(scene, 0).title));
        expect([linesOf(scene, 0), linesOf(scene, 1)]).toEqual(height === 80 ? [1, 1] : [2, 2]);
      }
      // Too short for a line each, the last goes past the chart's end, still at its corner.
      const { scene } = build({ marks: both, legend: { place } }, 480, 50);
      expect([linesOf(scene, 0), linesOf(scene, 1)]).toEqual([1, 1]);
      const tall = build({ marks: both, legend: { place } }, 480, 320).scene;
      expect(legendOf(scene)[0]!.y).toBe(legendOf(tall)[0]!.y);
      expect(bottom(boxesOf(scene, 1).low)).toBeGreaterThan(50);
      for (const k of [0, 1])
        for (const box of Object.values(boxesOf(scene, k))) {
          expect(box.x).toBeGreaterThanOrEqual(8 - 0.01);
          expect(right(box)).toBeLessThanOrEqual(472 + 0.01);
        }
    });

    it("leaves room for legends above and below the plots", () => {
      for (const above of ["top", "bottom"] as const) {
        const config: ChartConfig = {
          ...withSeries,
          legend: { place: { side: above } },
          guides: [legend({ include: [{ mark: "load", channel: "color" }], place })],
        };
        const [tall, short] = [160, 80].map((height) => drawn(config, 480, height));
        expect(linesOf(tall!.scene)).toBe(3);
        expect(linesOf(short!.scene)).toBeLessThan(3);
      }
    });

    it("lets a panel have the height it had without it", () => {
      const one = panelled(side);
      for (const [height, lines] of [
        [54, 1],
        [70, 2],
        [84, 3],
      ] as const) {
        expect(linesOf(drawn(one, 480, height).scene)).toBe(lines);
        // Narrow, where a longer form would leave the plot too little.
        expect(linesOf(drawn(one, 200, height).scene)).toBe(lines);
        exported(one, 200, height);
      }
      expect(drawn(one, 220, 70).plot.width).toBeCloseTo(drawn(one, 220, 84).plot.width);

      const other = (layout: ReturnType<typeof panels>): ChartConfig => ({
        marks: [
          line(series, { x: "x", y: "a", panel: "q" }),
          heatmap(cells, { x: "x", y: "y", color: "v", label: "Sum of Total", panel: "p" }),
        ],
        panels: layout,
        guides: one.guides,
      });
      // In a column narrower than its values, which the panel beside it makes
      // room for, but not for the title.
      const narrow = drawn(other(panels(columns([3, 1], [panel("q"), panel("p")]))), 480, 60);
      expect(boxesOf(narrow.scene).ramp.width).toBe(40);
      expect(itemsOf(narrow.scene).title).toBeUndefined();
      const small = inset("p", { width: { fraction: 0.8 }, height: { fraction: 0.8 } });
      drawn(other(panels(panel("q", [small]))), 640, 120);
    });

    it("goes on fewer lines beside the panel without the height alone", () => {
      const beside = (id: string) => legend({ panel: id, place: { side, scope: "panel" } });
      const config = (listed: string[], rows: (number | { px: number })[]): ChartConfig => ({
        marks: [
          heatmap(cells, { x: "x", y: "y", color: "v", label: "Sum of Total", panel: "q" }),
          pair({ panel: "p" }),
        ],
        panels: panels(rowsOf(rows as [number, { px: number }], [panel("q"), panel("p")])),
        guides: listed.map(beside),
      });
      for (const listed of [
        ["q", "p"],
        ["p", "q"],
      ]) {
        const at = (rows: (number | { px: number })[], height: number) => {
          const given = config(listed, rows);
          const { scene } = drawn(given, 240, height);
          exported(given, 240, height);
          return ["q", "p"].map((id) => linesOf(scene, listed.indexOf(id)));
        };
        expect(at([1, { px: 36 }], 240)).toEqual([3, 2]);
        // Rows sharing too little height: the taller one's legend keeps its lines.
        expect(at([3, 1], 150)).toEqual([3, 1]);
      }
    });

    it("stays within its row, however little a longer form is past it", () => {
      const boxed = { background: { fill: "#eee" }, padding: 0 };
      const style = { legendTitle: boxed, tickLabel: boxed };
      for (const align of ["start", "center", "end"] as const) {
        const at = (height: number) => {
          const beside = legend({ panel: "p", place: { side, scope: "panel", align }, style });
          const config: ChartConfig = {
            marks: [line(series, { x: "x", y: "a", panel: "q" }), pair({ panel: "p" })],
            panels: panels(rowsOf([1, 1], [panel("q"), panel("p")])),
            guides: [beside],
          };
          const { scene, plot } = drawn(config, 480, height);
          for (const box of Object.values(boxesOf(scene))) {
            expect(box.y).toBeGreaterThanOrEqual(plot.y - 0.01);
            expect(bottom(box)).toBeLessThanOrEqual(bottom(plot) + 0.01);
          }
          return [plot.height, linesOf(scene)];
        };
        // Two lines are 34 pixels tall.
        expect([at(141), at(142)]).toEqual([
          [33.5, 1],
          [34, 2],
        ]);
      }
    });
  });

  it("alone has a legend inside a plot measured again", () => {
    const series = table({ x: [0, 1, 2], Alpha: [1, 2, 3], Beta: [3, 2, 1] });
    const lines = line(series, { x: "x", y: ["Alpha", "Beta"] });
    /** How often scenes, the first and one after it, measure an entry's label. */
    const counted = (
      marks: ChartConfig["marks"],
      place: Place,
      height: number,
      config: Partial<ChartConfig> = { legend: { place } },
    ) => {
      let count = 0;
      const counting: typeof estimateText = (text, font) => {
        if (text === "Alpha") count++;
        return estimateText(text, font);
      };
      const model = new ChartModel(
        { locale: "en-US", marks, ...config },
        undefined,
        staticCompilers(),
      );
      model.setSize(480, height, 1);
      return [0, 1].map(() => {
        count = 0;
        model.scene(counting);
        return count;
      });
    };
    for (const height of [240, 80])
      for (const place of [{ side: "top" }, { side: "right" }, { inside: "bottom-right" }] as const)
        expect(counted([lines], place, height)).toEqual([1, 1]);
    // With a ramp, once more for the plot it is in.
    const load = table({ x: [0, 1, 2], y: [1, 2, 3], load: [4120, 9000, 412300.5] });
    const marks = [lines, point(load, { x: "x", y: "y", color: "load" })];
    expect(counted(marks, { inside: "bottom-right" }, 320)).toEqual([2, 2]);
    // Beside the plots, once where it fits.
    const listed = (place: Place) => ({ legend: false, guides: [legend({ place })] }) as const;
    for (const place of [{ side: "top" }, { side: "right" }] as const)
      expect(counted(marks, place, 240, listed(place))).toEqual([1, 1]);
    // Once a form that is too tall, and the first that fits, or the last.
    expect(counted(marks, { inside: "bottom-right" }, 80)).toEqual([7, 7]);
    expect(counted(marks, { side: "right" }, 90, listed({ side: "right" }))).toEqual([3, 3]);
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

    it.each(corners)("goes on one, or two where the plot is narrow (%j)", (place) => {
      const lines = (width: number, height: number) => {
        const { scene } = build({ marks: [totals], legend: { place } }, width, height);
        expectInside(scene, inner(scene.panels[0]!.plot));
        return new Set(Object.values(boxesOf(scene)).map(middle)).size;
      };
      expect(lines(480, 80)).toBe(1);
      expect(lines(240, 90)).toBe(2);
      // Narrower than a whole ramp, the ramp between its values gives.
      const { scene } = build({ marks: [pair()], legend: { place } }, 128, 90);
      expectInside(scene, inner(scene.panels[0]!.plot));
      expect(boxesOf(scene).ramp.width).toBeLessThan(60);
    });

    it("keeps its corner where no form fits", () => {
      const { scene } = build({ marks: [totals], legend: { place: corners[0]! } }, 480, 50);
      const { plot } = scene.panels[0]!;
      const { title, ramp } = boxesOf(scene);
      expect(plot.height).toBeLessThan(16 + 16);
      expect(middle(title)).toBe(middle(ramp));
      expect(title.x).toBeCloseTo(plot.x + 8);
      expect(title.y).toBeGreaterThanOrEqual(plot.y + 8);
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

  it("is laid out anew at each width, and as at first once back", () => {
    const { model, scene } = build({ marks: map() }, 480);
    const first = boxesOf(scene);
    model.setSize(240, 240, 1);
    const narrow = boxesOf(model.scene(estimateText));
    expect(narrow).toEqual(boxesOf(build({ marks: map() }, 240).scene));
    model.setSize(480, 240, 1);
    expect(boxesOf(model.scene(estimateText))).toEqual(first);
    // Drawn again at one size, it stays.
    expect(boxesOf(model.scene(estimateText))).toEqual(first);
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
      expect(() => build(config({}), 370, 100)).toThrow(/needs at least \d+ px of width/);
      expect(resized(config({}), [[390, 100]])).toEqual([{ ramp: 50, least: 48 }]);
      const { model } = build(config({}), 390, 100);
      model.setSize(370, 100, 1);
      expect(() => model.scene(estimateText)).toThrow(/needs at least \d+ px of width/);
      model.setSize(480, 100, 1);
      expect(boxesOf(model.scene(estimateText)).ramp.width).toBe(120);
    });

    /** Four charts in a row, and `count` legends of their ramp beside them. */
    const besideFour = (
      sides: readonly ("left" | "right")[],
      options: { maxShare?: number } = {},
      ramp: Parameters<typeof pair>[0] = {},
    ): ChartConfig => ({
      marks: four.map((id) => pair({ ...ramp, panel: id })),
      panels: panels(
        columns(
          [1, 1, 1, 1],
          four.map((id) => panel(id)),
        ),
      ),
      legend: false,
      guides: sides.map((side) => legend({ place: { side }, ...options })),
    });

    it("beside them goes where its values would run past the chart's height once narrower", () => {
      const colorDomain: [number, number] = [-1e13, 1e13];
      const shared = besideFour(["right"], { maxShare: 1 }, { colorDomain });
      expect(
        resized(
          shared,
          [460, 390, 460].map((width) => [width, 100]),
        ),
      ).toEqual([
        { ramp: 120, least: 48 },
        { ramp: undefined, least: 65 },
        { ramp: 120, least: 48 },
      ]);
      const whole = besideFour(["right"], {}, { colorDomain });
      expect(() => build(whole, 390, 100)).toThrow(/needs at least \d+ px of width/);
      // With the height for its lines, it is narrower.
      expect(resized(whole, [[390, 160]])).toEqual([{ ramp: 50, least: 48 }]);
    });

    it.each([[["right", "right"]], [["left", "right"]]] as const)(
      "two beside them (%j) give it once",
      (sides) => {
        const { model } = build(besideFour(sides), 508, 100);
        const widths = [508, 528, 548, 568, 588, 608];
        const seen = [...widths, ...widths.toReversed()].map((width) => {
          model.setSize(width, 100, 1);
          const scene = model.scene(estimateText);
          expectInside(scene);
          const fresh = build(besideFour(sides), width, 100).scene;
          expect(rampsOf(scene).map(({ items }) => items.map(boxOf))).toEqual(
            rampsOf(fresh).map(({ items }) => items.map(boxOf)),
          );
          const ramps = [0, 1].map((k) => boxesOf(scene, k).ramp.width);
          return [ramps[0]! + ramps[1]!, Math.round(scene.panels[0]!.plot.width)];
        });
        // The ramps take all a chart gains, both whole before the plots take more.
        const first = seen[0]![0]!;
        expect([152, 160]).toContain(first);
        const up = widths.map((width) => {
          const ramps = Math.min(240, first + width - 508);
          return [ramps, Math.round(48 + (width - 508 + first - ramps) / 4)];
        });
        expect(seen).toEqual([...up, ...up.toReversed()]);
      },
    );

    it("two beside them, one with a share, leave the other as it is alone, in either order", () => {
      const alone = resized(besideFour(["right"]), [[390, 100]]);
      expect(alone).toEqual([{ ramp: 50, least: 48 }]);
      for (const shares of [
        [{ maxShare: 1 }, {}],
        [{}, { maxShare: 1 }],
      ]) {
        const guides = shares.map((share) => legend({ place: { side: "right" }, ...share }));
        const config: ChartConfig = { ...besideFour([]), guides };
        expect(resized(config, [[390, 100]])).toEqual(alone);
        expect(rampsOf(build(config, 390, 100).scene)).toHaveLength(1);
      }
    });

    it("two beside them go one at a time where a share limits them", () => {
      const config = besideFour(["right", "right"], { maxShare: 1 });
      const kept = [390, 420, 430].map((width) => rampsOf(build(config, width, 100).scene).length);
      expect(kept).toEqual([1, 1, 2]);
    });

    it("beside an inset's parent gives it what the inset lacks", () => {
      const small = inset("p", { width: { fraction: 0.6 }, height: { fraction: 0.7 } });
      const config: ChartConfig = {
        marks: [pair({ panel: "p" }), line(series, { x: "x", y: "a", panel: "q" })],
        panels: panels(panel("q", [small])),
        legend: false,
        guides: [legend({ place: { side: "right" } })],
      };
      const widths = [240, 250, 260, 280].map((width) => [width, 140] as const);
      const drawn = resized(config, widths);
      for (const [k, { ramp, least }] of drawn.entries()) {
        expect(least).toBeGreaterThanOrEqual(48);
        if (k < 2) expect(ramp).toBe(drawn[0]!.ramp! + 10 * k);
      }
      expect(drawn.at(-1)!.ramp).toBe(120);
    });

    it("beside them never takes from the plots as the chart widens", () => {
      const colorDomain: [number, number] = [-1e13, 1e13];
      const config: ChartConfig = {
        marks: [pair({ colorDomain, panel: "p" }), line(series, { x: "x", y: "a", panel: "q" })],
        panels: panels(columns([1, 1], [panel("p"), panel("q")])),
        legend: false,
        guides: [legend({ place: { side: "left" } })],
      };
      const { model } = build(config, 430, 80);
      let last = 0;
      for (let width = 430; width <= 470; width++) {
        model.setSize(width, 80, 1);
        const least = Math.min(...model.scene(estimateText).panels.map(({ plot }) => plot.width));
        expect(least).toBeGreaterThanOrEqual(last - 0.01);
        last = least;
      }
    });

    it("gives each chart of one facet its own room", () => {
      const config: ChartConfig = { ...faceted(3), legend: { place: { side: "right" } } };
      const models = [300, 480].map((width) => build(config, width, 100).model);
      for (let k = 0; k < 2; k++)
        expect(models.map((model) => boxesOf(model.scene(estimateText)).ramp.width)).toEqual([
          expect.closeTo(73, 0),
          120,
        ]);
    });

    it("beside a facet gives its panels room before their listed names reach over them", () => {
      const kinds = ["Wholesale", "Direct sales"];
      const rows = table({
        site: ["a", "a", "b", "b", "c", "c"],
        day: ["Mon", "Tue", "Mon", "Tue", "Mon", "Tue"],
        kind: [...kinds, ...kinds, ...kinds],
        load: [1, 2, 3, 4, 5, 6],
      });
      const config: ChartConfig = {
        marks: [heatmap(rows, { x: "day", y: "kind", color: "load", label: "Load" })],
        facet: facet("site", { columns: 3 }),
        y: { repeat: "all" },
        legend: false,
        guides: [axis({ scale: "y" }), legend({ place: { side: "right" } })],
      };
      const drawn = resized(
        config,
        [560, 520, 480, 520].map((width) => [width, 300]),
      );
      expect(drawn[0]!.ramp).toBe(120);
      const [, wide, narrow] = drawn.map(({ ramp }) => ramp!);
      expect(wide! - narrow!).toBe(40);
      expect(drawn.slice(1).map(({ least }) => least)).toEqual([48, 48, 48]);
      expect(drawn[3]).toEqual(drawn[1]);
      const { panels: placed } = build(config, 480, 300).scene;
      placed.slice(1).forEach(({ axes }, k) => {
        for (const { box } of axes.flatMap((axis) =>
          axis.side === "left" ? (axis.labelBoxes ?? []) : [],
        ))
          expect(box.x).toBeGreaterThanOrEqual(right(placed[k]!.plot));
      });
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

    it.each(["top", "bottom"] as const)("%s of a plot goes on one line for its share", (side) => {
      const at = (maxShare: number) => {
        const { scene } = build({ marks: map(), legend: { place: { side }, maxShare } }, 200, 100);
        expectInside(scene);
        return rampsOf(scene).length && linesOf(scene);
      };
      expect([0.2, 0.3, 0.5].map(at)).toEqual([0, 1, 2]);
    });

    it.each(["top", "bottom"] as const)(
      "%s of a plot goes where its values have no room on one line, nor its height for more",
      (side) => {
        const config = { marks: map(), legend: { place: { side }, maxShare: 0.3 } };
        // Its values and the least ramp take 137 pixels of the chart's width less 16.
        expect(
          resized(
            config,
            [160, 120, 150, 160].map((width) => [width, 100]),
          ).map(({ ramp }) => ramp),
        ).toEqual([40, undefined, undefined, 40]);
        // Without a share it is as low as it can be inside the chart.
        const { scene } = build({ marks: map(), legend: { place: { side } } }, 120, 100);
        expectInside(scene);
        expect(linesOf(scene)).toBe(3);
      },
    );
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

    it.each(["top", "bottom"] as const)(
      "goes on one line %s where rows leave it no more",
      (side) => {
        const config: ChartConfig = {
          marks: [pair({ panel: "p" }), line(rows, { x: "x", y: "y", panel: "q" })],
          panels: panels(columns([1, 1], [panel("p"), panel("q")])),
          guides: [legend({ panel: "p", place: { side, scope: "panel" } })],
        };
        /** How a scene draws the legend: its lines, its title, and its bar, inside panel p's width. */
        const seen = (scene: Scene) => {
          const { plot } = scene.panels.find(({ key }) => key === "p")!;
          expectInside(scene, { x: plot.x, y: 0, width: plot.width, height: scene.height });
          expect(meet(boxesOf(scene).ramp, plot)).toBe(false);
          const { title, ramp } = itemsOf(scene);
          return [linesOf(scene), title?.text, Math.round(ramp.width)];
        };
        const model = build(config, 321, 80).model;
        for (const [width, form] of [
          [321, [1, "Load", 60]],
          [320, [1, "Load", 60]],
          [290, [1, "Load", 45]],
          [270, [1, "Lo…", 40]],
          [220, [1, undefined, 49]],
          [321, [1, "Load", 60]],
        ] as const) {
          model.setSize(width, 80, 1);
          const scene = model.scene(estimateText);
          expect(seen(scene)).toEqual(form);
          const fresh = build(config, width, 80).scene;
          expect(boxesOf(scene)).toEqual(boxesOf(fresh));
          expect(boxesOf(model.scene(estimateText))).toEqual(boxesOf(fresh));
          exported(config, width, 80);
        }
        // With the height, on two lines as soon as a ramp of 60 pixels has no room.
        expect(seen(build(config, 320, 100).scene)).toEqual([2, "Load", 99]);
        expect(seen(build(config, 290, 100).scene)).toEqual([2, "Load", 84]);
      },
    );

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

    it.each(["a", "b", "c"])("fits a facet's panel, its axes beside it (%s)", (name) => {
      const cells = table({
        site: ["a", "a", "b", "b", "c", "c"],
        day: ["Mon", "Tue", "Mon", "Tue", "Mon", "Tue"],
        region: ["South America", "B", "South America", "B", "South America", "B"],
        load: [1, 2, 3, 4, 5, 6],
      });
      const { model, scene } = build(
        {
          marks: [heatmap(cells, { x: "day", y: "region", color: "load" })],
          facet: facet("site", { columns: 3 }),
          y: { repeat: "all" },
          legend: { place: { inside: "top-left", panel: name } },
        },
        480,
        240,
      );
      const { plot } = scene.panels.find(({ key }) => key === name)!;
      expectInside(scene, inner(plot));
      const first = boxesOf(scene);
      expect(boxesOf(model.scene(estimateText))).toEqual(first);
    });
  });
});
