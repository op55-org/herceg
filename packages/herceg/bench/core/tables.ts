// Tables: appends to a live table, and derived tables over a million rows.

import { count, mean, median } from "../../src/data/aggregations.ts";
import { time } from "../../src/data/column.ts";
import { derive } from "../../src/data/derive.ts";
import { col } from "../../src/data/expr.ts";
import { table } from "../../src/data/table.ts";
import { measure, millionPoints, N } from "./shared.ts";

export async function run(): Promise<void> {
  const { x, y } = millionPoints();
  const columns: Record<string, Float64Array> = { t: new Float64Array(3000) };
  for (let s = 0; s < 15; s++) columns[`s${s}`] = new Float64Array(3000);
  const live = table(columns, { maxRows: 3000 });
  const row: Record<string, number> = { t: 0 };
  for (let s = 0; s < 15; s++) row[`s${s}`] = 1;
  measure(
    "table: appendRow, 16 fields, 3,000-row window",
    () => {
      row.t = (row.t ?? 0) + 1;
      live.appendRow(row as never);
    },
    { repeat: 1000 },
  );
  const batch: Record<string, Float64Array> = { t: new Float64Array(100) };
  for (let s = 0; s < 15; s++) batch[`s${s}`] = new Float64Array(100);
  measure(
    "table: append 100 rows, 16 fields, 3,000-row window",
    () => live.append(batch as never),
    {
      repeat: 100,
    },
  );
  const rolling = table({ y }, { maxRows: N });
  let at = 0;
  measure(
    "table: append a row to a 1M window, reading its extent",
    () => {
      rolling.append({ y: y.subarray(at, ++at) });
      rolling.extent("y");
    },
    { repeat: 10 },
  );
  const wide: Record<string, Float64Array> = {};
  for (let s = 0; s < 1000; s++) wide[`s${s}`] = new Float64Array(3000);
  const broad = table(wide, { maxRows: 3000 });
  const tick = Object.fromEntries(Object.keys(wide).map((field) => [field, new Float64Array(1)]));
  measure("table: append a row of typed arrays, 1,000 fields", () => broad.append(tick));

  // Plain arrays, as JSON gives them: every other case reads typed arrays.
  const plain = { t: Array.from(x), v: Array.from(y, (v, i) => (i % 100 === 0 ? null : v)) };
  const dates = plain.t.map((t) => new Date(t));
  const once = { warmup: 3, samples: 10 };
  measure(
    "table: 1M times and numbers with nulls, plain arrays",
    () => {
      table({ t: time(plain.t), v: plain.v });
    },
    once,
  );
  measure(
    "table: 1M Dates",
    () => {
      table({ t: dates });
    },
    once,
  );
  const few = { t: plain.t.slice(0, 1000), v: plain.v.slice(0, 1000) };
  measure(
    "table: 1,000 times and numbers, plain arrays",
    () => {
      table({ t: time(few.t), v: few.v });
    },
    { repeat: 100 },
  );

  // Derived tables over 1M rows: a filter with a calculation, an aggregate by a
  // category of 20 values, a rolling mean, and appends through a row-by-row pipeline.
  const sites = Array.from({ length: N }, (_, i) => `site ${i % 20}`);
  const readings = table({ t: x, v: y, site: sites });
  measure(
    "derive: filter + calculate, 1M rows",
    () => {
      derive(readings).filter(col("v").gt(0)).calculate("w", col("v").mul(2)).table();
    },
    { warmup: 3, samples: 10 },
  );
  measure(
    "derive: aggregate mean by 20 sites, 1M rows",
    () => {
      derive(readings)
        .aggregate({ by: ["site"], ops: { mean: mean("v"), n: count() } })
        .table();
    },
    { warmup: 3, samples: 10 },
  );
  measure(
    "derive: aggregate median by 20 sites, 1M rows",
    () => {
      derive(readings)
        .aggregate({ by: ["site"], ops: { middle: median("v") } })
        .table();
    },
    { warmup: 3, samples: 10 },
  );
  measure(
    "derive: rolling mean of 100 rows, 1M rows",
    () => {
      derive(readings)
        .rolling({ size: 100, ops: { avg: { op: "mean", field: "v" } } })
        .table();
    },
    { warmup: 3, samples: 10 },
  );
  const stream = table({ t: x.slice(0, 100_000), v: y.slice(0, 100_000) }, { maxRows: 100_000 });
  derive(stream).filter(col("v").gt(0)).calculate("w", col("v").mul(2)).table();
  let next = 100_000;
  const ticks = table({ v: y.slice(0, 100_000) }, { maxRows: 100_000 });
  const average = derive(ticks)
    .rolling({ size: 20, ops: { m: mean("v") } })
    .table();
  const more = { v: y.slice(0, 100) };
  measure("derive: append 100 rows to a following rolling mean, 100k window", () => {
    ticks.append(more);
    average.value("m", 0);
  });
  measure("derive: an edit under a following rolling mean, 100k window", () => {
    ticks.set("v", 50_000, 1);
    average.value("m", 0);
  });
  // Aggregates rows appended are added to.
  const grown = table({ t: x.slice(), v: y.slice(), site: sites });
  const bySite = derive(grown)
    .aggregate({ by: ["site"], ops: { mean: mean("v"), n: count() } })
    .table();
  const byMinute = derive(grown)
    .bin("t", { bins: { step: 60_000 } })
    .aggregate({ by: ["t"], ops: { mean: mean("v") } })
    .table();
  let last = x[N - 1]!;
  measure("derive: append 100 rows to following means by site and by minute, 1M rows", () => {
    const at = Float64Array.from({ length: 100 }, () => (last += 1000));
    grown.append({ t: at, v: at, site: sites.slice(0, 100) });
    bySite.value("mean", 0);
    byMinute.value("mean", 0);
  });
  const sales = table({ day: x, site: sites, kind: Array.from(x, (_, i) => `k${i % 7}`), v: y });
  measure(
    "derive: aggregate by two categories, 1M rows",
    () => {
      derive(sales)
        .aggregate({ by: ["site", "kind"], ops: { m: mean("v") } })
        .table();
    },
    { warmup: 3, samples: 10 },
  );
  measure("derive: append 100 rows to a following filter, 100k window", () => {
    const t = Float64Array.from({ length: 100 }, (_, i) => next + i);
    stream.append({ t, v: t.map((value) => Math.sin(value)) });
    next += 100;
  });
  const requests = table({
    id: Array.from({ length: 200_000 }, (_, i) => `id-${i}`),
    v: y.slice(0, 200_000),
  });
  const failed = derive(requests).filter(col("v").gt(0)).table();
  measure("derive: append a row to a following filter, 200k labels", () => {
    requests.append({ id: ["id-1"], v: [1] });
  });
  // Read once timed: a derived table no one keeps stops following.
  if (failed.length === 0) throw new Error("no rows followed");
  // Derived tables a page made and let go of, as a slider's filters do, are not computed.
  const sliced = table(
    { v: y.slice(0, 100_000), site: sites.slice(0, 100_000) },
    { maxRows: 100_000 },
  );
  const left = Array.from({ length: 60 }, (_, i) =>
    derive(sliced)
      .filter(col("v").gt(i / 100))
      .aggregate({ by: ["site"], ops: { mean: mean("v") } })
      .table(),
  );
  measure("derive: append a row under 60 aggregates nobody reads, 100k window", () => {
    sliced.append({ v: [1], site: ["site 1"] });
  });
  if (left.some((t) => t.length === 0)) throw new Error("no rows followed");
}
