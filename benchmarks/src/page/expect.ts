// What each operation asks a chart to show, and whether a library's last
// draw (`Drawn`, adapter.ts) shows it. Every library is held to the same
// comparison; nothing here knows which library drew. Each check returns
// what is wrong, or undefined when the drawing shows the result.

import type {
  CandleData,
  CategoryData,
  GridData,
  JsonRow,
  Point3Data,
  PointData,
  SampleData,
  SeriesData,
  SurfaceData,
} from "../datasets.ts";
import { MEASURES, otherMeasures } from "../datasets.ts";
import type { ChartType } from "../scenarios/index.ts";
import type { Drawn, Point, Readout, SeriesShown } from "./adapter.ts";

export type ChartData =
  | SeriesData
  | JsonRow[]
  | PointData
  | CategoryData
  | GridData
  | CandleData
  | SampleData
  | Point3Data
  | SurfaceData;

/** Series 0 of `data` as a chart of `kind` draws it (see `SeriesShown`). */
export function seriesOf(kind: ChartType, data: ChartData): SeriesShown {
  const of = (x: ArrayLike<number> | undefined, values: ArrayLike<number>): SeriesShown => {
    const n = values.length;
    return {
      count: n,
      firstX: x ? x[0]! : 0,
      lastX: x ? x[n - 1]! : n - 1,
      first: values[0]!,
      last: values[n - 1]!,
    };
  };
  switch (kind) {
    case "line":
    case "area": {
      const d = data as SeriesData;
      return of(d.x, d.ys[0]!);
    }
    case "rows": {
      const rows = data as JsonRow[];
      const [first, last] = [rows[0]!, rows[rows.length - 1]!];
      return {
        count: rows.length,
        firstX: first.time,
        lastX: last.time,
        first: first[MEASURES[0]]!,
        last: last[MEASURES[0]]!,
        others: otherMeasures((k) => [first[MEASURES[k]!]!, last[MEASURES[k]!]!]),
      };
    }
    case "bar":
      return of(undefined, (data as CategoryData).series[0]!.values);
    case "scatter":
    case "bubble": {
      const d = data as PointData;
      return of(d.x, d.y);
    }
    case "heatmap":
      return of(undefined, (data as GridData).values);
    case "candlestick": {
      const d = data as CandleData;
      return of(d.x, d.close);
    }
    case "histogram":
      return of(undefined, (data as SampleData).values);
    case "scatter3d": {
      const d = data as Point3Data;
      return of(d.x, d.z);
    }
    case "surface":
    case "contour":
      return of(undefined, (data as SurfaceData).z);
  }
}

/** Equal as doubles the library kept, allowing for one rounding. */
const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

/** What differs between series 0 as drawn and as expected: its count, and its ends' positions and values. */
export function seriesWrong(
  shown: SeriesShown | undefined,
  expected: SeriesShown,
): string | undefined {
  if (!shown) return "the library reported no series drawn";
  if (shown.count !== undefined && expected.count !== undefined && shown.count !== expected.count)
    return `series 0 drew ${shown.count} items, not ${expected.count}`;
  for (const key of ["firstX", "lastX", "first", "last"] as const)
    if (!same(shown[key], expected[key]))
      return `series 0's ${key} drew ${shown[key]}, not ${expected[key]}`;
  for (const [i, value] of (expected.others ?? []).entries())
    if (!same(shown.others?.[i] ?? Number.NaN, value))
      return `series ${(i >> 1) + 1}'s ${i % 2 ? "last" : "first"} drew ${shown.others?.[i]}, not ${value}`;
  return undefined;
}

/** `a` within `tolerance` of `b`; false for NaN, so a value a library left undefined never passes. */
const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;

function sizeWrong(drawn: Drawn, width: number, height: number): string | undefined {
  if (!near(drawn.width, width, 0.5) || !near(drawn.height, height, 0.5))
    return `drew at ${drawn.width} x ${drawn.height}, not ${width} x ${height}`;
  return undefined;
}

