// A pivot's generated columns, local (pivot.ts) or remote (remote-pivot.ts):
// what an aggregate's column shows under its heading, and where columns go.
// Columns are named by ids, which their layout (order, widths, pins, hidden
// columns) is kept by, so keys coming and going never take another column's
// width or place, and a column that goes and comes back gets its layout back.

import type { Column } from "./base.ts";
import type { CellFieldKind } from "./cells.ts";
import {
  type ColumnContent,
  type ColumnHeading,
  checkPlace,
  columnId,
  type GridColumn,
  type ResultWriter,
} from "./columns.ts";

/**
 * What a generated column shows, shared by local and remote pivots.
 * `aggregate` is its name in the pivot (`as`), `value` the raw key and
 * `label` the text that heads its columns. The column id is opaque.
 */
export type PivotColumnDescription =
  | { readonly part: "down"; readonly field: string }
  | {
      readonly part: "cell";
      readonly across: { readonly value: string | number | null; readonly label: string };
      readonly aggregate: string;
    }
  | { readonly part: "total"; readonly aggregate: string };

/** A pivot grid column, shown or hidden. */
export type PivotGridColumn = Layout & {
  readonly id: string;
  /** Equal to id, as required by grid column layouts. For a field down, read pivot.field. */
  readonly field: string;
  readonly title: string;
  readonly pivot: PivotColumnDescription;
};

/** What a column's layout says: the model's record of it, apart from what it shows. */
export type Layout = Pick<GridColumn, "width" | "pin" | "hidden">;

/** A generated column: its full title (for menus and announcements), what it shows, and its width. */
export interface Described {
  readonly title: string;
  readonly content: ColumnContent & { readonly pivot: PivotColumnDescription };
  readonly width: number | undefined;
  readonly hidden?: boolean | undefined;
}

/** An aggregate as its generated columns show it, whichever key across they are of. */
export interface AggregateColumn {
  /** Its name in the pivot. */
  readonly as: string;
  readonly kind: CellFieldKind;
  readonly title: string;
  readonly width: number | undefined;
  /** Computed without being shown (see `PivotColumnOptions.hidden`). */
  readonly hidden: boolean | undefined;
  readonly align: "start" | "center" | "end";
  readonly write: ResultWriter;
  readonly several: string;
}

/**
 * Whether each key's heading spans its aggregates' columns: where the pivot
 * shows several. One it hides does not count, so a pivot of a measure and
 * a hidden count has the header of the measure alone.
 */
export function headingsSpan(aggregates: readonly AggregateColumn[]): boolean {
  return aggregates.filter(({ hidden }) => !hidden).length > 1;
}

/**
 * The full title of the column of `aggregate` under `heading`: with the
 * aggregate's after it where headings span aggregates (`spans`, see
 * `headingsSpan`), and on one the pivot hides; else the heading alone.
 */
export function generatedTitle(
  { title, hidden }: AggregateColumn,
  heading: string,
  spans: boolean,
): string {
  return spans || hidden ? `${heading}, ${title}` : heading;
}

/**
 * The column of `aggregate` under a heading titled `heading`, showing
 * `content`. Where headings do not span aggregates (`spans`), the heading
 * is its columns' own title.
 */
export function generatedColumn(
  aggregate: AggregateColumn,
  heading: string,
  spans: boolean,
  content: Described["content"],
): Described {
  const { width, hidden } = aggregate;
  return { title: generatedTitle(aggregate, heading, spans), content, width, hidden };
}

/** What a column of `aggregate` under `heading` shows: a key across's (`across`), or with null the total. */
export function generatedContent(
  aggregate: AggregateColumn,
  heading: ColumnHeading,
  across: { readonly value: string | number | null } | null,
  spans: boolean,
  text: ColumnContent["text"],
): Described["content"] {
  const { as, kind, title, align, write, several, hidden } = aggregate;
  return {
    pivot: across
      ? {
          part: "cell",
          aggregate: as,
          across: Object.freeze({ value: across.value, label: heading.title }),
        }
      : { part: "total", aggregate: as },
    kind,
    title: spans ? title : generatedTitle(aggregate, heading.title, spans),
    align,
    text,
    format: write,
    amount: write,
    key: write,
    several,
    aggregate: as,
    unlisted: hidden,
    headings: spans ? [heading] : [],
  };
}

