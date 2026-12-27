// Conformance fixtures for grid sources, imported as
// `herceg/grid/conformance`: rows, queries, and the windows a source must
// answer with, worked out by hand from the query semantics (query.ts), not
// produced by any source. A server's tests install each fixture's rows
// where it keeps data and run `checkGridSource`; the fixtures are plain
// JSON (`GRID_SOURCE_FIXTURES`) for servers written in other languages.
//
// Topics: missing values and NaN; string order (UTF-16 code units, no
// normalization); times (epoch milliseconds) and their calendar buckets on
// a zone's clock; group versus leaf sorts, and bins of numbers; pagination
// within one snapshot; totals of a snapshot's rows; and pivots. A source's
// named aggregates (`GridSchema.aggregates`) are checked for their shape.
//
// A source may declare a text order or equality of its own, or that it
// holds no infinities (`GridSchema`): steps that take the defaults for
// granted say so (`assumes`) and do not apply to it, and the `labels` step
// checks its own order and equality for consistency instead. Outside the
// `strings` fixture and steps that say so, labels are words of lowercase
// letters, single capitals, or ISO dates, which any text order puts in the
// same order and any text equality tells apart.

import { missingValue } from "../fields/display.ts";
import {
  acrossBlock,
  acrossBlockSize,
  checkPivotWindow,
  firstAcrossBlock,
  type PivotPage,
  type PivotRequest,
  type PivotWindow,
  type PivotWindowValue,
} from "./pivot-source.ts";
import {
  aggregateAs,
  aggregateKind,
  type GridAggregate,
  type GridFieldKind,
  type GridPivotQuery,
  type GridRecordQuery,
  type GridSchema,
  groupField,
  resultKinds,
} from "./query.ts";
import { checkTotals, checkWindow } from "./remote-checks.ts";
import { kindsOf, windowKinds } from "./remote-windows.ts";
import {
  checkLocate,
  type GridSource,
  type GridSourceErrorCode,
  type GroupPath,
  type RowsRequest,
  type RowsWindow,
  readPath,
  type TotalsAnswer,
  type TotalsRequest,
  type WindowColumn,
  valueAt as windowValue,
} from "./source.ts";

/**
 * A fixture value: a label, a finite number, null for missing, or an infinity spelled out.
 * @experimental
 */
export type FixtureValue = string | number | null | { readonly number: "+infinity" | "-infinity" };

/** @experimental */
export interface FixtureColumn {
  readonly kind: GridFieldKind;
  readonly values: readonly FixtureValue[];
}

/**
 * What a step's answer takes for granted of the source, where its schema
 * may declare otherwise: labels in UTF-16 order (`textOrder`), equal only
 * when identical (`textEquality`), and infinities held, or not
 * (`infinities`). A step applies only to sources that declare as it
 * assumes (the defaults where they declare nothing).
 * @experimental
 */
export interface FixtureAssumptions {
  readonly textOrder?: "utf16";
  readonly textEquality?: "identical";
  readonly infinities?: boolean;
}

/**
 * A request and what must answer it: the rows (for a row window, the
 * values of `fields` in order; for a group window, the grouping values down
 * to the level, each aggregate in the query's order, the group's row count,
 * and its child count), with `total` the parent's rows, which a source must
 * report on a window that ends the list and may leave null before; or the
 * errors any of which may refuse it. Requests of one query in a fixture
 * share a snapshot, the first starting it.
 * @experimental
 */
export interface FixtureRequest {
  readonly query: Omit<GridRecordQuery, "version" | "source">;
  readonly parent?: GroupPath;
  readonly offset: number;
  readonly limit: number;
  readonly fields?: readonly string[];
  readonly assumes?: FixtureAssumptions;
  readonly expect:
    | { readonly total: number; readonly rows: readonly (readonly FixtureValue[])[] }
    | { readonly error: readonly GridSourceErrorCode[] };
}

/**
 * Rows appended to the fixture's data between requests (where the driver
 * can): a later request naming the snapshot must answer as before or be
 * refused as "snapshot-expired".
 * @experimental
 */
export interface FixtureInsert {
  readonly insert: Readonly<Record<string, readonly FixtureValue[]>>;
}

/**
 * A request for the totals of a query's rows (`totals`, as a remote grid's
 * totals row asks), from the snapshot of the fixture's last request of the
 * query, and each aggregate's value in order. Sources without `totals`
 * skip it.
 * @experimental
 */
export interface FixtureTotals {
  readonly query: Omit<GridRecordQuery, "version" | "source">;
  readonly totals: readonly GridAggregate[];
  readonly assumes?: FixtureAssumptions;
  readonly expect: readonly FixtureValue[];
}

/**
 * A request for a window of a pivot (`pivot`, as a pivot grid asks) and
 * what must answer it, as the window carries it (`PivotWindow`, without
 * its revision, snapshot, offsets, and length), with the cells and totals of
 * every key across: the check reads them block by block, of as many keys
 * as the source declares (`GridSchema.acrossBlockSize`), as the grid does.
 * `acrossCount` must match where the source says it. Or the errors any of
 * which may refuse it.
 * Sources without `pivot` skip it.
 * @experimental
 */
export interface FixturePivot {
  readonly query: Omit<GridPivotQuery, "version" | "source">;
  readonly offset: number;
  readonly limit: number;
  readonly assumes?: FixtureAssumptions;
  readonly expect:
    | {
        readonly total: number;
        readonly across: readonly FixtureValue[];
        readonly acrossCount: number;
        readonly truncated: boolean;
        readonly rows: readonly {
          readonly key: readonly FixtureValue[];
          readonly cells: readonly (readonly FixtureValue[] | null)[];
          readonly rowTotals?: readonly FixtureValue[];
        }[];
        readonly columnTotals?: readonly (readonly FixtureValue[])[];
        readonly grandTotal?: readonly FixtureValue[];
      }
    | { readonly error: readonly GridSourceErrorCode[] };
}

/**
 * A check of a source's own text order and equality on the labels of
 * `labels` (a category field), which holds whatever it declares. Sorted
 * by them, ascending, missing labels come last, and windows of three rows
 * agree with the whole list. Sorted descending, missing labels come last
 * again, and the rest in reverse, but for ties, which go by the key both
 * ways: so the two orders split the rows into the same runs of labels the
 * source finds equal; declared in UTF-16 order, the runs are in it.
 * Grouped by the field, there is a group per run, in order, of as many
 * rows, windows of three agreeing with the whole, and the missing group
 * last; a group's key is one of its run's labels, or one the source spells
 * its own way whose group holds exactly its run's rows. Of a source whose
 * labels are equal only when identical, a run's labels are one label,
 * which no other run has. The step reads only what a grid reads (rows
 * sorted by the field, groups, and a group's rows), and fails, naming the
 * read, where the source refuses one.
 * @experimental
 */
export interface FixtureLabels {
  readonly labels: string;
}

/** @experimental */
export interface SourceFixture {
  readonly name: string;
  readonly topic: "missing" | "strings" | "time" | "groups" | "pagination" | "pivots";
  readonly description: string;
  /** The key field: unique, unchanging. */
  readonly key: string;
  readonly columns: Readonly<Record<string, FixtureColumn>>;
  readonly steps: readonly (
    | FixtureRequest
    | FixtureInsert
    | FixtureTotals
    | FixturePivot
    | FixtureLabels
  )[];
}

/**
 * Where a server's tests install a fixture's rows, as a source named as they like.
 * @experimental
 */
export interface ConformanceDriver {
  /**
   * Installs a fixture's rows. Of a source without infinities, the
   * fixture's infinities are stored as it stores what reads as missing,
   * or as it reads them.
   */
  install(fixture: SourceFixture): GridSource | Promise<GridSource>;
  /** Appends rows to an installed fixture's data; without it, insert steps are skipped. */
  insert?(source: GridSource, rows: FixtureInsert["insert"]): void | Promise<void>;
  /** Removes an installed fixture. */
  remove?(source: GridSource): void | Promise<void>;
}

/**
 * Steps checked, skipped (what the source cannot take), and not applying
 * (what it declares otherwise than they assume), and the failures.
 * @experimental
 */
export interface ConformanceReport {
  readonly checked: number;
  readonly skipped: number;
  readonly notApplicable: number;
  readonly failures: readonly {
    readonly fixture: string;
    readonly step: number;
    readonly problem: string;
  }[];
}

/** Every operation, of field `v` but the first count. */
const EVERY_OP: readonly GridAggregate[] = [
  { op: "count", as: "n" },
  { op: "count", field: "v", as: "values" },
  { op: "sum", field: "v", as: "sum" },
  { op: "mean", field: "v", as: "mean" },
  { op: "min", field: "v", as: "min" },
  { op: "max", field: "v", as: "max" },
];
const SUMS: readonly GridAggregate[] = [
  { op: "count", as: "n" },
  { op: "sum", field: "v", as: "sum" },
  { op: "mean", field: "v", as: "mean" },
];

const INF = { number: "+infinity" } as const;
const NEG = { number: "-infinity" } as const;
/** Instants as epoch milliseconds. */
const at = (iso: string) => Date.parse(iso);