/** The chart mounted: drawn at its size from `data`. */
export function mounted(
  drawn: Drawn,
  kind: ChartType,
  data: ChartData,
  size: { width: number; height: number },
): string | undefined {
  if (drawn.draws < 1) return "nothing drawn yet";
  return (
    sizeWrong(drawn, size.width, size.height) ?? seriesWrong(drawn.series, seriesOf(kind, data))
  );
}

/** A draw after the operation began, drawn from `expected`. */
export function redrawn(
  drawn: Drawn,
  drawsBefore: number,
  expected: SeriesShown,
): string | undefined {
  if (drawn.draws <= drawsBefore) return "nothing drawn since the operation";
  return seriesWrong(drawn.series, expected);
}

/** The x domain shown is [x0, x1], each end within a CSS pixel. */
export function zoomed(
  drawn: Drawn,
  drawsBefore: number,
  x0: number,
  x1: number,
): string | undefined {
  if (drawn.draws <= drawsBefore) return "nothing drawn since the operation";
  if (!drawn.x || !drawn.plot) return "the library reported no x domain";
  const pixel = (x1 - x0) / drawn.plot.width;
  const [a, b] = drawn.x;
  if (!near(a, x0, pixel) || !near(b, x1, pixel))
    return `showed x from ${a} to ${b}, not ${x0} to ${x1}`;
  return undefined;
}

export function resized(
  drawn: Drawn,
  drawsBefore: number,
  width: number,
  height: number,
): string | undefined {
  if (drawn.draws <= drawsBefore) return "nothing drawn since the operation";
  return sizeWrong(drawn, width, height);
}

export function turned(
  drawn: Drawn,
  drawsBefore: number,
  azimuth: number,
  elevation: number,
): string | undefined {
  if (drawn.draws <= drawsBefore) return "nothing drawn since the operation";
  const camera = drawn.camera;
  if (!camera) return "the library reported no camera";
  const off = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
  if (!near(off(camera.azimuth, azimuth), 0, 0.5) || !near(camera.elevation, elevation, 0.5))
    return `drew the camera at ${camera.azimuth}°, ${camera.elevation}°, not ${azimuth}°, ${elevation}°`;
  return undefined;
}

/**
 * The numbers a readout writes, with their decimals: "1,234.5" is 1234.5
 * to one decimal; a minus sign may be "-" or "−".
 */
const NUMBER = /[-−]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/;

export function numbersIn(text: string): { value: number; decimals: number }[] {
  const found: { value: number; decimals: number }[] = [];
  for (const match of text.matchAll(new RegExp(NUMBER, "g"))) {
    const value = Number(match[0].replace("−", "-").replaceAll(",", ""));
    if (Number.isFinite(value)) found.push({ value, decimals: match[1]?.length ?? 0 });
  }
  return found;
}

/**
 * What is wrong with the browser's number format, if anything: libraries
 * may write their readouts in it (TanStack's does), and `numbersIn` reads
 * English numbers alone ("7,632" is 7632, not German for 7.632).
 */
export function numberFormatProblem(format = new Intl.NumberFormat()): string | undefined {
  const english = "-1,234,567.5";
  const written = format.format(-1234567.5);
  if (written === english) return undefined;
  const { locale } = format.resolvedOptions();
  return `the browser's locale is ${locale}, which writes ${english} as "${written}"; the readout checks read English numbers, so set its language to English (US)`;
}

/** Whether a number a readout wrote is `value` to the decimals it shows: within half its last digit. */
const isWritten = (
  { value: shown, decimals }: { value: number; decimals: number },
  value: number,
) => Math.abs(shown - value) <= 0.5 * 10 ** -decimals + 1e-9 * Math.abs(value);

/** Whether `text` writes `value` anywhere, to the decimals it shows. */
export function writes(text: string, value: number): boolean {
  return numbersIn(text).some((number) => isWritten(number, value));
}

