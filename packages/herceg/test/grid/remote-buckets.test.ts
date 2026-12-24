// Remote grid queries grouping times by calendar buckets and numbers by
// bins: their checks, the reference source's groups, conditions, and a
// grouped model's headers, selection, expansion, and reset on a new
// calendar. Expected keys are written out by hand.

import { afterEach, describe, expect, it } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { compileFields } from "../../src/fields.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { validateGridQuery } from "../../src/grid/pivot-query.ts";
import type { GridRecordQuery } from "../../src/grid/query.ts";
import { createRemoteGridModel, type RemoteGridModelOptions } from "../../src/grid/remote.ts";
import { remoteSelectionStore } from "../../src/grid/remote-selection.ts";
import {
  type GridSource,
  type GroupPath,
  groupCondition,
  type RowsRequest,
  type RowsWindow,
} from "../../src/grid/source.ts";

const at = (iso: string) => Date.parse(iso);
const DAY = 86_400_000;

/** Novi's orders: six, twenty days apart from 1 January 2025 UTC. */
const orders = () =>
  table({
    id: [1, 2, 3, 4, 5, 6],
    placed: time([0, 20, 40, 60, 80, 100].map((d) => Date.UTC(2025, 0, 1) + d * DAY)),
    region: category(["N", "S", "N", "S", "N", "S"]),
    amount: [10, 20, 30, 40, 50, 60],
  });

const signal = new AbortController().signal;

/** A window of a query's groups or rows under `parent`, from a new snapshot. */
const ask = (source: GridSource, query: object, parent: GroupPath = [], fields: string[] = []) =>
  source.rows(
    {
      query: { version: 1, source: source.schema.source, ...query } as GridRecordQuery,
      revision: 1,
      schemaVersion: source.schema.version,
      snapshot: null,
      parent,
      offset: 0,
      limit: 100,
      fields,
    },
    signal,
  );

/** A window's columns as plain values, missing ones null. */
const values = (answer: RowsWindow) =>
  Object.fromEntries(
    Object.entries(answer.columns).map(([name, column]) => [
      name,
      column instanceof Float64Array
        ? Array.from(column, (v) => (Number.isNaN(v) ? null : v))
        : Array.from(column.codes, (code) => (code < 0 ? null : column.dictionary[code])),
    ]),
  );

const SUMS = [{ op: "sum", field: "amount", as: "sales" }] as const;

