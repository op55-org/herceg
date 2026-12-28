import type { ArcGeometry, Drawing, SvgElement } from "../scene/scene.ts";
import { markupOf, n, type PathSink, SvgPath } from "./markup.ts";

const TAU = 2 * Math.PI;

/** Paths that take circular arcs too, as a canvas does. */
export type ArcSink = PathSink & Pick<CanvasPath, "arc">;

/**
 * The sweep of an arc traced as on a canvas: positive and at most a full
 * turn, or 0 for arcs that draw nothing.
 */
export function arcSweep(a0: number, a1: number, counterclockwise: boolean): number {
  const sweep = counterclockwise ? a0 - a1 : a1 - a0;
  return sweep > 0 ? Math.min(sweep, TAU) : 0;
}

/**
 * SVG path data with arcs. As on a canvas, an arc continues the path with a
 * line to its start, so the builder keeps track of the current point.
 */
export class ArcPath extends SvgPath implements ArcSink {
  /** The current point; NaN before the first. */
  #x = Number.NaN;
  #y = Number.NaN;
  /** Where the current subpath started, which closing it returns to. */
  #startX = Number.NaN;
  #startY = Number.NaN;

  /** Starts a sector with its outer arc, choosing precision for the whole sector. */
  outerArc(cx: number, cy: number, inner: number, outer: number, a0: number, a1: number): void {
    this.#arc(cx, cy, outer, a0, a1, false, outer - inner);
  }