/**
 * The numbers a readout writes for the series named `name`: the part the
 * adapter told apart as that series' value, where it did, when it is one
 * number and nothing else; otherwise each number right after the name,
 * with nothing but spaces or a colon between (not "series 1" in "series
 * 10", nor a number further on; every library writes a series' name before
 * its value). A readout that neither names the series nor tells its value
 * apart writes none, whatever numbers it shows.
 */
export function writtenFor(
  readout: Pick<Readout, "text" | "value">,
  name: string,
): { value: number; decimals: number }[] {
  if (readout.value !== undefined) {
    const written = numbersIn(readout.value);
    const whole = readout.value.trim() === readout.value.trim().match(NUMBER)?.[0];
    return written.length === 1 && whole ? written : [];
  }
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const named = new RegExp(`(?<![\\w])${escaped}(?![\\w])[ \\t:]*(${NUMBER.source})`, "g");
  return [...readout.text.matchAll(named)].flatMap((match) => numbersIn(match[1]!).slice(0, 1));
}

/** Whether a readout writes `value` for the series named `name` (see `writtenFor`). */
export function writesFor(
  readout: Pick<Readout, "text" | "value">,
  name: string,
  value: number,
): boolean {
  return writtenFor(readout, name).some((written) => isWritten(written, value));
}

/** Where a hover went, and the data under it. */
export interface HoverTarget {
  /** The pointer's client position, as the page received it. */
  pointer: Point;
  kind: ChartType;
  data: SeriesData | PointData;
  /** The readout's text before the move, if one was shown. */
  before?: string;
}

/**
 * Series 0's items a readout at the pointer may name: along x for lines
 * (those within 1.5 CSS px of the pointer's x, by the drawn x domain), and
 * within 4 CSS px both ways for points. Several items share a pixel in
 * dense charts, and libraries pick among them differently.
 */
export function eligible(drawn: Drawn, target: HoverTarget): number[] {
  const { plot, x: xDomain, y: yDomain } = drawn;
  if (!plot || !xDomain) return [];
  const [x0, x1] = xDomain;
  const perPixelX = (x1 - x0) / plot.width;
  const atX = x0 + (target.pointer.x - plot.left) * perPixelX;
  const xs = target.data.x;
  if (target.kind === "line" || target.kind === "area") {
    const reach = 1.5 * perPixelX;
    let lo = 0;
    let hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (xs[mid]! < atX - reach) lo = mid + 1;
      else hi = mid;
    }
    const out: number[] = [];
    for (let i = lo; i < xs.length && xs[i]! <= atX + reach; i++) out.push(i);
    return out;
  }
  if (!yDomain) return [];
  const [y0, y1] = yDomain;
  const ys = (target.data as PointData).y;
  const out: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    const px = plot.left + ((xs[i]! - x0) / (x1 - x0)) * plot.width;
    const py = plot.top + (1 - (ys[i]! - y0) / (y1 - y0)) * plot.height;
    if (Math.abs(px - target.pointer.x) <= 4 && Math.abs(py - target.pointer.y) <= 4) out.push(i);
  }
  return out;
}

/**
 * Which items the readout writes, the readout read once: for lines, series
 * 0's value for series 0's name (`writtenFor`), and where the readout
 * tells no value apart, every other series' value it writes by name, all
 * of the same item (a readout left from another item writes that item's
 * values, which the item under the pointer matches in every series only by
 * chance); for points, the point's y as the
 * readout's last number (every library's point readout ends with it:
 * ECharts' writes the value alone, the others x then y).
 */
function itemsRead(readout: Readout, target: HoverTarget): (i: number) => boolean {
  if (target.kind === "line" || target.kind === "area") {
    const data = target.data as SeriesData;
    const series = (name: string, ys: ArrayLike<number>) => ({
      written: writtenFor(readout, name),
      ys,
    });
    const read = [series(data.names[0]!, data.ys[0]!)];
    if (readout.value === undefined)
      for (let s = 1; s < data.names.length; s++) {
        const other = series(data.names[s]!, data.ys[s]!);
        if (other.written.length > 0) read.push(other);
      }
    return (i) =>
      read.every(({ written, ys }) => written.some((number) => isWritten(number, ys[i]!)));
  }
  const last = numbersIn(readout.text).at(-1);
  const ys = (target.data as PointData).y;
  return (i) => last !== undefined && isWritten(last, ys[i]!);
}

