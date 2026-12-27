import { describe, expect, it } from "vitest";
import {
  checkPivotWindow,
  type PivotRequest,
  type PivotWindow,
  sameMeta,
} from "../../src/grid/pivot-source.ts";
import { validateRecordQuery } from "../../src/grid/query.ts";
import { checkTotals, checkWindow } from "../../src/grid/remote-checks.ts";
import {
  checkLocate,
  decodeGroupPath,
  type RowsRequest,
  type RowsWindow,
  type TotalsAnswer,
  type TotalsRequest,
} from "../../src/grid/source.ts";

const schema = {
  source: "orders",
  version: "1",
  key: null,
  fields: { region: "category", price: "number" },
  aggregates: [
    { name: "label", kind: "category" },
    { name: "amount", kind: "number" },
    { name: "latest", kind: "time" },
  ],
} as const;
const aggregate = [
  { aggregate: "label", as: "shade" },
  { aggregate: "amount" },
  { aggregate: "latest" },
  { op: "count", as: "n" },
] as const;
const query = { version: 1, source: "orders" } as const;
const asked = { revision: 1, schemaVersion: "1", snapshot: "s" };
const place = { offset: 0, limit: 2 };
const request: RowsRequest = { ...asked, ...place, query, parent: [], fields: ["region"] };
const grouped: RowsRequest = {
  ...request,
  fields: [],
  query: { ...query, group: { by: ["region"], aggregate } },
};
const totalsRequest: TotalsRequest = { ...asked, query, aggregate };
const pivotRequest: PivotRequest = {
  ...asked,
  ...place,
  acrossOffset: 0,
  acrossLimit: 64,
  acrossKeys: [1],
  query: { ...query, pivot: { by: ["region"], across: "price", aggregate, totals: true } },
};
const base = { revision: 1, snapshot: "s" };
const window = { ...base, offset: 0, length: 1, total: 1 };
const labels = { codes: Int32Array.of(0), dictionary: ["A"] };
const rows = { ...window, parent: [], kind: "rows", columns: { region: labels } } as const;
const several = { several: true } as const;
const columns = {
  shade: labels,
  amount: Float64Array.of(NaN),
  latest: Float64Array.of(NaN),
  n: Float64Array.of(2),
};
const totals: TotalsAnswer = { ...base, columns, states: { amount: [several], latest: [several] } };
const groups = {
  ...rows,
  ...totals,
  kind: "groups",
  columns: { ...rows.columns, ...columns },
  rowCounts: Float64Array.of(2),
  childCounts: Float64Array.of(2),
} as const;
const kinds = {
  region: "category",
  shade: "category",
  amount: "number",
  latest: "time",
  n: "number",
};
const checkGroups = (answer: RowsWindow) => checkWindow(answer, grouped, "groups", kinds);
const checkTotal = (answer: TotalsAnswer) => checkTotals(answer, totalsRequest, schema);
const results = ["red", several, several, 2] as const;
const row = { key: ["A"], cells: [results], rowTotals: results } as const;
const pivot = {
  ...window,
  kind: "pivot",
  across: [1],
  truncated: false,
  acrossOffset: 0,
  rows: [row],
  columnTotals: [results],
  grandTotal: results,
} as const;
const check = (answer: PivotWindow) => checkPivotWindow(answer, pivotRequest, schema);

function refused(run: () => unknown, message: RegExp) {
  expect(run).toThrow(
    expect.objectContaining({ code: "invalid-response", message: expect.stringMatching(message) }),
  );
}

