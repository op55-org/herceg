// Exact digits beside a remote source's doubles: the checks of answers that
// carry them, the writer that writes them as a column's format writes
// values, and every place a remote grid writes a number (cells, group
// rows, totals, pivots, copy, and exports).

import { afterEach, describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { compileFields, KIT } from "../../src/fields/compiled.ts";
import { numberFormatter } from "../../src/format/format.ts";
import { numberPattern } from "../../src/format/patterns.ts";
import type { PlacedColumn } from "../../src/grid/columns.ts";
import { digitsWriter } from "../../src/grid/digits.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import {
  checkPivotWindow,
  type PivotRequest,
  type PivotWindow,
  sameMeta,
} from "../../src/grid/pivot-source.ts";
import type { GridPivotQuery, GridRecordQuery } from "../../src/grid/query.ts";
import { createRemoteGridModel } from "../../src/grid/remote.ts";
import { checkTotals, checkWindow } from "../../src/grid/remote-checks.ts";
import { createRemotePivotModel } from "../../src/grid/remote-pivot.ts";
import type {
  GridSource,
  RowsRequest,
  RowsWindow,
  TotalsAnswer,
  TotalsRequest,
} from "../../src/grid/source.ts";

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

const models: { dispose(): void }[] = [];
afterEach(() => {
  for (const model of models.splice(0)) model.dispose();
});

/** A double's exact value as a plain decimal: digits whose nearest double it is, longer than String writes. */
function exactly(value: number): string {
  const text = value.toFixed(100);
  return text.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

const intl = (options: Intl.NumberFormatOptions) => (digits: string) =>
  numberFormatter(options, "en-US")(digits as unknown as number);

describe("Novi's example (64)", () => {
  const ids = ["9007199254740993", "9007199254740996", "12345678901234567890.12345678901234567891"];
  const source: GridSource = {
    schema: {
      source: "t",
      version: "1",
      fields: { id: "number", amount: "number" },
      key: "id",
    } as never,
    async rows(request) {
      return {
        kind: "rows",
        revision: request.revision,
        snapshot: "s1",
        parent: request.parent,
        offset: request.offset,
        length: 3,
        total: 3,
        columns: { id: Float64Array.of(1, 2, 3), amount: Float64Array.from(ids, Number) },
        digits: { amount: ids },
      };
    },
    async totals(request) {
      return {
        revision: request.revision,
        snapshot: request.snapshot,
        columns: { sum: Float64Array.of(Number("18014398509481989")) },
        digits: { sum: ["18014398509481989"] },
      };
    },
  };

  it("writes the digits a double cannot hold, in the column's format", async () => {
    const model = createRemoteGridModel({
      source,
      locale: "en-US",
      columns: [
        { field: "amount", aggregate: "sum", format: { maximumFractionDigits: 20 } },
        { field: "id" },
      ],
      totals: [{ op: "sum", field: "amount", as: "sum" }],
    });
    models.push(model);
    model.setViewport(600, 200);
    await settle();
    expect([0, 1, 2].map((row) => model.cellAt(row, 0).text)).toEqual([
      "9,007,199,254,740,993",
      "9,007,199,254,740,996",
      "12,345,678,901,234,567,890.12345678901234567891",
    ]);
    // The cell's value stays the double, which the grid compares.
    expect(model.cellAt(0, 0)).toMatchObject({ kind: "number", value: 9007199254740992 });
    expect(model.totalsRow?.cellAt(0).text).toBe("18,014,398,509,481,989");
    expect((model.columnLayout[0] as PlacedColumn).content.align).toBe("end");
  });
});

describe("digitsWriter", () => {
  const PATTERNS = [
    ",.2f",
    ".0f",
    "d",
    ",d",
    ".1%",
    "%",
    ".3e",
    "e",
    ".3~e",
    ".3g",
    "g",
    "",
    ",",
    ".3s",
    "s",
    "~s",
    "+,.2f",
    "(,.2f",
    " .1f",
    "~g",
    ".2~f",
  ];
  const VALUES = [
    "0",
    "1",
    "-1",
    "2.25",
    "-2.75",
    "12345.678",
    "-987654.321",
    "0.000123",
    "-0.000123",
    "123456789012",
    "1234.5678",
    "0.03125",
    "-7",
    "0.0000001",
    "-0.004",
    "999999.9",
  ];

  it("writes ordinary values exactly as the pattern writes their doubles", () => {
    for (const pattern of PATTERNS) {
      const format = { number: pattern, prefix: "$", suffix: " net" };
      const double = numberPattern(KIT, format, "en-US", "test");
      const exact = digitsWriter(format, "en-US");
      for (const digits of VALUES)
        expect(exact(digits, Number(digits)), `${pattern} of ${digits}`).toBe(
          double(Number(digits)),
        );
    }
  });

  it("rounds the digits themselves, half away from zero", () => {
    const at = (pattern: string, digits: string) =>
      digitsWriter({ number: pattern }, "en-US")(digits, Number(digits));
    expect(at(",d", "9007199254740993")).toBe("9,007,199,254,740,993");
    expect(at(",.2f", "9007199254740993.125")).toBe("9,007,199,254,740,993.13");
    // A double of 1.005 is 1.00499…, which toFixed rounds down; the digits round up.
    expect(at(".2f", "1.005")).toBe("1.01");
    expect(at(".2f", "-0.005")).toBe("-0.01");
    expect(at(".2f", "-0.0049999999999999999999")).toBe("0.00");
    expect(at(".1%", "0.12345678901234567890123")).toBe("12.3%");
    expect(at(".3e", "12345678901234567890.5")).toBe("1.235e+19");
    expect(at(".3e", "9.9995")).toBe("1.000e+1");
    expect(at(".3g", "0.00000099951")).toBe("0.00000100");
    expect(at(".3g", "0.000000099951")).toBe("1.00e-7");
    expect(at(".3g", "999.5")).toBe("1.00e+3");
    expect(at(".3s", "9007199254740993")).toBe("9.01P");
    expect(at(",", "12345678901234567890.12345678901234567891")).toBe("1.23456789012e+19");
    expect(at(".20~f", "12345678901234567890.12345678901234567891")).toBe(
      "12345678901234567890.12345678901234567891",
    );
  });

  it("writes Intl options, readable numbers, and the unit forms", () => {
    const big = "12345678901234567890.12345678901234567891";
    expect(digitsWriter({ maximumFractionDigits: 20 }, "en-US")(big, Number(big))).toBe(
      "12,345,678,901,234,567,890.12345678901234567891",
    );
    expect(digitsWriter({ style: "percent", maximumFractionDigits: 20 }, "de-DE")("0.1", 0.1)).toBe(
      new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 20 }).format(0.1),
    );
    // Without a format, two decimals, or three significant digits below one, as the double decides.
    const readable = digitsWriter(undefined, "en-US");
    expect(readable("9007199254740993", 9007199254740992)).toBe("9,007,199,254,740,993");
    expect(readable("0.000123456", 0.000123456)).toBe("0.000123");
    // Units and lengths of time write the digits as given.
    for (const format of [{ si: "B" }, { binary: "B" }, { duration: "second" }] as const)
      expect(digitsWriter(format, "en-US")("9007199254740993", 9007199254740992)).toBe(
        "9007199254740993",
      );
  });
});

