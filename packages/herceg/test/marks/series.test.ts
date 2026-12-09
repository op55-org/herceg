import { describe, expect, it, vi } from "vitest";
import { category } from "../../src/data/column.ts";
import { orderedTable } from "../../src/data/ordered.ts";
import { type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import type { RangeIndex } from "../../src/lod/minmax-index.ts";
import { RowsIndex } from "../../src/lod/rows-index.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { point } from "../../src/marks/point.ts";
import { isSortedSubset, rowsByCode, type Series, yExtent } from "../../src/marks/series.ts";
import { SplitRows } from "../../src/marks/split.ts";
import { ChartModel } from "../../src/model/model.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import { xScale, yScale } from "../helpers/scales.ts";

function series(x: number[], y: number[], options: Partial<Series> = {}): Series {
  const values = Float64Array.from(y);
  return {
    key: "s",
    label: "s",
    color: "#000",
    x: Float64Array.from(x),
    y: values,
    y0: undefined,
    values,
    range: false,
    rows: undefined,
    length: x.length,
    sorted: true,
    ...options,
  };
}

describe("yExtent", () => {
  it("ignores missing and infinite values in a whole sorted column", () => {
    const s = series([0, 1, 2, 3, 4], [5, Number.NaN, Number.POSITIVE_INFINITY, -2, 7]);
    expect(yExtent(s, 0, 4)).toEqual([-2, 7]);
  });

  it("covers points inside the range and where segments cross its edges", () => {
    const s = series([0, 10, 20, 30], [0, 100, 0, 100]);
    // Inside [5, 15] only x = 10; the edges cut the segments at y = 50.
    expect(yExtent(s, 5, 15)).toEqual([50, 100]);
    expect(yExtent(s, 15, 5)).toEqual([50, 100]);
  });

  it("only counts positive values on log scales", () => {
    const s = series([0, 1, 2], [-1, 0, 10]);
    expect(yExtent(s, 0, 2, s.y, true)).toEqual([10, 10]);
  });

  it("tests x for unsorted series and row subsets", () => {
    const unsorted = series([3, 0, 2, 9], [1, 50, 2, 99], { sorted: false });
    expect(yExtent(unsorted, 0, 3)).toEqual([1, 50]);
    const subset = series([0, 1, 2, 3], [9, 1, 8, 2], {
      rows: Uint32Array.from([1, 3]),
      length: 2,
    });
    expect(yExtent(subset, 0, 3)).toEqual([1, 2]);
  });

  it("reads a long-format series' extremes from its rows' index, as scanning them finds them", () => {
    let seed = 5;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    // Minutes from a Monday, two weeks of them; every other row or so is the series'.
    const start = Date.UTC(2025, 2, 3);
    const n = 20_160;
    const x = Float64Array.from({ length: n }, (_, i) => start + i * 60_000);
    const values = Float64Array.from({ length: n }, (_, i) =>
      random() < 0.002 ? Number.NaN : Math.round(Math.sin(i / 700) * 50 + random() * 20),
    );
    const rows = Uint32Array.from(Array.from(x.keys()).filter(() => random() < 0.55));
    const s = series([], [], { x, y: values, values, rows, length: rows.length });
    const summaries = new RowsIndex();
    summaries.update(values, rows, 0, rows.length);
    const index: RangeIndex = {
      length: rows.length,
      gapShare: summaries.gapShare,
      query: (_values, from, to, out) => summaries.query(values, rows, from, to, out),
    };
    const weekends = timeBreaks([{ weekdays: ["sat", "sun"] }]).calendar("UTC");
    for (let q = 0; q < 300; q++) {
      const a = x[0]! + random() * (x[n - 1]! - x[0]!) * 1.1;
      const b = a + random() * random() * (x[n - 1]! - x[0]!);
      const curved = q % 2 === 0;
      const breaks = q % 3 === 0 ? weekends : undefined;
      expect(yExtent(s, a, b, values, false, index, curved, breaks)).toEqual(
        yExtent(s, a, b, values, false, undefined, curved, breaks),
      );
    }
  });
});

describe("row groups", () => {
  /**
   * What grouping the table from scratch gives, in dictionary order; with
   * `keep`, rows missing a category last, as the group of null.
   */
  function regrouped(t: ReturnType<typeof stream>, keep = false) {
    const { codes, dictionary } = t.categories("kind");
    const groups = rowsByCode(codes, dictionary.length, undefined, keep);
    const x = t.numbers("x");
    return groups.flatMap((rows, code) =>
      rows.length === 0
        ? []
        : [
            {
              name: dictionary[code] ?? null,
              rows: Array.from(rows),
              sorted: isSortedSubset(x, rows),
            },
          ],
    );
  }
  const stream = (maxRows: number) =>
    table({ x: new Float64Array(0), kind: category([]) }, { maxRows });
  const seen = (groups: SplitRows) =>
    groups.groups().map(({ name, rows, sorted }) => ({ name, rows: Array.from(rows), sorted }));

  it("stay what grouping again gives through appends, rolling drops, and renumbered codes", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const t = stream(300);
    const groups = new SplitRows(t as unknown as Table, "kind", "x");
    let x = 0;
    for (let tick = 0; tick < 200; tick++) {
      const count = 1 + Math.floor(random() * 40);
      // Categories drift, so the window's dictionary is compacted and codes renumbered.
      const base = Math.floor(tick / 20);
      t.append({
        x: Float64Array.from({ length: count }, () => {
          x += random() < 0.05 ? -3 : 1;
          return x;
        }),
        kind: Array.from({ length: count }, () =>
          random() < 0.05 ? (null as unknown as string) : `k${base + Math.floor(random() * 4)}`,
        ),
      });
      expect(seen(groups)).toEqual(regrouped(t));
    }
  });

  it("keep rows missing a category as a group of their own, which leaves and returns with the window", () => {
    let seed = 11;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const t = stream(60);
    const groups = new SplitRows(t as unknown as Table, "kind", "x", true);
    let x = 0;
    let missing = 0;
    for (let tick = 0; tick < 200; tick++) {
      const count = 1 + Math.floor(random() * 12);
      // Stretches without missing categories let the window empty their group.
      const lacking = Math.floor(tick / 15) % 2 === 0 ? 0.3 : 0;
      const kinds = Array.from({ length: count }, () =>
        random() < lacking
          ? (null as unknown as string)
          : `k${Math.floor(tick / 30) + Math.floor(random() * 3)}`,
      );
      missing += kinds.filter((kind) => kind === null).length;
      t.append({ x: Float64Array.from({ length: count }, () => ++x), kind: kinds });
      const seenNow = seen(groups);
      expect(seenNow).toEqual(regrouped(t, true));
      // The missing group is last, where it has rows.
      expect(seenNow.findIndex(({ name }) => name === null)).toBeOneOf([-1, seenNow.length - 1]);
    }
    expect(missing).toBeGreaterThan(0);
    // Without `keep`, rows missing a category are in no group, as before.
    const plain = new SplitRows(t as unknown as Table, "kind", "x");
    expect(seen(plain)).toEqual(regrouped(t));
  });

  it("count the rows each group lost, and keep one key while it follows the table", () => {
    const t = stream(4);
    const groups = new SplitRows(t as unknown as Table, "kind", "x");
    t.append({ x: Float64Array.of(1, 2, 3, 4), kind: ["a", "b", "a", "b"] });
    const [a] = groups.groups();
    t.append({ x: Float64Array.of(5, 6), kind: ["a", "b"] });
    const [after] = groups.groups();
    // The window dropped x 1 and 2: "a" lost one row and kept x 3, now first, then x 5.
    expect(after!.name).toBe("a");
    expect(after!.stream.dropped).toBe(1);
    expect(after!.stream.key).toBe(a!.stream.key);
    expect(Array.from(after!.rows)).toEqual([0, 2]);
    // A group the window empties starts over, with a key of its own.
    t.append({ x: Float64Array.of(7, 8, 9, 10), kind: ["b", "b", "b", "a"] });
    const again = groups.groups().find(({ name }) => name === "a")!;
    expect([again.stream.dropped, again.stream.key === a!.stream.key]).toEqual([0, false]);
    // A change to values in place groups the table again.
    t.replace(0, { kind: ["b"] });
    expect(seen(groups)).toEqual(regrouped(t));
    expect(groups.groups().every(({ stream }) => stream.dropped === 0)).toBe(true);
  });

  it("leave rows given out unchanged, for scenes and charts that still read them", () => {
    const t = stream(6);
    const groups = new SplitRows(t as unknown as Table, "kind", "x");
    t.append({ x: Float64Array.of(1, 2, 3, 4, 5, 6), kind: ["a", "b", "a", "b", "a", "b"] });
    const given = groups.groups().map(({ rows }) => [rows, Array.from(rows)] as const);
    // Drops rebase the rest, and appends past a buffer's end grow it.
    t.append({ x: Float64Array.of(7, 8, 9), kind: ["a", "a", "a"] });
    groups.groups();
    t.append({ x: Float64Array.from({ length: 40 }, (_, i) => 10 + i), kind: Array(40).fill("a") });
    groups.groups();
    for (const [rows, copy] of given) expect(Array.from(rows)).toEqual(copy);
  });

  it("keep what a chart showed while another chart sharing the mark moves on", async () => {
    const t = stream(4);
    t.append({ x: Float64Array.of(1, 2, 3, 4), kind: ["a", "b", "a", "b"] });
    const mark = point(t as unknown as Table, { x: "x", y: "x", series: "kind" } as never);
    const chart = () => {
      const model = new ChartModel({ marks: [mark], locale: "en-US" });
      model.setSize(400, 300, 1);
      return model;
    };
    const [a, b] = [chart(), chart()];
    a.scene(estimateText);
    // The grouping that follows the table loads after the first scene.
    await vi.dynamicImportSettled();
    t.append({ x: Float64Array.of(5), kind: ["a"] });
    b.scene(estimateText);
    const at = (model: ChartModel) => {
      const x = xScale(model)!.map(3);
      const y = yScale(model)!.map(3);
      const point = model.inspect(x, y, "nearest")?.points[0];
      return point && [point.label, point.value];
    };
    const before = at(b);
    expect(before).toEqual(["a", 3]);
    // Chart a draws the next version: b's scene still reads its own rows.
    t.append({ x: Float64Array.of(6), kind: ["b"] });
    a.scene(estimateText);
    expect(at(b)).toEqual(before);
  });

  it("group rows without an x, or with a category x, as they stream", async () => {
    const t = table(
      { v: new Float64Array(0), kind: category([]), at: category([]) },
      { maxRows: 6 },
    );
    const add = (count: number) =>
      t.append({
        v: Float64Array.from({ length: count }, (_, i) => i),
        kind: Array.from({ length: count }, (_, i) => (i % 2 ? "a" : "b")),
        at: Array.from({ length: count }, (_, i) => `c${i}`),
      });
    add(4);
    for (const x of [undefined, "at"]) {
      const groups = new SplitRows(t as unknown as Table, "kind", x);
      add(3);
      const { codes, dictionary } = t.categories("kind");
      const expected = rowsByCode(codes, dictionary.length).map((rows, code) => [
        dictionary[code],
        Array.from(rows),
        false,
      ]);
      expect(
        groups.groups().map(({ name, rows, sorted }) => [name, Array.from(rows), sorted]),
      ).toEqual(expected.filter(([, rows]) => (rows as number[]).length > 0));
    }
    // A grouped histogram keeps drawing once the grouping that follows the table loads.
    const counts = histogram(t as unknown as Table, { x: "v", series: "kind" } as never);
    const model = new ChartModel({ marks: [counts], locale: "en-US" });
    model.setSize(400, 300, 1);
    model.scene(estimateText);
    await vi.dynamicImportSettled();
    add(5);
    expect(() => model.scene(estimateText)).not.toThrow();
  });

  it("give back room as a window shrinks a group", () => {
    const t = stream(100_000);
    const groups = new SplitRows(t as unknown as Table, "kind", "x");
    t.append({
      x: Float64Array.from({ length: 100_000 }, (_, i) => i),
      kind: Array(100_000).fill("a"),
    });
    groups.groups();
    t.dropFirst(99_990);
    const [a] = groups.groups();
    expect(a!.rows.length).toBe(10);
    expect(a!.rows.buffer.byteLength).toBeLessThanOrEqual(64 * 4);
  });

  it("keep groups and their keys when a window renumbers the field's codes", () => {
    const t = stream(10);
    const groups = new SplitRows(t as unknown as Table, "kind", "x");
    // A name ahead of "kept" in the dictionary, which the window drops.
    t.append({ x: Float64Array.of(0, 0.5), kind: ["early", "kept"] });
    const first = groups.groups().find(({ name }) => name === "kept")!;
    const codeBefore = t.categories("kind").codes[1];
    // Many names come and go; past twice the rows plus 64, the dictionary is compacted.
    let x = 1;
    for (let tick = 0; tick < 30; tick++) {
      t.append({
        x: Float64Array.from({ length: 9 }, () => x++),
        // "kept" ends each batch, so the window always holds one.
        kind: Array.from({ length: 9 }, (_, i) => (i === 8 ? "kept" : `gone ${tick} ${i}`)),
      });
      groups.groups();
    }
    const { codes, dictionary } = t.categories("kind");
    const kept = groups.groups().find(({ name }) => name === "kept")!;
    expect(dictionary.length).toBeLessThan(30 * 9);
    expect(codes[kept.rows[0]!]).not.toBe(codeBefore);
    expect(kept.stream.key).toBe(first.stream.key);
    expect(seen(groups)).toEqual(regrouped(t));
    // Every "kept" row but those still in the window has left.
    expect(kept.stream.dropped + kept.rows.length).toBe(31);
  });

  it("file late rows of an ordered table again from the first that moved", () => {
    let seed = 11;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const t = orderedTable(
      { x: new Float64Array(0), kind: category([]) },
      { orderBy: "x", maxRows: 400 },
    );
    const groups = new SplitRows(t as unknown as Table, "kind", "x");
    let x = 0;
    for (let tick = 0; tick < 150; tick++) {
      const count = 1 + Math.floor(random() * 20);
      t.append({
        // Some rows arrive up to 30 late; one in fifty, earlier than any kept.
        x: Float64Array.from({ length: count }, () =>
          random() < 0.02 ? x - 1000 : random() < 0.2 ? x - random() * 30 : ++x,
        ),
        kind: Array.from({ length: count }, () => `k${Math.floor(random() * 5)}`),
      });
      expect(seen(groups)).toEqual(
        regrouped(t as unknown as Table<{ x: "number"; kind: "category" }>),
      );
      // Each group's index answers as a scan over its rows does.
      for (const { rows, stream } of groups.groups()) {
        const index = stream.minMaxIndex("x");
        const out = index.query(t.numbers("x"), 0, rows.length, { low: -1, high: -1, gap: false });
        const values = Array.from(rows, (row) => t.numbers("x")[row]!);
        expect([values[out.low], values[out.high]]).toEqual([
          Math.min(...values),
          Math.max(...values),
        ]);
      }
    }
  });

  it("keep the key of a group late rows leave alone", () => {
    const t = orderedTable({ x: [1, 2, 3, 4], kind: ["a", "a", "b", "b"] }, { orderBy: "x" });
    const groups = new SplitRows(t as unknown as Table, "kind", "x");
    const [a, b] = groups.groups();
    t.append({ x: [3.5], kind: ["b"] });
    const [a2, b2] = groups.groups();
    expect(a2!.stream.key).toBe(a!.stream.key);
    expect(b2!.stream.key).not.toBe(b!.stream.key);
    expect(Array.from(b2!.rows)).toEqual([2, 3, 4]);
    // Rows given out before stay as they were.
    expect(Array.from(b!.rows)).toEqual([2, 3]);
  });

  it("file rows again from a series changed before a merge in the same transaction", () => {
    const t = orderedTable(
      { x: [1, 2, 3, 4, 5], kind: ["a", "a", "b", "b", "b"] },
      { orderBy: "x" },
    );
    const groups = new SplitRows(t as unknown as Table, "kind", "x");
    groups.groups();
    t.transaction(() => {
      t.replace(0, { kind: ["b"] });
      t.append({ x: [3.5], kind: ["a"] });
    });
    expect(seen(groups)).toEqual(
      regrouped(t as unknown as Table<{ x: "number"; kind: "category" }>),
    );
  });

  it("count a missing x as not ascending, as regrouping does", () => {
    const t = stream(2);
    const groups = new SplitRows(t as unknown as Table, "kind", "x");
    t.append({ x: Float64Array.of(Number.NaN), kind: ["a"] });
    expect(groups.groups()[0]!.sorted).toBe(false);
    t.append({ x: Float64Array.of(3, Number.NaN), kind: ["b", "a"] });
    expect(seen(groups)).toEqual(regrouped(t));
  });

  it("tell when x stops ascending in a group, and when the inversion leaves the window", () => {
    const t = stream(3);
    const groups = new SplitRows(t as unknown as Table, "kind", "x");
    t.append({ x: Float64Array.of(5, 1, 2), kind: ["a", "a", "a"] });
    expect(groups.groups()[0]!.sorted).toBe(false);
    t.append({ x: Float64Array.of(3), kind: ["a"] });
    expect(groups.groups()[0]!.sorted).toBe(true);
  });
});
