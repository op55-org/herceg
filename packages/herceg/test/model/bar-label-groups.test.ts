// Bars' value labels in overlap groups (layout/placer.ts): text, rule, and
// bar labels naming one group keep apart, and those naming none keep apart
// as the panel's group; labels that show stay, the others give way by
// priority, mark order, and series and row order. Bars' labels stay at
// their bars or are left out. A panel where every label shows places
// nothing, and its bars draw their labels as ever.
import { describe, expect, it, vi } from "vitest";
import { category } from "../../src/data/column.ts";
import { type Table, table } from "../../src/data/table.ts";
import { ruleDrawing } from "../../src/draw/rule.ts";
import { specToSVG } from "../../src/from-spec.ts";
import { drawnLabels } from "../../src/layout/drawn-labels.ts";
import { placePanel } from "../../src/layout/placer.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { rule } from "../../src/marks/rule.ts";
import { text } from "../../src/marks/text.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import type {
  LabelsGeometry,
  Rect,
  RuleGeometry,
  Scene,
  TextGeometry,
} from "../../src/scene/scene.ts";
import type { BarLabelsSpec, ChartSpec } from "../../src/spec/spec.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { contractTest } from "../helpers/contracts.ts";

// The panel placer, as ever, counting its calls.
vi.mock("../../src/layout/placer.ts", async (original) => {
  const placer = await original<typeof import("../../src/layout/placer.ts")>();
  return { ...placer, placePanel: Object.assign(vi.fn(placer.placePanel), placer.placePanel) };
});

function model(config: ChartConfig, width = 400, height = 240) {
  const chart = new ChartModel(
    { locale: "en-US", timeZone: "UTC", legend: false, ...config },
    undefined,
    staticCompilers(),
  );
  chart.setSize(width, height, 1);
  return chart;
}

const build = (config: ChartConfig, width?: number, height?: number) =>
  model(config, width, height).scene(estimateText);

interface Painted {
  text: string;
  box: Rect;
  /** The key of the geometry drawing it. */
  key: string;
}

const SHARE = { start: 0, middle: 0.5, end: 1 } as const;

/** Every label a panel draws, as painted (estimated widths): bars', text's, and rules'. */
function painted(scene: Scene, panel = 0): Painted[] {
  const { fontSize, font } = scene.theme;
  const css = `${fontSize}px ${font}`;
  const out: Painted[] = [];
  for (const g of scene.panels[panel]!.marks) {
    if (g.kind === "text") {
      const { coords, labels, count, anchor } = g as TextGeometry;
      for (let k = 0; k < count; k++) {
        const width = estimateText(labels[k]!, css);
        const [x, y] = [coords[k * 2]!, coords[k * 2 + 1]!];
        const box = { x: x - SHARE[anchor] * width, y: y - fontSize / 2, width, height: fontSize };
        out.push({ text: labels[k]!, box, key: g.key });
      }
    } else if (g.kind === "labels") {
      for (const item of (g as LabelsGeometry).items) {
        if (item.paint.color === "transparent") continue;
        const width = estimateText(item.text, item.paint.css);
        const x = item.x - SHARE[item.anchor] * width;
        const { lineHeight } = item.paint;
        const box = item.box ?? { x, y: item.y - lineHeight / 2, width, height: lineHeight };
        out.push({ text: item.text, box, key: g.key });
      }
    } else if (g.kind === "rule" && (g as RuleGeometry).label) {
      const box = ruleDrawing.labelBox(g as RuleGeometry, fontSize)!;
      out.push({ text: (g as RuleGeometry).label!, box, key: g.key });
    }
  }
  return out;
}

/** Whether two boxes meet by more than half a pixel each way. */
const meet = (a: Rect, b: Rect) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;

