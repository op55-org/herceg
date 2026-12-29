import type { Drawing, RectGeometry, SegmentGeometry, SvgElement } from "../scene/scene.ts";
import type { Side } from "../spec/place.ts";
import { KAPPA, markupOf, n, type PathSink, SvgPath } from "./markup.ts";

/**
 * Adds a geometry's rectangles to `sink`. Rectangles with a rounded end
 * (bars, at their value's end) get corners of up to `rounded.radius` there,
 * no more than half their width or their whole length; closed, or left
 * open for a fill (`open`), which closes them itself (see `RINGS` in
 * draw/polygons.ts). Only those `drawn` where given.
 */
export function traceRects(
  sink: PathSink,
  mark: RectGeometry,
  open = false,
  drawn?: Uint8Array,
): void {
  const r = mark.rects;
  const ends = mark.rounded?.ends;
  const radius = mark.rounded?.radius ?? 0;
  for (let i = 0; i < mark.count; i++) {
    if (drawn && !drawn[i]) continue;
    const x = r[i * 4]!;
    const y = r[i * 4 + 1]!;
    const w = r[i * 4 + 2]!;
    const h = r[i * 4 + 3]!;
    const end = ends ? ends[i]! : NONE;
    const c = cornerOf(end, radius, w, h);
    if (!c) {
      sink.rect(x, y, w, h);
      continue;
    }
    const k = c * (1 - KAPPA);
    // Clockwise from the top left, rounding the two corners at the end.
    const [tl, tr, br, bl] = [
      end === TOP || end === LEFT,
      end === TOP || end === RIGHT,
      end === BOTTOM || end === RIGHT,
      end === BOTTOM || end === LEFT,
    ];
    sink.moveTo(x, tl ? y + c : y);
    if (tl) sink.bezierCurveTo(x, y + k, x + k, y, x + c, y);
    sink.lineTo(tr ? x + w - c : x + w, y);
    if (tr) sink.bezierCurveTo(x + w - k, y, x + w, y + k, x + w, y + c);
    sink.lineTo(x + w, br ? y + h - c : y + h);
    if (br) sink.bezierCurveTo(x + w, y + h - k, x + w - k, y + h, x + w - c, y + h);
    sink.lineTo(bl ? x + c : x, y + h);
    if (bl) sink.bezierCurveTo(x + k, y + h, x, y + h - k, x, y + h - c);
    if (!open) sink.closePath();
  }
}

/** A rectangle's sides as bits of an outline's `sides`, clockwise from the top. */
const SIDES = { top: 1, right: 2, bottom: 4, left: 8 };

/** Every side: a closed outline. */
export const ALL_SIDES = 15;

/** The mask of `sides`, as an outline's `sides` holds them. */
export function sideMask(sides: readonly Side[]): number {
  let mask = 0;
  for (const side of sides) mask |= SIDES[side];
  return mask;
}

/**
 * Adds the sides of each rectangle its outline draws to `sink`: `sides`,
 * one mask for every rectangle or one per rectangle; a closed rectangle
 * where all four are.
 */
export function traceSides(
  sink: PathSink,
  mark: RectGeometry,
  sides: number | Uint8ClampedArray,
): void {
  const r = mark.rects;
  for (let i = 0; i < mark.count; i++) {
    const mask = typeof sides === "number" ? sides : sides[i]!;
    const x = r[i * 4]!;
    const y = r[i * 4 + 1]!;
    const w = r[i * 4 + 2]!;
    const h = r[i * 4 + 3]!;
    if (mask === ALL_SIDES) {
      sink.rect(x, y, w, h);
      continue;
    }
    // Side k runs from corner k to corner k + 1, clockwise from the top
    // left. Starting after a side not drawn, drawn sides meeting at a
    // corner join there.
    const cx = (k: number) => (k === 1 || k === 2 ? x + w : x);
    const cy = (k: number) => (k >= 2 ? y + h : y);
    let start = 0;
    while (mask & (1 << start)) start++;
    let open = false;
    for (let j = 1; j <= 4; j++) {
      const k = (start + j) % 4;
      const drawn = (mask & (1 << k)) !== 0;
      if (drawn && !open) sink.moveTo(cx(k), cy(k));
      if (drawn) sink.lineTo(cx((k + 1) % 4), cy((k + 1) % 4));
      open = drawn;
    }
  }
}

