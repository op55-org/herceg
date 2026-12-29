import { mapValue } from "../lod/m4.ts";
import {
  clipOf,
  type Drawing,
  type PointGeometry,
  type Rect,
  type SvgElement,
} from "../scene/scene.ts";
import { escapeXml, markupOf, n } from "./markup.ts";
import { SYMBOLS, symbolBytes, symbolPath, traceSymbol } from "./symbols.ts";

/** Points of one shape, size, color, and opacity: circles drawn the fast way. */
function plain(mark: PointGeometry): boolean {
  return (
    mark.symbol === "circle" && !mark.radii && !mark.colors && !mark.opacities && !mark.symbols
  );
}

/** Point i's radius, shape, fill, and opacity, from its arrays or the series'. */
function styleOf(mark: PointGeometry, i: number) {
  return {
    r: mark.radii ? mark.radii[i]! : mark.radius,
    symbol: mark.symbols ? SYMBOLS[mark.symbols[i]!]! : mark.symbol,
    fill: mark.colors ? mark.colors.palette[mark.colors.index[i]!]! : mark.fill,
    opacity: mark.opacities ? mark.opacities[i]! : mark.fillOpacity,
  };
}

/**
 * Points grouped by fill: `order` lists point indexes color by color (none
 * means every point in order), and each group spans a range of it. Colors go
 * from the low end of the scale to the high, so higher values are drawn on top.
 */
export function fillGroups(mark: PointGeometry): {
  order: Uint32Array | undefined;
  groups: { fill: string; start: number; end: number }[];
} {
  const { colors, count } = mark;
  if (!colors) return { order: undefined, groups: [{ fill: mark.fill, start: 0, end: count }] };
  const { index, palette } = colors;
  // A counting sort by palette index.
  const starts = new Uint32Array(palette.length + 1);
  for (let i = 0; i < count; i++) starts[index[i]! + 1]!++;
  for (let c = 0; c < palette.length; c++) starts[c + 1]! += starts[c]!;
  const groups: { fill: string; start: number; end: number }[] = [];
  for (let c = 0; c < palette.length; c++) {
    if (starts[c + 1]! > starts[c]!)
      groups.push({ fill: palette[c]!, start: starts[c]!, end: starts[c + 1]! });
  }
  const order = new Uint32Array(count);
  const next = starts.slice(0, palette.length);
  for (let i = 0; i < count; i++) order[next[index[i]!]!++] = i;
  return { order, groups };
}

/** Path data of points `order[start..end)`, each in its own shape and size. */
function symbolsPath(
  mark: PointGeometry,
  order: Uint32Array | undefined,
  start: number,
  end: number,
): string {
  const c = mark.coords;
  let d = "";
  for (let k = start; k < end; k++) {
    const i = order ? order[k]! : k;
    const { r, symbol } = styleOf(mark, i);
    d += symbolPath(symbol, c[i * 2]!, c[i * 2 + 1]!, r);
  }
  return d;
}

/** From this many points on, exports write them in fewer bytes and shorter paths. */
export const DENSE = 2000;

/**
 * The same where long paths draw fastest (`SvgContext.longPaths`): resvg
 * draws fewer points faster as they are, and more as dots, which leave out
 * those in one place.
 */
const DENSE_LONG = 50_000;

/** Whether points are `from` or more and only their union shows: opaque, without rings. */
const isDense = (mark: PointGeometry, from: number) =>
  mark.count >= from && mark.opaque && !mark.ring && !mark.cloud;

/**
 * Points of a path where they are many. Safari, and macOS showing PDFs,
 * fill a path in time that grows with the square of its subpaths (10,000
 * circles take seconds, 100,000 minutes); other programs draw short paths
 * as fast as long ones.
 */
export const PER_PATH = 50;

/** Dots of one color and radius: x, y per dot in tenths of a pixel, row by row. */
export interface DotRun {
  fill: string;
  radius: number;
  places: Int32Array;
}

/** Tenths of a pixel dots stand within, either way: far past any page. */
const REACH = 2 ** 20;
/** What a dot's key counts in: rows of places, and sizes of rows. */
const ROW = 2 * REACH;
const SIZE = ROW * ROW;

/** A coordinate as a dot's key holds it. */
const tenths = (value: number) => Math.max(0, Math.min(ROW - 1, Math.round(value * 10) + REACH));

/**
 * Many opaque circles as dots, low values first; undefined for other
 * points. Circles of one color look the same in any order, and those of
 * one size in one place, to the tenth of a pixel paths are written to, as
 * one of them: each place is there once.
 */
