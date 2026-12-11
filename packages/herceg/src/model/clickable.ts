// What a chart's `interaction.clickable` declares: the items a click
// listener of the application's acts on, which the pointer cursor shows and
// the keyboard announces. The interaction controller compiles it with the
// chart's options; it changes nothing a click does. A rule's `where` needs
// the expression compiler, which the controller loads only for such rules.

import type { Compiled, compileExpression, Expression } from "../data/expression.ts";
import type { Table } from "../data/table.ts";
import type { ChartMark, isPair, seriesKey } from "../marks/mark.ts";
import type { ChartError } from "../spec/errors.ts";
import { ITEM_PART, isItemPart } from "../spec/item-part.ts";
import type { ItemTarget } from "./items.ts";
import type { InteractionConfig } from "./model.ts";

/**
 * The one row of `table` an item picked stands for: its own, or the one an
 * item summing rows stands for (a slice of one row); undefined for none.
 */
export type RowOf = (table: Table) => number | undefined;

/**
 * Whether a click on the item picked acts, as `interaction.clickable` says;
 * throws what a function given as it throws.
 */
export type Clickable = (target: ItemTarget, row: RowOf) => boolean;

/**
 * The chart's code compiling rules reads, lent by the chart (see
 * `InteractionKit`): a lazy module importing what a chart's first bundle
 * holds would split that out into a chunk of its own.
 */
export interface ClickableKit {
  ChartError: typeof ChartError;
  seriesKey: typeof seriesKey;
  isPair: typeof isPair;
}

/**
 * What is wrong with a rule's `table` beside its `where`, for a mark that
 * is a network (`network`) with a nodes table (`nodes`) or not; undefined
 * where nothing is. Spec validation says it as charts do.
 */
export function tableProblem(
  rule: { readonly where?: unknown; readonly table?: unknown },
  network: boolean,
  nodes: boolean,
): string | undefined {
  if (!network)
    return rule.table === undefined
      ? undefined
      : "only a network's rules say which table where reads; drop table";
  if (rule.where === undefined)
    return rule.table === undefined
      ? undefined
      : "says what where reads; give where, or drop table";
  if (rule.table === undefined)
    return 'a network\'s where reads its nodes or its links; give table "nodes" or "links"';
  if (rule.table === "nodes" && !nodes)
    return 'the network has no nodes table; give the mark nodes, or read "links"';
  return undefined;
}

/** The expression compiler, which rules reading rows (`where`) need. */
export type Compile = typeof compileExpression;

/** Whether `clickable` has a rule reading rows, which needs the expression compiler. */
export function readsRows(clickable: InteractionConfig["clickable"]): boolean {
  return (
    Array.isArray(clickable) &&
    clickable.some((rule) => (rule as { where?: unknown } | null)?.where !== undefined)
  );
}

/** A rule's `where` before the expression compiler has loaded: no row holds it yet. */
const UNCOMPILED = { holds: () => false };

/** A rule compiled: the keys it names, and its condition on the table it reads. */
interface Rule {
  readonly mark: string;
  readonly item: string | undefined;
  readonly series: string | undefined;
  readonly where: Pick<Condition, "holds"> | undefined;
  /** A network's rule: whether it declares its nodes or its links (`table`). */
  readonly nodes: boolean | undefined;
}

/**
 * A rule's `where` on its table, compiled again as the table changes: a
 * compiled expression reads the columns the table had then.
 */
class Condition {
  readonly #table: Table;
  readonly #expression: Expression;
  readonly #compile: Compile;
  #version: number;
  #at: Compiled["at"] | undefined;

  constructor(table: Table, expression: Expression, compile: Compile, compiled: Compiled) {
    this.#table = table;
    this.#expression = expression;
    this.#compile = compile;
    this.#version = table.version;
    this.#at = compiled.at;
  }

  holds(row: RowOf): boolean {
    const table = this.#table;
    const position = row(table);
    if (position === undefined) return false;
    if (table.version !== this.#version) {
      this.#version = table.version;
      try {
        this.#at = this.#compile(this.#expression, table).at;
      } catch {
        // A field gone since: no row holds it.
        this.#at = undefined;
      }
    }
    return !!this.#at?.(position);
  }
}

/**
 * `clickable` compiled against the chart's marks; undefined where it
 * declares nothing (absent, or false). Throws a ChartError at the rule's
 * path for what it refuses: a mark of no such id, an item's part or a
 * series it cannot name, a `where` that reads fields its table has not or
 * gives no condition (checked once `compile` is given; until then no row
 * holds it), or a `table` the mark has not.
 */
