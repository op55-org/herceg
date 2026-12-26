import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { gauge } from "../../src/marks/gauge.ts";
import { pie } from "../../src/marks/pie.ts";
import { radar } from "../../src/marks/radar.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { LineGeometry, PointGeometry, Scene, ShapesGeometry } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { RadarSpec } from "../../src/spec/spec.ts";
import { legendOf } from "../helpers/guides.ts";

const data = table({ skill: category(["a", "b", "c"]), score: [1, 2, 3] });
const color = {
  type: "ordinal" as const,
  domain: ["score", "Overall", "Value"],
  map: { score: "#111111", Overall: "#222222", Value: "#333333" },
};

function build(config: ChartConfig) {
  const model = new ChartModel({ legend: true, ...config }, undefined, staticCompilers());
  model.setSize(480, 300, 1);
  return { model, scene: model.scene(estimateText) };
}

function paints(scene: Scene) {
  return scene.panels.flatMap((panel) =>
    panel.marks.flatMap((mark) => {
      if (mark.kind === "shapes") return (mark as ShapesGeometry).shapes.map(({ fill }) => fill);
      if (mark.kind === "point") return [(mark as PointGeometry).fill];
      if (mark.kind === "line" && mark.key !== "radar-grid") return [(mark as LineGeometry).stroke];
      return [];
    }),
  );
}

function polygon(scene: Scene, key: string, paint: string) {
  expect(paints(scene)).toEqual([paint, paint, paint]);
  expect(
    legendOf(scene).find((entry) => entry.key === JSON.stringify({ scale: "color", value: key }))
      ?.color,
  ).toBe(paint);
}