const missing: SourceFixture = {
  name: "missing values and NaN",
  topic: "missing",
  description:
    "Missing numbers (NaN) and categories sort last in both directions; infinities are ordered values but no aggregate reads them (of a source without infinities, they are missing); missing values compare false except as unequal.",
  key: "id",
  columns: {
    id: { kind: "number", values: [1, 2, 3, 4, 5, 6, 7, 8] },
    v: { kind: "number", values: [3, null, -1, INF, 0, NEG, null, 2] },
    host: { kind: "category", values: ["a", null, "b", "a", null, "c", "b", "a"] },
  },
  steps: [
    {
      query: { sort: [{ field: "v" }] },
      offset: 0,
      limit: 10,
      fields: ["id", "v"],
      assumes: { infinities: true },
      expect: {
        total: 8,
        rows: [
          [6, NEG],
          [3, -1],
          [5, 0],
          [8, 2],
          [1, 3],
          [4, INF],
          [2, null],
          [7, null],
        ],
      },
    },
    {
      query: { sort: [{ field: "v" }] },
      offset: 0,
      limit: 10,
      fields: ["id", "v"],
      assumes: { infinities: false },
      expect: {
        total: 8,
        rows: [
          [3, -1],
          [5, 0],
          [8, 2],
          [1, 3],
          [2, null],
          [4, null],
          [6, null],
          [7, null],
        ],
      },
    },
    // Totals read the rows' finite values, as groups do.
    { query: { sort: [{ field: "v" }] }, totals: EVERY_OP, expect: [8, 4, 4, 1, -1, 3] },
    {
      query: { sort: [{ field: "v", order: "descending" }] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      assumes: { infinities: true },
      expect: { total: 8, rows: [[4], [1], [8], [5], [3], [6], [2], [7]] },
    },
    {
      query: { sort: [{ field: "v", order: "descending" }] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      assumes: { infinities: false },
      expect: { total: 8, rows: [[1], [8], [5], [3], [2], [4], [6], [7]] },
    },
    {
      query: { sort: [{ field: "host", order: "descending" }] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      expect: { total: 8, rows: [[6], [3], [7], [1], [4], [8], [2], [5]] },
    },
    {
      query: { filter: ["missing", ["field", "v"]] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      assumes: { infinities: true },
      expect: { total: 2, rows: [[2], [7]] },
    },
    {
      query: { filter: ["missing", ["field", "v"]] },
      totals: EVERY_OP,
      assumes: { infinities: true },
      expect: [2, 0, null, null, null, null],
    },
    {
      query: { filter: ["missing", ["field", "v"]] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      assumes: { infinities: false },
      expect: { total: 4, rows: [[2], [4], [6], [7]] },
    },
    {
      query: { filter: ["missing", ["field", "v"]] },
      totals: EVERY_OP,
      assumes: { infinities: false },
      expect: [4, 0, null, null, null, null],
    },
    {
      query: { filter: ["==", ["field", "host"], "c"] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      expect: { total: 1, rows: [[6]] },
    },
    {
      query: { filter: ["==", ["field", "host"], "c"] },
      totals: EVERY_OP,
      expect: [1, 0, null, null, null, null],
    },
    {
      query: { filter: ["!=", ["field", "v"], 3] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      expect: { total: 7, rows: [[2], [3], [4], [5], [6], [7], [8]] },
    },
    {
      query: { filter: [">", ["field", "v"], 0] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      assumes: { infinities: true },
      expect: { total: 3, rows: [[1], [4], [8]] },
    },
    // Totals are of the rows the query keeps.
    {
      query: { filter: [">", ["field", "v"], 0] },
      totals: EVERY_OP,
      assumes: { infinities: true },
      expect: [3, 2, 5, 2.5, 2, 3],
    },
    {
      query: { filter: [">", ["field", "v"], 0] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      assumes: { infinities: false },
      expect: { total: 2, rows: [[1], [8]] },
    },
    {
      query: { filter: [">", ["field", "v"], 0] },
      totals: EVERY_OP,
      assumes: { infinities: false },
      expect: [2, 2, 5, 2.5, 2, 3],
    },
    {
      query: { filter: ["==", ["field", "host"], null] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      expect: { total: 2, rows: [[2], [5]] },
    },
    {
      query: { filter: ["in", ["field", "host"], "a", null] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      expect: { total: 5, rows: [[1], [2], [4], [5], [8]] },
    },
    {
      query: {
        group: {
          by: ["host"],
          aggregate: [
            { op: "count", as: "n" },
            { op: "count", field: "v", as: "values" },
            { op: "sum", field: "v", as: "sum" },
            { op: "mean", field: "v", as: "mean" },
            { op: "min", field: "v", as: "min" },
            { op: "max", field: "v", as: "max" },
          ],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 4,
        rows: [
          ["a", 3, 2, 5, 2.5, 2, 3, 3, 3],
          ["b", 2, 1, -1, -1, -1, -1, 2, 2],
          ["c", 1, 0, null, null, null, null, 1, 1],
          [null, 2, 1, 0, 0, 0, 0, 2, 2],
        ],
      },
    },
    {
      query: {
        group: {
          by: ["host"],
          aggregate: [{ op: "mean", field: "v", as: "mean" }],
          sort: [{ field: "mean", order: "descending" }],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 4,
        rows: [
          ["a", 2.5, 3, 3],
          [null, 0, 2, 2],
          ["b", -1, 2, 2],
          ["c", null, 1, 1],
        ],
      },
    },
  ],
};

const strings: SourceFixture = {
  name: "string order",
  topic: "strings",
  description:
    "Labels order by UTF-16 code units (not code points, bytes, a locale, or case folding) and compare equal only when identical (no Unicode normalization), unless the source declares an order or equality of its own; either way they order consistently, ties by key; the empty label is not missing.",
  key: "id",
  columns: {
    id: { kind: "number", values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
    s: {
      kind: "category",
      values: ["b", "B", "a", "", null, "é", "é", "\u{1F600}", "�", "10", "9", "a b"],
    },
  },
  steps: [
    {
      query: { sort: [{ field: "s" }] },
      offset: 0,
      limit: 20,
      fields: ["id", "s"],
      assumes: { textOrder: "utf16", textEquality: "identical" },
      expect: {
        total: 12,
        rows: [
          [4, ""],
          [10, "10"],
          [11, "9"],
          [2, "B"],
          [3, "a"],
          [12, "a b"],
          [1, "b"],
          [7, "é"],
          [6, "é"],
          [8, "\u{1F600}"],
          [9, "�"],
          [5, null],
        ],
      },
    },
    {
      query: { sort: [{ field: "s", order: "descending" }] },
      offset: 0,
      limit: 20,
      fields: ["id"],
      assumes: { textOrder: "utf16", textEquality: "identical" },
      expect: {
        total: 12,
        rows: [[9], [8], [6], [7], [1], [12], [3], [2], [11], [10], [4], [5]],
      },
    },
    {
      query: { filter: ["==", ["field", "s"], "é"] },
      offset: 0,
      limit: 20,
      fields: ["id"],
      assumes: { textEquality: "identical" },
      expect: { total: 1, rows: [[6]] },
    },
    {
      query: { filter: ["==", ["field", "s"], ""] },
      offset: 0,
      limit: 20,
      fields: ["id"],
      expect: { total: 1, rows: [[4]] },
    },
    {
      query: { filter: [">", ["field", "s"], "a"] },
      offset: 0,
      limit: 20,
      fields: ["id"],
      assumes: { textOrder: "utf16" },
      expect: { total: 6, rows: [[1], [6], [7], [8], [9], [12]] },
    },
    {
      // Windows have dictionaries of their own: a label's code means nothing across windows.
      query: { sort: [{ field: "s", order: "descending" }] },
      offset: 4,
      limit: 3,
      fields: ["s"],
      assumes: { textOrder: "utf16", textEquality: "identical" },
      expect: { total: 12, rows: [["b"], ["a b"], ["a"]] },
    },
    { labels: "s" },
  ],
};

const time: SourceFixture = {
  name: "time instants",
  topic: "time",
  description:
    "Times are epoch milliseconds: they filter, sort, and aggregate as instants, whatever zone a grid shows them in (01:15 EST after 01:30 EDT on the night clocks fall back). A query's days are its zone's, not 24-hour spans: grouped by the day in New York, the times fall in the same days as the `day` labels give.",
  key: "id",
  columns: {
    id: { kind: "number", values: [1, 2, 3, 4, 5, 6, 7] },
    t: {
      kind: "time",
      values: [
        at("2026-11-01T05:30:00Z"),
        at("2026-11-01T06:15:00Z"),
        at("2026-11-01T04:59:59.999Z"),
        -1,
        0,
        null,
        at("2026-03-08T07:30:00Z"),
      ],
    },
    day: {
      kind: "category",
      values: [
        "2026-11-01",
        "2026-11-01",
        "2026-11-01",
        "1969-12-31",
        "1969-12-31",
        null,
        "2026-03-08",
      ],
    },
  },
  steps: [
    {
      query: { sort: [{ field: "t" }] },
      offset: 0,
      limit: 10,
      fields: ["id", "t"],
      expect: {
        total: 7,
        rows: [
          [4, -1],
          [5, 0],
          [7, at("2026-03-08T07:30:00Z")],
          [3, at("2026-11-01T04:59:59.999Z")],
          [1, at("2026-11-01T05:30:00Z")],
          [2, at("2026-11-01T06:15:00Z")],
          [6, null],
        ],
      },
    },
    {
      query: { filter: [">=", ["field", "t"], at("2026-11-01T06:00:00Z")] },
      offset: 0,
      limit: 10,
      fields: ["id"],
      expect: { total: 1, rows: [[2]] },
    },
    {
      query: {
        filter: [
          "and",
          [">=", ["field", "t"], at("2026-11-01T04:00:00Z")],
          ["<", ["field", "t"], at("2026-11-01T06:00:00Z")],
        ],
      },
      offset: 0,
      limit: 10,
      fields: ["id"],
      expect: { total: 2, rows: [[1], [3]] },
    },
    {
      query: {
        group: {
          by: ["day"],
          aggregate: [
            { op: "count", as: "n" },
            { op: "min", field: "t", as: "first" },
            { op: "max", field: "t", as: "last" },
          ],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 4,
        rows: [
          ["1969-12-31", 2, -1, 0, 2, 2],
          ["2026-03-08", 1, at("2026-03-08T07:30:00Z"), at("2026-03-08T07:30:00Z"), 1, 1],
          ["2026-11-01", 3, at("2026-11-01T04:59:59.999Z"), at("2026-11-01T06:15:00Z"), 3, 3],
          [null, 1, null, null, 1, 1],
        ],
      },
    },
    {
      query: {
        timeZone: "America/New_York",
        group: {
          by: [{ field: "t", unit: "day" }],
          aggregate: [
            { op: "count", as: "n" },
            { op: "min", field: "t", as: "first" },
            { op: "max", field: "t", as: "last" },
          ],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 4,
        rows: [
          [at("1969-12-31T05:00:00Z"), 2, -1, 0, 2, 2],
          [
            at("2026-03-08T05:00:00Z"),
            1,
            at("2026-03-08T07:30:00Z"),
            at("2026-03-08T07:30:00Z"),
            1,
            1,
          ],
          [
            at("2026-11-01T04:00:00Z"),
            3,
            at("2026-11-01T04:59:59.999Z"),
            at("2026-11-01T06:15:00Z"),
            3,
            3,
          ],
          [null, 1, null, null, 1, 1],
        ],
      },
    },
  ],
};

const COUNT: readonly GridAggregate[] = [{ op: "count", as: "n" }];
const NEW_YORK = "America/New_York";

const calendar: SourceFixture = {
  name: "calendar buckets",
  topic: "time",
  description:
    "A time's bucket is the first instant whose reading on the query's zone clock is the bucket's first reading or later (New York's clock here). The repeated 01:00 hour of the night clocks fall back is one bucket of two readings; the skipped 02:00 hour of the spring is none. Weeks start on `weekStart` (Monday unless given), and a zone is UTC unless given. A parent key must start a bucket; a calendar a source cannot read is refused.",
  key: "id",
  columns: {
    id: { kind: "number", values: [1, 2, 3, 4, 5, 6, 7, 8] },
    t: {
      kind: "time",
      values: [
        at("2026-11-01T05:30:00Z"), // 01:30 EDT
        at("2026-11-01T06:15:00Z"), // 01:15 EST, the same hour on the clock
        at("2026-11-01T04:59:59.999Z"), // 00:59:59.999 EDT
        at("2026-03-08T07:30:00Z"), // 03:30 EDT, after the skipped hour
        at("2026-03-08T06:59:59.999Z"), // 01:59:59.999 EST, before it
        null,
        -1, // 18:59:59.999 EST on 31 December 1969
        at("2026-01-04T12:00:00Z"), // a Sunday
      ],
    },
  },
  steps: [
    {
      query: {
        timeZone: NEW_YORK,
        group: { by: [{ field: "t", unit: "hour" }], aggregate: COUNT },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 7,
        rows: [
          [at("1969-12-31T23:00:00Z"), 1, 1, 1],
          [at("2026-01-04T12:00:00Z"), 1, 1, 1],
          [at("2026-03-08T06:00:00Z"), 1, 1, 1],
          [at("2026-03-08T07:00:00Z"), 1, 1, 1],
          [at("2026-11-01T04:00:00Z"), 1, 1, 1],
          [at("2026-11-01T05:00:00Z"), 2, 2, 2],
          [null, 1, 1, 1],
        ],
      },
    },
    {
      query: {
        timeZone: NEW_YORK,
        sort: [{ field: "t" }],
        group: { by: [{ field: "t", unit: "hour" }], aggregate: COUNT },
      },
      parent: [at("2026-11-01T05:00:00Z")],
      offset: 0,
      limit: 10,
      fields: ["id"],
      expect: { total: 2, rows: [[1], [2]] },
    },
    {
      query: {
        timeZone: NEW_YORK,
        group: { by: [{ field: "t", unit: "hour" }], aggregate: COUNT },
      },
      parent: [at("2026-11-01T05:30:00Z")],
      offset: 0,
      limit: 10,
      expect: { error: ["invalid-query"] },
    },
    {
      query: {
        filter: ["<=", ["field", "t"], at("2026-01-05T00:00:00Z")],
        group: { by: [{ field: "t", unit: "week" }], aggregate: COUNT },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 2,
        rows: [
          [at("1969-12-29T00:00:00Z"), 1, 1, 1],
          [at("2025-12-29T00:00:00Z"), 1, 1, 1],
        ],
      },
    },
    {
      query: {
        weekStart: "sun",
        filter: ["<=", ["field", "t"], at("2026-01-05T00:00:00Z")],
        group: { by: [{ field: "t", unit: "week" }], aggregate: COUNT },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 2,
        rows: [
          [at("1969-12-28T00:00:00Z"), 1, 1, 1],
          [at("2026-01-04T00:00:00Z"), 1, 1, 1],
        ],
      },
    },
    {
      query: {
        group: {
          by: [{ field: "t", unit: "quarter" }],
          aggregate: COUNT,
          sort: [{ field: "t", order: "descending" }],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 4,
        rows: [
          [at("2026-10-01T00:00:00Z"), 3, 3, 3],
          [at("2026-01-01T00:00:00Z"), 3, 3, 3],
          [at("1969-10-01T00:00:00Z"), 1, 1, 1],
          [null, 1, 1, 1],
        ],
      },
    },
    {
      query: {
        timeZone: NEW_YORK,
        filter: [
          "==",
          ["bucket", ["field", "t"], "month", NEW_YORK, "mon"],
          at("2026-03-01T05:00:00Z"),
        ],
      },
      offset: 0,
      limit: 10,
      fields: ["id"],
      expect: { total: 2, rows: [[4], [5]] },
    },
    ...(
      [
        { timeZone: "local" },
        { timeZone: "Mars/Olympus" },
        { weekStart: "monday" },
        { group: { by: [{ field: "t", unit: "fortnight" }], aggregate: [] } },
        { group: { by: [{ field: "t", bin: { step: 86_400_000 } }], aggregate: [] } },
        { group: { by: [{ field: "id", unit: "day" }], aggregate: [] } },
        { group: { by: [{ field: "t", unit: "day", bin: { step: 1 } }], aggregate: [] } },
      ] as const
    ).map(
      (query): FixtureRequest => ({
        query: query as FixtureRequest["query"],
        offset: 0,
        limit: 10,
        expect: { error: ["invalid-query"] },
      }),
    ),
  ],
};

const bins: SourceFixture = {
  name: "number bins",
  topic: "groups",
  description:
    "A bin `step` wide from `origin` (0 unless given) holds [start, start + step), its edges the nearest numbers to origin + i × step worked in decimal digits, so 0.3 starts a bin 0.1 wide and its neighbor below does not. Missing values and both infinities are in the missing bin. Keys sort by number, missing last either way. A step too fine for the values kept is refused.",
  key: "id",
  columns: {
    id: { kind: "number", values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
    v: {
      kind: "number",
      values: [
        -25,
        0,
        24.999999999999996,
        25,
        null,
        INF,
        NEG,
        0.29999999999999993,
        0.3,
        0.30000000000000004,
      ],
    },
  },
  steps: [
    {
      query: { group: { by: [{ field: "v", bin: { step: 25 } }], aggregate: COUNT } },
      offset: 0,
      limit: 10,
      expect: {
        total: 4,
        rows: [
          [-25, 1, 1, 1],
          [0, 5, 5, 5],
          [25, 1, 1, 1],
          [null, 3, 3, 3],
        ],
      },
    },
    {
      query: {
        sort: [{ field: "id" }],
        group: { by: [{ field: "v", bin: { step: 25 } }], aggregate: COUNT },
      },
      parent: [null],
      offset: 0,
      limit: 10,
      fields: ["id", "v"],
      expect: {
        total: 3,
        rows: [
          [5, null],
          [6, INF],
          [7, NEG],
        ],
      },
    },
    {
      query: {
        sort: [{ field: "id" }],
        group: { by: [{ field: "v", bin: { step: 25 } }], aggregate: COUNT },
      },
      parent: [10],
      offset: 0,
      limit: 10,
      expect: { error: ["invalid-query"] },
    },
    {
      query: {
        group: {
          by: [{ field: "v", bin: { step: 25 } }],
          aggregate: COUNT,
          sort: [{ field: "v", order: "descending" }],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 4,
        rows: [
          [25, 1, 1, 1],
          [0, 5, 5, 5],
          [-25, 1, 1, 1],
          [null, 3, 3, 3],
        ],
      },
    },
    {
      query: { group: { by: [{ field: "v", bin: { step: 25, origin: 5 } }], aggregate: COUNT } },
      offset: 0,
      limit: 10,
      expect: {
        total: 4,
        rows: [
          [-45, 1, 1, 1],
          [-20, 4, 4, 4],
          [5, 2, 2, 2],
          [null, 3, 3, 3],
        ],
      },
    },
    {
      query: {
        filter: ["and", [">", ["field", "v"], 0.2], ["<", ["field", "v"], 1]],
        group: { by: [{ field: "v", bin: { step: 0.1 } }], aggregate: COUNT },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 2,
        rows: [
          [0.2, 1, 1, 1],
          [0.3, 2, 2, 2],
        ],
      },
    },
    {
      query: { group: { by: [{ field: "v", bin: { step: 1e-300 } }], aggregate: COUNT } },
      offset: 0,
      limit: 10,
      expect: { error: ["unsupported-query"] },
    },
    ...(
      [{ step: 0 }, { step: -25 }, { step: 25, origin: "5" }, { step: 25, width: 25 }] as const
    ).map(
      (bin): FixtureRequest => ({
        query: { group: { by: [{ field: "v", bin } as never], aggregate: [] } },
        offset: 0,
        limit: 10,
        expect: { error: ["invalid-query"] },
      }),
    ),
  ],
};

const groups: SourceFixture = {
  name: "group and leaf sorts",
  topic: "groups",
  description:
    "Filters apply before groups; aggregates order every level, a grouping field its own; ties and unsorted groups go by their own value, ascending, missing last; rows sort within their group, ties by key; the same label under two parents is two groups.",
  key: "id",
  columns: {
    id: { kind: "number", values: [1, 2, 3, 4, 5, 6, 7, 8, 9] },
    region: { kind: "category", values: ["eu", "eu", "eu", "us", "us", "us", "us", null, "eu"] },
    service: {
      kind: "category",
      values: ["api", "api", "db", "api", "web", "web", "db", "api", "web"],
    },
    latency: { kind: "number", values: [10, 30, 5, 20, 1, 3, null, 7, 2] },
    k: { kind: "number", values: [1, INF, NEG, null, 1, -0, 0, 2, 1] },
  },
  steps: [
    {
      query: {
        group: {
          by: ["region", "service"],
          aggregate: [
            { op: "count", as: "n" },
            { op: "sum", field: "latency", as: "total" },
          ],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 3,
        rows: [
          ["eu", 4, 47, 4, 3],
          ["us", 4, 24, 4, 3],
          [null, 1, 7, 1, 1],
        ],
      },
    },
    {
      query: {
        group: {
          by: ["region", "service"],
          aggregate: [
            { op: "count", as: "n" },
            { op: "sum", field: "latency", as: "total" },
          ],
          sort: [{ field: "total", order: "descending" }],
        },
      },
      parent: ["us"],
      offset: 0,
      limit: 10,
      expect: {
        total: 3,
        rows: [
          ["us", "api", 1, 20, 1, 1],
          ["us", "web", 2, 4, 2, 2],
          ["us", "db", 1, null, 1, 1],
        ],
      },
    },
    {
      query: {
        group: {
          by: ["region", "service"],
          aggregate: [{ op: "count", as: "n" }],
          sort: [{ field: "n" }],
        },
      },
      parent: ["eu"],
      offset: 0,
      limit: 10,
      expect: {
        total: 3,
        rows: [
          ["eu", "db", 1, 1, 1],
          ["eu", "web", 1, 1, 1],
          ["eu", "api", 2, 2, 2],
        ],
      },
    },
    {
      query: {
        group: {
          by: ["region", "service"],
          aggregate: [{ op: "count", as: "n" }],
          sort: [{ field: "service", order: "descending" }],
        },
      },
      parent: ["eu"],
      offset: 0,
      limit: 10,
      expect: {
        total: 3,
        rows: [
          ["eu", "web", 1, 1, 1],
          ["eu", "db", 1, 1, 1],
          ["eu", "api", 2, 2, 2],
        ],
      },
    },
    {
      query: {
        sort: [{ field: "latency", order: "descending" }],
        group: { by: ["region", "service"], aggregate: [] },
      },
      parent: ["us", "web"],
      offset: 0,
      limit: 10,
      fields: ["id", "latency"],
      expect: {
        total: 2,
        rows: [
          [6, 3],
          [5, 1],
        ],
      },
    },
    {
      query: {
        sort: [{ field: "service" }],
        group: { by: ["region"], aggregate: [] },
      },
      parent: ["eu"],
      offset: 0,
      limit: 10,
      fields: ["id"],
      expect: { total: 4, rows: [[1], [2], [3], [9]] },
    },
    {
      query: {
        filter: [">", ["field", "latency"], 4],
        group: { by: ["region"], aggregate: [{ op: "count", as: "n" }] },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 3,
        rows: [
          ["eu", 3, 3, 3],
          ["us", 1, 1, 1],
          [null, 1, 1, 1],
        ],
      },
    },
    {
      // -0 is 0; infinities are groups of their own, apart from missing values.
      query: { group: { by: ["k"], aggregate: [{ op: "count", as: "n" }] } },
      offset: 0,
      limit: 10,
      assumes: { infinities: true },
      expect: {
        total: 6,
        rows: [
          [NEG, 1, 1, 1],
          [0, 2, 2, 2],
          [1, 3, 3, 3],
          [2, 1, 1, 1],
          [INF, 1, 1, 1],
          [null, 1, 1, 1],
        ],
      },
    },
    {
      query: { group: { by: ["k"], aggregate: [] } },
      parent: [INF],
      offset: 0,
      limit: 10,
      fields: ["id"],
      assumes: { infinities: true },
      expect: { total: 1, rows: [[2]] },
    },
    // Of a source without infinities, they are in the missing group.
    {
      query: { group: { by: ["k"], aggregate: [{ op: "count", as: "n" }] } },
      offset: 0,
      limit: 10,
      assumes: { infinities: false },
      expect: {
        total: 4,
        rows: [
          [0, 2, 2, 2],
          [1, 3, 3, 3],
          [2, 1, 1, 1],
          [null, 3, 3, 3],
        ],
      },
    },
    {
      query: { group: { by: ["k"], aggregate: [] } },
      parent: [null],
      offset: 0,
      limit: 10,
      fields: ["id"],
      assumes: { infinities: false },
      expect: { total: 3, rows: [[2], [3], [4]] },
    },
  ],
};

const pagination: SourceFixture = {
  name: "pagination stability",
  topic: "pagination",
  description:
    "Windows of one snapshot fit together without gaps or repeats, in any order and overlapping; ties go by key; an answer past the end has no rows but reports the total; one ending the list reports its total.",
  key: "id",
  columns: {
    id: { kind: "number", values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
    v: { kind: "number", values: [0, 1, 2, 0, 1, 2, 0, 1, 2, 0] },
  },
  steps: [
    // Out of order: the end first.
    {
      query: { sort: [{ field: "v" }] },
      offset: 6,
      limit: 4,
      fields: ["id"],
      expect: { total: 10, rows: [[7], [2], [5], [8]] },
    },
    {
      query: { sort: [{ field: "v" }] },
      offset: 0,
      limit: 4,
      fields: ["id"],
      expect: { total: 10, rows: [[0], [3], [6], [9]] },
    },
    // Overlapping windows agree where they overlap.
    {
      query: { sort: [{ field: "v" }] },
      offset: 2,
      limit: 4,
      fields: ["id"],
      expect: { total: 10, rows: [[6], [9], [1], [4]] },
    },
    {
      query: { sort: [{ field: "v" }] },
      offset: 4,
      limit: 3,
      fields: ["id"],
      expect: { total: 10, rows: [[1], [4], [7]] },
    },
    {
      query: { sort: [{ field: "v" }] },
      offset: 20,
      limit: 5,
      fields: ["id"],
      expect: { total: 10, rows: [] },
    },
    {
      query: { filter: false },
      offset: 0,
      limit: 5,
      fields: ["id"],
      expect: { total: 0, rows: [] },
    },
    // Over no rows, counts are 0 and every numeric statistic is missing.
    { query: { filter: false }, totals: SUMS, expect: [0, null, null] },
    // A full window ending the list may leave its total unsaid.
    {
      query: {},
      offset: 5,
      limit: 5,
      fields: ["id"],
      expect: { total: 10, rows: [[5], [6], [7], [8], [9]] },
    },
    // Rows added later are not in the snapshot (or it expires).
    { insert: { id: [10], v: [0] } },
    {
      query: { sort: [{ field: "v" }] },
      offset: 0,
      limit: 5,
      fields: ["id"],
      expect: { total: 10, rows: [[0], [3], [6], [9], [1]] },
    },
    { query: { sort: [{ field: "v" }] }, totals: SUMS, expect: [10, 9, 0.9] },
  ],
};

// Pivots: six orders of 10 to 60, twenty days apart from 1 January 2025
// (UTC), north and south in turn.
const JAN = 1_735_689_600_000;
const FEB = 1_738_368_000_000;
const MAR = 1_740_787_200_000;
const APR = 1_743_465_600_000;
const BY_MONTH = { field: "placed", unit: "month" } as const;
const SALES: readonly GridAggregate[] = [{ op: "sum", field: "amount", as: "sales" }];
/** The worked example: two months kept, rows by February's sales, every total. */
const FEBRUARY = {
  pivot: {
    by: ["region"],
    across: BY_MONTH,
    aggregate: SALES,
    totals: true,
    maxKeys: 2,
    sort: [{ across: FEB, aggregate: "sales", order: "descending" }],
  },
} as const;
const FEBRUARY_META = {
  total: 2,
  across: [JAN, FEB],
  acrossCount: 4,
  truncated: true,
  columnTotals: [[30], [30]],
  grandTotal: [210],
} as const;
const NORTH = { key: ["N"], cells: [[10], [30]], rowTotals: [90] } as const;
const SOUTH = { key: ["S"], cells: [[20], null], rowTotals: [120] } as const;

const orders: SourceFixture = {
  name: "pivot of orders",
  topic: "pivots",
  description:
    "One row per region, one column per month and aggregate: absent cells are null, totals cover every month (those left out too) and come only as asked; the first `maxKeys` months are kept, `truncated` only where some were left out; rows sort by a cell before paging, and every window of a snapshot repeats its keys across and totals, whatever its offset.",
  key: "id",
  columns: {
    id: { kind: "number", values: [0, 1, 2, 3, 4, 5] },
    region: { kind: "category", values: ["N", "S", "N", "S", "N", "S"] },
    placed: {
      kind: "time",
      values: [
        1_735_689_600_000, 1_737_417_600_000, 1_739_145_600_000, 1_740_873_600_000,
        1_742_601_600_000, 1_744_329_600_000,
      ],
    },
    amount: { kind: "number", values: [10, 20, 30, 40, 50, 60] },
  },
  steps: [
    // A later window first, then the first, overlapping, and past the end.
    { query: FEBRUARY, offset: 1, limit: 1, expect: { ...FEBRUARY_META, rows: [SOUTH] } },
    { query: FEBRUARY, offset: 0, limit: 1, expect: { ...FEBRUARY_META, rows: [NORTH] } },
    { query: FEBRUARY, offset: 0, limit: 2, expect: { ...FEBRUARY_META, rows: [NORTH, SOUTH] } },
    { query: FEBRUARY, offset: 5, limit: 2, expect: { ...FEBRUARY_META, rows: [] } },
    // No totals unless asked.
    {
      query: { pivot: { by: ["region"], across: BY_MONTH, aggregate: SALES } },
      offset: 0,
      limit: 10,
      expect: {
        total: 2,
        across: [JAN, FEB, MAR, APR],
        acrossCount: 4,
        truncated: false,
        rows: [
          { key: ["N"], cells: [[10], [30], [50], null] },
          { key: ["S"], cells: [[20], null, [40], [60]] },
        ],
      },
    },
    {
      query: {
        pivot: { by: ["region"], across: BY_MONTH, aggregate: SALES, totals: true, maxKeys: 4 },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 2,
        across: [JAN, FEB, MAR, APR],
        acrossCount: 4,
        truncated: false,
        rows: [
          { key: ["N"], cells: [[10], [30], [50], null], rowTotals: [90] },
          { key: ["S"], cells: [[20], null, [40], [60]], rowTotals: [120] },
        ],
        columnTotals: [[30], [30], [90], [60]],
        grandTotal: [210],
      },
    },
    // The filter decides which month is first; the last three months, newest first.
    {
      query: {
        filter: [">", ["field", "amount"], 25],
        pivot: {
          by: ["region"],
          across: BY_MONTH,
          aggregate: SALES,
          totals: { columns: true },
          maxKeys: 1,
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 2,
        across: [FEB],
        acrossCount: 3,
        truncated: true,
        rows: [
          { key: ["N"], cells: [[30]], rowTotals: [80] },
          { key: ["S"], cells: [null], rowTotals: [100] },
        ],
      },
    },
    {
      query: {
        pivot: {
          by: ["region"],
          across: BY_MONTH,
          aggregate: SALES,
          totals: { row: true },
          acrossOrder: "descending",
          maxKeys: 3,
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 2,
        across: [APR, MAR, FEB],
        acrossCount: 4,
        truncated: true,
        rows: [
          { key: ["N"], cells: [null, [50], [30]] },
          { key: ["S"], cells: [[60], [40], null] },
        ],
        columnTotals: [[60], [90], [30]],
      },
    },
    // Rows added later are not in the snapshot (or it expires).
    { insert: { id: [6], region: ["N"], placed: [JAN], amount: [1000] } },
    { query: FEBRUARY, offset: 0, limit: 2, expect: { ...FEBRUARY_META, rows: [NORTH, SOUTH] } },
  ],
};

/** Two block edges of 64 keys, and two keys past the second: 1 to 129, then the missing one. */
const WIDE = 130;
const EDGE = 64;
const wideKeys = Array.from({ length: WIDE }, (_, k) => (k < WIDE - 1 ? k + 1 : null));
/** "early" has an order under every key, of 1000 and its place; "late" from the second block on, of its place. */
const EARLY = wideKeys.map((_, k) => 1000 + k);
const LATE = wideKeys.map((_, k) => k).slice(EDGE);
const summed = (values: readonly number[]) => values.reduce((sum, v) => sum + v, 0);

const wide: SourceFixture = {
  name: "pivot of more keys across than a block",
  topic: "pivots",
  description:
    "A pivot of 130 keys across is read in blocks of the keys the source declares (`acrossBlockSize`, 64 by default): each answer lists every key, and has the cells and column totals of its block alone, for the same rows in the same order; a row without a cell in a block is still a row there, totals of rows cover every key, the missing key is last, and rows sort by a key of another block.",
  key: "id",
  columns: {
    id: { kind: "number", values: Array.from({ length: 2 * WIDE - EDGE }, (_, i) => i) },
    g: {
      kind: "category",
      values: [...EARLY.map(() => "early"), ...LATE.map(() => "late")],
    },
    k: { kind: "number", values: [...wideKeys, ...wideKeys.slice(EDGE)] },
    v: { kind: "number", values: [...EARLY, ...LATE] },
  },
  steps: [
    {
      query: {
        pivot: {
          by: ["g"],
          across: "k",
          aggregate: [{ op: "sum", field: "v", as: "sum" }],
          totals: true,
          maxKeys: WIDE,
          sort: [{ across: WIDE - 1, aggregate: "sum" }],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 2,
        across: wideKeys,
        acrossCount: WIDE,
        truncated: false,
        rows: [
          {
            key: ["late"],
            cells: wideKeys.map((_, k) => (k < EDGE ? null : [k])),
            rowTotals: [summed(LATE)],
          },
          { key: ["early"], cells: EARLY.map((v) => [v]), rowTotals: [summed(EARLY)] },
        ],
        columnTotals: EARLY.map((v, k) => [k < EDGE ? v : v + k]),
        grandTotal: [summed(EARLY) + summed(LATE)],
      },
    },
  ],
};

const denominators: SourceFixture = {
  name: "pivot denominators",
  topic: "pivots",
  description:
    "Totals are of the rows they cover, not of the cells shown: a mean over every finite value (not a mean of means), whatever the keys kept; a cell whose rows hold no finite value has counts and missing statistics, unlike an absent one; a row whose rows all sit under keys left out is a row; no rows give zero counts and missing statistics.",
  key: "id",
  columns: {
    id: { kind: "number", values: [0, 1, 2, 3, 4, 5] },
    d: { kind: "category", values: ["A", "A", "A", "B", "B", "C"] },
    x: { kind: "category", values: ["X", "X", "Y", "X", "Y", "Y"] },
    v: { kind: "number", values: [2, 4, 12, 12, null, null] },
  },
  steps: [
    {
      query: { pivot: { by: ["d"], across: "x", aggregate: EVERY_OP, totals: true, maxKeys: 1 } },
      offset: 0,
      limit: 10,
      expect: {
        total: 3,
        across: ["X"],
        acrossCount: 2,
        truncated: true,
        rows: [
          { key: ["A"], cells: [[2, 2, 6, 3, 2, 4]], rowTotals: [3, 3, 18, 6, 2, 12] },
          { key: ["B"], cells: [[1, 1, 12, 12, 12, 12]], rowTotals: [2, 1, 12, 12, 12, 12] },
          { key: ["C"], cells: [null], rowTotals: [1, 0, null, null, null, null] },
        ],
        columnTotals: [[3, 3, 18, 6, 2, 12]],
        grandTotal: [6, 4, 30, 7.5, 2, 12],
      },
    },
    {
      query: { pivot: { by: ["d"], across: "x", aggregate: EVERY_OP } },
      offset: 0,
      limit: 10,
      expect: {
        total: 3,
        across: ["X", "Y"],
        acrossCount: 2,
        truncated: false,
        rows: [
          {
            key: ["A"],
            cells: [
              [2, 2, 6, 3, 2, 4],
              [1, 1, 12, 12, 12, 12],
            ],
          },
          {
            key: ["B"],
            cells: [
              [1, 1, 12, 12, 12, 12],
              [1, 0, null, null, null, null],
            ],
          },
          { key: ["C"], cells: [null, [1, 0, null, null, null, null]] },
        ],
      },
    },
    {
      query: {
        filter: false,
        pivot: { by: ["d"], across: "x", aggregate: EVERY_OP, totals: true },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 0,
        across: [],
        acrossCount: 0,
        truncated: false,
        rows: [],
        columnTotals: [],
        grandTotal: [0, 0, null, null, null, null],
      },
    },
  ],
};

const SUM_V: readonly GridAggregate[] = [{ op: "sum", field: "v", as: "sum" }];

const pivotSorts: SourceFixture = {
  name: "pivot sorts",
  topic: "pivots",
  description:
    'Rows sort by their keys down, a cell (values, then cells observed without one, then absent ones; only values reverse), or a row\'s total (values, then missing), in the order given; ties by the keys down, ascending, missing last. A sort may read a key left out, or missing. Keys across sort as labels do, missing last; a label reading "missing" is a label.',
  key: "id",
  columns: {
    id: { kind: "number", values: [0, 1, 2, 3, 4, 5] },
    g: { kind: "number", values: [1, 1, 1, 2, 2, null] },
    h: { kind: "category", values: ["p", "q", "r", "p", "q", "p"] },
    k: { kind: "category", values: ["a", "a", "a", "b", null, "missing"] },
    v: { kind: "number", values: [5, 0, null, 7, 3, 1] },
  },
  steps: [
    {
      query: {
        pivot: {
          by: ["g", "h"],
          across: "k",
          aggregate: SUM_V,
          sort: [{ across: "a", aggregate: "sum", order: "descending" }],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 6,
        across: ["a", "b", "missing", null],
        acrossCount: 4,
        truncated: false,
        rows: [
          { key: [1, "p"], cells: [[5], null, null, null] },
          { key: [1, "q"], cells: [[0], null, null, null] },
          { key: [1, "r"], cells: [[null], null, null, null] },
          { key: [2, "p"], cells: [null, [7], null, null] },
          { key: [2, "q"], cells: [null, null, null, [3]] },
          { key: [null, "p"], cells: [null, null, [1], null] },
        ],
      },
    },
    // "b" is left out, and still sorts the rows.
    {
      query: {
        pivot: {
          by: ["g", "h"],
          across: "k",
          aggregate: SUM_V,
          maxKeys: 1,
          sort: [{ across: "b", aggregate: "sum" }],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 6,
        across: ["a"],
        acrossCount: 4,
        truncated: true,
        rows: [
          { key: [2, "p"], cells: [null] },
          { key: [1, "p"], cells: [[5]] },
          { key: [1, "q"], cells: [[0]] },
          { key: [1, "r"], cells: [[null]] },
          { key: [2, "q"], cells: [null] },
          { key: [null, "p"], cells: [null] },
        ],
      },
    },
    {
      query: {
        pivot: {
          by: ["g", "h"],
          across: "k",
          aggregate: SUM_V,
          maxKeys: 1,
          sort: [{ across: null, aggregate: "sum" }],
        },
      },
      offset: 0,
      limit: 3,
      expect: {
        total: 6,
        across: ["a"],
        acrossCount: 4,
        truncated: true,
        rows: [
          { key: [2, "q"], cells: [null] },
          { key: [1, "p"], cells: [[5]] },
          { key: [1, "q"], cells: [[0]] },
        ],
      },
    },
    {
      query: {
        pivot: {
          by: ["g", "h"],
          across: "k",
          aggregate: SUM_V,
          maxKeys: 1,
          sort: [{ total: "sum", order: "descending" }],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 6,
        across: ["a"],
        acrossCount: 4,
        truncated: true,
        rows: [
          { key: [2, "p"], cells: [null] },
          { key: [1, "p"], cells: [[5]] },
          { key: [2, "q"], cells: [null] },
          { key: [null, "p"], cells: [null] },
          { key: [1, "q"], cells: [[0]] },
          { key: [1, "r"], cells: [[null]] },
        ],
      },
    },
    {
      query: {
        pivot: {
          by: ["g", "h"],
          across: "k",
          aggregate: SUM_V,
          maxKeys: 1,
          sort: [{ field: "h", order: "descending" }],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 6,
        across: ["a"],
        acrossCount: 4,
        truncated: true,
        rows: [
          { key: [1, "r"], cells: [[null]] },
          { key: [1, "q"], cells: [[0]] },
          { key: [2, "q"], cells: [null] },
          { key: [1, "p"], cells: [[5]] },
          { key: [2, "p"], cells: [null] },
          { key: [null, "p"], cells: [null] },
        ],
      },
    },
  ],
};

const pivotTimes: SourceFixture = {
  name: "pivot of calendar buckets",
  topic: "pivots",
  description:
    "Keys across are buckets on the query's clock, as groups' are; the minimum and maximum of times are times; a sort names a key across by its bucket's start, and a key that starts no bucket is refused, as are pivots alongside a group or a sort and aggregates named twice.",
  key: "id",
  columns: {
    id: { kind: "number", values: [0, 1, 2] },
    g: { kind: "category", values: ["x", "x", "y"] },
    label: { kind: "category", values: ["\uFFFD", "\u{1F600}", "a"] },
    t: { kind: "time", values: [1_738_378_800_000, 1_738_389_600_000, null] },
  },
  steps: [
    {
      query: {
        timeZone: "America/New_York",
        pivot: {
          by: ["g"],
          across: { field: "t", unit: "month" },
          aggregate: [
            { op: "count", as: "n" },
            { op: "min", field: "t", as: "first" },
          ],
          sort: [{ across: 1_738_386_000_000, aggregate: "n", order: "descending" }],
        },
      },
      offset: 0,
      limit: 10,
      expect: {
        total: 2,
        // 03:00 on 1 February in UTC is still January in New York.
        across: [1_735_707_600_000, 1_738_386_000_000, null],
        acrossCount: 3,
        truncated: false,
        rows: [
          {
            key: ["x"],
            cells: [[1, 1_738_378_800_000], [1, 1_738_389_600_000], null],
          },
          { key: ["y"], cells: [null, null, [1, null]] },
        ],
      },
    },
    {
      query: { pivot: { by: ["g"], across: "label", aggregate: [{ op: "count", as: "n" }] } },
      offset: 0,
      limit: 10,
      assumes: { textOrder: "utf16", textEquality: "identical" },
      // UTF-16 code units: "a" (0x61), then the emoji (0xD83D 0xDE00), then U+FFFD.
      expect: {
        total: 2,
        across: ["a", "\u{1F600}", "\uFFFD"],
        acrossCount: 3,
        truncated: false,
        rows: [
          { key: ["x"], cells: [null, [1], [1]] },
          { key: ["y"], cells: [[1], null, null] },
        ],
      },
    },
    ...[
      {
        timeZone: "America/New_York",
        pivot: {
          by: ["g"],
          across: { field: "t", unit: "month" },
          aggregate: COUNT,
          sort: [{ across: FEB, aggregate: "n" }],
        },
      },
      {
        pivot: { by: ["g"], across: "label", aggregate: COUNT },
        group: { by: ["g"], aggregate: [] },
      },
      { pivot: { by: ["g"], across: "label", aggregate: COUNT }, sort: [] },
      {
        pivot: {
          by: ["g"],
          across: "label",
          aggregate: [
            { op: "count", as: "n" },
            { op: "min", field: "t", as: "n" },
          ],
        },
      },
      { pivot: { by: ["g"], across: "label", aggregate: COUNT, maxKeys: 0 } },
      { pivot: { by: [], across: "label", aggregate: COUNT } },
    ].map(
      (query): FixturePivot => ({
        query: query as never,
        offset: 0,
        limit: 10,
        expect: { error: ["invalid-query"] },
      }),
    ),
    {
      query: { pivot: { by: ["g"], across: "label", aggregate: COUNT } },
      offset: -1,
      limit: 10,
      expect: { error: ["invalid-query"] },
    },
  ],
};

/**
 * Every fixture, by topic.
 * @experimental
 */
export const GRID_SOURCE_FIXTURES: readonly SourceFixture[] = [
  missing,
  strings,
  time,
  calendar,
  groups,
  bins,
  pagination,
  orders,
  wide,
  denominators,
  pivotSorts,
  pivotTimes,
];

/**
 * Checks a source against every fixture: installs each, answers its
 * requests in order (those of one query from one snapshot), and compares
 * the windows' values (not their category codes or dictionaries) with the
 * fixture's. Steps a source cannot take (totals or pivots without
 * `totals` or `pivot`, inserts without `driver.insert`) are skipped and
 * counted: a report whose pivot steps were all skipped says nothing of
 * pivots. Steps that assume what the source's schema declares otherwise
 * (`assumes`) are counted as not applying; of a source without
 * infinities, a fixture's infinities read as missing. Where the installed
 * source names aggregates of its own (`GridSchema.aggregates`), each is
 * asked for in place of the aggregates of the fixture's first group query,
 * pivot, and totals, and its answers are checked for their shape (a result
 * per group, cell, and total, of its kind) and asked again to give the
 * same.
 * @experimental
 */
export async function checkGridSource(
  driver: ConformanceDriver,
  fixtures: readonly SourceFixture[] = GRID_SOURCE_FIXTURES,
): Promise<ConformanceReport> {
  const failures: { fixture: string; step: number; problem: string }[] = [];
  let checked = 0;
  let skipped = 0;
  let notApplicable = 0;
  for (const fixture of fixtures) {
    const source = await driver.install(fixture);
    const checking: Checking = {
      source,
      snapshots: new Map(),
      pivots: new Map(),
      totals: new Map(),
      opened: new Set(),
      inserted: false,
    };
    try {
      for (const [index, step] of fixture.steps.entries()) {
        let check: Promise<string | null>;
        if ("insert" in step) {
          if (driver.insert) {
            await driver.insert(source, step.insert);
            checking.inserted = true;
          } else skipped++;
          continue;
        }
        if ("labels" in step) check = checkLabels(checking, fixture, step.labels);
        else if (!holds(step.assumes, source.schema)) {
          notApplicable++;
          continue;
        } else if ("totals" in step ? !source.totals : isPivot(step) && !source.pivot) {
          skipped++;
          continue;
        } else if ("totals" in step) check = checkTotalsStep(checking, step);
        else if (isPivot(step)) check = checkPivotStep(checking, step);
        else check = checkStep(checking, step);
        checked++;
        const problem = await check;
        if (problem) failures.push({ fixture: fixture.name, step: index, problem });
      }
      for (const declared of source.schema.aggregates ?? []) {
        const problems = await checkNamed(checking, fixture, declared);
        checked += problems.checked;
        for (const problem of problems.failures)
          failures.push({
            fixture: fixture.name,
            step: -1,
            problem: `aggregate "${declared.name}": ${problem}`,
          });
      }
    } finally {
      for (const snapshot of checking.opened) source.release?.(snapshot);
      await driver.remove?.(source);
    }
  }
  return { checked, skipped, notApplicable, failures };
}

/** Whether a source declares as a step assumes (the defaults where either says nothing). */
function holds(assumes: FixtureAssumptions | undefined, schema: GridSource["schema"]): boolean {
  return (
    assumes === undefined ||
    ((assumes.textOrder === undefined || (schema.textOrder ?? "utf16") === assumes.textOrder) &&
      (assumes.textEquality === undefined ||
        (schema.textEquality ?? "identical") === assumes.textEquality) &&
      (assumes.infinities === undefined || (schema.infinities ?? true) === assumes.infinities))
  );
}

/** A source on one fixture, and what its answers said so far. */
interface Checking {
  readonly source: GridSource;
  /** Each query's snapshot, by its JSON. */
  readonly snapshots: Map<string, string>;
  /** Each pivot's, with what its answers say of the whole pivot, and of each block of keys by its place, which later ones repeat. */
  readonly pivots: Map<
    string,
    {
      readonly snapshot: string;
      readonly meta: PivotPage["meta"];
      readonly columnTotals: Map<number, PivotPage["columnTotals"]>;
    }
  >;
  /** Each list's total in each snapshot, which must not change. */
  readonly totals: Map<string, number>;
  /** Snapshots the source started, released when the fixture is done. */
  readonly opened: Set<string>;
  /** Whether rows were inserted: snapshots from before may be refused as expired. */
  inserted: boolean;
}

const isPivot = (step: FixtureRequest | FixturePivot): step is FixturePivot =>
  "pivot" in step.query;

/** What every request says, for `query` from `snapshot`. */
const requestOf = <Q, N extends string | null>({ schema }: GridSource, query: Q, snapshot: N) => ({
  query,
  revision: 1,
  schemaVersion: schema.version,
  snapshot,
});

const codeOf = (error: unknown) => (error as { code?: GridSourceErrorCode }).code;

/** Asks for a step's answer, noting a snapshot it starts; or what is wrong with it (null for a refusal in place). */
async function askStep<A extends { readonly snapshot: string }>(
  { opened, inserted }: Checking,
  { snapshot }: { readonly snapshot: string | null },
  { expect }: FixtureRequest | FixturePivot,
  ask: (signal: AbortSignal) => Promise<A>,
): Promise<{ readonly answer: A } | { readonly problem: string | null }> {
  const errors = "error" in expect ? expect.error : null;
  let answer: A;
  try {
    answer = await ask(new AbortController().signal);
  } catch (error) {
    const code = codeOf(error);
    if (errors)
      return {
        problem: errors.includes(code!)
          ? null
          : `refused with "${code}", expected ${errors.join(" or ")}`,
      };
    // A snapshot read after an insert may be refused as expired.
    if (inserted && code === "snapshot-expired" && snapshot !== null) return { problem: null };
    return { problem: `refused: ${(error as Error).message}` };
  }
  const started = (answer as { snapshot?: unknown } | null)?.snapshot;
  if (snapshot === null && typeof started === "string") opened.add(started);
  return errors ? { problem: `answered; expected ${errors.join(" or ")}` } : { answer };
}

async function checkStep(checking: Checking, step: FixtureRequest): Promise<string | null> {
  const { source, snapshots, totals, inserted } = checking;
  const { schema } = source;
  const query: GridRecordQuery = { ...step.query, version: 1, source: schema.source };
  const id = JSON.stringify(query);
  const parent = step.parent ?? [];
  const depth = parent.length;
  const kind = depth < (query.group?.by.length ?? 0) ? "groups" : "rows";
  const shown = step.fields ?? Object.keys(schema.fields);
  const request: RowsRequest = {
    ...requestOf(source, query, snapshots.get(id) ?? null),
    parent,
    offset: step.offset,
    limit: step.limit,
    // The grid always asks rows for the key too, and groups for no fields.
    fields:
      kind === "groups"
        ? []
        : [...new Set([...shown, ...(schema.key !== null ? [schema.key] : [])])],
  };
  const asked = await askStep(checking, request, step, (signal) => source.rows(request, signal));
  if (!("answer" in asked)) return asked.problem;
  let { answer } = asked;
  // The fixture's own levels and aggregates, every one, outside the check of
  // the answer: a malformed fixture throws, neither passing nor failing the source.
  const keys = (query.group?.by ?? []).map(groupField).slice(0, depth + 1);
  const aggregates = kind === "groups" ? query.group!.aggregate : [];
  const kinds =
    kind === "groups"
      ? resultKinds(aggregates, schema, kindsOf(keys, schema))
      : kindsOf(request.fields, schema);
  try {
    // What the grid checks of every answer, first; and as it reads it: of a
    // source without infinities, they read as missing.
    answer = checkWindow(answer, request, kind, kinds, schema).checked;
  } catch (error) {
    return (error as Error).message;
  }
  if (answer.total !== null) {
    const list = `${answer.snapshot}\u0000${JSON.stringify(parent)}`;
    const known = totals.get(list);
    if (known !== undefined && known !== answer.total)
      return `reports a total of ${answer.total} where the snapshot had ${known}`;
    totals.set(list, answer.total);
  }
  if (request.snapshot === null) snapshots.set(id, answer.snapshot);
  else if (answer.snapshot !== request.snapshot) return "answered from another snapshot";
  const { total, rows } = step.expect as Exclude<FixtureRequest["expect"], { error: unknown }>;
  if (answer.length !== rows.length) return `has ${answer.length} rows, expected ${rows.length}`;
  const ends = step.offset + answer.length >= total;
  if (answer.total !== null ? answer.total !== total : ends && answer.length < step.limit)
    return `reports a total of ${answer.total}, expected ${total}`;
  const columns: WindowColumn[] = [];
  const names = kind === "groups" ? [...keys, ...aggregates.map(aggregateAs)] : shown;
  for (const name of names) {
    const column = answer.columns[name];
    if (!column) return `lacks "${name}"`;
    columns.push(column);
  }
  if (answer.kind === "groups") columns.push(answer.rowCounts, answer.childCounts);
  const read = fixtureReader(schema, aggregates, depth + 1);
  for (let row = 0; row < rows.length; row++) {
    const actual = columns.map((column, i) => read(valueAt(column, row), i));
    const expected = rows[row]!.map(read);
    if (!sameJson(actual, expected))
      return `row ${row} is ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`;
  }
  // Exercise locate on a record whose address the fixture already knows.
  if (source.locate && schema.key !== null && kind === "rows" && rows.length) {
    const key = valueAt(answer.columns[schema.key]!, 0) as string | number;
    const ask = { ...requestOf(source, query, answer.snapshot), key };
    try {
      const result = await source.locate(ask, new AbortController().signal);
      const path = checkLocate(result, ask, schema);
      if (
        result.address?.offset !== request.offset ||
        !sameJson(path, readPath(parent, schema.infinities))
      )
        return `locate returned the wrong address for ${JSON.stringify(key)}`;
    } catch (error) {
      if (inserted && codeOf(error) === "snapshot-expired") return null;
      return (error as Error).message;
    }
  }
  return null;
}

async function checkTotalsStep(
  { source, snapshots, inserted }: Checking,
  step: FixtureTotals,
): Promise<string | null> {
  const query: GridRecordQuery = { ...step.query, version: 1, source: source.schema.source };
  const snapshot = snapshots.get(JSON.stringify(query));
  if (snapshot === undefined) return "the fixture asks totals before the query's rows";
  const request: TotalsRequest = {
    ...requestOf(source, query, snapshot),
    aggregate: step.totals,
  };
  try {
    const answer = checkTotals(
      await source.totals!(request, new AbortController().signal),
      request,
      source.schema,
    );
    const read = fixtureReader(source.schema, step.totals);
    const actual = step.totals.map((one, i) =>
      read(valueAt(answer.columns[aggregateAs(one)]!, 0), i),
    );
    const expected = step.expect.map(read);
    return sameJson(actual, expected)
      ? null
      : `totals are ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`;
  } catch (error) {
    // A snapshot read after an insert may be refused as expired.
    if (inserted && codeOf(error) === "snapshot-expired") return null;
    return `refused totals: ${(error as Error).message}`;
  }
}

async function checkPivotStep(checking: Checking, step: FixturePivot): Promise<string | null> {
  const { source, pivots } = checking;
  const query: GridPivotQuery = { ...step.query, version: 1, source: source.schema.source };
  const id = JSON.stringify(query);
  const size = acrossBlockSize(source.schema);
  /** The step's rows as read so far: the first block's answer, with the cells of every block. */
  let whole: PivotWindow | null = null;
  let page: PivotPage | null = null;
  for (let at = 0; at === 0 || at < whole!.across.length; at += size) {
    const said = pivots.get(id);
    const request: PivotRequest = {
      ...requestOf(source, query, said?.snapshot ?? null),
      offset: step.offset,
      limit: step.limit,
      ...(said ? acrossBlock(said.meta.across, at, size) : firstAcrossBlock(size)),
    };
    const asked = await askStep(checking, request, step, (signal) =>
      source.pivot!(request, signal),
    );
    if (!("answer" in asked)) return asked.problem;
    const { answer } = asked;
    try {
      // What the grid checks of every answer, and as it does against the snapshot's others.
      const read: PivotPage = checkPivotWindow(
        answer,
        request,
        source.schema,
        said
          ? { meta: said.meta, heads: page?.heads, columnTotals: said.columnTotals.get(at) }
          : null,
      );
      const totals = said?.columnTotals ?? new Map();
      totals.set(at, read.columnTotals);
      if (!said)
        pivots.set(id, { snapshot: answer.snapshot, meta: read.meta, columnTotals: totals });
      page = read;
    } catch (error) {
      return (error as Error).message;
    }
    whole = whole === null ? answer : beside(whole, answer);
  }
  const answer = whole!;
  const expect = step.expect as Exclude<FixturePivot["expect"], { error: unknown }>;
  if (answer.acrossCount !== undefined && answer.acrossCount !== expect.acrossCount)
    return `counts ${answer.acrossCount} keys across, expected ${expect.acrossCount}`;
  const read = fixtureReader(source.schema, query.pivot.aggregate);
  const contents = (pivot: PivotWindow | typeof expect) => ({
    total: pivot.total,
    across: pivot.across,
    truncated: pivot.truncated,
    rows: pivot.rows.map(({ key, cells, rowTotals }) => ({
      key,
      cells: cells.map((cell) => (cell === null ? null : cell.map(read))),
      rowTotals: rowTotals?.map(read),
    })),
    columnTotals: pivot.columnTotals?.map((values) => values.map(read)),
    grandTotal: pivot.grandTotal?.map(read),
  });
  const said = contents(answer);
  const wanted = contents(expect);
  return sameJson(said, wanted)
    ? null
    : `answered ${JSON.stringify(said)}, expected ${JSON.stringify(wanted)}`;
}

/** The window of `a`'s rows with the cells and column totals of the block across after it. */
function beside(a: PivotWindow, b: PivotWindow): PivotWindow {
  return {
    ...a,
    rows: a.rows.map((row, r) => ({ ...row, cells: [...row.cells, ...b.rows[r]!.cells] })),
    ...(a.columnTotals && { columnTotals: [...a.columnTotals, ...b.columnTotals!] }),
  };
}

/** A row's key and label, as the labels step reads them. */
type Labelled = readonly [key: FixtureValue, label: FixtureValue];

/** The labels step (`FixtureLabels`): a source's own text order and equality, held to consistency. */
async function checkLabels(
  { source, snapshots, opened }: Checking,
  fixture: SourceFixture,
  field: string,
): Promise<string | null> {
  const { key } = fixture;
  const size = fixture.columns[key]!.values.length;
  const base = { version: 1 as const, source: source.schema.source };
  const kinds = source.schema.fields as Readonly<Record<string, string>>;
  const grouping: GridRecordQuery = {
    ...base,
    group: { by: [field], aggregate: [{ op: "count", as: "n" }] },
  };
  /**
   * Rows (a group's, under `parent`) as keys and labels, or groups as
   * counts and labels; a read that fails says which read it was.
   */
  const read = async (
    what: string,
    query: GridRecordQuery,
    offset: number,
    limit: number,
    parent: GroupPath = [],
  ) => {
    const id = JSON.stringify(query);
    const grouped = query.group !== undefined && parent.length === 0;
    const request: RowsRequest = {
      ...requestOf(source, query, snapshots.get(id) ?? null),
      parent,
      offset,
      limit,
      fields: grouped ? [] : [key, field],
    };
    try {
      const asked = await source.rows(request, new AbortController().signal);
      if (request.snapshot === null && typeof asked?.snapshot === "string") {
        opened.add(asked.snapshot);
        snapshots.set(id, asked.snapshot);
      }
      const expected = windowKinds(!grouped, 0, [field, key], query, source.schema);
      const kind = grouped ? "groups" : "rows";
      const answer = checkWindow(asked, request, kind, expected, source.schema).checked;
      const columns =
        answer.kind === "groups"
          ? [answer.rowCounts, answer.columns[field]!]
          : [answer.columns[key]!, answer.columns[field]!];
      const rows: Labelled[] = [];
      for (let row = 0; row < answer.length; row++)
        rows.push([valueAt(columns[0]!, row), valueAt(columns[1]!, row)]);
      return rows;
    } catch (error) {
      throw new Error(`the read of ${what}, from ${offset}, failed: ${(error as Error).message}`);
    }
  };
  const sorted = (order: "ascending" | "descending"): GridRecordQuery => ({
    ...base,
    sort: [{ field, order }],
  });
  const show = (rows: readonly Labelled[]) => JSON.stringify(rows.map(([id]) => id));
  const by = `rows sorted by "${field}"`;
  try {
    const up = await read(`${by}, ascending`, sorted("ascending"), 0, size);
    // Every record of the fixture, once, with its label: the rest is checked against these.
    const ids = fixture.columns[key]!.values;
    const labels = fixture.columns[field]!.values;
    const expected = new Map(ids.map((id, i) => [JSON.stringify(id), labels[i] ?? null]));
    const listed = new Set(up.map(([id]) => JSON.stringify(id)));
    if (
      up.length !== size ||
      listed.size !== size ||
      up.some(([id, label]) => {
        const at = JSON.stringify(id);
        return !expected.has(at) || !sameJson(expected.get(at), label);
      })
    )
      return `sorted by "${field}", the rows are ${show(up)} with their labels, where the fixture has ${JSON.stringify(ids)}`;
    // Ties go by the key: in the source's own order where its keys are labels it orders so.
    let before = (a: FixtureValue, b: FixtureValue) => (a as number) < (b as number);
    if (kinds[key] === "category" && source.schema.textOrder === "source") {
      const byKey = await read(
        `rows sorted by "${key}", ascending`,
        { ...base, sort: [{ field: key }] },
        0,
        size,
      );
      const rank = new Map(byKey.map(([id], i) => [JSON.stringify(id), i]));
      if (
        byKey.length !== size ||
        rank.size !== size ||
        byKey.some(([id]) => !expected.has(JSON.stringify(id)))
      )
        return `sorted by "${key}", the rows are ${show(byKey)}, where the fixture has ${JSON.stringify(ids)}`;
      before = (a, b) => rank.get(JSON.stringify(a))! < rank.get(JSON.stringify(b))!;
    }
    for (let offset = 0; offset < up.length; offset += 3) {
      const part = await read(`${by}, ascending`, sorted("ascending"), offset, 3);
      if (!sameJson(part, up.slice(offset, offset + 3)))
        return `sorted by "${field}", the rows from ${offset} are ${show(part)}, where the whole list has ${show(up.slice(offset, offset + 3))}`;
    }
    const down = await read(`${by}, descending`, sorted("descending"), 0, size);
    const labelled = (rows: readonly Labelled[]) => {
      const end = rows.findIndex(([, label]) => label === null);
      return end < 0 ? rows.length : end;
    };
    const ends = [labelled(up), labelled(down)] as const;
    for (const [rows, end, order] of [
      [up, ends[0], "ascending"],
      [down, ends[1], "descending"],
    ] as const)
      if (rows.slice(end).some(([, label]) => label !== null) || !ascends(rows.slice(end), before))
        return `sorted by "${field}", ${order}, missing labels are not last, in key order`;
    if (!sameJson(up.slice(ends[0]), down.slice(ends[1])))
      return `sorted by "${field}", the rows of missing labels differ ascending and descending`;
    const runs = runsOf(up.slice(0, ends[0]), down.slice(0, ends[1]), before);
    if (typeof runs === "string") return `sorted by "${field}", ${runs}`;
    if (source.schema.textEquality !== "source") {
      const seen = new Set<FixtureValue>();
      for (const run of runs) {
        const label = run[0]![1];
        if (run.some(([, other]) => other !== label))
          return `sorted by "${field}", rows ${show(run)} tie, though only identical labels are equal`;
        if (seen.has(label))
          return `sorted by "${field}", ${JSON.stringify(label)} is in two places`;
        seen.add(label);
      }
    }
    // Declared in UTF-16 order, a run's labels come before the next's by
    // code units: mutually reversed orders agree on any order.
    if ((source.schema.textOrder ?? "utf16") === "utf16")
      for (let r = 1; r < runs.length; r++) {
        const last = runs[r - 1]!.map(([, label]) => label as string).sort();
        const next = runs[r]!.map(([, label]) => label as string).sort();
        if (!(last.at(-1)! < next[0]!))
          return `sorted by "${field}", ${JSON.stringify(last.at(-1))} comes before ${JSON.stringify(next[0])}, which UTF-16 order puts first`;
      }
    const missing = up.length - ends[0];
    const groups = await read(`groups by "${field}"`, grouping, 0, size);
    const counts = [...runs.map((run) => run.length), ...(missing > 0 ? [missing] : [])];
    if (
      !sameJson(
        groups.map(([count]) => count),
        counts,
      )
    )
      return `grouped by "${field}", the groups count ${JSON.stringify(groups.map(([count]) => count))} rows, where the sorted runs of labels the source finds equal have ${JSON.stringify(counts)}`;
    for (let offset = 0; offset < groups.length; offset += 3) {
      const part = await read(`groups by "${field}"`, grouping, offset, 3);
      if (!sameJson(part, groups.slice(offset, offset + 3)))
        return `grouped by "${field}", the groups from ${offset} are ${JSON.stringify(part.map(([, label]) => label))}, where the whole list has ${JSON.stringify(groups.slice(offset, offset + 3).map(([, label]) => label))}`;
    }
    // A group is its run of rows (the missing labels' last), keyed by its
    // label where only identical labels are equal, and holds that run.
    const of = (rows: readonly Labelled[]) => rows.map(([id]) => JSON.stringify(id)).sort();
    for (const [g, [, label]] of groups.entries()) {
      const run = g < runs.length ? runs[g]! : up.slice(ends[0]);
      const own = g < runs.length ? run[0]![1] : null;
      if ((label === null) !== (own === null))
        return `grouped by "${field}", the missing group is not last`;
      if (source.schema.textEquality !== "source" && label !== own)
        return `grouped by "${field}", group ${g} is keyed ${JSON.stringify(label)}, where its run of rows is labelled ${JSON.stringify(own)}`;
      const held = await read(
        `the rows of group ${JSON.stringify([label])} by "${field}"`,
        grouping,
        0,
        size,
        [label],
      );
      if (!sameJson(of(held), of(run)))
        return `grouped by "${field}", group ${JSON.stringify(label)} holds ${show(held)}, where its run has ${show(run)}`;
    }
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/** Whether rows are in their keys' order, which `before` gives. */
function ascends(
  rows: readonly Labelled[],
  before: (a: FixtureValue, b: FixtureValue) => boolean,
): boolean {
  return rows.every((row, i) => i === 0 || before(rows[i - 1]![0], row[0]));
}

/**
 * The runs of labels a source finds equal, from its ascending and
 * descending orders of the rows with labels: the shortest stretches of
 * the ascending list that hold the same rows as the descending list read
 * backwards. A run's rows go by key both ways; or what is wrong.
 */
function runsOf(
  up: readonly Labelled[],
  down: readonly Labelled[],
  before: (a: FixtureValue, b: FixtureValue) => boolean,
): Labelled[][] | string {
  if (up.length !== down.length)
    return `${up.length} rows have labels ascending, ${down.length} descending`;
  const back = [...down].reverse();
  const runs: Labelled[][] = [];
  const open = new Map<FixtureValue, number>();
  const count = (id: FixtureValue, by: number) => {
    const next = (open.get(id) ?? 0) + by;
    if (next === 0) open.delete(id);
    else open.set(id, next);
  };
  let start = 0;
  for (let i = 0; i < up.length; i++) {
    count(up[i]![0], 1);
    count(back[i]![0], -1);
    if (open.size > 0) continue;
    const run = up.slice(start, i + 1);
    if (!ascends(run, before) || !sameJson([...run].reverse(), back.slice(start, i + 1)))
      return `descending is not ascending reversed, ties by key both ways (at rows ${JSON.stringify(run.map(([id]) => id))})`;
    runs.push(run);
    start = i + 1;
  }
  return start === up.length ? runs : "descending holds other rows than ascending";
}

/**
 * Checks a source's named aggregate on a fixture: asked for in place of
 * the aggregates of its first group query, pivot, and totals, each answer
 * is checked as the grid checks it and asked again to give the same.
 */
async function checkNamed(
  { source, opened }: Checking,
  fixture: SourceFixture,
  declared: { readonly name: string; readonly kind: GridFieldKind },
): Promise<{ checked: number; failures: string[] }> {
  const failures: string[] = [];
  let checked = 0;
  const named: GridAggregate[] = [{ aggregate: declared.name, as: "named" }];
  const base = { version: 1 as const, source: source.schema.source };
  const signal = new AbortController().signal;
  const twice = async <T extends { snapshot: string }>(
    ask: (snapshot: string | null) => Promise<T>,
    check: (answer: T, snapshot: string | null) => object,
    what: string,
  ) => {
    checked++;
    try {
      const first = await ask(null);
      const snapshot = first.snapshot;
      opened.add(snapshot);
      const before = check(first, null);
      const again = await ask(snapshot);
      const after = check(again, snapshot);
      if (!sameJson(before, after)) failures.push(`${what} gave another answer when asked again`);
    } catch (error) {
      failures.push(`${what}: ${(error as Error).message}`);
    }
  };
  const steps = fixture.steps.filter(
    (step): step is FixtureRequest | FixturePivot => "query" in step && !("totals" in step),
  );
  const grouped = steps.find((step) => "group" in step.query && step.query.group && !isPivot(step));
  if (grouped) {
    const { group, ...rest } = grouped.query as Omit<GridRecordQuery, "version" | "source">;
    const query: GridRecordQuery = {
      ...rest,
      ...base,
      group: { by: group!.by, aggregate: named },
    };
    const request = (snapshot: string | null): RowsRequest => ({
      ...requestOf(source, query, snapshot),
      parent: [],
      offset: 0,
      limit: 100,
      fields: [],
    });
    const kinds = windowKinds(false, 0, [], query, source.schema);
    let knownTotal: number | null = null;
    await twice(
      (snapshot) => source.rows(request(snapshot), signal),
      (answer, snapshot) => {
        const { checked } = checkWindow(answer, request(snapshot), "groups", kinds, source.schema);
        // A full window may give the exact total for the first time on the repeat.
        if (checked.total !== null) {
          if (knownTotal !== null && checked.total !== knownTotal)
            throw new Error(
              `reports a total of ${checked.total} where the snapshot had ${knownTotal}`,
            );
          knownTotal = checked.total;
        }
        return namedValues(checked, declared.kind);
      },
      "a group query",
    );
    if (source.totals) {
      const { group: _, ...records } = query;
      const rows = (snapshot: string | null): RowsRequest => ({
        ...request(snapshot),
        query: records,
        fields: Object.keys(source.schema.fields),
      });
      await twice(
        async (snapshot) => {
          let start = snapshot;
          if (start === null) {
            const request = rows(null);
            const answer = await source.rows(request, signal);
            opened.add(answer.snapshot);
            checkWindow(answer, request, "rows", source.schema.fields, source.schema);
            start = answer.snapshot;
          }
          const asked: TotalsRequest = {
            ...requestOf(source, records, start),
            aggregate: named,
          };
          return checkTotals(await source.totals!(asked, signal), asked, source.schema);
        },
        (answer) => namedValues(answer, declared.kind),
        "totals",
      );
    }
  }
  const pivoted = steps.find(
    (step): step is FixturePivot => isPivot(step) && !("error" in step.expect),
  );
  if (pivoted && source.pivot) {
    const { pivot } = pivoted.query;
    const query: GridPivotQuery = {
      ...pivoted.query,
      ...base,
      pivot: { by: pivot.by, across: pivot.across, aggregate: named, totals: true },
    };
    const size = acrossBlockSize(source.schema);
    /** The keys the first answer lists, which the request after it names. */
    let across: PivotPage["meta"]["across"] = [];
    const request = (snapshot: string | null): PivotRequest => ({
      ...requestOf(source, query, snapshot),
      offset: 0,
      limit: 100,
      ...(snapshot === null ? firstAcrossBlock(size) : acrossBlock(across, 0, size)),
    });
    await twice(
      (snapshot) => source.pivot!(request(snapshot), signal),
      (answer, snapshot) => {
        const page = checkPivotWindow(answer, request(snapshot), source.schema);
        across = page.meta.across;
        return page;
      },
      "a pivot",
    );
  }
  return { checked, failures };
}

/**
 * What the grid reads from a checked group window or totals answer.
 * Compare labels, independent of dictionary order, and markers and digits
 * where present. Checked pivots already pack these in reading order.
 */
function namedValues(answer: RowsWindow | TotalsAnswer, kind: GridFieldKind) {
  const group = "kind" in answer && answer.kind === "groups" ? answer : null;
  const states = "states" in answer ? answer.states : undefined;
  const columns = Object.fromEntries(
    Object.keys(answer.columns).map((name) => [
      name,
      Array.from({ length: group?.length ?? 1 }, (_, row) => {
        const value = windowValue(answer, name, row);
        return [
          name === "named" && missingValue(kind, value) ? null : value,
          states?.[name]?.[row]?.several ?? false,
          answer.digits?.[name]?.[row] ?? null,
        ];
      }),
    ]),
  );
  if (!group) return columns;
  // A source may reuse its count buffers on the next request.
  return {
    columns,
    length: group.length,
    rowCounts: group.rowCounts.slice(),
    childCounts: group.childCounts.slice(),
  };
}

/** JSON values and checked windows, with NaNs equal to each other and -0 equal to 0. */
function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a))
    return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameJson(x, b[i]));
  if (typeof a === "object" && a !== null) {
    if (typeof b !== "object" || b === null || Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && sameJson((a as never)[key], (b as never)[key]))
    );
  }
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}

function valueAt(column: WindowColumn, row: number): FixtureValue {
  if (column instanceof Float64Array) {
    const value = column[row]!;
    if (Number.isNaN(value)) return null;
    if (value === Number.POSITIVE_INFINITY) return INF;
    if (value === Number.NEGATIVE_INFINITY) return NEG;
    return value === 0 ? 0 : value;
  }
  const code = column.codes[row]!;
  return code < 0 ? null : (column.dictionary[code] ?? null);
}

/**
 * Read both sides of a fixture comparison as the grid does. Only time
 * results use the date limits. A group's keys precede its results, and a
 * leaf row has none. Sources without infinities read them as missing.
 */
function fixtureReader(schema: GridSchema, aggregates: readonly GridAggregate[], first = 0) {
  const times = aggregates.map((one) => aggregateKind(one, schema) === "time");
  return (value: PivotWindowValue, index: number) => {
    const time = times[index - first];
    if (typeof value === "object" && value !== null)
      return "number" in value && (time || schema.infinities === false) ? null : value;
    return time && missingValue("time", value) ? null : value;
  };
}