/** Orders by region, with amounts whose exact values a double writes shorter. */
function orders() {
  return table({
    id: Float64Array.from({ length: 6 }, (_, i) => i),
    region: category(["EU", "US", "EU", "US", "EU", "APAC"]),
    channel: category(["web", "web", "shop", "web", "shop", "shop"]),
    amount: Float64Array.of(0.1, 0.2, 0.3, Number.NaN, 1.7, 2.5),
  });
}

/**
 * The reference source, its number columns given digits: each double's
 * exact value (0.1 as 0.1000000000000000055511…), so that what a grid
 * writes from them differs from what it writes from the doubles.
 */
function withDigits(source: GridSource): GridSource & { asked: RowsRequest[] } {
  const asked: RowsRequest[] = [];
  const digitsOf = (column: unknown) =>
    Array.from(column as Float64Array, (value) => (Number.isNaN(value) ? null : exactly(value)));
  return {
    ...source,
    schema: source.schema,
    asked,
    async rows(request, signal) {
      asked.push(request);
      const answer = await source.rows(request, signal);
      const by = request.query.group?.by ?? [];
      const digits: Record<string, (string | null)[]> = {};
      for (const [field, column] of Object.entries(answer.columns))
        if (column instanceof Float64Array && !by.includes(field as never) && field !== "id")
          digits[field] = digitsOf(column);
      return { ...answer, digits };
    },
    async totals(request, signal) {
      const answer = await source.totals!(request, signal);
      const digits = Object.fromEntries(
        Object.entries(answer.columns).map(([as, column]) => [as, digitsOf(column)]),
      );
      return { ...answer, digits };
    },
    async pivot(request, signal) {
      const answer = await source.pivot!(request, signal);
      const vector = (values: readonly unknown[] | null | undefined) =>
        values?.map((value) => (typeof value === "number" ? exactly(value) : null)) ?? null;
      return {
        ...answer,
        rows: answer.rows.map((row) => ({
          ...row,
          cellDigits: row.cells.map(vector),
          ...(row.rowTotals && { rowTotalsDigits: vector(row.rowTotals)! }),
        })),
        ...(answer.columnTotals && { columnTotalsDigits: answer.columnTotals.map(vector) }),
        ...(answer.grandTotal && { grandTotalDigits: vector(answer.grandTotal)! }),
      };
    },
  };
}

const FORMAT = { maximumFractionDigits: 20 } as const;
const write = intl(FORMAT);

