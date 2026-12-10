import { expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { legend } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { guidesOf } from "../../src/scene/scene.ts";

const build = (config: ChartConfig) => {
  const model = new ChartModel(config, undefined, staticCompilers());
  model.setSize(600, 400, 1);
  return { model, scene: model.scene(estimateText) };
};
const values = (keys: readonly { key: string }[]) => keys.map(({ key }) => JSON.parse(key).value);
const PAIRS = [
  { field: "a", value: "N" },
  { field: "a", value: "S" },
  { field: "b", value: "N" },
  { field: "b", value: "S" },
];

it("keeps a reserved pair hidden as it arrives, in both orientations and all families", () => {
  for (const horizontal of [false, true])
    for (const make of [line, area, bar]) {
      const data = table({ p: ["x"], r: ["N"], a: [1], b: [2] });
      const { model } = build({
        scales: { color: { type: "ordinal", domain: PAIRS } },
        marks: [
          make(data, {
            id: "m",
            ...(horizontal
              ? { x: ["a", "b"], y: "p", orient: "y" as const }
              : { x: "p", y: ["a", "b"] }),
            series: "r",
          }),
        ],
      });
      const reserved = model.legendEntries().find((e) => e.label === "a, S")!.key;
      model.hidden.add(reserved);
      data.append({ p: ["y"], r: ["S"], a: [3], b: [4] });
      const scene = model.scene(estimateText);
      const arriving = model.series().find((s) => s.pair?.field === "a" && s.pair.value === "S")!;
      expect(model.hidden.has(arriving.key)).toBe(true);
      expect(
        guidesOf(scene, "legend")
          .flatMap((g) => g.entries)
          .find((e) => e.key === arriving.entry)!.hidden,
      ).toBe(true);
      model.hidden.delete(reserved);
      model.scene(estimateText);
      expect(model.hidden.has(arriving.key)).toBe(false);
    }
});

it("keeps a scalar mark's guide free of other readers' pair identities", () => {
  const { scene } = build({
    scales: { color: { type: "ordinal", domain: ["a, N", { field: "a", value: "N" }] } },
    legend: false,
    guides: [legend({ include: [{ mark: "scalar" }] })],
    marks: [
      bar(table({ p: ["x"], r: ["N"], a: [1], b: [2] }), {
        id: "pair",
        x: "p",
        y: ["a", "b"],
        series: "r",
      }),
      line(table({ p: ["x"], r: ["a, N"], v: [1] }), { id: "scalar", x: "p", y: "v", series: "r" }),
    ],
  });
  expect(values(guidesOf(scene, "legend")[0]!.entries)).toEqual(["a, N"]);
});

it("assigns a domain's pairs only to their panel's reader", () => {
  const layout = panels([{ id: "A" }, { id: "B" }]);
  const { model, scene } = build({
    panels: layout,
    scales: { color: { type: "ordinal", domain: [{ field: "a", value: "b, c" }, "a, b, c"] } },
    legend: false,
    guides: [legend({ panel: "A" }), legend({ panel: "B" })],
    marks: [
      bar(table({ p: ["x"], r: ["b, c"], a: [1], extraA: [2] }), {
        id: "A",
        panel: "A",
        x: "p",
        y: ["a", "extraA"],
        series: "r",
      }),
      bar(table({ p: ["x"], r: ["c"], "a, b": [1], extraB: [2] }), {
        id: "B",
        panel: "B",
        x: "p",
        y: ["a, b", "extraB"],
        series: "r",
      }),
    ],
  });
  const entries = (s: typeof scene, panel: string) =>
    guidesOf(s, "legend").find((g) => g.panel === panel)!.entries;
  // A pair of the domain is its value field's reader's, never one of the
  // same written name; a category of that name, every reader's.
  expect(values(entries(scene, "A"))).toEqual([["a", "b, c"], "a, b, c", ["extraA", "b, c"]]);
  expect(values(entries(scene, "B"))).toEqual(["a, b, c", ["a, b", "c"], ["extraB", "c"]]);
  const own = entries(scene, "A")[0]!;
  model.hidden.panels = layout.visibility(model.hidden, own.targets ?? [own.key], false, "A");
  const after = model.scene(estimateText);
  expect(entries(after, "A")[0]!.hidden).toBe(true);
  expect(entries(after, "B").every((e) => !e.hidden)).toBe(true);
});

it("keeps a panel's reserved pair hidden there when it arrives", () => {
  const layout = panels([{ id: "A" }, { id: "B" }]);
  const data = table({ p: ["x"], r: ["N"], a: [1], b: [2] });
  const { model, scene } = build({
    panels: layout,
    scales: { color: { type: "ordinal", domain: PAIRS } },
    legend: false,
    guides: [legend({ panel: "A" }), legend({ panel: "B" })],
    marks: [
      bar(data, { id: "A", panel: "A", x: "p", y: ["a", "b"], series: "r" }),
      bar(data, { id: "B", panel: "B", x: "p", y: ["a", "b"], series: "r" }),
    ],
  });
  const reserved = guidesOf(scene, "legend")
    .find((g) => g.panel === "A")!
    .entries.find((e) => e.label === "a, S")!;
  model.hidden.panels = layout.visibility(model.hidden, [reserved.key], false, "A");
  data.append({ p: ["y"], r: ["S"], a: [3], b: [4] });
  const after = model.scene(estimateText);
  for (const panel of ["A", "B"]) {
    const entry = guidesOf(after, "legend")
      .find((g) => g.panel === panel)!
      .entries.find((e) => e.label === "a, S")!;
    expect(entry.hidden).toBe(panel === "A");
  }
});
