// What summaries following a store's selection keep (each row's item, rank
// trees, density grids: `Mark.selectionIndexes`), against their binding's
// budget. Summaries hand it to the row selection (`Mark.summaryBudget`),
// so that charts drawing none load none of it. Nothing is refused when a
// chart is made: once the followers load, they check the budget before
// keeping anything (`follows` in selection-followers.ts), and summaries
// past it count the selected rows by a pass, as they do until then.

import type { Table } from "../data/table.ts";
import type { TimeZone } from "../format/zone.ts";
import type { Weekday } from "../spec/spec.ts";
import type { Routes } from "./selection-followers.ts";
import { selectionFollowers } from "./summary-following.ts";

/** A mark reading a table, named as messages name it ("boxplot (mark 0)"). */
export interface Reading {
  readonly table: Table;
  readonly name: string;
  readonly mark: { selectionIndexes?(time: { zone: TimeZone; weekStart: Weekday }): number };
}

/** What the budget is of: the bound table, its budget, and the binding's path. */
export interface Budgeted {
  readonly table: Table;
  readonly budget: number | undefined;
  readonly at: string;
}

/**
 * A chart configuration, by what summaries keep under it: its time zone
 * and first day of the week, and whether it splits marks into facets.
 */
export interface Configured {
  readonly timeZone?: TimeZone | undefined;
  readonly weekStart?: Weekday | undefined;
  readonly facet?: object | undefined;
}

export interface SummaryBudget {
  /**
   * Admits the summaries of `config`'s charts, the readers of tables
   * `routes` reach bindings by, `named` naming tables as messages do. Gives
   * whether a model's summaries of a table follow its channel this frame:
   * as the followers say once they have loaded, within the budget; and
   * before, when summaries count by a pass and keep nothing, always.
   */
  admit<B extends Budgeted>(
    routes: Routes<B>,
    readers: readonly Reading[],
    named: (table: Table, otherwise: string) => string,
    config: Configured,
  ): (model: { readonly report: ((error: Error) => void) | undefined }, table: Table) => boolean;
}

export const SUMMARY_BUDGET: SummaryBudget = {
  admit(routes, readers, named, config) {
    const admitted = { routes, readers, named, config };
    return (model, table) => selectionFollowers()?.follows(admitted, model, table) ?? true;
  },
};

/**
 * Bytes counted rows keep for a membership's selection over `rows` rows of
 * `items` items, which budgets count: each row's item (4 B), and per item
 * the whole's rows and weight, the counts and compensated weight, and the
 * copy read (64 B).
 */
export function countedBytes(rows: number, items: number): number {
  return 4 * rows + 64 * items;
}