describe("properties of source answers", () => {
  it("checks that located records have keys at the start of their buckets and bins", () => {
    const answer = {
      ...base,
      address: { parent: [1234], offset: 0 },
      ancestors: [{ parent: [], offset: 0 }],
    };
    for (const level of [
      { field: "when", unit: "month" },
      { field: "price", bin: { step: 10 } },
    ] as const) {
      const request = {
        ...asked,
        query: { ...query, group: { by: [level], aggregate: [] } },
        key: 1,
      };
      const fields = { ...schema.fields, when: "time" } as const;
      refused(
        () => checkLocate(answer, request, { fields }),
        /address\.parent\[0\]: invalid key.*give the start of a (month in UTC|bin)/,
      );
      checkLocate({ ...answer, address: { parent: [0], offset: 0 } }, request, { fields });
    }
  });

  it("accepts the declared properties, refusing others by spelling and location", () => {
    const read = (answer: RowsWindow) =>
      checkWindow(answer, request, "rows", { region: "category" });
    read(rows);
    checkGroups(groups);
    checkTotal(totals);
    check(pivot);
    refused(
      () => read({ ...rows, digit: {} } as RowsWindow),
      /rows window: unknown property "digit"; did you mean "digits"\?/,
    );
    refused(
      () => checkGroups({ ...groups, rowCount: null } as RowsWindow),
      /groups window: unknown property "rowCount"; did you mean "rowCounts"/,
    );
    refused(
      () => checkTotal({ ...totals, state: {} } as TotalsAnswer),
      /totals answer: unknown property "state"; did you mean "states"/,
    );
    refused(
      () => check({ ...pivot, acrossCounts: 1 } as PivotWindow),
      /pivot window: unknown property "acrossCounts"; did you mean "acrossCount"/,
    );
    refused(
      () => check({ ...pivot, rows: [{ ...row, cellDigit: [] } as never] }),
      /row 0: unknown property "cellDigit"; did you mean "cellDigits"/,
    );
    refused(
      () => check({ ...pivot, rows: [{ ...row, keyDigits: [] } as never] }),
      /row 0: unknown property "keyDigits"; pivot keys carry no digits; send keys that can share a double as category labels/,
    );
    refused(
      () => check({ ...pivot, acrossDigits: ["1"] } as PivotWindow),
      /pivot window: unknown property "acrossDigits"; pivot keys carry no digits/,
    );
  });

  it("names what stands where a number or a name belongs, though it has no text of its own", () => {
    const read = (answer: object) => checkWindow(answer as RowsWindow, request, "rows", kinds);
    const pivoted = (answer: object) => check({ ...pivot, ...answer } as PivotWindow);
    const grouped = (answer: object) => checkGroups({ ...groups, ...answer } as RowsWindow);
    for (const [sent, shown] of [
      [Symbol("two"), "Symbol\\(two\\)"],
      // As JSON may carry it: an object whose own property hides how it is written.
      [JSON.parse('{"toString":0}'), '{"toString":0}'],
      [Object.assign(() => 0, { toString: 0 }), "a function"],
    ]) {
      for (const [run, words] of [
        [read, "The answer"],
        [grouped, "The answer"],
        [pivoted, "The pivot's answer"],
      ] as const) {
        const own = run === read ? rows : {};
        refused(
          () => run({ ...own, total: sent }),
          new RegExp(`${words} has a total of ${shown}$`),
        );
        refused(() => run({ ...own, length: sent }), new RegExp(`${words} has ${shown} rows `));
        refused(() => run({ ...own, kind: sent }), new RegExp(`${words} is of ${shown}, not `));
        refused(
          () => run({ ...own, snapshot: sent }),
          new RegExp(`^${words} (comes from another|names no) snapshot$`),
        );
      }
      refused(
        () => read({ ...rows, length: 2, total: null, estimate: sent }),
        new RegExp(`has an estimate of ${shown}$`),
      );
      refused(
        () => pivoted({ acrossCount: sent }),
        new RegExp(`counts ${shown} keys across for 1`),
      );
    }
  });

  it("refuses groups of another parent than the one asked for", () => {
    const query = { ...grouped.query, group: { by: ["price", "region"], aggregate } } as const;
    const read = (parent: RowsRequest["parent"], asked: RowsRequest["parent"]) =>
      checkWindow(
        { ...groups, parent } as RowsWindow,
        { ...grouped, query, parent: asked },
        "groups",
        kinds,
      );
    refused(() => read([4], [3]), /^The answer is of another place$/);
    refused(() => read([], [3]), /^The answer is of another place$/);
    refused(() => read([0], [null]), /^The answer is of another place$/);
    read([null], [null]);
    read([{ number: "+infinity" }], [{ number: "+infinity" }]);
  });

  it("refuses a pivot's keys with a hole among them, which is no key", () => {
    refused(
      () => check({ ...pivot, across: Array(1) }),
      /^The pivot's answer has keys across that are not keys$/,
    );
    refused(
      () => check({ ...pivot, rows: [{ ...row, key: Array(1) }] }),
      /^The pivot's answer has row 0 keyed by no key$/,
    );
    expect(() => decodeGroupPath(["A", ...Array(1)])).toThrow("Not a group path value: undefined");
    expect(() => decodeGroupPath(Array(1))).toThrow("Not a group path value: undefined");
  });

  it("checks the kind and object shape first and ignores undefined properties", () => {
    const read = (answer: RowsWindow) =>
      checkWindow(answer, request, "rows", { region: "category" });
    refused(() => read(groups), /is of "groups", not rows/);
    refused(() => check(rows as never), /is of "rows", not a pivot/);
    for (const run of [
      () => read([] as never),
      () => checkGroups([] as never),
      () => checkTotal([] as never),
      () => check([] as never),
      () => check({ ...pivot, rows: [[] as never] }),
    ])
      refused(run, /is not an object/);
    read({ ...rows, rowCounts: undefined } as RowsWindow);
    check({ ...pivot, rows: [{ ...row, digits: undefined } as never] });
    checkTotal({ ...totals, states: { amount: [several], extra: undefined } as never });
    refused(
      () => check({ ...pivot, elapsedMs: 1 } as PivotWindow),
      /unknown property "elapsedMs"; remove it/,
    );
    refused(
      () => check({ ...pivot, rows: [{ ...row, digits: [] } as never] }),
      /unknown property "digits"; pivot keys carry no digits/,
    );
  });

  it("drops unrequested schema fields and digits and refuses unknown names and unrequested totals", () => {
    const extra = { price: Float64Array.of(1) };
    for (const answer of [rows, groups]) {
      const read = (override: object) =>
        checkWindow(
          { ...answer, ...override },
          answer === rows ? request : grouped,
          answer.kind,
          answer === rows ? { region: "category" } : kinds,
          { fields: schema.fields },
        ).checked;
      const kept = read({ columns: { ...answer.columns, ...extra }, digits: { price: ["1"] } });
      expect(kept.columns).toEqual(answer.columns);
      expect(kept.digits).toBeUndefined();
      refused(
        () => read({ columns: { ...answer.columns, prce: extra.price } }),
        /columns: unknown property "prce"; did you mean "price"/,
      );
      refused(
        () => read({ digits: { unrelated: ["1"] } }),
        /digits: unknown property "unrelated"; remove it/,
      );
    }
    refused(
      () => checkTotal({ ...totals, columns: { ...columns, ...extra } }),
      /columns: unknown property "price"; remove it/,
    );
    refused(
      () => checkTotal({ ...totals, digits: { price: ["1"] } }),
      /digits: unknown property "price"; remove it/,
    );
  });
});

