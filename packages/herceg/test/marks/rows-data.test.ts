// Arrays of row objects given where marks and grids take a table.
import { describe, expect, it } from "vitest";
import { textOf } from "../../src/data/table.ts";
import { createGridModel } from "../../src/grid.ts";
import {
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

  it("say how to declare fields no rows tell", () => {
    expect(() => line([] as typeof sales, places)).toThrow(
      'line x: no field "month"; the table has none, as of no rows; declare them: fromRows(rows, { types: { month: "number" | "time" | "category" } })',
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
      return datesInfo([slices, mark], textOf)?.message;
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
    ])
      expect(told(quiet as never)).toBeUndefined();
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
});