describe("a remote grid writing a source's digits", () => {
  it("writes cells, group rows, and totals from the digits", async () => {
    const source = withDigits(memorySource(orders(), { key: "id" }));
    const model = createRemoteGridModel({
      source,
      locale: "en-US",
      columns: [
        { field: "region" },
        { field: "amount", aggregate: "sum", format: FORMAT },
        { field: "id" },
      ],
      totals: [{ op: "sum", field: "amount", as: "sum" }],
    });
    models.push(model);
    model.setViewport(600, 400);
    await settle();
    expect(model.cellAt(0, 1).text).toBe(write(exactly(0.1)));
    expect(model.cellAt(0, 1).text).toBe("0.10000000000000000555");
    // A missing value has no digits, and is written as missing.
    expect(model.cellAt(3, 1)).toMatchObject({ state: "missing", text: "" });
    const total = 0.1 + 0.2 + 0.3 + 1.7 + 2.5;
    expect(model.totalsRow?.cellAt(1).text).toBe(write(exactly(total)));

    model.setQuery({
      group: { by: ["region"], aggregate: [{ op: "sum", field: "amount", as: "sum" }] },
    } as never);
    await settle();
    const sums = { APAC: 2.5, EU: 0.1 + 0.3 + 1.7, US: 0.2 };
    for (let row = 0; row < 3; row++) {
      const region = model.cellAt(row, 0).value as keyof typeof sums;
      expect(model.cellAt(row, 1).text).toBe(write(exactly(sums[region])));
    }
  });

  it("copies and exports the digits: raw as given, text exactly", async () => {
    const source = withDigits(memorySource(orders(), { key: "id" }));
    const model = createRemoteGridModel({
      source,
      locale: "en-US",
      columns: [{ field: "amount", aggregate: "sum", format: FORMAT }, { field: "id" }],
      totals: [{ op: "sum", field: "amount", as: "sum" }],
    });
    models.push(model);
    model.setViewport(600, 400);
    await settle();
    const lines = async (values: "raw" | "text") =>
      (await (await exportGrid(model, { values, headers: false })).text()).trim().split(/\r?\n/);
    const raw = await lines("raw");
    expect(raw[0]).toBe(`${exactly(0.1)},0`);
    expect(raw[3]).toBe(",3");
    expect(raw.at(-1)).toBe(`${exactly(0.1 + 0.2 + 0.3 + 1.7 + 2.5)},Total`);
    const text = await lines("text");
    expect(text[0]).toBe(`${write(exactly(0.1))},0`);
    // Copy writes the cells' text.
    model.select(0);
    model.select(2, "toggle");
    const copied = await import("../../src/grid/export-rows.ts");
    const rows = (
      model as never as Record<
        symbol,
        (columns: unknown, limit: number) => { next(cells: string[]): boolean }
      >
    )[copied.COPY_ROWS]!(model.columnLayout, 10);
    const cells: string[] = [];
    rows.next(cells);
    expect(cells).toEqual([write(exactly(0.1)), "0"]);
  });

  it("writes the digits through field displays: mappings by the double, links as given", async () => {
    // Order ids past 2^53, which doubles cannot tell apart (keys, they could not be).
    const ids = ["9007199254740993", "9007199254740995"];
    const source: GridSource = {
      schema: {
        source: "t",
        version: "1",
        fields: { row: "number", id: "number", amount: "number" },
        key: "row",
      },
      async rows(request) {
        const length = Math.min(request.limit, 2 - request.offset);
        return {
          kind: "rows",
          revision: request.revision,
          snapshot: "s1",
          parent: request.parent,
          offset: request.offset,
          length,
          total: 2,
          columns: {
            row: Float64Array.from({ length }, (_, i) => request.offset + i),
            id: Float64Array.from(ids.slice(request.offset, request.offset + length), Number),
            amount: Float64Array.of(0.1, 0.25).slice(request.offset, request.offset + length),
          },
          digits: {
            id: ids.slice(request.offset, request.offset + length),
            amount: ["0.1", "0.25"].slice(request.offset, request.offset + length),
          },
        };
      },
    };
    const model = createRemoteGridModel({
      source,
      locale: "en-US",
      columns: [{ field: "id" }, { field: "amount" }],
      fields: {
        id: { link: { url: ["https://example.com/orders/", { value: true }] } },
        amount: {
          mappings: [{ value: 0.1, text: "A tenth" }],
          format: { minimumFractionDigits: 3 },
        },
      },
    });
    models.push(model);
    model.setViewport(600, 400);
    await settle();
    // A link writes the digits as the source gives them, in its URL and its text.
    expect(model.cellAt(0, 0).link).toEqual({
      url: "https://example.com/orders/9007199254740993",
      text: "9007199254740993",
    });
    expect(model.textAt(0, 0)).toBe("9007199254740993");
    expect(model.cellAt(1, 0).link?.url).toBe("https://example.com/orders/9007199254740995");
    // A mapping is decided on the double; other values are written from their digits.
    expect(model.textAt(0, 1)).toBe("A tenth");
    expect(model.textAt(1, 1)).toBe("0.250");
  });

  it("sorts by the doubles, in the source's order, digits sharing a double too", async () => {
    // Two records whose digits share a double: the source orders them; the grid writes each.
    const twins = ["9007199254740993", "9007199254740992"];
    const source: GridSource = {
      schema: { source: "t", version: "1", fields: { id: "number", n: "number" }, key: "id" },
      async rows(request) {
        const descending = request.query.sort?.[0]?.order === "descending";
        const order = descending ? [0, 1] : [1, 0];
        return {
          kind: "rows",
          revision: request.revision,
          snapshot: "s",
          parent: [],
          offset: 0,
          length: 2,
          total: 2,
          columns: {
            id: Float64Array.from(order),
            n: Float64Array.from(order, (i) => Number(twins[i])),
          },
          digits: { n: order.map((i) => twins[i]!) },
        };
      },
    };
    const asked: (GridRecordQuery["sort"] | undefined)[] = [];
    const spy: GridSource = {
      ...source,
      rows: (request, signal) => {
        asked.push(request.query.sort);
        return source.rows(request, signal);
      },
    };
    const model = createRemoteGridModel({
      source: spy,
      locale: "en-US",
      columns: [{ field: "n" }],
    });
    models.push(model);
    model.setViewport(600, 400);
    await settle();
    model.setSort([{ field: "n", order: "descending" }] as never);
    await settle();
    expect(asked.at(-1)).toEqual([{ field: "n", order: "descending" }]);
    expect([0, 1].map((row) => model.cellAt(row, 0).text)).toEqual([
      "9,007,199,254,740,993",
      "9,007,199,254,740,992",
    ]);
    expect(model.cellAt(0, 0).value).toBe(model.cellAt(1, 0).value);
  });
});