/** The pairs of `labels` whose boxes meet, by their texts. */
function meeting(labels: readonly Painted[], of: (label: Painted) => boolean): string[] {
  const out: string[] = [];
  for (const a of labels.filter(of))
    for (const b of labels.filter((label) => !of(label)))
      if (meet(a.box, b.box)) out.push(`${a.text} over ${b.text}`);
  return out;
}

const revenue = [48210, 51200, 47800, 53900, 55100, 58200];
const months = table({
  month: ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
  revenue,
  // On their own axis, each point stands at its bar's top.
  orders: revenue.map((v) => Math.round(v / 100)),
});

/** Novi's combined chart: bars with labels, a line on the right axis, and its values as text. */
function combined(
  overlap: "show" | "hide" | "move",
  barGroup: string | undefined,
  textGroup: string | undefined,
): ChartConfig {
  return {
    y: { domain: [0, 60000] },
    yRight: { domain: [0, 600] },
    marks: [
      bar(months, {
        x: "month",
        y: "revenue",
        labels: barGroup ? { overlapGroup: barGroup } : true,
      }),
      line(months, { x: "month", y: "orders", axis: "right" }),
      text(months, {
        x: "month",
        y: { field: "orders", offset: -10 },
        axis: "right",
        label: { field: "orders", overlap, ...(textGroup && { overlapGroup: textGroup }) },
      }),
    ],
  };
}

const isOrder = (label: Painted) => /^\d{3}$/.test(label.text);

describe("text over bars' value labels", () => {
  contractTest("label.group.bars", () => {
    // Shown, the line's values meet the bars' (Novi's 58,200 over 582).
    const shown = painted(build(combined("show", "values", "values"), 520, 300));
    expect(meeting(shown, isOrder)).not.toEqual([]);
    for (const overlap of ["hide", "move"] as const) {
      // Bars and text of one group: the text gives way, whichever way it may.
      const labels = painted(build(combined(overlap, "values", "values"), 520, 300));
      expect(meeting(labels, isOrder)).toEqual([]);
      // Every bar keeps its label.
      expect(labels.filter((label) => label.text.includes(","))).toHaveLength(6);
      if (overlap === "move") expect(labels.filter(isOrder)).toHaveLength(6);
      else expect(labels.filter(isOrder).length).toBeLessThan(6);
      // Naming no group, both are the panel's.
      expect(
        meeting(painted(build(combined(overlap, undefined, undefined), 520, 300)), isOrder),
      ).toEqual([]);
      // The text alone in its group keeps off its group's labels only.
      expect(
        meeting(painted(build(combined(overlap, undefined, "values"), 520, 300)), isOrder),
      ).not.toEqual([]);
    }
  });
});

describe("a rule's label over bars' value labels", () => {
  const categories = table({
    c: ["Kitchen", "Outdoor", "Garden", "Toys", "Books"],
    v: [412870.4, 318402.15, 287115.9, 231660.05, 118204.6],
  });
  // Novi's card: a row chart 240 by 160, a goal at 265,537.5.
  const card = (overlap: "show" | "hide" | "move", reversed = false) => {
    const marks = [
      bar(categories, { x: "v", y: "c", labels: true }),
      rule({
        x: 265537.5,
        dash: "--",
        label: { text: "Goal", place: { attachment: "start" }, overlap },
      }),
    ];
    return painted(build({ marks: reversed ? marks.reverse() : marks }, 240, 160));
  };
  const isGoal = (label: Painted) => label.text === "Goal";

  contractTest("label.group.panel", () => {
    const shown = card("show");
    expect(meeting(shown, isGoal)).not.toEqual([]);
    // It moves (to its mirror image across the rule) or hides; it covers no bar's label.
    const moved = card("move");
    expect(moved.filter(isGoal)).toHaveLength(1);
    expect(moved.find(isGoal)!.box.x).not.toBe(shown.find(isGoal)!.box.x);
    expect(meeting(moved, isGoal)).toEqual([]);
    expect(card("hide").filter(isGoal)).toEqual([]);
    // Bars' labels that show stay, whichever mark comes first.
    const placed = (labels: Painted[]) =>
      labels.map(({ text, box }) => [text, box]).sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
    for (const overlap of ["move", "hide"] as const)
      expect(placed(card(overlap, true))).toEqual(placed(card(overlap)));
    // Every bar keeps its label.
    expect(moved.filter((label) => !isGoal(label))).toHaveLength(5);
  });
});

