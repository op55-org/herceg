// A row selection binding's budget: the bytes of indexes it may keep to
// highlight its channel, beside its tables' own data. What routes through
// lineage keep (coverage.ts' `lineageCost`) and what summaries keep to
// follow the channel's changes (rank trees, each row's bin or item:
// `Mark.selectionIndexes`) are counted before they are made, and a binding
// past its budget is refused rather than growing without a word.

import { ChartError } from "../spec/errors.ts";

/** A binding's budget by default: bytes per row of the bound table. */
export const BUDGET_PER_ROW = 16;

/** The least a binding's budget is by default, which what any index keeps at least (64 B) fits. */
export const BUDGET_FLOOR = 64 * 1024;

/** MiB, to a tenth, as budgets are told. */
function mebibytes(bytes: number): string {
  return `${(bytes / 2 ** 20).toFixed(1)} MiB`;
}

/**
 * The refusal of a binding whose indexes need more than its budget (bytes;
 * `BUDGET_PER_ROW` a row of the bound table by default, at least
 * `BUDGET_FLOOR`), or null within it. `what` says what is highlighted, as
 * messages name it (a table, quoted when named, or a mark of the bound
 * table, and the bound table it comes from through lineage); `source`
 * names the bound table, of `rows` rows; `instead` says what to do (give
 * a larger budget, by default). `at` is the binding's path, and `fixed`
 * says no option gives it another budget (a grid's). A refusal of growth
 * after the chart was made is met in `phase` "render".
 */
export function budgetRefusal(
  cost: { readonly required: number },
  budget: number | undefined,
  names: {
    what: string;
    source: string;
    rows: number;
    instead?: string;
    at?: string;
    fixed?: boolean;
  },
  phase?: "render",
): ChartError | null {
  const allowed = budget ?? Math.max(BUDGET_FLOOR, BUDGET_PER_ROW * names.rows);
  if (cost.required <= allowed) return null;
  const { what, source, fixed, instead = "give a larger budget", at = "rowSelection" } = names;
  const why = budget === undefined ? `${BUDGET_PER_ROW} bytes a row of ${source}` : "its budget";
  return new ChartError({
    code: "unsupported",
    path: fixed ? at : `${at}.budget`,
    message: `${fixed ? at : `${at} budget`}: highlighting ${what} needs ${mebibytes(cost.required)} of indexes, past ${mebibytes(allowed)} (${why}); ${instead}`,
    ...(phase && { phase }),
  });
}
