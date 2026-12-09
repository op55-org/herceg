// The omission caption (`omissionCaption`): what the chart's marks left
// out, as a line of text under the plots, wrapped to the chart's width.
// Part of the guide compiler, which charts with the option load.

import type { MeasureText } from "../layout/text.ts";
import type { CaptionLayout, GuideKit } from "../model/guides.ts";
import type { MarkOmissions, OmissionUnit } from "../model/omissions.ts";
import type { GuideItem } from "../scene/scene.ts";
import type { Theme } from "../theme.ts";

/** At most this many lines, and this share of the chart's height, before the short form. */
const MOST_LINES = 3;
const MOST_SHARE = 0.25;

/**
 * The caption saying `sentences` (what each of `marks` left out) in
 * `width` pixels: wrapped at spaces, or where that takes more than three
 * lines or a quarter of the chart's `height`, counted in short. None
 * without sentences.
 */
export function layCaption(
  kit: GuideKit,
  sentences: readonly string[],
  marks: readonly MarkOmissions[],
  width: number,
  height: number,
  theme: Theme,
  measure: MeasureText,
): CaptionLayout {
  if (sentences.length === 0) return { height: 0, items: () => [] };
  const paint = kit.textPaint([theme.roles.text, { color: theme.muted }]);
  const lineHeight = paint.lineHeight;
  const fits = (lines: readonly string[]) =>
    lines.length <= MOST_LINES && lines.length * lineHeight <= height * MOST_SHARE;
  let lines = wrap(sentences.join(" "), width, (text) => kit.textWidth(text, paint, measure));
  if (!fits(lines))
    lines = wrap(shortly(marks), width, (text) => kit.textWidth(text, paint, measure));
  return {
    height: lines.length * lineHeight,
    items: (x, y): GuideItem[] =>
      lines.map((line, i) =>
        kit.textItem(
          line,
          { x, y: y + (i + 0.5) * lineHeight, anchor: "start", baseline: "middle", angle: 0 },
          paint,
          kit.surface(theme),
        ),
      ),
  };
}

/**
 * What `marks` left out, counted by unit: "Not drawn: 4 rows, 1 flow."
 * (Its plurals are written here: a value imported from the omissions
 * module would split it into a chunk of its own, shared with the core.)
 */
function shortly(marks: readonly MarkOmissions[]): string {
  const units = new Map<OmissionUnit, number>();
  for (const { omissions } of marks)
    for (const { unit, count } of omissions) units.set(unit, (units.get(unit) ?? 0) + count);
  const counts = [...units].map(([unit, count]) => `${count} ${unit}${count === 1 ? "" : "s"}`);
  return `Not drawn: ${counts.join(", ")}.`;
}

/** `text` in lines no wider than `width`, broken at spaces; a word wider than that has a line of its own. */
function wrap(text: string, width: number, widthOf: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const longer = line ? `${line} ${word}` : word;
    if (line && widthOf(longer) > width) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  if (line) lines.push(line);
  return lines;
}
