// A grid source over a Herceg table, imported as `herceg/grid/memory`: the
// reference for what a server answers (it runs queries with the local
// grid's own row views and groups, so their semantics are the local grid's),
// for tests and benchmarks (with latency), and for serving a table from a
// worker. Each snapshot is a view of the table (and its groups) as the
// query asks; a change to the table expires every snapshot, since views
// follow their table, rather than copying the table to keep them. Groups
// of calendar buckets and bins group a table of the same rows, borrowing
// the fields the query reads, with each level's keys in a column of its
// own (keyed-table.ts). Pivots are memory-pivot.ts's.

import type { Expression } from "../data/expression.ts";
import { type GroupKey, groupId, groupRows, type RowGroups } from "../data/groups.ts";
import { keyComparator, positions, type SortKey } from "../data/order.ts";
import { type RowView, rowView } from "../data/row-view.ts";
import type { Schema, Table, TimeField } from "../data/table.ts";
import { rowTotals } from "../data/totals.ts";
import { missingValue } from "../fields/values.ts";
import { type GroupLevel, groupLevels, holdsKey } from "./group-keys.ts";
import { compareKeys } from "./key-order.ts";
import { keyedTable } from "./keyed-table.ts";
import { compareResults, opsOf, type PivotPlan, pivotPlan, type Reduced } from "./memory-pivot.ts";
import { validatePivotQuery } from "./pivot-query.ts";
import type { PivotRequest, PivotWindow } from "./pivot-source.ts";
import {
  aggregateAs,
  aggregatesOf,
  type GridAggregate,
  type GridFieldKind,
  type GridNamedAggregate,
  type GridPivotQuery,
  type GridRecordQuery,
  type GridSchema,
  queryFields,
  validateRecordQuery,
} from "./query.ts";
import {
  decodeGroupPath,
  encodeGroupPath,
  type GridSeveral,
  type GridSource,
  GridSourceError,
  type LocateRequest,
  type LocateResult,
  type RowAddress,
  type RowsRequest,
  type RowsWindow,
  type TotalsAnswer,
  type TotalsRequest,
  type WindowColumn,
} from "./source.ts";

/** @experimental */
export interface MemorySourceOptions<S extends Schema = Schema> {
  /** The source's name, which queries give; "memory" by default. */
  name?: string;
  /** The field whose values are each row's key: unique, never missing. None by default. */
  key?: string | null;
  /**
   * Aggregates the source computes by name (see `GridSchema.aggregates`),
   * which its schema declares, without their `reduce`.
   */
  aggregates?: readonly MemoryAggregate<S>[];
  /** Milliseconds each answer waits, or a function of the request; none by default (answers still arrive later). */
  latency?:
    | number
    | ((request: RowsRequest | LocateRequest | TotalsRequest | PivotRequest) => number);
  /** Snapshots kept at once; older ones expire. 8 by default. */
  snapshots?: number;
  /** The most rows a request may ask for; 10,000 by default. */
  maxLimit?: number;
}

/**
 * An aggregate `memorySource` computes by name: `reduce` gives its result
 * over rows of the table (their positions, in no order; borrowed, so read
 * them, never keep or change them): a label, a number, a time's epoch
 * milliseconds, null for none (NaN also for numbers and times), or
 * `{ several: true }` for several. It is asked for every group, cell, and
 * total that holds rows, and for the totals of no rows. Give them in the
 * call, where `table` takes the table's own type.
 *
 * ```ts
 * const source = memorySource(orders, {
 *   key: "id",
 *   aggregates: [
 *     {
 *       name: "customers",
 *       kind: "number",
 *       display: { label: "Customers" },
 *       reduce: (rows, table) => {
 *         const { codes } = table.categories("customer");
 *         return new Set(Array.from(rows, (row) => codes[row])).size;
 *       },
 *     },
 *   ],
 * });
 * ```
 * @experimental
 */
