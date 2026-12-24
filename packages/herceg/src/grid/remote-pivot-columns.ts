// A remote pivot's columns, as its model (remote-pivot.ts) and its export
// (remote-pivot-export.ts) read them: one per field down, one per key
// across and aggregate in the answer's order, then one total per
// aggregate. Ids say what a column shows (the field; the across grouping,
// the key, and the aggregate; the aggregate's total), so a column's
// layout and sort follow it across answers and queries, and two keys
// written alike are still two columns. Keys and aggregates are written
// through the grid's field displays, as remote groups' are.

import type { GroupKey } from "../data/groups.ts";
import { keyPath } from "../fields/check.ts";
import { missingValue, SEVERAL } from "../fields/display.ts";
import { columnDisplay } from "../fields/grid.ts";
import type { FormatSpec } from "../spec/guides.ts";
import { type GridCellRead, NO_TOTAL, type TotalsSource, totalLabel } from "./base.ts";
import { checkLayout, type Described } from "./column-order.ts";
import {
  describeColumn,
  type FormatSettings,
  type ResultWriter,
  valueFormatter,
} from "./columns.ts";
import { aggregateDigits, type DigitsWriter, digitsWriter } from "./digits.ts";
import { groupingId, groupLevels } from "./group-keys.ts";
import { type KeyWriter, keyWriter } from "./group-labels.ts";
import { declaredAggregate, remoteAggregateWriter } from "./named-aggregates.ts";
import type { PivotColumnOptions, PivotRowColumnOptions } from "./pivot.ts";
import { pivotTotals } from "./pivot-query.ts";
import type { PivotMeta, PivotPage } from "./pivot-source.ts";
import {
  aggregateAs,
  aggregateKind,
  type GridAggregate,
  type GridFieldKind,
  type GridPivotQuery,
  type GridPivotSort,
  type GridSchema,
  schemaFields,
} from "./query.ts";
import { decodeGroupPath, encodeGroupPath } from "./source.ts";

/** How a remote pivot's columns show: the model's `rowColumns` and `aggregates`. */
export interface PivotPresentation {
  readonly rowColumns: Readonly<Record<string, PivotRowColumnOptions | undefined>>;
  readonly aggregates: Readonly<Record<string, PivotColumnOptions | undefined>>;
}

/** What a column shows: keys of a level down, an aggregate of a key across (by their places), or an aggregate's total. */
export type PivotTarget =
  | { readonly kind: "down"; readonly level: number }
  | { readonly kind: "across"; readonly key: number; readonly aggregate: number }
  | { readonly kind: "total"; readonly aggregate: number };

/** What writes an aggregate's columns. */
interface AggregateColumns {
  readonly aggregate: GridAggregate;
  readonly as: string;
  /** What names the aggregate in ids: its operation and field, or the source's name for it, and its name in the query. */
  readonly identity: readonly (string | null)[];
  readonly kind: GridFieldKind;
  readonly several: string;
  readonly title: string;
  readonly width: number | undefined;
  readonly hidden: boolean | undefined;
  readonly align: "start" | "center" | "end";
  readonly write: ResultWriter;
  /** Writes a result's exact digits, where the source gives them, as `write` writes its value. */
  readonly exact: DigitsWriter;
}

/** What writes a pivot's columns, as of one query and one state of the grid's settings. */
export interface PivotWriters {
  readonly query: GridPivotQuery;
  readonly settings: FormatSettings;
  readonly down: readonly {
    readonly id: string;
    readonly field: string;
    readonly described: Described;
    readonly write: KeyWriter;
  }[];
  /** The grouping across, as ids name it: another unit, zone, or bin is another column. */
  readonly grouping: string;
  /** A key across as it heads its columns. */
  readonly heading: KeyWriter;
  readonly aggregates: readonly AggregateColumns[];
  readonly totals: { readonly row: boolean; readonly columns: boolean };
  /** What the keys across are, in the notice of keys left out: "month" keys, "all months". */
  readonly noun: { readonly one: string; readonly all: string };
}

