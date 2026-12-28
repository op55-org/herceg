import type { AreaGeometry, Drawing, SvgElement } from "../scene/scene.ts";
import { dotAt, hasIsolated, traceLine, traceRun } from "./line.ts";
import { markupOf, type PathSink, SvgPath } from "./markup.ts";

/**
 * Adds the outline of an area's run `run` to `sink`: the top edge, then the
 * bottom edge back; closed, or left open for a fill (`open`), which closes
 * it itself (see `RINGS` in draw/polygons.ts).
 */
export function traceAreaRun(sink: PathSink, area: AreaGeometry, run: number, open = false): void {
  const { upper, lower } = area;
  const u = upper.coords;
  const start = upper.starts[run]!;
  const end = upper.runEnd(run);
  sink.moveTo(u[start * 2]!, u[start * 2 + 1]!);
  traceRun(sink, upper, start, end, true);
  if (lower && run < lower.starts.length) {
    const l = lower.coords;
    const lowerEnd = lower.runEnd(run);
    sink.lineTo(l[(lowerEnd - 1) * 2]!, l[(lowerEnd - 1) * 2 + 1]!);
    traceRun(sink, lower, lower.starts[run]!, lowerEnd, false);
  } else {
    sink.lineTo(u[(end - 1) * 2]!, area.baseline);
    sink.lineTo(u[start * 2]!, area.baseline);
  }
  if (!open) sink.closePath();
}

/** Adds the outlines of an area's runs of two points or more to `sink`, closed or left `open`. */
export function traceArea(sink: PathSink, area: AreaGeometry, open = false): void {
  const { upper } = area;
  for (let run = 0; run < upper.starts.length; run++)
    if (upper.runEnd(run) - upper.starts[run]! >= 2) traceAreaRun(sink, area, run, open);
}

/** Closed outline of an area, as SVG path data. */
export function areaPath(area: AreaGeometry): string {
  const svg = new SvgPath();
  traceArea(svg, area);
  return svg.d;
}

/** The top edge, or just its isolated dots when the area has no outline. */
export function traceAreaOutline(sink: PathSink, area: AreaGeometry): void {
  if (area.stroke) {
    traceLine(sink, area.upper);
    return;
  }
  const { upper } = area;
  for (let run = 0; run < upper.starts.length; run++) {
    const start = upper.starts[run]!;
    if (upper.runEnd(run) !== start + 1) continue;
    const x = upper.coords[start * 2]!;
    const y = upper.coords[start * 2 + 1]!;
    sink.moveTo(x, y);
    dotAt(sink, x, y);
  }
}

/** The fill, then the outline of the top edge when the area has one. */
function areaElements(area: AreaGeometry): SvgElement[] {
  const out: SvgElement[] = [
    {
      tag: "path",
      attributes: {
        d: areaPath(area),
        fill: area.fill,
        "fill-opacity": String(area.fillOpacity),
        stroke: "none",
      },
    },
  ];
  const isolated = hasIsolated(area.upper);
  if (area.strokeWidth > 0 && (area.stroke || isolated)) {
    const outline = new SvgPath();
    traceAreaOutline(outline, area);
    out.push({
      tag: "path",
      attributes: {
        d: outline.d,
        fill: "none",
        stroke: area.stroke ?? area.fill,
        "stroke-width": String(area.strokeWidth),
        "stroke-linejoin": "round",
        ...(isolated && { "stroke-linecap": "round" }),
        ...(area.strokeOpacity !== undefined && { "stroke-opacity": String(area.strokeOpacity) }),
      },
    });
  }
  return out;
}

export const areaDrawing: Drawing<AreaGeometry> = {
  size: (area) => area.upper.count + (area.lower?.count ?? 0),
  long: 6e5,
  elements: areaElements,
  svg: (area) => markupOf(areaElements(area)),
  canvas(context, area) {
    context.beginPath();
    traceArea(context, area, true);
    context.globalAlpha = area.fillOpacity;
    context.fillStyle = area.fill;
    context.fill();
    context.globalAlpha = 1;
    // As in SVG: an outline when the area has one, else only dots for isolated
    // points; round joins, and round ends only with isolated points.
    const isolated = hasIsolated(area.upper);
    if (area.strokeWidth === 0 || (!area.stroke && !isolated)) return;
    context.beginPath();
    traceAreaOutline(context, area);
    context.strokeStyle = area.stroke ?? area.fill;
    context.lineWidth = area.strokeWidth;
    context.lineJoin = "round";
    context.lineCap = isolated ? "round" : "butt";
    context.globalAlpha = area.strokeOpacity ?? 1;
    context.stroke();
    context.globalAlpha = 1;
  },
};
