// The rows item keys name by fields' values, many keys' in one pass over a
// table: what the item resolver finds a key at a time (model/items.ts
// `rowsNamed`). Item anchors (dom/anchor-items.ts) and exports' items
// (render/items.ts) read it, each in a chunk of its own.

import type { Table } from "../data/table.ts";
import type { Mark } from "../marks/mark.ts";
import type { KeyPart } from "./items.ts";

/** A column of numbers or category codes, and the value rows hold there (NaN: none). */
export type Test = [values: ArrayLike<number>, value: number];

/**
 * The fields' values `key` names rows of `mark` by (an `itemKey` value, or
 * a bar's position in a series), as tests of `table`'s columns, categories
 * compared as codes and only to names; undefined for other keys (a row's
 * identity, an aggregate's groups).
 */
export function testsOf(mark: Mark, key: string, table: Table): Test[] | undefined {
  const parts = JSON.parse(key) as KeyPart[];
  const { identity } = mark;
  const wide = mark.wide === true;
  const field = (mark.spec as { itemKey?: string }).itemKey;
  // A pair's items name its value field and series value before their names.
  const paired = identity?.pairs !== undefined;
  const named = paired ? 4 : wide ? 3 : 2;
  const ofPair: [string, KeyPart][] = paired ? [[identity!.field!, parts[2]!]] : [];
  // What each pair of a field and a value says, where the key names rows by them.
  let held: [string, KeyPart][] | undefined;
  if ((wide && !identity?.values.includes(parts[1] as string)) || mark.groupsOf?.(key))
    held = undefined;
  else if (field !== undefined)
    held = parts.length === named ? [[field, parts[named - 1]!], ...ofPair] : undefined;
  else if (paired)
    held =
      mark.itemPosition !== undefined && parts.length === 4
        ? [[mark.itemPosition, parts[3]!], ...ofPair]
        : undefined;
  else if (mark.itemPosition !== undefined && parts.length === 3) {
    const split = identity?.field;
    // Its series is a value field the mark draws now, or a series field's value.
    if (split !== undefined)
      held = [
        [mark.itemPosition, parts[2]!],
        [split, parts[1]!],
      ];
    else if (identity?.values.includes(parts[1] as string)) held = [[mark.itemPosition, parts[2]!]];
  }
  return held?.map(([name, value]): Test => {
    if (!table.has(name)) return [[], Number.NaN];
    if (table.kind(name) !== "category")
      return [table.numbers(name as never), typeof value === "number" ? value : Number.NaN];
    const { codes, dictionary } = table.categories(name as never);
    const code = typeof value === "string" ? dictionary.indexOf(value) : -1;
    return [codes, code < 0 && value !== null ? Number.NaN : code];
  });
}

/**
 * Hands `take` each of `keys` with each row that meets its tests, of the
 * `length` rows `rowAt` gives, in turn: in one pass over them for each
 * column first tested, keeping none itself, so that `take` can stop it.
 */
export function eachNamed(
  keys: Iterable<readonly [key: string, tests: readonly Test[]]>,
  length: number,
  rowAt: (k: number) => number,
  take: (key: string, row: number) => void,
): void {
  // By the column first tested, its value: the keys holding it, with the rest of their tests.
  const byColumn = new Map<ArrayLike<number>, Map<number, [string, readonly Test[]][]>>();
  for (const [key, [first, ...rest]] of keys) {
    const [column, value] = first!;
    const values = byColumn.get(column) ?? new Map<number, [string, readonly Test[]][]>();
    byColumn.set(column, values);
    const named = values.get(value) ?? [];
    values.set(value, named);
    named.push([key, rest]);
  }
  for (const [column, values] of byColumn)
    for (let k = 0; k < length; k++) {
      const row = rowAt(k);
      for (const [key, rest] of values.get(column[row]!) ?? [])
        if (rest.every(([other, value]) => other[row] === value)) take(key, row);
    }
}
