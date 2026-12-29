// Scene to PDF: the same drawing as the static SVG (render/svg.ts), as
// vector paths, text in the standard PDF fonts, and images for rasters.
//
// Geometry is drawn by a switch on its kind here rather than by a `pdf`
// member of each drawing. Marks import their drawings, so whatever a drawing
// holds ships in every bundle that uses the mark, while PDF output is rare
// and usually server-side; this way only `herceg/pdf` carries it. The cost
// is that this module knows the built-in geometry kinds: the switch is
// checked against `MarkGeometry` at compile time, and other kinds (from
// third-party drawings) are refused with an error.

import { arcSweep, sectorsByColor, traceArcs } from "../draw/arc.ts";
import { traceArea, traceAreaOutline } from "../draw/area.ts";
import { traceSegments } from "../draw/connectors.ts";
import { type FaceSink, faceRuns, traceFace, traceOutline } from "../draw/faces.ts";
import { hasIsolated, traceLine } from "../draw/line.ts";
import { KAPPA, type PathSink } from "../draw/markup.ts";
import { DENSE, dotRuns, fillGroups, PER_PATH, placeCloud } from "../draw/point.ts";
import { tracePolygon } from "../draw/polygons.ts";
import { thinDecimals, traceRects, traceSides } from "../draw/rect.ts";
import { ruleLabel } from "../draw/rule.ts";
import { MIDDLE_TO_BASELINE, shapeLines } from "../draw/shapes.ts";
import { tracePath } from "../draw/svg-path.ts";
import { SYMBOLS, symbolPath } from "../draw/symbols.ts";
import { parseFont } from "../layout/text.ts";
import { isLightColor } from "../scale/color.ts";
import { cssColor } from "../scale/css-color.ts";
import { mixInto } from "../scale/mix.ts";
import { gridLines } from "../scene/grid.ts";
import { eachPainted, type GridBatch } from "../scene/paint.ts";
import {
  clipOf,
  type Geometry,
  type GuideItem,
  type MarkGeometry,
  type Panel,
  type PointGeometry,
  plotCuts,
  type RampItem,
  type RasterCells,
  type Rect,
  type Scene,
} from "../scene/scene.ts";
import type { ResolvedHalo } from "../style/style.ts";
import { surface, type Theme } from "../theme.ts";
import { type DocumentInfo, language, literal, num, PdfPage, PdfWriter } from "./pdf-document.ts";
import type { PdfFontResolver } from "./pdf-font-embed.ts";
import { encodeText, type PdfFont, standardFont, textWidth } from "./pdf-fonts.ts";

/** Most pixels a heatmap image grows to when its cells are repeated (as many as heatmaps have cells). */
const MAX_IMAGE_PIXELS = 4_194_304;

/** Collects path operators; a move is written only once a segment follows it. */
class PathBuilder {
  operators = "";
  #move = "";
  /** The current point and where its subpath started, as arcs need them. */
  #x = Number.NaN;
  #y = Number.NaN;
  #startX = Number.NaN;
  #startY = Number.NaN;
  /** Decimals of x and of y, more along the axis of bars too thin for two (`thinDecimals`). */
  readonly #dx: number;
  readonly #dy: number;

  constructor(dx = 2, dy = 2) {
    this.#dx = dx;
    this.#dy = dy;
  }