describe("grid queries of calendar buckets and bins", () => {
  const schema = memorySource(orders(), { key: "id" }).schema;
  const check = (query: object) =>
    validateGridQuery({ version: 1, source: "memory", ...query }, schema);

  it("take Novi's query grouped by the month of placed", async () => {
    const source = memorySource(orders(), { key: "id" });
    const query = {
      version: 1,
      source: source.schema.source,
      group: { by: [{ field: "placed", unit: "month" }], aggregate: SUMS },
    } as const;
    expect(validateGridQuery(query, source.schema)).toEqual(query);
    const answer = await ask(source, query);
    expect(values(answer)).toEqual({
      placed: [
        at("2025-01-01T00:00Z"),
        at("2025-02-01T00:00Z"),
        at("2025-03-01T00:00Z"),
        at("2025-04-01T00:00Z"),
      ],
      sales: [30, 30, 90, 60],
    });
    expect(answer.kind === "groups" && Array.from(answer.rowCounts)).toEqual([2, 1, 2, 1]);
    // March's rows, in table order.
    const march = await ask(source, query, [at("2025-03-01T00:00Z")], ["id", "placed"]);
    expect(values(march).id).toEqual([4, 5]);
  });

  it("are JSON, the calendar kept only as given, descriptors frozen", () => {
    const query = check({
      timeZone: "America/New_York",
      weekStart: "sun",
      group: {
        by: [
          "region",
          { field: "placed", unit: "week" },
          { field: "amount", bin: { step: 25, origin: 5 } },
        ],
        aggregate: [{ op: "count", as: "n" }],
        sort: [{ field: "placed", order: "descending" }],
      },
    });
    expect(JSON.parse(JSON.stringify(query))).toEqual(query);
    expect(query.group!.by[1]).toEqual({ field: "placed", unit: "week" });
    expect(
      Object.isFrozen(query.group!.by[2]) &&
        Object.isFrozen((query.group!.by[2] as { bin: object }).bin),
    ).toBe(true);
    expect("timeZone" in check({ group: { by: ["region"], aggregate: [] } })).toBe(false);
  });

  it("refuse a wrong kind, unit, zone, week start, or step, and a unit with a bin", () => {
    const bad = (query: object, message: RegExp) => expect(() => check(query)).toThrow(message);
    const by = (...levels: unknown[]) => ({ group: { by: levels, aggregate: [] } });
    bad(
      by({ field: "amount", unit: "month" }),
      /group\.by\[0\]\.unit: "amount" is a number field; calendar units group time fields, and bins number fields/,
    );
    bad(
      by({ field: "region", unit: "month" }),
      /group\.by\[0\]\.unit: "region" is a category field/,
    );
    bad(
      by({ field: "placed", bin: { step: DAY } }),
      /group\.by\[0\]\.bin: "placed" is a time field; bins group number fields, and calendar units time fields/,
    );
    bad(
      by({ field: "placed", unit: "fortnight" }),
      /group\.by\[0\]\.unit: expected "year", "quarter", "month", "week", "day", "hour", or "minute"; received "fortnight"/,
    );
    bad(
      by({ field: "placed", unit: "month", bin: { step: 1 } }),
      /group\.by\[0\]: has "unit" and "bin"/,
    );
    bad(by({ field: "placed" }), /group\.by\[0\]: has no "unit" or "bin"/);
    bad(
      by({ field: "placed", unit: "month", zone: "UTC" }),
      /group\.by\[0\]: unknown property "zone"/,
    );
    bad(
      by({ field: "nope", unit: "month" }),
      /group\.by\[0\]: no field "nope" in "memory"; group by one of "id", "placed", "region", or "amount"/,
    );
    bad(
      by(3),
      /group\.by\[0\]: expected a field's name, \{"field", "unit"\}, or \{"field", "bin"\}; received 3/,
    );
    bad(
      by("region", { field: "region", bin: { step: 1 } }),
      /group\.by\[1\]\.bin: "region" is a category field/,
    );
    bad(
      by("placed", { field: "placed", unit: "day" }),
      /group\.by\[1\]: groups by "placed" again; group by a field once/,
    );
    for (const step of [0, -25, Number.POSITIVE_INFINITY, "25", null])
      bad(
        by({ field: "amount", bin: { step } }),
        /group\.by\[0\]\.bin\.step: expected a positive, finite number/,
      );
    bad(
      by({ field: "amount", bin: { step: 1, origin: "0" } }),
      /bin\.origin: expected a finite number/,
    );
    bad(by({ field: "amount", bin: { step: 1, offset: 0 } }), /bin: unknown property "offset"/);
    for (const zone of ["local", "+05:00", "Mars/Olympus", ""])
      bad(
        { timeZone: zone },
        /timeZone: expected "UTC" or an IANA time zone, such as "America\/New_York"/,
      );
    bad({ timeZone: "local" }, /a server has no "local" zone, so give the browser's by name/);
    bad(
      { weekStart: "monday" },
      /weekStart: expected "sun", "mon", "tue", "wed", "thu", "fri", or "sat"; received "monday"/,
    );
  });

  it("turn a bucket, a bin, and their missing groups into conditions", () => {
    const by = [
      "region",
      { field: "placed", unit: "month" },
      { field: "amount", bin: { step: 25 } },
    ] as const;
    const calendar = { timeZone: "America/New_York", weekStart: "sun" } as const;
    expect(groupCondition(by, ["N", at("2025-01-01T05:00Z"), 25], calendar)).toEqual([
      "and",
      ["==", ["field", "region"], "N"],
      [
        "==",
        ["bucket", ["field", "placed"], "month", "America/New_York", "sun"],
        at("2025-01-01T05:00Z"),
      ],
      ["and", [">=", ["field", "amount"], 25], ["<", ["field", "amount"], 50]],
    ]);
    expect(groupCondition(by, ["N", null, null], calendar)).toEqual([
      "and",
      ["==", ["field", "region"], "N"],
      ["missing", ["bucket", ["field", "placed"], "month", "America/New_York", "sun"]],
      [
        "or",
        ["missing", ["field", "amount"]],
        [">", ["field", "amount"], Number.MAX_VALUE],
        ["<", ["field", "amount"], -Number.MAX_VALUE],
      ],
    ]);
    // A key that starts no bucket or bin is no group's.
    expect(() => groupCondition(by, ["N", at("2025-01-01T00:00Z")], calendar)).toThrow(
      /starts no month of "placed" in America\/New_York/,
    );
    expect(() => groupCondition([by[2]], [10])).toThrow(
      /10 starts no bin of "amount" 25 wide from 0/,
    );
  });
});

describe("the reference source's buckets and bins", () => {
  it("put a time in its zone's month, the repeated hour in one bucket, and dates past the ends in none", async () => {
    const source = memorySource(
      table({
        id: [1, 2, 3, 4, 5],
        t: time([
          at("2025-02-01T03:00Z"), // 22:00 on 31 January in New York
          at("2025-11-02T05:30Z"), // 01:30 EDT
          at("2025-11-02T06:30Z"), // 01:30 EST
          Number.NaN,
          8.64e15 + 1,
        ]),
      }),
      { key: "id" },
    );
    const month = await ask(source, {
      timeZone: "America/New_York",
      group: { by: [{ field: "t", unit: "month" }], aggregate: [{ op: "count", as: "n" }] },
    });
    expect(values(month)).toEqual({
      t: [at("2025-01-01T05:00Z"), at("2025-11-01T04:00Z"), null],
      n: [1, 2, 2],
    });
    const hour = await ask(source, {
      timeZone: "America/New_York",
      group: { by: [{ field: "t", unit: "hour" }], aggregate: [{ op: "count", as: "n" }] },
    });
    expect(values(hour)).toEqual({
      t: [at("2025-02-01T03:00Z"), at("2025-11-02T05:00Z"), null],
      n: [1, 2, 2],
    });
    // In UTC the first is February's.
    const utc = await ask(source, {
      group: { by: [{ field: "t", unit: "month" }], aggregate: [{ op: "count", as: "n" }] },
    });
    expect(values(utc).t).toEqual([at("2025-02-01T00:00Z"), at("2025-11-01T00:00Z"), null]);
  });

  it("bin numbers from zero, missing and infinite ones in the missing bin, sorted by start", async () => {
    const amounts = [
      -25,
      -0,
      0,
      24.999999999999996,
      25,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];
    const source = memorySource(
      table({ id: amounts.map((_, i) => i), v: Float64Array.from(amounts) }),
      { key: "id" },
    );
    const group = (sort?: object) => ({
      group: {
        by: [{ field: "v", bin: { step: 25 } }],
        aggregate: [{ op: "count", as: "n" }],
        ...(sort && { sort: [sort] }),
      },
    });
    expect(values(await ask(source, group()))).toEqual({ v: [-25, 0, 25, null], n: [1, 3, 1, 3] });
    expect(values(await ask(source, group({ field: "v", order: "descending" })))).toEqual({
      v: [25, 0, -25, null],
      n: [1, 3, 1, 3],
    });
    // A bin's rows, and none under a bin no row is in.
    expect(values(await ask(source, group(), [0], ["id"])).id).toEqual([1, 2, 3]);
    expect((await ask(source, group(), [50], ["id"])).total).toBe(0);
    // From an origin.
    const shifted = await ask(source, {
      group: {
        by: [{ field: "v", bin: { step: 25, origin: 5 } }],
        aggregate: [{ op: "count", as: "n" }],
      },
    });
    expect(values(shifted)).toEqual({ v: [-45, -20, 5, null], n: [1, 2, 2, 3] });
  });

  it("put 0.3 in the bin it starts, and refuse bins numbers cannot hold only where rows are kept", async () => {
    const source = memorySource(
      table({ id: [1, 2, 3, 4], v: [0.29999999999999993, 0.3, 0.30000000000000004, 1e300] }),
      { key: "id" },
    );
    const bins = (step: number, filter?: unknown) =>
      ask(source, {
        ...(filter !== undefined && { filter }),
        group: { by: [{ field: "v", bin: { step } }], aggregate: [{ op: "count", as: "n" }] },
      } as never);
    const small = ["<", ["field", "v"], 1];
    expect(values(await bins(0.1, small))).toEqual({ v: [0.2, 0.3], n: [1, 2] });
    // 1e300 has no bin 0.1 wide that numbers can hold, so the query is
    // refused while that row is kept, and taken once the filter drops it.
    await expect(bins(0.1)).rejects.toMatchObject({
      code: "unsupported-query",
      message: expect.stringMatching(
        /"v" holds 1e\+300, whose bin 0\.1 wide has no two edges numbers can hold; give a wider step/,
      ),
    });
    await expect(bins(1e-300, small)).rejects.toMatchObject({
      code: "unsupported-query",
      message: expect.stringMatching(/whose bin 1e-300 wide has no two edges/),
    });
  });

  it("refuse a parent key that starts no bucket, and locate a record in its bucket", async () => {
    const source = memorySource(orders(), { key: "id" });
    const query = {
      version: 1,
      source: "memory",
      timeZone: "America/New_York",
      group: { by: [{ field: "placed", unit: "month" }, "region"], aggregate: [] },
    } as GridRecordQuery;
    await expect(ask(source, query, [at("2025-03-01T00:00Z")])).rejects.toMatchObject({
      code: "invalid-query",
      message: expect.stringMatching(/starts none of the groups of "placed"/),
    });
    const first = await ask(source, query);
    const located = await source.locate!(
      { query, revision: 1, schemaVersion: "1", snapshot: first.snapshot, key: 5 },
      signal,
    );
    // The first order is on 31 December in New York, so March is the fourth
    // month, and order 5 is its first in region N.
    expect(located.ancestors).toEqual([
      { parent: [], offset: 3 },
      { parent: [at("2025-03-01T05:00Z")], offset: 0 },
    ]);
    expect(located.address).toEqual({ parent: [at("2025-03-01T05:00Z"), "N"], offset: 0 });
  });

  it("total fields the grouped query does not read", async () => {
    const source = memorySource(orders(), { key: "id" });
    const query = {
      version: 1,
      source: "memory",
      group: { by: [{ field: "placed", unit: "month" }], aggregate: [{ op: "count", as: "n" }] },
    } as GridRecordQuery;
    const first = await ask(source, query);
    const totals = await source.totals(
      {
        query,
        revision: 1,
        schemaVersion: source.schema.version,
        snapshot: first.snapshot,
        aggregate: [{ op: "sum", field: "amount", as: "sales" }],
      },
      signal,
    );
    expect(Array.from(totals.columns.sales as Float64Array)).toEqual([210]);
  });

  it("borrow the source's columns rather than copy its rows", async () => {
    const data = orders();
    const source = memorySource(data, { key: "id" });
    const before = data.numbers("amount");
    await ask(source, { group: { by: [{ field: "placed", unit: "year" }], aggregate: SUMS } });
    expect(data.numbers("amount").buffer).toBe(before.buffer);
  });
});

describe("remote grids grouped by buckets", () => {
  const models: { dispose(): void }[] = [];
  afterEach(() => {
    for (const m of models.splice(0)) m.dispose();
  });
  const settle = async () => {
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const grid = (options: Partial<RemoteGridModelOptions> = {}, data = orders()) => {
    const source = memorySource(data, { key: "id" });
    const m = createRemoteGridModel({
      source,
      columns: [{ field: "placed" }, { field: "region" }, { field: "amount", aggregate: "sales" }],
      locale: "en-US",
      timeZone: "UTC",
      ...options,
    } as never);
    m.setViewport(600, 600);
    models.push(m);
    return m;
  };
  const header = (m: ReturnType<typeof grid>, rows: number) =>
    Array.from({ length: rows }, (_, i) => m.textAt(i, 0));

  it("write each unit's bucket whole, in the query's zone", async () => {
    const units: [string, string[]][] = [
      ["year", ["2025 (6)"]],
      ["quarter", ["Q1 2025 (5)", "Q2 2025 (1)"]],
      ["month", ["Jan 2025 (2)", "Feb 2025 (1)", "Mar 2025 (2)", "Apr 2025 (1)"]],
      ["week", ["Week of Dec 30, 2024 (1)", "Week of Jan 20, 2025 (1)"]],
      ["day", ["Jan 1, 2025 (1)", "Jan 21, 2025 (1)"]],
      ["hour", ["Jan 1, 2025, 00:00 (1)", "Jan 21, 2025, 00:00 (1)"]],
      ["minute", ["Jan 1, 2025, 00:00 (1)", "Jan 21, 2025, 00:00 (1)"]],
    ];
    for (const [unit, expected] of units) {
      const m = grid({
        query: { group: { by: [{ field: "placed", unit }], aggregate: SUMS } } as never,
      });
      await settle();
      expect(header(m, expected.length), unit).toEqual(expected);
    }
    // New York's clock: the first order is on 31 December, at 19:00.
    const m = grid({
      query: {
        timeZone: "America/New_York",
        group: { by: [{ field: "placed", unit: "hour" }], aggregate: SUMS },
      } as never,
    });
    await settle();
    expect(m.textAt(0, 0)).toBe("Dec 31, 2024, 19:00 (1)");
    // A week in the grid's words, around its first day.
    const weeks = grid({
      query: { group: { by: [{ field: "placed", unit: "week" }], aggregate: SUMS } } as never,
      messages: { week: (start: string) => `Woche ab ${start}` },
    });
    await settle();
    expect(header(weeks, 2)).toEqual(["Woche ab Dec 30, 2024 (1)", "Woche ab Jan 20, 2025 (1)"]);
    // A week the field's display maps is written as the mapping says.
    const mapped = grid({
      query: { group: { by: [{ field: "placed", unit: "week" }], aggregate: SUMS } } as never,
      fields: compileFields({
        placed: { mappings: [{ value: Date.UTC(2024, 11, 30), text: "Holiday week" }] },
      }),
      messages: { week: (start: string) => `Woche ab ${start}` },
    });
    await settle();
    expect(header(mapped, 2)).toEqual(["Holiday week (1)", "Woche ab Jan 20, 2025 (1)"]);
    // Even where the mapping's text is the start's own; a mapping of color alone writes none.
    const same = grid({
      query: { group: { by: [{ field: "placed", unit: "week" }], aggregate: SUMS } } as never,
      fields: compileFields({
        placed: {
          mappings: [
            { value: Date.UTC(2024, 11, 30), text: "Dec 30, 2024" },
            { value: Date.UTC(2025, 0, 20), color: "#c00" },
          ],
        },
      }),
      messages: { week: (start: string) => `Woche ab ${start}` },
    });
    await settle();
    expect(header(same, 2)).toEqual(["Dec 30, 2024 (1)", "Woche ab Jan 20, 2025 (1)"]);
  });

  it("write bins as [lo, hi) and missing keys as the field's display says", async () => {
    const data = table({
      id: [1, 2, 3],
      placed: time([0, Number.NaN, DAY]),
      region: category(["N", "S", "N"]),
      amount: [0.05, 7, Number.NaN],
    });
    const m = grid(
      {
        query: {
          group: { by: [{ field: "amount", bin: { step: 0.125 } }], aggregate: SUMS },
        } as never,
      },
      data,
    );
    await settle();
    expect(header(m, 3)).toEqual(["[0, 0.125) (1)", "[7, 7.125) (1)", "(missing) (1)"]);
    const shown = grid(
      {
        fields: compileFields({
          amount: { format: { style: "currency", currency: "USD" }, missing: "no amount" },
          placed: { missing: "undated" },
        }),
        query: {
          group: {
            by: [
              { field: "amount", bin: { step: 5 } },
              { field: "placed", unit: "month" },
            ],
            aggregate: SUMS,
          },
        } as never,
      },
      data,
    );
    shown.setExpanded([0], true);
    shown.setExpanded([5], true);
    await settle();
    expect(header(shown, 5)).toEqual([
      "[$0.00, $5.00) (1)",
      "Jan 1970 (1)",
      "[$5.00, $10.00) (1)",
      "undated (1)",
      "no amount (1)",
    ]);
  });

  it("write keys in the column's or the display's format, the unit's only by default", async () => {
    const month = { group: { by: [{ field: "placed", unit: "month" }], aggregate: SUMS } };
    const fields = compileFields({ placed: { format: { time: "%Y/%m" } } });
    const shown = grid({ query: month as never, fields });
    const columned = grid({
      query: month as never,
      fields,
      columns: [{ field: "placed", format: { time: "%Y-%m" } }, { field: "region" }],
    });
    // Months of the Gregorian calendar, whatever the locale's.
    const thai = grid({ query: month as never, locale: "th-TH" });
    await settle();
    expect(header(shown, 2)).toEqual(["2025/01 (2)", "2025/02 (1)"]);
    expect(header(columned, 2)).toEqual(["2025-01 (2)", "2025-02 (1)"]);
    expect(header(thai, 2)).toEqual(["ม.ค. 2025 (2)", "ก.พ. 2025 (1)"]);
    // Weeks' month names too: January's in Persian, not Dey's.
    const persian = grid({
      query: { group: { by: [{ field: "placed", unit: "week" }], aggregate: SUMS } } as never,
      locale: "fa-IR",
    });
    await settle();
    const monthName = (m: number) =>
      new Intl.DateTimeFormat("fa-IR-u-ca-gregory", { month: "short", timeZone: "UTC" }).format(
        Date.UTC(2025, m, 6),
      );
    expect(persian.textAt(0, 0)).toMatch(new RegExp(`^Week of ${monthName(-1)} 30, 2024 `));
    expect(persian.textAt(1, 0)).toMatch(new RegExp(`^Week of ${monthName(0)} 20, 2025 `));
    // Edges finer than 20 decimals are told apart in scientific notation.
    const fine = grid(
      {
        query: {
          group: { by: [{ field: "amount", bin: { step: 1e-21 } }], aggregate: [] },
        } as never,
        columns: [{ field: "amount" }],
      },
      table({
        id: [1, 2, 3],
        placed: time([0, 0, 0]),
        region: category(["N", "N", "N"]),
        amount: [0, 1e-21, 0.0000071234567890123425],
      }),
    );
    await settle();
    // Each edge to as many digits as tell it apart, near the last bin numbers can hold too.
    expect(header(fine, 3)).toEqual([
      "[0E0, 1E-21) (1)",
      "[1E-21, 2E-21) (1)",
      "[7.1234567890123425E-6, 7.123456789012343E-6) (1)",
    ]);
  });

  it("sort groups by their start, select a bucket by its condition, and expand into it", async () => {
    const store = remoteSelectionStore(memorySource(orders(), { key: "id" }).schema);
    const query = {
      filter: [">", ["field", "amount"], 15],
      timeZone: "America/New_York",
      group: { by: [{ field: "placed", unit: "month" }], aggregate: SUMS },
    };
    const m = grid({ query: query as never, selectionStore: store });
    await settle();
    expect(header(m, 4)).toEqual(["Jan 2025 (1)", "Feb 2025 (1)", "Mar 2025 (2)", "Apr 2025 (1)"]);
    m.cycleSort("placed");
    await settle();
    expect(m.query.group?.sort).toEqual([{ field: "placed", order: "ascending" }]);
    m.cycleSort("placed");
    await settle();
    expect(header(m, 2)).toEqual(["Apr 2025 (1)", "Mar 2025 (2)"]);
    m.select(1, "only");
    expect(store.get("grid-rows")).toEqual({
      kind: "matching",
      where: [
        "and",
        [">", ["field", "amount"], 15],
        [
          "==",
          ["bucket", ["field", "placed"], "month", "America/New_York", "mon"],
          at("2025-03-01T05:00Z"),
        ],
      ],
      include: [],
      except: [],
    });
    m.setExpanded([at("2025-03-01T05:00Z")], true);
    await settle();
    expect(m.rowCount).toBe(6);
    // Rows follow the sort too, latest first.
    expect([m.keyAt(2), m.keyAt(3)]).toEqual([5, 4]);
    expect(m.isSelected(2) && m.isSelected(3) && !m.isSelected(4)).toBe(true);
    // Another calendar is another grouping: nothing stays expanded, and the
    // bucket selected is no longer shown as a group's.
    m.setQuery({ ...query, timeZone: "UTC" } as never);
    await settle();
    expect(m.isExpanded([at("2025-03-01T05:00Z")])).toBe(false);
    expect(m.rowCount).toBe(4);
  });

  it("refuse a source's group key that starts no bucket", async () => {
    const memory = memorySource(orders(), { key: "id" });
    const source: GridSource = {
      schema: memory.schema,
      async rows(request: RowsRequest, abort: AbortSignal) {
        const answer = await memory.rows(request, abort);
        if (answer.kind !== "groups") return answer;
        const placed = (answer.columns.placed as Float64Array).slice();
        placed[0]! += 1;
        return { ...answer, columns: { ...answer.columns, placed } };
      },
    };
    const m = grid({
      source,
      query: { group: { by: [{ field: "placed", unit: "month" }], aggregate: SUMS } } as never,
    } as never);
    await settle();
    expect(m.status.error?.message).toMatch(/keyed 1735689600001, which starts none of its groups/);
  });
});
