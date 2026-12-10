// Chart titles wrap to the chart's width, in at most `maxLines` lines, the
// same in every static output, while their whole text names the chart.

import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { prepareFonts } from "../../src/fonts.ts";
import { loadSpec, validateSpec } from "../../src/from-spec.ts";
import * as herceg from "../../src/index.ts";
import { type AlignGroup, alignGroup } from "../../src/layout/align.ts";
import { estimateText, type MeasureText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { EDGE } from "../../src/model/legend.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSnapshot } from "../../src/render/snapshot.ts";
import { renderToSVG, type StaticOptions } from "../../src/render/static.ts";
import type { TitleSpec } from "../../src/spec/spec.ts";
import { withoutEllipsis } from "../fixtures/without-ellipsis.ts";

const NOVI =
  "Orders by status and channel for every region that reported in the last twelve months, net of returns";
const bars = [bar(table({ x: category(["A", "B"]), v: [1, 2] }), { x: "x", y: "v" })];
const samples = table({ x: [0, 1, 2, 3], y: [10, 20, 30, 40] });
const sans = new Uint8Array(
  readFileSync(new URL("../fixtures/pdf-fonts/sans.ttf", import.meta.url)),
);
// The theme's title: 15 px, lines 19 px apart.
const TITLE_FONT = /font-size="15"/;

/** The drawn title of `svg`: its lines, where they start, and its anchor. */
function drawnTitle(svg: string, first: string) {
  const text = [...svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)].find(
    ([, attributes, body]) =>
      TITLE_FONT.test(attributes!) && body!.replace(/<[^>]+>/g, "").startsWith(first),
  );
  if (!text) return undefined;
  const [, attributes, body] = text;
  const spans = [...body!.matchAll(/<tspan x="([\d.-]+)" y="([\d.-]+)"[^>]*>([^<]*)<\/tspan>/g)];
  const lines = spans.length ? spans.map((span) => unescaped(span[3]!)) : [unescaped(body!)];
  const x = spans.length ? Number(spans[0]![1]) : Number(/\bx="([\d.-]+)"/.exec(attributes!)![1]);
  const ys = spans.map((span) => Number(span[2]));
  const anchor = /text-anchor="(\w+)"/.exec(attributes!)?.[1] ?? "start";
  return { lines, x, ys, anchor };
}

const unescaped = (text: string) =>
  text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

/** The top of the first plot's clip. */
const plotTop = (svg: string) => Number(/<clipPath[^>]*><rect [^>]*y="([\d.]+)"/.exec(svg)![1]);

const svgOf = (title: string | TitleSpec, width = 480, more: Partial<StaticOptions> = {}) =>
  renderToSVG({ width, height: 300, title, marks: bars, ...more } as StaticOptions);

