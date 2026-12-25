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
  readonly hidden: boolean | undefined;
  readonly align: "start" | "center" | "end";
  readonly write: ResultWriter;
  readonly several: string;
}

/**
 * The column of `aggregate` under a heading titled `heading`, showing
 * `content`. A pivot's only aggregate goes without its title: the heading
 * is its columns' (`alone`).
 */
export function generatedColumn(
  { title, width, hidden }: AggregateColumn,
  heading: string,
  alone: boolean,
  content: Described["content"],
): Described {
  return { title: alone ? heading : `${heading}, ${title}`, content, width, hidden };
}

/** What a column of `aggregate` under `heading` shows: a key across's (`across`), or with null the total. */
export function generatedContent(
  { as, kind, title, align, write, several }: AggregateColumn,
  heading: ColumnHeading,
  across: { readonly value: string | number | null } | null,
  alone: boolean,
  text: ColumnContent["text"],
): Described["content"] {
  return {
    pivot: across
      ? {
          part: "cell",
          aggregate: as,
          across: Object.freeze({ value: across.value, label: heading.title }),
        }
      : { part: "total", aggregate: as },
    kind,
    title: alone ? heading.title : title,
    align,
    text,
    format: write,
    amount: write,
    key: write,
    several,
    aggregate: as,
    headings: alone ? [] : [heading],
  };
}

/** A pivot's columns as generated, and the layout of those that went, to give back. */
export class GeneratedColumns {
  /**
   * The layout of columns not generated now, by id, given back when they
   * are again, with the column each followed in an order the user chose
   * (null for none: it was first); the oldest are forgotten.
   */
  readonly gone = new Map<string, { layout: Layout; after?: string | null }>();
  /** The columns' ids in their own order as last generated: what tells an order the user chose. */
  order: readonly string[] = [];

  /**
   * The columns `described` (in their own order, by id), laid out as
   * `current` has them, or as `given` says (a layout to restore, of ids
   * generated now or before): new columns go where their order puts them.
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
    const placed = (given ?? current).map(columnId).filter((id) => described.has(id));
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
    remember(current, !follows(current.map(columnId), this.order));
    if (given) remember(given, true);
    for (const id of gone.keys()) {
      if (gone.size <= 64 + 2 * ids.length) break;
      gone.delete(id);
    }
    const contents = new Map<string, Described["content"]>();
    const order = arrange(ids, placed, (id) => gone.get(id)?.after);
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

/**
 * Ids in the order `placed` has them, with the others placed: a column that
 * was in an order the user chose (`after` gives the column it followed,
 * null when it was first) goes back after that column, or after the one
 * that one followed if it is gone too; others go just before the one after
 * them in `ids` (last when none is), so new keys go last, before the
 * totals. `ids` itself while `placed` keeps their order and nothing has a
 * place to go back to.
 */
function arrange(
  ids: readonly string[],
  placed: readonly string[],
  after: (id: string) => string | null | undefined,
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
  for (let k = ids.length - 1; k >= 0; k--) {
    const id = ids[k]!;
    if (known.has(id)) continue;
    // The one after it is placed already: placed, or added on the way here.
    order.splice(k === ids.length - 1 ? order.length : order.indexOf(ids[k + 1]!), 0, id);
    known.add(id);
  }
  return order;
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
