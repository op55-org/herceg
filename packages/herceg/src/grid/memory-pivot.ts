// memorySource's pivots (`MemorySource.pivot`): a snapshot of a pivot
// query, computed once with the local grid's groups and totals. The keys
// across are found first, among the rows the filter keeps; each row then
// takes a slot: its key's place among those kept, a place past them for a
// key only a sort reads, or one last place for every other key. Grouping
// by the fields down and the slot gives each cell (and each sort's
// operand) and each row's totals over all its rows, the keys left out too.

import { compileExpression } from "../data/expression.ts";
import type { GroupKey, RowGroups } from "../data/groups.ts";
import { groupRows } from "../data/groups.ts";
import { rowView } from "../data/row-view.ts";
import type { Table } from "../data/table.ts";
import { rowTotals } from "../data/totals.ts";
import { type GroupLevel, groupLevels, keyOf } from "./group-keys.ts";
import { binError, keyedTable } from "./keyed-table.ts";
import { MAX_KEYS, pivotTotals } from "./pivot-query.ts";
import { compareKeys, type PivotNumber, type PivotRow, type PivotWindow } from "./pivot-source.ts";
import { aggregateAs, type GridAggregate, type GridPivotQuery, queryFields } from "./query.ts";
import { encodeGroupPath } from "./source.ts";

type Key = string | number | null;

/** What a snapshot of a pivot answers: windows of its rows, each with what every window repeats. */
export interface PivotPlan {
  answer(
    offset: number,
    limit: number,
  ): Omit<PivotWindow, "kind" | "revision" | "snapshot" | "offset">;
  dispose(): void;
}

/**
 * A pivot query's snapshot over `table` (its source's fields `fields`, the
 * key field `key`), checked already; `reduce` computes a named aggregate
 * over rows of the table.
 */
