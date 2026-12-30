// Text measurement and layout: widths of text in a font (estimated where
// no browser or supplied fonts measure it), and text broken into lines and
// boxed as guides draw it.

import { bisect } from "../data/bisect.ts";
import type { Rect, SegmentsItem, TextItem } from "../scene/scene.ts";
import { haloOf, type ResolvedHalo, type TextPaint } from "../style/style.ts";
import { graphemeClusters } from "./graphemes.ts";

/**
 * Returns the width in CSS pixels of `text` drawn with a CSS `font`: of
 * its widest line, for text "\n" breaks into lines, so a line break never
 * reaches a measurer's fonts (see `widestLine`). `context`, where given, is
 * what it measures with: a canvas' 2D context, or one describing its fonts
 * as a canvas would. Leaders of moved labels are judged by where its fonts'
 * metrics say text is painted (layout/attached.ts `paintedMiddle`).
 */
export type MeasureText = ((text: string, font: string) => number) & {
  context?: MeasuringContext | undefined;
};

/** What a canvas' 2D context tells of a font: set `font`, then measure. */
export interface MeasuringContext {
  font: string;
  measureText(text: string): {
    width: number;
    actualBoundingBoxAscent: number;
    fontBoundingBoxAscent: number;
    fontBoundingBoxDescent: number;
  };
}

/** The width of `text`'s widest line, each measured by `measure`. */
export function widestLine(text: string, measure: (line: string) => number): number {
  return text.includes("\n") ? Math.max(...text.split("\n").map(measure)) : measure(text);
}

/** Latin, Greek, and Cyrillic text, as wide as its characters, each beside the one before it. */
const PLAIN = /^[\n -~\xa0-\xac\xae-\u024f\u0370-\u0482\u048a-\u052f\u1e00-\u1eff\u2010-\u2027]*$/;

/**
 * The width of the widest of `labels`. Of more than `many`, plain ones are
 * measured only where their characters, each as wide as it is after the one
 * before it (kerning), add up to more than the widest so far. Text in other
 * scripts, emoji, and combining marks are all measured.
 */
export function widestLabel(
  labels: readonly string[],
  measure: MeasureText,
  font: string,
  many: number,
): number {
  let width = 0;
  let sums: Float64Array | undefined;
  let first = 0;
  if (labels.length > many) {
    const alone: number[] = [];
    const after: number[][] = [];
    const sum = (line: string) => {
      let all = 0;
      for (let i = 0; i < line.length; i++) {
        const code = line.charCodeAt(i);
        alone[code] ??= measure(line[i]!, font);
        if (i === 0) {
          all = alone[code];
          continue;
        }
        const before = line.charCodeAt(i - 1);
        after[before] ??= [];
        after[before][code] ??= measure(line.slice(i - 1, i + 1), font) - alone[before]!;
        all += after[before][code];
      }
      return all;
    };
    let widest = -1;
    sums = Float64Array.from(labels, (label, i) => {
      if (!PLAIN.test(label)) return Number.POSITIVE_INFINITY;
      const all = widestLine(label, sum);
      if (all > widest) {
        widest = all;
        first = i;
      }
      return all;
    });
    if (widest >= 0) width = measure(labels[first]!, font);
  }
  labels.forEach((label, i) => {
    if (!sums || sums[i]! > width + 0.01) width = Math.max(width, measure(label, font));
  });
  return width;
}

// Advance widths of ASCII 32..126 in Helvetica / Arial, in 1/1000 em. Used to
// lay out charts where no browser is available (server rendering, exports).
const WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** The size in pixels, weight, and family list of a CSS `font` such as "600 12px Inter, sans-serif". */
export function parseFont(font: string): { size: number; bold: boolean; family: string } {
  const match = /(\d+(?:\.\d+)?)px\s*(.*)$/.exec(font);
  const before = match ? font.slice(0, match.index) : "";
  return {
    size: match ? Number(match[1]) : 12,
    bold: /\b(bold|[6-9]00)\b/.test(before),
    family: match?.[2] ?? font,
  };
}

const MONOSPACE = /mono|courier|consolas|menlo|monaco/;
const SERIF = /(^|\s)(ui-)?serif$|times|georgia|garamond|palatino|cambria|baskerville/;
const SANS = /sans|helvetica|arial|system-ui|apple-system|segoe|roboto|verdana|tahoma/;

/**
 * What a CSS font family list draws with: the first family recognized as
 * monospace, serif, or sans-serif decides; sans-serif when none is.
 */
