// Whether a value is a part of an item's name (`ItemPart`), for what reads
// item references written outside the types' reach: spec validation,
// anchors, and the interaction controller's `interaction.clickable`. None
// of them is in a chart's first bundle, and nothing that is imports this
// module, so the lazy controller loads it without sharing a chunk with the
// chart.

import type { ItemPart } from "./state.ts";

/**
 * Whether `part` is a part of an item's name (`ItemPart`): a name, a
 * finite number, null, an interval of two, or a field's missing category
 * (`{ missing: field }` and nothing else, as marks/mark.ts's `missingField` reads it).
 */
export function isItemPart(part: unknown): part is ItemPart {
  if (part === null || typeof part === "string" || Number.isFinite(part)) return true;
  if (Array.isArray(part)) return part.length === 2 && part.every((end) => Number.isFinite(end));
  if (typeof part !== "object") return false;
  const keys = Object.keys(part);
  return (
    keys.length === 1 &&
    keys[0] === "missing" &&
    typeof (part as { missing?: unknown }).missing === "string"
  );
}

/** What a refusal of an item's part says it expected (`isItemPart`). */
export const ITEM_PART =
  "a name, a number, null, an interval [from, to], or a field's missing category { missing: field }";
