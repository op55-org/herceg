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
import type { PivotWindow, PivotWindowValue } from "../../src/grid/pivot-source.ts";
import {
  aggregateAs,
  aggregateKind,
  type GridAggregate,
  type GridSchema,
} from "../../src/grid/query.ts";
import {
  type GridSource,
  GridSourceError,
  type RowsRequest,
  type RowsWindow,
} from "../../src/grid/source.ts";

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

function fixtureTable(fixture: SourceFixture): Table {
  return table(
    Object.fromEntries(
      Object.entries(fixture.columns).map(([name, column]) => [name, input(column)]),
    ),
  ) as unknown as Table;
}

const tables = new WeakMap<GridSource, Table>();

const memory: ConformanceDriver = {
  install(fixture) {
    const data = fixtureTable(fixture);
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

/**
 * A source of a fixture's rows for the labels step, refusing every
 * filter: it orders and groups labels by UTF-16 code units, or (`folds`)
 * folding case, its groups then keyed by their lowercase spelling; it
 * refuses what `refuses` names too, and puts in a group the rows `holds`
 * says, where given.
 */
function labels(
  fixture: SourceFixture,
  declared: Partial<GridSchema>,
  {
    folds,
    refuses = () => false,
    holds,
  }: {
    folds: boolean;
    refuses?: (request: RowsRequest) => boolean;
    holds?: (key: string | null, label: string | null) => boolean;
  },
): GridSource {
  const ids = fixture.columns.id!.values as number[];
  const texts = fixture.columns.s!.values as (string | null)[];
  const fold = (text: string) => (folds ? text.toLowerCase() : text);
  // Missing last, ties by key, either way.
  const order = (a: number, b: number, sign = 1) => {
    const x = texts[a] ?? null;
    const y = texts[b] ?? null;
    if (x === null || y === null) return x === y ? ids[a]! - ids[b]! : x === null ? 1 : -1;
    return fold(x) < fold(y) ? -sign : fold(x) > fold(y) ? sign : ids[a]! - ids[b]!;
  };
  const labelsOf = (rows: number[]) => {
    const values = rows.map((row) => texts[row]!);
    const dictionary = [...new Set(values.filter((v) => v !== null))];
    return {
      codes: Int32Array.from(values, (v) => (v === null ? -1 : dictionary.indexOf(v))),
      dictionary,
    };
  };
  return {
    schema: {
      source: "labels",
      version: "1",
      fields: { id: "number", s: "category" },
      key: "id",
      ...declared,
    },
    async rows(request) {
      const { query, offset, limit, parent } = request;
      if (query.filter !== undefined || refuses(request))
        throw new GridSourceError("unsupported-query", "The source takes no such query");
      const all = ids.map((_, row) => row);
      const window = <T>(list: T[]) => list.slice(offset, offset + limit);
      const base = { revision: request.revision, snapshot: "s1", parent, offset };
      if (query.group && parent.length === 0) {
        const keys: (string | null)[] = [];
        for (const row of [...all].sort(order)) {
          const key = texts[row] === null ? null : fold(texts[row]!);
          if (!keys.includes(key)) keys.push(key);
        }
        const some = window(keys);
        const counts = some.map(
          (key) =>
            all.filter((row) => (texts[row] === null ? null : fold(texts[row]!)) === key).length,
        );
        const dictionary = some.filter((key) => key !== null) as string[];
        return {
          ...base,
          kind: "groups",
          length: some.length,
          total: keys.length,
          columns: {
            s: {
              codes: Int32Array.from(some, (key) => (key === null ? -1 : dictionary.indexOf(key))),
              dictionary,
            },
            n: Float64Array.from(counts),
          },
          rowCounts: Float64Array.from(counts),
          childCounts: Float64Array.from(counts),
        };
      }
      let rows = all;
      const label = (row: number) => texts[row] ?? null;
      const own = (row: number) => (label(row) === null ? null : fold(label(row)!));
      const key = parent[0] as string | null;
      if (query.group)
        rows = rows.filter((row) => (holds ? holds(key, label(row)) : own(row) === key));
      const sign = query.sort?.[0]?.order === "descending" ? -1 : 1;
      if (query.sort) rows = [...rows].sort((a, b) => order(a, b, sign));
      const some = window(rows);
      return {
        ...base,
        kind: "rows",
        length: some.length,
        total: rows.length,
        columns: { id: Float64Array.from(some, (row) => ids[row]!), s: labelsOf(some) },
      };
    },
  };
}

/** The digits of `value` a source would give: none for missing, a decimal past the doubles for infinities. */
const exact = (value: number): string | null =>
  Number.isNaN(value)
    ? null
    : Number.isFinite(value)
      ? value.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 })
      : `${value < 0 ? "-" : ""}1${"0".repeat(400)}`;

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

  it("checks labels from sorted rows, groups, and their rows, naming a read refused", async () => {
    // Labels a case-insensitive source puts as a, b B, C, D D, and missing.
    const labelled: SourceFixture = {
      name: "cases",
      topic: "strings",
      description: "Labels equal but for case.",
      key: "id",
      columns: {
        id: { kind: "number", values: [1, 2, 3, 4, 5, 6, 7] },
        s: { kind: "category", values: ["b", "B", "a", "C", null, "D", "D"] },
      },
      steps: [{ labels: "s" }],
    };
    const problems = async (
      declared: Partial<GridSchema>,
      options: Parameters<typeof labels>[2],
      fixture = labelled,
    ) => {
      const driver: ConformanceDriver = {
        install: (fixture) => labels(fixture, declared, options),
      };
      return (await checkGridSource(driver, [fixture])).failures.map(({ problem }) => problem);
    };
    const own = { textOrder: "source", textEquality: "source" } as const;
    // Neither source takes a filter: both are checked, and pass as they declare.
    expect(await problems({}, { folds: false })).toEqual([]);
    expect(await problems(own, { folds: true })).toEqual([]);
    // Declared in UTF-16 order, ordered by folding case.
    expect(await problems({ textEquality: "source" }, { folds: true })).toEqual([
      'sorted by "s", "a" comes before "B", which UTF-16 order puts first',
    ]);
    // Each group's rows are read, the missing group's too, and must be its run's.
    expect(
      await problems(own, { folds: true, refuses: (request) => request.parent.length > 0 }),
    ).toEqual([
      'the read of the rows of group ["a"] by "s", from 0, failed: The source takes no such query',
    ]);
    expect(
      await problems(own, { folds: true, refuses: (request) => request.parent[0] === null }),
    ).toEqual([
      'the read of the rows of group [null] by "s", from 0, failed: The source takes no such query',
    ]);
    // Runs A a and B b, counted 2 and 2, whose groups hold A B and a b.
    const swapped: SourceFixture = {
      ...labelled,
      columns: {
        id: { kind: "number", values: [1, 2, 3, 4] },
        s: { kind: "category", values: ["A", "a", "B", "b"] },
      },
    };
    const upper = (label: string | null) => label !== null && label === label.toUpperCase();
    expect(
      await problems(
        own,
        { folds: true, holds: (key, label) => (key === "a") === upper(label) },
        swapped,
      ),
    ).toEqual(['grouped by "s", group "a" holds [1,3], where its run has [1,2]']);
    expect(
      await problems(own, {
        folds: true,
        refuses: (request) => request.query.group !== undefined && request.offset === 3,
      }),
    ).toEqual(['the read of groups by "s", from 3, failed: The source takes no such query']);
    expect(
      await problems(
        {},
        { folds: false, refuses: (request) => request.query.sort?.[0]?.order === "descending" },
      ),
    ).toEqual([
      'the read of rows sorted by "s", descending, from 0, failed: The source takes no such query',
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

  it("checks locate answers including the addresses of records and ancestors", async () => {
    const driver: ConformanceDriver = {
      ...memory,
      async install(fixture) {
        const source = await memory.install(fixture);
        const locate = source.locate!.bind(source);
        source.locate = async (request, signal) => {
          const result = await locate(request, signal);
          if (result.ancestors.length)
            return {
              ...result,
              ancestors: result.ancestors.map((place) => ({ ...place, offst: 0 })),
            };
          return { ...result, address: { ...result.address!, parnt: [] } };
        };
        return source;
      },
    };
    const { failures } = await checkGridSource(driver);
    const messages = failures.map(({ problem }) => problem);
    expect(messages).toContain(
      'The locate answer.address: unknown property "parnt"; did you mean "parent"?',
    );
    expect(messages).toContain(
      'The locate answer.ancestors[0]: unknown property "offst"; did you mean "offset"?',
    );
  });

  it("checks the located path under a missing key with the source's infinity policy", async () => {
    const driver = declaring({ infinities: false }, { finite: true });
    const groups = GRID_SOURCE_FIXTURES.find(({ name }) => name === "group and leaf sorts")!;
    const steps = groups.steps.filter((step) => "parent" in step && step.parent?.[0] === null);
    const report = await checkGridSource(
      {
        ...driver,
        async install(fixture) {
          const source = await driver.install(fixture);
          source.locate = async ({ revision, snapshot }) => ({
            revision,
            snapshot,
            address: { parent: [{ number: "+infinity" }], offset: 0 },
            ancestors: [{ parent: [], offset: 3 }],
          });
          return source;
        },
      },
      [{ ...groups, steps }],
    );
    expect(report.checked).toBe(1);
    expect(report.failures).toEqual([]);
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
    /** Digits of every other value, from a source that has them for some alone, in each number column `numbers` says of; `spoil` breaks a rule. */
    const digitsOf = (
      columns: Readonly<Record<string, unknown>>,
      numbers: (name: string) => boolean,
      spoil?: (digits: (string | null)[], values: Float64Array) => void,
    ) => {
      const digits: Record<string, (string | null)[]> = {};
      for (const [name, column] of Object.entries(columns)) {
        if (!(column instanceof Float64Array) || !numbers(name)) continue;
        digits[name] = Array.from(column, (value, i) => (i % 2 === 0 ? exact(value) : null));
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
    // Each rule broken: a list shorter than its column, no plain decimal,
    // digits where the value is missing, and digits whose nearest double is
    // another.
    const broken: [string, (digits: (string | null)[], values: Float64Array) => void, RegExp][] = [
      ["short", (digits) => digits.pop(), /digits of "\w+" for \d+ values/],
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
          const at = values.findIndex(Number.isNaN);
          if (at >= 0) digits[at] = "0";
        },
        /where there is no value; send null/,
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

  it.each([
    ["a level that is no level", [null]],
    ["levels that are no list", "id"],
  ])("reports what a source makes of a group with %s, and goes on", async (_, by) => {
    const rows = { offset: 0, limit: 1, expect: { rows: [[1]], total: 1 } };
    const fixture = {
      name: "malformed group",
      topic: "refusals",
      columns: { id: { kind: "number", values: [1] } },
      key: "id",
      steps: [
        {
          query: { group: { by, aggregate: [] } },
          offset: 0,
          limit: 1,
          expect: { error: ["invalid-query"] },
        },
        { query: {}, ...rows },
      ],
    } as unknown as SourceFixture;
    let asked = 0;
    const answering = (change: (request: RowsRequest) => RowsRequest): ConformanceDriver => ({
      ...memory,
      async install(given) {
        const source = (await memory.install(given)) as MemorySource;
        const wrapper: GridSource = {
          schema: source.schema,
          rows: (request, signal) => {
            asked++;
            return source.rows(change(request), signal);
          },
        };
        tables.set(wrapper, tables.get(source)!);
        return wrapper;
      },
      remove: () => {},
    });
    expect(
      await checkGridSource(
        answering((request) => request),
        [fixture],
      ),
    ).toMatchObject({
      checked: 2,
      failures: [],
    });
    // One that answers it as if it asked for the records.
    const { checked, failures } = await checkGridSource(
      answering((request) => ({
        ...request,
        query: { version: 1, source: request.query.source },
        fields: ["id"],
      })),
      [fixture],
    );
    expect(checked).toBe(2);
    expect(failures).toEqual([
      { fixture: "malformed group", step: 0, problem: "answered; expected invalid-query" },
    ]);
    expect(asked).toBe(4);
  });

  it.each([
    ["a later level that is no level", { by: ["id", null], aggregate: [] }, ["id"], [[1, 1, 1]]],
    ["an aggregate that is none", { by: ["id"], aggregate: [null] }, ["id"], [[1, 1, 1]]],
    ["levels that are no list", { by: 3, aggregate: [] }, null, [[1]]],
  ])(
    "throws where a step expecting rows has a group with %s, however it is answered",
    async (_, group, by, expected) => {
      const step = { offset: 0, limit: 1 };
      const fixture = {
        name: "malformed group",
        columns: { id: { kind: "number", values: [1] } },
        key: "id",
        steps: [
          { query: { group }, ...step, expect: { rows: expected, total: 1 } },
          { query: {}, ...step, expect: { rows: [[1]], total: 1 } },
        ],
      } as unknown as SourceFixture;
      const answered: string[] = [];
      const released: string[] = [];
      const driver: ConformanceDriver = {
        ...memory,
        // Answers with what the step expects, as if its group were well formed.
        async install(given) {
          const source = (await memory.install(given)) as MemorySource;
          return {
            schema: source.schema,
            rows: async (request, signal) => {
              const query = { version: 1, source: request.query.source } as const;
              const answer = await source.rows(
                { ...request, query: by ? { ...query, group: { by, aggregate: [] } } : query },
                signal,
              );
              answered.push(answer.snapshot);
              return answer;
            },
            release: (snapshot) => {
              released.push(snapshot);
            },
          };
        },
        remove: () => {},
      };
      await expect(checkGridSource(driver, [fixture])).rejects.toThrow(TypeError);
      // The step after it is never asked, and the snapshot it started is released.
      expect(answered).toHaveLength(1);
      expect(released).toEqual(answered);
    },
  );

  it("checks pivots: their values, order, totals, and keys across", async () => {
    const pivotSteps = GRID_SOURCE_FIXTURES.flatMap(({ steps }) =>
      steps.filter((step) => "query" in step && "pivot" in step.query),
    ).length;
    expect(pivotSteps).toBeGreaterThanOrEqual(20);
    type Change = (window: PivotWindow, aggregates: readonly GridAggregate[]) => PivotWindow;
    const kinds = new Map<GridAggregate, string>();
    const wrong = (change: Change): ConformanceDriver => ({
      ...memory,
      async install(fixture) {
        const source = (await memory.install(fixture)) as MemorySource;
        const wrapper: GridSource = {
          schema: source.schema,
          rows: (request, signal) => source.rows(request, signal),
          pivot: async (request, signal) => {
            const { aggregate } = request.query.pivot;
            for (const one of aggregate) kinds.set(one, aggregateKind(one, source.schema));
            return change(await source.pivot(request, signal), aggregate);
          },
        };
        tables.set(wrapper, tables.get(source)!);
        return wrapper;
      },
      remove: () => {},
    });
    const failed = async (change: Change, problem: RegExp) =>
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
    // A combination no record has, answered with a count of none.
    expect(
      await failed(
        (window, aggregates) => ({
          ...window,
          rows: window.rows.map((row) => ({
            ...row,
            cells: row.cells.map(
              (cell) => cell ?? aggregates.map(({ op }) => (op === "count" ? 0 : null)),
            ),
          })),
        }),
        /a count of 0 records; give their count, or null for a cell no record has/,
      ),
    ).toBe(true);
    // Digits of some results of an aggregate and none of others, in cells and totals.
    let given = 0;
    const some = await checkGridSource(
      wrong((window, aggregates) => {
        const digits = (values: readonly PivotWindowValue[] | null | undefined, at: number) =>
          values
            ? values.map((value, a) => {
                if (kinds.get(aggregates[a]!) !== "number" || (at + a) % 2 !== 0) return null;
                const number =
                  typeof value === "object" && value !== null && "number" in value
                    ? Number(value.number.replace("infinity", "Infinity"))
                    : value;
                if (typeof number !== "number") return null;
                given++;
                return exact(number);
              })
            : null;
        return {
          ...window,
          // By the row's place in the pivot: windows that overlap say the same of it.
          rows: window.rows.map((row, r) => ({
            ...row,
            cellDigits: row.cells.map((cell, j) => digits(cell, window.offset + r + j)),
            ...(row.rowTotals && { rowTotalsDigits: digits(row.rowTotals, window.offset + r) }),
          })),
          ...(window.columnTotals && { columnTotalsDigits: window.columnTotals.map(digits) }),
          ...(window.grandTotal && { grandTotalDigits: digits(window.grandTotal, 0) }),
        };
      }),
    );
    expect(some.failures).toEqual([]);
    expect(given).toBeGreaterThan(20);
    // An answer naming no snapshot is told so, whatever it has in its place.
    for (const snapshot of [Symbol("s"), JSON.parse('{"toString":0}'), undefined]) {
      const { failures } = await checkGridSource(
        wrong((window) => ({ ...window, snapshot: snapshot as string })),
        GRID_SOURCE_FIXTURES.filter(({ name }) => name === "pivot of orders"),
      );
      expect(failures[0]).toEqual({
        fixture: "pivot of orders",
        step: 0,
        problem: "The pivot's answer names no snapshot",
      });
    }
    // Digits of the totals that a snapshot's windows repeat, given as "210.0"
    // in the first and as "210", or not at all, in those after it.
    for (const total of ["grandTotal", "columnTotals"] as const)
      for (const later of [exact, () => null]) {
        const windows = new Map<string, number>();
        const { failures } = await checkGridSource(
          wrong((window, aggregates) => {
            const value =
              total === "grandTotal" ? window.grandTotal?.[0] : window.columnTotals?.[0]?.[0];
            if (typeof value !== "number" || !Number.isInteger(value)) return window;
            if (kinds.get(aggregates[0]!) !== "number") return window;
            const seen = windows.get(window.snapshot) ?? 0;
            windows.set(window.snapshot, seen + 1);
            const vector = aggregates.map((_, a) =>
              a > 0 ? null : seen === 0 ? `${exact(value)}.0` : later(value),
            );
            return total === "grandTotal"
              ? { ...window, grandTotalDigits: vector }
              : {
                  ...window,
                  columnTotalsDigits: window.across.map((_, j) => (j === 0 ? vector : null)),
                };
          }),
          GRID_SOURCE_FIXTURES.filter(({ name }) => name === "pivot of orders"),
        );
        // The first steps are four windows of one query: every one after the first disagrees.
        expect(failures.slice(0, 3)).toEqual(
          [1, 2, 3].map((step) => ({
            fixture: "pivot of orders",
            step,
            problem:
              "The pivot's answer says other keys across, totals (or digits of them), or rows than the snapshot's other answers",
          })),
        );
        expect(failures.every(({ problem }) => problem === failures[0]!.problem)).toBe(true);
      }
    // A count of keys across that disagrees with the fixture's.
    expect(
      await failed(
        (window) => ({ ...window, acrossCount: (window.acrossCount ?? 0) + 1 }),
        /counts|keys across/,
      ),
    ).toBe(true);
  });

  it("compares time results as instants or missing in groups, totals and pivots", async () => {
    const check = async (value: number | null, expected: FixtureValue) => {
      const group = { by: ["g"], aggregate: [{ op: "max", field: "t", as: "latest" }] } as const;
      const result = [expected];
      const fixture: SourceFixture = {
        name: "latest instant",
        topic: "time",
        description: "The last instant is missing outside the date range.",
        key: "id",
        columns: {
          id: { kind: "number", values: [0] },
          g: { kind: "category", values: ["A"] },
          x: { kind: "category", values: ["X"] },
          t: { kind: "time", values: [value] },
        },
        steps: [
          {
            query: { group },
            offset: 0,
            limit: 1,
            expect: { total: 1, rows: [["A", expected, 1, 1]] },
          },
          { query: { group }, totals: group.aggregate, expect: result },
          {
            query: { pivot: { ...group, across: "x", totals: true } },
            offset: 0,
            limit: 1,
            expect: {
              total: 1,
              across: ["X"],
              acrossCount: 1,
              truncated: false,
              rows: [{ key: ["A"], cells: [result], rowTotals: result }],
              columnTotals: [result],
              grandTotal: result,
            },
          },
        ],
      };
      const report = await checkGridSource(memory, [fixture]);
      expect(report.checked).toBe(3);
      return report.failures.map(({ step }) => step);
    };
    expect(await check(9e15, null)).toEqual([]);
    expect(await check(null, -9e15)).toEqual([]);
    expect(await check(null, { number: "+infinity" })).toEqual([]);
    expect(await check(8.64e15, 8.64e15)).toEqual([]);
    expect(await check(8.64e15, null)).toEqual([0, 1, 2]);
  });

  it("accepts every missing time encoding in an observed calendar pivot cell", async () => {
    const calendar = GRID_SOURCE_FIXTURES.find(({ name }) => name === "pivot of calendar buckets")!;
    const fixture = { ...calendar, steps: calendar.steps.slice(0, 1) };
    const check = async (value: FixtureValue) => {
      const driver: ConformanceDriver = {
        ...memory,
        async install(fixture) {
          const source = await memory.install(fixture);
          const pivot = source.pivot!.bind(source);
          source.pivot = async (request, signal) => {
            const answer = await pivot(request, signal);
            return {
              ...answer,
              rows: answer.rows.map((row) => ({
                ...row,
                cells: row.cells.map((cell) => (cell?.[1] === null ? [1, value] : cell)),
              })),
            };
          };
          return source;
        },
      };
      return (await checkGridSource(driver, [fixture])).failures;
    };
    expect(await check(9e15)).toEqual([]);
    expect(await check({ number: "+infinity" })).toEqual([]);
    expect(await check({ number: "-infinity" })).toEqual([]);
    expect(await check(8.64e15)).toHaveLength(1);
  });

  it("compares named group and totals values independently of their encoding", async () => {
    const driver: ConformanceDriver = {
      ...memory,
      install(fixture) {
        const data = table({ id: [1, 2], region: ["A", "B"] });
        const source = memorySource(data, {
          key: fixture.key,
          name: "fixture",
          aggregates: [
            {
              name: "colour",
              kind: "category",
              reduce: (rows) => (rows[0] === 0 ? "red" : "blue"),
            },
          ],
        });
        const rows = source.rows.bind(source);
        source.rows = async (request, signal) => {
          const answer = await rows(request, signal);
          if (!request.snapshot || !answer.columns.named) return answer;
          return {
            ...answer,
            columns: {
              id: Float64Array.of(1, 2),
              named: { dictionary: ["blue", "red"], codes: Int32Array.of(1, 0) },
              region: answer.columns.region!,
            },
            states: { named: [null, null] },
          };
        };
        let repeat = false;
        const totals = source.totals.bind(source);
        source.totals = async (request, signal) => {
          const answer = await totals(request, signal);
          if (repeat)
            return {
              ...answer,
              columns: { named: { dictionary: ["unused", "red"], codes: Int32Array.of(1) } },
              states: { named: [null] },
            };
          repeat = true;
          return answer;
        };
        return source;
      },
    };
    const fixture: SourceFixture = {
      name: "two groups",
      topic: "groups",
      description: "One result per group.",
      key: "id",
      columns: {
        id: { kind: "number", values: [1, 2] },
        region: { kind: "category", values: ["A", "B"] },
      },
      steps: [
        {
          query: { group: { by: ["region"], aggregate: [] } },
          offset: 0,
          limit: 10,
          expect: {
            total: 2,
            rows: [
              ["A", 1, 1],
              ["B", 1, 1],
            ],
          },
        },
      ],
    };
    const report = await checkGridSource(driver, [fixture]);
    expect(report.failures).toEqual([]);
    expect(report.checked).toBe(3);
  });

  it("allows an estimate to become exact but notices changed totals and reused group counts", async () => {
    const ids = Array.from({ length: 101 }, (_, id) => id);
    const fixture: SourceFixture = {
      name: "a full group window",
      topic: "groups",
      description: "The exact total may arrive later.",
      key: "id",
      columns: {
        id: { kind: "number", values: ids },
        region: { kind: "category", values: ids.map((id) => `R${String(id).padStart(3, "0")}`) },
      },
      steps: [
        {
          query: { group: { by: ["region"], aggregate: [] } },
          offset: 0,
          limit: 1,
          expect: { total: 101, rows: [["R000", 1, 1]] },
        },
      ],
    };
    const check = async (change: "estimate" | "total" | "rowCounts" | "childCounts" | "fresh") => {
      const driver: ConformanceDriver = {
        ...memory,
        install(fixture) {
          const source = memorySource(fixtureTable(fixture), {
            key: fixture.key,
            name: "fixture",
            aggregates: [{ name: "r", kind: "number", reduce: () => 1 }],
          });
          const rows = source.rows.bind(source);
          const shared = new Float64Array(100).fill(1);
          source.rows = async (request, signal) => {
            const answer = await rows(request, signal);
            if (answer.kind !== "groups" || !answer.columns.named) return answer;
            if (change === "estimate")
              return request.snapshot ? answer : { ...answer, total: null, estimate: 103 };
            if (change === "total") return request.snapshot ? { ...answer, total: 102 } : answer;
            if (request.snapshot) shared[0] = 2;
            return change === "fresh"
              ? { ...answer, rowCounts: shared.slice() }
              : { ...answer, [change]: shared };
          };
          return source;
        },
      };
      const report = await checkGridSource(driver, [fixture]);
      return report.failures.map(({ problem }) => problem);
    };
    expect(await check("estimate")).toEqual([]);
    expect(await check("total")).toEqual([expect.stringMatching(/total of 102.*101/)]);
    for (const change of ["fresh", "rowCounts", "childCounts"] as const)
      expect(await check(change)).toEqual([expect.stringContaining("another answer")]);
  });

  const namedFixtures = GRID_SOURCE_FIXTURES.filter((fixture) =>
    ["group and leaf sorts", "pivot of orders"].includes(fixture.name),
  ).map((fixture) => ({ ...fixture, steps: fixture.steps.slice(0, 1) }));

  it("catches a changed snapshot when a source reuses group and pivot answers", async () => {
    const driver: ConformanceDriver = {
      ...memory,
      install(fixture) {
        const source = memorySource(fixtureTable(fixture), {
          key: fixture.key,
          aggregates: [{ name: "date", kind: "time", reduce: () => null }],
        });
        const rows = source.rows.bind(source);
        const pivot = source.pivot.bind(source);
        const groups = {};
        const page = {};
        source.rows = async (request, signal) => {
          const answer = await rows(request, signal);
          if (!answer.columns.named) return answer;
          return Object.assign(groups, answer, request.snapshot ? { snapshot: "different" } : {});
        };
        source.pivot = async (request, signal) => {
          const answer = await pivot(request, signal);
          if (request.query.pivot.aggregate[0]?.aggregate !== "date") return answer;
          return Object.assign(page, answer, request.snapshot ? { snapshot: "different" } : {});
        };
        return source;
      },
    };
    const report = await checkGridSource(driver, namedFixtures);
    expect(report.checked).toBe(5);
    expect(report.failures.map(({ problem }) => problem)).toEqual([
      expect.stringMatching(/a group query.*another snapshot/),
      expect.stringMatching(/a pivot.*another snapshot/),
    ]);
  });

  it.each([9e15, Infinity, -Infinity])(
    "treats a repeated time result of %s as missing in groups, totals and pivots",
    async (value) => {
      const driver: ConformanceDriver = {
        ...memory,
        install(fixture) {
          const source = memorySource(fixtureTable(fixture), {
            key: fixture.key,
            name: "fixture",
            aggregates: [{ name: "date", kind: "time", reduce: () => null }],
          });
          const rows = source.rows.bind(source);
          const totals = source.totals.bind(source);
          const pivot = source.pivot.bind(source);
          let totalAsked = false;
          source.rows = async (request, signal) => {
            const answer = await rows(request, signal);
            if (!request.snapshot || !answer.columns.named) return answer;
            return {
              ...answer,
              columns: { ...answer.columns, named: new Float64Array(answer.length).fill(value) },
            };
          };
          source.totals = async (request, signal) => {
            const answer = await totals(request, signal);
            if (totalAsked) return { ...answer, columns: { named: Float64Array.of(value) } };
            totalAsked = true;
            return answer;
          };
          source.pivot = async (request, signal) => {
            const answer = await pivot(request, signal);
            if (!request.snapshot) return answer;
            const time = Number.isFinite(value)
              ? value
              : { number: value > 0 ? ("+infinity" as const) : ("-infinity" as const) };
            return { ...answer, grandTotal: [time] };
          };
          return source;
        },
      };
      const report = await checkGridSource(driver, namedFixtures);
      expect(report.failures).toEqual([]);
      expect(report.checked).toBe(5);
    },
  );

  it("notices changed labels, several markers and signed infinities in every named answer", async () => {
    const driver: ConformanceDriver = {
      ...memory,
      install(fixture) {
        const data = fixtureTable(fixture);
        let repeat = false;
        const source = memorySource(data, {
          key: fixture.key,
          name: "fixture",
          aggregates: [
            { name: "colour", kind: "category", reduce: () => (repeat ? "blue" : "red") },
            { name: "state", kind: "number", reduce: () => (repeat ? null : { several: true }) },
            { name: "infinite", kind: "number", reduce: () => (repeat ? Infinity : NaN) },
            { name: "sign", kind: "number", reduce: () => (repeat ? -Infinity : Infinity) },
          ],
        });
        const rows = source.rows.bind(source);
        const totals = source.totals.bind(source);
        const pivot = source.pivot.bind(source);
        const seen = new Set<string>();
        source.rows = (request, signal) => {
          repeat = request.snapshot !== null;
          return rows(request, signal);
        };
        source.totals = (request, signal) => {
          repeat = seen.has(request.snapshot);
          seen.add(request.snapshot);
          return totals(request, signal);
        };
        source.pivot = (request, signal) => {
          repeat = request.snapshot !== null;
          return pivot(request, signal);
        };
        return source;
      },
    };
    const report = await checkGridSource(driver, namedFixtures);
    const problems = report.failures.map(({ problem }) => problem);
    for (const name of ["colour", "state", "infinite", "sign"])
      for (const what of ["a group query", "totals", "a pivot"])
        expect(problems).toContain(
          `aggregate "${name}": ${what} gave another answer when asked again`,
        );
  });

  it("checks named labels in groups, totals and pivots against the declared kind", async () => {
    const driver = (wrong: boolean): ConformanceDriver => ({
      ...memory,
      install(fixture) {
        const data = (memory.install(fixture) as MemorySource).table;
        const source = memorySource(data, {
          key: fixture.key,
          name: "fixture",
          aggregates: [
            {
              name: "size",
              kind: "category",
              reduce: (rows) => (rows.length > 1 ? { several: true } : "one"),
            },
          ],
        });
        const wrapper: GridSource & { dispose(): void } = {
          dispose: () => source.dispose(),
          schema: wrong
            ? { ...source.schema, aggregates: [{ name: "size", kind: "number" }] }
            : source.schema,
          rows: source.rows.bind(source),
          totals: source.totals.bind(source),
          pivot: source.pivot.bind(source),
          release: source.release.bind(source),
        };
        tables.set(wrapper, data);
        return wrapper;
      },
    });
    expect((await checkGridSource(driver(false))).failures).toEqual([]);
    const problems = (await checkGridSource(driver(true))).failures.map(({ problem }) => problem);
    expect(problems.some((problem) => /size.*group query.*named/.test(problem))).toBe(true);
    expect(problems.some((problem) => /size.*totals.*named/.test(problem))).toBe(true);
    expect(problems.some((problem) => /size.*pivot.*"one"/.test(problem))).toBe(true);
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