export type MemoryAggregate<S extends Schema = Schema> = {
  [K in GridFieldKind]: Extract<GridNamedAggregate, { kind: K }> & {
    reduce(
      rows: Uint32Array,
      table: Table<S>,
    ): (K extends "category" ? string : number) | null | GridSeveral;
  };
}[GridFieldKind];

/**
 * Requests a source answered, refused, and saw aborted.
 * @experimental
 */
export interface MemorySourceStats {
  requests: number;
  answered: number;
  failed: number;
  aborted: number;
}

interface Snapshot {
  readonly id: string;
  readonly query: string;
  readonly checked: GridRecordQuery;
  readonly view: RowView;
  readonly groups: RowGroups | null;
  /** The query's levels of groups, and the names of their key columns in the groups' tables. */
  readonly levels: readonly GroupLevel[];
  readonly names: readonly string[];
  /** Each parent's groups in order, by the parent's id. */
  readonly siblings: Map<string, Int32Array>;
}

/** Refuses a request whose `limit` places from `offset` (of rows, or keys across) are no window there can be. */
function checkPlace(offset: number, limit: number) {
  if (!(Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(limit) && limit > 0))
    throw new GridSourceError("invalid-query", "A request needs a whole offset and limit");
}

/** A snapshot of a pivot query. */
interface PivotSnapshot {
  readonly id: string;
  readonly query: string;
  readonly plan: PivotPlan;
}

/**
 * A table's rows served as a grid source; see `memorySource`.
 * @experimental
 */