describe("source results", () => {
  it("names a bad schema declaration before it is used", () => {
    expect(() =>
      validateRecordQuery(query, {
        ...schema,
        aggregates: [{ name: "bad", kind: "boolean" } as never],
      }),
    ).toThrow(
      'source.schema.aggregates[0].kind: expected "number", "time", or "category"; received "boolean"',
    );
  });

  it("checks each named column's kind, marker and missing sentinel in groups and totals", () => {
    for (const check of [
      (extra: Partial<TotalsAnswer>) => checkTotal({ ...totals, ...extra }),
      (extra: Partial<TotalsAnswer>) =>
        checkGroups({ ...groups, ...extra, columns: { ...groups.columns, ...extra.columns } }),
    ]) {
      check({
        columns: { ...columns, shade: { codes: Int32Array.of(-1), dictionary: [] } },
        states: { shade: [several] },
      });
      check({ digits: { amount: [null] } });
      refused(
        () => check({ columns: { ...columns, shade: Float64Array.of(2) } }),
        /category field "shade"/,
      );
      refused(
        () => check({ columns: { ...columns, shade: { ...labels, codes: Int32Array.of(1) } } }),
        /bad code in "shade"/,
      );
      refused(() => check({ digits: { shade: ["1"] } }), /digits of "shade".*category/);
      refused(
        () => check({ states: { amount: [] } }),
        /states\["amount"\]: 0 markers for 1 row; give one per row/,
      );
      refused(
        () => check({ states: { shade: [several] } }),
        /states\["shade"\]\[0\]: a several marker beside a value; give NaN/,
      );
      refused(
        () => check({ states: { latest: [{ several: false } as never] } }),
        /latest.*several: true/,
      );
      refused(() => check({ states: { n: [several] } }), /"n".*only named aggregates/);
    }
  });

  it("distinguishes several from missing and labels in the repeated totals, checking every result's kind", () => {
    const { meta, cells } = check(pivot);
    expect(cells.results.values).toEqual(Float64Array.of(0, NaN, NaN, 2));
    expect(cells.results.labels).toEqual(["red"]);
    expect(cells.results.several).toEqual(Uint8Array.of(0, 1, 1, 0));
    expect(
      sameMeta(meta, check({ ...pivot, rows: [{ ...row, cells: [["blue", 1, 2, 3]] }] }).meta),
    ).toBe(true);
    refused(
      () => check({ ...pivot, grandTotal: ["red", { several: false } as never, 1, 2] }),
      /"amount".*invalid marker.*give \{ several: true \}, a value of the declared kind, or null for missing/,
    );
    expect(sameMeta(meta, check(JSON.parse(JSON.stringify(pivot))).meta)).toBe(true);
    for (const grandTotal of [
      [null, several, several, 2],
      ["red", null, several, 2],
      ["blue", several, several, 2],
      [several, several, several, 2],
    ])
      expect(sameMeta(meta, check({ ...pivot, grandTotal }).meta)).toBe(false);
    refused(
      () => check({ ...pivot, rows: [{ ...row, cells: [[4, null, null, 1]] }] }),
      /"shade".*row 0.*label/,
    );
    refused(
      () => check({ ...pivot, rows: [{ ...row, rowTotals: ["red", "blue", null, 1] }] }),
      /"amount".*totals of row 0: received "blue"; give a number/,
    );
    refused(
      () => check({ ...pivot, columnTotals: [["red", null, "today", 1]] }),
      /"latest".*totals of key 0: received "today"; give epoch milliseconds/,
    );
    refused(
      () => check({ ...pivot, grandTotal: ["red", null, null, several] }),
      /"n".*grand totals.*only a named/,
    );
    refused(
      () => check({ ...pivot, grandTotalDigits: ["1", null, null, null] }),
      /"shade" in the grand totals: has digits, but is a category; only numbers have them/,
    );
    const precise = {
      ...pivot,
      grandTotal: ["red", 2, several, 2],
      grandTotalDigits: [null, "2", null, null],
    };
    expect(check(precise).meta.grandTotal!.digits).toEqual([precise.grandTotalDigits]);
    refused(
      () => check({ ...pivot, grandTotalDigits: [null, "2", null, null] }),
      /"amount" in the grand totals: digits "2", where there is no value; send null/,
    );
  });
});