/**
 * The readout shows the hovered item: one of the items `eligible` names
 * (the one the library says it reads, where it says), written in the
 * readout as `itemsRead` says. Where the library names no item, a readout
 * that has not changed since before the move (`HoverTarget.before`) is
 * the last move's, whatever it writes.
 */
export function hovered(drawn: Drawn, target: HoverTarget): string | undefined {
  const readout = drawn.readout;
  if (!readout || readout.text.trim() === "") return "no readout shown";
  const under = eligible(drawn, target);
  if (under.length === 0) return "no item of series 0 under the pointer by the drawn domains";
  if (readout.index !== undefined) {
    if (!under.includes(readout.index))
      return `the readout names item ${readout.index}, not one under the pointer (${under[0]} to ${under[under.length - 1]})`;
    if (!itemsRead(readout, target)(readout.index))
      return `the readout "${readout.text}" does not write item ${readout.index}`;
    return undefined;
  }
  if (target.before !== undefined && readout.text === target.before)
    return `the readout "${readout.text}" has not changed since before the move`;
  if (under.some(itemsRead(readout, target))) return undefined;
  return `the readout "${readout.text}" writes none of the items under the pointer`;
}

/**
 * A network's nodes as a library last drew them (networks/page.ts): their
 * centers in client pixels, by node index, and its own hit rule for them.
 * Nodes later in the index are drawn above earlier ones (both libraries
 * measured draw nodes of one size in their order).
 */
export interface DrawnNodes {
  count: number;
  x(node: number): number;
  y(node: number): number;
  /** The node's circle as the library tests it. */
  radius(node: number): number;
  /**
   * Pixels beyond its circle within which a node is still picked when the
   * pointer is in none (Herceg's 4; 0 for a library that picks shapes
   * only), the nearest edge winning.
   */
  reach: number;
}

/**
 * The node a pointer at `pointer` is on by the library's rule: the topmost
 * node whose circle holds it, else the node whose edge is nearest within
 * `reach` (the later of two as near), else -1.
 */
export function nodeUnder(nodes: DrawnNodes, pointer: Point): number {
  let top = -1;
  let nearest = -1;
  let gapOf = nodes.reach;
  for (let node = 0; node < nodes.count; node++) {
    const gap =
      Math.hypot(pointer.x - nodes.x(node), pointer.y - nodes.y(node)) - nodes.radius(node);
    if (gap <= 0) top = node;
    else if (gap < gapOf || (gap === gapOf && node > nearest)) {
      nearest = node;
      gapOf = gap;
    }
  }
  return top >= 0 ? top : nearest;
}

/** What a network's readout names: a node by its index (`n<i>`), a link, or nothing. */
export type NetworkReading = { kind: "node"; node: number } | { kind: "link" } | { kind: "none" };

/**
 * Reads a network's readout: a link's names two nodes joined by "—", "→",
 * or ">" (Herceg's and ECharts' links); a node's names one.
 */
function networkReading(text: string): NetworkReading {
  const names = [...text.matchAll(/(?<![\w])n(\d+)(?![\w])/g)];
  if (names.length === 0) return { kind: "none" };
  if (names.length > 1 && /[—→>]/.test(text)) return { kind: "link" };
  return { kind: "node", node: Number(names[0]![1]) };
}

/**
 * Whether a readout shows the node under the pointer at the nodes' drawn
 * places (see `nodeUnder`); when no node is under it, what is wrong is
 * prefixed "no node", which a caller may count as a target lost rather
 * than a wrong frame.
 */
