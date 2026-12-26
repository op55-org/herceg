// Window ownership, byte accounting, and deferred calls into a remote source.

import type { GridFieldKind } from "./query.ts";
import {
  type ColumnStates,
  type RowsWindow,
  type TotalsAnswer,
  valueAt,
  type WindowColumn,
  type WindowRows,
  windowFields,
} from "./source.ts";

/** Defers source hooks until the model's command has finished. */
export function later(hook: () => void) {
  queueMicrotask(hook);
}

/** Keep states independent of the source's arrays and marker objects. */
function ownStates(states?: ColumnStates): ColumnStates | undefined {
  return (
    states &&
    Object.fromEntries(
      Object.entries(states)
        .filter(([, column]) => column !== undefined)
        .map(([name, column]) => [name, column.map((state) => state && SEVERAL)]),
    )
  );
}

const SEVERAL = Object.freeze({ several: true });

/**
 * A window holding only the fields expected, each in arrays of its own: a
 * column viewing a much larger buffer (a source handing out views of its
 * arrays) would keep that buffer alive, and fields not asked for are not kept.
 */
export function ownColumns(data: RowsWindow, kinds: Readonly<Record<string, string>>): RowsWindow {
  const own = <A extends Float64Array | Int32Array>(array: A): A =>
    array.buffer.byteLength > 65536 && array.buffer.byteLength > 4 * array.byteLength
      ? (array.slice() as A)
      : array;
  const columns: Record<string, RowsWindow["columns"][string]> = Object.create(null);
  let digits: Record<string, readonly (string | null)[]> | undefined;
  for (const field of Object.keys(kinds)) {
    const column = data.columns[field]!;
    columns[field] =
      column instanceof Float64Array ? own(column) : { ...column, codes: own(column.codes) };
    // Digits in a list of the grid's own, which the source cannot change later.
    const exact = data.digits?.[field];
    if (exact) {
      digits ??= Object.create(null) as Record<string, readonly (string | null)[]>;
      digits[field] = exact.slice();
    }
  }
  if (data.kind === "groups")
    return {
      ...data,
      columns,
      digits,
      states: ownStates(data.states),
      rowCounts: own(data.rowCounts),
      childCounts: own(data.childCounts),
    };
  return { ...data, columns, digits };
}

/** Totals (row 0 of `answer`), named by `kinds`, as the grid keeps them: each on its own, as an answer's arrays may view far larger buffers. */
export function ownTotals(
  answer: TotalsAnswer,
  kinds: Readonly<Record<string, GridFieldKind>>,
): WindowRows {
  const columns: Record<string, WindowColumn> = Object.create(null);
  const digits: Record<string, readonly (string | null)[]> = Object.create(null);
  for (const name of Object.keys(kinds)) {
    const column = answer.columns[name]!;
    const label = valueAt(answer, name, 0);
    columns[name] =
      column instanceof Float64Array
        ? Float64Array.of(column[0]!)
        : label === null
          ? { codes: Int32Array.of(-1), dictionary: [] }
          : { codes: Int32Array.of(0), dictionary: [label as string] };
    const exact = answer.digits?.[name];
    if (exact) digits[name] = [exact[0]!];
  }
  return windowFields(kinds, columns, digits, ownStates(answer.states));
}

/** Bytes a block keeps: its buffers, and its dictionaries' labels at two bytes a character. */
export function bytesOf(data: RowsWindow): number {
  const buffers = new Set<ArrayBufferLike>();
  let bytes = 0;
  for (const column of Object.values(data.columns)) {
    if (column instanceof Float64Array) buffers.add(column.buffer);
    else {
      buffers.add(column.codes.buffer);
      for (const label of column.dictionary) bytes += 2 * label.length + 16;
    }
  }
  bytes += digitsBytes(Object.values(data.digits ?? {}));
  if (data.kind === "groups") {
    for (const states of Object.values(data.states ?? {})) bytes += states.length * 8;
    buffers.add(data.rowCounts.buffer);
    buffers.add(data.childCounts.buffer);
  }
  for (const buffer of buffers) bytes += buffer.byteLength;
  return bytes;
}

/** Bytes digits keep: their columns' lists (undefined where a column has none), a slot a value, and their strings at a byte a digit. */
export function digitsBytes(columns: readonly (readonly (string | null)[] | undefined)[]): number {
  let bytes = 0;
  for (const column of columns)
    for (const one of column ?? []) bytes += 8 + (one === null ? 0 : one.length + 16);
  return bytes;
}
