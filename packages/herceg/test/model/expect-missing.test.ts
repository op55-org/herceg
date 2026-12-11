// Missing values a field's display expects (`expectMissing`): empty places,
// not values left out. Every mark family counting a missing value leaves
// those of such a field out of its omissions and its text alternative, and
// draws as it does without the setting; rows it leaves out for another
// reason first (a missing category) still count.
import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import { specToSVG } from "../../src/from-spec.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { funnel } from "../../src/marks/funnel.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { hexbin } from "../../src/marks/hexbin.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { radar } from "../../src/marks/radar.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { violin } from "../../src/marks/violin.ts";
import { waterfall } from "../../src/marks/waterfall.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import type { Omission } from "../../src/model/omissions.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { FieldDisplaysSpec } from "../../src/spec/fields.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { drawnCases, fullSpec } from "../helpers/surfaces.ts";

checkOmissionParity();

const EXPECT = [{ match: "v", expectMissing: true }];

function build(config: ChartConfig) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(480, 300, 1);
  model.scene(estimateText);
  return model;
}

const desc = (svg: string) => svg.match(/<desc[^>]*>([\s\S]*?)<\/desc>/)?.[1] ?? "";
/** The SVG without its text alternative and its document-unique ids: what is drawn. */
const drawn = (svg: string) =>
  svg.replace(/<desc[^>]*>[\s\S]*?<\/desc>/, "").replace(/herceg-svg-\d+/g, "herceg-svg");
const naming = (field: string) => (o: Omission) =>
  o.reason === "missing-value" && o.field === field;

/** One table of every field the families read, `v` missing in its second row. */
const rows = () =>
  table({
    g: category(["A", "B", "C", "D"]),
    h: category(["x", "y", "x", "y"]),
    x: [1, 2, 3, 4],
    v: [3, null, 6, 4],
    lo: [1, 1, 2, 2],
    hi: [7, 8, 9, 9],
    lat: [44.4, 45.8, 42.4, 43.9],
    lon: [20.5, 15.9, 19.3, 18.4],
  });

type Rows = ReturnType<typeof rows>;

/** Two regions without a value of `v`. */
const regions = () =>
  fromGeoJSON({
    type: "FeatureCollection",
    features: [0, 1].map((i) => ({
      type: "Feature" as const,
      properties: { name: `R${i}`, v: null },
      geometry: {
        type: "Polygon" as const,
        coordinates: [
          [
            [i * 10, 0],
            [i * 10 + 8, 0],
            [i * 10 + 8, 8],
            [i * 10, 8],
            [i * 10, 0],
          ],
        ],
      },
    })),
  });

/**
 * Every family that counts a missing value, reading `v` where it needs a
 * number. Regions without a color are drawn in the missing color, and
 * counted only on a log ramp that no region's value starts.
 */
const FAMILIES: readonly [string, (t: Rows) => ChartMark][] = [
  ["line", (t) => line(t, { x: "x", y: "v" })],
  ["area", (t) => area(t, { x: "x", y: "v" })],
  ["bar", (t) => bar(t, { x: "g", y: "v" })],
  ["point", (t) => point(t, { x: "x", y: "v" })],
  ["errorbar", (t) => errorbar(t, { x: "g", y1: "lo", y2: "v" })],
  ["candlestick", (t) => candlestick(t, { x: "x", open: "lo", high: "hi", low: "lo", close: "v" })],
  ["boxplot", (t) => boxplot(t, { x: "h", y: "v" })],
  ["violin", (t) => violin(t, { x: "h", y: "v" })],
  ["boxen", (t) => boxen(t, { x: "h", y: "v" })],
  ["histogram", (t) => histogram(t, { x: "v" })],
  ["hexbin", (t) => hexbin(t, { x: "x", y: "v" })],
  ["heatmap", (t) => heatmap(t, { x: "g", y: "h", color: "v" })],
  ["waterfall", (t) => waterfall(t, { x: "g", y: "v" })],
  ["radar", (t) => radar(t, { category: "g", value: "v" })],
  ["pie", (t) => pie(t, { category: "g", value: "v" })],
  ["funnel", (t) => funnel(t, { category: "g", value: "v" })],
  ["treemap", (t) => treemap(t, { path: ["g"], value: "v" })],
  ["sunburst", (t) => sunburst(t, { path: ["g"], value: "v" })],
  ["sankey", (t) => sankey(t, { source: "g", target: "h", value: "v" })],
  ["geopoint", (t) => geopoint(t, { longitude: "lon", latitude: "lat", size: "v" })],
  ["geoshape on a log ramp", () => geoshape(regions(), { color: "v", colorType: "log" })],
];