/** A column's text where the model reads its cells: never by a table. */
const UNREAD = () => "";

/**
 * What writes `query`'s columns as `settings` say, checked: throws where a
 * format does not fit what it writes, or a width is refused, before
 * anything changes.
 */
export function pivotWriters(
  query: GridPivotQuery,
  schema: GridSchema,
  settings: FormatSettings,
  presentation: PivotPresentation,
): PivotWriters {
  const { surface } = settings;
  const { pivot } = query;
  const kinds = schema.fields as Readonly<Record<string, "number" | "time" | "category">>;
  const levels = groupLevels([...pivot.by, pivot.across], query);
  const across = levels.pop()!;
  const down = levels.map((level) => {
    const { field } = level;
    const own = presentation.rowColumns[field] ?? {};
    const at = `${surface} rowColumns${keyPath(field)}`;
    const { title, width, align, format, noTotalName } = own;
    if (width !== undefined) checkLayout(field, { width });
    const content = describeColumn(
      schemaFields(schema),
      {
        field,
        ...(title !== undefined && { title }),
        ...(align !== undefined && { align }),
        ...(format !== undefined && { format }),
        ...(noTotalName !== undefined && { noTotalName }),
      },
      settings,
      at,
    );
    const shown: Described["content"] = {
      ...content,
      pivot: { part: "down", field },
      text: UNREAD,
      link: undefined,
      reads: undefined,
    };
    return {
      id: downId(field),
      field,
      described: { title: content.title, content: shown, width },
      write: keyWriter(level, kinds[field]!, settings, content),
    };
  });
  const aggregates = pivot.aggregate.map((aggregate): AggregateColumns => {
    const as = aggregateAs(aggregate);
    const own = presentation.aggregates[as] ?? {};
    checkLayout(as, own);
    const writers = aggregateWriter(aggregate, own.format, schema, settings);
    return {
      aggregate,
      as,
      identity:
        aggregate.op === undefined
          ? ["aggregate", aggregate.aggregate, as]
          : [aggregate.op, aggregate.field ?? null, as],
      kind: aggregateKind(aggregate, schema),
      several: writers.write.several ?? settings.messages.several ?? SEVERAL,
      // A named aggregate is titled as a field is: by its display's label.
      title:
        own.title ??
        (aggregate.op === undefined
          ? declaredAggregate(schema, aggregate.aggregate).display?.label || as
          : as),
      width: own.width,
      hidden: own.hidden,
      align: own.align ?? "end",
      ...writers,
    };
  });
  // A field's keys by its label: "region" keys, "all region keys".
  const label =
    across.kind === "values"
      ? describeColumn(schemaFields(schema), { field: across.field }, settings, surface).title
      : "";
  return {
    query,
    settings,
    down,
    grouping: groupingId([pivot.across], query),
    heading: keyWriter(across, kinds[across.field]!, settings),
    aggregates,
    totals: pivotTotals(pivot),
    noun:
      across.kind === "bucket"
        ? { one: across.unit, all: `${across.unit}s` }
        : across.kind === "bin"
          ? { one: "bin", all: "bins" }
          : { one: label, all: `${label} keys` },
  };
}

/**
 * What writes an aggregate's results (`write`, and their digits, `exact`):
 * in its own `format` where given (checked against its kind), through the
 * display of the field it reads where it keeps that field's kind (a sum,
 * mean, minimum, or maximum), else through the display of its name; a
 * named one through the display its source declares.
 */
