import type { RowView } from "../data/row-view.ts";
import type { Schema, Table } from "../data/table.ts";
import type { AnyTooltipSpec, Frozen } from "../spec/spec.ts";
import { checkItemKey, frozen, type MARK, type MarkIdentity } from "./mark.ts";
import { type MarkRows, rowsOf } from "./rows.ts";
import { checkTooltip } from "./tooltip-fields.ts";

/** What marks along axes that read a table's rows are made of: the table, and which of its rows they read. */
export abstract class RowsMark<Spec extends MarkIdentity> {
  declare readonly [MARK]: true;
  readonly spec: Frozen<Spec>;
  readonly table: Table<Schema>;
  /** The view of `table` whose rows the mark draws, when it draws only some (see `rowsOf`). */
  readonly view: RowView | undefined;
  #rows: MarkRows | undefined;

  constructor(input: Spec, table: Table<Schema>, view?: RowView) {
    // A copy, which marks read: the caller may change what it passed.
    this.spec = frozen(input);
    this.table = table;
    this.view = view;
    const { type, tooltip, itemKey } = this.spec as Frozen<
      MarkIdentity & { tooltip?: AnyTooltipSpec; itemKey?: string }
    >;
    checkTooltip(table, tooltip, type);
    checkItemKey(table, itemKey, type);
  }

  /** Takes over what `last` read, for marks that keep what they work out (see `Mark.inherit`). */
  protected inheritRows(last: this): void {
    this.#rows = last.#rows;
  }

  /** What the mark reads of its table now (see marks/rows.ts). */
  rows(): MarkRows {
    this.#rows = rowsOf(this.view ?? this.table, this.#rows);
    return this.#rows;
  }
}