describe("labels of one group that give way", () => {
  // One bar, its label just above its top, and a note centered at that top.
  const rows = table({ g: ["a"], v: [50] });
  const barOf = (labels: Pick<BarLabelsSpec, "overlap" | "overlapGroup" | "priority"> | true) =>
    bar(rows, { x: "g", y: "v", labels });
  const note = (label: object) => text(rows, { x: "g", y: "v", label: { text: "note", ...label } });
  const drawn = (marks: ChartConfig["marks"]) =>
    painted(build({ marks, y: { domain: [0, 100] } }))
      .map(({ text }) => text)
      .sort();

  it("meet where they are drawn", () => {
    const labels = painted(build({ marks: [barOf(true), note({})], y: { domain: [0, 100] } }));
    expect(meeting(labels, (label) => label.text === "note")).toEqual(["note over 50"]);
  });

  contractTest("label.group.order", () => {
    // Labels that hide, of one priority: the earlier mark's stays.
    const hide = { overlap: "hide" } as const;
    expect(drawn([barOf(hide), note(hide)])).toEqual(["50"]);
    expect(drawn([note(hide), barOf(hide)])).toEqual(["note"]);
    // The higher priority stays, whichever mark comes first.
    expect(drawn([barOf(hide), note({ ...hide, priority: 1 })])).toEqual(["note"]);
    expect(drawn([note(hide), barOf({ ...hide, priority: 1 })])).toEqual(["50"]);
    expect(drawn([barOf({ ...hide, priority: -1 }), note(hide)])).toEqual(["note"]);
    // A label that shows stays, whatever the other's priority or place.
    expect(drawn([barOf({ ...hide, priority: 5 }), note({})])).toEqual(["note"]);
    expect(drawn([note({ overlap: "show" }), barOf(hide)])).toEqual(["note"]);
    expect(drawn([barOf(true), note(hide)])).toEqual(["50"]);
  });

  it("are placed however many they are", () => {
    // Bars at one place, too many for one call's arguments: the first label stays.
    const count = 150_000;
    const many = table({ x: new Float64Array(count).fill(1), y: new Float64Array(count).fill(10) });
    const scene = build({
      marks: [bar(many, { x: "x", y: "y", labels: { overlap: "hide" } })],
      x: { domain: [0, 2] },
      y: { domain: [0, 20] },
    });
    expect(painted(scene).map(({ text }) => text)).toEqual(["10"]);
  });

  contractTest("label.group.named", () => {
    const hide = { overlap: "hide" } as const;
    // Groups of other names, or a name and none, keep apart from their own only.
    expect(
      drawn([barOf({ ...hide, overlapGroup: "a" }), note({ ...hide, overlapGroup: "b" })]),
    ).toEqual(["50", "note"]);
    expect(drawn([barOf({ ...hide, overlapGroup: "a" }), note(hide)])).toEqual(["50", "note"]);
    expect(drawn([barOf(hide), note({ ...hide, overlapGroup: "a" })])).toEqual(["50", "note"]);
    // One name: one group.
    expect(
      drawn([barOf({ ...hide, overlapGroup: "a" }), note({ ...hide, overlapGroup: "a" })]),
    ).toEqual(["50"]);
  });
});