function aggregateWriter(
  aggregate: GridAggregate,
  format: FormatSpec | undefined,
  schema: GridSchema,
  settings: FormatSettings,
): Pick<AggregateColumns, "write" | "exact"> {
  const as = aggregateAs(aggregate);
  const kind = aggregateKind(aggregate, schema);
  const at = `${settings.surface} aggregates${keyPath(as)}.format`;
  const plain = valueFormatter(kind, settings, format, at, as);
  if (aggregate.op === undefined)
    return {
      write: remoteAggregateWriter(null, aggregate, schema, settings, format, plain),
      exact: aggregateDigits(null, aggregate, schema, settings, format),
    };
  if (!settings.fields) return { write: plain, exact: digitsWriter(format, settings.locale) };
  const { op, field } = aggregate;
  const keeps = field !== undefined && op !== "count" && schema.fields[field] === kind;
  const display = columnDisplay(
    settings.fields,
    { field: keeps ? field : as, format },
    kind,
    settings.source,
    settings,
  );
  return {
    write: display.amount as (value: number | string | null) => string,
    exact: digitsWriter(display.written, settings.locale),
  };
}

/**
 * Every column `meta`'s keys across generate, in their own order, by id,
 * and what each shows: the fields down, each key's aggregates, the totals.
 * Without `meta` (no answer yet), the columns down and the totals.
 */
export function describePivot(
  writers: PivotWriters,
  meta: PivotMeta | null,
): { described: Map<string, Described>; targets: Map<string, PivotTarget> } {
  const described = new Map<string, Described>();
  const targets = new Map<string, PivotTarget>();
  writers.down.forEach((level, k) => {
    described.set(level.id, level.described);
    targets.set(level.id, { kind: "down", level: k });
  });
  const several = writers.aggregates.length > 1;
  const add = (
    id: string,
    target: Exclude<PivotTarget, { kind: "down" }>,
    column: AggregateColumns,
    heading: { id: string; title: string },
  ) => {
    const content: Described["content"] = {
      pivot:
        target.kind === "total"
          ? { part: "total", aggregate: column.as }
          : {
              part: "cell",
              aggregate: column.as,
              across: Object.freeze({ value: meta!.across[target.key]!, label: heading.title }),
            },
      kind: column.kind,
      title: several ? column.title : heading.title,
      align: column.align,
      text: UNREAD,
      format: column.write,
      amount: column.write,
      key: column.write,
      several: column.several,
      aggregate: column.as,
      headings: several ? [heading] : [],
    };
    described.set(id, {
      title: several ? `${heading.title}, ${column.title}` : heading.title,
      content,
      width: column.width,
      hidden: column.hidden,
    });
    targets.set(id, target);
  };
  meta?.across.forEach((key, j) => {
    // Headings by the key, not its text: two keys written alike head their own columns.
    const heading = { id: JSON.stringify(encodeGroupPath([key])), title: writers.heading(key) };
    writers.aggregates.forEach((column, a) => {
      add(
        acrossId(writers, key, column),
        { kind: "across", key: j, aggregate: a },
        column,
        heading,
      );
    });
  });
  if (writers.totals.columns) {
    const heading = { id: "total", title: totalLabel(writers.settings, true) };
    writers.aggregates.forEach((column, a) => {
      add(totalId(column), { kind: "total", aggregate: a }, column, heading);
    });
  }
  return { described, targets };
}

/**
 * A field's column id down: its name, or where that could be taken for a
 * generated id (it starts with "["), the name in a list of its own.
 */
export function downId(field: string): string {
  return field.startsWith("[") ? JSON.stringify(["by", field]) : field;
}

function acrossId(writers: PivotWriters, key: string | number | null, column: AggregateColumns) {
  return JSON.stringify([
    "across",
    writers.grouping,
    ...encodeGroupPath([key]),
    ...column.identity,
  ]);
}

function totalId(column: AggregateColumns): string {
  return JSON.stringify(["total", ...column.identity]);
}

/** A read cell: its value and kind as cells read them, its text, and the digits it was written from. */
export type PivotCell = Pick<GridCellRead, "state" | "value" | "kind"> & {
  readonly text: string;
  readonly digits?: string | null | undefined;
};

const ABSENT: PivotCell = { state: "absent", value: undefined, kind: null, text: "" };