describe("radar polygon colors", () => {
  it("looks up the raw value field or explicit label in a scale containing both", () => {
    for (const label of [undefined, "Overall"]) {
      const { scene } = build({
        scales: { color },
        marks: [radar(data, { category: "skill", value: "score", ...(label && { label }) })],
      });
      polygon(scene, label ?? "score", label ? "#222222" : "#111111");
    }
  });

  it("translates the title without translating the lookup or item references", () => {
    const { model, scene } = build({
      fields: { score: { label: "Puntaje" } },
      scales: { color },
      marks: [radar(data, { category: "skill", value: "score" })],
    });
    polygon(scene, "score", "#111111");
    expect(legendOf(scene).find((entry) => entry.label === "Puntaje")?.color).toBe("#111111");
    const key = model.items!.stepItem(undefined, 1)!;
    expect(JSON.parse(key)).toEqual([0, "score", "a"]);
    expect(model.inspectItem(key)?.points[0]?.label).toBe("Puntaje");
    const plain = build({
      fields: { score: { label: "Puntaje" } },
      marks: [radar(data, { category: "skill", value: "score" })],
    });
    expect(legendOf(plain.scene)[0]?.label).toBe("Puntaje");
  });

  it("looks up Value or the label for a wide radar", () => {
    const wide = table({ a: [1], b: [2], c: [3] });
    for (const label of [undefined, "Overall"]) {
      const { scene } = build({
        scales: { color },
        marks: [radar(wide, { fields: ["a", "b", "c"], ...(label && { label }) })],
      });
      polygon(scene, label ?? "Value", label ? "#222222" : "#333333");
    }
  });

  it("paints the polygon and swatch with a constant, keeping the scale identity and opacity", () => {
    for (const scales of [undefined, { color }]) {
      const { model, scene } = build({
        ...(scales && { scales }),
        marks: [
          radar(data, { category: "skill", value: "score", color: "#abcdef", fillOpacity: 0.4 }),
        ],
      });
      expect(paints(scene)).toEqual(["#abcdef", "#abcdef", "#abcdef"]);
      expect(legendOf(scene).find((entry) => entry.label === "score")?.color).toBe("#abcdef");
      const shape = scene.panels[0]!.marks.find((mark) => mark.kind === "shapes");
      expect(shape?.kind === "shapes" && (shape as ShapesGeometry).shapes[0]?.opacity).toBe(0.4);
      const entry = legendOf(scene).find((entry) => entry.label === "score")!;
      if (scales) expect(entry.key).toBe('{"scale":"color","value":"score"}');
      const raw = model.items!.stepItem(undefined, 1)!;
      model.hidden.add(entry.key);
      expect(paints(model.scene(estimateText))).toEqual([]);
      expect(model.inspectItem(raw)).toBeUndefined();
      model.hidden.delete(entry.key);
      expect(paints(model.scene(estimateText))).toEqual(["#abcdef", "#abcdef", "#abcdef"]);
      expect(model.items?.stepItem(undefined, 1)).toBe(raw);
    }
  });

  it("keeps raw series values as the keys, also with an explicit polygon label or constant", () => {
    const split = table({
      skill: ["a", "b", "c", "a", "b", "c"],
      shape: ["score", "score", "score", "Overall", "Overall", "Overall"],
      score: [1, 2, 3, 3, 2, 1],
    });
    const options = {
      category: "skill",
      value: "score",
      series: "shape",
      label: "ignored",
    } as const;
    const scaled = build({ scales: { color }, marks: [radar(split, options)] });
    expect(paints(scaled.scene)).toEqual([
      "#111111",
      "#222222",
      "#111111",
      "#222222",
      "#111111",
      "#222222",
    ]);
    expect(
      legendOf(scaled.scene)
        .slice(0, 2)
        .map((entry) => entry.color),
    ).toEqual(["#111111", "#222222"]);
    const constant = build({
      scales: { color },
      marks: [radar(split, { ...options, color: "#abcdef" })],
    });
    expect(paints(constant.scene)).toEqual(Array(6).fill("#abcdef"));
    expect(
      legendOf(constant.scene)
        .slice(0, 2)
        .map((entry) => entry.color),
    ).toEqual(["#abcdef", "#abcdef"]);
  });

  it("registers the named polygon before drawing, including an empty radar", () => {
    const empty = table({ skill: category([]), score: [] as number[] });
    const { model, scene } = build({
      scales: { color },
      marks: [radar(empty, { category: "skill", value: "score" })],
    });
    expect(paints(scene)).toEqual([]);
    expect(legendOf(scene).find((entry) => entry.label === "score")?.color).toBe("#111111");
    empty.append({ skill: ["a", "b", "c"], score: [1, 2, 3] });
    polygon(model.scene(estimateText), "score", "#111111");
    const inferred = build({
      scales: { color: { type: "ordinal" } },
      marks: [radar(data, { category: "skill", value: "score", color: "#abcdef" })],
    });
    expect(legendOf(inferred.scene).map(({ label }) => label)).toEqual(["score"]);
  });

  it("keeps unrelated domain display labels when sharing a scale with a pie", () => {
    const regions = table({ region: ["eu"], amount: [1] });
    const { scene } = build({
      panels: panels([{ id: "radar" }, { id: "pie" }]),
      fields: {
        region: {
          mappings: [
            { value: "eu", text: "Europe" },
            { value: "as", text: "Asia" },
          ],
        },
      },
      scales: { color: { type: "ordinal", domain: ["score", "eu", "as"] } },
      marks: [
        radar(data, { category: "skill", value: "score", panel: "radar" }),
        pie(regions, { category: "region", value: "amount", panel: "pie" }),
      ],
    });
    expect(legendOf(scene).map(({ label }) => label)).toEqual(["score", "Europe", "Asia"]);
  });

  it("keeps an empty named polygon's title and constant swatch before rows arrive", () => {
    const empty = table({ skill: category([]), score: [] as number[] });
    const { model, scene } = build({
      fields: { score: { label: "Puntaje" } },
      scales: { color },
      marks: [radar(empty, { category: "skill", value: "score", color: "#abcdef" })],
    });
    const entries = (scene: Scene) =>
      legendOf(scene).map(({ key, label, color }) => ({ key, label, color }));
    const before = entries(scene);
    expect(before).toEqual([
      { key: '{"scale":"color","value":"score"}', label: "Puntaje", color: "#abcdef" },
      { key: '{"scale":"color","value":"Overall"}', label: "Overall", color: "#222222" },
      { key: '{"scale":"color","value":"Value"}', label: "Value", color: "#333333" },
    ]);
    expect(paints(scene)).toEqual([]);
    model.hidden.add(before[0]!.key);
    empty.append({ skill: ["a", "b", "c"], score: [1, 2, 3] });
    const hidden = model.scene(estimateText);
    expect(legendOf(hidden)[0]?.hidden).toBe(true);
    expect(paints(hidden)).toEqual([]);
    expect(entries(hidden)).toEqual(before);
    model.hidden.delete(before[0]!.key);
    const shown = model.scene(estimateText);
    expect(paints(shown)).toEqual(["#abcdef", "#abcdef", "#abcdef"]);
    expect(entries(shown)).toEqual(before);
  });

  it("still refuses an ordinal scale unread by a gauge", () => {
    expect(() => build({ scales: { color }, marks: [gauge(data, { value: "score" })] })).toThrow(
      expect.objectContaining({ code: "invalid-option", path: "scales.color" }),
    );
  });

  it("renders Novi's four calls in the requested color and validates portable color", () => {
    const marks = [
      bar(data, { x: "skill", y: "score" }),
      radar(data, { category: "skill", value: "score" }),
      radar(data, { category: "skill", value: "score", label: "score" }),
      radar(data, { category: "skill", value: "score", color: "#111111" }),
    ];
    for (const [i, mark] of marks.entries()) {
      const svg = renderToSVG({
        width: 480,
        height: 300,
        ...(i < 3 && { scales: { color } }),
        marks: [mark],
      });
      expect(svg).toContain('fill="#111111"');
      expect(svg).not.toContain('fill="#3266d6"');
    }
    const spec = {
      version: 1 as const,
      data: { t: { columns: { a: [1], b: [2], c: [3] } } },
      marks: [{ type: "radar", fields: ["a", "b", "c"], color: "#111111" } satisfies RadarSpec],
    };
    expect(renderToSVG({ ...loadSpec(spec, []).config, width: 480, height: 300 })).toContain(
      'fill="#111111"',
    );
    expect(() =>
      loadSpec({ ...spec, marks: [{ ...spec.marks[0], color: 5 }] } as never, []),
    ).toThrow("marks[0].color");
  });
});
