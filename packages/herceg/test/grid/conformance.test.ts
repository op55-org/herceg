// The reference source passes the conformance fixtures, and the checker
// catches sources that answer otherwise.

import { describe, expect, it } from "vitest";
import { type ColumnInput, category, time } from "../../src/data/column.ts";
import { type Table, table } from "../../src/data/table.ts";
import {
  type ConformanceDriver,
  checkGridSource,
  type FixtureAssumptions,
  type FixtureColumn,
  type FixtureValue,
  GRID_SOURCE_FIXTURES,
  type SourceFixture,
} from "../../src/grid/conformance.ts";
import { type MemorySource, memorySource } from "../../src/grid/memory.ts";
import type { PivotWindow } from "../../src/grid/pivot-source.ts";
import {
  aggregateAs,
  aggregateKind,
  type GridAggregate,
  type GridSchema,
} from "../../src/grid/query.ts";
import type { GridSource, RowsRequest, RowsWindow } from "../../src/grid/source.ts";

function number(value: FixtureValue): number {
  if (value === null) return Number.NaN;
  if (typeof value === "object")
    return value.number === "+infinity" ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  return value as number;
}

function input({ kind, values }: FixtureColumn): ColumnInput {
  if (kind === "category") return category(values as (string | null)[]);
  const numbers = Float64Array.from(values, number);
  return kind === "time" ? time(numbers) : numbers;
}

const tables = new WeakMap<GridSource, Table>();

const memory: ConformanceDriver = {
  install(fixture) {
    const data = table(
      Object.fromEntries(
        Object.entries(fixture.columns).map(([name, column]) => [name, input(column)]),
      ),
    ) as unknown as Table;
    const source = memorySource(data, { key: fixture.key, name: "fixture" });
    tables.set(source, data);
    return source;
  },
  insert(source, rows) {
    const data = tables.get(source)!;
    data.append(
      Object.fromEntries(
        Object.entries(rows).map(([name, values]) => [
          name,
          data.kind(name) === "category" ? values : values.map(number),
        ]),
      ) as never,
    );
  },
  remove(source) {
    (source as MemorySource).dispose();
  },
};

/** Steps that assume what `fails` says a source does not declare. */
function assuming(fails: (assumes: FixtureAssumptions) => boolean): number {
  return GRID_SOURCE_FIXTURES.flatMap(({ steps }) => steps).filter(
    (step) => "assumes" in step && step.assumes !== undefined && fails(step.assumes),
  ).length;
}

/**
 * The in-memory source declaring `declared`, its rows requests changed by
 * `change`, and with `finite`, its fixtures' infinities stored as missing.
 */
function declaring(
  declared: Partial<GridSchema>,
  {
    change,
    finite = false,
  }: { change?: (request: RowsRequest) => RowsRequest; finite?: boolean } = {},
): ConformanceDriver {
  return {
    ...memory,
    async install(fixture) {
      const columns = Object.fromEntries(
        Object.entries(fixture.columns).map(([name, column]) => [
          name,
          finite
            ? { ...column, values: column.values.map((v) => (typeof v === "object" ? null : v)) }
            : column,
        ]),
      );
      const source = (await memory.install({ ...fixture, columns })) as MemorySource;
      const wrapper: GridSource = {
        schema: { ...source.schema, ...declared },
        rows: (request, signal) => source.rows(change ? change(request) : request, signal),
        totals: (request, signal) => source.totals(request, signal),
        pivot: (request, signal) => source.pivot(request, signal),
        release: (snapshot) => source.release(snapshot),
      };
      tables.set(wrapper, tables.get(source)!);
      return wrapper;
    },
    remove: () => {},
  };
}

