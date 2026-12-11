// Selections of a remote source's rows. The page holds only windows of
// them, so a selection cannot be row positions (the local `SelectionStore`
// holds row sets of a table): it is a set of records' keys, or a condition
// ("all matching") with keys added to it and taken out. Both are portable,
// so a server can run them as a query's filter (`selectionCondition`).

import { Expr } from "../data/expr.ts";
import { compileExpression, type Expression, type Operator } from "../data/expression.ts";
import type { GroupKey } from "../data/groups.ts";
import {
  checkJson,
  type GridCalendar,
  type GridGroupBy,
  type GridSchema,
  type RowKey,
  schemaFields,
} from "./query.ts";
import { keyOf } from "./remote-list.ts";
import type { Block, RemoteSelection } from "./remote-types.ts";
import { groupCondition } from "./source.ts";

export type { RemoteSelection } from "./remote-types.ts";

/**
 * A change of a remote store's channel, as its listeners hear it: the channel, what it holds now, and the store's revision then.
 * @experimental
 */
export interface RemoteSelectionChange {
  readonly channel: string;
  readonly selection: RemoteSelection | null;
  readonly revision: number;
}

/**
 * Selections of one remote source's rows by channel, as `SelectionStore`
 * holds a local table's: each channel one owner's selection, set and
 * cleared on its own. A selection set is checked and frozen as a copy,
 * which the channel holds from then on.
 * @experimental
 */
export class RemoteSelectionStore {
  readonly schema: GridSchema;
  #channels = new Map<string, RemoteSelection>();
  /** Each channel's changes, counted. */
  #versions = new Map<string, number>();
  #listeners = new Set<(change: RemoteSelectionChange) => void>();
  #revision = 0;

  constructor(schema: GridSchema) {
    this.schema = schema;
  }

  /** Increments whenever a channel changes. */
  get revision(): number {
    return this.#revision;
  }

