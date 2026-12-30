import type { Table } from "../data/table.ts";
import { ItemViews } from "../model/item-views.ts";
import type { AnyTooltipSpec, Frozen } from "../spec/spec.ts";
import { checkItemKey, frozen, type MARK, type MarkIdentity } from "./mark.ts";
import { checkTooltip } from "./tooltip-fields.ts";

/** What marks laying out a table's rows themselves, rather than along axes, are made of. */
export abstract class TableLayoutMark<Spec extends MarkIdentity> {
  declare readonly [MARK]: true;
  get layout(): true {
    return true;
  }
  readonly views = ItemViews;
  readonly spec: Frozen<Spec>;
  readonly table: Table;

  constructor(input: Spec, table: Table) {
    // A copy, which marks read: the caller may change what it passed.
    this.spec = frozen(input);
    this.table = table;
    const { type, tooltip, itemKey } = this.spec as Frozen<
      MarkIdentity & { tooltip?: AnyTooltipSpec; itemKey?: string }
    >;
    checkTooltip(table, tooltip, type);
    checkItemKey(table, itemKey, type);
  }
}
