// How an axis along x writes its category names: flat, broken at spaces
// into lines, or turned, the first of these at which every name fits. The
// model lays the scene out with the first way that may fit, and again with
// the next while the plots it leaves are too narrow for it.

import {
  breakLine,
  fitApart,
  fitText,
  type MeasureText,
  nameHeight,
  oneLineText,
  textDepth,
  textHeight,
  textWidth,
} from "../layout/text.ts";
import type { AxisBands } from "../marks/mark.ts";
import { BandScale } from "../scale/scale.ts";
import type { TextPaint } from "../style/style.ts";
import type { AxisPlan } from "./axis.ts";

/** Pixels kept between names side by side. */
const APART = 6;
/** The most lines a broken name takes. */
const LINES = 3;
/**
 * The angles names are drawn at, by way: flat, broken into lines, and
 * turned twice, with every name written; then turned, and flat, as many as
 * fit.
 */
const ANGLES = [0, 0, -45, -90, -90, 0] as const;
/** The last way, which fits any plot. */
export const THINNED = ANGLES.length - 1;
/** How much more room a way flatter than the last scene's needs, so that small changes do not switch back and forth. */
const SPARE = 1.1;

/** The names of a category axis along x, as the narrowest of the plots sharing it writes them. */
export interface AxisNames {
  readonly texts: readonly string[];
  readonly paint: TextPaint;
  readonly measure: MeasureText;
  /** The widest name's width, its box included; 0 where no plot writes them. */
  readonly widest: number;
  /** The most lines a name has of its own. */
  readonly lines: number;
  /** The most pixels names may take below the plot: broken ones in the room their axis gives (0 where they stay flat), and turned ones. */
  readonly room: number;
  readonly most: number;
  /** The most pixels a flat name wider than its band takes where some are left out. */
  readonly share: number;
}

/** A way of writing names, by its place in `ANGLES`, and how deep they reach from their row's start. */
export interface NamesFit {
  readonly way: number;
  readonly depth: number;
}

/** The share of a chart's or plot's `size` a category name may take, before it is shortened. */
export function nameRoom(size: number): number {
  return Math.max(48, Math.round(size * 0.3));
}

/**
 * The first way of writing `names` from `way` on that fits bands `step`
 * pixels wide. Ways before `held`, the last scene's, need room to spare.
 */
export function fitNames(names: AxisNames, step: number, held: number, way = 0): NamesFit {
  while (!namesFit(names, step, held, way)) way++;
  return { way, depth: depthOf(names, step, way) };
}

/** Whether `names` written the way `way` says fit bands `step` pixels wide (see `fitNames`). */
export function namesFit(names: AxisNames, step: number, held: number, way: number): boolean {
  const { texts, paint, measure, widest, room, most } = names;
  if (way === THINNED) return true;
  if (!room) return false;
  const spare = way < held ? SPARE : 1;
  const wide = (widest + APART) * spare;
  if (way === 0) return wide <= step;
  if (way === 1)
    return (
      texts.every((text) => {
        const lines = brokenName(text, step / spare, paint, measure);
        return (
          lines.length <= LINES &&
          lines.every((line) => (textWidth(line, paint, measure) + APART) * spare <= step)
        );
      }) && depthOf(names, step, 1) <= room
    );
  // Turned names are not worth less than the least they may take, and those
  // left out of numbers a step apart are known from the others.
  if (most < nameRoom(0) || stepped(texts)) return false;
  const tall = nameHeight(paint) * spare;
  // Where flat ones would be fewer.
  if (way === 4) return Math.ceil(tall / step) < Math.ceil((widest + APART) / spare / step);
  return tall <= step * (way === 2 ? Math.SQRT1_2 : 1);
}

/** Whether `texts` are numbers a step apart, such as days or years. */
function stepped(texts: readonly string[]): boolean {
  const first = +texts[0]!;
  const step = +texts[1]! - first;
  // Within what adding decimals loses.
  const near = (text: string, i: number) => Math.abs(+text - first - i * step) * 1000;
  return texts.every((text, i) => !!text.trim() && near(text, i) < Math.abs(step));
}

/** How deep `names` reach from their row's start, written the way `way` says over bands `step` pixels wide. */
export function depthOf(names: AxisNames, step: number, way: number): number {
  const { texts, paint, measure, widest, most } = names;
  const angle = ANGLES[way]!;
  let { lines } = names;
  let longest = widest;
  if (angle) {
    // Turned names are written on one line each.
    if (lines > 1)
      for (const text of texts)
        longest = Math.max(longest, textWidth(oneLineText(text), paint, measure));
    return Math.min(most, textDepth(longest, textHeight(paint), angle));
  }
  if (way === 1)
    for (const text of texts)
      lines = Math.max(lines, brokenName(text, step, paint, measure).length);
  return textHeight(paint) + (lines - 1) * paint.lineHeight;
}

/** `name`'s lines, broken at spaces where they are wider than `room` leaves them. */
function brokenName(name: string, room: number, paint: TextPaint, measure: MeasureText): string[] {
  const width = room - APART - textWidth("", paint, measure);
  return name.split("\n").flatMap((line) => breakLine(line, width, LINES, measure, paint.css));
}

/**
 * The axis of `bands` over `range`, its names written the way `way` says,
 * turned ones shortened to the depth they may take, and with `edge`, to
 * where names turned by 45 degrees, which run toward it from their ticks,
 * would cross that edge of the chart. Names that meet even so are left out:
 * every k-th is written, for the least k that keeps them apart, flat ones no
 * wider than their share, or than their bands.
 */
export function planNames(
  { texts, paint, measure, widest, room, most, share }: AxisNames,
  bands: AxisBands,
  range: readonly [number, number],
  padding: number,
  way: number,
  edge = Number.POSITIVE_INFINITY,
): AxisPlan {
  const scale = new BandScale(bands.labels, range, padding);
  const step = Math.max(1e-9, scale.step);
  const angle = ANGLES[way]!;
  const tall = textHeight(paint);
  const around = textWidth("", paint, measure);
  // What a turned line's height leaves of the depth is its length's.
  const sin = textDepth(1, 0, angle);
  const length = (most - textDepth(0, tall, angle)) / sin;
  // Labels that say how they lie keep their names whole.
  const limit = way === THINNED && room ? Math.max(share, step - APART) : Number.POSITIVE_INFINITY;
  const cut = widest > limit;
  const apart = angle ? nameHeight(paint) / sin : Math.min(widest, limit) + APART;
  const every = way === 1 ? 1 : Math.ceil(apart / step);
  const ticks: number[] = [];
  for (let i = 0; i < texts.length; i += every) ticks.push(i);
  const written = ticks.map((i) => (angle ? oneLineText(texts[i]!) : texts[i]!));
  const fit = (line: string, width: number, middle: boolean) =>
    fitText(line, width - around, measure, paint.css, false, middle);
  const labels = fitApart(written, (k, middle) => {
    const text = written[k]!;
    if (angle) {
      // The room a name turned by 45 degrees has to the edge.
      const inside = Math.abs(scale.map(ticks[k]!) - edge) / sin - tall / 2;
      return fit(text, angle === -45 ? Math.min(length, inside) : length, middle);
    }
    if (way === 1) return brokenName(text, step, paint, measure).join("\n");
    if (!cut) return text;
    const lines = text.split("\n");
    return lines.map((line) => fit(line, limit, middle)).join("\n");
  });
  return {
    scale,
    ticks,
    labels,
    texts,
    every,
    ...(way && way < THINNED && { angle }),
    ...(cut && { most: limit - around }),
  };
}
