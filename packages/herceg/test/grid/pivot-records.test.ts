// How many records each result of a pivot is of (`cellAt(...).records`),
// and the aggregates a pivot asks for without showing them (`hidden`):
// local and remote pivots side by side, and what a remote one asks of its
// source for them.

import { afterEach, describe, expect, it } from "vitest";
import { count, only, sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import type { PlacedColumn } from "../../src/grid/columns.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createPivotGridModel, type PivotGridModelOptions } from "../../src/grid/pivot.ts";
import { validateGridQuery } from "../../src/grid/pivot-query.ts";
import {
  checkPivotWindow,
  type PivotRequest,
  type PivotWindow,
} from "../../src/grid/pivot-source.ts";
import type { GridAggregate, GridPivotQuery } from "../../src/grid/query.ts";
import { createRemotePivotModel } from "../../src/grid/remote-pivot.ts";
import { type GridSource, GridSourceError } from "../../src/grid/source.ts";

const made: { dispose(): void }[] = [];
afterEach(() => {
  for (const one of made.splice(0)) one.dispose();
});
const keep = <T extends { dispose(): void }>(one: T): T => {
  made.push(one);
  return one;
};

type Pivots = Pick<
  ReturnType<typeof createPivotGridModel>,
  "columns" | "columnLayout" | "columnTitle" | "cellAt" | "totalsRow" | "setColumnVisible"
>;

/**
 * Orders by region and quarter: two alike (N, Q1), one of no amount
 * (N, Q2), two that differ (S, Q1), none at all (S, Q2), and one alone in
 * its region (W, Q2).
 */
const orders = () =>
  table({
    region: category(["N", "N", "N", "S", "S", "W"]),
    quarter: category(["Q1", "Q1", "Q2", "Q1", "Q1", "Q2"]),
    amount: [5, 5, Number.NaN, 1, 2, 7],
  });

const SALES = { op: "sum", field: "amount", as: "sales" } as const;
const PRICE = { aggregate: "price" } as const;
const AMOUNTS = { op: "count", field: "amount", as: "amounts" } as const;
const RECORDS = { op: "count", as: "records" } as const;

const source = (data = orders()) =>
  keep(
    memorySource(data, {
      aggregates: [
        {
          name: "price",
          kind: "number",
          // One value all of the records share, as the local pivot's `only`.
          reduce(rows, orders) {
            const prices = new Set(Array.from(rows, (row) => orders.numbers("amount")[row]!));
            prices.delete(Number.NaN);
            return prices.size > 1 ? { several: true } : (prices.values().next().value ?? null);
          },
        },
      ],
    }),
  );

/** A local pivot of `ops`, by the names a remote one gives its aggregates. */
function local(
  ops: Record<string, object>,
  options: Partial<Omit<PivotGridModelOptions, "data">> = {},
  data = orders(),
) {
  const pivot = pivotRows(rowView(data), {
    rows: "region",
    pivot: "quarter",
    ops,
    totals: true,
  } as never);
  const model = createPivotGridModel({
    ...options,
    data: pivot,
  } as unknown as PivotGridModelOptions);
  model.setViewport(1200, 400);
  return keep(model);
}

/** A remote pivot of `aggregate`, once it has its answer. */
async function remote(
  aggregate: readonly GridAggregate[],
  options: Omit<Partial<Parameters<typeof createRemotePivotModel>[0]>, "query"> & {
    pivot?: object;
    filter?: unknown;
  } = {},
) {
  const { pivot, filter, ...rest } = options;
  const model = keep(
    createRemotePivotModel({
      source: source(),
      ...rest,
      query: {
        ...(filter !== undefined && { filter }),
        pivot: { by: ["region"], across: "quarter", aggregate, totals: true, ...pivot },
      } as never,
    }),
  );
  model.setViewport(1200, 400);
  await expect.poll(() => model.status.total).not.toBeNull();
  return model;
}

/** The ids of an aggregate's columns: each key's, then its total's, wherever the grid shows them. */
const idsOf = (model: Pivots, aggregate: string) => {
  const own = model.columns.filter(
    ({ pivot }) => pivot.part !== "down" && pivot.aggregate === aggregate,
  );
  return [
    ...own.filter(({ pivot }) => pivot.part === "cell"),
    ...own.filter(({ pivot }) => pivot.part === "total"),
  ].map(({ id }) => id);
};

/** The records of an aggregate's results: each row's, by key and in total. */
const recordsOf = (model: Pivots, aggregate: string, rows = 3) =>
  Array.from({ length: rows }, (_, row) =>
    idsOf(model, aggregate).map((id) => model.cellAt(row, id).records),
  );

/** The records of the totals row's shown cells. */
const totalRecords = (model: Pivots) =>
  model.columnLayout.map((_, i) => model.totalsRow!.cellAt(i).records);

/** The header as the grid draws it: each shown column's title after its headings. */
const headers = (model: Pivots) =>
  (model.columnLayout as readonly PlacedColumn[]).map(({ headings, title }) =>
    [...headings.map((heading) => heading.title), title].join(" > "),
  );

/** The records of `orders`: N has two in Q1 and one in Q2, S two in Q1, W one in Q2. */
const CELLS = [
  [2, 1, 3],
  [2, 0, 2],
  [0, 1, 1],
];

describe("the records a pivot's results are of", () => {
  it("are the same whichever aggregate reads them, and whatever it finds, local and remote alike", async () => {
    const ops = {
      sales: sum("amount"),
      price: only("amount"),
      amounts: count("amount"),
      records: count(),
    };
    const models = [local(ops), await remote([SALES, PRICE, AMOUNTS, RECORDS])] as const;
    for (const model of models) {
      for (const aggregate of ["sales", "price", "amounts", "records"])
        expect(recordsOf(model, aggregate), aggregate).toEqual(CELLS);
      // The field down, then every aggregate of each key and of the totals.
      expect(totalRecords(model)).toEqual([undefined, 4, 4, 4, 4, 2, 2, 2, 2, 6, 6, 6, 6]);
      expect(model.cellAt(0, 0).records).toBeUndefined();
      const [first, second] = idsOf(model, "price");
      // Two records of one value read as a value; two that differ as several.
      expect(model.cellAt(0, first!)).toMatchObject({ state: "value", value: 5, records: 2 });
      expect(model.cellAt(1, first!)).toMatchObject({ state: "several", records: 2 });
      expect(model.cellAt(0, second!)).toMatchObject({ state: "missing", records: 1 });
      expect(model.cellAt(1, second!)).toMatchObject({ state: "absent", records: 0 });
    }
    // Whole cells agree, in the rows and in the totals row.
    const [here, there] = models;
    for (let i = 0; i < here.columnLayout.length; i++) {
      for (let row = 0; row < 3; row++) expect(there.cellAt(row, i)).toEqual(here.cellAt(row, i));
      expect(there.totalsRow!.cellAt(i)).toEqual(here.totalsRow!.cellAt(i));
    }
  });

  it("stand beside a named aggregate's label, missing, and several too", async () => {
    const memory = memorySource(orders(), {
      aggregates: [
        {
          name: "size",
          kind: "category",
          reduce(rows, orders) {
            const sizes = new Set(
              Array.from(rows, (row) => orders.numbers("amount")[row]!)
                .filter((amount) => !Number.isNaN(amount))
                .map((amount) => (amount < 5 ? `small ${amount}` : "large")),
            );
            return sizes.size > 1 ? { several: true } : (sizes.values().next().value ?? null);
          },
        },
      ],
    });
    const model = await remote([{ aggregate: "size" }, RECORDS], {
      source: keep(memory),
      aggregates: { records: { hidden: true } },
    });
    expect(recordsOf(model, "size")).toEqual(CELLS);
    const read = (row: number, column: number) => {
      const { state, value, kind, records } = model.cellAt(row, column);
      return [state, value, kind, records];
    };
    expect([read(0, 1), read(0, 2), read(1, 1), read(2, 1)]).toEqual([
      ["value", "large", "category", 2],
      ["missing", null, "category", 1],
      ["several", null, "category", 2],
      ["absent", undefined, null, 0],
    ]);
    expect(model.totalsRow!.cellAt(2)).toMatchObject({ value: "large", records: 2 });
  });

  it("are 0 beside a count an absent combination fills with 0", () => {
    const data = orders();
    const pivot = pivotRows(rowView(data), {
      rows: "region",
      pivot: "quarter",
      ops: { n: count() },
      zeroFill: "count",
    });
    const model = keep(createPivotGridModel({ data: pivot }));
    expect(model.cellAt(1, 2)).toMatchObject({ state: "value", value: 0, records: 0 });
  });

  it("follow a local pivot's rows as they come and go", () => {
    const data = orders();
    const model = local({ sales: sum("amount") }, {}, data);
    data.append({ region: ["S", "S"], quarter: ["Q2", "Q3"], amount: [1, 1] });
    expect(recordsOf(model, "sales")).toEqual([
      [2, 1, 0, 3],
      [2, 1, 1, 4],
      [0, 1, 0, 1],
    ]);
    expect(totalRecords(model)).toEqual([undefined, 4, 3, 1, 8]);
  });

  it("are known to a remote pivot by a count without a field alone, shown or not, under any name", async () => {
    // Without one, or with a count of a field, which leaves missing amounts out.
    for (const aggregate of [[SALES], [SALES, AMOUNTS]]) {
      const model = await remote(aggregate);
      expect(recordsOf(model, "sales")).toEqual([
        [undefined, undefined, undefined],
        // An answer says that a combination is absent, counted or not.
        [undefined, 0, undefined],
        [0, undefined, undefined],
      ]);
      expect(new Set(totalRecords(model))).toEqual(new Set([undefined]));
    }
    const orders = { op: "count", as: "orders" } as const;
    for (const model of [
      await remote([SALES, AMOUNTS, orders]),
      await remote([AMOUNTS, orders, SALES]),
      await remote([orders, SALES, AMOUNTS], { aggregates: { orders: { hidden: true } } }),
    ]) {
      expect(recordsOf(model, "sales")).toEqual(CELLS);
      expect(
        totalRecords(model)
          .filter((records) => records !== undefined)
          .slice(-1),
      ).toEqual([6]);
    }
  });

  it("are a row's in its total where its keys were all left out", async () => {
    const model = await remote([SALES, RECORDS], { pivot: { maxKeys: 1 } });
    expect(model.status.truncated).toBe(true);
    expect(recordsOf(model, "sales")).toEqual([
      [2, 3],
      [2, 2],
      [0, 1],
    ]);
    // Q1's records, and every record.
    expect(totalRecords(model)).toEqual([undefined, 4, 4, 6, 6]);
  });

  it("are 0 in all of an empty pivot", async () => {
    const data = orders();
    const pivot = pivotRows(rowView(data, { filter: col("amount").gt(100) }), {
      rows: "region",
      pivot: "quarter",
      ops: { sales: sum("amount"), records: count() },
      totals: true,
    });
    const here = keep(createPivotGridModel({ data: pivot }));
    const there = await remote([SALES, RECORDS], { filter: [">", ["field", "amount"], 100] });
    for (const model of [here, there]) {
      expect(model.rowCount).toBe(0);
      expect(totalRecords(model)).toEqual([undefined, 0, 0]);
      expect(model.totalsRow!.cellAt(1)).toMatchObject({ state: "missing", value: null });
      expect(model.totalsRow!.cellAt(2)).toMatchObject({ state: "value", value: 0 });
    }
  });

  it("are of the records a filter keeps, as they are when the pivot is read again", async () => {
    const data = orders();
    const filter = [">", ["field", "amount"], 1];
    const pivot = pivotRows(rowView(data, { filter: col("amount").gt(1) }), {
      rows: "region",
      pivot: "quarter",
      ops: { sales: sum("amount"), records: count() },
      totals: true,
    });
    const here = keep(createPivotGridModel({ data: pivot }));
    const there = await remote([SALES, RECORDS], { source: source(data), filter });
    // N's missing amount, and S's 1, are left out.
    for (const model of [here, there]) {
      expect(recordsOf(model, "sales")).toEqual([
        [2, 0, 2],
        [1, 0, 1],
        [0, 1, 1],
      ]);
      expect(totalRecords(model)).toEqual([undefined, 3, 3, 1, 1, 4, 4]);
    }
    data.append({ region: ["N", "S", "S"], quarter: ["Q2", "Q2", "Q1"], amount: [9, 1, 3] });
    there.refresh();
    await expect.poll(() => there.cellAt(1, idsOf(there, "sales")[0]!).records).toBe(2);
    for (const model of [here, there]) {
      expect(recordsOf(model, "sales")).toEqual([
        [2, 1, 3],
        [2, 0, 2],
        [0, 1, 1],
      ]);
      expect(totalRecords(model)).toEqual([undefined, 4, 4, 2, 2, 6, 6]);
    }
  });

  it("follow the count as a new query adds, moves, and drops it", async () => {
    const model = await remote([SALES]);
    const show = async (aggregate: readonly GridAggregate[]) => {
      model.setQuery({
        pivot: { by: ["region"], across: "quarter", aggregate, totals: true },
      } as never);
      // Nothing of the last answer is read as the new query's.
      expect(
        recordsOf(model, "sales")
          .flat()
          .every((records) => records === undefined),
      ).toBe(true);
      expect(totalRecords(model).every((records) => records === undefined)).toBe(true);
      await expect.poll(() => model.status.total).toBe(3);
    };
    await show([SALES, RECORDS]);
    expect(recordsOf(model, "sales")).toEqual(CELLS);
    await show([RECORDS, PRICE, SALES]);
    expect(recordsOf(model, "sales")).toEqual(CELLS);
    await show([PRICE, SALES]);
    expect(recordsOf(model, "sales")[0]).toEqual([undefined, undefined, undefined]);
  });

  it("are undefined, never 0, in rows a remote pivot does not hold, counted or not", async () => {
    const keys = Array.from({ length: 64 }, (_, i) => i);
    // Each region has records in one quarter, and none in the other.
    const memory = source(
      table({
        region: category(keys.map((i) => `r${String(i).padStart(2, "0")}`)),
        quarter: category(keys.map((i) => (i % 2 === 0 ? "Q1" : "Q2"))),
        amount: keys,
      }),
    );
    for (const aggregate of [[SALES, RECORDS], [SALES]]) {
      let begin = () => {};
      const begun = new Promise<void>((resolve) => {
        begin = resolve;
      });
      const model = keep(
        createRemotePivotModel({
          source: {
            schema: memory.schema,
            rows: memory.rows.bind(memory),
            async pivot(request, signal) {
              await begun;
              if (request.offset === 16) throw new GridSourceError("unavailable", "Busy");
              if (request.offset === 32) throw new GridSourceError("window-refused", "Too far");
              if (request.offset === 48) return new Promise(() => {});
              return memory.pivot(request, signal);
            },
          },
          blockSize: 16,
          settleDelay: 0,
          query: {
            pivot: { by: ["region"], across: "quarter", aggregate, totals: true },
          } as never,
        }),
      );
      model.setViewport(1200, 100);
      const read = (row: number) =>
        idsOf(model, "sales").map((id) => {
          const { state, records } = model.cellAt(row, id);
          return [state, records];
        });
      // Before the first answer: a column of totals, and the totals row.
      expect(read(0)).toEqual([["loading", undefined]]);
      expect(model.totalsRow!.cellAt(1)).toMatchObject({ state: "loading", value: undefined });
      expect(totalRecords(model).every((records) => records === undefined)).toBe(true);
      begin();
      await expect.poll(() => model.status.total).toBe(64);
      const one = aggregate.length > 1 ? 1 : undefined;
      // 0 only where the answer says that a combination is absent.
      expect(read(0)).toEqual([
        ["value", one],
        ["absent", 0],
        ["value", one],
      ]);
      for (const [row, state] of [
        [16, "failed"],
        [32, "refused"],
        [48, "loading"],
      ] as const) {
        model.scrollTo({ top: row * model.rowHeight });
        await expect.poll(() => model.cellAt(row, 0).state).toBe(state);
        expect(read(row)).toEqual(Array(3).fill([state, undefined]));
      }
    }
  });
});

describe("a pivot answer's counts of records", () => {
  const schema = source().schema;
  const request = (aggregate: readonly GridAggregate[]): PivotRequest => ({
    query: {
      version: 1,
      source: schema.source,
      pivot: { by: ["region"], across: "quarter", aggregate, totals: true },
    } as GridPivotQuery,
    revision: 1,
    schemaVersion: schema.version,
    snapshot: null,
    offset: 0,
    limit: 10,
  });
  const answer = (changes: Partial<PivotWindow> = {}): PivotWindow => ({
    kind: "pivot",
    revision: 1,
    snapshot: "s",
    offset: 0,
    length: 1,
    total: 1,
    across: ["Q1", "Q2"],
    truncated: false,
    rows: [{ key: ["N"], cells: [[2], [1]], rowTotals: [3] }],
    columnTotals: [[2], [1]],
    grandTotal: [3],
    ...changes,
  });
  const row = { key: ["N"], cells: [[2], [1]], rowTotals: [3] };

  it("are refused as 0 wherever a record stands behind the result, naming the place", () => {
    const refused = (changes: Partial<PivotWindow>, place: string) =>
      expect(() => checkPivotWindow(answer(changes), request([RECORDS]), schema)).toThrow(
        `The pivot's result "records" in ${place}: a count of 0 records; give their count, or null for a cell no record has`,
      );
    // A server that joined its keys and counted nothing for one.
    refused({ rows: [{ ...row, cells: [[2], [0]] }] }, "row 0.cells[1]");
    refused({ rows: [{ ...row, rowTotals: [0] }] }, "the totals of row 0");
    refused({ columnTotals: [[2], [0]] }, "the totals of key 1");
    refused({ grandTotal: [0] }, "the grand totals");
    checkPivotWindow(answer(), request([RECORDS]), schema);
    // Of a field, 0 says that no amount is known.
    checkPivotWindow(answer({ rows: [{ ...row, cells: [[2], [0]] }] }), request([AMOUNTS]), schema);
    // Nothing is counted in an empty pivot, whose grand total says so.
    checkPivotWindow(
      answer({ length: 0, total: 0, across: [], rows: [], columnTotals: [], grandTotal: [0] }),
      request([RECORDS]),
      schema,
    );
  });

  it("take a slot of 8 bytes a cell, as any aggregate", () => {
    const { page } = checkPivotWindow(answer(), request([RECORDS]), schema);
    expect(page.cells.values.byteLength).toBe(2 * 8);
    const both = answer({
      rows: [
        {
          key: ["N"],
          cells: [
            [9, 2],
            [8, 1],
          ],
          rowTotals: [17, 3],
        },
      ],
      columnTotals: [
        [9, 2],
        [8, 1],
      ],
      grandTotal: [17, 3],
    });
    const { page: wider } = checkPivotWindow(both, request([SALES, RECORDS]), schema);
    expect(wider.cells.values.byteLength).toBe(2 * 2 * 8);
  });
});

describe("the aggregates a pivot hides", () => {
  const hidden = { records: { hidden: true } };
  /** A local and a remote pivot of `sales`, `amounts` where asked, and `records`. */
  const pair = async (
    names: readonly ("sales" | "amounts" | "records")[],
    options: object = {},
    data = orders(),
  ) => {
    const ops = { sales: sum("amount"), amounts: count("amount"), records: count() };
    const asked = { sales: SALES, amounts: AMOUNTS, records: RECORDS };
    const own = Object.fromEntries(names.map((name) => [name, ops[name]]));
    return [
      local(own, options, data),
      await remote(
        names.map((name) => asked[name]),
        { source: source(data), ...options },
      ),
    ] as const;
  };

  it("leave one measure shown with the header of one measure, and are named with their key", async () => {
    for (const model of await pair(["sales", "records"], { aggregates: hidden })) {
      expect(headers(model)).toEqual(["region", "Q1", "Q2", "Total"]);
      expect(model.columnLayout.every((column) => column.headings.length === 0)).toBe(true);
      expect(model.columns.map(({ title }) => title)).toEqual([
        "region",
        "Q1",
        "Q1, records",
        "Q2",
        "Q2, records",
        "Total",
        "Total, records",
      ]);
      for (const { id, title } of model.columns) expect(model.columnTitle(id)).toBe(title);
      expect(recordsOf(model, "sales")).toEqual(CELLS);
      expect(model.cellAt(0, idsOf(model, "records")[0]!)).toMatchObject({ value: 2, text: "2" });
    }
  });

  it("leave several measures under a heading each key spans", async () => {
    const options = { aggregates: hidden, totalsLabel: { text: "All" } };
    for (const model of await pair(["sales", "amounts", "records"], options)) {
      const shown = ["Q1 > sales", "Q1 > amounts", "Q2 > sales", "Q2 > amounts"];
      expect(headers(model)).toEqual(["region", ...shown, "All > sales", "All > amounts"]);
      const [first] = idsOf(model, "records");
      model.setColumnVisible(first!, true);
      // Shown, it joins its key's span.
      expect(headers(model).slice(1, 4)).toEqual(["Q1 > sales", "Q1 > amounts", "Q1 > records"]);
      expect(model.columnTitle(first!)).toBe("Q1, records");
    }
  });

  it("show one by one by id, in the header's one row, and hide again", async () => {
    for (const model of await pair(["sales", "records"], { aggregates: hidden })) {
      const [first] = idsOf(model, "records");
      model.setColumnVisible(first!, true);
      expect(headers(model)).toEqual(["region", "Q1", "Q1, records", "Q2", "Total"]);
      model.setColumnVisible(first!, false);
      expect(headers(model)).toEqual(["region", "Q1", "Q2", "Total"]);
    }
  });

  it("stay hidden, and the header one row, as new keys arrive", async () => {
    const data = orders();
    const [here, there] = await pair(["sales", "records"], { aggregates: hidden }, data);
    data.append({ region: ["N"], quarter: ["Q3"], amount: [1] });
    there.refresh();
    await expect.poll(() => there.columnLayout.length).toBe(5);
    for (const model of [here, there]) {
      expect(headers(model)).toEqual(["region", "Q1", "Q2", "Q3", "Total"]);
      expect(recordsOf(model, "sales")[0]).toEqual([2, 1, 1, 4]);
    }
  });

  it("can be all there are, their columns read by id", async () => {
    for (const model of await pair(["records"], { aggregates: hidden })) {
      expect(headers(model)).toEqual(["region"]);
      const [first] = idsOf(model, "records");
      expect(model.columnTitle(first!)).toBe("Q1, records");
      expect(model.cellAt(0, first!)).toMatchObject({ value: 2, records: 2 });
    }
  });

  it("are left out of an export of the shown columns, and written by id, before an answer too", async () => {
    const models = await pair(["sales", "records"], { aggregates: hidden });
    const text = async (model: object, columns?: string[]) =>
      (await exportGrid(model as never, { ...(columns && { columns }) })).text();
    const unanswered = () =>
      keep(
        createRemotePivotModel({
          source: source(),
          query: {
            pivot: {
              by: ["region"],
              across: "quarter",
              aggregate: [SALES, RECORDS],
              totals: true,
            },
          } as never,
          aggregates: hidden,
        }),
      );
    for (const model of [...models, unanswered()])
      expect(await text(model)).toBe(
        "region,Q1,Q2,Total\r\nN,10,,10\r\nS,3,,3\r\nW,,7,7\r\nTotal,13,7,20\r\n",
      );
    for (const model of models)
      expect(await text(model, ["region", idsOf(model, "records")[0]!])).toBe(
        'region,"Q1, records"\r\nN,2\r\nS,2\r\nW,\r\nTotal,4\r\n',
      );
  });

  it("are written by an export that names them before the first answer", async () => {
    const [, answered] = await pair(["sales", "records"], { aggregates: hidden });
    const [q1, q2, total] = idsOf(answered, "records");
    const model = keep(
      createRemotePivotModel({
        source: source(),
        query: answered.query as never,
        aggregates: hidden,
      }),
    );
    expect(model.columns).toHaveLength(3);
    const written = (columns: string[]) =>
      exportGrid(model, { columns }).then((blob) => blob.text());
    expect(await written(["region", total!])).toBe(
      'region,"Total, records"\r\nN,3\r\nS,2\r\nW,1\r\nTotal,6\r\n',
    );
    expect(await written([q2!, "region", q1!])).toBe(
      '"Q2, records",region,"Q1, records"\r\n1,N,2\r\n,S,2\r\n1,W,\r\n2,Total,4\r\n',
    );
  });

  it("count among the columns a pivot may generate, as those shown", async () => {
    // Two aggregates of as many as two keys: four columns, however many show.
    const pivot = { maxKeys: 2, totals: false };
    const options = { aggregates: hidden, pivot };
    const model = await remote([SALES, RECORDS], { ...options, limits: { generatedColumns: 4 } });
    expect(model.columns).toHaveLength(5);
    expect(headers(model)).toEqual(["region", "Q1", "Q2"]);
    await expect(
      remote([SALES, RECORDS], { ...options, limits: { generatedColumns: 3 } }),
    ).rejects.toThrow("2 keys across of 2 aggregates make 4 columns, past the grid's limit of 3");
    // Not asked for, it takes none.
    await remote([SALES], { pivot, limits: { generatedColumns: 2 } });
  });

  it("title a sort by their columns that no answer has named, or never will", async () => {
    const aggregates = { records: { hidden: true, title: "Orders" } };
    const [q1, q2] = ["Q1", "Q2"].map((across) => ({ across, aggregate: "records" }));
    const sorted = (aggregate: readonly GridAggregate[], pivot: object) =>
      keep(
        createRemotePivotModel({
          source: source(),
          query: {
            pivot: { by: ["region"], across: "quarter", aggregate, totals: true, ...pivot },
          } as never,
          aggregates,
        }),
      );
    const titles = (model: ReturnType<typeof sorted>) =>
      model.sort.map(({ field }) => model.columnTitle(field));
    // One shown aggregate, two, and none; a field down and a total as well.
    const sort = [q1, q2, { total: "records" }, { field: "region" }];
    for (const aggregate of [[SALES, RECORDS], [SALES, AMOUNTS, RECORDS], [RECORDS]]) {
      const model = sorted(aggregate, { sort });
      const wanted = ["Q1, Orders", "Q2, Orders", "Total, Orders", "region"];
      expect(titles(model)).toEqual(wanted);
      model.setViewport(1200, 400);
      await expect.poll(() => model.status.total).toBe(3);
      expect(titles(model)).toEqual(wanted);
    }
    // Shown, one measure's is its key's.
    const shown = sorted([SALES, RECORDS], { sort: [{ across: "Q2", aggregate: "sales" }] });
    expect(titles(shown)).toEqual(["Q2"]);
    // Q2 is past the keys kept: its column never comes.
    const cut = sorted([SALES, RECORDS], { sort: [q2], maxKeys: 1 });
    cut.setViewport(1200, 400);
    await expect.poll(() => cut.status.truncated).toBe(true);
    expect(cut.columns.some(({ id }) => id === cut.sort[0]!.field)).toBe(false);
    expect(titles(cut)).toEqual(["Q2, Orders"]);
    cut.update({ totalsLabel: { text: "All" } });
    cut.setSort([{ field: idsOf(cut, "records").at(-1)! }]);
    expect(titles(cut)).toEqual(["All, Orders"]);
    // An id of neither a column nor the sort is itself: Q2's too, once nothing sorts by it.
    const [gone] = sorted([SALES, RECORDS], { sort: [q2] }).sort;
    for (const id of ["amount", gone!.field]) expect(cut.columnTitle(id)).toBe(id);
  });

  it("reach the source whole: it is asked for the count, and for nothing about how it shows", async () => {
    const asked: PivotRequest[] = [];
    const memory = source();
    // memorySource, which reads the aggregates of the query it is given.
    const recording: GridSource = {
      schema: memory.schema,
      rows: memory.rows.bind(memory),
      pivot(request, signal) {
        asked.push(request);
        return memory.pivot(request, signal);
      },
    };
    // A server of its own, which answers each aggregate it reads in the query by name.
    const plain: GridSource = {
      schema: {
        source: "t",
        version: "1",
        fields: { region: "category", quarter: "category" },
        key: null,
      },
      rows: () => Promise.reject(new GridSourceError("unsupported-query", "Pivots only")),
      async pivot(request) {
        asked.push(request);
        const results = request.query.pivot.aggregate.map(({ op, field, as }) => {
          if (op !== "count" || field !== undefined) throw new Error(`${as} is not asked for`);
          return as === "records" ? 12 : 3;
        });
        return {
          kind: "pivot",
          revision: request.revision,
          snapshot: "s",
          offset: 0,
          length: 1,
          total: 1,
          across: ["Q1"],
          truncated: false,
          rows: [{ key: ["N"], cells: [results] }],
        };
      },
    };
    for (const [from, aggregate, records] of [
      [recording, [SALES, RECORDS], 2],
      [
        plain,
        [
          { op: "count", as: "records" },
          { op: "count", as: "orders" },
        ],
        12,
      ],
    ] as const) {
      asked.length = 0;
      const model = await remote(aggregate, {
        source: from,
        aggregates: hidden,
        pivot: { totals: false },
      });
      expect(headers(model)[1]).toBe("Q1");
      expect(model.cellAt(0, 1).records).toBe(records);
      expect(asked.length).toBeGreaterThan(0);
      for (const { query } of asked) {
        expect(query.pivot.aggregate).toEqual(aggregate);
        expect(query).toBe(model.query);
      }
    }
    // What the page shows is no part of what it asks: a query refuses the word.
    expect(() =>
      validateGridQuery(
        {
          version: 1,
          source: memory.schema.source,
          pivot: { by: ["region"], across: "quarter", aggregate: [{ ...RECORDS, hidden: true }] },
        },
        memory.schema,
      ),
    ).toThrow(/An aggregate.*"hidden"/);
  });
});
