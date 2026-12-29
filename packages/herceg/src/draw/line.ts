import type { Polyline } from "../lod/polyline.ts";
import type { Drawing, LineGeometry, SvgElement } from "../scene/scene.ts";
import { markupOf, type PathSink, SvgPath } from "./markup.ts";

/**
 * Traces points [start, end) of a polyline into `sink`, from the first to
 * the last or (`forward` false) back, without moving to the first: curved
 * segments as cubic curves, the others as lines.
 */
export function traceRun(
  sink: PathSink,
  path: Polyline,
  start: number,
  end: number,
  forward: boolean,
): void {
  const c = path.coords;
  const k = path.curved ? path.controls : undefined;
  if (forward) {
    for (let i = start + 1; i < end; i++) {
      if (k && !Number.isNaN(k[i * 4]!))
        sink.bezierCurveTo(
          k[i * 4]!,
          k[i * 4 + 1]!,
          k[i * 4 + 2]!,
          k[i * 4 + 3]!,
          c[i * 2]!,
          c[i * 2 + 1]!,
        );
      else sink.lineTo(c[i * 2]!, c[i * 2 + 1]!);
    }
    return;
  }
  // Backward, each segment into point i is traced from i, its control points swapped.
  for (let i = end - 1; i > start; i--) {
    if (k && !Number.isNaN(k[i * 4]!))
      sink.bezierCurveTo(
        k[i * 4 + 2]!,
        k[i * 4 + 3]!,
        k[i * 4]!,
        k[i * 4 + 1]!,
        c[i * 2 - 2]!,
        c[i * 2 - 1]!,
      );
    else sink.lineTo(c[i * 2 - 2]!, c[i * 2 - 1]!);
  }
}

/**
 * How long the line a lone point's round caps paint as a dot is, too short
 * to see: browsers paint no dot of a line of no length (WebKit paints its
 * caps twice in SVG, Chromium none where dashed), nor WebKit's canvases of
 * one much shorter (the first of several 0.001 long, say).
 */
const DOT_LENGTH = 0.02;

/** Traces a lone point at (x, y), moved to, as a dot its round caps paint. */
export function dotAt(sink: PathSink, x: number, y: number): void {
  // SVG paths round positions to a tenth of a pixel (`n`): the step is written as is.
  if (sink instanceof SvgPath) sink.d += `l${DOT_LENGTH} 0`;
  else sink.lineTo(x + DOT_LENGTH, y);
}

/**
 * How far up and down, in CSS pixels, a line goes before it is stroked and
 * goes on in a new path. Without a GPU, browsers take time that grows with
 * the square of the edges crossing a row of pixels: a million noisy points
 * took Chrome 49 ms a frame in one path, and 13 in pieces. Smooth lines
 * hardly go this far and stay whole; in ones as steep, no cut shows.
 */
const STEEP = 2 ** 14;

/** Whether a line only goes on in x, one way or the other. */
function goesOn({ coords, count }: Polyline): boolean {
  let way = 0;
  for (let i = 2; i < count * 2; i += 2) {
    const step = coords[i]! - coords[i - 2]!;
    if (step * way < 0) return false;
    way ||= step;
  }
  return true;
}

/** Points up to which a line, however steep, is quick to stroke whole. */
const DENSE = 1_000;

/**
 * Adds a polyline's runs to `sink`, one subpath each. With `strokes`, the
 * canvas `sink` is, long steep runs are stroked in pieces, the last left to
 * stroke: for opaque, solid strokes, whose round ends cover the cuts, of
 * lines that go on in x, by more than their width a piece, as the soft edges
 * of strokes over each other add up. Returns how many it stroked.
 */
export function traceLine(
  sink: PathSink,
  path: Polyline,
  strokes?: Pick<CanvasRenderingContext2D, "beginPath" | "stroke" | "lineWidth">,
): number {
  const c = path.coords;
  let stroked = 0;
  let steep = 0;
  let from = c[0]!;
  for (let run = 0; run < path.starts.length; run++) {
    let start = path.starts[run]!;
    const end = path.runEnd(run);
    if (end - start < 1) continue;
    sink.moveTo(c[start * 2]!, c[start * 2 + 1]!);
    // Round caps paint a stroke-sized dot; a lone move paints nothing.
    if (end === start + 1) dotAt(sink, c[start * 2]!, c[start * 2 + 1]!);
    for (let i = start + 1; strokes && i < end; i++) {
      // No more a step than a canvas has rows, or a view zoomed far in would cut at every point.
      steep += Math.min(Math.abs(c[i * 2 + 1]! - c[i * 2 - 1]!), 1024);
      if (steep < STEEP || Math.abs(c[i * 2]! - from) < strokes.lineWidth + 2) continue;
      traceRun(sink, path, start, i + 1, true);
      strokes.stroke();
      strokes.beginPath();
      stroked++;
      start = i;
      from = c[i * 2]!;
      sink.moveTo(c[i * 2]!, c[i * 2 + 1]!);
      steep = 0;
    }
    traceRun(sink, path, start, end, true);
  }
  return stroked;
}

/** Whether any run has just one point, needing a round cap to be visible. */
export function hasIsolated(path: Polyline): boolean {
  return path.starts.some((start, run) => path.runEnd(run) === start + 1);
}

/** Path data for a polyline, one subpath per run. */
export function linePath(path: Polyline): string {
  const svg = new SvgPath();
  traceLine(svg, path);
  return svg.d;
}

function lineElements(line: LineGeometry): SvgElement[] {
  const attributes: Record<string, string> = {
    d: linePath(line.path),
    fill: "none",
    stroke: line.stroke,
    "stroke-width": String(line.strokeWidth),
    "stroke-linejoin": "round",
    "stroke-linecap": "round",
  };
  if (line.dash?.length) {
    attributes["stroke-dasharray"] = line.dash.join(" ");
    if (line.dashOffset) attributes["stroke-dashoffset"] = String(line.dashOffset);
  }
  return [{ tag: "path", attributes }];
}

export const lineDrawing: Drawing<LineGeometry> = {
  size: (line) => line.path.count,
  long: 6e5,
  elements: lineElements,
  svg: (line) => markupOf(lineElements(line)),
  canvas(context, line, options) {
    // A width of 0 strokes nothing, as in SVG; the canvas would keep its last width.
    if (!(line.strokeWidth > 0)) return;
    // Canvas copies its input; the geometry's readonly array can be passed directly.
    // Set first: a long line is cut as it is traced, unless dashed (render/large.ts).
    context.setLineDash((line.dash ?? []) as number[]);
    context.lineDashOffset = line.dashOffset ?? 0;
    context.strokeStyle = line.stroke;
    context.lineWidth = line.strokeWidth;
    context.beginPath();
    // An opaque color reads back as "#rrggbb"; patterns and translucent ones do not.
    const opaque = String(context.strokeStyle)[0] === "#" && context.globalAlpha === 1;
    const cut = line.path.count > DENSE && opaque && !line.dash?.length && goesOn(line.path);
    const stroked = traceLine(context, line.path, cut ? context : undefined);
    context.stroke();
    context.setLineDash([]);
    context.lineDashOffset = 0;
    options.stroked?.(stroked);
  },
};
