// Box plots, boxen marks, and violins keep their rows in order of value as
// a table streams; they draw what a chart reading every row again draws.
import { afterEach, expect, it, vi } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { replaceMarks } from "../../src/marks/replace.ts";
import { ValueOrder } from "../../src/marks/value-order.ts";
import { violin } from "../../src/marks/violin.ts";
import { ChartModel } from "../../src/model/model.ts";
import { seeded } from "../helpers/random.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

it.each([
  ["boxplot", boxplot],
  ["boxen", boxen],
  ["violin", violin],
])("%s: streams draw as their rows read again", (_name, mark) => {
  const next = seeded(3);
  // Values tie, some are missing, and so are some categories; one's are all zero, of either sign.
  const rows = (count: number) => {
    const each = <T>(make: () => T) => Array.from({ length: count }, make);
    const c = each(() => (next() < 0.05 ? null : `c${Math.floor(next() * 3)}`));
    const value = (k: number) =>
      c[k] === "c1" ? (next() < 0.5 ? 0 : -0) : Math.round((next() + next()) * 200) / 7;
    return {
      c,
      s: each(() => (next() < 0.05 ? null : next() < 0.5 ? "a" : "b")),
      v: c.map((_, k) => (next() < 0.05 ? Number.NaN : value(k))),
    };
  };
  const first = rows(9000);
  const data = table({ ...first, c: category(first.c), s: category(first.s) });
  const marks = (fillOpacity: number) =>
    [mark(data, { x: "c", y: "v", series: "s", fillOpacity })] as unknown as ChartMark[];
  const chart = () => {
    const model = new ChartModel({ marks: marks(0.5) });
    model.setSize(400, 300, 1);
    return model;
  };
  const drawn = (model: ChartModel) => {
    const { panels } = model.scene(estimateText);
    const medians = model.series().map((s) => Array.from(s.values));
    expect(medians.flat().some((median) => Object.is(median, -0))).toBe(false);
    return [panels[0]!.marks.map(({ draw: _, ...rest }) => rest), medians, model.omissions()];
  };
  // Another chart is refused the places of new rows, so it reads every row again.
  const [streaming, reading] = [chart(), chart()];
  const own = ValueOrder.prototype.insert;
  let keep = true;
  let kept = 0;
  vi.spyOn(ValueOrder.prototype, "insert").mockImplementation(function (this: ValueOrder, ...rest) {
    const inserted = keep && own.apply(this, rest);
    if (inserted) kept++;
    // It holds no room for rows long gone.
    expect(this.rows.length).toBeLessThanOrEqual(2 * data.length);
    return inserted;
  });
  const changes = [
    () => data.append(rows(1)),
    () => data.append(rows(1)),
    () => data.append(rows(40)),
    // Drawn otherwise, by marks that go on with what those before them kept.
    () => {
      for (const model of [streaming, reading])
        model.update({ marks: replaceMarks(marks(0.75), model.config.marks) });
      data.append(rows(2));
    },
    () => data.dropFirst(90),
    () => data.append(rows(3)),
    // Read inside a transaction, which goes on to change a value read.
    () =>
      data.transaction(() => {
        data.set("v", 7, 30);
        drawn(streaming);
        data.set("v", 7, 1000);
      }),
    () => data.append(rows(1)),
    () => data.append({ c: ["new"], s: ["new"], v: [4] }),
    () => data.append(rows(2)),
    () => data.append(rows(2)),
    () => data.dropFirst(4700),
    () => data.append(rows(2)),
    () => data.append(rows(2)),
  ];
  for (const [i, change] of [() => {}, ...changes].entries()) {
    keep = true;
    change();
    const seen = drawn(streaming);
    keep = false;
    expect(seen, `change ${i}`).toEqual(drawn(reading));
  }
  // All but those that read every row: the first, changed values, a new group, and most rows gone.
  expect(kept).toBe(7);
});