export function clickableOf(
  clickable: InteractionConfig["clickable"],
  marks: readonly ChartMark[],
  kit: ClickableKit,
  compile?: Compile,
): Clickable | undefined {
  const path = "interaction.clickable";
  if (clickable === undefined || clickable === false) return undefined;
  if (clickable === true) return () => true;
  if (typeof clickable === "function") return (target) => !!clickable(target);
  const refused = refusal(kit);
  if (!Array.isArray(clickable))
    throw refused(
      path,
      `expected true, false, a list of rules { mark, item, series, where }, or a function; received ${shown(clickable)}`,
    );
  // No rules declare nothing, as false does.
  if (clickable.length === 0) return undefined;
  const rules = clickable.map((rule, i) =>
    compileRule(rule, `${path}[${i}]`, marks, kit, refused, compile),
  );
  return (target, row) =>
    rules.some(
      ({ mark, item, series, where, nodes }) =>
        target.markId === mark &&
        (item === undefined || target.item === item) &&
        (series === undefined || target.series === series) &&
        (nodes === undefined || isNode(target.item) === nodes) &&
        (!where || where.holds(row)),
    );
}

function compileRule(
  rule: unknown,
  path: string,
  marks: readonly ChartMark[],
  kit: ClickableKit,
  refused: Refused,
  compile: Compile | undefined,
): Rule {
  if (typeof rule !== "object" || rule === null || Array.isArray(rule))
    throw refused(path, `expected a rule { mark, item, series, where }; received ${shown(rule)}`);
  const { mark: id, item, series, where, table } = rule as Record<string, unknown>;
  const mark = typeof id === "string" ? marks.find(({ spec }) => spec.id === id) : undefined;
  if (!mark)
    throw refused(
      `${path}.mark`,
      `no mark has id ${shown(id)}; give the id of one of the marks`,
      "unknown-reference",
    );
  if (item !== undefined && !(Array.isArray(item) && item.every(isItemPart)))
    throw refused(
      `${path}.item`,
      `expected a list of parts, each ${ITEM_PART}; received ${shown(item)}`,
    );
  if (series !== undefined && series !== null && typeof series !== "string" && !kit.isPair(series))
    throw refused(
      `${path}.series`,
      `expected a string, null, or a pair { field, value }; received ${shown(series)}`,
    );
  if (table !== undefined && table !== "nodes" && table !== "links")
    throw refused(`${path}.table`, `expected "nodes" or "links"; received ${shown(table)}`);
  const nodes = (mark as { nodes?: Table }).nodes;
  const network = mark.spec.type === "graph";
  const problem = tableProblem({ where, table }, network, !!nodes);
  if (problem) throw refused(`${path}.table`, problem);
  return {
    mark: id as string,
    // A network whose nodes and links are rows of one table holds both in it.
    nodes: table === undefined ? undefined : table === "nodes",
    item: item === undefined ? undefined : JSON.stringify([id, ...(item as unknown[])]),
    series:
      series === undefined
        ? undefined
        : kit.seriesKey(id as string, series as Parameters<typeof seriesKey>[1]),
    where:
      where === undefined
        ? undefined
        : condition(
            where,
            `${path}.where`,
            (table === "nodes" ? nodes : mark.table) as Table | undefined,
            id as string,
            refused,
            compile,
          ),
  };
}

/** Whether a network's item, keyed `key`, is a node (`[mark, name]`) rather than a link. */
function isNode(key: string): boolean {
  return (JSON.parse(key) as unknown[]).length === 2;
}

/** `where` on `table` (the rule's mark's, `id`), checked and compiled. */
function condition(
  where: unknown,
  path: string,
  table: Table | undefined,
  id: string,
  refused: Refused,
  compile: Compile | undefined,
): Pick<Condition, "holds"> {
  if (!table) throw refused(path, `mark ${JSON.stringify(id)} draws no table's rows; drop where`);
  if (!compile) return UNCOMPILED;
  // One built with `col` is its JSON form.
  const toJSON = (where as { toJSON?: () => Expression } | null)?.toJSON;
  const expression = typeof toJSON === "function" ? toJSON.call(where) : (where as Expression);
  let compiled: Compiled;
  try {
    compiled = compile(expression, table);
  } catch (error) {
    const message = (error as Error).message.replace(/^expression: /, "");
    throw refused(
      path,
      message,
      message.startsWith("no field") ? "unknown-field" : "invalid-option",
    );
  }
  if (compiled.type !== "boolean")
    throw refused(
      path,
      `gives a ${compiled.type}, not a condition; compare it, such as col("open").eq(1)`,
    );
  return new Condition(table, expression, compile, compiled);
}

type Refused = (
  path: string,
  problem: string,
  code?: "invalid-option" | "unknown-field" | "unknown-reference",
) => ChartError;

/** A refusal at `path`: a ChartError whose message starts with it. */
function refusal({ ChartError }: ClickableKit): Refused {
  return (path, problem, code = "invalid-option") =>
    new ChartError({ code, path, message: `${path}: ${problem}` });
}

function shown(value: unknown): string {
  if (typeof value === "function") return "a function";
  if (Array.isArray(value)) return "an array";
  return value !== null && typeof value === "object"
    ? "an object"
    : (JSON.stringify(value) ?? String(value));
}
