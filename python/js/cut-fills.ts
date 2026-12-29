import { isOpaqueColor } from "../../packages/herceg/src/scale/color.ts";
import type { ExportPlan } from "../../packages/herceg/src/spec/export-plan.ts";

/** Bars a path holds before it ends, where it can. */
const BARS = 100;

/** Paths end on multiples of so many image pixels. */
const STEP = 8;

/** How far a bar may reach over where a path ends, in the chart's pixels: too little for resvg to draw. */
const OVER = 1 / 128;

/** Opaque fills, but for bars whose outline of some sides is drawn over them by a path of its own. */
const FILLS =
  /<path d="([^"]*Z)"( fill="([^"]*)" fill-opacity="1"\/>)(?!<path d="[^"]*" fill="none" stroke="[^"]*" stroke-width="[^"]*"(?: stroke-(?:opacity|dasharray)="[^"]*")*\/>)/g;

/**
 * The SVG of an image in which opaque fills of many bars are several paths:
 * resvg draws a path in time that grows with the square of its bars. Edges of
 * two paths in one pixel would show, so a path ends only between bars where a
 * pixel of the image does too, and bars that overlap stay one path.
 */
export function cutFills(
  svg: string,
  { width, height, pixels }: Pick<ExportPlan, "width" | "height" | "pixels">,
): string {
  return svg.replace(FILLS, (path, d: string, rest: string, fill: string) => {
    // Rectangles, and shapes of absolute points.
    if (/[^MLChvZ\d. -]/.test(d) || !isOpaqueColor(fill)) return path;
    const ends: number[] = [];
    for (let at = d.indexOf("Z"); at >= 0; at = d.indexOf("Z", at + 1)) ends.push(at + 1);
    if (ends.length < BARS * 2) return path;
    const boxes = boxesOf(d, ends);
    const parts =
      cutAlong(d, ends, boxes, 0, width, pixels[0]) ??
      cutAlong(d, ends, boxes, 1, height, pixels[1]);
    return parts?.map((part) => `<path d="${part}"${rest}`).join("") ?? path;
  });
}

/** Left, top, right, and bottom of each shape of `d`, which end at `ends`. */
function boxesOf(d: string, ends: readonly number[]): Float64Array {
  const boxes = new Float64Array(ends.length * 4);
  for (let i = 0; i < ends.length; i++) {
    const shape = d.slice(ends[i - 1] ?? 0, ends[i]);
    const at = shape.match(/-?[\d.]+/g)!.map(Number);
    // "M x y h width v height h -width Z", or points.
    if (shape.includes("h")) at.splice(2, 3, at[0]! + at[2]!, at[1]! + at[3]!);
    for (let k = 0; k < at.length; k++) {
      const axis = i * 4 + (k % 2);
      boxes[axis] = k < 2 ? at[k]! : Math.min(boxes[axis]!, at[k]!);
      boxes[axis + 2] = k < 2 ? at[k]! : Math.max(boxes[axis + 2]!, at[k]!);
    }
  }
  return boxes;
}

/**
 * The shapes of `d` in paths that end where a multiple of `STEP` pixels does
 * along x (0) or y (1), where the chart is `size` long and the image `pixels`;
 * undefined where they fit in no two.
 */
function cutAlong(
  d: string,
  ends: readonly number[],
  boxes: Float64Array,
  axis: 0 | 1,
  size: number,
  pixels: number,
): string[] | undefined {
  // Steps of the image; what lies outside it counts to its first or last.
  const steps = Math.ceil(pixels / STEP);
  const step = (at: number) =>
    Math.max(0, Math.min(steps - 1, Math.floor((at * pixels) / size / STEP)));
  const first = (i: number) => step(boxes[i * 4 + axis]! + OVER);
  // Shapes that start in each step, and the last step they reach.
  const counts = new Uint32Array(steps);
  const reach = new Uint32Array(steps);
  for (let i = 0; i < ends.length; i++) {
    const from = first(i);
    counts[from]!++;
    reach[from] = Math.max(reach[from]!, step(boxes[i * 4 + axis + 2]! - OVER));
  }
  // The path each step's shapes go to.
  const partOf = new Uint32Array(steps);
  let [part, held, far] = [0, 0, 0];
  for (let k = 0; k < steps; k++) {
    if (held >= BARS && counts[k]! > 0 && far < k) {
      part++;
      held = 0;
    }
    partOf[k] = part;
    held += counts[k]!;
    far = Math.max(far, reach[k]!);
  }
  if (part === 0) return undefined;
  const parts = Array<string>(part + 1).fill("");
  // Shapes one after another that go to one path are copied at once.
  for (let i = 0, from = 0; i < ends.length; i++) {
    const to = partOf[first(i)]!;
    if (i + 1 < ends.length && partOf[first(i + 1)] === to) continue;
    parts[to] += d.slice(from, ends[i]);
    from = ends[i]!;
  }
  return parts;
}