export class MemorySource<S extends Schema = Schema> implements GridSource<S> {
  readonly table: Table<S>;
  readonly schema: GridSchema<S>;
  readonly stats: MemorySourceStats = { requests: 0, answered: 0, failed: 0, aborted: 0 };
  readonly #latency: (
    request: RowsRequest | LocateRequest | TotalsRequest | PivotRequest,
  ) => number;
  readonly #reducers = new Map<string, Pick<MemoryAggregate<S>, "kind" | "reduce">>();
  readonly #keep: number;
  readonly #maxLimit: number;
  readonly #snapshots = new Map<string, Snapshot | PivotSnapshot>();
  #next = 0;
  readonly #stop: () => void;

  constructor(table: Table<S>, options: MemorySourceOptions<S> = {}) {
    this.table = table;
    const key = options.key ?? null;
    // Without a prototype: a field may be named "__proto__".
    const fields: Record<string, "number" | "time" | "category"> = Object.create(null);
    for (const field of table.fields()) {
      const kind = table.kind(field as never);
      if (kind !== "geometry") fields[field] = kind;
    }
    if (key !== null && !(key in fields)) throw new Error(`Unknown key field "${key}"`);
    const aggregates = (options.aggregates ?? []).map((one, i) => {
      const { reduce, ...declared } = one;
      const at = `memorySource aggregates[${i}]`;
      for (const key of Object.keys(declared))
        if (key !== "name" && key !== "kind" && key !== "display")
          throw new TypeError(
            `${at}.${key}: not part of a declaration; give name, kind, display, and reduce`,
          );
      if (typeof declared.name !== "string" || declared.name === "")
        throw new TypeError(
          `${at}.name: expected a nonempty name; received ${String(declared.name)}`,
        );
      if (this.#reducers.has(declared.name))
        throw new Error(`${at}.name: "${declared.name}" is named twice; name each aggregate once`);
      if (declared.kind !== "number" && declared.kind !== "time" && declared.kind !== "category")
        throw new TypeError(
          `${at}.kind: expected "number", "time", or "category"; received ${String((declared as { kind: unknown }).kind)}`,
        );
      if (typeof reduce !== "function")
        throw new TypeError(
          `${at}.reduce: expected a function of (rows, table); received ${typeof reduce}`,
        );
      this.#reducers.set(declared.name, { kind: declared.kind, reduce });
      return Object.freeze(declared) as GridNamedAggregate;
    });
    const times = Object.keys(fields).filter((field) => fields[field] === "time");
    this.schema = Object.freeze({
      source: options.name ?? "memory",
      version: "1",
      fields: Object.freeze(fields) as unknown as Readonly<S>,
      key: key as (keyof S & string) | null,
      ...(aggregates.length > 0 && { aggregates: Object.freeze(aggregates) }),
      // Read as asked: a field without values yet says at its first.
      get naive() {
        return times.filter((field) => table.clock(field as never) === "UTC") as TimeField<S>[];
      },
    });
    const latency = options.latency ?? 0;
    this.#latency = typeof latency === "number" ? () => latency : latency;
    this.#keep = options.snapshots ?? 8;
    this.#maxLimit = options.maxLimit ?? 10_000;
    // Views follow their table, so answers from before a change would not be of one snapshot.
    this.#stop = table.subscribe(() => this.#expire());
  }

  rows(request: RowsRequest, signal: AbortSignal): Promise<RowsWindow> {
    return this.#windowOf(request, signal, () => this.#answer(request));
  }

  async locate(request: LocateRequest, signal: AbortSignal): Promise<LocateResult> {
    await this.#ready(request, signal);
    const snapshot = this.#records(request.snapshot, request.query);
    const answer = { revision: request.revision, snapshot: snapshot.id };
    const { key } = this.schema;
    if (key === null)
      throw new GridSourceError("unsupported-query", `"${this.schema.source}" names no key`);
    const position = this.#positionOf(key, request.key);
    const { view, groups } = snapshot;
    if (position < 0) return { ...answer, address: null, ancestors: [] };
    if (!groups) {
      const offset = view.indexOf(position);
      return { ...answer, address: offset < 0 ? null : { parent: [], offset }, ancestors: [] };
    }
    const group = groups.groupOf(position);
    if (group < 0) return { ...answer, address: null, ancestors: [] };
    const path = groups.keyOf(group);
    const ancestors: RowAddress[] = path.map((_, depth) => {
      const parent = path.slice(0, depth);
      const siblings = this.#siblings(snapshot, parent);
      return {
        parent: encodeGroupPath(parent),
        offset: siblings.indexOf(groups.indexOf(path.slice(0, depth + 1))),
      };
    });
    return {
      ...answer,
      address: { parent: encodeGroupPath(path), offset: groups.memberIndex(position) },
      ancestors,
    };
  }

  /** The totals of a snapshot's rows, as `rowTotals` computes them over its view. */
  async totals(request: TotalsRequest, signal: AbortSignal): Promise<TotalsAnswer> {
    await this.#ready(request, signal);
    const snapshot = this.#records(request.snapshot, request.query);
    const aggregates = checked(() => aggregatesOf(request.aggregate, this.schema));
    const ops = opsOf(aggregates);
    // Named aggregates alone need no totals of the table's.
    const totals = Object.keys(ops).length > 0 ? rowTotals(snapshot.view, { ops } as never) : null;
    try {
      const table = totals?.table as unknown as Table;
      const { indices, length } = snapshot.view.read();
      const rows = indices?.slice(0, length) ?? positions(length);
      const columns: Record<string, WindowColumn> = Object.create(null);
      for (const aggregate of aggregates) {
        if (aggregate.op === undefined) continue;
        const as = aggregateAs(aggregate);
        columns[as] = Float64Array.of(table.numbers(as)[0]!);
      }
      return {
        revision: request.revision,
        snapshot: snapshot.id,
        columns,
        ...this.#named(columns, aggregates, 1, () => rows),
      };
    } finally {
      totals?.dispose();
    }
  }

  /** A window of a pivot query's rows (see `memory-pivot.ts`). */
  pivot(request: PivotRequest, signal: AbortSignal): Promise<PivotWindow> {
    return this.#windowOf(request, signal, () => {
      const { offset, acrossOffset, acrossLimit, acrossKeys, revision, query, snapshot } = request;
      checkPlace(acrossOffset, acrossLimit);
      if (
        snapshot === null ? acrossOffset !== 0 || acrossKeys !== null : !Array.isArray(acrossKeys)
      )
        throw new GridSourceError(
          "invalid-query",
          "acrossKeys: a request that starts a snapshot asks from acrossOffset 0 with null keys; name the block's keys in every other",
        );
      const answer = (id: string, plan: PivotPlan): PivotWindow => ({
        kind: "pivot",
        revision,
        snapshot: id,
        offset,
        acrossOffset,
        ...plan.answer(request),
      });
      if (snapshot !== null) {
        const { id, plan } = this.#snapshotOf(snapshot, query, true) as PivotSnapshot;
        return answer(id, plan);
      }
      // Kept, in place of an older snapshot, only once it has answered.
      const plan = this.#planOf(query);
      try {
        const id = `s${++this.#next}`;
        const first = answer(id, plan);
        this.#kept({ id, query: JSON.stringify(query), plan });
        return first;
      } catch (error) {
        plan.dispose();
        throw error;
      }
    });
  }

  release(snapshot: string): void {
    const found = this.#snapshots.get(snapshot);
    if (found) this.#forget(found);
  }

  /** Stops following the table and forgets every snapshot. */
  dispose(): void {
    this.#stop();
    this.#expire();
  }

  /** Waits as `latency` says, then refuses a request of a schema since changed. */
  async #ready(
    request: RowsRequest | LocateRequest | TotalsRequest | PivotRequest,
    signal: AbortSignal,
  ) {
    await wait(this.#latency(request), signal);
    if (request.schemaVersion !== this.schema.version)
      throw new GridSourceError("schema-changed", "The source's fields changed");
  }

  /** Answers a request for a window with `answer`, once it asks for a place there can be, counting it in `stats`. */
  async #windowOf<T>(
    request: RowsRequest | PivotRequest,
    signal: AbortSignal,
    answer: () => T,
  ): Promise<T> {
    const { stats } = this;
    stats.requests++;
    try {
      await this.#ready(request, signal);
      const { offset, limit } = request;
      checkPlace(offset, limit);
      if (limit > this.#maxLimit)
        throw new GridSourceError(
          "unsupported-query",
          `Windows hold at most ${this.#maxLimit} rows`,
        );
      const answered = answer();
      stats.answered++;
      return answered;
    } catch (error) {
      if (signal.aborted) stats.aborted++;
      else stats.failed++;
      throw error;
    }
  }

  #answer(request: RowsRequest): RowsWindow {
    const { offset, limit } = request;
    const snapshot =
      request.snapshot === null
        ? this.#create(request.query)
        : this.#records(request.snapshot, request.query);
    const parent = checked(() => decodeGroupPath(request.parent));
    const { groups, view, levels, names } = snapshot;
    const depths = levels.length;
    if (parent.length > depths)
      throw new GridSourceError("invalid-query", "The parent is deeper than the query's groups");
    parent.forEach((value, k) => {
      if (!holdsKey(levels[k]!, value))
        throw new GridSourceError(
          "invalid-query",
          `The parent's key ${value} starts none of the groups of "${levels[k]!.field}"`,
        );
    });
    const base = {
      revision: request.revision,
      snapshot: snapshot.id,
      parent: request.parent,
      offset,
    };
    if (!groups || parent.length === depths) {
      for (const field of request.fields)
        if (!Object.hasOwn(this.schema.fields, field))
          throw new GridSourceError("invalid-query", `Unknown field "${field}"`);
      let rows: Uint32Array;
      let total: number;
      if (groups) {
        const group = groups.indexOf(parent);
        const members = group < 0 ? new Uint32Array(0) : groups.members(group);
        rows = members.subarray(Math.min(offset, members.length), offset + limit);
        total = members.length;
      } else {
        const { indices, length } = view.read();
        const end = Math.min(length, offset + limit);
        rows = indices
          ? indices.subarray(Math.min(offset, end), end)
          : Uint32Array.from({ length: Math.max(0, end - offset) }, (_, i) => offset + i);
        total = length;
      }
      const fields = [
        ...new Set([...request.fields, ...(this.schema.key ? [this.schema.key] : [])]),
      ];
      return {
        kind: "rows",
        ...base,
        length: rows.length,
        total,
        columns: gather(this.table as unknown as Table, fields, rows),
      };
    }
    const depth = parent.length;
    const siblings = this.#siblings(snapshot, parent);
    const shown = siblings.subarray(Math.min(offset, siblings.length), offset + limit);
    const level = groups.tableOf(names[depth]!) as unknown as Table;
    const aggregates = groups.aggregates.map(({ name }) => name);
    const fields = [...names.slice(0, depth + 1), ...aggregates];
    // Key columns go by their fields' names, as the query names its groups.
    const as = [...levels.slice(0, depth + 1).map(({ field }) => field), ...aggregates];
    const last = names.length - 1;
    const columns = gather(level, fields, shown, as);
    const named = this.#named(columns, snapshot.checked.group!.aggregate, shown.length, (i) =>
      groups.members(shown[i]!, depth),
    );
    return {
      kind: "groups",
      ...base,
      ...named,
      length: shown.length,
      total: siblings.length,
      columns,
      rowCounts: Float64Array.from(shown, (group) => groups.size(group, depth)),
      childCounts: Float64Array.from(shown, (group) =>
        depth < last ? groups.childrenOf(group, depth).length : groups.size(group, depth),
      ),
    };
  }

  /** Named aggregate `name` over rows of the table, as its `reduce` computes it. */
  #reduce(name: string, rows: Uint32Array): Reduced {
    const { kind, reduce } = this.#reducers.get(name)!;
    const value = reduce(rows, this.table);
    if (value === null || (kind === "category" && typeof value === "string")) return value;
    if (kind !== "category" && typeof value === "number")
      return missingValue(kind, value) ? null : value;
    if (
      typeof value === "object" &&
      !Array.isArray(value) &&
      value.several === true &&
      Object.entries(value).every(([name, entry]) => name === "several" || entry === undefined)
    )
      return { several: true };
    throw new TypeError(
      `memorySource aggregate "${name}": reduce gave ${JSON.stringify(value)}; give ${kind === "category" ? "a label" : kind === "time" ? "epoch milliseconds" : "a number"}, null or { several: true }`,
    );
  }

  /** Add named result columns and, only where needed, their several markers. */
  #named(
    columns: Record<string, WindowColumn>,
    aggregates: readonly GridAggregate[],
    length: number,
    rows: (i: number) => Uint32Array,
  ) {
    const states: Record<string, (GridSeveral | null)[]> = Object.create(null);
    for (const one of aggregates) {
      if (one.op !== undefined) continue;
      const as = aggregateAs(one);
      const category = this.#reducers.get(one.aggregate)!.kind === "category";
      const values = category ? new Int32Array(length) : new Float64Array(length);
      const labels = new Map<string, number>();
      for (let i = 0; i < length; i++) {
        const value = this.#reduce(one.aggregate, rows(i));
        if (typeof value === "string") {
          if (!labels.has(value)) labels.set(value, labels.size);
          values[i] = labels.get(value)!;
        } else if (typeof value === "number") values[i] = value;
        else {
          values[i] = category ? -1 : Number.NaN;
          if (value !== null) {
            states[as] ??= new Array(length).fill(null);
            states[as][i] = value;
          }
        }
      }
      columns[as] =
        values instanceof Float64Array ? values : { codes: values, dictionary: [...labels.keys()] };
    }
    return Object.keys(states).length ? { states } : {};
  }

  /** What a new snapshot of a pivot query answers from (see `memory-pivot.ts`). */
  #planOf(query: GridPivotQuery): PivotPlan {
    return pivotPlan(
      this.table as unknown as Table,
      Object.keys(this.schema.fields),
      this.schema.key,
      checked(() => validatePivotQuery(query, this.schema)),
      (name, rows) => this.#reduce(name, rows),
    );
  }

  /** A new snapshot of a query: a view sorted with ties by key, and its groups. */
  #create(given: GridRecordQuery): Snapshot {
    const query = checked(() => validateRecordQuery(given, this.schema));
    const { key } = this.schema;
    // Ties go by key; rows keep table order on ties, which is key order when keys ascend.
    const sort: SortKey[] = [...(query.sort ?? [])];
    const table = this.table as unknown as Table;
    if (key !== null && (table.kind(key) === "category" || !table.isSorted(key)))
      sort.push({ field: key });
    const group = query.group;
    const levels = group ? groupLevels(group.by, query) : [];
    const keyed = levels.some(({ kind }) => kind !== "values")
      ? keyedTable(
          table,
          Object.keys(this.schema.fields),
          new Set([...queryFields(query), ...(key === null ? [] : [key])]),
          query.filter,
          levels,
          group!.aggregate.map(aggregateAs),
        )
      : { table, names: levels.map(({ field }) => field) };
    const view = rowView(keyed.table, {
      ...(query.filter !== undefined && { filter: query.filter as Expression }),
      ...(sort.length > 0 && { sort }),
    });
    const groups = group
      ? (groupRows(view, {
          by: keyed.names,
          ops: opsOf(group.aggregate),
        } as never) as unknown as RowGroups)
      : null;
    return this.#kept({
      id: `s${++this.#next}`,
      query: JSON.stringify(given),
      checked: query,
      view,
      groups,
      levels,
      names: keyed.names,
      siblings: new Map(),
    });
  }

  /** Keeps a new snapshot; the oldest expire past the limit. */
  #kept<T extends Snapshot | PivotSnapshot>(snapshot: T): T {
    this.#snapshots.set(snapshot.id, snapshot);
    for (const old of this.#snapshots.values()) {
      if (this.#snapshots.size <= this.#keep) break;
      this.#forget(old);
    }
    return snapshot;
  }

  /** The snapshot `id` of a query of records. */
  #records(id: string, query: GridRecordQuery): Snapshot {
    return this.#snapshotOf(id, query, false) as Snapshot;
  }

  #snapshotOf(id: string, query: object, pivot: boolean): Snapshot | PivotSnapshot {
    const snapshot = this.#snapshots.get(id);
    if (!snapshot) throw new GridSourceError("snapshot-expired", `Snapshot "${id}" has expired`);
    if (snapshot.query !== JSON.stringify(query) || "plan" in snapshot !== pivot)
      throw new GridSourceError("invalid-query", `Snapshot "${id}" is of another query`);
    return snapshot;
  }

  /**
   * A parent's groups in order: by the group sort's keys that their level's
   * table has, then by their own value, ascending, missing last.
   */
  #siblings(snapshot: Snapshot, parent: GroupKey): Int32Array {
    const id = groupId(parent);
    const cached = snapshot.siblings.get(id);
    if (cached) return cached;
    const { levels, names } = snapshot;
    const groups = snapshot.groups!;
    const depth = parent.length;
    let list: Int32Array;
    if (depth === 0) list = Int32Array.from({ length: groups.countAt(0) }, (_, group) => group);
    else {
      const group = groups.indexOf(parent);
      list = group < 0 ? new Int32Array(0) : groups.childrenOf(group, depth - 1).slice();
    }
    const table = groups.tableOf(names[depth]!) as unknown as Table;
    const group = snapshot.checked.group!;
    const compares = (group.sort ?? []).flatMap((key) => {
      // A grouping field's key goes by its key column's name.
      const k = levels.findIndex(({ field }) => field === key.field);
      if (k >= 0) return k <= depth ? [keyComparator(table, { ...key, field: names[k]! })] : [];
      const aggregate = group.aggregate.find((one) => aggregateAs(one) === key.field)!;
      if (aggregate.op !== undefined) {
        if (table.kind(key.field) !== "time") return [keyComparator(table, key)];
        // The time result can be missing even when its raw value is a number.
        const values = table.numbers(key.field);
        const time = (index: number) =>
          missingValue("time", values[index]!) ? null : values[index]!;
        return [(a: number, b: number) => compareKeys(time(a), time(b), key.order)];
      }
      // A named aggregate's values, by group of the level.
      const byGroup = new Array<Reduced>(groups.countAt(depth));
      for (const index of list)
        byGroup[index] = this.#reduce(aggregate.aggregate, groups.members(index, depth));
      return [(a: number, b: number) => compareResults(byGroup[a], byGroup[b], key.order)];
    });
    compares.push(keyComparator(table, { field: names[depth]! }));
    list.sort((a, b) => {
      for (const compare of compares) {
        const order = compare(a, b);
        if (order !== 0) return order;
      }
      return a - b;
    });
    snapshot.siblings.set(id, list);
    return list;
  }

  /** The position of the row with this key, or -1. */
  #positionOf(field: string, key: string | number): number {
    const table = this.table as unknown as Table;
    if (table.kind(field) === "category") {
      const { codes, dictionary } = table.categories(field);
      const code = typeof key === "string" ? dictionary.indexOf(key) : -1;
      return code < 0 ? -1 : codes.indexOf(code);
    }
    if (typeof key !== "number") return -1;
    const values = table.numbers(field);
    if (!table.isSorted(field)) return values.indexOf(key);
    let [lo, hi] = [0, table.length];
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (values[mid]! < key) lo = mid + 1;
      else hi = mid;
    }
    return values[lo] === key ? lo : -1;
  }

  #forget(snapshot: Snapshot | PivotSnapshot) {
    if ("plan" in snapshot) snapshot.plan.dispose();
    else {
      snapshot.groups?.dispose();
      snapshot.view.dispose();
    }
    this.#snapshots.delete(snapshot.id);
  }

  #expire() {
    for (const snapshot of [...this.#snapshots.values()]) this.#forget(snapshot);
  }
}

