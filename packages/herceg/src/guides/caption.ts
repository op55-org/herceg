// The omission caption (`omissionCaption`): what the chart's marks left
// out, as a line of text under the plots, wrapped to the chart's width.
// Part of the guide compiler, which charts with the option load.

import type { MeasureText } from "../layout/text.ts";
import type { CaptionLayout, GuideKit } from "../model/guides.ts";
import type { Say } from "../model/messages.ts";
import type { MarkOmissions, OmissionUnit } from "../model/omissions.ts";
import type { GuideItem } from "../scene/scene.ts";
import type { Theme } from "../theme.ts";

/** At most this many lines, and this share of the chart's height, before the short form. */
const MOST_LINES = 3;
const MOST_SHARE = 0.25;

/**
 * The caption saying `sentences` (what each of `marks` left out, then the
 * sentences `layers` of parts left out whole) in `width` pixels: wrapped
 * at spaces, a word wider than that shortened (`wrapText`), or where that
 * takes more than three lines or a quarter of the chart's `height`, the
 * marks' counted in short. None without sentences.
 */
export function layCaption(
  kit: GuideKit,
  sentences: readonly string[],
  marks: readonly MarkOmissions[],
  layers: readonly string[],
  width: number,
  height: number,
  theme: Theme,
  measure: MeasureText,
  say: Say,
): CaptionLayout {
  if (sentences.length === 0) return { height: 0, items: () => [] };
  const paint = kit.textPaint([theme.roles.text, { color: theme.muted }]);
  const lineHeight = paint.lineHeight;
  const fits = (lines: readonly string[]) =>
    lines.length <= MOST_LINES && lines.length * lineHeight <= height * MOST_SHARE;
  // Lines fit inside their box, when the paint has one.
  const [, right, , left] = paint.background ? paint.padding : [0, 0, 0, 0];
  const wrap = (text: string) => kit.wrapText(text, width - left - right, measure, paint.css);
  let lines = wrap(sentences.join(" "));
  if (!fits(lines)) lines = wrap([shortly(marks, say), ...layers].filter(Boolean).join(" "));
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
 * What `marks` left out, and what they drew over others, counted by unit:
 * "Not drawn: 4 rows, 1 flow." (empty for neither). (Its units are written
 * here: a value imported from the omissions module would split it into a
 * chunk of its own, shared with the core.)
 */
function shortly(marks: readonly MarkOmissions[], say: Say): string {
  const listed = (over: boolean) => {
    const units = new Map<OmissionUnit, number>();
    for (const { omissions } of marks)
      for (const { reason, unit, count } of omissions)
        if ((reason === "overlapping") === over) units.set(unit, (units.get(unit) ?? 0) + count);
    return [...units]
      .map(([unit, count]) => say(`${unit}s`, [`{count} ${unit}`, `{count} ${unit}s`], { count }))
      .join(", ");
  };
  const [left, over] = [listed(false), listed(true)];
  return [
    left && say("notDrawn", "Not drawn: {list}.", { list: left }),
    over && say("overlapping", "Drawn over others at one place: {list}.", { list: over }),
  ]
    .filter(Boolean)
    .join(" ");
}
