// What summaries highlighting a store's selection keep to follow its
// changes, as one chunk: histograms' and layout marks' counts by item
// (selected-counts.ts), box plots', boxen's, and violins' rank trees and
// grid weights (rank-trees.ts), the memberships' histories they read
// (model/membership-changes.ts), and the check of their binding's budget
// before they keep anything. It loads the first time a summary sees its
// selection change (summary-following.ts); until then, on a first frame (a
// mount, a static export), and past the budget, summaries count the
// selected rows by a pass, which draws the same.

import type { addCompensated } from "../data/compensated.ts";
import type { Table } from "../data/table.ts";
import type { budgetRefusal } from "../model/budgets.ts";
import type { ChartError } from "../spec/errors.ts";
import { useCompensated } from "./selected-counts.ts";
import type { Budgeted, Configured, Reading } from "./summary-budget.ts";

export { selectedSummary } from "./rank-trees.ts";
export { countedRows, partCounts, selectedCounts, wholeOf } from "./selected-counts.ts";
export { followWork } from "./selection-changes.ts";

/**
 * What the chunk is handed of the code first chunks hold, rather than
 * importing it: a bundler splitting code puts what a lazily loaded module
 * imports from modules a page loads first into one more first chunk.
 */
export interface FollowersKit {
  readonly addCompensated: typeof addCompensated;
  readonly budgetRefusal: typeof budgetRefusal;
}

let kit: FollowersKit;

/** Takes the kit, as the chunk loads. */
export function use(given: FollowersKit): void {
  kit = given;
  useCompensated(given.addCompensated);
}

/** A route through lineage to a bound table, which shares its binding's budget. */
export interface SharedRoute {
  /** The bytes its binding's routes keep, the membership with its transitions counted once. */
  required(): number;
}

/** A chart's routes from each table it draws to a binding (model/lineage-binding.ts' `Resolution`). */
export type Routes<B> = ReadonlyMap<
  Table,
  { readonly bound: B; readonly through: SharedRoute | undefined }
>;

/** A chart's summaries as admitted (summary-budget.ts' `admit`). */
export interface Admitted<B> {
  readonly routes: Routes<B>;
  readonly readers: readonly Reading[];
  readonly named: (table: Table, otherwise: string) => string;
  readonly config: Configured;
}

/** Each model's gate, with what it gates. */
const gates = new WeakMap<object, { admitted: object; gate: (table: Table) => boolean }>();

/**
 * Whether the summaries of a model, as admitted, follow the channel of
 * `table`'s binding this frame (see `followGate`), refusals going to the
 * model's report (the chart's `onError`).
 */
export function follows<B extends Budgeted>(
  admitted: Admitted<B>,
  model: { readonly report: ((error: Error) => void) | undefined },
  table: Table,
): boolean {
  let known = gates.get(model);
  if (known?.admitted !== admitted) {
    known = { admitted, gate: followGate(admitted, (error) => model.report?.(error)) };
    gates.set(model, known);
  }
  return known.gate(table);
}

/**
 * Whether a chart's summaries of a bound table follow its channel, asked
 * each frame they would: while what they would keep is within the
 * binding's budget, checked before they keep anything and again whenever
 * the table's version or what they would keep changes (a view showing
 * more rows, more bins). Past it they count its selected rows by a pass,
 * as before the followers loaded, and the refusal goes to `report` once
 * each time they pass it; within it again (the table shrank), they follow.
 */
function followGate<B extends Budgeted>(
  admitted: Admitted<B>,
  report: (error: ChartError) => void,
): (table: Table) => boolean {
  const checked = new Map<B, { version: number; bytes: number; refused: boolean }>();
  return (table) => {
    const bound = admitted.routes.get(table)?.bound;
    if (!bound) return true;
    const kept = keptOf(admitted, bound);
    const version = bound.table.version;
    const known = checked.get(bound);
    if (known?.version === version && known.bytes === kept.bytes) return !known.refused;
    const refusal = refusalOf(admitted, bound, kept);
    if (refusal && !known?.refused) report(refusal);
    checked.set(bound, { version, bytes: kept.bytes, refused: refusal !== null });
    return refusal === null;
  };
}

/**
 * What the summaries of a bound table would keep to follow its channel
 * (`Mark.selectionIndexes`), and the one keeping the most. A chart split
 * into facets keeps nothing: its panels' summaries count by a pass.
 */
function keptOf<B extends Budgeted>(
  { readers, config }: Admitted<B>,
  bound: B,
): { bytes: number; largest: string } {
  let [bytes, most, largest] = [0, 0, ""];
  if (config.facet) return { bytes, largest };
  const time = { zone: config.timeZone ?? "local", weekStart: config.weekStart ?? "mon" };
  for (const reader of readers) {
    if (reader.table !== bound.table) continue;
    const kept = reader.mark.selectionIndexes?.(time) ?? 0;
    bytes += kept;
    if (kept > most) [most, largest] = [kept, reader.name];
  }
  return { bytes, largest };
}

/**
 * The refusal of a binding whose table's summaries would keep `kept`, past
 * its budget with its membership and the membership's history (1.25 and
 * 0.5 B a row), or with what the binding's routes through lineage keep,
 * which count them; null within it.
 */
function refusalOf<B extends Budgeted>(
  { routes, named }: Admitted<B>,
  bound: B,
  { bytes, largest }: { bytes: number; largest: string },
): ChartError | null {
  if (bytes === 0) return null;
  const rows = bound.table.length;
  let shared = Math.max(64, rows + (rows >> 2)) + 4 * Math.max(16, rows >> 3);
  for (const route of routes.values())
    if (route.bound === bound && route.through) {
      shared = route.through.required();
      break;
    }
  const table = named(bound.table, "the bound table");
  return kit.budgetRefusal(
    { required: shared + bytes },
    bound.budget,
    {
      what: `${largest} of ${table} as its selection changes`,
      source: table,
      rows,
      at: bound.at,
      instead:
        "it counts the selected rows by a pass instead; give a larger budget to follow the changes, or accept the pass",
    },
    "render",
  );
}