  override moveTo(x: number, y: number): void {
    super.moveTo(x, y);
    this.#x = this.#startX = x;
    this.#y = this.#startY = y;
  }
  override lineTo(x: number, y: number): void {
    super.lineTo(x, y);
    this.#x = x;
    this.#y = y;
  }
  override bezierCurveTo(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    x: number,
    y: number,
  ): void {
    super.bezierCurveTo(ax, ay, bx, by, x, y);
    this.#x = x;
    this.#y = y;
  }
  override rect(x: number, y: number, width: number, height: number): void {
    super.rect(x, y, width, height);
    this.#x = this.#startX = x;
    this.#y = this.#startY = y;
  }
  override closePath(): void {
    super.closePath();
    this.#x = this.#startX;
    this.#y = this.#startY;
  }
  arc(cx: number, cy: number, r: number, a0: number, a1: number, counterclockwise = false): void {
    this.#arc(cx, cy, r, a0, a1, counterclockwise);
  }
  #arc(
    cx: number,
    cy: number,
    r: number,
    a0: number,
    a1: number,
    counterclockwise: boolean,
    thickness?: number,
  ): void {
    const x = cx + r * Math.cos(a0);
    const y = cy + r * Math.sin(a0);
    const sweep = arcSweep(a0, a1, counterclockwise);
    // One A command cannot draw a whole circle; arcs over a half turn take two.
    const parts = sweep > Math.PI ? 2 : 1;
    const step = (counterclockwise ? -sweep : sweep) / parts;
    const ex = sweep > 0 ? cx + r * Math.cos(a0 + step * parts) : x;
    const ey = sweep > 0 ? cy + r * Math.sin(a0 + step * parts) : y;
    if (thickness !== undefined) {
      // This is 2r sin(span / 2); a whole circle has two diameter chords.
      const chord = sweep === TAU ? 2 * r : Math.hypot(ex - x, ey - y);
      // Radii >= 0.1 apart stay distinct at tenths; corners move at most 0.05√2 each.
      // At 0.15 (> 0.1√2) both stay distinct, so area cannot collapse or reverse.
      this.number = thickness < 0.15 || chord < 0.15 ? String : n;
      this.moveTo(x, y);
    } else if (Number.isNaN(this.#x)) this.moveTo(x, y);
    else if (
      Math.abs(x - this.#x) > (this.number === n ? 0.05 : 0) ||
      Math.abs(y - this.#y) > (this.number === n ? 0.05 : 0)
    )
      this.lineTo(x, y);
    for (let i = 1; sweep > 0 && i <= parts; i++) {
      const px = i === parts ? ex : cx + r * Math.cos(a0 + step * i);
      const py = i === parts ? ey : cy + r * Math.sin(a0 + step * i);
      this.d += `A${this.number(r)} ${this.number(r)} 0 0 ${counterclockwise ? 0 : 1} ${this.number(px)} ${this.number(py)}`;
      this.#x = px;
      this.#y = py;
    }
  }
}

/**
 * The gap a sector of `sweep` radians out to radius `r1` keeps from its
 * neighbors: `gap`, or less for sectors narrower than three gaps at their
 * rim, so that thin sectors still show.
 */
export function sectorGap(gap: number, sweep: number, r1: number): number {
  return Math.min(gap, (sweep * r1) / 3);
}

/**
 * Adds a ring sector to `sink`: between radii r0 and r1 around (cx, cy),
 * from angle a0 to a1 (radians, clockwise from +x on screen). A gap moves
 * the sector's straight sides gap / 2 inward, parallel to themselves, so
 * neighboring sectors are evenly apart; a pie slice's point moves out to
 * where its sides meet. Thin sectors keep a smaller gap (see `sectorGap`),
 * resolved at `rim`, the sector's outer radius unless it is part of a
 * larger one (see `ArcGeometry.rims`). Closed, or left open for a fill
 * (`open`), which closes it itself (see `RINGS` in draw/polygons.ts).
 */
export function traceSector(
  sink: ArcSink,
  cx: number,
  cy: number,
  r0: number,
  r1: number,
  a0: number,
  a1: number,
  gap: number,
  rim = r1,
  open = false,
): void {
  const sweep = a1 - a0;
  if (!(sweep > 0 && r1 > r0)) return;
  if (sweep >= TAU - 1e-9) {
    // A whole ring: the outer circle one way round, the hole the other.
    if (sink instanceof ArcPath) sink.outerArc(cx, cy, r0, r1, 0, TAU);
    else {
      sink.moveTo(cx + r1, cy);
      sink.arc(cx, cy, r1, 0, TAU, false);
    }
    if (!open) sink.closePath();
    if (r0 > 0) {
      sink.moveTo(cx + r0, cy);
      sink.arc(cx, cy, r0, TAU, 0, true);
      if (!open) sink.closePath();
    }
    return;
  }
  const half = sectorGap(gap, sweep, rim) / 2;
  const inner = Math.max(r0, sidesMeet(half, sweep));
  if (!(inner < r1)) return;
  const d1 = Math.asin(half / r1);
  const d0 = inner > 0 ? Math.min(sweep / 2, Math.asin(Math.min(1, half / inner))) : 0;
  if (sink instanceof ArcPath) sink.outerArc(cx, cy, inner, r1, a0 + d1, a1 - d1);
  else {
    sink.moveTo(cx + r1 * Math.cos(a0 + d1), cy + r1 * Math.sin(a0 + d1));
    sink.arc(cx, cy, r1, a0 + d1, a1 - d1, false);
  }
  if (inner > 0) {
    sink.arc(cx, cy, inner, a1 - d0, a0 + d0, true);
  } else {
    sink.lineTo(cx, cy);
  }
  if (!open) sink.closePath();
}

/** How far out a sector's sides, moved `half` a gap inward, cross: closer in, it is not drawn. */
function sidesMeet(half: number, sweep: number): number {
  return half > 0 ? half / Math.sin(Math.min(sweep, Math.PI) / 2) : 0;
}

/**
 * Where a sector from `r0` to `r1` of `sweep` radians is drawn from, its
 * sides moved in by a gap: `r0`, or farther out where they cross.
 */
function sectorInner(r0: number, r1: number, sweep: number, gap: number): number {
  return sweep >= TAU - 1e-9 ? r0 : Math.max(r0, sidesMeet(sectorGap(gap, sweep, r1) / 2, sweep));
}

/**
 * The radius a sector from `r0` to `r1` of `sweep` radians, drawn with
 * `gap`, is cut at so that its part inside covers `share` of what it
 * paints, as pies and sunbursts draw a selection's part of each item (the
 * parts drawn with the whole's rim, see `ArcGeometry.rims`). With its sides
 * moved in by h, the sector is sweep - 2 asin(h / r) radians wide at
 * radius r, so the area it paints out to r is, up to a constant,
 * r² (sweep / 2 - asin(h / r)) - h √(r² - h²), which rises with r and is
 * solved for by bisection; without a gap, by its square root.
 */
export function sectorShareRadius(
  r0: number,
  r1: number,
  sweep: number,
  gap: number,
  share: number,
): number {
  const inner = sectorInner(r0, r1, sweep, gap);
  const part = Math.min(1, Math.max(0, share));
  if (!(r1 > inner) || part === 0) return inner;
  if (part === 1) return r1;
  const half = sweep >= TAU - 1e-9 ? 0 : sectorGap(gap, sweep, r1) / 2;
  if (half === 0) return Math.sqrt(inner * inner + part * (r1 * r1 - inner * inner));
  const area = (r: number) =>
    r * r * (sweep / 2 - Math.asin(Math.min(1, half / r))) -
    half * Math.sqrt(Math.max(0, r * r - half * half));
  const from = area(inner);
  const target = from + part * (area(r1) - from);
  let [lo, hi] = [inner, r1];
  // Each halving gains a bit: 40 leave well under a millionth of a pixel.
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (area(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** The sectors of `mark` by color: the indices of those filled with each of its colors. */
export function sectorsByColor(mark: ArcGeometry): number[][] {
  const groups = mark.colors.map((): number[] => []);
  for (let i = 0; i < mark.count; i++) groups[mark.colorIndex[i]!]?.push(i);
  return groups;
}

/** Adds the sectors `sectors` of `mark`, closed or left open for a fill (`open`). */
export function traceArcs(
  sink: ArcSink,
  mark: ArcGeometry,
  sectors: readonly number[],
  open = false,
): void {
  const a = mark.arcs;
  for (const i of sectors) {
    const at = i * 6;
    const rim = mark.rims?.[i] ?? a[at + 3]!;
    traceSector(
      sink,
      a[at]!,
      a[at + 1]!,
      a[at + 2]!,
      a[at + 3]!,
      a[at + 4]!,
      a[at + 5]!,
      mark.gap,
      rim,
      open,
    );
  }
}

/** Sectors as one path per color, in the order the colors are listed. */
function arcElements(mark: ArcGeometry): SvgElement[] {
  const groups = sectorsByColor(mark);
  return mark.colors.flatMap((fill, color) => {
    const path = new ArcPath();
    traceArcs(path, mark, groups[color]!);
    if (!path.d) return [];
    return [
      {
        tag: "path",
        attributes: { d: path.d, fill, "fill-opacity": String(mark.fillOpacity) },
      },
    ];
  });
}

export const arcDrawing: Drawing<ArcGeometry> = {
  size: (mark) => mark.count,
  long: 5e4,
  elements: arcElements,
  svg: (mark) => markupOf(arcElements(mark)),
  canvas(context, mark) {
    context.globalAlpha = mark.fillOpacity;
    const groups = sectorsByColor(mark);
    mark.colors.forEach((fill, color) => {
      context.beginPath();
      // Only filled: left open, which the fill closes.
      traceArcs(context, mark, groups[color]!, true);
      context.fillStyle = fill;
      context.fill();
    });
    context.globalAlpha = 1;
  },
};

/**
 * Whether `traceSector` draws anything of a sector held in arc geometry,
 * whose 32-bit floats may round a thin sector's angles together.
 */
export function sectorPaints(r0: number, r1: number, a0: number, a1: number, gap: number): boolean {
  const f = Math.fround;
  const [inner, outer, sweep] = [f(r0), f(r1), f(a1) - f(a0)];
  return sweep > 0 && outer > inner && sectorInner(inner, outer, sweep, gap) < outer;
}

/**
 * Whether (px, py) is in the sector as `traceSector` draws it: within its
 * radii and angles, between its sides moved in by half its gap, and not at
 * its point.
 */
export function inSector(
  px: number,
  py: number,
  cx: number,
  cy: number,
  r0: number,
  r1: number,
  a0: number,
  a1: number,
  gap: number,
): boolean {
  const dx = px - cx;
  const dy = py - cy;
  const distance = Math.hypot(dx, dy);
  const sweep = a1 - a0;
  if (sweep >= TAU - 1e-9) return distance >= r0 && distance <= r1;
  // The point's angle, measured from the sector's start.
  const turn = Math.atan2(dy, dx) - a0;
  if (turn - TAU * Math.floor(turn / TAU) > sweep) return false;
  const half = sectorGap(gap, sweep, r1) / 2;
  const inner = Math.max(r0, half > 0 ? half / Math.sin(Math.min(sweep, Math.PI) / 2) : 0);
  if (!(distance >= inner && distance <= r1)) return false;
  // Distances from the sides, rays from the center (sectors over a half
  // turn wrap around the lines' other halves).
  const side = (a: number) =>
    dx * Math.cos(a) + dy * Math.sin(a) < 0
      ? distance
      : Math.abs(dx * Math.sin(a) - dy * Math.cos(a));
  return side(a0) >= half && side(a1) >= half;
}

/**
 * A sector as a layout item gives it (`ItemInfo`): its circle, radii, and
 * angles clockwise from 12 o'clock, from canvas angles `a0` to `a1`
 * (clockwise from 3 o'clock), and the box around it.
 */
export function sectorInfo(
  cx: number,
  cy: number,
  r0: number,
  r1: number,
  a0: number,
  a1: number,
): {
  box: { x: number; y: number; width: number; height: number };
  sector: {
    cx: number;
    cy: number;
    innerRadius: number;
    outerRadius: number;
    startAngle: number;
    endAngle: number;
  };
} {
  const sweep = Math.min(Math.max(a1 - a0, 0), TAU);
  // Its corners, and the outer arc's extremes along x and y within its sweep.
  const xs = [
    Math.cos(a0) * r0,
    Math.cos(a0) * r1,
    Math.cos(a0 + sweep) * r0,
    Math.cos(a0 + sweep) * r1,
  ];
  const ys = [
    Math.sin(a0) * r0,
    Math.sin(a0) * r1,
    Math.sin(a0 + sweep) * r0,
    Math.sin(a0 + sweep) * r1,
  ];
  for (
    let quarter = Math.ceil(a0 / (Math.PI / 2));
    quarter * (Math.PI / 2) <= a0 + sweep;
    quarter++
  ) {
    const at = quarter * (Math.PI / 2);
    xs.push(Math.cos(at) * r1);
    ys.push(Math.sin(at) * r1);
  }
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const start = a0 + Math.PI / 2;
  return {
    box: { x: cx + left, y: cy + top, width: right - left, height: bottom - top },
    sector: {
      cx,
      cy,
      innerRadius: r0,
      outerRadius: r1,
      startAngle: start - TAU * Math.floor(start / TAU + 1e-12),
      endAngle: start - TAU * Math.floor(start / TAU + 1e-12) + sweep,
    },
  };
}
