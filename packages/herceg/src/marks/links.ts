// What networks and Sankey diagrams, marks of nodes joined by links, share:
// what their tooltips write of links, which may be several rows, and of
// nodes, which sum their links and have a tooltip and measures of their own
// (`nodeTooltip`); and the rows no link is made of.

import type { Schema, Table } from "../data/table.ts";
import { Tally } from "../model/omissions.ts";
import type { MeasurePart } from "../spec/encoding.ts";
import { ChartError } from "../spec/errors.ts";
import type { AnyTooltipSpec, Frozen } from "../spec/spec.ts";
import type { LabelPartOf } from "./encoding.ts";
import { checkTooltip, type ItemReader, type WrittenMark } from "./tooltip-fields.ts";

/** What a node's parts read besides its measures: fields `F`, where it has any. */
type NodePart<F extends string> = [F] extends [never]
  ? Exclude<LabelPartOf<F>, { field: F } | { label: F }>
  : LabelPartOf<F>;

/**
 * The tooltip of a mark's nodes: parts as marks' `tooltip` takes them, and
 * `{ measure }`, a number worked out for the node, one of `M`. Fields are
 * those of the nodes table, for marks that have one.
 */
export interface NodeTooltip<S extends Schema, M extends string> {
  /**
   * Each node as parts, in place of its name and value: text,
   * `{ series: true }` (its name), `{ value: true }` (the whole text the
   * tooltip writes of it, or its number in `format`), `{ measure }`, and
   * with a nodes table `{ field }` or `{ label }`, each in its `style`.
   * @minItems 1
   */
  content?: readonly (NodePart<keyof S & string> | MeasurePart<M>)[];
  /**
   * The tooltip's heading over a node, in place of what its value
   * measures: parts, as `content`'s.
   * @minItems 1
   */
  heading?: readonly (NodePart<keyof S & string> | MeasurePart<M>)[];
}

/** Why a Sankey diagram's nodes have no fields, and what to do instead. */
export const SANKEY_NODES =
  'nodes are names, not rows; give { series: true }, or a measure such as { measure: "in" }';

/**
 * What writes the nodes of a mark of links in its tooltips: `nodeTooltip`
 * over the nodes' `table`. Refuses fields where there is none, saying
 * `without` of them, and measures besides `measures`, saying what `lacking`
 * does of those it knows.
 */
export function nodeWriter(
  spec: {
    readonly type: string;
    readonly id?: string | undefined;
    readonly nodeTooltip?: Frozen<AnyTooltipSpec> | undefined;
  },
  table: Table | undefined,
  without: string,
  measures: readonly string[],
  lacking?: (measure: string) => string | undefined,
): WrittenMark {
  const { type, id, nodeTooltip: tooltip } = spec;
  const refuse = (at: string, why: string) => {
    const path = `nodeTooltip.${at}`;
    throw new ChartError({ code: "invalid-option", path, message: `${type} ${path}: ${why}` });
  };
  if (!table && tooltip?.fields?.length) refuse("fields[0]", without);
  for (const list of ["content", "heading"] as const)
    tooltip?.[list]?.forEach?.((part, i) => {
      const { field, label, measure } = part as {
        field?: string;
        label?: string;
        measure?: string;
      };
      const at = `${list}[${i}]`;
      if (!table && (field ?? label) !== undefined)
        refuse(`${at}.${field === undefined ? "label" : "field"}`, without);
      if (measure !== undefined && !measures.includes(measure))
        refuse(
          `${at}.measure`,
          lacking?.(measure) ??
            `expected ${measures.map((name) => JSON.stringify(name)).join(" or ")}; received ${JSON.stringify(measure)}`,
        );
    });
  checkTooltip(table, tooltip, type, "nodeTooltip");
  return { table, spec: { type, id, tooltip }, option: "nodeTooltip" };
}

/** What a link's tooltip reads of it, however many rows it sums: its ends (null for a missing category's). */
export function linkReader(
  spec: { readonly source: string; readonly target: string },
  source: string | null,
  target: string | null,
): ItemReader {
  return (read) =>
    "field" in read && (read.field === spec.source || read.field === spec.target)
      ? { value: read.field === spec.source ? source : target }
      : undefined;
}

/** What writes a node's sum: links' totals are finite, but a node's sum of them can overflow. */
export function sumText(write: (value: number) => string): (sum: number) => string {
  return (sum) => (sum < Number.POSITIVE_INFINITY ? write(sum) : "too large to total");
}

/**
 * What a node's tooltip reads of it: its measures (`numbers`), each as
 * `write` writes it (one too large to represent is NaN), and its name, by
 * the `field` of the nodes table that names it.
 */
export function nodeReader(
  numbers: Readonly<Record<string, number>>,
  write: (value: number, measure: string) => string,
  field?: string | undefined,
  name?: string,
): ItemReader {
  return (read) => {
    if ("field" in read) return read.field === field ? { value: name! } : undefined;
    const value = numbers[read.measure];
    return value === undefined
      ? undefined
      : {
          value: value < Number.POSITIVE_INFINITY ? value : Number.NaN,
          text: write(value, read.measure),
        };
  };
}

/**
 * What a mark of links leaves out of `rows` (all rows without them), by
 * row: those without a source, a target, or a value, and those of a
 * negative one; `keep` says which ends may be missing. Rows of both ends
 * and a value above zero go to `each`; a zero is a link of nothing, left
 * out with nothing.
 */
export function linkOmissions(
  table: Table,
  spec: { readonly source: string; readonly target: string; readonly value?: string | undefined },
  rows: Uint32Array | undefined,
  keep?: { readonly source: boolean; readonly target: boolean },
  each?: (row: number) => void,
): Tally {
  const from = table.categories(spec.source).codes;
  const to = table.categories(spec.target).codes;
  const values = spec.value === undefined ? undefined : table.numbers(spec.value);
  let [noSource, noTarget, noValue, negative] = [0, 0, 0, 0];
  const count = rows ? rows.length : table.length;
  for (let k = 0; k < count; k++) {
    const row = rows ? rows[k]! : k;
    const value = values ? values[row]! : 1;
    if (from[row]! < 0 && !keep?.source) noSource++;
    else if (to[row]! < 0 && !keep?.target) noTarget++;
    else if (!Number.isFinite(value)) noValue++;
    else if (value < 0) negative++;
    else if (value > 0) each?.(row);
  }
  const tally = new Tally();
  tally.add("missing-category", "row", noSource, spec.source);
  tally.add("missing-category", "row", noTarget, spec.target);
  tally.add("missing-value", "row", noValue, spec.value);
  tally.add("negative", "row", negative, spec.value);
  return tally;
}