  get channels(): string[] {
    return [...this.#channels.keys()];
  }

  get(channel: string): RemoteSelection | null {
    return this.#channels.get(channel) ?? null;
  }

  /** Increments whenever the channel's selection changes. */
  version(channel: string): number {
    return this.#versions.get(channel) ?? 0;
  }

  /** Sets a channel's selection, or clears it with null. */
  set(channel: string, selection: RemoteSelection | null): void {
    let held: RemoteSelection | null = null;
    if (selection === null) {
      if (!this.#channels.delete(channel)) return;
    } else {
      held = this.#checked(selection);
      this.#channels.set(channel, held);
    }
    this.#versions.set(channel, this.version(channel) + 1);
    this.#revision++;
    // Each listener hears each change, even when one sets another as it hears it.
    const change = { channel, selection: held, revision: this.#revision };
    for (const listener of [...this.#listeners]) listener(change);
  }

  /** Calls `listener` with each change of a channel; the function that stops it. */
  subscribe(listener: (change: RemoteSelectionChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #checked(selection: RemoteSelection): RemoteSelection {
    const { key } = this.schema;
    // Keys of a category field are labels; of a number field, safe integers.
    const labels = key !== null && this.schema.fields[key] === "category";
    const keys = (list: readonly RowKey[]) => {
      if (!Array.isArray(list)) throw new TypeError("A selection's keys must be a list");
      if (list.length > 0 && key === null)
        throw new Error(`"${this.schema.source}" names no key: rows are selected by condition`);
      for (const value of list)
        if (labels ? typeof value !== "string" : !Number.isSafeInteger(value))
          throw new TypeError(
            `Keys of "${key}" are ${labels ? "strings" : "safe integers"}, not ${JSON.stringify(value)}`,
          );
      // A key is selected once, however often given.
      return Object.freeze([...new Set(list)]);
    };
    if (selection.kind === "keys")
      return Object.freeze({ kind: "keys", keys: keys(selection.keys) });
    if (selection.kind !== "matching")
      throw new TypeError(`Unknown selection kind "${(selection as { kind: string }).kind}"`);
    checkJson(selection.where);
    const test = compileExpression(selection.where, schemaFields(this.schema));
    if (test.type !== "boolean")
      throw new TypeError(`A selection needs a true or false condition, not a ${test.type}`);
    const except = new Set(selection.except);
    return Object.freeze({
      kind: "matching",
      // A copy, frozen: a condition changed later must not change the selection.
      where: frozenCopy(selection.where),
      // Exceptions win over additions.
      include: keys(selection.include.filter((value) => !except.has(value))),
      except: keys(selection.except),
    });
  }
}

/**
 * A store of selections of a remote source's rows; see `RemoteSelectionStore`.
 * @experimental
 */
export function remoteSelectionStore(schema: GridSchema): RemoteSelectionStore {
  return new RemoteSelectionStore(schema);
}

/**
 * Records by key, as a selection.
 * @experimental
 */
export function selectKeys(keys: readonly RowKey[]): RemoteSelection {
  return { kind: "keys", keys };
}

/**
 * Every row meeting a condition, as a selection, with keys added and taken out.
 * @experimental
 */
export function selectMatching(
  where: Expr | Expression | boolean,
  { include = [], except = [] }: { include?: readonly RowKey[]; except?: readonly RowKey[] } = {},
): RemoteSelection {
  return {
    kind: "matching",
    where: where instanceof Expr ? where.expression : where,
    include,
    except,
  };
}

/**
 * A selection as a condition on the source's fields, `key` its key field:
 * what a server filters by to act on the selected rows.
 * @experimental
 */
export function selectionCondition(selection: RemoteSelection, key: string | null): Expression {
  const among = (keys: readonly RowKey[]): Expression =>
    keys.length === 0 || key === null ? false : ["in", ["field", key], ...keys];
  if (selection.kind === "keys") return among(selection.keys);
  const { where, include, except } = selection;
  const added: Expression = include.length > 0 ? ["or", where, among(include)] : where;
  return except.length > 0 ? ["and", added, ["not", among(except)]] : added;
}

function frozenCopy(expression: Expression): Expression {
  return (
    Array.isArray(expression) ? Object.freeze(expression.map(frozenCopy)) : expression
  ) as Expression;
}

type Sets = { keys: Set<RowKey>; include: Set<RowKey>; except: Set<RowKey> };

export function selectionSets(
  cache: WeakMap<RemoteSelection, Sets>,
  selection: RemoteSelection,
): Sets {
  let sets = cache.get(selection);
  if (!sets) {
    sets =
      selection.kind === "keys"
        ? { keys: new Set(selection.keys), include: new Set(), except: new Set() }
        : {
            keys: new Set(),
            include: new Set(selection.include),
            except: new Set(selection.except),
          };
    cache.set(selection, sets);
  }
  return sets;
}

/**
 * Whether a loaded record is selected: by key, or by the condition, which
 * `within` answers where the record's place does (the model selected the
 * rows of its own query, every row or a group's); null where only the
 * source can say (see `selectionMeets`).
 */
export function rowSelected(
  selection: RemoteSelection,
  cache: WeakMap<RemoteSelection, Sets>,
  schema: GridSchema,
  block: Block,
  row: number,
  within?: boolean,
): boolean | null {
  const sets = selectionSets(cache, selection);
  const key = keyOf(block, row, schema.key);
  if (selection.kind === "keys") return key !== null && sets.keys.has(key);
  if (key !== null && sets.except.has(key)) return false;
  if (key !== null && sets.include.has(key)) return true;
  return within ?? selectionMeets(selection, schema, block, row);
}

/**
 * Whether a loaded record meets a selection's condition (never for a
 * selection of keys): null where only the source can say, as it compares
 * text its own way (see `conditionBounds`).
 */
export function selectionMeets(
  selection: RemoteSelection,
  schema: GridSchema,
  block: Block,
  row: number,
): boolean | null {
  if (selection.kind !== "matching") return false;
  if (block.test?.selection !== selection) {
    let at: (row: number) => boolean | null;
    try {
      const bounds = conditionBounds(selection.where, schema);
      const sure = compileExpression(bounds?.[0] ?? selection.where, block.fields!).at;
      const maybe = bounds && compileExpression(bounds[1], block.fields!).at;
      at = maybe
        ? (r) => (sure(r) === true ? true : maybe(r) === true ? null : false)
        : (r) => sure(r) === true;
    } catch {
      // A condition over fields the grid does not read selects none of its rows.
      at = () => false;
    }
    block.test = { selection, at };
  }
  return block.test.at(row);
}

/**
 * A condition as far as the grid can read it of a source that compares
 * text its own way (`textOrder` or `textEquality` "source"): the rows the
 * source's condition surely meets, and those it may, as identical labels
 * are equal, and neither less nor greater, under any equality or order.
 * Null where the grid compares as the source does.
 */
function conditionBounds(
  where: Expression,
  schema: GridSchema,
): readonly [sure: Expression, maybe: Expression] | null {
  const ownEquality = schema.textEquality === "source";
  const ownOrder = ownEquality || schema.textOrder === "source";
  const text = (e: Expression | undefined): boolean =>
    typeof e === "string" ||
    (Array.isArray(e) &&
      (e[0] === "field"
        ? schema.fields[e[1] as string] === "category"
        : e[0] === "if" && (text(e[2]) || text(e[3]))));
  const bound = (e: Expression): readonly [Expression, Expression] | null => {
    if (!Array.isArray(e) || e[0] === "field") return null;
    const [op, ...args] = e as readonly [Operator, ...Expression[]];
    const parts = args.map(bound);
    if (op === "and" || op === "or")
      return parts.some((part) => part !== null)
        ? [
            [op, ...parts.map((part, i) => part?.[0] ?? args[i]!)],
            [op, ...parts.map((part, i) => part?.[1] ?? args[i]!)],
          ]
        : null;
    if (op === "not")
      return parts[0]
        ? [
            ["not", parts[0][1]],
            ["not", parts[0][0]],
          ]
        : null;
    // A value read from a condition the grid cannot read could be anything.
    if (parts.some((part) => part !== null)) return [false, true];
    const [a, b] = args as [Expression, Expression];
    // Whether a label is missing is the grid's to say, whatever the source's equality.
    if (op === "in")
      return ownEquality && text(a) && args.some((arg, i) => i > 0 && arg !== null)
        ? [e, args.includes(null, 1) ? true : ["not", ["missing", a]]]
        : null;
    const ordered = op === "<" || op === "<=" || op === ">" || op === ">=";
    if (
      !(ordered || op === "==" || op === "!=") ||
      a === null ||
      b === null ||
      !(text(a) || text(b)) ||
      !(ordered ? ownOrder : ownEquality)
    )
      return null;
    // Missing values compare false, except as unequal.
    const present: Expression = ["not", ["or", ["missing", a], ["missing", b]]];
    if (op === "==") return [e, present];
    if (op === "!=") return [["not", present], e];
    return op === "<" || op === ">"
      ? [false, ["and", present, ["!=", a, b]]]
      : [["==", a, b], present];
  };
  return ownOrder ? bound(where) : null;
}

/**
 * The query's filter, constrained when a path is given to the group with
 * that key path over levels `by`, on the query's calendar.
 */
export function matchingSelection(
  query: GridCalendar & { readonly filter?: Expression | undefined },
  by: readonly GridGroupBy[],
  path: GroupKey | null,
): RemoteSelection {
  const tests: Expression[] = [];
  if (query.filter !== undefined) tests.push(query.filter);
  if (path) tests.push(groupCondition(by, path, query));
  const where: Expression =
    tests.length === 0 ? true : tests.length === 1 ? tests[0]! : ["and", ...tests];
  return { kind: "matching", where, include: [], except: [] };
}