/** A pivot's columns as generated, and the layout of those that went, to give back. */
export class GeneratedColumns {
  /**
   * The layout of columns not generated now, by id, given back when they
   * are again, with the column each followed in an order the user chose
   * (null for none: it was first); the oldest are forgotten, but for
   * those of `given`.
   */
  readonly gone = new Map<string, { layout: Layout; after?: string | null }>();
  /** The columns' ids in their own order as last generated: what tells an order the user chose. */
  order: readonly string[] = [];
  /**
   * The columns the last layout given names, in their order, as the user has
   * moved them since. They are never forgotten: a layout saved and restored
   * before a remote pivot's first answer names columns of every key across,
   * where only those down are generated. And they keep that order among
   * themselves, whichever of them come and go. Replaced whole, so copies
   * share it.
   */
  given: ReadonlySet<string> = new Set();

  /**
   * The columns `described` (in their own order, by id), laid out as
   * `current` has them, or as `given` says (a layout to restore, of ids
   * generated now or before): new columns go where their order puts them.
   * Columns still in the order they were generated in take the new one.
   */
  place(
    described: ReadonlyMap<string, Described>,
    current: readonly Column[],
    given: readonly GridColumn[] | null,
  ): { columns: PivotGridColumn[]; contents: Map<string, Described["content"]> } {
    // Layouts by id: the columns', then those given (to restore).
    const layouts = new Map<string, Layout>();
    for (const column of current) layouts.set(column.id, layoutOf(column));
    const named = new Set<string>();
    for (const column of given ?? []) {
      const id = columnId(column);
      if (named.has(id)) throw new Error(`Two grid columns have the id "${id}"`);
      named.add(id);
      checkLayout(id, column);
      layouts.set(id, layoutOf(column));
    }
    const ids = [...described.keys()];
    const here = current.map(columnId);
    const moved = !follows(here, this.order);
    const placed = (given ? [...named] : moved ? here : ids).filter(
      (id) => layouts.has(id) && described.has(id),
    );
    // Columns going keep their layout, and where they were in an order the
    // user chose: the current one once the user moved columns, or one given.
    const gone = this.gone;
    const remember = (columns: readonly GridColumn[], ordered: boolean) => {
      let previous: string | null = null;
      for (const column of columns) {
        const id = columnId(column);
        if (!described.has(id)) {
          gone.delete(id);
          gone.set(id, { layout: layouts.get(id)!, ...(ordered && { after: previous }) });
        }
        previous = id;
      }
    };
    remember(current, moved);
    if (given) {
      remember(given, true);
      this.given = named;
    } else this.given = movedAs(this.given, here);
    for (const id of gone.keys()) {
      if (gone.size <= 64 + this.given.size + 2 * ids.length) break;
      if (!this.given.has(id)) gone.delete(id);
    }
    const contents = new Map<string, Described["content"]>();
    let order = arrange(
      ids,
      placed,
      (id) => gone.get(id)?.after,
      (id) => partOf(described.get(id)!),
    );
    // Those of the layout given, in its order, in the places they hold among the others.
    const kept = [...this.given].filter((id) => described.has(id));
    if (kept.length > 1) order = order.map((id) => (this.given.has(id) ? kept.shift()! : id));
    this.order = ids;
    const columns = order.map((id): PivotGridColumn => {
      const { title, content, width, hidden } = described.get(id)!;
      contents.set(id, content);
      const layout = layouts.get(id) ?? gone.get(id)?.layout ?? (hidden ? { hidden } : {});
      gone.delete(id);
      return {
        field: id,
        pivot: Object.freeze(content.pivot),
        id,
        title,
        ...(width !== undefined && { width }),
        ...layout,
      };
    });
    return { columns, contents };
  }
}

/**
 * A copy of generated columns, to place columns with as they would,
 * leaving them as they are. Apart from the class, so that grids that
 * never copy them do not carry it.
 */