/** What `target`'s cell holds in row `row` of `page`, of an answer with `keys` keys across. */
export function pivotCell(
  writers: PivotWriters,
  target: PivotTarget,
  keys: number,
  page: PivotPage,
  row: number,
): PivotCell {
  if (target.kind === "down") {
    const value = page.keys[row]![target.level]!;
    const { described, write } = writers.down[target.level]!;
    return {
      state: value === null ? "missing" : "value",
      value,
      kind: described.content.kind,
      text: write(value),
    };
  }
  const width = writers.aggregates.length;
  const { aggregate } = target;
  const column = writers.aggregates[aggregate]!;
  if (target.kind === "total") {
    const at = row * width + aggregate;
    return result(column, page.rowTotals!, at, page.rowTotalsDigits?.[at]);
  }
  const at = row * keys + target.key;
  // No record holds the combination: nothing, not a missing result.
  if (page.present[at] === 0) return ABSENT;
  return result(column, page.cells, at * width + aggregate, page.digits?.[at * width + aggregate]);
}

function readResult(block: PivotPage["cells"], index: number, kind: AggregateColumns["kind"]) {
  const value = block.values[index]!;
  return kind === "category" && !Number.isNaN(value) ? block.labels![value]! : value;
}

/** A cell of a result, its digits written where the source gives them. */
function result(
  column: AggregateColumns,
  block: PivotPage["cells"],
  index: number,
  digits?: string | null,
): PivotCell {
  const { kind, write } = column;
  if (block.several?.[index]) return { state: "several", value: null, kind, text: column.several };
  const value = readResult(block, index, kind);
  return missingValue(kind, value)
    ? { state: "missing", value: null, kind, text: write(null), digits }
    : {
        state: "value",
        value,
        kind,
        text:
          digits == null || typeof value !== "number" ? write(value) : column.exact(digits, value),
        digits,
      };
}

/** The totals row's cells, by the targets of its columns, from what every window of the snapshot says. */
export function pivotTotalsRow(
  writers: PivotWriters,
  targets: ReadonlyMap<string, PivotTarget>,
  meta: PivotMeta,
): Pick<TotalsSource, "writer" | "read"> {
  const width = writers.aggregates.length;
  return {
    writer: ({ id }) => {
      const target = targets.get(id);
      if (!target || target.kind === "down") return null;
      const column = writers.aggregates[target.aggregate]!;
      return (value, digits) =>
        digits == null || typeof value !== "number"
          ? column.write(value)
          : column.exact(digits, value);
    },
    read: ({ id }) => {
      const target = targets.get(id);
      if (!target || target.kind === "down") return NO_TOTAL;
      const column = writers.aggregates[target.aggregate]!;
      const at = target.kind === "total" ? target.aggregate : target.key * width + target.aggregate;
      const block = target.kind === "total" ? meta.grandTotal : meta.columnTotals;
      if (!block) return NO_TOTAL;
      const digits = (target.kind === "total" ? meta.grandTotalDigits : meta.columnTotalsDigits)?.[
        at
      ];
      const { kind } = column;
      if (block.several?.[at]) return { state: "several", value: null, kind };
      const value = readResult(block, at, kind);
      return missingValue(kind, value)
        ? { state: "missing", value: null, kind, digits }
        : { state: "value", value, kind, digits };
    },
  };
}

/** A sort key of the query as a column's id: the column it sorts by, whether shown now or not. */
export function sortId(writers: PivotWriters, key: GridPivotSort): string {
  if ("field" in key) return downId(key.field);
  const alias = "total" in key ? key.total : key.aggregate;
  const column = writers.aggregates.find(({ as }) => as === alias)!;
  if ("total" in key) return totalId(column);
  return acrossId(writers, decodeGroupPath([key.across])[0]!, column);
}

/** What a column sorts the query by: its field, its key across's aggregate, or its aggregate's total. */
export function sortTarget(
  writers: PivotWriters,
  target: PivotTarget,
  across: GroupKey,
): GridPivotSort {
  if (target.kind === "down") return { field: writers.down[target.level]!.field };
  const { as } = writers.aggregates[target.aggregate]!;
  return target.kind === "total"
    ? { total: as }
    : { across: encodeGroupPath([across[target.key]!])[0]!, aggregate: as };
}
