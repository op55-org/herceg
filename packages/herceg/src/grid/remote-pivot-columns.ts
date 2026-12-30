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
import { SEVERAL } from "../fields/display.ts";
import { columnDisplay } from "../fields/grid.ts";
import { missingValue } from "../fields/values.ts";
import type { FormatSpec } from "../spec/guides.ts";
import { type TotalsSource, totalLabel } from "./base.ts";
import {
  type AggregateColumn,
  checkLayout,
  type Described,
  generatedColumn,
  generatedContent,
  generatedTitle,
  headingsSpan,
} from "./column-order.ts";
import {
  type CellValue,
  clocked,
  describeColumn,
  EMPTY_CELL,
  type FormatSettings,
  type GridColumn,
  type ResultWriter,
  valueFormatter,
} from "./columns.ts";
import { digitsWriter, remoteResultWriter, writingDigits } from "./digits.ts";
import { decodeKey, encodeKey, groupingId, groupLevels, type Key } from "./group-keys.ts";
import { type KeyWriter, keyWriter } from "./group-labels.ts";
import { aggregateClock, declaredAggregate, levelClock } from "./named-aggregates.ts";
import type { PivotColumnOptions, PivotRowColumnOptions } from "./pivot.ts";
import { pivotTotals } from "./pivot-query.ts";
import {
  digitsAt,
  type PivotCells,
  type PivotHeads,
  type PivotMeta,
  type Results,
} from "./pivot-source.ts";
import {
  aggregateAs,
  aggregateKind,
  type GridAggregate,
  type GridPivotQuery,
  type GridPivotSort,
  type GridSchema,
  schemaFields,
} from "./query.ts";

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