  #at(x: number, y: number): string {
    return `${num(x, this.#dx)} ${num(y, this.#dy)}`;
  }

  moveTo(x: number, y: number): void {
    this.#move = `${this.#at(x, y)} m\n`;
    this.#x = this.#startX = x;
    this.#y = this.#startY = y;
  }

  #segment(operators: string): void {
    this.operators += this.#move + operators;
    this.#move = "";
  }

  lineTo(x: number, y: number): void {
    this.#segment(`${this.#at(x, y)} l\n`);
    this.#x = x;
    this.#y = y;
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    this.#segment(`${this.#at(x1, y1)} ${this.#at(x2, y2)} ${this.#at(x, y)} c\n`);
    this.#x = x;
    this.#y = y;
  }

  closePath(): void {
    // A subpath of one point stays empty rather than becoming a dot.
    if (this.#move) this.#move = "";
    else if (this.operators) this.operators += "h\n";
    this.#x = this.#startX;
    this.#y = this.#startY;
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.#move = "";
    this.operators += `${this.#at(x, y)} ${this.#at(width, height)} re\n`;
    this.#x = this.#startX = x;
    this.#y = this.#startY = y;
  }

  /** A circular arc as on a canvas, in cubic curves of at most a quarter turn. */
  arc(cx: number, cy: number, r: number, a0: number, a1: number, counterclockwise = false): void {
    const x = cx + r * Math.cos(a0);
    const y = cy + r * Math.sin(a0);
    if (Number.isNaN(this.#x)) this.moveTo(x, y);
    else if (Math.abs(x - this.#x) > 0.01 || Math.abs(y - this.#y) > 0.01) this.lineTo(x, y);
    const sweep = arcSweep(a0, a1, counterclockwise);
    const parts = Math.ceil(sweep / (Math.PI / 2));
    const step = (counterclockwise ? -sweep : sweep) / parts;
    // Control points along the tangents, 4/3 tan(step / 4) radii away.
    const k = (4 / 3) * Math.tan(step / 4);
    for (let i = 0; i < parts; i++) {
      const [c0, s0] = [Math.cos(a0 + step * i), Math.sin(a0 + step * i)];
      const [c1, s1] = [Math.cos(a0 + step * (i + 1)), Math.sin(a0 + step * (i + 1))];
      this.bezierCurveTo(
        cx + r * (c0 - k * s0),
        cy + r * (s0 + k * c0),
        cx + r * (c1 + k * s1),
        cy + r * (s1 - k * c1),
        cx + r * c1,
        cy + r * s1,
      );
    }
  }

  circle(x: number, y: number, r: number): void {
    const k = r * KAPPA;
    this.moveTo(x + r, y);
    this.bezierCurveTo(x + r, y + k, x + k, y + r, x, y + r);
    this.bezierCurveTo(x - k, y + r, x - r, y + k, x - r, y);
    this.bezierCurveTo(x - r, y - k, x - k, y - r, x, y - r);
    this.bezierCurveTo(x + k, y - r, x + r, y - k, x + r, y);
    this.closePath();
  }

  roundedRect(x: number, y: number, width: number, height: number, radius: number): void {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    const k = r * (1 - KAPPA);
    const right = x + width;
    const bottom = y + height;
    this.moveTo(x + r, y);
    this.lineTo(right - r, y);
    this.bezierCurveTo(right - k, y, right, y + k, right, y + r);
    this.lineTo(right, bottom - r);
    this.bezierCurveTo(right, bottom - k, right - k, bottom, right - r, bottom);
    this.lineTo(x + r, bottom);
    this.bezierCurveTo(x + k, bottom, x, bottom - k, x, bottom - r);
    this.lineTo(x, y + r);
    this.bezierCurveTo(x, y + k, x + k, y, x + r, y);
    this.closePath();
  }
}

/**
 * The fraction of their opacity what is painted now is drawn at: below 1
 * while a faded drawing's geometry (a highlight's dimmed rows) is painted.
 */
let fade = 1;

/** Past the page as far as anything is drawn, for cutting holes out of everything else. */
const HOLE = 1e5;

/** Channels from 0 to 1 and alpha times `opacity`; undefined when nothing would show. */
function color(css: string, opacity = 1): [number, number, number, number] | undefined {
  if (css === "none") return undefined;
  const rgba = cssColor(css);
  if (!rgba) {
    throw new TypeError(
      `PDF export cannot read the color ${JSON.stringify(css)}; use hex, rgb(), hsl(), or a CSS color name`,
    );
  }
  const alpha = Math.min(1, Math.max(0, rgba[3] * opacity * fade));
  if (!(alpha > 0)) return undefined;
  const channel = (value: number) => Math.min(1, Math.max(0, value / 255));
  return [channel(rgba[0]), channel(rgba[1]), channel(rgba[2]), alpha];
}

function rgb(c: readonly number[]): string {
  return `${num(c[0]!, 3)} ${num(c[1]!, 3)} ${num(c[2]!, 3)}`;
}

interface PaintStyle {
  fill?: string | undefined;
  fillOpacity?: number | undefined;
  stroke?: string | undefined;
  strokeWidth?: number | undefined;
  strokeOpacity?: number | undefined;
  dash?: readonly number[] | undefined;
  /** How far into the dash pattern the path begins. */
  dashOffset?: number | undefined;
  /** Default "butt", as in SVG. */
  cap?: "butt" | "round";
  /** Default "miter", as in SVG. */
  join?: "miter" | "round";
  /** Fill with the even-odd rule rather than nonzero winding. */
  evenOdd?: boolean;
}

/**
 * Opens a graphics state painting with `style` and returns the operators
 * that paint a path with it, or undefined (and opens nothing) when it would
 * paint nothing. The caller closes the state with "Q".
 */
function begin(page: PdfPage, style: PaintStyle): ("f" | "f*" | "S")[] | undefined {
  const fill = style.fill === undefined ? undefined : color(style.fill, style.fillOpacity);
  // PDF draws a width of 0 as the thinnest visible line, SVG draws nothing.
  const raw = style.strokeWidth ?? 1;
  const width = num(raw, 3);
  const stroke =
    style.stroke === undefined || !(Number.isFinite(raw) && Number(width) > 0)
      ? undefined
      : color(style.stroke, style.strokeOpacity);
  if (!fill && !stroke) return undefined;
  let state = "q";
  const fillAlpha = fill?.[3] ?? 1;
  const strokeAlpha = stroke?.[3] ?? 1;
  if (fillAlpha < 1 || strokeAlpha < 1) state += ` /${page.opacity(fillAlpha, strokeAlpha)} gs`;
  if (fill) state += ` ${rgb(fill)} rg`;
  if (stroke) {
    state += ` ${rgb(stroke)} RG ${width} w ${style.cap === "round" ? 1 : 0} J`;
    // SVG's default miter limit is 4; PDF's is 10.
    state += style.join === "round" ? " 1 j" : " 0 j 4 M";
    // Patterns SVG cannot draw (all zeros, negative lengths) draw solid
    // lines; PDF rejects a pattern of zeros.
    const dash = style.dash?.every(Number.isFinite) ? style.dash.map((d) => num(d, 3)) : [];
    if (dash.some((d) => Number(d) > 0) && dash.every((d) => Number(d) >= 0)) {
      // PDF's phase is a distance into the pattern, never negative.
      const period = dash.reduce((sum, d) => sum + Number(d), 0) * (dash.length % 2 ? 2 : 1);
      const phase = (((style.dashOffset ?? 0) % period) + period) % period;
      state += ` [${dash.join(" ")}] ${num(phase, 3)} d`;
    }
  }
  page.write(`${state}\n`);
  // Filled and stroked paths are painted twice rather than with "B", which
  // knocks the fill out under a translucent stroke instead of compositing
  // the stroke over it as SVG does.
  const filled = style.evenOdd ? "f*" : "f";
  return fill && stroke ? [filled, "S"] : fill ? [filled] : ["S"];
}

/**
 * Subpaths and points a path of opaque strokes holds at most. PDFium, which
 * Chrome shows PDFs with, draws a path until it has crossed some 4 million
 * pixels and leaves out the rest without a word: 45,000 error bars 20
 * pixels high.
 */
const [PATH_RUNS, PATH_POINTS] = [1000, 20_000];

/**
 * An opaque stroke's path as several that look alike: cut between subpaths,
 * and with round caps and no dash (`round`) inside long open ones too.
 */
function shortStrokes(operators: string, round: boolean): string[] {
  const within = round && !operators.includes("h\n");
  const paths = [""];
  let [runs, points, last] = [0, 0, ""];
  for (const line of operators.split("\n")) {
    if (!line) continue;
    const move = line.endsWith("m");
    const full = points >= PATH_POINTS;
    if (move ? full || runs === PATH_RUNS : full && within) {
      paths.push(move ? "" : `${last.split(" ").slice(-3, -1).join(" ")} m\n`);
      runs = points = 0;
    }
    if (move) runs++;
    points++;
    paths[paths.length - 1] += `${line}\n`;
    last = line;
  }
  return paths;
}

function paint(page: PdfPage, path: PathBuilder, style: PaintStyle): void {
  if (!path.operators) return;
  const operators = begin(page, style);
  if (!operators) return;
  const cut = style.fill === undefined && color(style.stroke!, style.strokeOpacity)?.[3] === 1;
  const paths = cut
    ? shortStrokes(path.operators, style.cap === "round" && !style.dash?.length)
    : [path.operators];
  for (const operator of operators)
    for (const traced of paths) page.write(`${traced}${operator}\n`);
  page.write("Q\n");
}

/** Boxes as one path. */
function paintBoxes(page: PdfPage, boxes: readonly Rect[], style: PaintStyle): void {
  const path = new PathBuilder();
  for (const { x, y, width, height } of boxes) path.rect(x, y, width, height);
  paint(page, path, style);
}

/** Cells as rectangles at their edges (see draw/raster.ts), those of one color filled as one path. */
function paintCells(page: PdfPage, { count, boxes, colors }: RasterCells): void {
  const paths = new Map<number, PathBuilder>();
  for (let k = 0; k < count; k++) {
    const at = k * 4;
    if (colors[at + 3] === 0) continue;
    const key =
      ((colors[at]! << 24) | (colors[at + 1]! << 16) | (colors[at + 2]! << 8) | colors[at + 3]!) >>>
      0;
    let path = paths.get(key);
    if (!path) {
      path = new PathBuilder();
      paths.set(key, path);
    }
    // By their edges rather than a corner and a size, so that neighbors share theirs.
    const [x0, y0, x1, y1] = [boxes[at]!, boxes[at + 1]!, boxes[at + 2]!, boxes[at + 3]!];
    path.moveTo(x0, y0);
    path.lineTo(x1, y0);
    path.lineTo(x1, y1);
    path.lineTo(x0, y1);
    path.closePath();
  }
  for (const [key, path] of paths) {
    const hex = (key >>> 8).toString(16).padStart(6, "0");
    paint(page, path, { fill: `#${hex}`, fillOpacity: (key & 255) / 255 });
  }
}

/** How far below the text's `y` its alphabetic baseline lies, in font sizes. */
const BASELINE = {
  // As for text of custom marks (draw/shapes.ts).
  middle: MIDDLE_TO_BASELINE,
  // Helvetica's cap height: capitals and digits hang from `y`.
  hanging: 0.72,
  alphabetic: 0,
};

interface TextStyle {
  font: PdfFont | { family: string; bold: boolean };
  size: number;
  fill: string;
  opacity?: number;
  anchor?: "start" | "middle" | "end";
  baseline: keyof typeof BASELINE;
  /** Degrees, clockwise, around (x, y). */
  angle?: number;
  /** Slanted, as an oblique face is: the faces PDF draws with have no italics. */
  italic?: boolean;
  halo?: ResolvedHalo | undefined;
}

/** How far oblique glyphs lean: tan(12°), as browsers synthesize obliques. */
const OBLIQUE = 0.2126;

function textFont(page: PdfPage, family: string, bold: boolean): TextStyle["font"] {
  return page.resolver ? { family, bold } : standardFont(family, bold);
}

function text(page: PdfPage, content: string, x: number, y: number, style: TextStyle): void {
  const resolved =
    typeof style.font === "string"
      ? undefined
      : page.resolver!.resolve(content, style.font.family, style.font.bold);
  const encoded = resolved ? "" : encodeText(content);
  if (resolved ? !resolved.runs.length : !encoded) return;
  const fill = color(style.fill, style.opacity);
  // A halo fades with its text, as in SVG and on a canvas.
  const halo = style.halo && color(style.halo.color, style.halo.opacity * (style.opacity ?? 1));
  // Text of no fill may still draw its halo (a label part's, drawn before every part's fill).
  if (!fill && !halo) return;
  const radians = ((style.angle ?? 0) * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const along =
    (style.anchor === "middle" ? 0.5 : style.anchor === "end" ? 1 : 0) *
    (resolved?.width ?? textWidth(encoded, style.font as PdfFont)) *
    style.size;
  const baseline = resolved
    ? style.baseline === "hanging"
      ? resolved.capHeight
      : style.baseline === "middle"
        ? resolved.capHeight / 2
        : 0
    : BASELINE[style.baseline];
  const down = baseline * style.size;
  const ox = x - along * cos - down * sin;
  const oy = y - along * sin + down * cos;
  // The page's y axis points down, so the text matrix flips glyphs upright.
  const spans = resolved?.runs.map((run) => ({
    font: run.face,
    encoded: run.face.encode(run.glyphs),
    width: run.width,
  })) ?? [{ font: style.font as PdfFont, encoded: literal(encoded), width: 0 }];
  // Glyph space leans right for oblique text, before the turn.
  const lean = style.italic ? OBLIQUE : 0;
  const show = (mode: number) => {
    let out = "";
    let offset = 0;
    for (const span of spans) {
      const precision = resolved ? 6 : 2;
      out += `BT /${page.font(span.font)} ${num(style.size, precision)} Tf ${mode} Tr ${num(cos, precision)} ${num(sin, precision)} ${num(sin + lean * cos, precision)} ${num(lean * sin - cos, precision)} ${num(ox + offset * cos, precision)} ${num(oy + offset * sin, precision)} Tm ${span.encoded} Tj ET\n`;
      offset += span.width * style.size;
    }
    return out;
  };
  let out = "q";
  const fillAlpha = fill?.[3] ?? 1;
  const haloAlpha = halo?.[3] ?? 1;
  if (fillAlpha < 1 || haloAlpha < 1) out += ` /${page.opacity(fillAlpha, haloAlpha)} gs`;
  if (fill) out += ` ${rgb(fill)} rg`;
  // The halo is the glyphs' outline, drawn first so the fill covers its
  // inner half. Its replacement text is empty, so readers that honor
  // replacement text in marked content (a PDF 1.5 feature; MuPDF does,
  // macOS Preview does not) copy and search the label once. Other readers
  // ignore the entry, which leaves the document valid PDF 1.4.
  if (halo)
    out += ` ${rgb(halo)} RG ${num(style.halo!.width)} w 1 j\n/Span << /ActualText () >> BDC ${show(1).trim()} EMC\n`;
  else out += "\n";
  page.write(`${out}${fill ? show(0) : ""}Q\n`);
}

/**
 * `content` as `text` draws it, a line each as "\n" breaks it, each
 * `lineHeight` below the last in the text's turn: the first at (x, y), or
 * with `centered`, the lines' middle.
 */
function textLines(
  page: PdfPage,
  content: string,
  x: number,
  y: number,
  style: TextStyle,
  lineHeight: number,
  centered = false,
): void {
  const lines = content.split("\n");
  const radians = ((style.angle ?? 0) * Math.PI) / 180;
  lines.forEach((line, i) => {
    const down = (i - (centered ? (lines.length - 1) / 2 : 0)) * lineHeight;
    text(page, line, x - down * Math.sin(radians), y + down * Math.cos(radians), style);
  });
}

/** A path sink that moves everything it is given by (dx, dy). */
function shifted(sink: PathBuilder, dx: number, dy: number): PathSink {
  return {
    moveTo: (x, y) => sink.moveTo(x + dx, y + dy),
    lineTo: (x, y) => sink.lineTo(x + dx, y + dy),
    bezierCurveTo: (x1, y1, x2, y2, x, y) =>
      sink.bezierCurveTo(x1 + dx, y1 + dy, x2 + dx, y2 + dy, x + dx, y + dy),
    closePath: () => sink.closePath(),
    rect: (x, y, width, height) => sink.rect(x + dx, y + dy, width, height),
  };
}

/**
 * Opaque points a path holds: many are drawn in short paths (macOS' viewers
 * take the square of a path's length, see draw/point.ts), but in one where
 * they are faded together, which paths over each other would show through.
 */
const perPath = (mark: PointGeometry) =>
  mark.count >= DENSE && fade === 1 ? PER_PATH : mark.count;

/**
 * Points encoding fields, as the SVG and canvas renderers draw them: opaque
 * ones one path per color, low values first; translucent ones one by one.
 */
function paintEncoded(page: PdfPage, mark: PointGeometry): void {
  const c = mark.coords;
  const point = (i: number, path: PathBuilder) => {
    const r = mark.radii ? mark.radii[i]! : mark.radius;
    const symbol = mark.symbols ? SYMBOLS[mark.symbols[i]!]! : mark.symbol;
    tracePath(symbolPath(symbol, c[i * 2]!, c[i * 2 + 1]!, r), path);
  };
  if (mark.opaque && !mark.ring) {
    const { order, groups } = fillGroups(mark);
    const per = perPath(mark);
    for (const { fill, start, end } of groups) {
      // An empty group (a mark whose points are all missing) checks no color.
      if (start === end || !begin(page, { fill, fillOpacity: mark.fillOpacity })) continue;
      for (let k = start; k < end; k += per) {
        const path = new PathBuilder();
        for (let j = k; j < Math.min(end, k + per); j++) point(order ? order[j]! : j, path);
        page.write(`${path.operators}f\n`);
      }
      page.write("Q\n");
    }
    return;
  }
  for (let i = 0; i < mark.count; i++) {
    const path = new PathBuilder();
    point(i, path);
    paint(page, path, {
      fill: mark.colors ? mark.colors.palette[mark.colors.index[i]!]! : mark.fill,
      fillOpacity: mark.opacities ? mark.opacities[i]! : mark.fillOpacity,
      ...ringStyle(mark),
    });
  }
}

/** The paint style of a points' ring, if they have one. */
function ringStyle(mark: PointGeometry): PaintStyle {
  const { ring } = mark;
  return ring
    ? { stroke: ring.color, strokeWidth: ring.width, strokeOpacity: ring.opacity, join: "round" }
    : {};
}

/**
 * A dot of a line with round caps. PDFium, which Chrome shows PDFs with,
 * draws a line of no length a pixel longer than its caps, whatever the
 * scale: this one is a hundredth of a CSS pixel long.
 */
const dot = (x: number, y: number) => `${num(x)} ${num(y)} m ${num(x + 0.01)} ${num(y)} l\n`;

function paintPoints(page: PdfPage, mark: PointGeometry): void {
  const runs = dotRuns(mark);
  if (runs) {
    for (const { fill, radius, places } of runs) {
      const style = { stroke: fill, strokeWidth: radius * 2, cap: "round" } as const;
      if (!begin(page, style)) continue;
      const per = perPath(mark) * 2;
      for (let i = 0; i < places.length; i += 2) {
        if (i > 0 && i % per === 0) page.write("S\n");
        page.write(dot(places[i]! / 10, places[i + 1]! / 10));
      }
      page.write("S\nQ\n");
    }
    return;
  }
  if (mark.symbol !== "circle" || mark.radii || mark.colors || mark.opacities || mark.symbols) {
    paintEncoded(page, mark);
    return;
  }
  const c = mark.coords;
  const style = { fill: mark.fill, fillOpacity: mark.fillOpacity, ...ringStyle(mark) };
  const path = new PathBuilder();
  if (mark.opaque && !mark.ring) {
    for (let i = 0; i < mark.count; i++) path.circle(c[i * 2]!, c[i * 2 + 1]!, mark.radius);
    paint(page, path, style);
    return;
  }
  // Each point painted by itself, so overlapping translucent points darken,
  // as in SVG: many as dots, a tenth of the text of their curves.
  if (mark.count >= DENSE && !mark.ring) {
    const stroke = { stroke: mark.fill, strokeOpacity: mark.fillOpacity };
    if (!begin(page, { ...stroke, strokeWidth: mark.radius * 2, cap: "round" })) return;
    for (let i = 0; i < mark.count; i++) page.write(`${dot(c[i * 2]!, c[i * 2 + 1]!)}S\n`);
    page.write("Q\n");
    return;
  }
  const operators = begin(page, style);
  if (!operators) return;
  for (let i = 0; i < mark.count; i++) {
    path.operators = "";
    path.circle(c[i * 2]!, c[i * 2 + 1]!, mark.radius);
    for (const operator of operators) page.write(`${path.operators}${operator}\n`);
  }
  page.write("Q\n");
}

/**
 * How many times a raster's pixels repeat across and down in its image.
 * Some viewers smooth images whatever /Interpolate says (macOS Preview
 * does), blurring cells into each other; repeating the pixel of each cell
 * wider than a CSS pixel to about two per CSS pixel confines that blur to
 * cell edges. The image stays within MAX_IMAGE_PIXELS (or the cell count).
 */
function cellRepeat(
  width: number,
  height: number,
  columns: number,
  rows: number,
): [number, number] {
  const per = (size: number, count: number) =>
    size / count < 1 ? 1 : Math.ceil((size / count) * 2);
  let across = per(width, columns);
  let down = per(height, rows);
  const budget = Math.max(1, Math.floor(MAX_IMAGE_PIXELS / (columns * rows)));
  if (across * down > budget) {
    const shrink = Math.sqrt(budget / (across * down));
    across = Math.max(1, Math.floor(across * shrink));
    down = Math.max(1, Math.floor(down * shrink));
    // Raising one factor to 1 can leave the other too large.
    if (across * down > budget) {
      if (across > down) across = Math.floor(budget / down);
      else down = Math.floor(budget / across);
    }
  }
  return [across, down];
}

function paintGeometry(
  page: PdfPage,
  geometry: Geometry,
  plot: Rect,
  theme: Theme,
  font: TextStyle["font"],
): void {
  // Highlights draw some geometry faded, or within rectangles, through drawings of their own.
  const { opacity = 1, clip, holes } = geometry.draw;
  const cut = clip !== undefined || holes !== undefined;
  if (cut) page.write("q\n");
  if (clip) {
    let rects = "";
    for (let i = 0; i + 3 < clip.length; i += 4)
      rects += `${num(clip[i]!)} ${num(clip[i + 1]!)} ${num(clip[i + 2]!)} ${num(clip[i + 3]!)} re `;
    page.write(`${rects}W n\n`);
  }
  // Each hole is cut away in turn: everything but it, by the even-odd rule.
  for (const hole of holes ?? []) {
    let path = `${-HOLE} ${-HOLE} ${2 * HOLE} ${2 * HOLE} re ${num(hole[0]!)} ${num(hole[1]!)} m `;
    for (let i = 2; i + 1 < hole.length; i += 2) path += `${num(hole[i]!)} ${num(hole[i + 1]!)} l `;
    page.write(`${path}h W* n\n`);
  }
  const before = fade;
  fade *= opacity;
  try {
    paintMark(page, geometry as MarkGeometry, plot, theme, font);
  } finally {
    fade = before;
    if (cut) page.write("Q\n");
  }
}

function paintMark(
  page: PdfPage,
  mark: MarkGeometry,
  plot: Rect,
  theme: Theme,
  font: TextStyle["font"],
): void {
  // Thin bars and the lines joining them at their places (draw/rect.ts).
  const decimals = mark.kind === "rect" || mark.kind === "segments" ? thinDecimals(mark) : [];
  const path = new PathBuilder(...decimals);
  switch (mark.kind) {
    case "line":
      traceLine(path, mark.path);
      paint(page, path, {
        stroke: mark.stroke,
        strokeWidth: mark.strokeWidth,
        dash: mark.dash,
        dashOffset: mark.dashOffset,
        cap: "round",
        join: "round",
      });
      return;
    case "area":
      traceArea(path, mark);
      paint(page, path, { fill: mark.fill, fillOpacity: mark.fillOpacity });
      if (mark.strokeWidth === 0) return;
      {
        const top = new PathBuilder();
        traceAreaOutline(top, mark);
        paint(page, top, {
          stroke: mark.stroke ?? mark.fill,
          strokeWidth: mark.strokeWidth,
          strokeOpacity: mark.strokeOpacity,
          join: "round",
          cap: hasIsolated(mark.upper) ? "round" : "butt",
        });
      }
      return;
    case "arc": {
      // One path per color, as SVG and canvas draw them.
      const groups = sectorsByColor(mark);
      mark.colors.forEach((fill, color) => {
        const sectors = new PathBuilder();
        traceArcs(sectors, mark, groups[color]!);
        paint(page, sectors, { fill, fillOpacity: mark.fillOpacity });
      });
      return;
    }
    case "rect": {
      traceRects(path, mark);
      const { edge } = mark;
      const stroke = edge && {
        stroke: edge.stroke,
        strokeWidth: edge.width,
        strokeOpacity: edge.opacity,
        dash: edge.dash,
      };
      // An outline of some sides is a path of its own over the fill.
      const sides = edge?.sides;
      paint(page, path, {
        fill: mark.fill,
        fillOpacity: mark.fillOpacity,
        ...(sides === undefined && stroke),
      });
      if (sides !== undefined) {
        const outline = new PathBuilder(...decimals);
        traceSides(outline, mark, sides);
        paint(page, outline, stroke!);
      }
      return;
    }
    case "segments": {
      if (mark.strokeWidth === 0) return;
      traceSegments(path, mark);
      paint(page, path, {
        stroke: mark.stroke,
        strokeWidth: mark.strokeWidth,
        strokeOpacity: mark.opacity,
        dash: mark.dash,
      });
      return;
    }
    case "point":
      paintPoints(page, mark.cloud ? placeCloud(mark, plot) : mark);
      return;
    case "raster": {
      const cells = mark.cells?.();
      if (cells) {
        paintCells(page, cells);
        return;
      }
      if (mark.columns * mark.rows === 0 || !(mark.width > 0 && mark.height > 0)) return;
      const repeat = cellRepeat(mark.width, mark.height, mark.columns, mark.rows);
      const image = page.image(mark.columns, mark.rows, mark.pixels, repeat);
      const faded = fade < 1 ? ` /${page.opacity(fade, fade)} gs` : "";
      // Images fill the unit square with their first row at the top (y = 1).
      page.write(
        `q${faded} ${num(mark.width)} 0 0 ${num(-mark.height)} ${num(mark.x)} ${num(mark.y + mark.height)} cm /${image} Do Q\n`,
      );
      return;
    }
    case "polygons":
      // Shape by shape, as SVG and canvas draw them.
      mark.shapes.forEach((shape, i) => {
        const rings = new PathBuilder();
        tracePolygon(rings, shape, mark.transform);
        paint(page, rings, {
          fill: mark.colors[mark.colorIndex[i]!],
          fillOpacity: mark.fillOpacity,
          evenOdd: true,
          stroke: mark.strokeWidth > 0 ? mark.stroke : undefined,
          strokeWidth: mark.strokeWidth,
          strokeOpacity: mark.strokeOpacity,
          join: "round",
        });
      });
      return;
    case "faces":
      // Run by run, as SVG and canvas draw them; outlines after each run's fill.
      for (const { start, end, style } of faceRuns(mark)) {
        const fill = new PathBuilder();
        const sink: FaceSink = Object.assign(fill, {
          disc: (x: number, y: number, r: number) => fill.circle(x, y, r),
        });
        for (let f = start; f < end; f++) traceFace(sink, mark, f);
        paint(page, fill, { fill: style.fill, fillOpacity: style.opacity });
        if (style.stroke === undefined || !(style.strokeWidth > 0)) continue;
        const outline = new PathBuilder();
        const lines: FaceSink = Object.assign(outline, { disc: () => {} });
        for (let f = start; f < end; f++) traceOutline(lines, mark, f);
        paint(page, outline, {
          stroke: style.stroke,
          strokeWidth: style.strokeWidth,
          join: "round",
          cap: "round",
        });
      }
      return;
    case "shapes":
      for (const shape of mark.shapes) {
        if ("text" in shape) {
          const { family, bold } = parseFont(mark.font);
          const { first, height } = shapeLines(shape, mark.fontSize);
          textLines(
            page,
            shape.text,
            shape.x,
            first,
            {
              font: textFont(page, family, bold),
              size: mark.fontSize,
              fill: shape.fill,
              ...(shape.opacity !== undefined && { opacity: shape.opacity }),
              anchor: shape.anchor,
              baseline: "middle",
            },
            height,
          );
          continue;
        }
        const shapePath = new PathBuilder();
        tracePath(shape.d, shapePath);
        paint(page, shapePath, {
          fill: shape.fill === "none" ? undefined : shape.fill,
          fillOpacity: shape.opacity,
          stroke: shape.stroke,
          strokeWidth: shape.strokeWidth,
          strokeOpacity: shape.opacity,
          dash: shape.dash,
        });
      }
      return;
    case "rule": {
      path.moveTo(mark.x1, mark.y1);
      path.lineTo(mark.x2, mark.y2);
      paint(page, path, {
        stroke: mark.stroke,
        strokeWidth: mark.strokeWidth,
        strokeOpacity: mark.opacity,
        dash: mark.dash,
      });
      if (mark.label) {
        const label = ruleLabel(mark, theme.fontSize);
        text(page, mark.label, label.x, label.y, {
          font,
          size: theme.fontSize,
          fill: theme.muted,
          anchor: label.anchor,
          baseline: "alphabetic",
        });
      }
      return;
    }
    case "text": {
      const { halo } = mark;
      for (let i = 0; i < mark.count; i++) {
        textLines(
          page,
          mark.labels[i]!,
          mark.coords[i * 2]!,
          mark.coords[i * 2 + 1]!,
          {
            font,
            size: theme.fontSize,
            fill: mark.fill,
            anchor: mark.anchor,
            baseline: "middle",
            halo,
          },
          theme.style.text.lineHeight,
          true,
        );
      }
      return;
    }
    case "labels":
      paintItems(page, mark.items);
      return;
    default: {
      const unknown: never = mark;
      throw new Error(`PDF export cannot draw ${(unknown as Geometry).kind} geometry`);
    }
  }
}

/** Draws guides' items, which say where everything goes. */
function paintItems(page: PdfPage, items: readonly GuideItem[]): void {
  for (const item of items) paintItem(page, item);
}

function paintItem(page: PdfPage, item: GuideItem): void {
  switch (item.type) {
    case "text": {
      const { paint: style } = item;
      if (item.box) {
        const box = style.background!;
        const back = new PathBuilder();
        const { x, y, width, height } = item.box;
        back.roundedRect(x, y, width, height, box.radius ?? 0);
        // The box turns with its text, about the text's point.
        const turn = (item.angle * Math.PI) / 180;
        const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
        if (item.angle)
          page.write(
            `q ${num(cos, 6)} ${num(sin, 6)} ${num(-sin, 6)} ${num(cos, 6)} ${num(item.x - cos * item.x + sin * item.y)} ${num(item.y - sin * item.x - cos * item.y)} cm\n`,
          );
        paint(page, back, {
          fill: box.fill,
          ...(box.stroke && { stroke: box.stroke, strokeWidth: box.strokeWidth ?? 1 }),
        });
        if (item.angle) page.write("Q\n");
      }
      const opacity = style.opacity * (item.opacity ?? 1);
      textLines(
        page,
        item.text,
        item.x,
        item.y,
        {
          font: textFont(page, style.font, style.weight >= 600),
          size: style.size,
          fill: style.color,
          ...(opacity !== 1 && { opacity }),
          anchor: item.anchor,
          baseline: item.baseline,
          angle: item.angle,
          ...(style.italic && { italic: true }),
          halo: item.halo,
        },
        style.lineHeight,
      );
      return;
    }
    case "segments": {
      const path = new PathBuilder();
      const c = item.coords;
      for (let i = 0; i + 3 < c.length; i += 4) {
        path.moveTo(c[i]!, c[i + 1]!);
        path.lineTo(c[i + 2]!, c[i + 3]!);
      }
      const { stroke, strokeWidth, dash, opacity } = item.paint;
      paint(page, path, {
        stroke,
        ...(strokeWidth !== 1 && { strokeWidth }),
        ...(dash.length > 0 && { dash }),
        ...(opacity !== 1 && { strokeOpacity: opacity }),
      });
      return;
    }
    case "shape": {
      const path = new PathBuilder();
      tracePath(item.d, shifted(path, item.at[0], item.at[1]));
      const opacity = item.opacity ?? 1;
      paint(page, path, {
        fill: item.fill,
        fillOpacity: (item.fillOpacity ?? 1) * opacity,
        ...(item.stroke && {
          stroke: item.stroke,
          strokeWidth: 1,
          strokeOpacity: opacity,
          join: "round",
        }),
      });
      return;
    }
    case "rect": {
      const path = new PathBuilder();
      path.roundedRect(item.x, item.y, item.width, item.height, item.radius);
      paint(page, path, { fill: item.fill, fillOpacity: item.opacity ?? 1 });
      return;
    }
    case "ramp": {
      const outline = new PathBuilder();
      outline.roundedRect(item.x, item.y, item.width, item.height, item.radius);
      const { x, y, width, height } = item;
      const pixels = translucentStrip(item);
      if (pixels) {
        const count = pixels.length / 4;
        const image = item.vertical ? page.image(1, count, pixels) : page.image(count, 1, pixels);
        page.write(
          `q\n${outline.operators}W n ${num(width)} 0 0 ${num(-height)} ${num(x)} ${num(y + height)} cm /${image} Do Q\n`,
        );
        return;
      }
      const stops = item.stops.map((stop): [number, number, number] => {
        const [r, g, b] = color(stop) ?? [0, 0, 0];
        return [r, g, b];
      });
      // Left to right, or for a vertical colorbar, bottom to top.
      const axis = item.vertical
        ? [x + width / 2, y + height, x + width / 2, y]
        : [x, y + height / 2, x + width, y + height / 2];
      const shading = page.gradient(axis as [number, number, number, number], stops, item.offsets);
      page.write(`q\n${outline.operators}W n /${shading} sh Q\n`);
      return;
    }
  }
}

/** Pixels a ramp with translucent colors is drawn in. */
const STRIP = 256;

/**
 * A ramp with translucent colors as a line of RGBA pixels, from its image's
 * left or top, since PDF's gradients carry no alpha; undefined for one of
 * opaque colors.
 */
function translucentStrip({ stops, offsets, vertical }: RampItem): Uint8ClampedArray | undefined {
  const colors = stops.map((stop) => cssColor(stop)!);
  if (colors.every((color) => color[3] === 1)) return undefined;
  const pixels = new Uint8ClampedArray(STRIP * 4);
  let next = 1;
  for (let i = 0; i < STRIP; i++) {
    const t = i / (STRIP - 1);
    while (next < stops.length - 1 && offsets[next]! < t) next++;
    const [from, to] = [offsets[next - 1]!, offsets[next]!];
    const share = to > from ? (t - from) / (to - from) : 1;
    // A vertical ramp rises from the bottom, the image's last row.
    const at = (vertical ? STRIP - 1 - i : i) * 4;
    mixInto(pixels, at, colors[next - 1]!, colors[next]!, share);
  }
  return pixels;
}

/** A one-page PDF document of a scene, laid out as the static SVG output. */
export function renderPdf(
  scene: Scene,
  info: DocumentInfo = {},
  resolver?: PdfFontResolver,
): Uint8Array {
  const writer = new PdfWriter();
  writer.add(
    drawPdfPage(scene, new PdfPage(scene.width, scene.height, resolver), info.language),
    info,
  );
  return writer.toBytes(info);
}

/** Draws one chart, without finalizing the document's shared font subsets. */
export function drawPdfPage(scene: Scene, page: PdfPage, locale?: string): PdfPage {
  const lang = language(locale);
  const { theme, width, height } = scene;
  const regular = textFont(page, theme.font, false);

  page.write("/Artifact BMC\n");
  // Pages are white: a transparent theme with light text gets the dark
  // surface it was meant for (see `surface`), its text read as PDF reads
  // colors (named ones among them).
  const rgb = cssColor(theme.text);
  const ink = rgb ? `rgb(${rgb.slice(0, 3).map(Math.round).join(", ")})` : theme.text;
  const paper = { fill: surface({ ...theme, text: ink }) };
  const chart = { x: 0, y: 0, width, height };
  if (theme.background !== "transparent" || isLightColor(ink)) paintBoxes(page, [chart], paper);

  const cut = (boxes: readonly Rect[]) => {
    page.write("q ");
    for (const box of boxes)
      page.write(`${num(box.x)} ${num(box.y)} ${num(box.width)} ${num(box.height)} re `);
    page.write("W n\n");
  };
  const grid = (panel: Panel) => (batch: GridBatch) =>
    paintItem(page, {
      type: "segments",
      coords: gridLines(batch, panel.plot),
      paint: batch.paint ?? theme.style.grid,
    });
  // One figure owns the complete chart, including panels, labels, and legends.
  page.write("EMC\n/Figure << /MCID 0 >> BDC\n");

  if (lang) page.write(`/Span <<${lang} >> BDC\n`);

  // Panels in paint order: those in cells, then each inset over its box,
  // each its plot's background, then its plan. A panel with insets over it
  // draws only where they leave its plot visible, and what it does not cut
  // to its plot keeps off them too. Axes and borders go over every panel:
  // an inset sits in its parent's plot, clear of its axes.
  for (const panel of scene.painted ?? scene.panels) {
    const { plot, visible, keep, cover, frame } = panel;
    if (cover && theme.background !== "transparent") paintBoxes(page, [cover], paper);
    if (frame?.fill) paintBoxes(page, visible ?? [plot], { fill: frame.fill });
    // Entries one after another cut alike share one cut.
    let open: string | undefined;
    const to = (clip: string | undefined, boxes?: readonly Rect[]) => {
      if (clip === open) return;
      if (open) page.write("Q\n");
      if (clip) cut(boxes!);
      open = clip;
    };
    eachPainted(
      panel,
      (batch) => {
        to(undefined);
        grid(panel)(batch);
      },
      (mark) => {
        const clip = clipOf(mark);
        if (clip === "plot") to(clip, plotCuts(panel));
        else if (keep) to("keep", keep);
        else to(clip || undefined, [chart]);
        paintGeometry(
          page,
          mark,
          clip === "plot" ? plot : { x: 0, y: 0, width, height },
          theme,
          regular,
        );
      },
    );
    to(undefined);
  }
  for (const { plot, frame, axes } of scene.panels) {
    for (const axis of axes) paintItems(page, axis.items);
    if (frame?.stroke)
      paintBoxes(page, [plot], { stroke: frame.stroke, strokeWidth: frame.strokeWidth });
  }
  for (const guide of scene.guides) paintItems(page, guide.items);

  if (lang) page.write("EMC\n");
  page.write("EMC\n");
  return page;
}