export function fontKind(family: string): "monospace" | "serif" | "sans" {
  for (const entry of family.toLowerCase().split(",")) {
    const name = entry.trim().replace(/^["']|["']$/g, "");
    if (MONOSPACE.test(name)) return "monospace";
    if (SERIF.test(name)) return "serif";
    if (SANS.test(name)) return "sans";
  }
  return "sans";
}

/** The font `estimateText` read last: a chart's labels come many in one font. */
let estimated = { font: "", size: 12, monospace: false };

/**
 * What SVG from options (`renderToSVG`) measures text with when given
 * neither fonts nor `measureText`, and snapshots without fonts: an estimate
 * from Helvetica's metrics (Courier's for monospace fonts), padded by 10%
 * because the viewer's font is unknown (system UI fonts run slightly
 * wider). Reserving a little too much space is better than clipping
 * labels; serif fonts, narrower, are estimated as Helvetica.
 */
export const estimateText: MeasureText = (text, font) => {
  if (font !== estimated.font) {
    const { size, family } = parseFont(font);
    estimated = { font, size, monospace: fontKind(family) === "monospace" };
  }
  const { size, monospace } = estimated;
  return widestLine(text, (line) => {
    let units = 0;
    for (let i = 0; i < line.length; i++) {
      const code = line.charCodeAt(i);
      units +=
        code >= 0x2e80
          ? 1000
          : monospace
            ? 600
            : code >= 32 && code <= 126
              ? WIDTHS[code - 32]!
              : 556;
    }
    return (units / 1000) * size * 1.1;
  });
};

/** Most widths a canvas measurer keeps of a generation, more than a frame of labels measures. */
export const KEPT_WIDTHS = 25_000;
/** Most it keeps of one while frames of more labels fill it. */
const MOST_WIDTHS = 200_000;
/** Milliseconds after which widths unused go, where it keeps more than `KEPT_WIDTHS`. */
const UNUSED = 10_000;

/**
 * Measures with a 2D canvas context, keeping widths by font and string.
 * With `renew`, a context of the same document, it measures on a new
 * context every 1,000 strings: Chrome's keeps what it shaped of every
 * distinct string (1 to 1.6 KB each) for as long as it lives, and counting
 * or streaming labels write new strings every frame. Widths are the same on
 * any context of a document, so those kept outlive it.
 *
 * Widths are kept in two generations: once those used fill one, they
 * become the earlier, which move up as they are used and otherwise go when
 * the next fills. So a frame of up to `KEPT_WIDTHS` labels finds the last
 * one's however many have come and gone since. Where more come within a
 * second, as in frames of more labels, a generation grows to hold them, and
 * every `UNUSED` the next begins until few are used again.
 */
export function canvasMeasurer(
  context: MeasuringContext,
  renew?: () => MeasuringContext | null,
): MeasureText {
  // By font, then text: a font's name is longer than most labels.
  let used = new Map<string, Map<string, number>>();
  let earlier = used;
  let size = 0;
  let measured = 0;
  let room = KEPT_WIDTHS;
  let filled = Number.NEGATIVE_INFINITY;
  const next = () => {
    earlier = used;
    used = new Map();
    size = 0;
  };
  const tidy = () => {
    if (size > KEPT_WIDTHS) setTimeout(tidy, UNUSED);
    else room = KEPT_WIDTHS;
    next();
  };
  const measure: MeasureText = (text, font) => {
    const kept = used.get(font)?.get(text);
    if (kept !== undefined) return kept;
    let width = earlier.get(font)?.get(text);
    if (width === undefined) {
      // Without a new context, the old one measures 1,000 more.
      if (renew && ++measured > 1000) {
        measured = 1;
        context = measure.context = renew() ?? context;
      }
      if (context.font !== font) context.font = font;
      width = widestLine(text, (line) => context.measureText(line).width);
    }
    if (size >= room) {
      const now = performance.now();
      if (now - filled < 1000 && room < MOST_WIDTHS) {
        if (room === KEPT_WIDTHS) setTimeout(tidy, UNUSED);
        room *= 2;
      } else next();
      filled = now;
    }
    size++;
    let widths = used.get(font);
    if (!widths) {
      widths = new Map();
      used.set(font, widths);
    }
    widths.set(text, width);
    return width;
  };
  measure.context = context;
  return measure;
}

const DIGIT = /\p{Nd}/u;

/**
 * `text` with each decimal digit written as `digit` writes its run, by the
 * run's zero: by default the zero itself, "59,268" as "00,000", Arabic-Indic
 * "١٢٣" as "٠٠٠", signs, separators, and units kept. Unicode's decimal digits
 * come in runs of ten from zero, some back to back, so a digit's zero is as
 * far back as its place in its run of runs. Text measured by its shape
 * measures the same while its digits change: counting labels in value
 * transitions, and automatic ticks fitting their labels (`shapedMeasure`).
 */
export function shapeOf(
  text: string,
  digit: (zero: number) => string = (zero) => String.fromCodePoint(zero),
): string {
  let zero = -1;
  let written = "";
  return text.replace(/\p{Nd}/gu, (d) => {
    const code = d.codePointAt(0)!;
    let start = code;
    if (d <= "9") start = 48;
    else while (DIGIT.test(String.fromCodePoint(start - 1))) start--;
    const run = code - ((code - start) % 10);
    if (run !== zero) {
      zero = run;
      written = digit(run);
    }
    return written;
  });
}

/**
 * What each measurer measured shaped: the widest digit of a run, by the
 * run's zero and font; text's widths, by font and text; and how many
 * widths it holds, of every font.
 */
const shapes = new WeakMap<
  MeasureText,
  { digits: Map<string, string>; widths: Map<string, Map<string, number>>; size: number }
>();

/**
 * `measure`, giving text at least the width of its shape with each digit its
 * run's widest in the font (see `shapeOf`): ten measures per run and font,
 * once. A shape is as wide as any text of its digits drawn side by side, so
 * labels measured this way keep their width while their digits change;
 * text shaped wider than its digits measures as drawn. Digits a measurer
 * refuses (fonts registered for a PDF without them) are not drawn, and not
 * the widest. Widths are kept by measurer, at most 5,000, as a page's
 * measurer keeps its own: axes plan the same labels scene after scene. So
 * a measurer gives text the same width for as long as it is used: a page's
 * is replaced when faces load, and one given to an export is measured
 * afresh by each export (`forgetShapes`, render/static.ts).
 */
export function shapedMeasure(measure: MeasureText): MeasureText {
  let kept = shapes.get(measure);
  if (!kept) {
    kept = { digits: new Map(), widths: new Map(), size: 0 };
    shapes.set(measure, kept);
  }
  const known = kept;
  const { digits, widths } = known;
  const widthOf = (text: string, font: string) => {
    try {
      return measure(text, font);
    } catch {
      return -1;
    }
  };
  const digitOf = (zero: number, font: string) => {
    const key = `${zero} ${font}`;
    let digit = digits.get(key);
    if (digit === undefined) {
      digit = String.fromCodePoint(zero);
      let most = widthOf(digit, font);
      for (let k = 1; k < 10; k++) {
        const other = String.fromCodePoint(zero + k);
        const width = widthOf(other, font);
        if (width > most) [digit, most] = [other, width];
      }
      digits.set(key, digit);
    }
    return digit;
  };
  const shaped: MeasureText = (text, font) => {
    let inFont = widths.get(font);
    if (!inFont) {
      inFont = new Map();
      widths.set(font, inFont);
    }
    let width = inFont.get(text);
    if (width === undefined) {
      const shape = shapeOf(text, (zero) => digitOf(zero, font));
      const own = measure(text, font);
      width = shape === text ? own : Math.max(own, widthOf(shape, font));
      if (++known.size > 5000) {
        known.size = 1;
        digits.clear();
        widths.clear();
        inFont = new Map();
        widths.set(font, inFont);
      }
      inFont.set(text, width);
    }
    return width;
  };
  const own = strict.get(measure);
  if (own) strict.set(shaped, own);
  return shaped;
}

/**
 * Forgets the shaped widths `measure` gave (see `shapedMeasure`), so that
 * text is measured afresh: for measurers whose widths may change, such as
 * one given to an export.
 */
export function forgetShapes(measure: MeasureText): void {
  shapes.delete(measure);
}

/**
 * `text` shortened with an ellipsis, if needed, to at most `width` pixels;
 * with `cut`, text goes on past it (lines left out), so it ends with one
 * even where it fits. Where that hides the character at `from`, as much is
 * kept from there on as of its beginning, on one line ("Distri…East W…").
 * The ellipsis is "…", or "..." in fonts `measure` refuses it in (supplied
 * fonts without one, which exports would refuse).
 */
export function fitText(
  text: string,
  width: number,
  measure: MeasureText,
  font: string,
  cut = false,
  from = 0,
): string {
  if (!cut && measure(text, font) <= width) return text;
  const ellipsis = ellipsisIn(measure, font);
  // Cut between the characters people read: emoji of several stay whole.
  const characters = [...graphemeClusters(text)];
  const all = characters.length;
  const some = (start: number, end: number) => characters.slice(start, end).join("");
  // The most characters that fit, fewer than all unless cut.
  const most = all - (cut ? 0 : 1);
  const longest = (shortened: (n: number) => string, least = 0) => {
    const fits = (n: number) => measure(shortened(n), font) <= width;
    const low = least && least <= most && fits(least) ? least : 0;
    return shortened(low + bisect(most - low, (k) => fits(low + k + 1)));
  };
  const ended = longest((n) => some(0, n).trimEnd() + ellipsis);
  if (!from || ended.startsWith(text.slice(0, from + 1))) return ended;
  // The character `from` is in, or the first after it that is no space.
  let apart = 0;
  let left = from;
  while (apart < all && left >= characters[apart]!.length) left -= characters[apart++]!.length;
  while (apart < all && !characters[apart]!.trim()) apart++;
  // From as many as reach the text's end on, there is one ellipsis fewer.
  return longest(
    (n) => {
      if (n < 2) return ended;
      const rest = n >> 1;
      const start = Math.min(apart, all - rest);
      const end = start + rest < all ? ellipsis : "";
      const kept = some(start, start + rest).trim();
      return oneLineText(some(0, n - rest).trimEnd() + ellipsis + kept + end);
    },
    2 * (all - apart),
  );
}

/**
 * `text` shortened to `width` pixels as `fitText` does, line by line, the
 * line `from` is in from there: lines where not even the ellipsis fits are
 * left out, and text none of whose lines fit is left out whole.
 */
export function fitLines(
  text: string,
  width: number,
  measure: MeasureText,
  font: string,
  from = 0,
): string {
  let start = 0;
  const lines = text.split("\n").map((line) => {
    const at = from - start;
    start += line.length + 1;
    const apart = at > 0 && at <= line.length ? at : 0;
    const shown = fitText(line, width, measure, font, false, apart);
    return measure(shown, font) <= width ? shown : "";
  });
  return lines.some((line) => line) ? lines.join("\n") : "";
}

/**
 * `texts` as `fit` shortens the k-th, given the first character it differs
 * in from the one most like it (`fitText`'s `from`), so that both do not
 * read "Department…".
 */
export function fitApart(
  texts: readonly string[],
  fit: (k: number, from: number) => string,
): string[] {
  const fitted = texts.map((_, k) => fit(k, 0));
  if (fitted.every((name, k) => name === texts[k])) return fitted;
  const apart = new Map<string, number>();
  // In order, the one most like each is beside it.
  let last = "";
  for (const text of [...new Set(texts)].sort()) {
    let shared = 0;
    while (shared < last.length && text[shared] === last[shared]) shared++;
    apart.set(text, shared);
    if (shared > (apart.get(last) ?? 0)) apart.set(last, shared);
    last = text;
  }
  return texts.map((text, k) => fit(k, apart.get(text)!));
}

/**
 * Whether `text` is an ellipsis alone, as `fitText` shortens text that
 * keeps none of itself: "…", or "...".
 */
export function isEllipsis(text: string): boolean {
  return text === "…" || text === "...";
}

/** Supplied fonts' own measure, by measurers that measure what it refuses in other faces. */
const strict = new WeakMap<MeasureText, MeasureText>();

/**
 * `measure`, which measures text `fonts` (supplied fonts' measure, or one
 * falling back from them) refuses in other faces, as a chart in a page
 * draws it there: what it shortens ends with an ellipsis the fonts have,
 * so that exports of what it laid out, drawn in the fonts alone, take it.
 */
export function fallingBack(measure: MeasureText, fonts: MeasureText): MeasureText {
  strict.set(measure, strict.get(fonts) ?? fonts);
  return measure;
}

/** "…", or "..." where `measure` (or the fonts it falls back from) refuses it in `font`. */
function ellipsisIn(measure: MeasureText, font: string): string {
  try {
    (strict.get(measure) ?? measure)("…", font);
    return "…";
  } catch {
    return "...";
  }
}

/**
 * `text` in lines at most `width` pixels wide in `font`, and at most `most`
 * of them: broken at its "\n" breaks, and at spaces where a line would run
 * past `width`. A line that fits is kept as written; a word wider than a
 * line is shortened with an ellipsis (`fitText`), and so is the last line
 * when text is left after it. Where not even an ellipsis fits, a line is
 * blank.
 */
export function wrapText(
  text: string,
  width: number,
  measure: MeasureText,
  font: string,
  most = Number.POSITIVE_INFINITY,
): string[] {
  const fits = (line: string) => measure(line, font) <= width;
  const lines: string[] = [];
  // Whether each line was shortened, and so already ends with an ellipsis.
  const shortened: boolean[] = [];
  const push = (line: string, cut = false) => {
    const shown = fitText(line, width, measure, font, cut);
    lines.push(fits(shown) ? shown : "");
    shortened.push(shown !== line);
  };
  for (const paragraph of text.split("\n")) {
    if (lines.length > most) break;
    if (fits(paragraph)) {
      lines.push(paragraph);
      shortened.push(false);
      continue;
    }
    let line = "";
    for (const word of paragraph.split(" ")) {
      if (!word) continue;
      const longer = line ? `${line} ${word}` : word;
      if (!line || fits(longer)) line = longer;
      else {
        push(line);
        line = word;
      }
    }
    push(line);
  }
  if (lines.length > most) {
    lines.length = shortened.length = most;
    if (!shortened[most - 1]) push(lines.pop()!, true);
  }
  return lines;
}

/**
 * `line` broken at spaces into lines at most `width` pixels wide in `font`:
 * `most` of them at most, the last taking the rest, which may then run past
 * `width`, as a word wider than it does.
 */
export function breakLine(
  line: string,
  width: number,
  most: number,
  measure: MeasureText,
  font: string,
): string[] {
  if (measure(line, font) <= width) return [line];
  const lines: string[] = [];
  for (const word of line.split(" ")) {
    const last = lines.at(-1);
    if (last !== undefined && (lines.length >= most || measure(`${last} ${word}`, font) <= width))
      lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/**
 * A name fitted to `width` pixels, or "" when shortening it would leave
 * fewer than three characters, which say too little to be worth it.
 */
export function labelFor(name: string, width: number, measure: MeasureText, font: string): string {
  const line = oneLineText(name);
  const text = fitText(line, width, measure, font);
  return text === line || Array.from(text).length >= 4 ? text : "";
}

/**
 * `text` on one line, its breaks read as spaces: names layouts fit to a
 * room of one line (slices', nodes', stages', and spokes' names, and 3D
 * axes' labels), which are shortened rather than broken.
 */
export function oneLineText(text: string): string {
  return text.includes("\n") ? text.replaceAll("\n", " ") : text;
}

/** How many lines "\n" breaks `text` into, without making them: labels are counted scene after scene. */
export function lineCount(text: string): number {
  let count = 1;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) count++;
  return count;
}

/** Text broken into lines at "\n", and how far they reach. */
export interface TextLines {
  readonly lines: readonly string[];
  /** The widest line's width. */
  readonly width: number;
  /** The lines' height: their count times the paint's line height. */
  readonly height: number;
}

/** `text` in lines as `paint` sets it, each measured with `measure`. */
export function textLines(text: string, paint: TextPaint, measure: MeasureText): TextLines {
  const lines = text.split("\n");
  const width = Math.max(...lines.map((line) => measure(line, paint.css)));
  return { lines, width, height: lines.length * paint.lineHeight };
}

/**
 * The box of `lines` drawn at `at` (unturned), padded by the paint's
 * padding: as wide as the widest line, each line its line height tall,
 * stacked down from the first, whose middle (or top, "hanging"; or
 * baseline, `at.above` below its top) is at `at.y`.
 */
export function textBox(lines: TextLines, at: TextAt, paint: TextPaint): Rect {
  const { size, lineHeight, padding } = paint;
  const [top, right, bottom, left] = padding;
  const first =
    at.y -
    (at.baseline === "middle"
      ? lineHeight / 2
      : at.baseline === "hanging"
        ? (lineHeight - size) / 2
        : (at.above ?? 0.8 * size));
  const start = at.x - lines.width * (at.anchor === "middle" ? 0.5 : at.anchor === "end" ? 1 : 0);
  return {
    x: start - left,
    y: first - top,
    width: lines.width + left + right,
    height: lines.height + top + bottom,
  };
}

/**
 * Where guide text is drawn: its point, which line of the text the point is
 * on (its middle, its top for "hanging" text, or its baseline), and its
 * turn; for "alphabetic" text, how far its first line's box reaches above
 * the point (`above`).
 */
export type TextAt = Pick<TextItem, "x" | "y" | "anchor" | "angle" | "baseline" | "above">;

/** How wide a line of `text` in `paint` is drawn: with its box's padding when it has a box. */
export function textWidth(text: string, paint: TextPaint, measure: MeasureText): number {
  const [, right, , left] = paint.padding;
  return measure(text, paint.css) + (paint.background ? left + right : 0);
}

/** How tall `text` (a line by default) in `paint` is drawn: its lines' height, and its box's padding. */
export function textHeight(paint: TextPaint, text = ""): number {
  const [top, , bottom] = paint.padding;
  return lineCount(text) * paint.lineHeight + (paint.background ? top + bottom : 0);
}

/**
 * How near the middles of names of `text` in `paint` stand, one beside the
 * other: their boxes' height, or without one their lines', the last only as
 * tall as its letters need.
 */
export function nameHeight(paint: TextPaint, text = ""): number {
  const { background, size, lineHeight } = paint;
  return textHeight(paint, text) + (background ? 0 : size * 1.15 - lineHeight);
}

/** How far a block `width` wide and `height` tall, turned `angle` degrees, reaches down from its row's start. */
export function textDepth(width: number, height: number, angle: number): number {
  const turn = (angle * Math.PI) / 180;
  return width * Math.abs(Math.sin(turn)) + height * Math.abs(Math.cos(turn));
}

/**
 * Where text in a box is drawn so that the box's edge (or middle) goes where
 * the text's own would go without one: the text moves inside the box by its
 * padding, in the text's own turn.
 */
export function padded(at: TextAt, [top, right, bottom, left]: TextPaint["padding"]): TextAt {
  const dx = at.anchor === "start" ? left : at.anchor === "end" ? -right : (left - right) / 2;
  return moved(at, dx, at.baseline === "hanging" ? top : (top - bottom) / 2);
}

/**
 * Where the first of `text`'s lines in `paint` goes for their middle to be
 * at `at`, as they go down the text's own turn.
 */
export function centeredLines(text: string, at: TextAt, paint: TextPaint): TextAt {
  return moved(at, 0, ((1 - lineCount(text)) * paint.lineHeight) / 2);
}

/** `at` moved `dx` along its text and `dy` down it, in the text's own turn. */
function moved(at: TextAt, dx: number, dy: number): TextAt {
  const turn = (at.angle * Math.PI) / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return { ...at, x: at.x + dx * cos - dy * sin, y: at.y + dx * sin + dy * cos };
}

/** The halo of guide text in `paint` drawn over `surface`, or over its box when it has one. */
export function textHalo(paint: TextPaint, surface: string): ResolvedHalo | undefined {
  return haloOf(paint.halo, paint.background?.fill ?? surface);
}

/**
 * A line through each line of `item`'s text, which starts at its x (as a
 * hidden series' legend label is struck through), faded as the text is by
 * `opacity`, a share of its paint's.
 */
export function struckThrough(item: TextItem, measure: MeasureText, opacity: number): SegmentsItem {
  const { x, y, paint } = item;
  return {
    type: "segments",
    coords: item.text
      .split("\n")
      .flatMap((line, k) => [
        x,
        y + k * paint.lineHeight,
        x + measure(line, paint.css),
        y + k * paint.lineHeight,
      ]),
    paint: { stroke: paint.color, strokeWidth: 1, dash: [], opacity: paint.opacity * opacity },
  };
}

/**
 * A guide's line of `text` at `at` in `paint`, with the paint's halo over
 * `surface` and, when the paint has a background, the box behind it
 * (measured with `measure`, and only then), whose edge goes where the
 * text's own would (see `padded`).
 */
export function textItem(
  text: string,
  at: TextAt,
  paint: TextPaint,
  surface: string,
  measure?: MeasureText,
  box?: Rect,
): TextItem {
  if (!box && paint.background && measure) {
    at = padded(at, paint.padding);
    box = textBox(textLines(text, paint, measure), at, paint);
  }
  const { x, y, anchor, baseline, angle } = at;
  const halo = textHalo(paint, surface);
  const item: { -readonly [K in keyof TextItem]: TextItem[K] } = {
    type: "text",
    text,
    x,
    y,
    anchor,
    baseline,
    angle,
    paint,
  };
  if (halo) item.halo = halo;
  if (box) item.box = box;
  if (at.above !== undefined) item.above = at.above;
  return item;
}
