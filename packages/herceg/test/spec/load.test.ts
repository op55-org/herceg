import { describe, expect, it, vi } from "vitest";
import { encodedCategory, time } from "../../src/data/column.ts";
import { geometry } from "../../src/data/geometry.ts";
import { type Table, table } from "../../src/data/table.ts";
import { loadSpec, SPEC_VERSION, specToPDF, specToSVG, validateSpec } from "../../src/from-spec.ts";
import { legend } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { tablesOf } from "../../src/marks/layout-mark.ts";
import { line } from "../../src/marks/line.ts";
import { PointMark, point } from "../../src/marks/point.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { rule } from "../../src/marks/rule.ts";
import { surface } from "../../src/marks/surface.ts";
import { ChartModel } from "../../src/model/model.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { viridis } from "../../src/scale/schemes.ts";
import { type ChartError, errorInfo } from "../../src/spec/errors.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { checkSpec } from "../../src/spec/validate.ts";
import { VERSION } from "../../src/version.ts";

const start = Date.UTC(2026, 0, 1);

describe("loadSpec", () => {
  it("builds tables from inline, time, binary, and dictionary columns", () => {
    const values = new Float64Array([1.5, Number.NaN, 3]);
    const counts = new Int16Array([7, 8, 9]);
    const codes = new Int32Array([1, -1, 0]);
    const { tables } = loadSpec(
      {
        data: {
          metrics: {
            columns: {
              plain: [1, null, 3],
              names: ["a", null, "b"],
              iso: { type: "time", values: ["2026-01-01T00:00:00Z", null, start + 1000] },
              value: { type: "number", dtype: "float64", buffer: 0 },
              count: { type: "number", dtype: "int16", buffer: 1 },
              at: { type: "time", dtype: "float64", buffer: 2 },
              host: { type: "category", codes: 3, dictionary: ["db", "web"] },
              zone: { type: "category", codes: [0, 0, -1], dictionary: ["eu"] },
            },
          },
        },
        marks: [],
      },
      [values, counts.buffer, new Float64Array([start, start + 1, start + 2]), codes],
    );
    const metrics = tables.get("metrics")!;
    expect(Array.from(metrics.numbers("plain"))).toEqual([1, Number.NaN, 3]);
    expect(metrics.value("names", 1)).toBeNull();
    expect(metrics.kind("iso")).toBe("time");
    expect(Array.from(metrics.numbers("iso"))).toEqual([start, Number.NaN, start + 1000]);
    // Binary columns are views of the delivered buffers, not copies.
    expect(metrics.numbers("value").buffer).toBe(values.buffer);
    expect(Array.from(metrics.numbers("value"))).toEqual([1.5, Number.NaN, 3]);
    expect(Array.from(metrics.numbers("count"))).toEqual([7, 8, 9]);
    expect(metrics.kind("at")).toBe("time");
    expect([0, 1, 2].map((row) => metrics.value("host", row))).toEqual(["web", null, "db"]);
    expect([0, 1, 2].map((row) => metrics.value("zone", row))).toEqual(["eu", "eu", null]);
  });

  it("reads an empty JSON array as numbers, and an empty category column as categories", () => {
    const { tables } = loadSpec({
      data: {
        live: {
          columns: {
            x: [],
            label: [],
            tag: { type: "category", codes: [], dictionary: [] },
          },
        },
      },
      marks: [],
    });
    const live = tables.get("live")!;
    expect([live.kind("x"), live.kind("label"), live.kind("tag")]).toEqual([
      "number",
      "number",
      "category",
    ]);
    // As tables made in TypeScript say: the correction is an empty category column.
    expect(() => live.append({ x: [1], label: ["peak"], tag: ["a"] })).toThrow(
      /^append "label": row 0: expected a number; received "peak"; an empty array makes a number column/,
    );
    live.append({ x: [1], label: [2], tag: ["a"] });
    expect(live.value("tag", 0)).toBe("a");
    // A mark of the spec needing text of one says how, as a spec writes it.
    expect(() =>
      loadSpec({
        data: { live: { columns: { x: [], y: [], s: [] } } },
        marks: [{ type: "line", data: "live", x: "x", y: "y", series: "s" }],
      }),
    ).toThrow(
      'field "s" holds number values; expected category; an empty array makes a number column, so start text with { "type": "category", "codes": [], "dictionary": [] }',
    );
  });

  it("round trip item keys, checked against the table", () => {
    const data = table({ x: [1, 2], y: [3, 4], id: ["a", "b"] }, { name: "data" });
    const mark = point(data, { x: "x", y: "y", itemKey: "id" });
    const json: ChartSpec = {
      data: { data: { columns: { x: [1, 2], y: [3, 4], id: ["a", "b"] } } },
      marks: [JSON.parse(JSON.stringify(mark.spec))],
    };
    expect(checkSpec(json)).toEqual([]);
    expect(loadSpec(json).config.marks[0]!.spec).toEqual(mark.spec);
    const spec = { marks: [{ type: "point", x: "x", y: "y", itemKey: 42 }] };
    expect(() => validateSpec(spec)).toThrow(/itemKey.*field name/);
    expect(
      () =>
        new PointMark(
          { type: "point", x: "x", y: "y", itemKey: "missing" },
          data as unknown as Table,
        ),
    ).toThrow(/itemKey/);
    const shapes = table({
      x: [1],
      y: [2],
      id: geometry({
        coordinates: Float64Array.from([0, 0, 1, 0, 1, 1]),
        ringOffsets: Int32Array.from([0, 3]),
        polygonOffsets: Int32Array.from([0, 1]),
        geometryOffsets: Int32Array.from([0, 1]),
      }),
    });
    expect(
      () =>
        new PointMark({ type: "point", x: "x", y: "y", itemKey: "id" }, shapes as unknown as Table),
    ).toThrow(/point itemKey: field "id" holds geometry values/);
    const columns = { x: [1], y: [2], id: { type: "time" as const, values: [100] } };
    expect(() =>
      loadSpec({
        data: { data: { columns } },
        marks: [{ type: "point", x: "x", y: "y", itemKey: "id" }],
      }),
    ).not.toThrow();
    // Marks whose items are rows take it; a histogram's items are its bins.
    expect(checkSpec({ marks: [{ type: "line", x: "x", y: "y", itemKey: "id" }] })).toEqual([]);
    expect(checkSpec({ marks: [{ type: "histogram", x: "x", itemKey: "id" }] })).toContain(
      "marks[0].itemKey",
    );
  });

  it("copies binary columns only when their bytes are misaligned", () => {
    const bytes = new Uint8Array(17);
    new Float64Array(bytes.buffer, 0, 2).set([4, 5]);
    // A view starting at an odd byte offset cannot back a Float64Array.
    const shifted = new Uint8Array(17);
    shifted.set(bytes.subarray(0, 16), 1);
    const { tables } = loadSpec(
      {
        data: { t: { columns: { v: { type: "number", dtype: "float64", buffer: 0 } } } },
        marks: [],
      },
      [shifted.subarray(1, 17)],
    );
    expect(Array.from(tables.get("t")!.numbers("v"))).toEqual([4, 5]);
  });

  it("renders the same SVG as the TypeScript API", () => {
    const x = new Float64Array([start, start + 60_000, start + 120_000]);
    const y = new Float64Array([3, 1, 2]);
    const spec: ChartSpec = {
      width: 400,
      height: 200,
      title: "Latency",
      locale: "en-US",
      timeZone: "UTC",
      data: {
        metrics: {
          columns: {
            time: { type: "time", dtype: "float64", buffer: 0 },
            p99: { type: "number", dtype: "float64", buffer: 1 },
          },
        },
      },
      marks: [
        { type: "line", data: "metrics", x: "time", y: "p99" },
        { type: "rule", y: 2 },
      ],
      y: { title: "ms" },
    };
    const metrics = table({ time: time(x), p99: y }, { name: "metrics" });
    const direct = renderToSVG(
      {
        width: 400,
        height: 200,
        title: "Latency",
        locale: "en-US",
        timeZone: "UTC",
        marks: [line(metrics, { x: "time", y: "p99" }), rule({ y: 2 })],
        y: { title: "ms" },
      },
      { idPrefix: "chart" },
    );
    const viaSpec = specToSVG(spec, [x, y]).replace(/herceg-svg-\d+/g, "chart");
    expect(viaSpec).toBe(direct);
  });

  it("round trip bars' label offsets and legends' rooms, drawn as the options draw them", () => {
    const sales = { zone: ["North", "South", "East"], gain: [12, -7, 9] };
    const spec: ChartSpec = {
      version: SPEC_VERSION,
      width: 400,
      height: 240,
      locale: "en-US",
      data: { sales: { columns: sales } },
      legend: { place: { side: "bottom" }, room: { min: 40 } },
      guides: [{ type: "legend", place: { side: "right" }, room: 70 }],
      marks: [
        {
          type: "bar",
          data: "sales",
          x: "zone",
          y: "gain",
          series: "zone",
          labels: { place: { outside: false, attachment: "start", offset: 6 } },
        },
      ],
    };
    expect(checkSpec(spec)).toEqual([]);
    const { config } = loadSpec(JSON.parse(JSON.stringify(spec)));
    expect(config.legend).toEqual({ place: { side: "bottom" }, room: { min: 40 } });
    expect(config.marks[0]!.spec).toMatchObject({
      labels: { place: { outside: false, attachment: "start", offset: 6 } },
    });
    const direct = renderToSVG(
      {
        width: 400,
        height: 240,
        locale: "en-US",
        legend: { place: { side: "bottom" }, room: { min: 40 } },
        guides: [legend({ place: { side: "right" }, room: 70 })],
        marks: [
          bar(table(sales, { name: "sales" }), {
            x: "zone",
            y: "gain",
            series: "zone",
            labels: { place: { outside: false, attachment: "start", offset: 6 } },
          }),
        ],
      },
      { idPrefix: "chart" },
    );
    expect(specToSVG(spec).replace(/herceg-svg-\d+/g, "chart")).toBe(direct);
  });

  it("never writes to borrowed category codes", () => {
    const dictionary = Array.from({ length: 70 }, (_, i) => `c${i}`);
    const codes = Int32Array.from([68, 69]);
    const shared = loadSpec(
      {
        data: {
          a: { columns: { c: { type: "category", codes: 0, dictionary } } },
          b: { columns: { c: { type: "category", codes: 0, dictionary } } },
        },
        marks: [],
      },
      [codes],
    ).tables;
    // Dropping a row compacts the 70-entry dictionary of table a.
    shared.get("a")!.dropFirst(1);
    expect(Array.from(codes)).toEqual([68, 69]);
    expect(shared.get("a")!.value("c", 0)).toBe("c69");
    expect(shared.get("b")!.value("c", 0)).toBe("c68");
  });

  it("rejects malformed columns instead of guessing", () => {
    const load = (column: unknown) =>
      loadSpec({ data: { t: { columns: { c: column as never } } }, marks: [] });
    expect(() => load([1, true])).toThrow(
      /data\.t\.columns\.c: row 1: expected a number, string, or null; received true/,
    );
    expect(() => load(["a", 1])).toThrow(/row 1: a number in a column of strings/);
    expect(() => load({ type: "category", codes: [0.5], dictionary: ["a"] })).toThrow(
      /row 0: code 0.5 is outside the dictionary/,
    );
    expect(() => load({ type: "category", codes: [null], dictionary: ["a"] })).toThrow(
      /row 0: code null/,
    );
    expect(() => load({ type: "category", codes: [0], dictionary: [123] })).toThrow(
      /columns\.c\.dictionary\[0\]: expected a string/,
    );
    expect(() => load({ type: "time", values: 42 })).toThrow(
      /columns\.c\.values: expected an array/,
    );
    expect(() => load({ type: "text", values: [] })).toThrow(/columns\.c\.type: expected "number"/);
    expect(() => load({ type: "time", values: ["nope"] })).toThrow(/received "nope"/);
    expect(() => load({ type: "number", dtype: "float64", buffer: -1 })).toThrow(/buffer index/);
  });

  it("checks options with the path of the bad property", () => {
    const check = (spec: unknown) => () => loadSpec(spec as ChartSpec);
    expect(check({ width: "bad", marks: [] })).toThrow(/width: expected a positive number/);
    expect(check({ marks: [{ type: "rule", y: true }] })).toThrow(
      /marks\[0\]\.y: expected a finite number or a field name/,
    );
    expect(
      check({
        marks: [{ type: "text", x: 1, y: 2, label: { text: "a", style: { align: "left" } } }],
      }),
    ).toThrow(
      /marks\[0\]\.label\.style\.align: expected "start", "center", or "end"; received "left"/,
    );
    expect(
      check({ marks: [{ type: "text", x: { fraction: 2, scale: "y" }, y: 2, label: "a" }] }),
    ).toThrow(/marks\[0\]\.x\.scale: expected absent for fractions and pixels/);
    expect(check({ marks: [null] })).toThrow(/marks\[0\]: expected an object; received null/);
    expect(check({ x: { type: "polar" }, marks: [] })).toThrow(/x\.type: expected "linear"/);
    expect(
      check({
        data: { t: { columns: { v: [1] } } },
        marks: [{ type: "line", x: "v", y: "v", strokeWidth: -1 }],
      }),
    ).toThrow(/marks\[0\]\.strokeWidth/);
    expect(
      check({
        data: { t: { columns: { v: [1], g: ["a"] } } },
        marks: [{ type: "line", x: "v", y: "v", encode: { color: { series: true } } }],
      }),
    ).toThrow(
      /marks\[0\]\.encode\.color\.scale: required, as the channel names series through a scale/,
    );
    expect(check({ marks: [{ type: "chord" }] })).toThrow(/marks\[0\]\.type/);
    expect(check({ marks: [{ type: "constructor" }] })).toThrow(/marks\[0\]\.type/);
    expect(check({ y: { format: { maximumFractionDigits: -1 } }, marks: [] })).toThrow(
      /y\.format: /,
    );
    expect(
      check({
        data: { t: { columns: { v: [1], name: ["a"] } } },
        marks: [{ type: "bar", x: [], y: "name" }],
      }),
    ).toThrow(/marks\[0\]\.x: expected at least one field name/);
    expect(check({ inspection: { mode: "nearest-z" }, marks: [] })).toThrow(/inspection\.mode/);
    expect(
      check({
        data: { t: { columns: { c: ["a"], v: [1] } } },
        marks: [{ type: "bar", x: "c", y: "v", labels: { format: { maximumFractionDigits: -1 } } }],
      }),
    ).toThrow(/marks\[0\]\.labels\.format: /);
    expect(check({ interaction: { brush: "z" }, marks: [] })).toThrow(
      /interaction\.brush: expected "x", "y", "xy", or "lasso"; received "z"/,
    );
    expect(check({ interaction: { zoom: "z" }, marks: [] })).toThrow(/interaction\.zoom/);
    expect(check({ animation: { values: "yes" }, marks: [] })).toThrow(
      /animation\.values: expected true or false/,
    );
    expect(check({ animation: { duration: 300, values: true }, marks: [] })).not.toThrow();
    // The inspected item's outline is a line, checked as every line role is.
    const outline = (style: unknown) =>
      check({ marks: [], theme: { style: { inspectionOutline: style } } });
    expect(outline({ stroke: "none" })).not.toThrow();
    expect(outline({ fill: "red" })).toThrow(
      "theme.style.inspectionOutline.fill: not a property of herceg's spec format",
    );
    expect(outline({ strokeWidth: -1 })).toThrow(
      "theme.style.inspectionOutline.strokeWidth: expected a number of at least 0; received -1",
    );
    expect(outline({ opacity: 2 })).toThrow(
      "theme.style.inspectionOutline.opacity: expected a number from 0 to 1; received 2",
    );
    expect(outline("none")).toThrow(
      'theme.style.inspectionOutline: expected an object; received "none"',
    );
    // Valid edge cases the TypeScript API produces still load.
    expect(check({ marks: [{ type: "rule", y: 1, strokeWidth: 0 }] })).not.toThrow();
    expect(check({ x: { type: "time", format: { hour: "2-digit" } }, marks: [] })).not.toThrow();
  });

  it("reports properties it does not know, as asked", () => {
    // Misspellings, as JSON from elsewhere has them.
    const json = {
      data: { t: { columns: { x: [0, 1], y: [1, 2] } } },
      marks: [{ type: "line", x: "x", y: "y", strokeWidht: 3 }],
      theme: { extend: "dark", style: { text: { fontSize: 12 } } },
      y: { title: "ms", lable: "ms" },
    };
    const spec = json as ChartSpec;
    const paths = ["marks[0].strokeWidht", "y.lable", "theme.extend"];
    // Refused by default, naming the property each likely meant.
    expect(() => loadSpec(spec)).toThrow(
      'marks[0].strokeWidht: not a property of herceg\'s spec format; did you mean "strokeWidth"? (also unknown: y.lable, theme.extend (did you mean "extends"?))',
    );
    expect(() => validateSpec(spec)).toThrow(/marks\[0\]\.strokeWidht: not a property/);
    expect(checkSpec(spec).sort()).toEqual([...paths].sort());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(loadSpec(spec, [], { unknown: "warn" }).unknown.sort()).toEqual([...paths].sort());
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]![0]).toContain(
        'marks[0].strokeWidht (did you mean "strokeWidth"?)',
      );
      warn.mockClear();
      expect(loadSpec(spec, [], { unknown: "ignore" }).unknown).toHaveLength(3);
      expect(warn).not.toHaveBeenCalled();
      // Without a close name, the error says how to load the spec anyway.
      expect(() => loadSpec({ marks: [], colour: "red" } as never)).toThrow(
        'colour: not a property of herceg\'s spec format; remove it, or load with { unknown: "warn" } or "ignore"',
      );
      // At its path, whatever its name begins with.
      for (const name of ["special", "spec"]) {
        let refused: unknown;
        try {
          loadSpec({ marks: [], [name]: true } as never);
        } catch (error) {
          refused = error;
        }
        expect(refused).toMatchObject({ path: name, message: expect.stringMatching(`^${name}: `) });
      }
      // Known properties only: nothing to report.
      expect(loadSpec({ ...spec, marks: [], theme: "dark", y: {} }).unknown).toEqual([]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("reports unknown properties of columns, formats, and transforms", () => {
    const quiet = { unknown: "ignore" } as const;
    const buffer = new Float64Array([1, 2]).buffer;
    const json = {
      data: {
        t: {
          columns: {
            a: { type: "time", values: [1, 2], vaues: [2] },
            b: { type: "number", dtype: "float64", buffer: 0 },
          },
        },
        sorted: { source: "t", transform: [{ sort: "a", ordr: "descending" }] },
      },
      marks: [],
      x: { format: { maximumFractionDigts: 2 } },
    };
    expect(loadSpec(json as ChartSpec, [buffer], quiet).unknown.sort()).toEqual([
      "data.sorted.transform[0].ordr",
      "data.t.columns.a.vaues",
      "x.format.maximumFractionDigts",
    ]);
    expect(() => loadSpec(json as ChartSpec, [buffer], { unknown: "error" })).toThrow(
      /not a property/,
    );
    // Options formatters read, whichever formatter an untyped axis turns out to need.
    for (const format of [
      { numberingSystem: "arab" },
      { timeZone: "UTC" },
      { roundingIncrement: 5 },
    ])
      expect(loadSpec({ marks: [], x: { format } }, [], { unknown: "error" }).unknown).toEqual([]);
    expect(
      loadSpec({ marks: [], x: { type: "linear", format: { hour: "2-digit" } } }, [], quiet)
        .unknown,
    ).toEqual(["x.format.hour"]);
  });

  it("keeps the properties an outer check found when a check runs inside it", () => {
    const spec = {
      marks: [],
      theme: { fontsize: 12 },
      get title() {
        validateSpec({ marks: [] });
        return "outer";
      },
    };
    expect(loadSpec(spec as ChartSpec, [], { unknown: "ignore" }).unknown).toEqual([
      "theme.fontsize",
    ]);
  });

  it("checks specs of unknown shape, and names the version it reads", () => {
    const parsed: unknown = JSON.parse('{"version": 1, "marks": []}');
    validateSpec(parsed);
    expect(loadSpec(parsed).config.marks).toEqual([]);
    expect(() => validateSpec({ marks: 1 })).toThrow(/marks/);
    expect(() => validateSpec({ version: "banana", marks: [] })).toThrow(
      /version: expected 1, the version this herceg reads/,
    );
    // The forms a mark's type allows, as the TypeScript types describe them.
    expect(() => validateSpec({ marks: [{ type: "area", x: "x" }] })).toThrow(
      /marks\[0\]: area: needs x and y, or a band: y1 and y2 along x, or x1 and x2 along y/,
    );
    expect(() => validateSpec({ marks: [{ type: "rule" }] })).toThrow(
      /marks\[0\]: rule: needs exactly one of x and y/,
    );
    expect(SPEC_VERSION).toBe(1);
  });

  it("refuses a later version with what to upgrade, in every handling of unknown properties", () => {
    // Its properties may mean what this herceg cannot draw.
    const refusal = (spec: unknown, unknown?: "warn" | "ignore") => {
      try {
        if (unknown) loadSpec(spec as ChartSpec, [], { unknown });
        else validateSpec(spec);
      } catch (error) {
        return errorInfo(error as ChartError);
      }
      throw new Error("not refused");
    };
    expect(refusal({ version: 2, marks: [] })).toEqual({
      code: "unsupported",
      phase: "validate",
      path: "version",
      message: `version: the spec is version 2 and herceg ${VERSION} reads version 1; upgrade herceg to a release that reads version 2`,
    });
    const written = {
      version: 3,
      generator: { name: "herceg", version: "0.4.0", language: "python" },
      marks: [{ type: "line", x: "t", y: "v", strokeWidht: 2 }],
    };
    for (const unknown of [undefined, "warn", "ignore"] as const)
      expect(refusal(written, unknown)?.message).toBe(
        `version: the spec is version 3, written by herceg 0.4.0 (python), and herceg ${VERSION} reads version 1; upgrade herceg to a release that reads version 3`,
      );
    // What is not a version at all is refused as invalid.
    for (const version of [0, 1.5, "2"])
      expect(refusal({ version, marks: [] })).toMatchObject({
        code: "invalid-option",
        message: expect.stringMatching(/^version: expected 1, the version this herceg reads/),
      });
  });

  it("loads the editor's $schema and the writer's generator, which change nothing drawn", () => {
    const spec = {
      $schema: "https://example.com/spec.schema.json",
      version: 1,
      generator: { name: "dashboards", version: "2.1", language: "typescript" },
      data: { t: { columns: { x: [0, 1], y: [1, 2] } } },
      marks: [{ type: "line", x: "x", y: "y" }],
    } as const;
    validateSpec(spec);
    const { $schema: _schema, generator: _generator, ...plain } = spec;
    const loaded = loadSpec(spec as ChartSpec);
    expect(loaded.unknown).toEqual([]);
    expect(Object.keys(loaded.config)).toEqual(Object.keys(loadSpec(plain as ChartSpec).config));
    const svg = (given: object) =>
      specToSVG(given as ChartSpec).replace(/herceg-svg-\d+/g, "chart");
    expect(svg(spec)).toBe(svg(plain));
    // A writer has a name; its version and language are optional, and other properties unknown.
    validateSpec({ generator: { name: "notebook" }, marks: [] });
    expect(() => validateSpec({ generator: { version: "1" }, marks: [] })).toThrow(
      /generator\.name/,
    );
    expect(checkSpec({ generator: { name: "a", url: "b" }, marks: [] } as never)).toEqual([
      "generator.url",
    ]);
    expect(() => validateSpec({ $schema: 1, marks: [] })).toThrow(/\$schema: expected a string/);
  });

  it("knows only the keys of each break's kind", () => {
    const breaks = [
      { weekdays: ["sat"], weekdasy: ["sun"] },
      { from: 0, to: 1, form: 2 },
    ];
    expect(checkSpec({ x: { breaks }, marks: [] } as never)).toEqual([
      "x.breaks[0].weekdasy",
      "x.breaks[1].form",
    ]);
    expect(() => validateSpec({ x: { breaks }, marks: [] } as never)).toThrow(
      'x.breaks[0].weekdasy: not a property of herceg\'s spec format; did you mean "weekdays"?',
    );
  });

  it("knows placement options only on the marks that have them", () => {
    const graph = { type: "graph", source: "a", target: "b" };
    expect(checkSpec({ marks: [{ ...graph, axis: "right" }] } as never)).toEqual(["marks[0].axis"]);
    expect(
      checkSpec({ marks: [{ type: "pie", category: "c", facet: "repeat" }] } as never),
    ).toEqual(["marks[0].facet"]);
    expect(
      checkSpec({
        marks: [{ type: "line", x: "x", y: "y", axis: "right", facet: "repeat" }],
      } as never),
    ).toEqual([]);
  });

  it("refuses a radius with a size, and names the misspelling of a missing property", () => {
    for (const type of ["point", "geopoint"])
      expect(() =>
        validateSpec({
          marks: [{ type, x: "x", y: "y", longitude: "x", latitude: "y", radius: 3, size: "v" }],
        }),
      ).toThrow(`marks[0]: ${type} radius: a constant radius or a size field, not both; drop one`);
    expect(() =>
      validateSpec({ marks: [{ type: "heatmap", x: "x", y: "y", colro: "v" }] }),
    ).toThrow('marks[0].color: required; rename "colro", which is not a property, to "color"');
    // Within nested objects too.
    expect(() =>
      validateSpec({ marks: [{ type: "point", x: "x", y: "y", symbol: { feild: "kind" } }] }),
    ).toThrow(
      'marks[0].symbol.field: required; rename "feild", which is not a property, to "field"',
    );
    expect(() =>
      validateSpec({
        data: { t: { columns: { v: { type: "number", dtype: "float64", bufer: 0 } } } },
        marks: [],
      }),
    ).toThrow(
      'data.t.columns.v.buffer: required; rename "bufer", which is not a property, to "buffer"',
    );
    expect(() => validateSpec({ data: { t: { colums: { x: [1] } } }, marks: [] } as never)).toThrow(
      'data.t.columns: required; rename "colums", which is not a property, to "columns"',
    );
    expect(() =>
      validateSpec({ data: { t: { columns: { v: { tyep: "time", values: [0] } } } }, marks: [] }),
    ).toThrow('data.t.columns.v.type: required; rename "tyep", which is not a property, to "type"');
  });

  it("refuses marks mixing forms rather than dropping options", () => {
    const check = (mark: object) => () =>
      loadSpec({
        data: { t: { columns: { x: [0, 1], a: [1, 2], b: [2, 3], g: ["p", "q"] } } },
        marks: [mark],
      } as ChartSpec);
    expect(check({ type: "area", x: "x", y1: "a", y2: "b", stack: true })).toThrow(/not both/);
    // Bands split by a series field are a form of their own.
    expect(check({ type: "area", x: "x", y1: "a", y2: "b", series: "g" })).not.toThrow();
    expect(check({ type: "errorbar", x: "x", y1: "a", y2: "b", x1: "a" })).toThrow(
      /errorbar x1: not with x, y1, y2/,
    );
    expect(check({ type: "treemap", path: ["g"], node: "g", parent: "g" })).toThrow(/not both/);
    expect(check({ type: "sunburst", path: ["g"], node: "g", parent: "g" })).toThrow(/not both/);
  });

  it("draws horizontal bars from a category y", () => {
    const svg = specToSVG(
      {
        data: { sales: { columns: { region: ["N", "S"], q1: [1, 2], q2: [3, 4] } } },
        marks: [{ type: "bar", x: ["q1", "q2"], y: "region", stack: true }],
        inspection: { mode: "nearest-y" },
        width: 400,
        height: 200,
      },
      [],
    );
    expect(svg.match(/<path d="M[^"]*Z" fill/g)).toHaveLength(2);
  });

  it("loads annotations from constants and from table fields", () => {
    const { config } = loadSpec({
      data: {
        metrics: {
          columns: { t: { type: "time", values: [start, start + 3_600_000] }, v: [1, 2] },
        },
        deploys: {
          columns: { at: { type: "time", values: [start + 1_800_000] }, version: ["v2"] },
        },
      },
      marks: [
        { type: "line", data: "metrics", x: "t", y: "v" },
        { type: "rule", data: "deploys", x: "at", label: { field: "version" } },
        { type: "rule", y: 1.5, label: "limit" },
        { type: "region", x1: start, x2: start + 600_000, label: "warmup" },
        {
          type: "text",
          data: "metrics",
          x: "t",
          y: { field: "v", offset: -8 },
          label: { field: "v" },
        },
        // At constant places, by their labels' fields, whole or a part.
        { type: "text", data: "deploys", x: 0, y: 0, label: { field: "version" } },
        { type: "rule", data: "deploys", y: 1, label: { content: ["v", { field: "version" }] } },
      ],
    });
    // Constant annotations read no table, even when the spec has several.
    expect(config.marks.map((mark) => tablesOf(mark)[0]?.name)).toEqual([
      "metrics",
      "deploys",
      undefined,
      undefined,
      "metrics",
      "deploys",
      "deploys",
    ]);
    const svg = specToSVG({
      data: { d: { columns: { x: [0, 10], y: [0, 10] } } },
      marks: [
        { type: "region", y1: 2, y2: 4, label: "band" },
        { type: "line", x: "x", y: "y" },
        { type: "text", x: 5, y: 5, label: "mid" },
      ],
    });
    expect(svg).toContain(">band</text>");
    expect(svg).toContain(">mid</text>");
    expect(() =>
      loadSpec({
        data: { a: { columns: { x: [1] } }, b: { columns: { x: [1] } } },
        marks: [{ type: "rule", x: "x" }],
      }),
    ).toThrow(/marks\[0\]: data: missing; the spec has several tables, so name one of "a", "b"/);
  });

  it("keeps fields named like object internals", () => {
    // Specs arrive as JSON, where "__proto__" is an ordinary key.
    const spec = JSON.parse('{"data":{"t":{"columns":{"__proto__":[1],"x":[2]}}},"marks":[]}');
    expect(loadSpec(spec).tables.get("t")!.fields()).toEqual(["__proto__", "x"]);
  });

  it("names the table, column, or mark in errors", () => {
    expect(() =>
      loadSpec({
        data: { t: { columns: { v: { type: "number", dtype: "float64", buffer: 2 } } } },
        marks: [],
      }),
    ).toThrow(/data\.t\.columns\.v: buffer: buffer 2 is missing; 0 were delivered/);
    expect(() =>
      loadSpec({ data: { t: { columns: { v: [1] } } }, marks: [{ type: "line", x: "v", y: "w" }] }),
    ).toThrow(/marks\[0\]: line y: no field "w"/);
    expect(() =>
      loadSpec({
        data: { a: { columns: {} }, b: { columns: {} } },
        marks: [{ type: "line", x: "x", y: "y" }],
      }),
    ).toThrow(/data: missing; the spec has several tables, so name one of "a", "b"/);
    expect(() => loadSpec({ version: 12 as 1, marks: [] })).toThrow(
      /^version: the spec is version 12 /,
    );
    expect(() => table({ c: encodedCategory(new Int32Array([2]), ["a"]) })).toThrow(
      /Column "c": Category code 2 at row 0 is outside the dictionary/,
    );
    expect(() => loadSpec({ data: { t: { columns: { a: [1, 2], b: [1] } } }, marks: [] })).toThrow(
      /data\.t: Column "b" has 1 rows, expected 2/,
    );
  });
});

describe("maps in specs", () => {
  const square = (x: number) => [x, 0, x + 1, 0, x + 1, 1, x, 1];
  const geometryColumn = {
    type: "geometry" as const,
    coordinates: 0,
    ringOffsets: 1,
    polygonOffsets: [0, 1, 2],
    geometryOffsets: [0, 1, 2],
    codes: [1, -1, 0],
  };
  const buffers = [Float64Array.from([...square(0), ...square(5)]), Int32Array.from([0, 4, 8])];

  it("loads geometry columns from buffers and arrays, with codes", () => {
    const { tables } = loadSpec(
      {
        data: { regions: { columns: { name: ["b", "none", "a"], shape: geometryColumn } } },
        marks: [],
      },
      buffers,
    );
    const regions = tables.get("regions")!;
    expect(regions.kind("shape")).toBe("geometry");
    const { codes, set } = regions.geometries("shape");
    expect(Array.from(codes)).toEqual([1, -1, 0]);
    // Aligned buffers are used in place.
    expect(set.coordinates.buffer).toBe(buffers[0]!.buffer);
    expect(Array.from(set.polygonOffsets)).toEqual([0, 1, 2]);
  });

  it("refuses geometry columns with bad arrays, naming the column", () => {
    const load = (column: object) => () =>
      loadSpec({ data: { regions: { columns: { shape: column as never } } }, marks: [] }, buffers);
    expect(load({ ...geometryColumn, ringOffsets: [0, 4.5, 8] })).toThrow(
      /data\.regions\.columns\.shape: ringOffsets\[1\]: expected an int32; received 4.5/,
    );
    expect(load({ ...geometryColumn, coordinates: 7 })).toThrow(/buffer 7 is missing/);
    expect(
      load({ ...geometryColumn, coordinates: [...square(0), 5, 0, 6, 0, 6, 1, 5, 100] }),
    ).toThrow(/WGS 84/);
    expect(load({ ...geometryColumn, codes: [0, 2, 0] })).toThrow(/code 2 at row 1/);
  });

  it("draws geoshape and geopoint marks with the spec's projection", () => {
    const spec: ChartSpec = {
      width: 300,
      height: 200,
      projection: { type: "mercator", centralMeridian: 10, fit: "data" },
      data: {
        regions: { columns: { name: ["b", "none", "a"], shape: geometryColumn } },
        places: { columns: { lon: [0.5], lat: [0.5] } },
      },
      marks: [
        { type: "geoshape", data: "regions", labelField: "name", color: "name" },
        { type: "geopoint", data: "places", longitude: "lon", latitude: "lat", radius: 3 },
      ],
    };
    const svg = specToSVG(spec, buffers);
    expect(svg.match(/fill-rule="evenodd"/g)).toHaveLength(2);
    expect(svg).toContain('stroke-width="1"');
  });

  it("checks projections and geo marks", () => {
    const base = {
      marks: [{ type: "geopoint", longitude: "x", latitude: "y" }],
      data: { t: { columns: { x: [0], y: [0] } } },
    };
    const fails = (change: object) => () => loadSpec({ ...base, ...change } as ChartSpec);
    expect(fails({ projection: "robinson" })).toThrow(/projection: expected "equal-earth"/);
    expect(fails({ projection: { type: "conic-equal-area", parallels: [10, 100] } })).toThrow(
      /projection.parallels/,
    );
    expect(
      fails({
        projection: {
          type: "mercator",
          fit: [
            [0, 10],
            [5, 5],
          ],
        },
      }),
    ).toThrow(/a north above the south/);
    expect(fails({ projection: { centralMeridian: 3 } })).toThrow(/projection.type: required/);
    expect(
      fails({
        projection: {
          type: "mercator",
          fit: [
            [1e20, 0],
            [1e20 + 1, 10],
          ],
        },
      }),
    ).toThrow(/projection.fit\[0\]: expected \[longitude, latitude\]/);
    expect(
      fails({
        projection: {
          type: "mercator",
          fit: [
            [180, 0],
            [180, 10],
          ],
        },
      }),
    ).toThrow(/an east apart from the west/);
    expect(fails({ marks: [{ type: "geopoint", longitude: "x" }] })).toThrow(
      /marks\[0\].latitude: required/,
    );
    expect(fails({ marks: [{ type: "geoshape", strokeWidth: -1 }] })).toThrow(
      /marks\[0\].strokeWidth/,
    );
    expect(fails({ projection: "mercator", marks: [{ type: "line", x: "x", y: "y" }] })).toThrow(
      /projection needs geoshape or geopoint marks/,
    );
  });
});

describe("3D charts in specs", () => {
  const data = {
    grid: { columns: { x: [0, 1, 0, 1], y: [0, 0, 1, 1], z: [1, 2, 3, 4] } },
    points: { columns: { x: [0.5], y: [0.5], z: [3], kind: ["a"] } },
  };
  const marks: ChartSpec["marks"] = [
    { type: "surface", data: "grid", x: "x", y: "y", z: "z", colors: "viridis", wireframe: true },
    { type: "point3d", data: "points", x: "x", y: "y", z: "z", series: "kind", radius: 4 },
  ];

  it("draw the same SVG as the TypeScript API, from the spec's camera", () => {
    const spec: ChartSpec = {
      width: 400,
      height: 300,
      data,
      marks,
      camera: { azimuth: 30, elevation: 40 },
      z: { title: "Height" },
      boxAspect: [2, 1, 1],
      interaction: { zoom: true, rotate: false },
    };
    const svg = specToSVG(spec, [], { measureText: estimateText });
    expect(svg).toContain(">Height</text>");
    const grid = table({ x: [0, 1, 0, 1], y: [0, 0, 1, 1], z: [1, 2, 3, 4] });
    const points = table({ x: [0.5], y: [0.5], z: [3], kind: ["a"] });
    const same = renderToSVG({
      width: 400,
      height: 300,
      marks: [
        surface(grid, { x: "x", y: "y", z: "z", colors: viridis, wireframe: true }),
        point3d(points, { x: "x", y: "y", z: "z", series: "kind", radius: 4 }),
      ],
      camera: { azimuth: 30, elevation: 40 },
      z: { title: "Height" },
      boxAspect: [2, 1, 1],
      interaction: { zoom: true, rotate: false },
    });
    // Output differs only in element ids.
    const ids = (text: string) => text.replace(/herceg-svg-\d+/g, "id");
    expect(ids(svg)).toBe(ids(same));
    const model = new ChartModel(loadSpec(spec).config);
    expect(model.getCamera()).toEqual({ azimuth: 30, elevation: 40, zoom: 1, perspective: false });
    expect(checkSpec(spec)).toEqual([]);
  });

  it("check cameras, box aspects, and 3D marks", () => {
    const fails = (change: object) => () => loadSpec({ data, marks, ...change } as ChartSpec);
    expect(fails({ camera: { elevation: 120 } })).toThrow(
      /camera.elevation: expected degrees from -90 to 90/,
    );
    expect(fails({ camera: { zoom: 20 } })).toThrow(/camera.zoom/);
    expect(fails({ boxAspect: [1, 0, 1] })).toThrow(/boxAspect: expected three positive numbers/);
    expect(fails({ marks: [{ type: "point3d", data: "points", x: "x", y: "y" }] })).toThrow(
      /marks\[0\].z: required/,
    );
    expect(
      fails({ marks: [{ type: "line", data: "points", x: "x", y: "y" }], camera: {} }),
    ).toThrow(/camera: expected a spec with point3d, line3d, or surface marks/);
    expect(checkSpec({ data, marks, camera: { azimuth: 1, roll: 3 } } as ChartSpec)).toEqual([
      "camera.roll",
    ]);
  });
});

describe("layout marks in panels in specs", () => {
  const data = {
    sales: {
      columns: {
        region: ["N", "N", "S"],
        product: ["a", "b", "a"],
        revenue: [1, 2, 3],
        week: [0, 1, 2],
      },
    },
  };
  const faceted = {
    data,
    facet: { field: "region" },
    marks: [{ type: "pie", category: "product", value: "revenue" }],
    width: 400,
    height: 200,
  } as ChartSpec;

  it("draw a pie in each facet panel, and one in a subplot beside a line", () => {
    const svg = specToSVG(faceted, [], { measureText: estimateText });
    expect(svg).toContain(">N</text>");
    expect(svg).toContain(">S</text>");
    // Two slices in N, one in S.
    expect(svg.match(/<path d="M[^"]*A[^"]*Z" fill="#/g)).toHaveLength(3);
    expect(new TextDecoder().decode(specToPDF(faceted).subarray(0, 8))).toBe("%PDF-1.4");
    const subplots = {
      data,
      panels: [{ id: "trend" }, { id: "share", title: "Share" }],
      layout: { type: "grid", columns: [1, 1] },
      marks: [
        { type: "line", x: "week", y: "revenue", panel: "trend" },
        { type: "pie", category: "product", panel: "share" },
      ],
      width: 400,
      height: 200,
    } as ChartSpec;
    const beside = specToSVG(subplots, [], { measureText: estimateText });
    expect(beside).toContain(">Share</text>");
    expect(beside.match(/<path d="M[^"]*A[^"]*Z" fill="#/g)).toHaveLength(2);
  });

  it("refuse a layout mark repeated in every facet panel", () => {
    const repeated = {
      ...faceted,
      marks: [{ type: "pie", category: "product", facet: "repeat" }],
    } as unknown as ChartSpec;
    // Pies have no facet option, which a spec refuses as it loads.
    expect(() => specToSVG(repeated)).toThrow("marks[0].facet: not a property");
  });
});

describe("text styles", () => {
  it("refuse a style, which text takes in its label", () => {
    const spec = {
      data: { t: { columns: { x: [0, 1], c: ["a", "b"] } } },
      marks: [
        {
          type: "text",
          data: "t",
          x: "x",
          y: "x",
          label: { field: "c" },
          style: { by: { field: "c", map: { a: { stroke: "red" } } } },
        },
      ],
    } as unknown as ChartSpec;
    expect(() => validateSpec(spec)).toThrow(
      expect.objectContaining({ code: "invalid-option", path: "marks[0].style" }),
    );
  });

  it("refuse label places text does not draw", () => {
    const spec = (mark: object) =>
      ({
        data: { t: { columns: { x: [0, 1], y: [1, 2] } } },
        marks: [
          { type: "line", id: "l", data: "t", x: "x", y: "y" },
          { type: "text", ...mark },
        ],
      }) as unknown as ChartSpec;
    const follow = { from: { mark: "l", at: "last" } };
    const placed = { data: "t", x: 0, y: 1 };
    const refused = (path: string, problem: string) =>
      expect.objectContaining({ path, message: `${path}: ${problem}` });
    for (const label of [{ text: "a" }, { field: "y" }, { content: ["y: ", { field: "y" }] }]) {
      // Every way a spec is checked refuses it alike.
      for (const check of [validateSpec, checkSpec, loadSpec])
        expect(() => check(spec({ ...placed, label: { ...label, place: {} } }))).toThrow(
          refused(
            "marks[1].label.place",
            "text at a place is drawn there; drop place, or follow a series with from",
          ),
        );
      for (const [option, value] of [
        ["attachment", "start"],
        ["side", "top"],
      ] as const)
        for (const at of [placed, follow])
          expect(() =>
            validateSpec(spec({ ...at, label: { ...label, place: { [option]: value } } })),
          ).toThrow(
            refused(
              `marks[1].label.place.${option}`,
              `text is drawn at its place, or at from.at on its series; drop ${option}`,
            ),
          );
      const outside = { outside: true, reserve: false, offset: 2 };
      expect(() =>
        validateSpec(spec({ ...follow, label: { ...label, place: outside } })),
      ).not.toThrow();
    }
    expect(() => validateSpec(spec({ ...follow, label: { text: "a", place: null } }))).toThrow(
      expect.objectContaining({ path: "marks[1].label.place" }),
    );
  });
});

describe("views and ordered tables in specs", () => {
  const flights: ChartSpec = {
    data: {
      flights: {
        columns: { distance: [100, 900, 400, 2500, 1200], delay: [-30, 5, 12, 60, -5] },
      },
      brushed: { source: "flights", view: { filter: [">=", ["field", "delay"], -20] } },
    },
    marks: [{ type: "histogram", data: "brushed", x: "distance", bins: { start: 0, step: 500 } }],
  };

  it("draws a view's rows, following its table", () => {
    validateSpec(flights);
    const { tables, views, config } = loadSpec(flights);
    expect([...tables.keys()]).toEqual(["flights"]);
    const view = views.get("brushed")!;
    expect(view.source).toBe(tables.get("flights"));
    expect(Array.from(view.read().indices!)).toEqual([1, 2, 3, 4]);
    const mark = config.marks[0] as unknown as { table: Table; view: unknown };
    expect(mark.table).toBe(tables.get("flights"));
    expect(mark.view).toBe(view);
    const alone = (data: Record<string, unknown>) =>
      specToSVG({ ...flights, data: data as never }).replace(/herceg-svg-\d+/g, "");
    expect(alone(flights.data!)).toBe(
      alone({
        flights: { columns: { distance: [900, 400, 2500, 1200], delay: [5, 12, 60, -5] } },
        brushed: { source: "flights", view: {} },
      }),
    );
  });

  it("sorts a view, and refuses views where tables are needed", () => {
    const sorted: ChartSpec = {
      data: {
        flights: flights.data!.flights!,
        ranked: { source: "flights", view: { sort: [{ field: "delay", order: "descending" }] } },
      },
      marks: [{ type: "line", data: "ranked", x: "distance", y: "delay" }],
    };
    expect(Array.from(loadSpec(sorted).views.get("ranked")!.read().indices!)).toEqual([
      3, 2, 1, 4, 0,
    ]);
    expect(() =>
      loadSpec({ ...sorted, marks: [{ type: "rule", data: "ranked", x: "distance" }] }),
    ).toThrow(
      'marks[0]: data: "ranked" is a view; a rule mark takes a table, so name "flights", or derive one',
    );
    expect(() =>
      loadSpec({
        ...sorted,
        data: {
          ...sorted.data,
          late: { source: "ranked", transform: [{ filter: [">", ["field", "delay"], 0] }] },
        },
      }),
    ).toThrow('data.late.source: "ranked" is a view of "flights"; name "flights"');
    expect(() =>
      loadSpec({ ...sorted, rowSelection: { data: "ranked", channel: "picked" } }),
    ).toThrow('rowSelection.data: "ranked" is a view of "flights"; bind the store of "flights"');
    expect(() =>
      validateSpec({
        ...sorted,
        data: { ...sorted.data, ranked: { source: "flights", view: { sort: [{ order: "up" }] } } },
      } as never),
    ).toThrow(/data\.ranked\.view\.sort\[0\]/);
    expect(() =>
      loadSpec({
        ...sorted,
        data: { ...sorted.data, ranked: { source: "flights", view: { filter: ["+", 1, 2] } } },
      }),
    ).toThrow(/^data\.ranked\.view: A filter needs a true or false expression/);
  });

  it("keeps an ordered table's rows in order, merging late rows into place", () => {
    const spec: ChartSpec = {
      data: {
        observations: {
          columns: { time: { type: "time", values: [3000, 1000, 2000] }, value: [3, 1, 2] },
          orderBy: "time",
          maxRows: 3,
        },
      },
      marks: [{ type: "line", x: "time", y: "value" }],
    };
    validateSpec(spec);
    const observations = loadSpec(spec).tables.get("observations")!;
    expect(Array.from(observations.numbers("time"))).toEqual([1000, 2000, 3000]);
    observations.append({ time: [1500, 4000], value: [1.5, 4] });
    expect(Array.from(observations.numbers("time"))).toEqual([2000, 3000, 4000]);
    expect(() =>
      validateSpec({
        ...spec,
        data: { observations: { ...spec.data!.observations!, orderBy: "when" } },
      }),
    ).toThrow(/data\.observations\.orderBy/);
    expect(() =>
      validateSpec({
        ...spec,
        data: { observations: { ...spec.data!.observations!, maxRows: 0 } },
      }),
    ).toThrow(/data\.observations\.maxRows/);
    // A matrix's rows are its cells: neither ordered nor windowed.
    const field = {
      columns: { x: [0, 1], y: [0, 1], z: [1, 2, 3, 4] },
      matrix: { x: "x", y: "y" },
    };
    for (const [option, value] of [
      ["orderBy", "x"],
      ["maxRows", 2],
    ] as const)
      expect(() =>
        loadSpec({
          data: { field: { ...field, [option]: value } },
          marks: [{ type: "heatmap", data: "field", x: "x", y: "y", color: "z" }],
        } as never),
      ).toThrow(`data.field.${option}: a matrix's rows are its cells; drop ${option}`);
    // Ordinary tables keep at most maxRows too.
    const plain = loadSpec({
      data: { t: { columns: { x: [1, 2, 3] }, maxRows: 2 } },
      marks: [{ type: "line", x: "x", y: "x" }],
    }).tables.get("t")!;
    expect(Array.from(plain.numbers("x"))).toEqual([2, 3]);
  });
});
