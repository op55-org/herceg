// What a chart keeps of its marks when an update gives it others.
// Applications make their marks again for a new color, or for no change at
// all; the bins, boxes, contours, and layouts read from the data are the
// same then, and take far longer to work out than to color.

import type { AtThresholds } from "./annotation.ts";
import { type LayoutMark, tablesOf, viewOf } from "./layout-mark.ts";
import type { ChartMark } from "./mark.ts";

/** The marks charts have drawn, which may read what they worked out at any time. */
const used = new WeakSet<ChartMark>();

/** Says that a chart draws `marks`. */
export function useMarks(marks: readonly ChartMark[]): void {
  for (const mark of marks) used.add(mark);
}

/**
 * The marks of an update, each as it takes the place of one of `last` (by
 * its `id`, else its place among the marks): the one there itself where
 * they are equal, so everything worked out for it stays, or with what that
 * one worked out of its data (`Mark.inherit`) where they differ in
 * looks alone. A mark some chart has drawn is taken as it is. Nothing else
 * refers to what is kept: it goes with the marks.
 */
export function replaceMarks(
  marks: readonly ChartMark[],
  last: readonly ChartMark[],
): readonly ChartMark[] {
  if (marks === last) return marks;
  const place = (mark: ChartMark, i: number) => mark.spec.id ?? i;
  const before = new Map(last.map((mark, i) => [place(mark, i), mark]));
  // Each mark once: one the update gives elsewhere keeps to its place there.
  const taken = new Set(marks);
  return marks.map((mark, i) => {
    const old = before.get(place(mark, i));
    if (!old || old === mark || !sameSource(mark, old)) return mark;
    if (!taken.has(old) && same(mark.spec, old.spec)) {
      taken.add(old);
      return old;
    }
    const heir = mark as LayoutMark;
    const { dataOptions } = heir;
    if (dataOptions && !used.has(mark) && same(dataOptions(mark), dataOptions(old)))
      heir.inherit?.(old as LayoutMark);
    return mark;
  });
}

/**
 * Whether two marks are of one kind and read the same tables, row view, and
 * thresholds, which with the options in their specs are all that describes
 * a mark; custom marks draw with functions of their own.
 */
function sameSource(a: ChartMark, b: ChartMark): boolean {
  const [tables, others] = [tablesOf(a), tablesOf(b)];
  return (
    a.constructor === b.constructor &&
    a.spec.type !== "custom" &&
    tables.length === others.length &&
    tables.every((table, i) => table === others[i]) &&
    viewOf(a) === viewOf(b) &&
    stepsOf(a) === stepsOf(b)
  );
}

/** The table a rule or region at thresholds names: specs hold only its name. */
const stepsOf = (mark: ChartMark) => (mark as { thresholds?: AtThresholds }).thresholds?.table;

/**
 * Whether two options are equal: lists and objects by what they hold (specs
 * hold plain ones), all else, functions among it, by identity.
 */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const [x, y] = [a, b] as Record<string, unknown>[];
  const keys = Object.keys(x!);
  return (
    Array.isArray(a) === Array.isArray(b) &&
    keys.length === Object.keys(y!).length &&
    keys.every((key) => Object.hasOwn(y!, key) && same(x![key], y![key]))
  );
}