export function nodeHovered(nodes: DrawnNodes, text: string, pointer: Point): string | undefined {
  const under = nodeUnder(nodes, pointer);
  const reading = networkReading(text);
  if (under < 0)
    return reading.kind === "node"
      ? `no node is under the pointer, but the readout names n${reading.node}`
      : "no node is under the pointer";
  if (reading.kind !== "node")
    return `the readout ${reading.kind === "link" ? "names a link" : "names no node"}, not n${under}`;
  return reading.node === under ? undefined : `the readout names n${reading.node}, not n${under}`;
}

/**
 * A plane's view as drawn (a network's, or a map's): its middle in plane
 * units, the units a CSS pixel spans along each axis, and where the middle
 * is drawn, in client pixels. y runs down in both.
 */
export interface DrawnView {
  cx: number;
  cy: number;
  ux: number;
  uy: number;
  px: number;
  py: number;
}

/**
 * The view as `before` moved by a drag of (dx, dy) pixels: drawn about the
 * same pixel, its scale unchanged (within 0.1%), and its middle, in the
 * plane units `before` drew, moved against the drag, each axis within half
 * a pixel. With `refits` (a layout running, whose refits may change one
 * axis of a view that keeps the binding one), one axis's scale may change.
 */
export function planeMoved(
  drawn: DrawnView,
  before: DrawnView,
  dx: number,
  dy: number,
  refits = false,
): string | undefined {
  if (!near(drawn.px, before.px, 0.5) || !near(drawn.py, before.py, 0.5))
    return `the view's middle is drawn at (${drawn.px}, ${drawn.py}), not (${before.px}, ${before.py})`;
  const keptX = near(drawn.ux, before.ux, 0.001 * before.ux);
  const keptY = near(drawn.uy, before.uy, 0.001 * before.uy);
  if (refits ? !keptX && !keptY : !keptX || !keptY)
    return `the view's scale is ${drawn.ux} x ${drawn.uy} a pixel, not ${before.ux} x ${before.uy}`;
  const x = before.cx - dx * before.ux;
  const y = before.cy - dy * before.uy;
  if (!near(drawn.cx, x, 0.5 * before.ux) || !near(drawn.cy, y, 0.5 * before.uy))
    return `the view's middle is (${drawn.cx}, ${drawn.cy}), not (${x}, ${y})`;
  return undefined;
}

/**
 * The view as `before` zoomed at `pointer`, `inward` or out: the plane
 * point under the pointer stays there within half a pixel, both axes
 * scale alike (within 1%) and by at least 2% the way asked, so a second
 * point (the old middle) moves toward or away from the pointer by that
 * factor.
 */
export function planeZoomed(
  drawn: DrawnView,
  before: DrawnView,
  pointer: Point,
  inward: boolean,
): string | undefined {
  const fx = before.ux / drawn.ux;
  const fy = before.uy / drawn.uy;
  if (!(Math.abs(fx / fy - 1) <= 0.01)) return `the axes zoomed by ${fx} and ${fy}`;
  if (inward ? !(fx >= 1.02) : !(fx <= 1 / 1.02))
    return `zoomed by ${fx}, not ${inward ? "in" : "out"}`;
  // The plane point under the pointer before, drawn where now.
  const ax = before.cx + (pointer.x - before.px) * before.ux;
  const ay = before.cy + (pointer.y - before.py) * before.uy;
  const x = drawn.px + (ax - drawn.cx) / drawn.ux;
  const y = drawn.py + (ay - drawn.cy) / drawn.uy;
  if (!near(x, pointer.x, 0.5) || !near(y, pointer.y, 0.5))
    return `the point under the pointer moved to (${x}, ${y}), not (${pointer.x}, ${pointer.y})`;
  const mx = drawn.px + (before.cx - drawn.cx) / drawn.ux;
  const my = drawn.py + (before.cy - drawn.cy) / drawn.uy;
  const wantX = pointer.x + (before.px - pointer.x) * fx;
  const wantY = pointer.y + (before.py - pointer.y) * fy;
  if (!near(mx, wantX, 0.5) || !near(my, wantY, 0.5))
    return `the old middle is drawn at (${mx}, ${my}), not (${wantX}, ${wantY})`;
  return undefined;
}
