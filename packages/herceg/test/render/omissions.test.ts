// `omissions(options)`: what a chart's marks leave out, from its options
// alone, before it mounts or exports. Every report the omission tests read
// is compared with it (helpers/omission-parity.ts); these check the call,
// and that it writes no SVG (which that comparison does, so it is not
// installed here).
import { describe, expect, it, vi } from "vitest";
import { sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { contributorsOf } from "../../src/data/contributor-records.ts";
import { relationTo } from "../../src/data/contributors.ts";
import { col } from "../../src/data/expr.ts";
import { groupRows } from "../../src/data/groups.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectWhere } from "../../src/data/selection.ts";
import { type Table, table } from "../../src/data/table.ts";
import { specToSVG } from "../../src/from-spec.ts";
import { bar } from "../../src/marks/bar.ts";
import { custom } from "../../src/marks/custom.ts";
import { point } from "../../src/marks/point.ts";
import { facet } from "../../src/model/facet.ts";
import { lineage } from "../../src/model/lineage-kit.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { omissions } from "../../src/render/omissions.ts";
import { renderToSVG } from "../../src/render/static.ts";
import * as svg from "../../src/render/svg.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { contractTest } from "../helpers/contracts.ts";

vi.mock("../../src/render/svg.ts", async (original) => {
  const actual = await original<typeof import("../../src/render/svg.ts")>();
  return { ...actual, renderSvg: vi.fn(actual.renderSvg) };
});

const sales = () =>
  table({ region: category(["north", null, "south", null]), sales: [3, 4, Number.NaN, null] });

describe("omissions", () => {
  contractTest(
    "export.report.before-drawing",
    () => {
      const options = { marks: [bar(sales(), { id: "sales", x: "region", y: "sales" })] };
      vi.mocked(svg.renderSvg).mockClear();
      const report = omissions(options);
      expect(svg.renderSvg).not.toHaveBeenCalled();
      // Each row counts once, at the first test it fails: its place, then its value.
      expect(report).toEqual({
        revision: 0,
        marks: [
          {
            mark: "sales",
            omissions: [
              { reason: "missing-category", unit: "row", count: 2, field: "region" },
              { reason: "missing-value", unit: "row", count: 1, field: "sales" },
            ],
          },
        ],
      });
      // The counts stay the same. The tiny chart also omits its left axis.
      for (const [width, height] of [
        [60, 40],
        [300, 200],
        [2000, 1200],
      ] as const) {
        const sized = { ...options, width, height };
        const expected = width === 60 ? { ...report, omittedAxes: ["left"] } : report;
        expect(omissions(sized)).toEqual(expected);
        expect(renderToSVG(sized, { report: true }).reports).toEqual([expected]);
      }
      expect(svg.renderSvg).toHaveBeenCalledTimes(3);
    },
    "is the report an export returns, revision 0, without writing the export",
  );

  it("lists every mark in order: empty, hidden, and one counting nothing", () => {
    const t = sales();
    const report = omissions({
      marks: [
        bar(table({ region: category([]), sales: [] as number[] }), { x: "region", y: "sales" }),
        bar(t, { id: "hidden", x: "region", y: "sales" }),
        custom(t, { x: "region", y: "sales", draw: () => {} }),
      ],
      visibility: { hidden: ['{"mark":"hidden"}'] },
    });
    expect(report.marks).toEqual([
      { mark: 0, omissions: [] },
      { mark: "hidden", omissions: [] },
      { mark: 2, omissions: [], unreported: true },
    ]);
  });

  it("lays out at the options' size, else 640 x 320, and refuses what is no size", () => {
    // Twelve panels in a column do not fit the nominal size; the chart's own height takes them.
    const options = {
      facet: facet("g", { columns: 1 }),
      marks: [
        point(table({ g: category("abcdefghijkl".split("")), v: new Float64Array(12) }), {
          x: "v",
          y: "v",
        }),
      ],
    };
    expect(() => omissions(options)).toThrow(
      "12 panels in 12 rows of 1 do not fit a 640×320 chart",
    );
    expect(omissions({ ...options, height: 2400 }).marks).toEqual([{ mark: 0, omissions: [] }]);
    expect(() => omissions({ ...options, width: -1 })).toThrow(
      "omissions width: expected the chart's size in CSS pixels; received -1",
    );
  });

  it("ignores a brush's selection and fonts, which change nothing counted", () => {
    const marks = [point(sales(), { x: "sales", y: "sales" })];
    const report = omissions({ marks });
    expect(
      omissions({ marks, selection: { kind: "brush", x: [0, 1], y: null, lasso: null } }),
    ).toEqual(report);
    expect(omissions({ marks, fonts: "none" as never })).toEqual(report);
  });

  it("refuses what the options do not take, as exports do", () => {
    const marks = [point(sales(), { x: "sales", y: "sales" })];
    expect(() => omissions({ marks, colour: "red" } as never)).toThrow(/^omissions colour:/);
  });

  it("lets go of what a bound store's highlighting holds for it, as SVG export does", () => {
    const source = table(
      { region: ["a", "b", "a", "b"], v: [1, 2, 3, 4] },
      { name: "sales", maxRows: 4 },
    ) as unknown as Table;
    const store = selectionStore(source);
    store.set("c", selectWhere(col("v").le(2)));
    const groups = groupRows(rowView(source), { by: ["region"], ops: { s: sum("v") } });
    const target = groups.table as unknown as Table;
    const record = contributorsOf(target)!;
    const relation = relationTo(target, source)!;
    const options = {
      marks: [bar(target, { x: "region", y: "s" })],
      rowSelection: rowSelection({ store, channel: "c", lineage }),
    };
    // Coverage of the groups' relation keeps a log of rows they drop while held.
    for (const read of [
      () => omissions(options),
      () => renderToSVG({ ...options, width: 300, height: 200 }),
    ]) {
      read();
      expect(record.kind === "links" && record.log).toBe(null);
      expect(relation.byteLength).toBe(0);
    }
  });

  it("reads a loaded spec's options, as its export does", () => {
    const spec: ChartSpec = {
      version: 1,
      data: { t: { columns: { g: ["A", null, "B"], v: [1, 2, null] } } },
      marks: [{ type: "bar", data: "t", x: "g", y: "v" }],
    };
    const report = omissions(loadSpec(spec).config);
    expect(report.marks).toEqual([
      {
        mark: 0,
        omissions: [
          { reason: "missing-category", unit: "row", count: 1, field: "g" },
          { reason: "missing-value", unit: "row", count: 1, field: "v" },
        ],
      },
    ]);
    expect(specToSVG(spec, [], { report: true }).reports).toEqual([report]);
  });
});