describe("a page reading a source's digits", () => {
  it("reads a loaded record's digits beside its values (Novi's example, 71)", async () => {
    const IDS = ["9007199254740993", "9007199254740995", "12345678901234567890"];
    const source: GridSource = {
      schema: {
        source: "t",
        version: "1",
        fields: { n: "number", id: "number", v: "number" },
        key: "n",
      },
      async rows(request) {
        const length = Math.max(0, Math.min(request.limit, IDS.length - request.offset));
        const digits = IDS.slice(request.offset, request.offset + length);
        return {
          kind: "rows",
          revision: request.revision,
          snapshot: "s1",
          parent: request.parent,
          offset: request.offset,
          length,
          total: IDS.length,
          columns: {
            n: Float64Array.from({ length }, (_, i) => request.offset + i),
            id: Float64Array.from(digits, Number),
            v: Float64Array.from({ length }, (_, i) => (i === 1 ? Number.NaN : i)),
          },
          digits: { id: digits, v: Array.from({ length }, (_, i) => (i === 1 ? null : String(i))) },
        };
      },
    };
    const model = createRemoteGridModel({
      source,
      locale: "en-US",
      columns: [{ field: "n" }, { field: "id" }, { field: "v" }],
    });
    models.push(model);
    model.setViewport(600, 400);
    await settle();
    expect(model.status.error).toBeNull();
    for (let row = 0; row < IDS.length; row++) {
      const digits = model.rowDigits(row);
      // The value is the double; the digits are as sent, beside it.
      expect(model.rowValues(row)("id")).toBe(Number(IDS[row]));
      expect(digits("id")).toBe(IDS[row]);
      expect(model.cellAt(row, 1)).toMatchObject({
        text: Number(IDS[row]) >= 1e19 ? "12,345,678,901,234,567,890" : expect.any(String),
        digits: IDS[row],
      });
      // None sent: undefined.
      expect(digits("n")).toBeUndefined();
      expect("digits" in model.cellAt(row, 0)).toBe(false);
    }
    expect(model.cellAt(0, 1).text).toBe("9,007,199,254,740,993");
    // A missing value's digits are null.
    expect(model.rowDigits(1)("v")).toBeNull();
    expect(model.rowDigits(2)("v")).toBe("2");
    expect(() => model.rowDigits(0)("w" as never)).toThrow(/rowDigits.*"w"/);
    expect(() => model.rowDigits(5)).toThrow(RangeError);
  });

  it("writes group rows' number keys from their digits, beside keys that stay doubles", async () => {
    // Accounts past 2^53, as a warehouse keys them, grouped by account.
    const ACCOUNTS = ["9007199254740993", "9007199254741001", "-9007199254740997"];
    let digits: (string | null)[] | undefined = ACCOUNTS;
    const source: GridSource = {
      schema: { source: "t", version: "1", fields: { id: "number", account: "number" }, key: "id" },
      async rows(request) {
        const base = {
          revision: request.revision,
          snapshot: "s1",
          parent: request.parent,
          offset: request.offset,
        };
        if (request.parent.length === 0)
          return {
            ...base,
            kind: "groups",
            length: 3,
            total: 3,
            columns: {
              account: Float64Array.from(digits ?? ACCOUNTS, Number),
              n: Float64Array.of(2, 1, 1),
            },
            ...(digits && { digits: { account: digits } }),
            rowCounts: Float64Array.of(2, 1, 1),
            childCounts: Float64Array.of(2, 1, 1),
          };
        const length = request.parent[0] === Number(ACCOUNTS[0]) ? 2 : 1;
        return {
          ...base,
          kind: "rows",
          length,
          total: length,
          columns: {
            id: Float64Array.from({ length }, (_, i) => i),
            account: new Float64Array(length).fill(request.parent[0] as number),
          },
        };
      },
    };
    const model = createRemoteGridModel({
      source,
      locale: "en-US",
      query: { group: { by: ["account"], aggregate: [{ op: "count", as: "n" }] } },
      columns: [{ field: "account" }, { field: "id", aggregate: "n" }],
    });
    models.push(model);
    model.setViewport(600, 400);
    await settle();
    expect(model.status.error).toBeNull();
    // Written exactly; the key stays the double, and its digits are beside it.
    expect([0, 1, 2].map((row) => model.textAt(row, 0))).toEqual([
      "9,007,199,254,740,993 (2)",
      "9,007,199,254,741,001 (1)",
      "-9,007,199,254,740,997 (1)",
    ]);
    expect(model.row(0)).toMatchObject({ kind: "group", key: [9007199254740992] });
    expect(Number(ACCOUNTS[0])).toBe(9007199254740992);
    expect(model.rowDigits(0)("account")).toBe(ACCOUNTS[0]);
    expect(model.cellAt(0, 0).digits).toBe(ACCOUNTS[0]);
    expect(model.rowDigits(0)("n" as never)).toBeUndefined();
    // Opened by its double: its rows read with it.
    model.setExpanded([Number(ACCOUNTS[0])], true);
    await settle();
    expect(model.rowCount).toBe(5);
    expect(model.row(1).kind).toBe("row");

    // Two siblings whose digits differ, one double: refused, naming the field.
    digits = ["9007199254740993", "9007199254740992", "1"];
    model.refresh();
    await settle();
    expect(model.status.error).toMatchObject({
      code: "invalid-response",
      message: expect.stringContaining(
        'has two groups of "account" keyed 9007199254740992, of digits 9007199254740993 and 9007199254740992, at rows 0 and 1',
      ),
    });
  });
});