/** Which end of a rectangle is rounded, per rectangle of `RectGeometry.rounded.ends`. */
export const NONE = 0;
export const TOP = 1;
export const BOTTOM = 2;
export const LEFT = 3;
export const RIGHT = 4;

/** The decimals x and y are written with; undefined for the usual ones. */
export type Decimals = readonly [x?: number | undefined, y?: number | undefined];

/**
 * The decimals of x and of y that keep bars and boxes at their places where
 * the thinnest is less than half a pixel thick, which a tenth of a pixel
 * would move, thin, or leave with nothing: as many, along the axes their
 * geometry names (`along`), as err by less than 5% of its thickness, up to
 * 6 (those under a hundred-thousandth of a pixel are not kept). Lines
 * joining bars take those of the bars.
 */
export function thinDecimals(mark: RectGeometry | SegmentGeometry): Decimals {
  const along = (axis: "x" | "y"): number | undefined => {
    if (!mark.along?.includes(axis)) return undefined;
    let thinnest = Infinity;
    if (mark.kind === "segments") thinnest = mark.thickness!;
    else
      for (let i = axis === "x" ? 2 : 3; i < mark.count * 4; i += 4) {
        const size = mark.rects[i]!;
        if (size > 0 && size < thinnest) thinnest = size;
      }
    if (!(thinnest > 0 && thinnest < 0.5)) return undefined;
    return Math.min(6, 2 + Math.floor(-Math.log10(thinnest)));
  };
  return [along("x"), along("y")];
}

/** Writes numbers with `decimals`, or to tenths. */
function writer(decimals: number | undefined): (value: number) => string {
  if (!decimals) return n;
  const scale = 10 ** decimals;
  return (value) => String(Math.round(value * scale) / scale);
}

/** Path data of thin bars, x and y each with its own decimals. */
class ThinPath extends SvgPath {
  readonly #x: (value: number) => string;
  readonly #y: (value: number) => string;

  constructor(x: number | undefined, y: number | undefined) {
    super();
    this.#x = writer(x);
    this.#y = writer(y);
  }
  override moveTo(x: number, y: number): void {
    this.d += `M${this.#x(x)} ${this.#y(y)}`;
  }
  override lineTo(x: number, y: number): void {
    this.d += `L${this.#x(x)} ${this.#y(y)}`;
  }
  override rect(x: number, y: number, width: number, height: number): void {
    // Back by the width as written: rounded apart, the two could differ.
    const w = this.#x(width);
    this.d += `M${this.#x(x)} ${this.#y(y)}h${w}v${this.#y(height)}h${w === "0" ? w : `-${w}`}Z`;
  }
}

/** The path bars, the sides of their outline, or lines joining them are written into. */
export function pathOf([x, y]: Decimals): SvgPath {
  return x || y ? new ThinPath(x, y) : new SvgPath();
}

/** The sides of each rectangle its outline draws, as one path; of some of a geometry's, with its `decimals`. */
export function sidesPath(
  mark: RectGeometry,
  sides: number | Uint8ClampedArray,
  decimals = thinDecimals(mark),
): string {
  const svg = pathOf(decimals);
  traceSides(svg, mark, sides);
  return svg.d;
}

/** All rectangles of a series as one path; some of a geometry's, with its `decimals`. */
export function rectPath(mark: RectGeometry, decimals = thinDecimals(mark)): string {
  const svg = pathOf(decimals);
  traceRects(svg, mark);
  return svg.d;
}