export function dotRuns(mark: PointGeometry, from = DENSE): DotRun[] | undefined {
  // Keys hold a radius of up to 204.7 px in their 53 bits beside two coordinates.
  if (!isDense(mark, from) || mark.symbol !== "circle" || mark.symbols || mark.radius > 200)
    return undefined;
  const { coords, radii } = mark;
  const { order, groups } = fillGroups(mark);
  const runs: DotRun[] = [];
  for (const { fill, start, end } of groups) {
    const keys = new Float64Array(end - start);
    for (let k = start; k < end; k++) {
      const i = order ? order[k]! : k;
      const size = radii ? Math.round(radii[i]! * 10) : 0;
      keys[k - start] = size * SIZE + tenths(coords[i * 2 + 1]!) * ROW + tenths(coords[i * 2]!);
    }
    keys.sort();
    for (let first = 0, to = 0; first < keys.length; first = to) {
      const size = Math.floor(keys[first]! / SIZE);
      while (to < keys.length && keys[to]! < (size + 1) * SIZE) to++;
      const places = new Int32Array((to - first) * 2);
      let count = 0;
      for (let k = first; k < to; k++) {
        if (k > first && keys[k] === keys[k - 1]) continue;
        const key = keys[k]! - size * SIZE;
        places[count++] = (key % ROW) - REACH;
        places[count++] = Math.floor(key / ROW) - REACH;
      }
      const radius = radii ? size / 10 : mark.radius;
      runs.push({ fill, radius, places: places.subarray(0, count) });
    }
  }
  return runs;
}

/**
 * Many opaque points as markup of short paths: circles as dots, lines of
 * no length with round caps, a fifth of the text of arcs; other symbols
 * filled. Undefined for points drawn as `pointElements` says. Only for
 * exports: a live chart updates the elements it holds, one per color.
 */
function denseMarkup(mark: PointGeometry, longPaths = false): string | undefined {
  const from = longPaths ? DENSE_LONG : DENSE;
  if (!isDense(mark, from)) return undefined;
  const per = longPaths ? mark.count : PER_PATH;
  const runs = dotRuns(mark, from);
  const parts: string[] = [];
  if (!runs) {
    const { order, groups } = fillGroups(mark);
    for (const { fill, start, end } of groups) {
      parts.push(`<g fill="${escapeXml(fill)}">`);
      for (let k = start; k < end; k += per)
        parts.push(`<path d="${symbolsPath(mark, order, k, Math.min(end, k + per))}"/>`);
      parts.push("</g>");
    }
    return parts.join("");
  }
  for (const { fill, radius, places } of runs) {
    parts.push(
      `<g fill="none" stroke="${escapeXml(fill)}" stroke-width="${n(+n(radius) * 2)}" stroke-linecap="round">`,
    );
    for (let i = 0; i < places.length; i += 2) {
      const [x, y] = [places[i]!, places[i + 1]!];
      // Dots scale with an SVG whose lines keep their width (`strokeScaling`).
      if (i % (per * 2) === 0)
        parts.push(`${i ? '"/>' : ""}<path vector-effect="none" d="M${x / 10} ${y / 10}h0`);
      else parts.push(`m${(x - places[i - 2]!) / 10} ${(y - places[i - 1]!) / 10}h0`);
    }
    parts.push('"/></g>');
  }
  return parts.join("");
}

/**
 * Encoded points: opaque ones as a path per color, others one by one, in
 * row order, so overlaps darken.
 */
function encodedElements(mark: PointGeometry): SvgElement[] {
  if (mark.opaque && !mark.ring) {
    const { order, groups } = fillGroups(mark);
    return groups.map(({ fill, start, end }) => ({
      tag: "path",
      attributes: { d: symbolsPath(mark, order, start, end), fill },
    }));
  }
  const c = mark.coords;
  return Array.from({ length: mark.count }, (_, i) => {
    const { r, symbol, fill, opacity } = styleOf(mark, i);
    return {
      tag: "path",
      attributes: {
        d: symbolPath(symbol, c[i * 2]!, c[i * 2 + 1]!, r),
        fill,
        "fill-opacity": String(opacity),
        ...ringAttributes(mark),
      },
    };
  });
}

/**
 * SVG attributes of a points' ring, if they have one. Joins are round in every
 * renderer, so corners reach no farther than half the ring's width.
 */
function ringAttributes(mark: PointGeometry): Record<string, string> {
  if (!mark.ring) return {};
  return {
    stroke: mark.ring.color,
    "stroke-width": String(mark.ring.width),
    "stroke-linejoin": "round",
    ...(mark.ring.opacity !== undefined && { "stroke-opacity": String(mark.ring.opacity) }),
  };
}