describe("chart titles", () => {
  it("wrap Novi's title to the chart's width, and the measurer and estimate are exported", () => {
    const { bar, category, renderToSVG, table } = herceg;
    const svg = renderToSVG({
      width: 480,
      height: 300,
      title: NOVI,
      marks: [bar(table({ x: category(["A", "B"]), v: [1, 2] }), { x: "x", y: "v" })],
    });
    const title = drawnTitle(svg, "Orders by status")!;
    expect(title.lines).toHaveLength(2);
    expect(title.lines.join(" ")).toBe(NOVI);
    for (const text of title.lines)
      expect(estimateText(text, "600 15px system-ui")).toBeLessThanOrEqual(480 - 2 * EDGE);
    expect(typeof herceg.measurer).toBe("function");
    expect(herceg.estimateText).toBe(estimateText);
  });

  it("break at spaces within the chart's width, at every width", () => {
    for (const width of [240, 360, 480, 720, 1600]) {
      const title = drawnTitle(svgOf(NOVI, width), "Orders")!;
      const room = width - 2 * EDGE;
      expect(title.x, `${width}`).toBe(EDGE);
      expect(title.lines.length, `${width}`).toBeLessThanOrEqual(2);
      for (const text of title.lines)
        expect(estimateText(text, "600 15px system-ui"), `${width}`).toBeLessThanOrEqual(room);
      // Only what two lines hold is drawn; the rest is cut with an ellipsis.
      const shown = title.lines.join(" ");
      if (shown.endsWith("…")) expect(NOVI.startsWith(shown.slice(0, -1).trimEnd())).toBe(true);
      else expect(shown).toBe(NOVI);
    }
    expect(drawnTitle(svgOf(NOVI, 1600), "Orders")!.lines).toEqual([NOVI]);
    expect(drawnTitle(svgOf(NOVI, 240), "Orders")!.lines[1]).toMatch(/…$/);
  });

  it("take the room of their lines, a line height each, from the plots", () => {
    const one = svgOf("Orders");
    const two = svgOf(NOVI);
    expect(plotTop(two) - plotTop(one)).toBe(19);
    const lines = drawnTitle(two, "Orders")!;
    expect(lines.ys[1]! - lines.ys[0]!).toBe(19);
    // The second line ends above the plots' room.
    expect(lines.ys[1]! + 19 / 2).toBeLessThanOrEqual(plotTop(two));
  });

  it("take at most maxLines lines, the last ending with an ellipsis", () => {
    const at = (maxLines: number, width = 240) =>
      drawnTitle(svgOf({ text: NOVI, maxLines }, width), "Orders")!.lines;
    expect(at(1)).toHaveLength(1);
    expect(at(1)[0]).toMatch(/^Orders by status.*…$/);
    expect(at(3)).toHaveLength(3);
    expect(at(3)[2]).toMatch(/…$/);
    expect(at(8)).toEqual(at(20));
    expect(at(8).join(" ")).toBe(NOVI);
    // One line is the room of a line, as a title that fits.
    expect(plotTop(svgOf({ text: NOVI, maxLines: 1 }))).toBe(plotTop(svgOf("Orders")));
  });

  it('keep their "\\n" breaks, and by default as many lines as those make', () => {
    expect(drawnTitle(svgOf("One\nTwo\nThree"), "One")!.lines).toEqual(["One", "Two", "Three"]);
    expect(drawnTitle(svgOf({ text: "One\nTwo\nThree", maxLines: 2 }), "One")!.lines).toEqual([
      "One",
      "Two…",
    ]);
    expect(drawnTitle(svgOf(`Revenue\n${NOVI}`, 360), "Revenue")!.lines).toEqual([
      "Revenue",
      expect.stringMatching(/^Orders by status.*…$/),
    ]);
  });

  it("shorten a word wider than the chart with an ellipsis", () => {
    const word = "Supercalifragilisticexpialidocious".repeat(3);
    const title = drawnTitle(svgOf(`${word} sales`, 240), "Supercal")!;
    expect(title.lines).toEqual([expect.stringMatching(/^Supercal\w+…$/), "sales"]);
    expect(estimateText(title.lines[0]!, "600 15px system-ui")).toBeLessThanOrEqual(240 - 2 * EDGE);
  });

  it("align each line as the title's style says, inside its box", () => {
    const centered = drawnTitle(svgOf({ text: NOVI, style: { align: "center" } }), "Orders")!;
    expect(centered.anchor).toBe("middle");
    expect(centered.x).toBe(240);
    expect(centered.lines).toHaveLength(2);
    const ended = drawnTitle(svgOf({ text: NOVI, style: { align: "end" } }), "Orders")!;
    expect([ended.anchor, ended.x]).toEqual(["end", 480 - EDGE]);
    // A box's padding is taken from the room its lines have.
    const style = { background: { fill: "#eee" }, padding: 40 };
    const boxed = drawnTitle(svgOf({ text: NOVI, style }), "Orders")!;
    for (const text of boxed.lines)
      expect(estimateText(text, "600 15px system-ui")).toBeLessThanOrEqual(480 - 2 * EDGE - 80);
    const box = /<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)"[^>]*fill="#eee"/.exec(
      svgOf({ text: NOVI, style }),
    )!;
    expect(Number(box[1]) + Number(box[2])).toBeLessThanOrEqual(480 - EDGE + 0.5);
  });

  it("wrap below the chart too", () => {
    const svg = svgOf({ text: NOVI, place: { side: "bottom" } });
    const title = drawnTitle(svg, "Orders")!;
    expect(title.lines).toHaveLength(2);
    expect(title.ys[1]!).toBeLessThanOrEqual(300);
  });

  it("keep their whole text as the chart's name", () => {
    const svg = svgOf(NOVI, 240);
    expect(svg).toContain(`<title id="herceg-svg-`);
    expect(svg).toMatch(new RegExp(`<title id="[\\w-]+">${NOVI}</title>`));
    const { html } = renderToSnapshot(
      { title: { text: NOVI, maxLines: 1 }, marks: bars },
      { width: 240, height: 200, idPrefix: "novi" },
    );
    expect(html).toContain(`aria-label="${NOVI}"`);
    expect(html).toMatch(/>Orders by[^<]*…</);
  });

  it("break at the same places in SVG, PDF, and snapshots measuring with the same fonts", () => {
    const fonts = prepareFonts([{ family: "Fixture", data: sans }]);
    const options = {
      width: 320,
      height: 240,
      title: NOVI,
      theme: { style: { text: { font: "Fixture" } } },
      marks: [line(samples, { x: "x", y: "y" })],
    };
    const svg = drawnTitle(renderToSVG({ ...options, fonts }), "Orders")!.lines;
    expect(svg).toHaveLength(2);
    const { html } = renderToSnapshot(options, { width: 320, height: 240, idPrefix: "a", fonts });
    expect(drawnTitle(html, "Orders")!.lines).toEqual(svg);
    // A PDF writes each line as a run of its own, in the title's 15 px.
    const pdf = Buffer.from(renderToPDF({ ...options, fonts })).toString("latin1");
    const content = [...pdf.matchAll(/stream\r?\n([\s\S]*?)endstream/g)]
      .map(([, body]) => {
        try {
          return inflateSync(Buffer.from(body!, "latin1")).toString("latin1");
        } catch {
          return "";
        }
      })
      .join("");
    expect(content.match(/BT \/F\d+ 15 Tf[^\n]*? Tj ET/g)).toHaveLength(2);
    const measure: MeasureText = (text, font) => fonts.measure(text, font);
    const measured = renderToSVG(options, { measureText: measure });
    expect(drawnTitle(measured, "Orders")!.lines).toEqual(svg);
  });

  it("end with three periods where the fonts measured with have no ellipsis", () => {
    // As supplied fonts without U+2026 refuse it, which exports would refuse.
    const refusing: MeasureText = (text, font) => {
      if (text.includes("…")) throw new Error("fonts do not cover U+2026");
      return estimateText(text, font);
    };
    const svg = renderToSVG(
      { width: 240, height: 300, title: NOVI, marks: bars },
      { measureText: refusing },
    );
    const lines = drawnTitle(svg, "Orders")!.lines;
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/[^.]\.\.\.$/);
    expect(svg).not.toContain("…");
  });

  it("end with three periods in supplied fonts without an ellipsis, in every output", () => {
    const fonts = prepareFonts([{ family: "Fixture", data: withoutEllipsis(sans) }]);
    const options = {
      width: 240,
      height: 240,
      title: NOVI,
      theme: { style: { text: { font: "Fixture" } } },
      marks: [line(samples, { x: "x", y: "y" })],
    };
    const svg = drawnTitle(renderToSVG({ ...options, fonts }), "Orders")!.lines;
    expect(svg).toHaveLength(2);
    expect(svg[1]).toMatch(/[^.]\.\.\.$/);
    // A snapshot measures what the fonts lack by estimates, and ends text as they do.
    const { html } = renderToSnapshot(options, { width: 240, height: 240, idPrefix: "a", fonts });
    expect(drawnTitle(html, "Orders")!.lines).toEqual(svg);
    expect(renderToPDF({ ...options, fonts }).byteLength).toBeGreaterThan(0);
  });

  it("refuse maxLines that are not whole numbers of at least 1", () => {
    for (const maxLines of [0, 1.5, -1]) {
      expect(() => svgOf({ text: "Orders", maxLines })).toThrow(
        `chart title.maxLines: expected a whole number of at least 1; received ${maxLines}`,
      );
      expect(() =>
        validateSpec({ version: 1, title: { text: "Orders", maxLines }, marks: [] }),
      ).toThrow(/title\.maxLines: .*whole number of at least 1/);
    }
    const { config } = loadSpec({ version: 1, title: { text: NOVI, maxLines: 1 }, marks: [] });
    expect(config.title).toEqual({ text: NOVI, maxLines: 1 });
  });
});

