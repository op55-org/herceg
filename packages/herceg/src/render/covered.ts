// What a canvas need not paint, of marks with far more rows than a chart has
// columns of pixels: segments and rules that others hide. Places closer than
// half a device pixel count as one; the geometry itself, which picking and
// exports read, stays whole. Loaded with render/large.ts.

import type { eachPainted } from "../scene/paint.ts";
import type { Geometry, Panel, RuleGeometry, Scene, SegmentGeometry } from "../scene/scene.ts";

/**
 * What to paint of each of a panel's marks, asked in the order they are
 * painted: the mark, one of fewer segments where it has over `most`, or
 * nothing of a hidden rule.
 */
export function shown(
  panel: Panel,
  scene: Scene,
  context: CanvasRenderingContext2D,
  most: number,
  each: typeof eachPainted,
): (mark: Geometry) => Geometry | undefined {
  const order: Geometry[] = [];
  each(
    panel,
    () => {},
    (mark) => order.push(mark),
  );
  const hidden = hiddenRules(order, context, scene.pixelRatio);
  let place = 0;
  return (mark) => {
    if (hidden[place++]) return undefined;
    const segments = mark as SegmentGeometry;
    return mark.kind === "segments" && segments.count > most ? joined(segments, scene) : mark;
  };
}

/** Most places of a canvas, across times down, among which segments are joined: a bit each, twice, are 32 MB. */
const MOST_PLACES = 2 ** 27;

/** Places told apart in a CSS pixel: two or more in a device pixel. */
const placesIn = (pixelRatio: number) => Math.max(4, 2 * pixelRatio);

/**
 * `mark` with its upright and level segments that meet at one place joined
 * into one, and those over others left out. They are stroked as one path,
 * whose overlaps show nowhere, not even translucent. Dashed ones, whose
 * dashes start anew in each, stay, as do all on a canvas too large.
 */
export function joined(mark: SegmentGeometry, scene: Scene): SegmentGeometry {
  const { coords: c, count, strokeWidth, dash } = mark;
  if (dash?.length || !(strokeWidth > 0)) return mark;
  const places = placesIn(scene.pixelRatio);
  // Strokes reach onto the canvas from half their width off it.
  const margin = strokeWidth / 2 + 1;
  const columns = Math.ceil((scene.width + 2 * margin) * places);
  const lines = Math.ceil((scene.height + 2 * margin) * places);
  if (columns * lines > MOST_PLACES) return mark;
  // The segment each column, then each line, holds now.
  const at = new Float64Array(columns + lines);
  const from = new Float64Array(columns + lines).fill(Infinity);
  const to = new Float64Array(columns + lines).fill(-Infinity);
  // The places along each that are stroked whole, a bit each: down the columns, then across the lines.
  const down = (lines >> 5) + 1;
  const across = (columns >> 5) + 1;
  let stroked: Uint32Array | undefined;
  /**
   * Whether all places from `a` to `b` along `k` are stroked, or, with
   * `take`, makes them so. Ends count to half a place, but short strokes
   * take only what they fill, as many of them would leave more gaps than ink.
   */
  const isStroked = (k: number, a: number, b: number, take = false): boolean => {
    stroked ??= new Uint32Array(columns * down + lines * across);
    const upright = k < columns;
    const start = upright ? k * down : columns * down + (k - columns) * across;
    const from = (a + margin) * places;
    const to = (b + margin) * places;
    const short = to - from < 4;
    const first = Math.max(0, short && take ? Math.ceil(from) : Math.round(from));
    const last = Math.min(
      upright ? lines : columns,
      (short && take ? Math.floor(to) : Math.round(to)) - 1,
    );
    if (first > last) return false;
    for (let word = first >> 5; word <= last >> 5; word++) {
      const mask =
        (word === first >> 5 ? -1 << first : -1) &
        (word === last >> 5 ? -1 >>> (31 - (last & 31)) : -1);
      const i = start + word;
      if (take) stroked[i]! |= mask;
      else if (~stroked[i]! & mask) return false;
    }
    return true;
  };
  let coords = new Float32Array(4096);
  let size = 0;
  const push = (x0: number, y0: number, x1: number, y1: number) => {
    if (size === coords.length) {
      const grown = new Float32Array(size * 2);
      grown.set(coords);
      coords = grown;
    }
    coords[size++] = x0;
    coords[size++] = y0;
    coords[size++] = x1;
    coords[size++] = y1;
  };
  const release = (k: number) => {
    if (k < columns) push(at[k]!, from[k]!, at[k]!, to[k]!);
    else push(from[k]!, at[k]!, to[k]!, at[k]!);
  };
  for (let i = 0; i < count * 4; i += 4) {
    const x0 = c[i]!;
    const y0 = c[i + 1]!;
    const x1 = c[i + 2]!;
    const y1 = c[i + 3]!;
    const upright = x0 === x1;
    const place = upright ? x0 : y0;
    const a = upright ? Math.min(y0, y1) : Math.min(x0, x1);
    const b = upright ? Math.max(y0, y1) : Math.max(x0, x1);
    if ((!upright && y0 !== y1) || !(b - a < Infinity)) {
      push(x0, y0, x1, y1);
      continue;
    }
    let k = Math.floor((place + margin) * places);
    // Off the canvas.
    if (!(k >= 0 && k < (upright ? columns : lines))) continue;
    if (!upright) k += columns;
    if (a <= to[k]! && b >= from[k]!) {
      if (a < from[k]!) from[k] = a;
      if (b > to[k]!) to[k] = b;
      continue;
    }
    if (from[k]! <= to[k]!) {
      if (isStroked(k, a, b)) continue;
      isStroked(k, from[k]!, to[k]!, true);
      release(k);
    }
    at[k] = place;
    from[k] = a;
    to[k] = b;
  }
  for (let k = 0; k < at.length; k++) if (from[k]! <= to[k]!) release(k);
  return { ...mark, coords, count: size / 4 };
}