/**
 * Sets the style of points' rings on a canvas, which every point shares and
 * nothing else painting them changes: once, before the first is stroked.
 */
function ringStyle(context: CanvasRenderingContext2D, mark: PointGeometry): void {
  if (!mark.ring) return;
  context.strokeStyle = mark.ring.color;
  context.lineWidth = mark.ring.width;
  context.lineJoin = "round";
}

/** Strokes a point's ring on a canvas, after its fill at opacity `alpha`. */
function strokeRing(context: CanvasRenderingContext2D, mark: PointGeometry, alpha: number): void {
  const opacity = mark.ring!.opacity ?? 1;
  if (opacity !== alpha) context.globalAlpha = opacity;
  context.stroke();
}

/**
 * Bytes of the longest path Chrome paints (see render/large.ts). More
 * opaque points are filled in several, which shows only where their edges
 * share pixels.
 */
const LONGEST = 2 ** 24 - 2 ** 17;

/** Fills the points traced so far, and starts another path. */
function fillSoFar(context: CanvasRenderingContext2D): void {
  context.fill();
  context.beginPath();
}

function paintEncoded(context: CanvasRenderingContext2D, mark: PointGeometry): void {
  const c = mark.coords;
  if (mark.opaque && !mark.ring) {
    const { order, groups } = fillGroups(mark);
    for (const { fill, start, end } of groups) {
      context.fillStyle = fill;
      context.beginPath();
      // Filled only: the symbols are left open, which the fill closes.
      let bytes = 0;
      for (let k = start; k < end; k++) {
        const i = order ? order[k]! : k;
        const { r, symbol } = styleOf(mark, i);
        const more = symbolBytes(symbol);
        bytes += more;
        if (bytes > LONGEST) {
          fillSoFar(context);
          bytes = more;
        }
        traceSymbol(context, symbol, c[i * 2]!, c[i * 2 + 1]!, r, true);
      }
      context.fill();
    }
    return;
  }
  ringStyle(context, mark);
  for (let i = 0; i < mark.count; i++) {
    const { r, symbol, fill, opacity } = styleOf(mark, i);
    context.globalAlpha = opacity;
    context.fillStyle = fill;
    context.beginPath();
    traceSymbol(context, symbol, c[i * 2]!, c[i * 2 + 1]!, r);
    context.fill();
    if (mark.ring) strokeRing(context, mark, opacity);
  }
  context.globalAlpha = 1;
}

/**
 * Circles of a translucent series, one element each so overlaps composite;
 * the inherited `fill-opacity` of their group applies to each circle.
 */
function pointCircles(mark: PointGeometry): string {
  const c = mark.coords;
  const r = n(mark.radius);
  let out = "";
  for (let i = 0; i < mark.count; i++)
    out += `<circle cx="${n(c[i * 2]!)}" cy="${n(c[i * 2 + 1]!)}" r="${r}"/>`;
  return out;
}

/** All circles of an opaque series as one path of arcs. */
function pointPath(mark: PointGeometry): string {
  const c = mark.coords;
  const r = n(mark.radius);
  // Across twice the radius as written (see draw/symbols.ts).
  const d2 = n(+r * 2);
  let d = "";
  for (let i = 0; i < mark.count; i++) {
    d += `M${n(c[i * 2]! - mark.radius)} ${n(c[i * 2 + 1]!)}a${r} ${r} 0 1 0 ${d2} 0a${r} ${r} 0 1 0 -${d2} 0`;
  }
  return d;
}

function paintPoints(context: CanvasRenderingContext2D, mark: PointGeometry): void {
  if (!plain(mark)) {
    paintEncoded(context, mark);
    return;
  }
  const c = mark.coords;
  const r = mark.radius;
  context.globalAlpha = mark.fillOpacity;
  context.fillStyle = mark.fill;
  if (!mark.opaque || mark.ring) {
    // One fill per point so overlapping translucent points darken, as in SVG.
    ringStyle(context, mark);
    for (let i = 0; i < mark.count; i++) {
      context.beginPath();
      context.arc(c[i * 2]!, c[i * 2 + 1]!, r, 0, Math.PI * 2);
      context.fill();
      if (!mark.ring) continue;
      strokeRing(context, mark, mark.fillOpacity);
      context.globalAlpha = mark.fillOpacity;
    }
    context.globalAlpha = 1;
    return;
  }
  context.beginPath();
  const most = Math.floor(LONGEST / symbolBytes("circle"));
  for (let i = 0; i < mark.count; i++) {
    if (i && i % most === 0) fillSoFar(context);
    const x = c[i * 2]!;
    const y = c[i * 2 + 1]!;
    context.moveTo(x + r, y);
    context.arc(x, y, r, 0, Math.PI * 2);
  }
  context.fill();
  context.globalAlpha = 1;
}