describe("bars' labels of every kind of bar", () => {
  contractTest("label.group.stacked", () => {
    // Stacked bars' labels, centered in their segments, and a target's label over them.
    const rows = table({ g: ["a", "a"], s: ["x", "y"], v: [30, 30] });
    const target = (overlap: "show" | "move") =>
      painted(
        build({
          marks: [
            bar(rows, { x: "g", y: "v", series: "s", stack: true, labels: true }),
            rule({ y: 13, label: { text: "Target", place: { attachment: "center" }, overlap } }),
          ],
          y: { domain: [0, 70] },
        }),
      );
    const isTarget = (label: Painted) => label.text === "Target";
    expect(meeting(target("show"), isTarget)).not.toEqual([]);
    const moved = target("move");
    expect(moved.filter(isTarget)).toHaveLength(1);
    expect(meeting(moved, isTarget)).toEqual([]);
    expect(moved.filter((label) => !isTarget(label))).toHaveLength(2);
  });

  contractTest("label.group.facets", () => {
    // Each panel places its own labels: a note hides where it meets its panel's bar label only.
    const rows = table({ g: ["a", "b"], v: [50, 50], panel: ["one", "two"] });
    const notes = table({ g: ["a"], v: [50], panel: ["one"] });
    const scene = build(
      {
        facet: facet("panel"),
        marks: [
          bar(rows, { x: "g", y: "v", labels: true }),
          text(notes, { x: "g", y: "v", label: { text: "note", overlap: "hide" } }),
        ],
        y: { domain: [0, 100] },
      },
      600,
      240,
    );
    expect(scene.panels).toHaveLength(2);
    expect(painted(scene, 0).map(({ text }) => text)).toEqual(["50"]);
    expect(painted(scene, 1).map(({ text }) => text)).toEqual(["50"]);
    // Where the note's bar is away from it, the note stays.
    const apart = build(
      {
        facet: facet("panel"),
        marks: [
          bar(table({ g: ["a", "b"], v: [10, 50], panel: ["one", "two"] }), {
            x: "g",
            y: "v",
            labels: true,
          }),
          text(notes, { x: "g", y: "v", label: { text: "note", overlap: "hide" } }),
        ],
        y: { domain: [0, 100] },
      },
      600,
      240,
    );
    expect(
      painted(apart, 0)
        .map(({ text }) => text)
        .sort(),
    ).toEqual(["10", "note"]);
  });
});

describe("counting labels left out", () => {
  contractTest("label.group.transitions", () => {
    // A race whose labels hide where a note shows: those kept keep their bars' names.
    const brands = ["A", "B", "C"];
    const data = table({
      brand: category(brands),
      value: [40_000, 60_000, 80_000],
      rank: [0, 1, 2],
    }) as unknown as Table;
    const notes = table({ value: [60_000], rank: [1] });
    const chart = model(
      {
        animation: { duration: 200, values: true, easing: "linear" },
        marks: [
          bar(data as never, {
            itemKey: "brand",
            orient: "y",
            x: "value",
            y: "rank",
            labels: { overlap: "hide" },
          }),
          text(notes, { x: "value", y: "rank", label: { text: "note" } }),
        ],
        x: { domain: [0, 100_000] },
        y: { domain: [2.5, -0.5] },
      },
      800,
      300,
    );
    const scene = chart.scene(estimateText);
    // The bars' labels: named for the bars they label.
    const labels = scene.panels[0]!.marks.filter(
      (g): g is TextGeometry => g.kind === "text" && (g as TextGeometry).named?.of !== undefined,
    );
    const names = labels.flatMap((g) => g.named!.names);
    const written = labels.flatMap((g) => g.labels.slice(0, g.count));
    expect(names).toEqual(["A", "C"].map((brand) => expect.stringContaining(brand)));
    expect(written).toEqual(["40,000", "80,000"]);
    // Each kept label's value, row, and where its text starts go with it.
    for (const g of labels) {
      expect(g.named!.values).toHaveLength(g.count);
      expect(g.named!.starts).toHaveLength(g.count);
      expect(g.named!.write!(0, g.named!.values!, new Float32Array(2), estimateText)).toBe(
        g.labels[0],
      );
    }
  });
});