describe("a remote pivot writing a source's digits", () => {
  it("uses proxy-wrapped alias rules over defaults for group and pivot results and digits", async () => {
    const memory = memorySource(orders(), {
      aggregates: [
        {
          name: "score",
          kind: "number",
          display: { format: { maximumFractionDigits: 1 } },
          reduce: () => 0.1,
        },
      ],
    });
    let selectors = 0;
    const fields = new Proxy(
      compileFields([
        {
          get match() {
            selectors++;
            return "value";
          },
          format: FORMAT,
        },
      ]),
      {},
    );
    const compiled = selectors;
    const pivot = {
      by: ["region"],
      across: "channel",
      aggregate: [{ aggregate: "score", as: "value" }],
      totals: true,
    } as const;
    const model = createRemotePivotModel({
      source: withDigits(memory),
      locale: "en-US",
      fields,
      query: { pivot },
    });
    const groups = createRemoteGridModel({
      source: withDigits(memory),
      locale: "en-US",
      fields,
      columns: [{ field: "region" }, { field: "amount", aggregate: "value" }],
      query: { group: { by: pivot.by, aggregate: pivot.aggregate } },
      totals: pivot.aggregate,
    });
    models.push(model, groups, memory);
    for (const grid of [model, groups]) grid.setViewport(800, 400);
    await settle();
    const exact = write(exactly(0.1));
    expect(exact).not.toBe("0.1");
    for (const grid of [model, groups]) {
      expect(grid.textAt(0, 1)).toBe(exact);
      expect(grid.totalsRow!.cellAt(1).text).toBe(exact);
      expect(selectors).toBe(compiled);
      // "0.1" is also the formatted double, but differs from the exact decimal.
      for (const mapping of [{ text: "Low" }, { text: "0.1" }, { text: "" }, { color: "red" }]) {
        const value = { format: FORMAT, mappings: [{ value: 0.1, ...mapping }] };
        grid.update({ fields: new Proxy(compileFields({ value }), {}) });
        expect(grid.textAt(0, 1)).toBe(mapping.text ?? exact);
        expect(grid.totalsRow!.cellAt(1).text).toBe(mapping.text ?? exact);
      }
      grid.update({ fields });
      expect(grid.textAt(0, 1)).toBe(exact);
      expect(grid.totalsRow!.cellAt(1).text).toBe(exact);
    }
  });

  it("writes cells, row totals, column totals, and the grand total from the digits", async () => {
    // US in the shop has one order, of no amount: a missing result.
    const rows = table({
      id: Float64Array.from({ length: 7 }, (_, i) => i),
      region: category(["EU", "US", "EU", "US", "EU", "APAC", "US"]),
      channel: category(["web", "web", "shop", "web", "shop", "shop", "shop"]),
      amount: Float64Array.of(0.1, 0.2, 0.3, Number.NaN, 1.7, 2.5, Number.NaN),
    });
    const source = withDigits(memorySource(rows, { key: "id" }));
    const model = createRemotePivotModel({
      source,
      locale: "en-US",
      query: {
        pivot: {
          by: ["region"],
          across: "channel",
          aggregate: [{ op: "sum", field: "amount", as: "amount" }],
          totals: { row: true, columns: true },
        },
      } as never,
      aggregates: { amount: { format: FORMAT } },
    });
    models.push(model);
    model.setViewport(800, 400);
    await settle();
    // Every result, in cells, row totals, and the totals row, written from its exact value.
    const results = [];
    const missing = [];
    for (const read of [
      ...[0, 1, 2].map((row) => (c: number) => model.cellAt(row, c)),
      (c: number) => model.totalsRow!.cellAt(c),
    ])
      for (let c = 1; c < model.columnLayout.length; c++) {
        const cell = read(c);
        // A missing result keeps the source's null digits.
        if (cell.state === "missing") missing.push(cell.digits);
        if (cell.state !== "value") continue;
        results.push(cell.value);
        expect(cell.text).toBe(write(exactly(cell.value as number)));
        // The digits written are the page's to read too.
        expect(cell.digits).toBe(exactly(cell.value as number));
      }
    expect(missing.length).toBeGreaterThan(0);
    expect(missing.every((digits) => digits === null)).toBe(true);
    // EU's cells and total, the totals of each channel, and the grand total.
    expect(results).toContain(0.1);
    expect(results).toContain(0.1 + 0.2 + 0.3 + 1.7 + 2.5);
    expect(write(exactly(0.1))).not.toBe(write("0.1"));
    const raw = (await (await exportGrid(model, { values: "raw", headers: false })).text())
      .trim()
      .split(/\r?\n/);
    expect(raw.flatMap((line) => line.split(","))).toContain(exactly(0.1));
  });
});