/**
 * A table's rows as a grid source, answering as a server would: queries
 * run over the table's columns where it lives (the page, or a worker), and
 * windows are copied out with dictionaries of their own labels.
 *
 * ```ts
 * const source = memorySource(requests, { key: "id", latency: 20 });
 * const model = createRemoteGridModel({ source, columns: [{ field: "time" }, { field: "latency" }] });
 * ```
 * @experimental
 */
export function memorySource<S extends Schema>(
  table: Table<S>,
  options?: MemorySourceOptions<S>,
): MemorySource<S> {
  return new MemorySource(table, options);
}

/** What `read` makes of a part of a request, its refusal as the source's of the query. */
function checked<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new GridSourceError("invalid-query", (error as Error).message);
  }
}

/** Waits `ms` (a timer even at 0, so answers arrive later as a server's do), unless aborted. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    const abort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}

function abortError(): Error {
  return new DOMException("The request was aborted", "AbortError");
}

/**
 * Columns of `fields` at the table's rows `rows`, named as `as` names them
 * (as the fields, by default), categories with dictionaries of the labels
 * they use.
 */
function gather(
  table: Table,
  fields: readonly string[],
  rows: Uint32Array | Int32Array,
  as: readonly string[] = fields,
): Record<string, WindowColumn> {
  const columns: Record<string, WindowColumn> = Object.create(null);
  for (const [k, field] of fields.entries()) {
    if (table.kind(field) === "category") {
      const { codes, dictionary } = table.categories(field);
      const local = new Map<number, number>();
      const labels: string[] = [];
      const out = new Int32Array(rows.length);
      rows.forEach((row, i) => {
        const code = codes[row]!;
        if (code < 0) {
          out[i] = -1;
          return;
        }
        let at = local.get(code);
        if (at === undefined) {
          at = labels.push(dictionary[code]!) - 1;
          local.set(code, at);
        }
        out[i] = at;
      });
      columns[as[k]!] = { codes: out, dictionary: labels };
    } else {
      const values = table.numbers(field);
      const out = new Float64Array(rows.length);
      for (let i = 0; i < out.length; i++) out[i] = values[rows[i]!]!;
      columns[as[k]!] = out;
    }
  }
  return columns;
}