/** An aggregate's columns. */
interface AggregateColumns extends AggregateColumn {
  /** What names the aggregate in ids: its operation and field, or the source's name for it, and its name in the query. */
  readonly identity: readonly (string | null)[];
  /** The clock of its results, where they are times (see `Table.clock`). */
  readonly clock: string | undefined;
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
    readonly clock: string | undefined;
  }[];
  /** The grouping across, as ids name it: another unit, zone, or bin is another column. */
  readonly grouping: string;
  /** A key across as it heads its columns. */
  readonly heading: KeyWriter;
  readonly aggregates: readonly AggregateColumns[];
  /** The place among them of the first count of records (a count without a field), read beside every result; -1 without one. */
  readonly records: number;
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
    const column = { field, title, align, format, noTotalName } as GridColumn;
    const content = describeColumn(schemaFields(schema), column, settings, at);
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
      clock: levelClock(level, schema),
    };
  });
  const aggregates = pivot.aggregate.map((aggregate): AggregateColumns => {
    const as = aggregateAs(aggregate);
    const own = presentation.aggregates[as] ?? {};
    checkLayout(as, own);
    const write = aggregateWriter(aggregate, own.format, schema, settings);
    return {
      as,
      identity:
        aggregate.op === undefined
          ? ["aggregate", aggregate.aggregate, as]
          : [aggregate.op, aggregate.field ?? null, as],
      kind: aggregateKind(aggregate, schema),
      clock: aggregateClock(aggregate, schema),
      several: write.several ?? settings.messages.several ?? SEVERAL,
      // A named aggregate is titled as a field is: by its display's label.
      title:
        own.title ??
        (aggregate.op === undefined
          ? declaredAggregate(schema, aggregate.aggregate).display?.label || as
          : as),
      width: own.width,
      hidden: own.hidden,
      align: own.align ?? "end",
      write,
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
    records: pivot.aggregate.findIndex(({ op, field }) => op === "count" && field === undefined),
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
 * What writes an aggregate's results, and their exact digits: in its own
 * `format` where given (checked against its kind), through the
 * display of the field it reads where it keeps that field's kind (a sum,
 * mean, minimum, or maximum), else through the display of its name; a
 * named one through the display its source declares.
 */
function aggregateWriter(
  aggregate: GridAggregate,
  format: FormatSpec | undefined,
  schema: GridSchema,
  settings: FormatSettings,
): ResultWriter {
  const as = aggregateAs(aggregate);
  const kind = aggregateKind(aggregate, schema);
  const at = `${settings.surface} aggregates${keyPath(as)}.format`;
  if (aggregate.field !== undefined) settings = clocked(settings, undefined, aggregate.field);
  const plain = valueFormatter(kind, settings, format, at, as);
  if (aggregate.op === undefined)
    return remoteResultWriter(null, aggregate, schema, settings, format, plain);
  if (!settings.fields) return writingDigits(plain, () => digitsWriter(format, settings.locale));
  const { op, field } = aggregate;
  const keeps = field !== undefined && op !== "count" && schema.fields[field] === kind;
  const display = columnDisplay(
    settings.fields,
    { field: keeps ? field : as, format },
    kind,
    settings.source,
    settings,
  );
  return writingDigits(display.amount as ResultWriter, () =>
    digitsWriter(display.written, settings.locale),
  );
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
  const spans = headingsSpan(writers.aggregates);
  meta?.across.forEach((value, key) => {
    // Headings by the key, not its text: two keys written alike head their own columns.
    const heading = { id: JSON.stringify([encodeKey(value)]), title: writers.heading(value) };
    writers.aggregates.forEach((column, aggregate) => {
      const id = acrossId(writers, value, column);
      const content = generatedContent(column, heading, { value }, spans, UNREAD);
      described.set(id, generatedColumn(column, heading.title, spans, content));
      targets.set(id, { kind: "across", key, aggregate });
    });
  });
  if (writers.totals.columns) {
    const heading = { id: "total", title: totalLabel(writers.settings, true) };
    writers.aggregates.forEach((column, aggregate) => {
      const id = totalId(column);
      const content = generatedContent(column, heading, null, spans, UNREAD);
      described.set(id, generatedColumn(column, heading.title, spans, content));
      targets.set(id, { kind: "total", aggregate });
    });
  }
  return { described, targets };
}

/**
 * A field's column id down: its name, or where that could be taken for a
 * generated id (it starts with "["), the name in a list of its own.
 */
function downId(field: string): string {
  return field.startsWith("[") ? JSON.stringify(["by", field]) : field;
}

function acrossId(writers: PivotWriters, key: string | number | null, column: AggregateColumns) {
  return JSON.stringify(["across", writers.grouping, encodeKey(key), ...column.identity]);
}

function totalId(column: AggregateColumns): string {
  return JSON.stringify(["total", ...column.identity]);
}

/** A read cell: what it holds, and its text. */
export type PivotCell = CellValue & { readonly text: string };

/** The clock of the times `target`'s cells hold (see `Table.clock`). */
export function clockOf(
  { down, aggregates }: PivotWriters,
  target: PivotTarget | undefined,
): string | undefined {
  return (
    target && (target.kind === "down" ? down[target.level] : aggregates[target.aggregate])!.clock
  );
}

const ABSENT: PivotCell = { state: "absent", value: undefined, kind: null, records: 0, text: "" };

/** What `target`'s cell holds in row `row` of a window of `heads`; `cells` are of its key's block, for a cell under a key. */
export function pivotCell(
  writers: PivotWriters,
  target: PivotTarget,
  heads: PivotHeads,
  cells: PivotCells | null,
  row: number,
): PivotCell {
  if (target.kind === "down") {
    const value = heads.keys[row]![target.level]!;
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
  let at = row;
  let block = heads.rowTotals!;
  if (target.kind === "across") {
    const { acrossOffset, acrossLength, present, results } = cells!;
    at = row * acrossLength + target.key - acrossOffset;
    // No record holds the combination: nothing, not a missing result.
    if (present[at] === 0) return ABSENT;
    block = results;
  }
  const start = at * width;
  const { kind, write } = column;
  const value = result(kind, block, start + aggregate);
  const records = recordsAt(writers, block, start);
  if (value === undefined)
    return { state: "several", value: null, kind, text: column.several, records };
  // Its exact digits where the source gives them.
  const digits = digitsAt(block, start + aggregate);
  return { state: stateOf(value), value, kind, text: write(value, digits), digits, records };
}

/** The result at `index` of a packed block: its value, null where it is missing, or undefined for several values. */
function result(
  kind: AggregateColumns["kind"],
  { values, labels, several }: Results,
  index: number,
): number | string | null | undefined {
  if (several?.[index]) return undefined;
  const code = values[index]!;
  const value = kind === "category" && !Number.isNaN(code) ? labels![code]! : code;
  return missingValue(kind, value) ? null : value;
}

/** How many records the results of the vector at `start` are of, where the query counts them. */
function recordsAt({ records }: PivotWriters, { values }: Results, start: number) {
  return records < 0 ? undefined : values[start + records]!;
}

const stateOf = (value: number | string | null) => (value === null ? "missing" : "value");

/**
 * The totals row's cells, by the targets of its columns: the grand total,
 * which every window of the snapshot says, and each key's, among the
 * totals of its block of `size` keys, by the block's place (`totalsAt`).
 */
export function pivotTotalsRow(
  writers: PivotWriters,
  targets: ReadonlyMap<string, PivotTarget>,
  meta: PivotMeta,
  size: number,
  totalsAt: (place: number) => Results | null | undefined,
): Pick<TotalsSource, "writer" | "read" | "clock"> {
  const width = writers.aggregates.length;
  return {
    writer: ({ id }) => {
      const target = targets.get(id);
      return !target || target.kind === "down" ? null : writers.aggregates[target.aggregate]!.write;
    },
    clock: ({ id }) => clockOf(writers, targets.get(id)),
    read: ({ id }) => {
      const target = targets.get(id);
      if (!target || target.kind === "down") return EMPTY_CELL;
      const { aggregate } = target;
      const { kind } = writers.aggregates[aggregate]!;
      let block: Results | null | undefined = meta.grandTotal;
      let start = 0;
      if (target.kind === "across") {
        block = totalsAt(Math.floor(target.key / size));
        start = (target.key % size) * width;
      }
      if (!block) return EMPTY_CELL;
      const value = result(kind, block, start + aggregate);
      const records = recordsAt(writers, block, start);
      if (value === undefined) return { state: "several", value: null, kind, records };
      const digits = digitsAt(block, start + aggregate);
      return { state: stateOf(value), value, kind, digits, records };
    },
  };
}

/** A sort key of the query as a column's id: the column it sorts by, whether shown now or not. */
export function sortId(writers: PivotWriters, key: GridPivotSort): string {
  if ("field" in key) return downId(key.field);
  const column = sortedAggregate(writers, key);
  if ("total" in key) return totalId(column);
  return acrossId(writers, decodeKey(key.across) as Key, column);
}

/** A sort key of the query by an aggregate: under a key across, or its total. */
type AggregateSort = Exclude<GridPivotSort, { readonly field: string }>;

/** The full title of the column a sort key names, which need not be generated. */
export function sortTitle(writers: PivotWriters, key: AggregateSort): string {
  const heading =
    "total" in key
      ? totalLabel(writers.settings, true)
      : writers.heading(decodeKey(key.across) as Key);
  return generatedTitle(sortedAggregate(writers, key), heading, headingsSpan(writers.aggregates));
}

/** The aggregate of the column a sort key names. */
function sortedAggregate({ aggregates }: PivotWriters, key: AggregateSort): AggregateColumns {
  const alias = "total" in key ? key.total : key.aggregate;
  return aggregates.find(({ as }) => as === alias)!;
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
    : { across: encodeKey(across[target.key]!), aggregate: as };
}
