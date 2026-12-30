import { shiftInside } from "../layout/placer.ts";
import type { Drawing, Rect, RuleGeometry } from "../scene/scene.ts";
import { cssFont } from "../style/style.ts";
import { dashAttribute, escapeXml, n } from "./markup.ts";
import { textElement } from "./text.ts";
import { paintLines } from "./text-items.ts";

/**
 * Where a rule's label goes, on its alphabetic baseline, from the rule's
 * point (a vertical rule's top, a horizontal one's right end): inside the
 * top of a vertical rule, above the right end of a horizontal one; moved
 * to keep its box in the plot where the mark says (`labelIn`, see
 * `shiftInside`), wherever the rule is drawn, moving ones' included. Its
 * box is its width, its font size above its baseline, and a quarter below.
 */
export function ruleLabel(
  rule: RuleGeometry,
  fontSize: number,
): { x: number; y: number; anchor: "start" | "end" } {
  const vertical = rule.x1 === rule.x2;
  const [dx, dy, anchor] = vertical ? [4, fontSize, "start" as const] : [-4, -4, "end" as const];
  const x = (vertical ? rule.x1 : rule.x2) + dx;
  const y = rule.y1 + dy;
  if (!rule.labelIn) return { x, y, anchor };
  const { width, plot } = rule.labelIn;
  const box = {
    x: anchor === "end" ? x - width : x,
    y: y - fontSize,
    width,
    height: fontSize * 1.25,
  };
  const [mx, my] = shiftInside(box, plot, ruleLine(rule));
  return { x: x + mx, y: y + my, anchor };
}

/** A rule's line, across which its labels may move to stay in the plot (see `shiftInside`). */
function ruleLine(rule: RuleGeometry): { axis: "x" | "y"; at: number } {
  return rule.x1 === rule.x2 ? { axis: "x", at: rule.x1 } : { axis: "y", at: rule.y1 };
}

/** Reference lines, with their label at the top (vertical) or right end (horizontal). */
export const ruleDrawing: Drawing<RuleGeometry> & {
  /** Its label's box, as `ruleLabel` places it, which picking reaches; undefined without one. */
  labelBox(rule: RuleGeometry, fontSize: number): Rect | undefined;
} = {
  canvas(context, rule, { theme }) {
    context.save();
    context.beginPath();
    context.moveTo(rule.x1, rule.y1);
    context.lineTo(rule.x2, rule.y2);
    // As SVG strokes a line: butt ends.
    context.lineCap = "butt";
    context.setLineDash((rule.dash ?? []) as number[]);
    context.strokeStyle = rule.stroke;
    context.lineWidth = rule.strokeWidth;
    // The stroke's opacity is the line's, not its label's (SVG's stroke-opacity).
    const alpha = context.globalAlpha;
    context.globalAlpha = alpha * (rule.opacity ?? 1);
    // A canvas keeps its last width for 0, which SVG and PDF draw as nothing.
    if (rule.strokeWidth > 0) context.stroke();
    context.globalAlpha = alpha;
    context.setLineDash([]);
    if (rule.label) {
      const { x, y, anchor } = ruleLabel(rule, theme.fontSize);
      context.font = cssFont(theme.font, theme.fontSize);
      paintLines(context, rule.label, x, y, {
        anchor,
        fill: theme.muted,
        halo: undefined,
        lineHeight: theme.style.text.lineHeight,
      });
    }
    context.restore();
  },
  defaultClip: false,
  labelBox(rule, fontSize) {
    if (!rule.label || !rule.labelIn) return undefined;
    const { x, y, anchor } = ruleLabel(rule, fontSize);
    const { width } = rule.labelIn;
    return { x: anchor === "end" ? x - width : x, y: y - fontSize, width, height: fontSize * 1.25 };
  },
  size: () => 1,
  svg(rule, { theme }) {
    const opacity = rule.opacity === undefined ? "" : ` stroke-opacity="${rule.opacity}"`;
    let out = `<line x1="${n(rule.x1)}" y1="${n(rule.y1)}" x2="${n(rule.x2)}" y2="${n(rule.y2)}" stroke="${escapeXml(rule.stroke)}" stroke-width="${rule.strokeWidth}"${dashAttribute(rule.dash)}${opacity}/>`;
    if (rule.label) {
      const { x, y, anchor } = ruleLabel(rule, theme.fontSize);
      const style = ` text-anchor="${anchor}" fill="${escapeXml(theme.muted)}"`;
      out += textElement(rule.label, x, y, theme.style.text.lineHeight, style);
    }
    return out;
  },
};
