// Labels whose parts have looks of their own (marks/features/part-text.ts):
// each part a text item in its own font on its line's baseline, halos
// before every fill, the block placed and boxed as the label's; on rules,
// text, regions, bars, and series labels.
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { partText } from "../../src/marks/features/part-text.ts";
import { rule } from "../../src/marks/rule.ts";
import { text } from "../../src/marks/text.ts";
import { GUIDE_KIT } from "../../src/model/guides.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import type {
  LabelsGeometry,
  RectGeometry,
  RuleGeometry,
  Scene,
  TextGeometry,
  TextItem,
} from "../../src/scene/scene.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { textPaint } from "../../src/style/style.ts";
import { LIGHT } from "../../src/theme.ts";
import { contractTest } from "../helpers/contracts.ts";

function build(config: ChartConfig, width = 400, height = 240): Scene {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", legend: false, ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  return model.scene(estimateText);
}

/** The text items of every labels geometry in the first panel. */
function items(scene: Scene): TextItem[] {
  return scene.panels[0]!.marks.flatMap((g) =>
    g.kind === "labels" ? [...(g as LabelsGeometry).items] : [],
  );
}

const fills = (list: TextItem[]) => list.filter((item) => item.paint.color !== "transparent");

/**
 * Where an item's text is painted along x, by its anchor: a line aligned
 * to its end is drawn from its end, a centered line's only part from its
 * middle, other parts from their start.
 */
function extent(item: TextItem) {
  const width = estimateText(item.text, item.paint.css);
  const left = item.x - { start: 0, middle: 0.5, end: 1 }[item.anchor] * width;
  return { left, middle: left + width / 2, right: left + width };
}