describe("wrapped titles in an alignment group", () => {
  /** A chart in `group` laid out as a mounted one is: with the group's floors, reporting after. */
  function member(config: ChartConfig & { align: AlignGroup }, width: number) {
    const model = new ChartModel(config, undefined, staticCompilers());
    model.setSize(width, 240, 1);
    const membership = config.align.join({ invalidate: () => {} });
    return () => {
      model.alignFloors = membership.floors();
      const scene = model.scene(estimateText);
      membership.report(model.aligned!);
      return scene.panels[0]!.plot;
    };
  }

  it("line up the plots' tops under the tallest title, wrapped", async () => {
    const kpis = alignGroup("title-wrap-kpis", { sides: ["top", "bottom"] });
    const wrapped = member({ align: kpis, title: NOVI, marks: bars }, 360);
    const short = member({ align: kpis, title: "Orders", marks: bars }, 360);
    wrapped();
    short();
    await Promise.resolve();
    const [a, b] = [wrapped(), short()];
    expect(b.y).toBe(a.y);
    // As far down as the wrapped title takes the chart's own plot alone.
    const alone = renderToSVG({ width: 360, height: 240, title: NOVI, marks: bars });
    expect(a.y).toBe(plotTop(alone));
    expect(plotTop(alone) - plotTop(svgOf("Orders", 360))).toBe(19);
  });
});

describe("the omission caption", () => {
  it("shortens a word wider than the chart rather than running past it", () => {
    const field = "a_field_name_far_too_long_for_any_line_of_this_little_chart";
    const missing = table({ [field]: category(["A", null]), v: [1, 2] });
    const svg = renderToSVG({
      width: 200,
      height: 400,
      omissionCaption: true,
      marks: [bar(missing, { x: field, y: "v" })],
    });
    const lines = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)]
      .map((m) => m[1]!)
      .filter((text) => text.startsWith("a_field") || text.startsWith("Not drawn"));
    expect(lines.some((text) => text.endsWith("…"))).toBe(true);
    for (const text of lines) expect(estimateText(text, "12px system-ui")).toBeLessThanOrEqual(200);
  });
});
