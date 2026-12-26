// Min/max indexes of long-format series: lines and areas split by a series
// field draw, through their groups' indexes and the reduction through rows,
// exactly what the same series as whole columns draw.
import { afterEach, describe, expect, it, vi } from "vitest";
import { category } from "../../src/data/column.ts";
import { type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { RowsIndex } from "../../src/lod/rows-index.ts";
import { area } from "../../src/marks/area.ts";
import { line } from "../../src/marks/line.ts";
import { facet } from "../../src/model/facet.ts";
import { ChartModel } from "../../src/model/model.ts";
import type { AreaGeometry, LineGeometry } from "../../src/scene/scene.ts";
import { seeded } from "../helpers/random.ts";
import { xScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

const NAMES = ["a", "b", "c"];

/** Rows of three interleaved series, the first twice as likely; x ascends. */
function rows(from: number, count: number, next: () => number) {
  const x = Float64Array.from({ length: count }, (_, i) => from + i);
  return {
    x,
    // Values in quarters, so some tie, and an occasional gap.
    y: Float64Array.from(x, (v) =>
      next() < 0.0005 ? Number.NaN : Math.round((Math.sin(v / 5000) * 40 + next() * 9) * 4) / 4,
    ),
    kind: Array.from({ length: count }, () => NAMES[Math.max(0, Math.floor(next() * 4) - 1)]!),
  };
}

type Kind = "line" | "area";

function chart(data: Table, kind: Kind, width: number) {
  const options = { x: "x", y: "y", series: "kind" } as never;
  // No axes: labels would size the margins, which a streaming chart keeps.
  const model = new ChartModel({
    marks: [kind === "line" ? line(data, options) : area(data, options)],
    x: { show: false },
    y: { show: false },
    locale: "en-US",
  });
  model.setSize(width, 300, 1);
  return model;
}

/**
 * Each series' name, y extent in view, and path, by name (the order of
 * series follows the field's dictionary, which differs in a copy).
 */
function drawn(model: ChartModel) {
  const scene = model.scene(estimateText);
  const [x0, x1] = xScale(model)!.domain;
  const paths = scene.panels[0]!.marks.map((geometry) => {
    const path =
      geometry.kind === "line" ? (geometry as LineGeometry).path : (geometry as AreaGeometry).upper;
    const series = model.series().find((s) => s.key === geometry.key)!;
    return [
      series.label,
      model.markOf(series)!.yExtent([series], x0, x1, false),
      [...path.starts],
      Array.from(path.coords.subarray(0, path.count * 2)),
    ] as const;
  });
  return paths.sort(([a], [b]) => (a < b ? -1 : 1));
}

/** Copies each series into whole columns, in source row order, for the reference. */
function columns(data: Table) {
  const { codes, dictionary } = data.categories("kind");
  const x = data.numbers("x");
  const y = data.numbers("y");
  const counts = new Uint32Array(dictionary.length);
  for (const code of codes) counts[code]!++;
  const groups = dictionary.map((name, code) => ({
    name,
    x: new Float64Array(counts[code]!),
    y: new Float64Array(counts[code]!),
  }));
  counts.fill(0);
  for (let row = 0; row < codes.length; row++) {
    const code = codes[row]!;
    const group = groups[code]!;
    const at = counts[code]!++;
    group.x[at] = x[row]!;
    group.y[at] = y[row]!;
  }
  return groups
    .filter((group) => group.x.length > 0)
    .map(({ name, x, y }) => ({ name, data: table({ x, y }) }));
}

/**
 * What a chart of the same series as whole columns draws on its first
 * scene: fresh marks and a fresh model, which read no index and no rows.
 */
function reference(
  groups: ReturnType<typeof columns>,
  kind: Kind,
  width: number,
  viewport: [number, number] | null,
) {
  const marks = groups.map(({ name, data }) => {
    const options = { x: "x", y: "y", label: name } as const;
    return kind === "line" ? line(data, options) : area(data, options);
  });
  const model = new ChartModel({
    marks,
    x: { show: false },
    y: { show: false },
    locale: "en-US",
  });
  model.setSize(width, 300, 1);
  setViewport(model, viewport);
  return drawn(model);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("long-format indexes", () => {
  for (const kind of ["line", "area"] as const) {
    it(`let ${kind}s draw what whole columns draw, through zooms, streams, and changes`, async () => {
      const next = seeded(kind === "line" ? 3 : 5);
      const n = 300_000;
      const data = table(
        { x: new Float64Array(0), y: new Float64Array(0), kind: category([]) },
        { maxRows: n },
      );
      data.append(rows(0, n, next));
      // About 100,000 rows a series over 300 or 40 pixel columns: dense
      // enough for index queries, of blocks of every size.
      const widths = [300, 40];
      const models = widths.map((width) => chart(data as unknown as Table, kind, width));
      for (const model of models) model.scene(estimateText);
      await vi.dynamicImportSettled();
      const queries = vi.spyOn(RowsIndex.prototype, "query");
      let viewport: [number, number] | null = null;
      let end = n;
      let groups: ReturnType<typeof columns> | undefined;
      const expectReference = () => {
        // Test mutations invalidate these copies independently of the table's version counter.
        groups ??= columns(data as unknown as Table);
        const expected = groups;
        models.forEach((model, i) => {
          const width = widths[i]!;
          expect(drawn(model)).toEqual(reference(expected, kind, width, viewport));
        });
      };
      const append = (count: number) => {
        data.append(rows(end, count, next));
        end += count;
        groups = undefined;
      };
      expectReference();
      expectReference();
      for (const view of [[100_000, 200_000], [150_000, 150_500], null] as const) {
        viewport = view && [view[0], view[1]];
        for (const model of models) setViewport(model, viewport);
        expectReference();
      }
      // Appends past the window drop rows from the front of every series.
      for (const count of [1, 63, 64, 65, 5_000, 70_000]) {
        append(count);
        expectReference();
      }
      expect(queries.mock.calls.length).toBeGreaterThan(300);
      // A change in place groups the rows again, with new indexes.
      data.set("y", 10, -100);
      groups = undefined;
      expectReference();
      append(1_000);
      expectReference();
      data.reset(rows(0, 200_000, next) as never);
      groups = undefined;
      end = 200_000;
      expectReference();
      append(2_000);
      expectReference();
    });
  }

  it("leave facet panels, which hold some of each series' rows, drawing those alone", async () => {
    const next = seeded(17);
    const data = table({
      ...rows(0, 60_000, next),
      side: Array.from({ length: 60_000 }, () => (next() < 0.5 ? "l" : "r")),
    });
    const model = new ChartModel({
      marks: [line(data as unknown as Table, { x: "x", y: "y", series: "kind" } as never)],
      facet: facet("side"),
      locale: "en-US",
    });
    // Narrow enough for the indexes to be read.
    model.setSize(160, 300, 1);
    const paths = () =>
      model
        .scene(estimateText)
        .panels.map(({ marks }) =>
          (marks as LineGeometry[]).map(({ path }) =>
            Array.from(path.coords.subarray(0, path.count * 2)),
          ),
        );
    // The first drawing reads every row, as the indexes have not loaded.
    const first = paths();
    expect(first).toHaveLength(2);
    await vi.dynamicImportSettled();
    setViewport(model, [0, 30_000]);
    expect(paths()).not.toEqual(first);
    setViewport(model, null);
    expect(paths()).toEqual(first);
  });
});
