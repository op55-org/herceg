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
import { RowView } from "../data/row-view.ts";
import type { Table } from "../data/table.ts";
import { rowTotals } from "../data/totals.ts";
import { missingValue } from "../fields/values.ts";
import {
  decodeKey,
  encodeKey,
  type GroupLevel,
  groupLevels,
  type Key,
  keyOf,
} from "./group-keys.ts";
import { compareKeys } from "./key-order.ts";
import { binError, keyedTable } from "./keyed-table.ts";
import { MAX_KEYS, pivotTotals } from "./pivot-query.ts";
import type { PivotRequest, PivotRow, PivotWindow, PivotWindowValue } from "./pivot-source.ts";
import { aggregateAs, type GridAggregate, type GridPivotQuery, queryFields } from "./query.ts";
import { encodeGroupPath, type GridSeveral, GridSourceError } from "./source.ts";

/** Results before JSON encoding. Only an absent combination has no result. */
export type Reduced = Key | GridSeveral;

/** What a snapshot of a pivot answers: windows of its rows and keys across, each with what every window repeats. */
export interface PivotPlan {
  answer(
    request: PivotRequest,
  ): Omit<PivotWindow, "kind" | "revision" | "snapshot" | "offset" | "acrossOffset">;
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
  reduce: (name: string, rows: Uint32Array) => Reduced,
): PivotPlan {
  const { pivot } = query;
  const levels = groupLevels([...pivot.by, pivot.across], query);
  const acrossLevel = levels.pop()!;
  const order = pivot.acrossOrder ?? "ascending";
  const totals = pivotTotals(pivot);
  const aggregates = pivot.aggregate;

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
      const k = decodeKey(sort.across) as Key;
      if (distinct.has(k) && !slots.has(k)) slots.set(k, slots.size);
    }
  const rest = slots.size;
  const slot = new Float64Array(table.length).fill(Number.NaN);
  for (let row = 0; row < table.length; row++)
    if (!(kept && kept(row) !== true)) slot[row] = slots.get(rowKeys[row]!) ?? rest;

  const needed = new Set([...queryFields(query), ...(key === null ? [] : [key])]);
  const keyed = keyedTable(
    table,
    fields,
    needed,
    query.filter,
    levels,
    aggregates.map(aggregateAs),
    slot,
  );
  const view = new RowView(keyed.table, {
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

  // A sort reads one result. A window reads a vector, sharing the members
  // between named aggregates and encoding each result as it goes.
  const read = (
    of: Table,
    at: number,
    rows: () => Uint32Array,
    aggregate: GridAggregate,
  ): Reduced => {
    if (aggregate.op === undefined) return reduce(aggregate.aggregate, rows());
    const name = aggregateAs(aggregate);
    const value = of.numbers(name)[at]!;
    return of.kind(name) === "time" && missingValue("time", value) ? null : value;
  };
  const vector = (of: Table, at: number, rows: () => Uint32Array): PivotWindowValue[] => {
    let members: Uint32Array | null = null;
    const sharedRows = () => (members ??= rows());
    // Results as JSON carries keys: missing as null, infinities spelled out.
    return aggregates.map((aggregate) => {
      const value = read(of, at, sharedRows, aggregate);
      return typeof value === "number" ? encodeKey(value) : value;
    });
  };
  // Each cell's slot, from its group's key column: no key paths made.
  const slotOf = cellTable.numbers(keyed.extra);
  const cellOf = (g: number, place: number): number => {
    for (const child of groups.childrenOf(g, down - 1)) if (slotOf[child] === place) return child;
    return -1;
  };
  const ordered = orderRows(pivot.sort ?? [], {
    count,
    keys,
    alias: (as) => aggregates.findIndex((one) => aggregateAs(one) === as),
    by: (field) =>
      pivot.by.findIndex((one) => (typeof one === "string" ? one : one.field) === field),
    cell: (g, k, a) => {
      const place = slots.get(decodeKey(k) as Key);
      const child = place === undefined ? -1 : cellOf(g, place);
      return child < 0
        ? undefined
        : read(cellTable, child, () => groups.members(child, down), aggregates[a]!);
    },
    total: (g, a) => read(rowTable, g, () => groups.members(g, down - 1), aggregates[a]!),
  });

  // The totals of every key across and of every row, computed with the first window.
  let shared: { columnTotals?: PivotWindowValue[][]; grandTotal?: PivotWindowValue[] } | null =
    null;
  const sharedTotals = () => {
    if (shared) return shared;
    shared = {};
    if (totals.row) {
      const byKey = groupRows(view, { by: [keyed.extra], ops } as never) as unknown as RowGroups;
      const of = byKey.tableOf(keyed.extra) as unknown as Table;
      shared.columnTotals = across.map((_, j) => {
        const group = byKey.indexOf([j]);
        return vector(of, group, () => byKey.members(group, 0));
      });
      byKey.dispose();
    }
    if (totals.row && totals.columns) {
      // Named aggregates alone need no totals of the table's.
      const all = Object.keys(ops).length > 0 ? rowTotals(view, { ops } as never) : null;
      const { indices, length } = view.read();
      shared.grandTotal = vector(
        all?.table as unknown as Table,
        0,
        () => indices?.slice(0, length) ?? Uint32Array.from({ length }, (_, i) => i),
      );
      all?.dispose();
    }
    return shared;
  };

  return {
    answer({ offset, limit, acrossOffset, acrossLimit, acrossKeys }) {
      const end = Math.min(count, offset + limit);
      const block = encodeGroupPath(across.slice(acrossOffset, acrossOffset + acrossLimit));
      if (acrossKeys !== null && JSON.stringify(acrossKeys) !== JSON.stringify(block))
        throw new GridSourceError(
          "invalid-query",
          `acrossKeys: not the snapshot's from ${acrossOffset}; give those its answers list in across`,
        );
      const rows: PivotRow[] = [];
      for (let r = offset; r < end; r++) {
        const g = ordered[r]!;
        // Each of the row's cells once, in its place in the block; those of other keys, none.
        const cells: (PivotWindowValue[] | null)[] = block.map(() => null);
        for (const child of groups.childrenOf(g, down - 1)) {
          const place = slotOf[child]! - acrossOffset;
          if (place >= 0 && place < block.length)
            cells[place] = vector(cellTable, child, () => groups.members(child, down));
        }
        rows.push({
          key: encodeGroupPath(keys[g]!),
          cells,
          ...(totals.columns && {
            rowTotals: vector(rowTable, g, () => groups.members(g, down - 1)),
          }),
        });
      }
      const { columnTotals, grandTotal } = sharedTotals();
      return {
        length: rows.length,
        total: count,
        across: encodeGroupPath(across),
        acrossCount,
        truncated: acrossCount > across.length,
        rows,
        ...(columnTotals && {
          columnTotals: columnTotals.slice(acrossOffset, acrossOffset + acrossLimit),
        }),
        ...(grandTotal && { grandTotal }),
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
  /** The result of aggregate a under key `across`, undefined where absent. */
  cell(g: number, across: unknown, a: number): Reduced | undefined;
  total(g: number, a: number): Reduced;
}

/** A sort compares values in the requested order, then several, missing and absent. */
export function compareResults(
  x: Reduced | undefined,
  y: Reduced | undefined,
  order: "ascending" | "descending" = "ascending",
): number {
  return tier(x) - tier(y) || (tier(x) === 0 ? compareKeys(x as Key, y as Key, order) : 0);
}

function tier(value: Reduced | undefined): number {
  return value === undefined
    ? 3
    : value === null || Number.isNaN(value)
      ? 2
      : typeof value === "object"
        ? 1
        : 0;
}

/**
 * The rows in the order of `sort`: by a key down (missing last); by a
 * cell's aggregate or a row's total (as compareResults orders them);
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
    const values = new Array<Reduced | undefined>(count);
    for (let g = 0; g < count; g++)
      values[g] = "across" in key ? cell(g, key.across, a) : total(g, a);
    return (x, y) => compareResults(values[x], values[y], order);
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