/**
 * Places a cloud's points on the CPU: the fallback when no GPU painter can
 * draw it. Points whose disc and ring miss the plot are left out, as by the
 * mark.
 */
export function placeCloud(mark: PointGeometry, plot: Rect): PointGeometry {
  const { cloud, ...placed } = mark;
  const { x, y, rows, places, start, end, xMap, yMap, looks } = cloud!;
  const { margin = Number.POSITIVE_INFINITY } = cloud!;
  const length = end - start;
  const coords = new Float32Array(length * 2);
  const drawn = new Uint32Array(length);
  const radii = looks?.radius && new Float32Array(length);
  const palette = looks?.palette;
  const index = palette && new (palette.length > 256 ? Float32Array : Uint8ClampedArray)(length);
  const opacities = looks?.opacity && new Float32Array(length);
  const symbols = looks?.shape && new Uint8ClampedArray(length);
  const reach = cloud!.shapes?.reach ?? 1;
  const edge = (mark.ring?.width ?? 0) / 2;
  let count = 0;
  for (let k = start; k < end; k++) {
    const row = rows ? rows[k]! : k;
    const radius = radii ? looks!.radius!(row) : mark.radius;
    const tone = looks?.color ? looks.color(row) : 0;
    const opacity = opacities ? looks!.opacity!(row) : 1;
    const shape = symbols ? looks!.shape!(row) : 0;
    if (!(radius > 0 && tone >= 0 && opacity >= 0 && shape >= 0)) continue;
    const r = Math.min(radius * reach + edge, margin);
    const vx = places?.x ? places.x(row) : x[row]!;
    const vy = places?.y ? places.y(row) : y[row]!;
    if (!(Number.isFinite(vx) && Number.isFinite(vy))) continue;
    if ((xMap.log && vx <= 0) || (yMap.log && vy <= 0)) continue;
    const px = mapValue(xMap, vx);
    const py = mapValue(yMap, vy);
    if (px < plot.x - r || px > plot.x + plot.width + r) continue;
    if (py < plot.y - r || py > plot.y + plot.height + r) continue;
    coords[count * 2] = px;
    coords[count * 2 + 1] = py;
    drawn[count] = row;
    if (radii) radii[count] = radius;
    if (index) index[count] = tone;
    if (opacities) opacities[count] = opacity * mark.fillOpacity;
    if (symbols) symbols[count] = shape;
    count++;
  }
  return {
    ...placed,
    coords,
    count,
    rows: drawn,
    ...(looks && { radii, opacities, symbols, colors: palette && { index: index!, palette } }),
  };
}

/** Opaque points as one path; translucent points need a circle each (markup). */
function pointElements(mark: PointGeometry): SvgElement[] | undefined {
  if (mark.cloud) return [];
  if (!plain(mark)) return encodedElements(mark);
  if (!mark.opaque || mark.ring) return undefined;
  return [{ tag: "path", attributes: { d: pointPath(mark), fill: mark.fill } }];
}

/**
 * Points. Clouds (large series left to a GPU painter) are only drawn on a
 * canvas; scenes for SVG never contain them.
 */
export const pointDrawing: Drawing<PointGeometry> = {
  size: (mark) => mark.count,
  elements: pointElements,
  svg(mark, { longPaths }) {
    const dense = denseMarkup(mark, longPaths);
    if (dense !== undefined) return dense;
    const elements = pointElements(mark);
    return elements
      ? markupOf(elements)
      : `<g fill="${escapeXml(mark.fill)}" fill-opacity="${mark.fillOpacity}"${mark.ring ? ` stroke="${escapeXml(mark.ring.color)}" stroke-width="${mark.ring.width}"${mark.ring.opacity === undefined ? "" : ` stroke-opacity="${mark.ring.opacity}"`}` : ""}>${pointCircles(mark)}</g>`;
  },
  canvas(context, mark, { plot: within, pixelRatio, clouds, scene }) {
    if (!mark.cloud) return paintPoints(context, mark);
    const { width, height } = scene;
    const plot = clipOf(mark) === "plot" ? within : { x: 0, y: 0, width, height };
    if (clouds.defer && mark.cloud.waits) return;
    const owner = clouds.owner ?? context.canvas;
    if (!clouds.painter?.paint(context, mark, plot, pixelRatio, owner, clouds.more))
      paintPoints(context, placeCloud(mark, plot));
  },
};