describe("a remote pivot's digits across windows", () => {
  it("counts digits in the bytes its cache keeps, dropping blocks they fill", async () => {
    const n = 200;
    const names = Array.from({ length: n }, (_, i) => `r${String(i).padStart(3, "0")}`);
    const base = memorySource(
      table({
        id: Array.from({ length: n }, (_, i) => i),
        region: category(names),
        channel: category(names.map(() => "web")),
        amount: new Float64Array(n).fill(1),
      }),
      { key: "id" },
    );
    // Each cell's digits: 1, written with 5,000 zeros after its point.
    const long = `1.${"0".repeat(5000)}`;
    const source: GridSource = {
      schema: base.schema,
      rows: (request, signal) => base.rows(request, signal),
      async pivot(request, signal) {
        const answer = await base.pivot!(request, signal);
        return {
          ...answer,
          rows: answer.rows.map((row) => ({
            ...row,
            cellDigits: row.cells.map(
              (cell) => cell?.map((v) => (v === null ? null : long)) ?? null,
            ),
          })),
        };
      },
    };
    const model = createRemotePivotModel({
      source,
      locale: "en-US",
      blockSize: 8,
      cacheBytes: 1_000,
      settleDelay: 0,
      query: {
        pivot: {
          by: ["region"],
          across: "channel",
          aggregate: [{ op: "sum", field: "amount", as: "amount" }],
        },
      } as never,
    });
    models.push(model);
    model.setViewport(800, 200);
    await settle();
    const held = model.status.blocks;
    expect(model.textAt(0, 1)).toBe("1");
    expect(model.status.bytes).toBeGreaterThan(held * 8 * long.length);
    model.scrollTo({ top: 100 * model.rowHeight });
    await settle();
    model.scrollTo({ top: 190 * model.rowHeight });
    await settle();
    // Past the cache's bytes, the blocks near the top went: those around the view stay.
    expect(model.textAt(195, 0)).toBe("r195");
    expect(model.status.blocks).toBeLessThanOrEqual(held + 1);
  });

  it("takes totals whose digits are all missing as totals without digits", () => {
    const schema = {
      source: "t",
      version: "1",
      fields: { r: "category", n: "number" },
    } as const;
    const pivot = {
      by: ["r"],
      across: "r",
      aggregate: [{ op: "sum", field: "n", as: "sum" }],
      totals: { row: true, columns: true },
    };
    const request = (offset: number): PivotRequest => ({
      query: { version: 1, source: "t", pivot } as GridPivotQuery,
      revision: 1,
      schemaVersion: "1",
      snapshot: "s",
      offset,
      limit: 1,
    });
    // The totals are missing (a named aggregate's might be); one page's
    // cells are missing too, the other's have digits.
    const page = (offset: number, row: object): PivotWindow =>
      ({
        kind: "pivot",
        revision: 1,
        snapshot: "s",
        offset,
        length: 1,
        total: 2,
        across: ["a", "b"],
        truncated: false,
        rows: [row],
        columnTotals: [[null], [null]],
        grandTotal: [null],
        ...(offset > 0 && { columnTotalsDigits: [[null], [null]], grandTotalDigits: [null] }),
      }) as PivotWindow;
    const first = checkPivotWindow(
      page(0, { key: ["a"], cells: [[null], null], rowTotals: [null] }),
      request(0),
      schema,
    );
    const second = checkPivotWindow(
      page(1, {
        key: ["b"],
        cells: [null, [0.1]],
        rowTotals: [0.1],
        cellDigits: [null, ["0.1"]],
        rowTotalsDigits: ["0.1"],
      }),
      request(1),
      schema,
    );
    expect(second.page.digits).toEqual([null, "0.1"]);
    expect(second.meta.columnTotalsDigits).toBeNull();
    expect(sameMeta(first.meta, second.meta)).toBe(true);
  });
});