export function pivotPlan(
  table: Table,
  fields: readonly string[],
  key: string | null,
  query: GridPivotQuery,
  reduce: (name: string, rows: Uint32Array) => number,
): PivotPlan {
  const { pivot } = query;
  const levels = groupLevels([...pivot.by, pivot.across], query);
  const acrossLevel = levels.pop()!;
  const order = pivot.acrossOrder ?? "ascending";
  const totals = pivotTotals(pivot);
  const aggregates = pivot.aggregate;
  const width = aggregates.length;

  // The keys across, among the rows kept, and each row's.
  const kept = query.filter === undefined ? null : compileExpression(query.filter, table).at;
  const acrossOf = acrossReader(table, acrossLevel);
  const rowKeys: Key[] = new Array(table.length);
  const distinct = new Set<Key>();
  for (let row = 0; row < table.length; row++) {
    if (kept && kept(row) !== true) continue;
    const k = acrossOf(row);
    rowKeys[row] = k;
    distinct.add(k);
  }
  const across = [...distinct]
    .sort((a, b) => compareKeys(a, b, order))
    .slice(0, pivot.maxKeys ?? MAX_KEYS);
  // Their count is what the plan keeps of every key: the rest go with this call.
  const acrossCount = distinct.size;
  const slots = new Map<Key, number>(across.map((k, j) => [k, j]));
  // Keys only sorts read take places past those kept.
  for (const sort of pivot.sort ?? [])
    if ("across" in sort) {
      const k = decodedKey(sort.across);
      if (distinct.has(k) && !slots.has(k)) slots.set(k, slots.size);
    }
  const rest = slots.size;
  const slot = new Float64Array(table.length).fill(Number.NaN);
  for (let row = 0; row < table.length; row++)
    if (!(kept && kept(row) !== true)) slot[row] = slots.get(rowKeys[row]!) ?? rest;

  const read = new Set([...queryFields(query), ...(key === null ? [] : [key])]);
  const keyed = keyedTable(
    table,
    fields,
    read,
    query.filter,
    levels,
    aggregates.map(aggregateAs),
    slot,
  );
  const view = rowView(keyed.table, {
    ...(query.filter !== undefined && { filter: query.filter }),
  });
  const ops = opsOf(aggregates);
  const down = levels.length;
  const groups = groupRows(view, {
    by: [...keyed.names, keyed.extra],
    ops,
  } as never) as unknown as RowGroups;
  const rowTable = groups.tableOf(keyed.names[down - 1]!) as unknown as Table;
  const cellTable = groups.tableOf(keyed.extra) as unknown as Table;
  const count = groups.countAt(down - 1);
  const keys: GroupKey[] = Array.from({ length: count }, (_, g) => groups.keyOf(g, down - 1));

  // Aggregates of a group, by their place in the query.
  const vector = (of: Table, at: number, rows: () => Uint32Array, out: Float64Array, start = 0) => {
    let members: Uint32Array | null = null;
    aggregates.forEach((aggregate, a) => {
      if (aggregate.op !== undefined) out[start + a] = of.numbers(aggregateAs(aggregate))[at]!;
      else {
        members ??= rows();
        out[start + a] = reduce(aggregate.aggregate, members);
      }
    });
    return out;
  };
  // Each cell's slot, from its group's key column: no key paths made.
  const slotOf = cellTable.numbers(keyed.extra);
  const cellOf = (g: number, place: number): number => {
    for (const child of groups.childrenOf(g, down - 1)) if (slotOf[child] === place) return child;
    return -1;
  };
  const cell = (child: number, out: Float64Array, start = 0) =>
    vector(cellTable, child, () => groups.members(child, down), out, start);
  const rowTotal = (g: number, out: Float64Array, start = 0) =>
    vector(rowTable, g, () => groups.members(g, down - 1), out, start);

  const ordered = orderRows(pivot.sort ?? [], {
    count,
    keys,
    alias: (as) => aggregates.findIndex((one) => aggregateAs(one) === as),
    by: (field) =>
      pivot.by.findIndex((one) => (typeof one === "string" ? one : one.field) === field),
    cell: (g, k) => {
      const place = slots.get(decodedKey(k));
      const child = place === undefined ? -1 : cellOf(g, place);
      return child < 0 ? null : cell(child, new Float64Array(width));
    },
    total: (g) => rowTotal(g, new Float64Array(width)),
  });

  // What every window repeats, computed with the first.
  let shared: { columnTotals?: PivotNumber[][]; grandTotal?: PivotNumber[] } | null = null;
  const sharedTotals = () => {
    if (shared) return shared;
    shared = {};
    if (totals.row) {
      const byKey = groupRows(view, { by: [keyed.extra], ops } as never) as unknown as RowGroups;
      const of = byKey.tableOf(keyed.extra) as unknown as Table;
      shared.columnTotals = across.map((_, j) => {
        const group = byKey.indexOf([j]);
        return encoded(vector(of, group, () => byKey.members(group, 0), new Float64Array(width)));
      });
      byKey.dispose();
    }
    if (totals.row && totals.columns) {
      // Named aggregates alone need no totals of the table's.
      const all = Object.keys(ops).length > 0 ? rowTotals(view, { ops } as never) : null;
      const { indices, length } = view.read();
      shared.grandTotal = encoded(
        vector(
          all?.table as unknown as Table,
          0,
          () => indices?.slice(0, length) ?? Uint32Array.from({ length }, (_, i) => i),
          new Float64Array(width),
        ),
      );
      all?.dispose();
    }
    return shared;
  };

  return {
    answer(offset, limit) {
      const end = Math.min(count, offset + limit);
      const rows: PivotRow[] = [];
      const values = new Float64Array(width);
      for (let r = offset; r < end; r++) {
        const g = ordered[r]!;
        // Each of the row's cells once, in its place across; those of keys left out, none.
        const cells: (PivotNumber[] | null)[] = across.map(() => null);
        for (const child of groups.childrenOf(g, down - 1)) {
          const place = slotOf[child]!;
          if (place < across.length) cells[place] = encoded(cell(child, values));
        }
        rows.push({
          key: encodeGroupPath(keys[g]!),
          cells,
          ...(totals.columns && { rowTotals: encoded(rowTotal(g, values)) }),
        });
      }
      return {
        length: rows.length,
        total: count,
        across: encodeGroupPath(across),
        acrossCount,
        truncated: acrossCount > across.length,
        rows,
        ...sharedTotals(),
      };
    },
    dispose() {
      groups.dispose();
      view.dispose();
    },
  };
}