describe("grid source conformance", () => {
  it("covers each topic", () => {
    expect(new Set(GRID_SOURCE_FIXTURES.map(({ topic }) => topic))).toEqual(
      new Set(["missing", "strings", "time", "groups", "pagination", "pivots"]),
    );
  });

  it("is met by the in-memory source", async () => {
    const report = await checkGridSource(memory);
    expect(report.failures).toEqual([]);
    expect(report.checked).toBeGreaterThan(30);
    expect(report.skipped).toBe(0);
    // Only the steps for sources without infinities do not apply.
    expect(report.notApplicable).toBe(assuming(({ infinities }) => infinities === false));
    expect(report.notApplicable).toBeGreaterThan(0);
  });

  it("holds a source with its own text order and equality to consistency instead", async () => {
    const own = { textOrder: "source", textEquality: "source" } as const;
    const report = await checkGridSource(declaring(own));
    expect(report.failures).toEqual([]);
    expect(report.notApplicable).toBe(
      assuming(
        (a) => a.textOrder === "utf16" || a.textEquality === "identical" || a.infinities === false,
      ),
    );
    // `==` finding labels its groups keep apart (a case-insensitive filter over identical groups).
    const loose = (request: RowsRequest): RowsRequest => {
      const filter = request.query.filter;
      return Array.isArray(filter) && filter[0] === "==" && typeof filter[2] === "string"
        ? {
            ...request,
            query: {
              ...request.query,
              filter: ["in", filter[1], filter[2], filter[2].toUpperCase()] as never,
            },
          }
        : request;
    };
    for (const declared of [own, {}])
      expect(
        (await checkGridSource(declaring(declared, { change: loose }))).failures.map(
          ({ problem }) => problem,
        ),
      ).toContain('== "b" finds [1,2], where its group has [1]');
    // Ties reversed when sorting descending: a label in two places, or runs
    // that are not the groups.
    const ties: SourceFixture = {
      name: "ties",
      topic: "strings",
      description: "Two rows of one label.",
      key: "id",
      columns: {
        id: { kind: "number", values: [1, 2, 3, 4] },
        s: { kind: "category", values: ["a", "b", "a", null] },
      },
      steps: [{ labels: "s" }],
    };
    const reversed = (request: RowsRequest): RowsRequest =>
      request.query.sort?.[0]?.order === "descending"
        ? {
            ...request,
            query: {
              ...request.query,
              sort: [...request.query.sort, { field: "id", order: "descending" }],
            },
          }
        : request;
    const problems = async (declared: Partial<GridSchema>) =>
      (await checkGridSource(declaring(declared, { change: reversed }), [ties])).failures.map(
        ({ problem }) => problem,
      );
    expect(await problems({})).toEqual(['sorted by "s", "a" is in two places']);
    expect(await problems(own)).toEqual([
      'grouped by "s", the groups count [2,1,1] rows, where the sorted runs of labels the source finds equal have [1,1,1,1]',
    ]);
  });

  it("takes ties by key in a source's own order of keys that are labels", async () => {
    const keyed: SourceFixture = {
      name: "label keys",
      topic: "strings",
      description: "Two rows of one label, keyed by labels.",
      key: "id",
      columns: {
        id: { kind: "category", values: ["a", "b"] },
        s: { kind: "category", values: ["x", "x"] },
      },
      steps: [{ labels: "s" }],
    };
    // The source orders its keys backwards: "b" before "a", in ties and unsorted too.
    const backwards = (request: RowsRequest): RowsRequest => {
      if (request.query.group) return request;
      const sort = request.query.sort ?? [];
      const byKey = sort.some(({ field }) => field === "id");
      return {
        ...request,
        query: {
          ...request.query,
          sort: byKey
            ? sort.map((one) =>
                one.field === "id"
                  ? { ...one, order: one.order === "descending" ? "ascending" : "descending" }
                  : one,
              )
            : [...sort, { field: "id", order: "descending" }],
        },
      };
    };
    const problems = async (declared: Partial<GridSchema>) =>
      (await checkGridSource(declaring(declared, { change: backwards }), [keyed])).failures.map(
        ({ problem }) => problem,
      );
    expect(await problems({ textOrder: "source" })).toEqual([]);
    expect(await problems({})).toEqual([
      'sorted by "s", descending is not ascending reversed, ties by key both ways (at rows ["b","a"])',
    ]);
  });

  it("holds a source with its own order to every key when it sorts by key", async () => {
    const keyed: SourceFixture = {
      name: "label keys",
      topic: "strings",
      description: "Two rows of distinct labels, keyed by labels.",
      key: "id",
      columns: {
        id: { kind: "category", values: ["a", "b"] },
        s: { kind: "category", values: ["x", "y"] },
      },
      steps: [{ labels: "s" }],
    };
    // A keyless source that answers its sort by key with the first record twice.
    const driver: ConformanceDriver = {
      ...memory,
      async install(fixture) {
        const source = (await memory.install(fixture)) as MemorySource;
        const wrapper: GridSource = {
          schema: { ...source.schema, key: null, textOrder: "source" },
          rows: async (request, signal) => {
            const answer = await source.rows(request, signal);
            const sort = request.query.sort ?? [];
            if (sort.length !== 1 || sort[0]!.field !== "id") return answer;
            const id = answer.columns.id as { codes: Int32Array; dictionary: readonly string[] };
            const codes = id.codes.slice();
            codes.fill(codes[0]!);
            return { ...answer, columns: { ...answer.columns, id: { ...id, codes } } };
          },
          totals: (request, signal) => source.totals(request, signal),
          pivot: (request, signal) => source.pivot(request, signal),
          release: (snapshot) => source.release(snapshot),
        };
        tables.set(wrapper, tables.get(source)!);
        return wrapper;
      },
      remove: () => {},
    };
    const report = await checkGridSource(driver, [keyed]);
    expect(report.failures.map(({ problem }) => problem)).toEqual([
      'sorted by "id", the rows are ["a","a"], where the fixture has ["a","b"]',
    ]);
  });

  it("holds a source with its own order to every record of the fixture", async () => {
    const own = { textOrder: "source", textEquality: "source" } as const;
    // Sorted, the source answers no records, and grouped, no groups: consistent, but nothing.
    const none = (request: RowsRequest): RowsRequest =>
      request.query.sort || request.query.group
        ? { ...request, query: { ...request.query, filter: ["==", ["field", "id"], -1] } }
        : request;
    const report = await checkGridSource(declaring(own, { change: none }), [
      GRID_SOURCE_FIXTURES.find(({ name }) => name === "string order")!,
    ]);
    expect(report.failures.map(({ problem }) => problem)).toContain(
      'sorted by "s", the rows are [] with their labels, where the fixture has [1,2,3,4,5,6,7,8,9,10,11,12]',
    );
  });

  it("reads infinities as missing of a source that holds none", async () => {
    const finite = await checkGridSource(declaring({ infinities: false }, { finite: true }));
    expect(finite.failures).toEqual([]);
    expect(finite.notApplicable).toBe(assuming(({ infinities }) => infinities === true));
    // A source that says it holds none, but orders and counts them.
    const holding = await checkGridSource(declaring({ infinities: false }));
    expect(holding.failures.map(({ fixture }) => fixture)).toContain("missing values and NaN");
  });

  it("releases every snapshot it starts", async () => {
    const released: string[] = [];
    // Snapshot ids start again with each fixture's source: count them in order.
    const started: string[] = [];
    const driver: ConformanceDriver = {
      async install(fixture) {
        const source = (await memory.install(fixture)) as MemorySource;
        return {
          schema: source.schema,
          rows: async (request, signal) => {
            const answer = await source.rows(request, signal);
            if (request.snapshot === null) started.push(answer.snapshot);
            return answer;
          },
          pivot: async (request, signal) => {
            const answer = await source.pivot(request, signal);
            if (request.snapshot === null) started.push(answer.snapshot);
            return answer;
          },
          release: (snapshot) => {
            released.push(snapshot);
            source.release(snapshot);
          },
        };
      },
    };
    await checkGridSource(driver);
    expect(started.length).toBeGreaterThan(10);
    expect(released.sort()).toEqual(started.sort());
  });

  it("catches sources that sort, count, or page otherwise", async () => {
    // Each wraps the reference source and gets one thing wrong.
    const wrapped = (change: (window: RowsWindow, request: RowsRequest) => RowsWindow) => ({
      ...memory,
      async install(fixture: Parameters<ConformanceDriver["install"]>[0]) {
        const source = (await memory.install(fixture)) as MemorySource;
        const wrapper: GridSource = {
          schema: source.schema,
          rows: async (request, signal) => change(await source.rows(request, signal), request),
        };
        tables.set(wrapper, tables.get(source)!);
        return wrapper;
      },
      remove: () => {},
    });
    // Missing values first instead of last: rows reversed when sorted descending.
    const reversed = wrapped((window, request) => {
      if (window.kind !== "rows" || request.query.sort?.[0]?.order !== "descending") return window;
      const columns = Object.fromEntries(
        Object.entries(window.columns).map(([name, column]) => [
          name,
          column instanceof Float64Array
            ? column.slice().reverse()
            : { ...column, codes: column.codes.slice().reverse() },
        ]),
      );
      return { ...window, columns };
    });
    expect((await checkGridSource(reversed)).failures.length).toBeGreaterThan(0);
    // No total on the window that ends the list.
    const untotalled = wrapped((window) => ({ ...window, total: null }));
    const report = await checkGridSource(untotalled);
    expect(report.failures.some(({ problem }) => /total/.test(problem))).toBe(true);
    // Counts off by one.
    const miscounted = wrapped((window) =>
      window.kind === "groups"
        ? { ...window, rowCounts: window.rowCounts.map((n) => n + 1) }
        : window,
    );
    expect((await checkGridSource(miscounted)).failures.length).toBeGreaterThan(0);
    // An answer the grid would refuse: of another place, or with codes past its dictionary.
    const shifted = wrapped((window) => ({ ...window, offset: window.offset + 1 }));
    const shiftedReport = await checkGridSource(shifted);
    expect(shiftedReport.failures.every(({ problem }) => /another place/.test(problem))).toBe(true);
    // Every step it answers fails; those it refuses pass (pivots are skipped).
    const refusals = GRID_SOURCE_FIXTURES.flatMap(({ steps }) => steps).filter(
      (step) => "expect" in step && "error" in step.expect && !("pivot" in step.query),
    ).length;
    expect(shiftedReport.failures.length).toBe(shiftedReport.checked - refusals);
    const truncated = wrapped((window) => ({
      ...window,
      columns: Object.fromEntries(
        Object.entries(window.columns).map(([name, column]) => [
          name,
          column instanceof Float64Array ? column : { ...column, dictionary: [] },
        ]),
      ),
    }));
    const truncatedReport = await checkGridSource(truncated);
    expect(truncatedReport.failures.some(({ problem }) => /bad code/.test(problem))).toBe(true);
    // What else the grid refuses: a key twice, and a total that changes within a snapshot.
    const repeated = wrapped((window) =>
      window.kind === "rows" && window.length > 1
        ? { ...window, columns: { ...window.columns, id: new Float64Array(window.length) } }
        : window,
    );
    expect(
      (await checkGridSource(repeated)).failures.some(({ problem }) =>
        /repeats a key/.test(problem),
      ),
    ).toBe(true);
    const seen = new Set<string>();
    const growing = wrapped((window) => {
      const again = seen.has(window.snapshot);
      seen.add(window.snapshot);
      return again && window.kind === "rows" && window.total !== null && window.length > 0
        ? { ...window, total: window.total + 1 }
        : window;
    });
    expect(
      (await checkGridSource(growing)).failures.some(({ problem }) =>
        /where the snapshot had/.test(problem),
      ),
    ).toBe(true);
  });

  it("takes a source's exact digits, and catches digits that break a rule", async () => {
    /** The digits of `value` a source would give: none for missing, a decimal past the doubles for infinities. */
    const exact = (value: number): string | null =>
      Number.isNaN(value)
        ? null
        : Number.isFinite(value)
          ? value.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 })
          : `${value < 0 ? "-" : ""}1${"0".repeat(400)}`;
    /** Digits of each number column `numbers` says of, spoiled at the first value by `spoil`. */
    const digitsOf = (
      columns: Readonly<Record<string, unknown>>,
      numbers: (name: string) => boolean,
      spoil?: (digits: (string | null)[], values: Float64Array) => void,
    ) => {
      const digits: Record<string, (string | null)[]> = {};
      for (const [name, column] of Object.entries(columns)) {
        if (!(column instanceof Float64Array) || !numbers(name)) continue;
        digits[name] = Array.from(column, exact);
        if (column.length > 0) spoil?.(digits[name], column);
      }
      return digits;
    };
    // The reference source, its rows, groups' aggregates, and totals carrying digits.
    const giving = (spoil?: (digits: (string | null)[], values: Float64Array) => void) => ({
      ...memory,
      async install(fixture: Parameters<ConformanceDriver["install"]>[0]) {
        const source = (await memory.install(fixture)) as MemorySource;
        const { fields } = source.schema;
        const counted = (aggregates: readonly GridAggregate[]) => {
          const numbers = new Set(
            aggregates
              .filter((aggregate) => aggregateKind(aggregate, source.schema) === "number")
              .map(aggregateAs),
          );
          return (name: string) => numbers.has(name);
        };
        const wrapper: GridSource = {
          schema: source.schema,
          rows: async (request, signal) => {
            const window = await source.rows(request, signal);
            const numbers =
              window.kind === "rows"
                ? (name: string) => fields[name] === "number"
                : counted(request.query.group?.aggregate ?? []);
            return { ...window, digits: digitsOf(window.columns, numbers, spoil) };
          },
          totals: async (request, signal) => {
            const answer = await source.totals(request, signal);
            const numbers = counted(request.aggregate);
            return { ...answer, digits: digitsOf(answer.columns, numbers, spoil) };
          },
        };
        tables.set(wrapper, tables.get(source)!);
        return wrapper;
      },
      remove: () => {},
    });
    const passing = await checkGridSource(giving());
    expect(passing.failures).toEqual([]);
    expect(passing.checked).toBeGreaterThan(0);
    // Each rule broken: digits for some values only, no plain decimal, digits
    // where the value is missing (or none where it is not), and digits whose
    // nearest double is another.
    const broken: [string, (digits: (string | null)[], values: Float64Array) => void, RegExp][] = [
      ["some", (digits) => digits.pop(), /digits of "\w+" for \d+ values/],
      [
        "exponent",
        (digits, values) => {
          const at = values.findIndex((value) => Number.isFinite(value));
          if (at >= 0) digits[at] = values[at]!.toExponential();
        },
        /no plain decimal/,
      ],
      [
        "missing",
        (digits, values) => {
          digits[0] = Number.isNaN(values[0]!) ? "0" : null;
        },
        /where the value is missing|though the column has digits/,
      ],
      [
        "another",
        (digits, values) => {
          const at = values.findIndex((value) => Number.isFinite(value));
          if (at >= 0) digits[at] = exact(values[at]! + 1);
        },
        /whose nearest double it is not/,
      ],
    ];
    for (const [rule, spoil, problem] of broken) {
      const report = await checkGridSource(giving(spoil));
      expect(report.failures.length, rule).toBeGreaterThan(0);
      expect(
        report.failures.some((failure) => problem.test(failure.problem)),
        rule,
      ).toBe(true);
    }
  });

  it("checks totals where a source answers them, and skips them where it does not", async () => {
    // Those that apply to a source with infinities.
    const totalsSteps = GRID_SOURCE_FIXTURES.flatMap(({ steps }) =>
      steps.filter((step) => "totals" in step && step.assumes?.infinities !== false),
    ).length;
    const pivotSteps = GRID_SOURCE_FIXTURES.flatMap(({ steps }) =>
      steps.filter((step) => "query" in step && "pivot" in step.query),
    ).length;
    expect(totalsSteps).toBeGreaterThanOrEqual(4);
    // Without the method: skipped.
    const rowsOnly: ConformanceDriver = {
      ...memory,
      async install(fixture) {
        const source = (await memory.install(fixture)) as MemorySource;
        const wrapper: GridSource = {
          schema: source.schema,
          rows: (request, signal) => source.rows(request, signal),
        };
        tables.set(wrapper, tables.get(source)!);
        return wrapper;
      },
      remove: () => {},
    };
    const skipping = await checkGridSource(rowsOnly);
    expect(skipping.failures).toEqual([]);
    expect(skipping.skipped).toBe(totalsSteps + pivotSteps);
    // Infinities summed, and an answer of another snapshot: caught.
    const wrong = (
      change: (columns: Record<string, Float64Array>) => object,
    ): ConformanceDriver => ({
      ...memory,
      async install(fixture) {
        const source = (await memory.install(fixture)) as MemorySource;
        const wrapper: GridSource = {
          schema: source.schema,
          rows: (request, signal) => source.rows(request, signal),
          totals: async (request, signal) => {
            const answer = await source.totals(request, signal);
            return { ...answer, ...change(answer.columns as Record<string, Float64Array>) };
          },
        };
        tables.set(wrapper, tables.get(source)!);
        return wrapper;
      },
      remove: () => {},
    });
    const infinite = await checkGridSource(
      wrong((columns) =>
        columns.sum
          ? { columns: { ...columns, sum: Float64Array.of(Number.POSITIVE_INFINITY) } }
          : {},
      ),
    );
    expect(infinite.failures.some(({ problem }) => /totals are/.test(problem))).toBe(true);
    const zero = await checkGridSource(
      wrong((columns) =>
        columns.sum && Number.isNaN(columns.sum[0])
          ? { columns: { ...columns, sum: Float64Array.of(0) } }
          : {},
      ),
    );
    expect(zero.failures.filter(({ problem }) => /totals are/.test(problem))).toHaveLength(3);
    const elsewhere = await checkGridSource(wrong(() => ({ snapshot: "other" })));
    // Every totals step but the one after an insert, whose snapshot expired.
    expect(
      elsewhere.failures.filter(({ problem }) => /another snapshot/.test(problem)),
    ).toHaveLength(totalsSteps - 1);
  });

  it("checks pivots: their values, order, totals, and keys across", async () => {
    const pivotSteps = GRID_SOURCE_FIXTURES.flatMap(({ steps }) =>
      steps.filter((step) => "query" in step && "pivot" in step.query),
    ).length;
    expect(pivotSteps).toBeGreaterThanOrEqual(20);
    const wrong = (change: (window: PivotWindow) => PivotWindow): ConformanceDriver => ({
      ...memory,
      async install(fixture) {
        const source = (await memory.install(fixture)) as MemorySource;
        const wrapper: GridSource = {
          schema: source.schema,
          rows: (request, signal) => source.rows(request, signal),
          pivot: async (request, signal) => change(await source.pivot(request, signal)),
        };
        tables.set(wrapper, tables.get(source)!);
        return wrapper;
      },
      remove: () => {},
    });
    const failed = async (change: (window: PivotWindow) => PivotWindow, problem: RegExp) =>
      (await checkGridSource(wrong(change))).failures.some((failure) =>
        problem.test(failure.problem),
      );
    // Absent cells answered as observed ones, rows reversed, a key across
    // dropped without saying so, and totals not asked for.
    expect(
      await failed(
        (window) => ({
          ...window,
          rows: window.rows.map((row) => ({
            ...row,
            cells: row.cells.map((cell) => cell ?? row.cells.find(Boolean) ?? null),
          })),
        }),
        /expected/,
      ),
    ).toBe(true);
    expect(
      await failed((window) => ({ ...window, rows: [...window.rows].reverse() }), /expected/),
    ).toBe(true);
    expect(
      await failed(
        (window) =>
          window.across.length > 1
            ? {
                ...window,
                across: window.across.slice(1),
                rows: window.rows.map((row) => ({ ...row, cells: row.cells.slice(1) })),
                ...(window.columnTotals && { columnTotals: window.columnTotals.slice(1) }),
              }
            : window,
        /expected|keys across/,
      ),
    ).toBe(true);
    expect(
      await failed(
        (window) => ({ ...window, grandTotal: window.grandTotal ?? [0] }),
        /did not ask for/,
      ),
    ).toBe(true);
    // A count of keys across that disagrees with the fixture's.
    expect(
      await failed(
        (window) => ({ ...window, acrossCount: (window.acrossCount ?? 0) + 1 }),
        /counts|keys across/,
      ),
    ).toBe(true);
  });

  it("checks a source's named aggregates for their shape", async () => {
    // Rows held, as each group, cell, and total counts them.
    const named = (reduce: (rows: Uint32Array) => number): ConformanceDriver => ({
      ...memory,
      install(fixture) {
        const data = (memory.install(fixture) as MemorySource).table;
        const source = memorySource(data, {
          key: fixture.key,
          name: "fixture",
          aggregates: [{ name: "held", kind: "number", reduce }],
        });
        tables.set(source, data);
        return source;
      },
    });
    const report = await checkGridSource(named((rows) => rows.length));
    expect(report.failures).toEqual([]);
    const plain = await checkGridSource(memory);
    // A group query, totals, and a pivot, for each fixture that has them.
    expect(report.checked - plain.checked).toBeGreaterThanOrEqual(12);
    // Answers that change when asked again, and counts that are not numbers.
    let calls = 0;
    const changing = await checkGridSource(named((rows) => rows.length + calls++));
    expect(
      changing.failures.some(({ problem }) =>
        /held.*another answer when asked again/.test(problem),
      ),
    ).toBe(true);
    const infinite = await checkGridSource(named(() => Number.POSITIVE_INFINITY));
    expect(infinite.failures).toEqual([]);
  });
});
