// What a chart reads: under the pointer, in its description, and in the
// selection of a store bound to it.

import { compileExpression } from "../../../src/data/expression.ts";
import type { SelectionStore } from "../../../src/data/selection.ts";
import type { Table } from "../../../src/data/table.ts";
import type { Chart } from "../../../src/dom/chart.ts";
import type { Inspection } from "../../../src/model/inspect.ts";
import { dateTimes } from "../helpers.ts";
import { type Pair, press } from "./pointer.ts";

export type Point = [label: string, row: number | null, text: string];

/** What the pointer at `at` reads, as the chart's hover event reports it. */
export async function hover(chart: Chart, at: Pair): Promise<Inspection | undefined> {
  const read: (Inspection | undefined)[] = [];
  const off = chart.on("hover", ({ inspection }) => read.push(inspection));
  press(chart, "pointermove", at);
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  off();
  return read.at(-1);
}

export const pointsOf = (inspection: Inspection | undefined): Point[] =>
  inspection?.points.map((p) => [dateTimes(p.label), p.row ?? null, dateTimes(p.text)]) ?? [];

/** The description a chart gives assistive technology. */
export function descriptionOf(chart: Chart): string {
  const id = chart.root.getAttribute("aria-describedby")!.split(" ")[0]!;
  return dateTimes(document.getElementById(id)?.textContent ?? "");
}

/** The rows a channel holds now: a row set's, or those its condition holds for. */
export function heldRows(store: SelectionStore, source: Table): number[] | null {
  const held = store.get("focus");
  if (!held) return null;
  if (held.kind === "rows") return Array.from(held.rows.positions());
  const test = compileExpression(held.expression, source);
  return Array.from({ length: source.length }, (_, row) => row).filter((row) => test.at(row));
}
