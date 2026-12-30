// The reference source's tables of keys (memory.ts, memory-pivot.ts): a
// table's rows with each bucketed or binned level's keys in a column of
// their own, which its groups group by.

import { type ColumnInput, encodedCategory, timeOn } from "../data/column.ts";
import { compileExpression, type Expression } from "../data/expression.ts";
import { type Table, table as tableOf } from "../data/table.ts";
import { type GroupLevel, keyOf } from "./group-keys.ts";
import { GridSourceError } from "./source.ts";

/**
 * The rows of `table` with each bucketed or binned level's keys in a column
 * of its own (named apart from the table's fields and `taken`, the
 * aggregates' names), and `extra` (a column of the caller's) likewise,
 * beside the source's fields, borrowed: the same rows at the same
 * positions, which a view, its groups, and totals asked later are of.
 * Number and time fields are borrowed whole, as totals may ask of any;
 * categories only where the query reads them (`read`, with the key), as a
 * table copies a category's dictionary. Keys are computed for the rows
 * `filter` keeps, so a row it drops cannot refuse the query; a finite
 * number kept whose bin has no two finite edges does.
 */
export function keyedTable(
  table: Table,
  fields: readonly string[],
  read: ReadonlySet<string>,
  filter: Expression | undefined,
  levels: readonly GroupLevel[],
  taken: Iterable<string>,
  extra?: ColumnInput,
): { table: Table; names: string[]; extra: string } {
  // Without a prototype: a field may be named "__proto__".
  const columns: Record<string, ColumnInput> = Object.create(null);
  for (const field of fields) {
    const kind = table.kind(field);
    if (kind === "category") {
      if (!read.has(field)) continue;
      const { codes, dictionary } = table.categories(field);
      columns[field] = encodedCategory(codes, dictionary);
    } else {
      const values = table.numbers(field);
      columns[field] = kind === "time" ? timeOn(table.clock(field), values) : values;
    }
  }
  const names = new Set<string>([...table.fields(), ...taken]);
  const apart = (field: string) => {
    let name = `\u0000${field}`;
    while (names.has(name)) name += "\u0000";
    names.add(name);
    return name;
  };
  const kept = filter === undefined ? null : compileExpression(filter, table).at;
  const keyed = levels.map((level) => {
    if (level.kind === "values") return level.field;
    const name = apart(level.field);
    const values = table.numbers(level.field);
    const keys = new Float64Array(table.length).fill(Number.NaN);
    for (let row = 0; row < keys.length; row++) {
      if (kept && kept(row) !== true) continue;
      const value = values[row]!;
      keys[row] = keyOf(level, value);
      if (level.kind === "bin" && Number.isNaN(keys[row]!) && Number.isFinite(value))
        throw binError(level, value);
    }
    columns[name] = level.kind === "bucket" ? timeOn(level.timeZone, keys) : keys;
    return name;
  });
  const extraName = extra === undefined ? "" : apart("extra");
  if (extra !== undefined) columns[extraName] = extra;
  return { table: tableOf(columns) as unknown as Table, names: keyed, extra: extraName };
}

/** What a source says of a number kept whose bin has no two finite edges. */
export function binError(level: GroupLevel & { kind: "bin" }, value: number): GridSourceError {
  return new GridSourceError(
    "unsupported-query",
    `"${level.field}" holds ${value}, whose bin ${level.step} wide has no two edges numbers can hold; give a wider step`,
  );
}