describe("what labelled bars cost", () => {
  contractTest("label.group.cost", () => {
    // Bars' labels with none that give way: nothing is placed, and the bars
    // draw their labels as ever, recording none for a placer.
    const rows = table({ g: ["a", "b"], v: [10, 20] });
    const recorded = (scene: Scene) =>
      scene.panels[0]!.marks.filter((g) => g.key.includes("|labels") && drawnLabels.has(g));
    vi.mocked(placePanel).mockClear();
    const alone = model({ marks: [bar(rows, { x: "g", y: "v", labels: true })] });
    const scene = alone.scene(estimateText);
    expect(painted(scene).map(({ text }) => text)).toEqual(["10", "20"]);
    expect(alone.drawnMarks()[0]!.frame!.placedGroups).toBeUndefined();
    expect(recorded(scene)).toEqual([]);
    expect(placePanel).not.toHaveBeenCalled();
    // Beside a rule and text that show, the rule's placer places only what
    // it always did; the bars' labels stay out of it.
    const beside = model({
      marks: [
        bar(rows, { x: "g", y: "v", labels: true }),
        rule({ y: 15, label: "Goal" }),
        text(rows, { x: "g", y: "v", label: { field: "g" } }),
      ],
    });
    const shown = beside.scene(estimateText);
    expect(placePanel).toHaveBeenCalled();
    expect(beside.drawnMarks()[0]!.frame!.placedGroups).toBeUndefined();
    expect(recorded(shown)).toEqual([]);
    // Where a label gives way, they are recorded.
    const placed = model({
      marks: [
        bar(rows, { x: "g", y: "v", labels: true }),
        rule({ y: 15, label: { text: "Goal", overlap: "move" } }),
      ],
    }).scene(estimateText);
    expect(recorded(placed)).not.toEqual([]);
  });
});

it("prepares label groups again when configuration changes", () => {
  const rows = table({ g: ["a"], v: [50] });
  const bars = bar(rows, { x: "g", y: "v", labels: true });
  const config = (overlap: "show" | "hide" | "move"): ChartConfig => ({
    locale: "en-US",
    timeZone: "UTC",
    legend: false,
    marks: [bars, text(rows, { x: "g", y: "v", label: { text: "note", overlap } })],
    y: { domain: [0, 100] },
  });
  const chart = model(config("show"));
  for (const overlap of ["show", "hide", "show", "move", "show"] as const) {
    chart.update(config(overlap));
    const scene = chart.scene(estimateText);
    const frame = chart.drawnMarks()[0]!.frame!;
    const recorded = scene.panels[0]!.marks.filter((g) => drawnLabels.has(g));
    expect(frame.placedGroups?.has(undefined) ?? false).toBe(overlap !== "show");
    expect(recorded.length > 0).toBe(overlap !== "show");
    const labels = painted(scene);
    expect(labels.filter((l) => l.text === "note")).toHaveLength(overlap === "hide" ? 0 : 1);
    expect(meeting(labels, (l) => l.text === "note").length > 0).toBe(overlap === "show");
  }
});

describe("the portable spec", () => {
  contractTest("label.group.bars.spec", () => {
    const spec = {
      width: 400,
      height: 240,
      data: { t: { columns: { g: ["a"], v: [50] } } },
      y: { domain: [0, 100] },
      marks: [
        { type: "bar", data: "t", x: "g", y: "v", labels: { overlapGroup: "values" } },
        {
          type: "text",
          data: "t",
          x: "g",
          y: "v",
          label: { text: "note", overlap: "hide", overlapGroup: "values" },
        },
      ],
    } as unknown as ChartSpec;
    expect(() => validateSpec(spec)).not.toThrow();
    const svg = specToSVG(spec);
    expect(svg).toContain(">50<");
    expect(svg).not.toContain(">note<");
  });
});
