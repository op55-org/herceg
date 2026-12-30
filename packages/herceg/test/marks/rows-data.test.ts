// Arrays of row objects given where marks and grids take a table.
import { describe, expect, it } from "vitest";
import { createGridModel } from "../../src/grid.ts";
import {
  bar,
  boxplot,
  category,
  col,
  derive,
  fromRows,
  graph,
  line,
  pie,
  type RowView,
  renderToSVG,
  rowView,
  rule,
  type Table,
  table,
} from "../../src/index.ts";
import type { Mark } from "../../src/marks/mark.ts";
import { textDates } from "../../src/model/scales.ts";
import { datesInfo } from "../../src/options/check.ts";

const places = { x: "month", y: "revenue" } as const;
const sales = [
  { month: "Jan", revenue: 3 },
  { month: "Feb", revenue: 5 },
];

describe("rows as data", () => {
  it("are one table an array, for every mark and grid given it", () => {
    const { table: shared } = line(sales, places);
    expect(rule(sales, { x: "month" }).table).toBe(shared);
    expect(createGridModel({ data: sales, columns: [{ field: "month" }] }).data.source).toBe(
      shared,
    );
    expect(line([...sales], places).table).not.toBe(shared);
    const people = [{ id: "Jan", team: "a" }];
    const network = graph([{ from: "Jan", to: "Feb" }], {
      source: "from",
      target: "to",
      nodes: people,
      node: "id",
    });
    expect(network.nodes).toBe(rule(people, { x: "id" }).table);
  });

  it.each([
    [
      undefined,
      "expected an array of row objects or a table; received undefined; wait until the data is here",
    ],
    [
      [3, 5],
      "expected row 0 to be an object; received 3; give columns of values to table({ name: values })",
    ],
    [
      { month: ["Jan"], revenue: [3] },
      "expected an array of row objects or a table; received an object; give columns of values to table({ name: values })",
    ],
  ])("say what to give in place of %j", (data, message) => {
    // An annotation given nothing is not one of constants.
    for (const [name, make] of Object.entries({ line, rule }))
      expect(() => (make as typeof line)(data as never, places as never)).toThrow(
        `${name} data: ${message}`,
      );
    expect(() => createGridModel({ data: data as never, columns: [] })).toThrow(
      `grid data: ${message}`,
    );
  });

  it("are read anew where their number has changed", () => {
    const rows = sales.slice();
    const before = line(rows, places).table;
    rows.push({ month: "Mar", revenue: 4 });
    const { table: after } = line(rows, places);
    expect([before.length, after.length]).toEqual([2, 3]);
    expect(rule(rows, { x: "month" }).table).toBe(after);
  });

  it("say how to declare the fields of a table without any", () => {
    expect(() =>
      line(table({}) as unknown as Table<{ month: "category"; revenue: "number" }>, places),
    ).toThrow(
      'line x: no field "month"; the table has no fields; declare them: fromRows(rows, { types: { month: "number" } }), or as "time" or "category"',
    );
  });
});

describe("dates given as text", () => {
  const days = ["2026-01-01", "2026-01-05T09:30"].map((day, revenue) => ({ day, revenue }));
  const fix = 'fromRows(rows, { types: { day: "time" } })';

  it("are told of where nothing declared them text", () => {
    const told = (data: Table | RowView | readonly object[]) => {
      const mark = line(data as typeof days, { x: "day", y: "revenue" });
      // Beside a mark on no axis.
      const slices = pie(days, { category: "day", value: "revenue" });
      return datesInfo([slices, mark] as unknown as Mark[], textDates)?.message;
    };
    const typed = fromRows(days);
    for (const dates of [
      days,
      rowView(typed),
      derive(typed).filter(col("revenue").lt(1)).table(),
      table({ day: ["2026-01-01"], revenue: [1] }),
    ])
      expect(told(dates as never)).toContain(fix);
    for (const quiet of [
      fromRows(days, { types: { day: "category" } }),
      table({ day: category(["2026-01-01"]), revenue: [1] }),
      [...days, { day: "total", revenue: 1 }],
      [{ day: "2026-13-45", revenue: 1 }],
      [...days, { day: "2026-01-02T01:00Z", revenue: 1 }],
    ])
      expect(told(quiet as never)).toBeUndefined();
  });

  it("are left alone where marks need them as names", () => {
    const at = (...marks: object[]) => datesInfo(marks as Mark[], textDates)?.path;
    const bars = bar(days, { x: "day", y: "revenue" });
    expect(at(bars)).toBe("marks[0].x");
    // A box plot stands on names, and bars along y are for the names on it.
    const boxes = boxplot(days, { x: "day", y: "revenue" });
    for (const marks of [[boxes], [bars, boxes], [bar(days, { x: "revenue", y: "day" })]])
      expect(at(...marks)).toBeUndefined();
    // Told how bars run, they do as well over times.
    expect(at(bar(days, { x: "revenue", y: "day", orient: "y" }))).toBe("marks[0].y");
    const names = line(sales, places);
    expect(at(bars, names)).toBeUndefined();
    for (const marks of [[names], [boxes]])
      expect(() => renderToSVG({ width: 300, height: 200, x: { type: "time" }, marks })).toThrow(
        'chart x.type: the axis shows categories; drop "time"',
      );
  });

  it("are to be read as times for an axis of time", () => {
    const drawn = () =>
      renderToSVG({
        width: 300,
        height: 200,
        x: { type: "time" },
        marks: [line(days, { x: "day", y: "revenue" })],
      });
    expect(drawn).toThrow(
      `chart x.type: the axis shows categories; read them as times, ${fix}, or drop "time"`,
    );
  });

  it("are days as written, wherever they are read", () => {
    const rows = [
      { at: "2026-01-01", v: 1 },
      { at: "2026-01-03", v: 2 },
    ];
    const labels = (data: Table | readonly object[]) =>
      renderToSVG({
        width: 500,
        height: 200,
        marks: [line(data as typeof rows, { x: "at", y: "v" })],
      }).match(/<text.*?<\/text>/g)!;
    const typed = () => fromRows(rows, { types: { at: "time" } }) as unknown as Table;
    const zone = process.env.TZ;
    try {
      process.env.TZ = "UTC";
      const [names, times] = [labels(rows), labels(typed())];
      expect(names.join()).toContain(">2026-01-01</");
      expect(times.join()).toMatch(/>Jan 1\b/);
      process.env.TZ = "America/Los_Angeles";
      expect(new Date(0).getTimezoneOffset()).toBe(480);
      expect(labels(rows)).toEqual(names);
      expect(labels(typed())).toEqual(times);
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});