describe("labels of styled parts", () => {
  contractTest("label.parts.styled", () => {
    const scene = build({
      marks: [
        rule({
          y: 50,
          label: {
            content: ["SLO ", { value: true, style: { fontWeight: 700, color: "#c00000" } }],
            style: { halo: "auto" },
          },
        }),
      ],
      y: { domain: [0, 100] },
      x: { domain: [0, 10] },
    });
    const drawn = items(scene);
    // Halos of both parts first, then both fills; a part is drawn without
    // the spaces at its ends, which keep their room.
    expect(drawn.map(({ text, paint }) => [text, paint.color === "transparent"])).toEqual([
      ["SLO", true],
      ["50", true],
      ["SLO", false],
      ["50", false],
    ]);
    expect(drawn.slice(0, 2).every((item) => item.halo)).toBe(true);
    const [first, second] = fills(drawn);
    // One baseline; the second part starts where the first ends, both
    // drawn from their ends on a line aligned to its end.
    expect(first!.baseline).toBe("alphabetic");
    expect(second!.y).toBe(first!.y);
    expect([first!.anchor, second!.anchor]).toEqual(["end", "end"]);
    const space = estimateText("SLO ", first!.paint.css) - estimateText("SLO", first!.paint.css);
    expect(extent(second!).left).toBeCloseTo(extent(first!).right + space, 6);
    expect(second!.paint).toMatchObject({ weight: 700, color: "#c00000" });
    expect(first!.paint).toMatchObject({ weight: 400, color: scene.theme.muted });
    // The label is placed above its rule's end, as its plain text would be.
    const plain = build({
      marks: [rule({ y: 50, label: { text: "SLO 50", place: { attachment: "end" } } })],
      y: { domain: [0, 100] },
      x: { domain: [0, 10] },
    });
    const ruled = plain.panels[0]!.marks.find((g) => g.kind === "rule") as RuleGeometry;
    const end = ruled.x2;
    expect(second!.x).toBeCloseTo(end - 4, 0);
    expect(extent(second!).right).toBeCloseTo(end - 4, 0);
  });

  it("draw a label only one part writes as one text over its halo", () => {
    const drawn = items(
      build({
        marks: [
          rule({
            y: 50,
            label: {
              content: [{ value: true, style: { fontWeight: 700 } }],
              style: { halo: "auto" },
            },
          }),
        ],
        y: { domain: [0, 100] },
        x: { domain: [0, 10] },
      }),
    );
    expect(drawn).toMatchObject([{ text: "50", halo: { width: 3 }, paint: { weight: 700 } }]);
    expect(drawn[0]!.paint.color).not.toBe("transparent");
  });

  it("read parts' colors as the chart reads label colors, in PDF too", () => {
    const pdf = renderToPDF({
      locale: "en-US",
      width: 400,
      height: 240,
      y: { domain: [0, 100] },
      marks: [
        rule({
          y: 50,
          label: { content: ["SLO ", { value: true, style: { color: "var(--brand, #ff0000)" } }] },
        }),
      ],
    });
    // The variable's fallback, as a label style's color is read.
    const latin1 = Buffer.from(pdf).toString("latin1");
    const drawing = [...latin1.matchAll(/\/FlateDecode[^>]*>>\nstream\n/g)]
      .map((match) => {
        const start = match.index + match[0].length;
        const end = latin1.indexOf("\nendstream", start);
        return inflateSync(Buffer.from(pdf.subarray(start, end))).toString("latin1");
      })
      .join("");
    expect(drawing).toContain("1 0 0 rg");
  });

  it("fade parts' halos in PDF with the parts, none for parts not drawn", () => {
    const drawn = (opacity: number) => {
      const pdf = renderToPDF({
        locale: "en-US",
        width: 400,
        height: 240,
        y: { domain: [0, 100] },
        marks: [
          rule({
            y: 50,
            label: {
              content: ["SLO ", { value: true, style: { opacity } }],
              style: { halo: { color: "#ff0000", width: 4 } },
            },
          }),
        ],
      });
      const latin1 = Buffer.from(pdf).toString("latin1");
      const streams = [...latin1.matchAll(/\/FlateDecode[^>]*>>\nstream\n/g)]
        .map((match) => {
          const start = match.index + match[0].length;
          const end = latin1.indexOf("\nendstream", start);
          return inflateSync(Buffer.from(pdf.subarray(start, end))).toString("latin1");
        })
        .join("");
      return { streams, latin1 };
    };
    // One part's halo, the other's not drawn: one red halo stroke.
    const hidden = drawn(0).streams;
    expect(hidden.match(/1 0 0 RG/g)).toHaveLength(1);
    // Half faded, both drawn, the second's halo at half its opacity.
    const half = drawn(0.5);
    expect(half.streams.match(/1 0 0 RG/g)).toHaveLength(2);
    expect(half.latin1).toContain("/CA 0.5");
  });

  it("set lines as tall as their tallest part, each part in its font", () => {
    const rows = table({ x: [5], y: [5], name: ["Alpha"], value: [1234] });
    const scene = build({
      marks: [
        text(rows, {
          x: "x",
          y: "y",
          label: {
            content: [
              { field: "name", style: { fontSize: 16, fontWeight: 700 } },
              "\n",
              { field: "value", format: { number: ",.0f" }, style: { opacity: 0.7 } },
            ],
          },
        }),
      ],
      x: { domain: [0, 10] },
      y: { domain: [0, 10] },
    });
    const [name, value] = items(scene);
    expect(name!.text).toBe("Alpha");
    expect(value!.text).toBe("1,234");
    expect(name!.paint).toMatchObject({ size: 16, weight: 700 });
    expect(value!.paint.opacity).toBe(0.7);
    // The second line is below the first by half of each line's height.
    const tall = name!.paint.lineHeight;
    const short = value!.paint.lineHeight;
    expect(tall).toBeGreaterThan(short);
    expect(value!.y - name!.y).toBeCloseTo(
      tall / 2 + short / 2 + (value!.paint.size - name!.paint.size) * 0.27,
      6,
    );
  });

  it("label bars with a bold name over a fainter value, inside their ends", () => {
    // b6.04: each bar's name in bold 12 px and its value below at 0.7 opacity.
    const rows = table({ name: ["Alpha", "Beta"], value: [80, 60] });
    const scene = build(
      {
        marks: [
          bar(rows, {
            x: "value",
            y: "name",
            labels: {
              content: [
                { field: "name", style: { fontWeight: 700, fontSize: 12 } },
                "\n",
                { value: true, style: { opacity: 0.7 } },
              ],
              place: { outside: false },
            },
          }),
        ],
        x: { domain: [0, 100] },
      },
      400,
      200,
    );
    const drawn = fills(items(scene));
    expect(drawn.map(({ text }) => text)).toEqual(["Alpha", "80", "Beta", "60"]);
    expect(drawn[0]!.paint.weight).toBe(700);
    expect(drawn[1]!.paint.opacity).toBe(0.7);
    const rects = scene.panels[0]!.marks.find((g) => g.kind === "rect") as RectGeometry;
    const end = rects.rects[0]! + rects.rects[2]!;
    // Inside the bar's end, the lines centered in their block.
    expect(extent(drawn[0]!).middle).toBeCloseTo(extent(drawn[1]!).middle, 6);
    expect(Math.max(extent(drawn[0]!).right, extent(drawn[1]!).right)).toBeLessThan(end);
    expect(drawn[1]!.y).toBeGreaterThan(drawn[0]!.y);
  });

  it("align the lines of bar labels in their block as their style says", () => {
    // b6.04: a race's name over its value, both ending at the bar's end.
    const rows = table({ name: ["Galaxy Pictures", "Fizzco"], value: [80, 60] });
    const lines = (align: "start" | "center" | "end" | undefined, styled: boolean) => {
      const scene = build(
        {
          marks: [
            bar(rows, {
              x: "value",
              y: "name",
              labels: {
                content: [
                  { field: "name", ...(styled && { style: { fontWeight: 700 } }) },
                  "\n",
                  { value: true },
                ],
                place: { outside: false, attachment: "end" },
                ...(align && { style: { align } }),
              },
            }),
          ],
          x: { domain: [0, 100] },
        },
        400,
        200,
      );
      // Every text drawn, as items: plain labels are text geometry in the theme's font.
      const plain = textPaint([LIGHT.roles.text]).css;
      const drawn = scene.panels[0]!.marks.flatMap((g) =>
        g.kind === "labels"
          ? fills([...(g as LabelsGeometry).items]).map(({ text, x, anchor, paint }) => ({
              text,
              x,
              anchor,
              css: paint.css,
            }))
          : g.kind === "text"
            ? (g as TextGeometry).labels.map((text, i) => ({
                text,
                x: (g as TextGeometry).coords[i * 2]!,
                anchor: (g as TextGeometry).anchor,
                css: plain,
              }))
            : [],
      );
      // Each label's lines, where they start and end: each line is anchored at its item's x.
      return drawn.flatMap(({ text, x, anchor, css }) =>
        text.split("\n").map((line) => {
          const width = estimateText(line, css);
          const left = x - (anchor === "start" ? 0 : anchor === "end" ? 1 : 0.5) * width;
          return { line, left, right: left + width };
        }),
      );
    };
    for (const styled of [true, false]) {
      const [name, value] = lines("end", styled);
      expect(name!.right, `ends of lines ending, ${styled ? "styled" : "plain"} parts`).toBeCloseTo(
        value!.right,
        6,
      );
      const [first, second] = lines("start", styled);
      expect(first!.left).toBeCloseTo(second!.left, 6);
      // Centered, and by default as their place anchors them (inside a bar's end, centered).
      for (const align of ["center", undefined] as const) {
        const [a, b] = lines(align, styled);
        expect((a!.left + a!.right) / 2).toBeCloseTo((b!.left + b!.right) / 2, 6);
      }
      // The block stays where its place puts it: its widest line ends at the same place.
      const ends = (align: "start" | "end") =>
        Math.max(
          ...lines(align, styled)
            .slice(0, 2)
            .map((l) => l.right),
        );
      expect(ends("end")).toBeCloseTo(ends("start"), 6);
    }
  });

  it("shorten the part that runs past the room with an ellipsis", () => {
    const kit = { ...GUIDE_KIT, isColor: () => true };
    const paint = textPaint([LIGHT.roles.text]);
    const parts = partText(
      kit,
      [
        { text: "Revenue ", style: { fontWeight: 700 } },
        { text: "1,234,567", style: undefined },
      ],
      paint,
      estimateText,
    );
    const boldCss = GUIDE_KIT.cssFont(paint.font, paint.size, 700, false);
    const bold = estimateText("Revenue ", boldCss);
    const fitted = parts.fit(bold + 20)!;
    expect(fitted.lines.lines[0]).toMatch(/^Revenue 1.*…$/);
    expect(fitted.lines.width).toBeLessThanOrEqual(bold + 20);
    // Fitted, a line aligned to its end is still drawn from its end, its
    // parts side by side, the name's space keeping its room.
    const box = fitted.box(200, 50, "end", paint);
    const [name, number] = fitted.items(box, "end", paint, undefined).map(extent);
    const space = estimateText("Revenue ", boldCss) - estimateText("Revenue", boldCss);
    expect(number!.right).toBeCloseTo(200, 6);
    expect(number!.left).toBeCloseTo(name!.right + space, 6);
    // Where nothing but the ellipsis would be left, the label is left out.
    expect(parts.fit(4)).toBeUndefined();
    // Where the ellipsis does not fit after the parts before it, the part before takes it.
    const short = partText(
      kit,
      [
        { text: "AB", style: undefined },
        { text: "CD", style: { fontWeight: 700 } },
      ],
      paint,
      estimateText,
    );
    const room = estimateText("AB", paint.css) + 1;
    const cut = short.fit(room)!;
    expect(cut.lines.lines[0]).toBe("A…");
    expect(cut.lines.width).toBeLessThanOrEqual(room);
  });
});

describe("what parts' styles refuse", () => {
  contractTest("label.parts.refused", () => {
    const spec = {
      version: 1,
      marks: [
        {
          type: "rule",
          y: 5,
          label: { content: ["SLO ", { value: true, style: { halo: false } }] },
        },
      ],
    } as unknown as ChartSpec;
    expect(() => validateSpec(spec)).toThrow(
      "marks[0].label.content[1].style: halo is the label's; give it in marks[0].label.style",
    );
    expect(() =>
      build({
        marks: [
          rule({
            y: 5,
            label: { content: [{ value: true, style: { padding: 2 } as never }] },
          }),
        ],
      }),
    ).toThrow(
      "marks[0].label.content[0].style: padding is the label's; give it in marks[0].label.style",
    );
  });
});