describe("expected missing values", () => {
  it.each(FAMILIES)("%s: counts the missing value without the setting, not with it", (_, make) => {
    const counted = build({ marks: [make(rows())] }).omissions()[0]!;
    expect(counted.omissions.filter(naming("v"))).toHaveLength(1);
    const expected = build({ fields: EXPECT, marks: [make(rows())] }).omissions()[0]!;
    expect(expected.omissions.filter(naming("v"))).toEqual([]);
    expect(expected.unreported).toBeUndefined();
    // Counting alone changes: the drawing is the same, and the text says nothing was left out.
    const plain = renderToSVG({ width: 480, height: 300, marks: [make(rows())] });
    const svg = renderToSVG({ width: 480, height: 300, fields: EXPECT, marks: [make(rows())] });
    expect(drawn(svg)).toBe(drawn(plain));
    expect(desc(plain)).toContain("missing v");
    expect(desc(svg)).not.toContain("missing v");
  });

  // Novi's chart: a group without a value is an empty place.
  it.each([
    ["bar", (t: Rows) => bar(t, { x: "g", y: "v" })],
    ["heatmap", (t: Rows) => heatmap(t, { x: "g", y: "h", color: "v" })],
    ["radar", (t: Rows) => radar(t, { category: "g", value: "v" })],
  ] as const)("%s: says nothing was left out, keeping the group's place", (_, make) => {
    const { output, reports } = renderToSVG(
      { width: 400, height: 240, fields: EXPECT, marks: [make(rows())] },
      { report: true },
    );
    expect(reports[0]!.marks[0]!.omissions).toEqual([]);
    expect(desc(output)).not.toContain("Not drawn");
    // B keeps its band, cell column, or spoke, empty.
    expect(output).toContain(">B<");
  });

  it("drop one value field's observations of several, the others still counted", () => {
    const t = table({ g: category(["A", "B", "C"]), v: [1, null, 3], w: [4, 5, null] });
    for (const make of [
      () => bar(t, { x: "g", y: ["v", "w"] }),
      () => line(t, { x: "g", y: ["v", "w"] }),
      () => area(t, { x: "g", y: ["v", "w"] }),
    ]) {
      const model = build({ fields: EXPECT, marks: [make()] });
      expect(model.omissions()[0]!.omissions).toEqual([
        { reason: "missing-value", unit: "observation", count: 1, field: "w" },
      ]);
    }
  });

  it("name the field a symmetric error bar misses, center or error, either way it stands", () => {
    const t = table({ g: category(["A", "B", "C"]), c: [2, null, 4], e: [1, 1, null] });
    for (const make of [
      () => errorbar(t, { x: "g", y: "c", yError: "e" }),
      () => errorbar(t, { y: "g", x: "c", xError: "e" }),
    ]) {
      expect(build({ marks: [make()] }).omissions()[0]!.omissions).toEqual([
        { reason: "missing-value", unit: "row", count: 1, field: "c" },
        { reason: "missing-value", unit: "row", count: 1, field: "e" },
      ]);
      const fields = [{ match: "e", expectMissing: true }];
      expect(build({ fields, marks: [make()] }).omissions()[0]!.omissions).toEqual([
        { reason: "missing-value", unit: "row", count: 1, field: "c" },
      ]);
    }
  });

  it("name the field of a position or end given as a coordinate", () => {
    const t = table({ t: [1, null, 3], v: [1, 2, 3], lo: [0, 1, null], hi: [4, 5, 6] });
    const point_ = point(t, { x: { field: "t" }, y: "v" });
    const range = errorbar(t, { x: "v", y1: { field: "lo" }, y2: "hi" });
    expect(build({ marks: [point_, range] }).omissions()).toEqual([
      { mark: 0, omissions: [{ reason: "missing-value", unit: "row", count: 1, field: "t" }] },
      { mark: 1, omissions: [{ reason: "missing-value", unit: "row", count: 1, field: "lo" }] },
    ]);
    const fields = [{ match: { field: ["t", "lo"] }, expectMissing: true }];
    expect(build({ fields, marks: [point_, range] }).omissions()).toEqual([
      { mark: 0, omissions: [] },
      { mark: 1, omissions: [] },
    ]);
  });

  it("match a field named by the empty text", () => {
    const t = table({ g: category(["A", "B"]), "": [1, null] });
    const model = build({
      fields: [{ match: "", expectMissing: true }],
      marks: [bar(t, { x: "g", y: "" })],
    });
    expect(model.omissions()[0]!.omissions).toEqual([]);
  });

  it("count a row first left out for a missing category by it", () => {
    const t = table({ g: category(["A", null, "C"]), v: [1, null, 3] });
    const model = build({ fields: EXPECT, marks: [bar(t, { x: "g", y: "v" })] });
    expect(model.omissions()[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 1, field: "g" },
    ]);
  });

  it("apply to the tables its rule matches, and reset by false", () => {
    const named = (name: string) =>
      table({ g: category(["A", "B"]), v: [1, null] }, { name: name });
    const marks = [
      bar(named("plan"), { x: "g", y: "v" }),
      bar(named("actual"), { x: "g", y: "v" }),
    ];
    const scoped = build({
      fields: [{ match: { field: "v", table: "plan" }, expectMissing: true }],
      marks,
    });
    expect(scoped.omissions().map((m) => m.omissions.length)).toEqual([0, 1]);
    const reset = build({
      fields: [...EXPECT, { match: { field: "v", table: "actual" }, expectMissing: false }],
      marks,
    });
    expect(reset.omissions().map((m) => m.omissions.length)).toEqual([0, 1]);
  });

  it("take numbers and times; refuse categories named, and skip them where matched broadly", () => {
    const t = table({ g: category(["A", null]), v: [1, null] });
    expect(() =>
      build({ fields: [{ match: "g", expectMissing: true }], marks: [bar(t, { x: "g", y: "v" })] }),
    ).toThrow(
      'chart fields[0].expectMissing: "g" holds categories; only numbers and times expect missing values; give a category\'s a place with includeMissingCategory, or drop expectMissing',
    );
    expect(() =>
      build({
        fields: [{ match: { kind: "category" }, expectMissing: true }],
        marks: [bar(t, { x: "g", y: "v" })],
      }),
    ).toThrow(/fields\[0\]\.expectMissing: this rule matches kind "category"; only numbers/);
    // A rule over every field gives categories nothing: g still counts.
    const model = build({ fields: [{ expectMissing: true }], marks: [bar(t, { x: "g", y: "v" })] });
    expect(model.omissions()[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 1, field: "g" },
    ]);
  });

  it("leave out of the shared contract case, which every surface draws, the row it expects", () => {
    const shared = drawnCases().find(({ contract }) => contract === "fields.expect-missing")!;
    const sized = (spec: typeof shared.spec) => ({ ...fullSpec(spec), width: 400, height: 240 });
    const report = { report: true } as const;
    const { output, reports } = specToSVG(sized(shared.spec), undefined, report);
    expect(reports[0]!.marks[0]!.omissions).toEqual([]);
    expect(desc(output)).not.toContain("Not drawn");
    // Without the setting, the fixture's missing value counts.
    const { fields: _, ...plain } = shared.spec;
    expect(specToSVG(sized(plain), undefined, report).reports[0]!.marks[0]!.omissions).toEqual([
      { reason: "missing-value", unit: "row", count: 1, field: "gap" },
    ]);
  });

  it("read from a spec, and refuse what is not a switch", () => {
    const spec: ChartSpec = {
      version: 1,
      width: 400,
      height: 240,
      data: { t: { columns: { g: ["A", "B"], v: [1, null] } } },
      fields: [{ match: "v", expectMissing: true }],
      marks: [{ type: "bar", data: "t", x: "g", y: "v" }],
    };
    const { output, reports } = specToSVG(spec, undefined, { report: true });
    expect(reports[0]!.marks[0]!.omissions).toEqual([]);
    expect(desc(output)).not.toContain("Not drawn");
    const fields = [{ match: "v", expectMissing: 1 }] as unknown as FieldDisplaysSpec;
    expect(() => loadSpec({ ...spec, fields })).toThrow(
      "fields[0].expectMissing: expected true or false; received 1",
    );
  });
});
