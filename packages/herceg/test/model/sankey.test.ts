import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { gauge } from "../../src/marks/gauge.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import { bandTop, sankey } from "../../src/marks/sankey.ts";
import { describeChart } from "../../src/model/describe.ts";
import { type ChartConfig, ChartModel, type ItemInspection } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type {
  PathShape,
  RectGeometry,
  Scene,
  ShapesGeometry,
  TextGeometry,
} from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { LIGHT } from "../../src/theme.ts";
import { legendOf } from "../helpers/guides.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";

checkOmissionParity();

// Coal and gas feed electricity, homes, and industry; electricity loses some.
// The last four rows are left out: a negative value, a missing target, a
// zero, and a link from coal to itself.
const energy = () =>
  table({
    from: ["Coal", "Coal", "Gas", "Gas", "Electricity", "Electricity", "Electricity"].concat([
      "Coal",
      "Oil",
      "Gas",
      "Coal",
    ]),
    to: ["Electricity", "Industry", "Electricity", "Homes", "Homes", "Industry", "Losses"].concat([
      "Electricity",
      null as unknown as string,
      "Homes",
      "Coal",
    ]),
    amount: [80, 40, 50, 30, 70, 50, 10, -5, 9, 0, 3],
  });

function build(config: ChartConfig, width = 600, height = 400) {
  const model = new ChartModel({ locale: "en-US", ...config });
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

const chart = (width?: number, height?: number) =>
  build(
    { marks: [sankey(energy(), { source: "from", target: "to", value: "amount" })] },
    width,
    height,
  );

const links = (scene: Scene) =>
  scene.panels[0]!.marks.find((m): m is ShapesGeometry => m.kind === "shapes")!;
const nodes = (scene: Scene) =>
  scene.panels[0]!.marks.filter((m): m is RectGeometry => m.kind === "rect");
const labels = (scene: Scene) =>
  scene.panels[0]!.marks.filter((m): m is TextGeometry => m.kind === "text");

/** Every item, in keyboard order. */
function items(model: ChartModel): ItemInspection[] {
  const out: ItemInspection[] = [];
  let key = model.stepItem(undefined, 1);
  while (key !== undefined && !out.some((item) => item.key === key)) {
    out.push(model.inspectItem(key) as ItemInspection);
    key = model.stepItem(key, 1);
  }
  return out;
}

describe("sankey", () => {
  it("draws a bar per node and a band per source and target", () => {
    const { scene, model } = chart();
    expect(legendOf(scene)).toEqual([]);
    expect(nodes(scene).reduce((sum, m) => sum + m.count, 0)).toBe(6);
    const bands = links(scene).shapes as PathShape[];
    expect(bands).toHaveLength(7);
    // Bands take their source's color, translucent.
    const coal = model.inspectItem(JSON.stringify([0, "Coal"]))!;
    expect(bands[0]!.fill).toBe(coal.points[0]!.color);
    expect(bands[0]!.opacity).toBe(0.35);
    expect(bands[0]!.d).toMatch(/^M[\d. ]+C[\d. ]+L[\d. ]+C[\d. ]+Z$/);
    // Nodes take palette colors in reading order.
    expect(nodes(scene)[0]!.fill).toBe(coal.points[0]!.color);
    expect(describeChart(model)).toBe(
      "Sankey of amount: 6 nodes in 3 columns and 7 flows; the largest flow is Coal → Electricity, 80. Not drawn: 1 row missing to; 1 row with amount below zero; 1 flow closing a cycle (1 row).",
    );
  });

  it("reads nodes column by column, then links by source and target", () => {
    const { model } = chart();
    const read = items(model).map(({ points: [item] }) => `${item!.label}: ${item!.text}`);
    expect(read.slice(0, 6)).toEqual([
      "Coal: 120 out",
      "Gas: 80 out",
      "Electricity: 130 in, 130 out",
      expect.stringMatching(/^(Industry: 90 in|Homes: 100 in)$/),
      expect.stringMatching(/^(Industry: 90 in|Homes: 100 in)$/),
      "Losses: 10 in",
    ]);
    expect(read.slice(6, 8)).toEqual(["Coal → Electricity: 80", "Coal → Industry: 40"]);
    expect(read).toHaveLength(13);
    const [first] = items(model);
    expect([first!.axis, first!.label, first!.value]).toEqual(["item", "amount", 120]);
    expect(model.stepItem(undefined, -1)).toBe(JSON.stringify([0, "Electricity", "Losses"]));
  });

  it("finds nodes, then the band under a point, and nothing between bands", () => {
    const { model } = chart();
    const all = items(model);
    const coal = all.find((item) => item.points[0]!.label === "Coal")!;
    const at = (x: number, y: number) => model.inspect(x, y) as ItemInspection | undefined;
    const { px, py } = coal.points[0]!;
    expect(at(px, py)?.key).toBe(coal.key);
    expect(coal.outline).toMatch(/^M[\d. ]+h[\d.]+v[\d.]+h-[\d.]+Z$/);
    // Each band finds itself at its middle, where none overlaps another in this chart.
    for (const item of all.filter((item) => item.points[0]!.label.includes("→"))) {
      const { px, py } = item.points[0]!;
      expect(at(px, py)?.key).toBe(item.key);
    }
    // Just right of the sources, in the padding between Coal and Gas, is nothing.
    const box = (item: ItemInspection) => item.outline.match(/-?[\d.]+/g)!.map(Number);
    const [x, top, width, height] = box(coal);
    const gas = all.find((item) => item.points[0]!.label === "Gas")!;
    expect(at(x! + width! + 1, (top! + height! + box(gas)[1]!) / 2)).toBeUndefined();
  });

  it("hit-tests bands along their curves", () => {
    // The top edge of a band from (0, 0) to (100, 50), sampled along t.
    for (let t = 0; t <= 1; t += 0.05) {
      const x = 100 * (1.5 * t - 1.5 * t * t + t * t * t);
      const y = 50 * t * t * (3 - 2 * t);
      expect(bandTop(0, 100, 0, 50, x)).toBeCloseTo(y, 6);
    }
    expect(bandTop(0, 100, 10, 50, 50)).toBeCloseTo(30, 9);
  });

  it("labels nodes with their values, on the inner side of the outer columns", () => {
    const { scene } = chart();
    const [start, end] = labels(scene);
    expect(start!.anchor).toBe("start");
    expect(start!.labels).toEqual(
      expect.arrayContaining(["Coal 120", "Gas 80", "Electricity 130"]),
    );
    expect(end!.anchor).toBe("end");
    expect(end!.labels).toEqual(expect.arrayContaining(["Homes 100", "Industry 90"]));
    expect(start!.halo).toEqual({ color: "#ffffff", width: 3, opacity: 1 });
    // Every label stays inside the chart.
    for (const mark of [start!, end!]) {
      for (let i = 0; i < mark.count; i++) {
        const x = mark.coords[i * 2]!;
        const width = estimateText(mark.labels[i]!, "12px sans-serif");
        const [left, right] = mark.anchor === "start" ? [x, x + width] : [x - width, x];
        expect(left).toBeGreaterThanOrEqual(0);
        expect(right).toBeLessThanOrEqual(600);
      }
    }
  });

  it("shortens or leaves out labels without room, and draws none when asked", () => {
    // Values go first, then names are shortened; Electricity's label would
    // face Homes' across a gap too narrow for either.
    const shown = labels(chart(160, 90).scene).flatMap((mark) => mark.labels);
    expect(shown.sort()).toEqual(["Coal", "Gas", "Indus…", "Losses"]);
    // Twenty sinks in a short column: labels a line apart, the largest first.
    const fan = table({
      from: Array.from({ length: 20 }, () => "hub"),
      to: Array.from({ length: 20 }, (_, i) => `n${i}`),
      v: Array.from({ length: 20 }, (_, i) => 20 - i),
    });
    const { scene } = build(
      { marks: [sankey(fan, { source: "from", target: "to", value: "v" })] },
      300,
      200,
    );
    const [, sinks] = labels(scene);
    expect(sinks!.count).toBeGreaterThan(5);
    expect(sinks!.count).toBeLessThan(20);
    expect(sinks!.labels[0]).toBe("n0 20");
    const ys = Array.from({ length: sinks!.count }, (_, i) => sinks!.coords[i * 2 + 1]!).sort(
      (a, b) => a - b,
    );
    for (let i = 1; i < ys.length; i++) expect(ys[i]! - ys[i - 1]!).toBeGreaterThanOrEqual(15);
    const bare = build({
      marks: [sankey(energy(), { source: "from", target: "to", value: "amount", labels: false })],
    }).scene;
    expect(labels(bare)).toEqual([]);
  });

  it("counts rows without a value, and sums rows of the same source and target", () => {
    const visits = table({
      from: ["home", "home", "home", "search"],
      to: ["search", "search", "cart", "cart"],
    });
    const { model } = build({ marks: [sankey(visits, { source: "from", target: "to" })] });
    const read = items(model).map(({ label, points: [item] }) => [label, item!.label, item!.text]);
    expect(read).toContainEqual(["Count", "home → search", "2"]);
    expect(read).toContainEqual(["Count", "cart", "2 in"]);
    expect(model.layoutSummary()).toBe(
      "Sankey of row counts: 3 nodes in 3 columns and 3 flows; the largest flow is home → search, 2.",
    );
  });

  it("follows the table as it changes", () => {
    const flows = table({ from: ["a"], to: ["b"], v: [1] });
    const { model } = build({
      marks: [sankey(flows, { source: "from", target: "to", value: "v" })],
    });
    expect(model.layoutSummary()).toMatch(/2 nodes in 2 columns and 1 flow;/);
    flows.append({ from: ["b", "a"], to: ["c", "b"], v: [4, 2] });
    model.scene(estimateText);
    expect(model.layoutSummary()).toBe(
      "Sankey of v: 3 nodes in 3 columns and 2 flows; the largest flow is b → c, 4.",
    );
    expect(model.inspectItem(JSON.stringify([0, "a", "b"]))!.points[0]!.text).toBe("3");
  });

  it("says when links close cycles, and when there is nothing to show", () => {
    const loop = table({ from: ["a", "b", "c"], to: ["b", "c", "a"], v: [3, 2, 1] });
    const { model } = build({
      marks: [sankey(loop, { source: "from", target: "to", value: "v" })],
    });
    expect(describeChart(model)).toBe(
      "Sankey of v: 3 nodes in 3 columns and 2 flows; the largest flow is a → b, 3. Not drawn: 1 flow closing a cycle (1 row).",
    );
    expect(model.omissions()).toEqual([
      { mark: 0, omissions: [{ reason: "cycle", unit: "flow", count: 1, sourceRows: 1 }] },
    ]);
    const empty = table({ from: category([]), to: category([]), v: [] as number[] });
    const blank = build({ marks: [sankey(empty, { source: "from", target: "to", value: "v" })] });
    expect(links(blank.scene).shapes).toEqual([]);
    expect(blank.model.inspect(300, 200)).toBeUndefined();
    expect(blank.model.stepItem(undefined, 1)).toBeUndefined();
    expect(describeChart(blank.model)).toBe("Sankey of v, with nothing to show.");
  });

  it("leaves out links whose total overflows, and says so", () => {
    const huge = table({ from: ["a", "a", "a"], to: ["b", "b", "c"], v: [1e308, 1e308, 1] });
    const { model } = build({
      marks: [sankey(huge, { source: "from", target: "to", value: "v" })],
    });
    expect(describeChart(model)).toBe(
      "Sankey of v: 2 nodes in 2 columns and 1 flow; the largest flow is a → c, 1. Not drawn: 1 flow whose total is too large to represent (2 rows).",
    );
  });

  it("leaves out labels in a panel shorter than a line", () => {
    const { scene } = build(
      {
        title: "Energy",
        marks: [sankey(energy(), { source: "from", target: "to", value: "amount" })],
      },
      600,
      30,
    );
    expect(labels(scene)).toEqual([]);
    expect(scene.panels[0]!.plot.height).toBeLessThan(15);
  });

  it("refuses other marks, facets, axis interaction, and bad options", () => {
    const flows = sankey(energy(), { source: "from", target: "to" });
    const series = table({ t: [1, 2], v: [1, 2] });
    expect(() => build({ marks: [flows, line(series, { x: "t", y: "v" })] })).toThrow(
      "a sankey's chart has no x and y scales",
    );
    expect(() => build({ marks: [flows], interaction: { brush: "x" } })).toThrow(
      "sankey brush: no axes to brush",
    );
    expect(() => sankey(energy(), { source: "from", target: "amount" as never })).toThrow(
      'sankey target: field "amount" holds number values; expected category',
    );
    expect(() => sankey(energy(), { source: "from", target: "to", nodeWidth: 0 })).toThrow(
      "nodeWidth",
    );
  });

  it("loads from specs and renders to SVG and PDF", () => {
    const spec: ChartSpec = {
      version: 1,
      width: 500,
      height: 300,
      title: "Energy",
      data: {
        flows: {
          columns: {
            from: { type: "category", codes: [0, 0, 1], dictionary: ["coal", "power"] },
            to: { type: "category", codes: [0, 1, 1], dictionary: ["power", "homes"] },
            v: [5, 2, 4],
          },
        },
      },
      marks: [
        { type: "sankey", data: "flows", source: "from", target: "to", value: "v", sort: "value" },
      ],
    };
    const { config } = loadSpec(spec, []);
    const svg = renderToSVG({ ...config, width: 500, height: 300 });
    expect(svg).toMatch(/<path d="M[^"]*C[^"]*Z" fill="#[0-9a-f]+" fill-opacity="0.35"/);
    expect(svg).toContain(">coal 7</text>");
    expect(renderToPDF({ ...config, width: 500, height: 300 }).length).toBeGreaterThan(500);
    // Specs from outside TypeScript, which the type checker cannot help.
    const bad = (mark: Record<string, unknown>) => () =>
      loadSpec({ ...spec, marks: [{ type: "sankey", data: "flows", ...mark }] } as never, []);
    expect(bad({ source: "from" })).toThrow("marks[0].target: required");
    expect(bad({ source: "from", target: "to", nodeWidth: -1 })).toThrow(
      "marks[0].nodeWidth: expected a positive number",
    );
    expect(bad({ source: "from", target: "to", sort: "size" })).toThrow('"input" or "value"');
  });
});

describe("sankey colors", () => {
  // Novi's example: the bars and the nodes of the same names, one color scale.
  const color = {
    type: "ordinal" as const,
    domain: ["a", "b", "c"],
    map: { a: "#111111", b: "#222222", c: "#333333" },
  };
  const flows = table({
    from: category(["a", "a", "b"]),
    to: category(["b", "c", "c"]),
    n: [5, 3, 2],
  });
  const fillsOf = (config: ChartConfig) => {
    const model = new ChartModel(config, undefined, staticCompilers());
    model.setSize(480, 300, 1);
    const scene = model.scene(estimateText);
    const fills = nodes(scene).map((m) => m.fill);
    return { fills, legend: legendOf(scene), model };
  };

  it("colors nodes by name through a declared color scale, a target-only node included", () => {
    const { fills, legend } = fillsOf({
      scales: { color },
      marks: [sankey(flows, { source: "from", target: "to", value: "n" })],
    });
    expect(new Set(fills)).toEqual(new Set(["#111111", "#222222", "#333333"]));
    // The scale lists nothing for the diagram: nodes are named beside them.
    expect(legend).toEqual([]);
  });

  it("gives names outside the scale's map the palette, sources' first", () => {
    const { fills } = fillsOf({
      scales: { color: { type: "ordinal", map: { c: "#333333" } } },
      marks: [sankey(flows, { source: "from", target: "to", value: "n" })],
    });
    // a and b are read first, from the sources, and take the palette's first colors.
    expect(fills).toEqual(expect.arrayContaining([LIGHT.palette[0], LIGHT.palette[1], "#333333"]));
  });

  it("keeps the palette in reading order without a declared scale", () => {
    const { fills } = fillsOf({
      marks: [sankey(flows, { source: "from", target: "to", value: "n" })],
    });
    expect(fills).not.toContain("#111111");
  });
});

describe("a color scale no mark reads", () => {
  const color = { type: "ordinal" as const, map: { a: "#111111" } };
  const flows = table({ from: category(["a"]), to: category(["b"]), n: [1] });
  const dial = table({ v: [3] });
  const config = (marks: ChartConfig["marks"]): ChartConfig => ({ scales: { color }, marks });

  it("is refused, as a projection without maps is", () => {
    const heat = table({ x: category(["a", "b"]), y: category(["c", "d"]), v: [1, 2] });
    for (const marks of [
      [heatmap(heat, { x: "x", y: "y", color: "v" })],
      [gauge(dial, { value: "v" })],
    ])
      expect(() => renderToSVG({ width: 300, height: 200, ...config(marks) })).toThrow(
        "chart scales.color: no mark of the chart colors by it",
      );
    let error: unknown;
    try {
      renderToSVG({ width: 300, height: 200, ...config([gauge(dial, { value: "v" })]) });
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: "invalid-option", path: "scales.color" });
  });

  it("is read by series, items, and nodes, beside marks that read none", () => {
    const rows = table({ x: [0, 1], v: [1, 2] });
    for (const marks of [
      [line(rows, { x: "x", y: "v", panel: "main" }), gauge(dial, { value: "v", panel: "g" })],
      [sankey(flows, { source: "from", target: "to", value: "n" })],
    ])
      expect(() =>
        renderToSVG({
          width: 300,
          height: 200,
          ...config(marks),
          ...(marks.length > 1 && { panels: panels([{ id: "main" }, { id: "g" }]) }),
        }),
      ).not.toThrow();
  });

  it("is read when a mark takes its field's colors through an identity scale", () => {
    const columns = {
      x: [0, 1, 0, 1],
      v: [1, 2, 2, 1],
      g: ["#112233", "#112233", "#445566", "#445566"],
    };
    const options = {
      x: "x",
      y: "v",
      series: "g",
      encode: { color: { field: "g", scale: "color" } },
    } as const;
    const scales = { color: { type: "identity" } } as const;
    const loaded = loadSpec({
      version: 1,
      data: { rows: { columns } },
      scales,
      marks: [{ type: "line", data: "rows", ...options }],
    });
    for (const config of [{ scales, marks: [line(table(columns), options)] }, loaded.config]) {
      const model = new ChartModel(config, undefined, staticCompilers());
      model.setSize(300, 200, 1);
      expect(model.scene(estimateText).panels[0]!.marks).toEqual([
        expect.objectContaining({ kind: "line", stroke: "#112233" }),
        expect.objectContaining({ kind: "line", stroke: "#445566" }),
      ]);
    }
  });
});