/**
 * Which of `marks` (one panel's, in the order they are painted) are rules
 * that a later one hides, 1 each: of the same opaque color (of another, the
 * one below would show at soft edges), at the same place, as wide and as
 * long or more, and dashed alike or not at all. Rules with labels are never
 * among them.
 */
export function hiddenRules(
  marks: readonly Geometry[],
  context: CanvasRenderingContext2D,
  pixelRatio: number,
): Uint8Array {
  const hidden = new Uint8Array(marks.length);
  const latest = new Map<number, RuleGeometry>();
  let color: string | undefined;
  let opaque = false;
  context.save();
  for (let i = marks.length - 1; i >= 0; i--) {
    if (marks[i]!.kind !== "rule") continue;
    const rule = marks[i] as RuleGeometry;
    const { x1, y1, x2, y2, draw, stroke, strokeWidth } = rule;
    if (x1 !== x2 && y1 !== y2) continue;
    const place = 2 * Math.floor((x1 === x2 ? x1 : y1) * placesIn(pixelRatio)) + +(x1 === x2);
    const over = latest.get(place);
    if (over && !rule.label && covers(over, rule)) {
      hidden[i] = 1;
      continue;
    }
    if (stroke !== color) {
      color = stroke;
      // What is no color leaves the last: one seen through.
      context.strokeStyle = "#0000";
      context.strokeStyle = stroke;
      // Opaque colors read back so; what is written otherwise counts as seen through.
      opaque = /^#.{6}$/.test(String(context.strokeStyle));
    }
    // One faded or cut shows what is under it, as one narrower than a device pixel does.
    const whole = !(draw.opacity! < 1 || draw.clip || draw.holes) && !(rule.opacity! < 1);
    if (opaque && whole && strokeWidth * pixelRatio >= 1) latest.set(place, rule);
  }
  context.restore();
  return hidden;
}

/** Whether `rule`, at the place of `over`, lies under it whole. */
function covers(over: RuleGeometry, rule: RuleGeometry): boolean {
  if (over.stroke !== rule.stroke || over.clip !== rule.clip) return false;
  if (over.strokeWidth < rule.strokeWidth) return false;
  const upright = over.x1 === over.x2;
  const from = upright ? rule.y1 - over.y1 : rule.x1 - over.x1;
  const to = upright ? over.y2 - rule.y2 : over.x2 - rule.x2;
  if (!over.dash?.length) return from >= 0 && to >= 0;
  const alike = over.dash === rule.dash || String(over.dash) === String(rule.dash);
  return alike && from === 0 && to === 0;
}