/** What reads a row's key across: a value of the field, or its bucket's or bin's start; null for missing. */
function acrossReader(table: Table, level: GroupLevel): (row: number) => Key {
  if (table.kind(level.field) === "category") {
    const { codes, dictionary } = table.categories(level.field);
    return (row) => (codes[row]! < 0 ? null : dictionary[codes[row]!]!);
  }
  const values = table.numbers(level.field);
  return (row) => {
    const value = values[row]!;
    const k = keyOf(level, value);
    if (level.kind === "bin" && Number.isNaN(k) && Number.isFinite(value))
      throw binError(level, value);
    // -0 is 0.
    return Number.isNaN(k) ? null : k + 0;
  };
}

/** A key across as JSON carries it, decoded. */
function decodedKey(value: unknown): Key {
  if (typeof value === "object" && value !== null)
    return (value as { number: string }).number === "+infinity"
      ? Number.POSITIVE_INFINITY
      : Number.NEGATIVE_INFINITY;
  return value as Key;
}

/** Results as JSON carries them: missing as null, infinities spelled out. */
function encoded(values: Float64Array): PivotNumber[] {
  return Array.from(values, (value): PivotNumber => {
    if (Number.isNaN(value)) return null;
    if (!Number.isFinite(value)) return { number: value > 0 ? "+infinity" : "-infinity" };
    return value + 0;
  });
}

/** The query's aggregates of fields as groups' and totals' `ops`; named ones are reduced apart. */
export function opsOf(aggregates: readonly GridAggregate[]) {
  return Object.fromEntries(
    aggregates.flatMap(({ op, field, as }) =>
      op === undefined ? [] : [[as!, field === undefined ? { op } : { op, field }]],
    ),
  );
}

/** What rows are ordered by. */
interface Operands {
  readonly count: number;
  readonly keys: readonly GroupKey[];
  alias(as: string): number;
  by(field: string): number;
  /** Row `g`'s cell under key `across`: its aggregates, or null where absent. */
  cell(g: number, across: unknown): Float64Array | null;
  total(g: number): Float64Array;
}

/**
 * The rows in the order of `sort`: by a key down (missing last); by a
 * cell's aggregate (values, then cells observed without one, then absent
 * cells; only values reverse); by a row's total (values, then missing);
 * ties by the keys down, ascending, missing last.
 */
function orderRows(
  sort: NonNullable<GridPivotQuery["pivot"]["sort"]>,
  { count, keys, alias, by, cell, total }: Operands,
): Int32Array {
  const compares = sort.map((key): ((a: number, b: number) => number) => {
    const order = key.order ?? "ascending";
    if ("field" in key) {
      const k = by(key.field);
      return (a, b) => compareKeys(keys[a]![k]!, keys[b]![k]!, order);
    }
    const a = alias("across" in key ? key.aggregate : key.total);
    // Each row's operand: its state (0 a value, 1 missing, 2 absent) and value.
    const state = new Uint8Array(count);
    const value = new Float64Array(count);
    for (let g = 0; g < count; g++) {
      const values = "across" in key ? cell(g, key.across) : total(g);
      if (!values) state[g] = 2;
      else if (Number.isNaN(values[a]!)) state[g] = 1;
      else value[g] = values[a]!;
    }
    const sign = order === "descending" ? -1 : 1;
    return (x, y) =>
      state[x] !== state[y]
        ? state[x]! - state[y]!
        : state[x] === 0 && value[x] !== value[y]
          ? (value[x]! < value[y]! ? -1 : 1) * sign
          : 0;
  });
  const order = Int32Array.from({ length: count }, (_, g) => g);
  return order.sort((a, b) => {
    for (const compare of compares) {
      const c = compare(a, b);
      if (c !== 0) return c;
    }
    const ka = keys[a]!;
    const kb = keys[b]!;
    for (let k = 0; k < ka.length; k++) {
      const c = compareKeys(ka[k]!, kb[k]!);
      if (c !== 0) return c;
    }
    return 0;
  });
}