describe("windows of a pivot's keys across", () => {
  // Five keys read in blocks of two; "A" has a cell under each, "B" under the first alone.
  const count = [{ op: "count", as: "n" }] as const;
  const request = (acrossOffset: number, acrossKeys: readonly number[]): PivotRequest => ({
    ...pivotRequest,
    query: { ...query, pivot: { by: ["region"], across: "price", aggregate: count, totals: true } },
    acrossOffset,
    acrossLimit: 2,
    acrossKeys,
  });
  const answer = (changes: Partial<PivotWindow> = {}): PivotWindow => ({
    ...base,
    kind: "pivot",
    offset: 0,
    length: 2,
    total: 2,
    across: [1, 2, 3, 4, 5],
    truncated: false,
    acrossOffset: 2,
    rows: [
      { key: ["A"], cells: [[3], [4]], rowTotals: [15] },
      { key: ["B"], cells: [null, null], rowTotals: [1] },
    ],
    columnTotals: [[3], [4]],
    grandTotal: [16],
    ...changes,
  });
  const middle = request(2, [3, 4]);

  it("hold the cells of the keys asked for, fewer in the last block, and rows with none there", () => {
    const { cells, meta } = checkPivotWindow(answer(), middle, schema);
    expect(meta.across).toEqual([1, 2, 3, 4, 5]);
    expect([cells.acrossLength, ...cells.present]).toEqual([2, 1, 1, 0, 0]);
    const last = answer({
      acrossOffset: 4,
      rows: [
        { key: ["A"], cells: [[5]], rowTotals: [15] },
        { key: ["B"], cells: [null], rowTotals: [1] },
      ],
      columnTotals: [[5]],
    });
    expect(checkPivotWindow(last, request(4, [5]), schema).cells.acrossLength).toBe(1);
  });

  it("refuse another block's cells, and rows, totals, and keys another block's answer has otherwise", () => {
    const every = [[1], [2], [3], [4], [5]];
    const first = answer().rows[0]!;
    const second = answer().rows[1]!;
    refused(
      () =>
        checkPivotWindow(answer({ rows: [{ ...first, cells: every }, second] }), middle, schema),
      /has 5 cells in row 0 for the 2 keys across asked for; send those from across\[2\] on/,
    );
    refused(
      () => checkPivotWindow(answer({ columnTotals: every }), middle, schema),
      /has 5 columnTotals for the 2 keys across asked for/,
    );
    refused(
      () => checkPivotWindow(answer({ acrossOffset: 0 }), middle, schema),
      /is of another place; echo the request's offset and acrossOffset/,
    );
    const { meta, heads, columnTotals } = checkPivotWindow(answer(), middle, schema);
    const again = (changes: Partial<PivotWindow>) => () =>
      checkPivotWindow(answer(changes), middle, schema, { meta, heads, columnTotals });
    expect(again({})).not.toThrow();
    // Rows whose order is not total, or whose totals count the block's keys alone.
    const rows = /says other rows from 0 \(their order, keys, or totals\)/;
    refused(again({ rows: [second, first] }), rows);
    refused(again({ rows: [{ ...first, rowTotals: [7] }, second] }), rows);
    refused(again({ rows: [{ ...first, rowTotalsDigits: ["15.0"] }, second] }), rows);
    refused(again({ columnTotals: [[3], [9]] }), /says other totals of the keys across from 2/);
  });
});
