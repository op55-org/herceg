// The content marks' labels take from the chart's field displays where
// their options give none (docs/guide/fields.md, "Labels"): annotations'
// labels of a field, as parts the content writer writes through the displays. It loads with the displays (fields/compile.ts).

import type { LabelContent } from "../../spec/encoding.ts";
import type { FormatSpec } from "../../spec/guides.ts";
import type { Mark } from "../mark.ts";

/**
 * The content a rule's, region's, or text mark's label of a field takes
 * from the displays, with the label's format; undefined for other labels
 * and marks (bars write their value labels through the displays themselves).
 */
export function displayedContent(mark: Mark): LabelContent | undefined {
  const { type, label } = mark.spec as {
    type: string;
    label?: { field?: string; format?: FormatSpec; content?: unknown };
  };
  return (type === "rule" || type === "region" || type === "text") &&
    typeof label === "object" &&
    label.field !== undefined &&
    label.content === undefined
    ? [{ field: label.field, ...(label.format && { format: label.format }) }]
    : undefined;
}