describe("checks of digits", () => {
  const schema = {
    source: "t",
    version: "1",
    fields: { id: "number", n: "number", at: "time", tag: "category" },
    key: "id",
  } as const;
  const query = { version: 1, source: "t" } as GridRecordQuery;
  const request: RowsRequest = {
    query,
    revision: 1,
    schemaVersion: "1",
    snapshot: null,
    parent: [],
    offset: 10,
    limit: 3,
    fields: ["id", "n", "at", "tag"],
  };
  const kinds = { id: "number", n: "number", at: "time", tag: "category" };
  const answer = (digits: unknown, n = Float64Array.of(1, 2.5, Number.NaN)): RowsWindow => ({
    kind: "rows",
    revision: 1,
    snapshot: "s",
    parent: [],
    offset: 10,
    length: 3,
    total: 13,
    columns: {
      id: Float64Array.of(1, 2, 3),
      n,
      at: Float64Array.of(0, 0, 0),
      tag: { codes: Int32Array.of(0, 0, 0), dictionary: ["a"] },
    },
    digits: digits as never,
  });
  const check = (digits: unknown, n?: Float64Array<ArrayBuffer>) =>
    checkWindow(answer(digits, n), request, "rows", kinds, {
      key: "id",
      fields: { other: "number" },
    });

  it("takes digits of every value, missing exactly where the value is", () => {
    const { checked } = check({ n: ["1", "2.50", null] });
    expect(checked.digits).toEqual({ n: ["1", "2.50", null] });
    // -0 and 0 are both "0"; a digit string past 2^53 stands for its nearest double.
    check(
      { n: ["-0", "9007199254740993", null] },
      Float64Array.of(0, 9007199254740992, Number.NaN),
    );
    // Fields not asked for are dropped, as their columns are.
    expect(check({ other: ["1"] }).checked.digits).toBeUndefined();
  });

  it("refuses digits that break a rule, naming the column and row", () => {
    const refused = (digits: unknown, message: RegExp) =>
      expect(() => check(digits)).toThrow(message);
    refused({ n: ["1", "2.5"] }, /has 2 digits of "n" for 3 values/);
    refused({ n: ["1", null, null] }, /has no digits for 2\.5 in "n" at row 11, though the column/);
    refused(
      { n: ["1", "2.5", "3"] },
      /has digits "3" in "n" at row 12, where the value is missing/,
    );
    refused(
      { n: ["1e0", "2.5", null] },
      /has digits "1e0" in "n" at row 10, which are no plain decimal/,
    );
    refused({ n: ["1,000", "2.5", null] }, /no plain decimal/);
    refused({ n: ["+1", "2.5", null] }, /no plain decimal/);
    refused({ n: [".5", "2.5", null] }, /no plain decimal/);
    refused(
      { n: ["1", "2.6", null] },
      /digits "2\.6" for 2\.5 in "n" at row 11, whose nearest double it is not/,
    );
    refused({ n: [1, "2.5", null] }, /digits that are no string in "n" at row 10/);
    refused({ at: ["0", "0", "0"] }, /digits of "at", which is a time field/);
    refused({ tag: ["0", "0", "0"] }, /digits of "tag", which is a category field/);
    refused(["1"], /digits: is not an object/);
  });

  it("takes digits of a groups window's keys, but not of bins", () => {
    const grouped = {
      ...request,
      query: {
        ...query,
        group: { by: ["n"], aggregate: [{ op: "sum", field: "n", as: "s" }] },
      } as GridRecordQuery,
    };
    const binned = {
      ...grouped,
      query: {
        ...grouped.query,
        group: { ...grouped.query.group!, by: [{ field: "n", bin: { step: 1 } }] },
      },
    } as typeof grouped;
    const window = {
      kind: "groups",
      revision: 1,
      snapshot: "s",
      parent: [],
      offset: 10,
      length: 1,
      total: 11,
      columns: { n: Float64Array.of(1), s: Float64Array.of(1) },
      rowCounts: Float64Array.of(1),
      childCounts: Float64Array.of(1),
    } as const;
    const kinds = { n: "number", s: "number" };
    checkWindow({ ...window, digits: { s: ["1"] } }, grouped, "groups", kinds);
    checkWindow({ ...window, digits: { n: ["1"] } }, grouped, "groups", kinds);
    expect(() =>
      checkWindow({ ...window, digits: { n: ["2"] } }, grouped, "groups", kinds),
    ).toThrow(/digits "2" for 1 in "n" at row 10, whose nearest double it is not/);
    expect(() => checkWindow({ ...window, digits: { n: ["1"] } }, binned, "groups", kinds)).toThrow(
      /digits of "n", whose groups are bins/,
    );
  });

  it("refuses a pivot's rows keyed alike, naming the fields, as a key past 2^53 meets another", () => {
    const pivot = { by: ["account"], across: "kind", aggregate: [{ op: "count", as: "n" }] };
    const request = {
      query: { version: 1, source: "t", pivot } as GridPivotQuery,
      revision: 1,
      schemaVersion: "1",
      snapshot: null,
      offset: 0,
      limit: 10,
    } satisfies PivotRequest;
    // As JSON reads them: 9007199254740993 and 9007199254740992 are one double.
    const answer = (keys: number[]): PivotWindow => ({
      kind: "pivot",
      revision: 1,
      snapshot: "s1",
      offset: 0,
      length: keys.length,
      total: keys.length,
      across: ["a"],
      truncated: false,
      rows: keys.map((key) => ({ key: [key], cells: [[1]] })),
    });
    const schema = { fields: { account: "number", kind: "category" } } as const;
    checkPivotWindow(answer([1, 2]), request, schema as never);
    expect(() =>
      checkPivotWindow(answer([JSON.parse("9007199254740993"), 2 ** 53]), request, schema as never),
    ).toThrow('has the row [9007199254740992] of "account" twice');
  });

  it("checks totals' digits as windows'", () => {
    const totals: TotalsRequest = {
      query,
      revision: 1,
      schemaVersion: "1",
      snapshot: "s",
      aggregate: [
        { op: "sum", field: "n", as: "sum" },
        { op: "max", field: "at", as: "last" },
      ],
    };
    const of = (digits: unknown): TotalsAnswer => ({
      revision: 1,
      snapshot: "s",
      columns: { sum: Float64Array.of(18014398509481988), last: Float64Array.of(5) },
      digits: digits as never,
    });
    expect(checkTotals(of({ sum: ["18014398509481989"] }), totals, schema).digits).toEqual({
      sum: ["18014398509481989"],
    });
    expect(() => checkTotals(of({ sum: ["1"] }), totals, schema)).toThrow(
      /digits "1" for 18014398509481988 in "sum" at row 0, whose nearest/,
    );
    expect(() => checkTotals(of({ last: ["5"] }), totals, schema)).toThrow(
      /digits of "last", a time/,
    );
  });

  it("checks a pivot's digits, aggregate by aggregate across the answer", () => {
    const pivotSchema = {
      source: "t",
      version: "1",
      fields: { r: "category", n: "number" },
    } as const;
    const pivot = {
      by: ["r"],
      across: "r",
      aggregate: [
        { op: "sum", field: "n", as: "sum" },
        { op: "count", as: "count" },
      ],
      totals: { row: true, columns: true },
    };
    const request: PivotRequest = {
      query: { version: 1, source: "t", pivot } as GridPivotQuery,
      revision: 1,
      schemaVersion: "1",
      snapshot: null,
      offset: 0,
      limit: 10,
    };
    const window = (extra: object): PivotWindow =>
      ({
        kind: "pivot",
        revision: 1,
        snapshot: "s",
        offset: 0,
        length: 2,
        total: 2,
        across: ["a", "b"],
        truncated: false,
        rows: [
          { key: ["a"], cells: [[0.1, 1], null], rowTotals: [0.1, 1] },
          { key: ["b"], cells: [null, [null, 1]], rowTotals: [null, 1] },
        ],
        columnTotals: [
          [0.1, 1],
          [null, 1],
        ],
        grandTotal: [0.1, 2],
        ...extra,
      }) as PivotWindow;
    const digits = (rows: unknown[], columns: unknown, grand: unknown) => {
      const base = window({});
      return window({
        rows: base.rows.map((row, r) => ({ ...row, ...(rows[r] as object) })),
        columnTotalsDigits: columns,
        grandTotalDigits: grand,
      });
    };
    const good = digits(
      [
        { cellDigits: [["0.1", null], null], rowTotalsDigits: ["0.1", null] },
        { cellDigits: [null, [null, null]], rowTotalsDigits: [null, null] },
      ],
      [
        ["0.1", null],
        [null, null],
      ],
      ["0.1", null],
    );
    const { page, meta } = checkPivotWindow(good, request, pivotSchema);
    expect(page.digits).toEqual(["0.1", null, null, null, null, null, null, null]);
    expect(page.rowTotalsDigits).toEqual(["0.1", null, null, null]);
    expect(meta.columnTotalsDigits).toEqual(["0.1", null, null, null]);
    expect(meta.grandTotalDigits).toEqual(["0.1", null]);
    expect(checkPivotWindow(window({}), request, pivotSchema).page.digits).toBeNull();
    const refused = (answer: PivotWindow, message: RegExp) =>
      expect(() => checkPivotWindow(answer, request, pivotSchema)).toThrow(message);
    // "sum" has digits in a cell, so every one of its results needs them.
    refused(
      digits([{ cellDigits: [["0.1", null], null] }], undefined, undefined),
      /no digits for 0\.1 in "sum" of the totals of row 0, though/,
    );
    refused(
      digits(
        [
          {
            cellDigits: [
              ["0.1", null],
              ["1", null],
            ],
          },
        ],
        undefined,
        undefined,
      ),
      /digits in row 0 under "b", which no row holds/,
    );
    refused(
      digits([{ cellDigits: [["0.2", null], null] }], undefined, undefined),
      /digits "0\.2" for 0\.1 in "sum" of row 0 under "a", whose nearest double/,
    );
    refused(
      digits([{ cellDigits: [["0.1"], null] }], undefined, undefined),
      /has 1 digits in row 0/,
    );
  });
});