export function copyColumns(from: GeneratedColumns): GeneratedColumns {
  const copy = new GeneratedColumns();
  for (const [id, gone] of from.gone) copy.gone.set(id, gone);
  copy.order = from.order;
  copy.given = from.given;
  return copy;
}

/** Throws unless a column's layout can be taken. */
export function checkLayout(id: string, { width, pin, hidden }: Layout) {
  if (hidden !== undefined && typeof hidden !== "boolean")
    throw new TypeError(
      `Column "${id}".hidden: expected true or false; received ${String(hidden)}`,
    );
  checkPlace(id, pin, width);
}

/** The part of the pivot a column is of: its key across, the totals, or the fields down. */
function partOf({ content: { pivot } }: Described): string {
  return pivot.part === "cell" ? typeof pivot.across.value + pivot.across.value : pivot.part;
}

/**
 * Ids in the order `placed` has them, with the others placed: a column that
 * was in an order the user chose (`after` gives the column it followed,
 * null when it was first) goes back after that column, or after the one
 * that one followed if it is gone too. Others go beside the columns of
 * their part of the pivot (`part`: a key's other aggregates), after the
 * nearest before them in `ids`; the first of a part goes before the whole
 * part after it (last when none is), so new keys go last, before the
 * totals. `ids` itself while `placed` keeps their order and nothing has a
 * place to go back to.
 */
function arrange(
  ids: readonly string[],
  placed: readonly string[],
  after: (id: string) => string | null | undefined,
  part: (id: string) => string,
): string[] {
  const known = new Set(placed);
  const returning = ids.filter((id) => !known.has(id) && after(id) !== undefined);
  if (returning.length === 0 && follows(placed, ids)) return [...ids];
  const order = [...placed];
  for (const id of returning) {
    // Through the columns it followed that are gone too, to one that is here.
    let before = after(id);
    const passed = new Set<string>();
    while (typeof before === "string" && !known.has(before) && !passed.has(before)) {
      passed.add(before);
      before = after(before);
    }
    if (before === null) order.unshift(id);
    else if (typeof before === "string" && known.has(before))
      order.splice(order.indexOf(before) + 1, 0, id);
    // Nothing it followed is known: it goes where new columns do.
    else continue;
    known.add(id);
  }
  const parts = ids.map(part);
  for (let k = ids.length - 1; k >= 0; k--) {
    const id = ids[k]!;
    if (known.has(id)) continue;
    let near = k - 1;
    while (parts[near] === parts[k] && !known.has(ids[near]!)) near--;
    // The part after it is placed already: placed, or added on the way here.
    const at =
      parts[near] === parts[k]
        ? order.indexOf(ids[near]!) + 1
        : order.findIndex((other) => part(other) === parts[k + 1]);
    order.splice(at < 0 ? order.length : at, 0, id);
    known.add(id);
  }
  return order;
}

/**
 * `given` in the order the user has since moved its columns to: those there
 * are as `current` has them, each absent one after the column it followed.
 * The same set while they are in its order.
 */
function movedAs(given: ReadonlySet<string>, current: readonly string[]): ReadonlySet<string> {
  const order = current.filter((id) => given.has(id));
  if (given.size < 2 || follows(order, [...given])) return given;
  const here = new Set(order);
  let previous: string | null = null;
  for (const id of given) {
    if (!here.has(id)) order.splice(previous === null ? 0 : order.indexOf(previous) + 1, 0, id);
    previous = id;
  }
  return new Set(order);
}

/** Whether the ids of `order` that `reference` has come in its order. */
function follows(order: readonly string[], reference: readonly string[]): boolean {
  const [inOrder, inReference] = [new Set(order), new Set(reference)];
  const kept = reference.filter((id) => inOrder.has(id));
  const shared = order.filter((id) => inReference.has(id));
  return kept.length === shared.length && kept.every((id, i) => id === shared[i]);
}

/** A column's layout, without what it shows. */
function layoutOf({ width, pin, hidden }: GridColumn): Layout {
  return {
    ...(width !== undefined && { width }),
    ...(pin !== undefined && { pin }),
    ...(hidden !== undefined && { hidden }),
  };
}