function rectElements(mark: RectGeometry): SvgElement[] {
  const fill: Record<string, string> = {
    d: rectPath(mark),
    fill: mark.fill,
    "fill-opacity": String(mark.fillOpacity),
  };
  const edge = mark.edge;
  if (!edge) return [{ tag: "path", attributes: fill }];
  // An outline of some sides is a path of its own over the fill.
  const { sides } = edge;
  let outline = fill;
  if (sides !== undefined) outline = { d: sidesPath(mark, sides), fill: "none" };
  outline.stroke = edge.stroke;
  outline["stroke-width"] = String(edge.width);
  if (edge.opacity !== 1) outline["stroke-opacity"] = String(edge.opacity);
  if (edge.dash?.length) outline["stroke-dasharray"] = edge.dash.join(" ");
  const elements: SvgElement[] = [{ tag: "path", attributes: fill }];
  if (outline !== fill) elements.push({ tag: "path", attributes: outline });
  return elements;
}

/** A bar's corners' radius, of up to `radius`; half a pixel or less is square. */
function cornerOf(end: number, radius: number, w: number, h: number): number {
  const vertical = end === TOP || end === BOTTOM;
  const c = end === NONE ? 0 : Math.min(radius, (vertical ? w : h) / 2, vertical ? h : w);
  return c > 0.5 ? c : 0;
}

/** Bars past which a canvas' path leaves out those behind longer ones. */
const CROWD = 5000;

/**
 * Of many bars standing on one line (those with an end to round), which are
 * the longest at their place, to an eighth of a device pixel and a 16th of
 * their thickness (thin ones side by side make a shade), on their side of the
 * line; square ones, too short to round, apart from round ones. The rest are
 * behind these and add nothing to a path filled once, but
 * by the thousand they take canvases seconds to fill, and Chrome leaves holes
 * where 256 overlap. Outlines are drawn over every bar and show them all.
 */
function longest(mark: RectGeometry, pixelRatio: number): Uint8Array | undefined {
  const { rects, count, along, rounded, edge } = mark;
  if (count < CROWD || edge || !rounded) return undefined;
  const at = along === "y" ? 1 : 0;
  const even = Math.min(1 / 8 / pixelRatio, rects[at + 2]! / 16);
  // In order along the axis, each at a place of its own.
  let apart = 1;
  while (apart < count && rects[apart * 4 + at]! > rects[apart * 4 - 4 + at]! + even) apart++;
  if (apart === count) return undefined;
  const found = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const end = rounded.ends[i]!;
    const square = !cornerOf(end, rounded.radius, rects[i * 4 + 2]!, rects[i * 4 + 3]!);
    const place = Math.round(rects[i * 4 + at]! / even) * 16 + end + (square ? 8 : 0);
    const other = found.get(place);
    if (other === undefined || rects[i * 4 + 3 - at]! > rects[other * 4 + 3 - at]!)
      found.set(place, i);
  }
  const drawn = new Uint8Array(count);
  for (const i of found.values()) drawn[i] = 1;
  return drawn;
}

export const rectDrawing: Drawing<RectGeometry> = {
  size: (mark) => mark.count,
  long: 1.6e5,
  elements: rectElements,
  svg: (mark) => markupOf(rectElements(mark)),
  canvas(context, mark, { pixelRatio }) {
    const edge = mark.edge;
    context.beginPath();
    // Open unless the outline strokes this path.
    traceRects(context, mark, !edge || edge.sides !== undefined, longest(mark, pixelRatio));
    context.globalAlpha = mark.fillOpacity;
    context.fillStyle = mark.fill;
    context.fill();
    if (edge) {
      if (edge.sides !== undefined) {
        context.beginPath();
        traceSides(context, mark, edge.sides);
      }
      context.globalAlpha = edge.opacity;
      context.strokeStyle = edge.stroke;
      context.lineWidth = edge.width;
      // As SVG and PDF stroke them: butt ends of open sides, mitered corners.
      context.lineCap = "butt";
      context.lineJoin = "miter";
      context.setLineDash((edge.dash ?? []) as number[]);
      context.stroke();
      context.setLineDash([]);
    }
    context.globalAlpha = 1;
  },
};
