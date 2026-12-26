// Legends of continuous color scales. Marks that color by a ramp add one to
// the chart's legend; it brings its layout, drawing, and description, so
// charts without ramps carry none of this code.

import { escapeXml, n, rectMarkup } from "../draw/markup.ts";
import type { ShownField } from "../fields/chart.ts";
import { formatNumber } from "../format/format.ts";
import {
  centeredLines,
  lineCount,
  textHeight,
  textItem,
  textWidth,
  wrapText,
} from "../layout/text.ts";
import type {
  LegendFlow,
  LegendFlowItem,
  LegendOut,
  LegendPart,
  LegendText,
  MeasuredLegend,
} from "../model/legend.ts";
import { fraction, type SequentialScale } from "../scale/color.ts";
import { type GuideItem, LEGEND_SWATCH, type RampItem, rampOffsets } from "../scene/scene.ts";
import type { TextPaint } from "../style/style.ts";
import type { ColorRamp } from "./mark.ts";

const LEGEND_GAP = 16;
/** The ramp's width where it has the room, and the least it shrinks to in a row beside its title, and beside its values. */
const RAMP_WIDTH = 120;
const LEAST_BESIDE_TITLE = 60;
const LEAST_BESIDE_VALUES = 40;
/** Pixels between a title and the values on its line, and between a value and the ramp. */
const TITLE_GAP = 10;
const VALUE_GAP = 6;
/** Less than text may run past the width sums of others leave it, which round. */
const SLACK = 0.01;
/** What a legend beside a plot leaves it at the least: a plot 48 pixels wide with its axes, and the gap. */
const LEAST_PLOT = 64;
/**
 * The steps a legend too tall for its room is shortened by: 1, the ramp
 * between its values, under the title; 2, all of it on one line. Where the
 * least ramp has no room between the values, both leave it over them, and 2
 * the title out. Then a column takes more of the plot: 3, that untitled
 * stack, as wide as its values; 4, one line; and a row, 4, one line past the
 * width it wraps at, unless `flow.widest` keeps it in it.
 */
const SHORTEST = 4;

/**
 * The start of a line, up to the last place it may break at: after a
 * separator between digits, before a number's unit or exponent, or after a
 * word. A word before a number goes with it, as it may hold its sign, but
 * one of letters alone where the line breaks nowhere else.
 */
const LINE =
  /^(?:.*(?:\p{Nd}(?:[\p{P}\p{Z}](?=\p{Nd})|(?=[\p{L}\p{Sc}×%٪°]))|\s(?!\p{Nd}))|[\p{L}\p{Cf}]+\s)/su;

/** The last digits before a fraction of one or two on a line of its own, after a separator. */
const FRACTION = /([\p{P}\p{Z}])(\p{Nd}+\p{P})\n(\p{Nd}{1,2})$/u;

/**
 * `value` in lines that `fits` takes, each as long as it can be, but for
 * digits a short fraction goes with where they fit together; every character
 * but spaces at their ends kept. A wider room never takes more lines.
 */
function inLines(value: string, fits: (line: string) => boolean): string {
  if (fits(value)) return value;
  let lines = "";
  let line = "";
  for (const character of value.match(/.\p{M}*/gsu) ?? []) {
    line += character;
    while (line.length > character.length && !fits(line)) {
      const [kept] = line.match(LINE) ?? [line.slice(0, -character.length)];
      lines += `${kept!.trimEnd()}\n`;
      line = line.slice(kept!.length);
    }
  }
  return (lines + line)
    .trimEnd()
    .replace(FRACTION, (all, separator: string, digits: string, fraction: string) =>
      fits(digits + fraction) ? `${separator.trim()}\n${digits}${fraction}` : all,
    );
}

/**
 * Fits a legend with ramps to its room: one taller than that is shortened, a
 * step at a time; then it may lend panels some of its width. In a plot (`width`) too short for any form, it is one line
 * past its sides, as low as it goes.
 */
const fit: NonNullable<LegendOut["fit"]> = (measured, flow, measure) => {
  const { shortened = 0 } = flow;
  measured.again = (height, width, widest = flow.widest) => {
    const fitted = (changes: Partial<LegendFlow>) =>
      measure({ ...flow, ...changes })!.again!(height);
    const within = (room: number) =>
      fitted({ room, widest: room, shortened: 0, lend: undefined, whole: width === undefined });
    const tall = (legend: MeasuredLegend) => legend.height > height + SLACK;
    if (width !== undefined) {
      const inside = within(width);
      const past = Number.POSITIVE_INFINITY;
      return tall(inside) ? fitted({ room: past, widest: past, shortened: SHORTEST }) : inside;
    }
    if (tall(measured) && shortened < SHORTEST) return fitted({ widest, shortened: shortened + 1 });
    return flow.lend?.(measured, height, within) ?? measured;
  };
};

/** A ramp as SVG: a rectangle filled with a gradient of its stops, the gradient's id `id`. */
function rampMarkup(item: RampItem, id: string): string {
  const stops = item.stops
    .map(
      (color, i) =>
        `<stop offset="${n(item.offsets[i]! * 100)}%" stop-color="${escapeXml(color)}"/>`,
    )
    .join("");
  return `<defs><linearGradient id="${id}">${stops}</linearGradient></defs>${rectMarkup(item, item.radius, ` fill="url(#${id})"`)}`;
}

/** `scale` as legends draw it: titled `title`, its values as `field`'s display writes them. */
export function scaleRamp(scale: SequentialScale, title: string, field?: ShownField): ColorRamp {
  const { domain, midpoint, type } = scale;
  return { stops: scale.legendStops(), domain, midpoint, type, title, field };
}

/**
 * The legend of a continuous color scale: its title, unless blank, its low
 * and high values, and its ramp, no wider than its room. In rows, they stand
 * on one line while a ramp of 60 pixels fits, else the title goes over the
 * rest while one of 40 does, else they are stacked: the title, the ramp, and
 * the values under its ends, on lines of their own where they do not fit on
 * one. In a column they are stacked, so that a legend beside a plot keeps
 * its width as the chart's changes. One taller than its room is shortened
 * (see `SHORTEST`), past the width it aims at only for its values, and
 * loses its title before them: each form of a column is as wide as it needs
 * or as its room, so a plot beside it never narrows as the chart widens.
 */
export function rampLegend(scale: ColorRamp): LegendPart {
  const { title, domain, midpoint, stops, field, type } = scale;
  const log = type === "log";
  // Values as the field's display writes them, else as the chart's numbers.
  const writer = (locale: string | undefined) =>
    field?.writer() ?? ((value: number) => formatNumber(value, locale));
  const key = `ramp|${title}|${domain.join()}|${midpoint}|${type}|${stops.join()}`;
  const [lo, hi] = domain;
  // Where the midpoint falls between the ends, for diverging ramps: by
  // logarithms on a log ramp, whose ends and midpoint are above zero.
  const place = log ? Math.log10 : (value: number) => value;
  const middle =
    midpoint === undefined
      ? undefined
      : hi > lo
        ? Math.min(1, Math.max(0, fraction(place(midpoint), place(lo), place(hi))))
        : 0.5;
  const offsets = rampOffsets(stops, middle);
  return {
    key,
    colorbar: { kind: "ramp", ramp: scale, offsets },
    items(text: LegendText, out: LegendOut, flow: LegendFlow): LegendFlowItem[] {
      const { measure, lineHeight, locale } = text;
      const { wrap, shortened = 0 } = flow;
      const column = wrap === undefined;
      // The width it aims at (none in a plot narrower than the legend's inset),
      // and the most it takes for its values once shortened (see `SHORTEST`):
      // in a column the last steps leave a plot its least, those before them more.
      const room = Math.max(0, wrap ?? flow.room);
      const leaves = LEAST_PLOT + (shortened < 3 ? LEAST_BESIDE_VALUES : 0);
      const longest = shortened < SHORTEST ? 0 : Number.POSITIVE_INFINITY;
      const widest = shortened
        ? Math.max(room, flow.widest ?? (column ? 2 * room - leaves : longest))
        : room;
      out.fit = fit;
      const write = writer(locale);
      const low = write(lo);
      const high = write(hi);
      const items: GuideItem[] = [];
      out.guides.push({
        kind: "ramp",
        key,
        stops,
        middle,
        title: { text: title },
        low: { text: low },
        high: { text: high },
        rampMarkup,
        items,
      });

      const widthOf = (written: string, paint: TextPaint) => textWidth(written, paint, measure);
      // The values and the gaps beside a ramp between them, that with the
      // least ramp, and a title, unless blank, before them on one line.
      const first = widthOf(low, text.value);
      const last = widthOf(high, text.value);
      const ends = first + last + 2 * VALUE_GAP;
      const least = ends + LEAST_BESIDE_VALUES;
      const stacked = least > widest || (column && (!shortened || shortened === 3));
      const titled = title.trim() && !(stacked && shortened > 1) ? widthOf(title, text.title) : 0;
      const lead = titled && titled + TITLE_GAP;
      const oneLine =
        !stacked && (shortened > 1 || (!column && lead + ends + LEAST_BESIDE_TITLE <= room));
      // One narrowed for panels takes all the width they leave it, so that
      // they never lose any to another form of it.
      const whole = flow.whole ? room : Math.min(room, RAMP_WIDTH);
      // The ramp with its values: under its ends as wide as either needs, or
      // where the next step puts them beside it, as wide as that may be; there
      // in rows up to a whole ramp, in a column no wider than a ramp alone
      // unless they need more, with the title before them on one line.
      const width = stacked
        ? Math.min(
            shortened < 2 ? room : widest,
            Math.max(whole, shortened === 2 || shortened > 3 ? least : ends),
          )
        : Math.min(
            (oneLine ? lead : 0) + (column ? Math.max(least, whole) : ends + RAMP_WIDTH),
            Math.max(room, least),
          );
      // The most a line may take: a wider value is broken to it, and takes all
      // of it, so that a legend never narrows as its room grows.
      const most = Math.max(room, width);
      // On one line the title comes before a longer ramp, and is cut to what
      // the least one leaves; the description keeps it whole.
      const before = oneLine ? Math.min(lead, width - least) : 0;
      const left = oneLine ? before - TITLE_GAP : most;
      let shown = titled ? title : "";
      if (titled > left + SLACK) {
        const { css } = text.title;
        const within = left - widthOf("", text.title);
        shown = wrapText(title, within, measure, css, lineCount(title)).join("\n");
      }
      const start = shown.trim() ? before : 0;

      /** Text on a line of the legend, starting or ending `at` pixels in: its height, and what draws it. */
      const textAt = (
        at: number,
        lines: string,
        paint: TextPaint,
        anchor: "start" | "end" = "start",
      ) => ({
        height: Math.max(lineHeight, textHeight(paint, lines)),
        item: (x: number, y: number): GuideItem =>
          textItem(
            lines,
            centeredLines(lines, { x: x + at, y, anchor, baseline: "middle", angle: 0 }, paint),
            paint,
            text.surface,
            measure,
          ),
      });
      const fits = (line: string) => widthOf(line.trimEnd(), text.value) <= most;
      const from = textAt(start, inLines(low, fits), text.value);
      // Under the ramp's end the high value ends there, however wide its font draws it.
      const to = stacked
        ? textAt(width, inLines(high, fits), text.value, "end")
        : textAt(width - last, high, text.value);
      const ramp = {
        height: LEGEND_SWATCH,
        item: (x: number, y: number): GuideItem => ({
          type: "ramp",
          x: stacked ? x : x + start + first + VALUE_GAP,
          y: y - LEGEND_SWATCH / 2,
          width: stacked ? width : width - start - ends,
          height: LEGEND_SWATCH,
          radius: 2,
          stops,
          offsets,
        }),
      };

      const lines = stacked
        ? [[ramp], ...(ends > width ? [[from], [to]] : [[from, to]])]
        : [[from, ramp, to]];
      if (shown.trim()) {
        const heading = textAt(0, shown, text.title);
        if (oneLine) lines[0]!.unshift(heading);
        else lines.unshift([heading]);
      }
      // Several lines are rows of their own, nothing beside them, all as wide
      // as the legend, so that they stay aligned at their left.
      return lines.map((line) => ({
        width: oneLine ? width : Math.max(Math.min(left, titled), width),
        height: Math.max(...line.map((part) => part.height)),
        gap: oneLine ? LEGEND_GAP : Number.POSITIVE_INFINITY,
        breaks: !oneLine,
        place(x, y) {
          for (const part of line) items.push(part.item(x, y));
        },
      }));
    },
    describe(locale: string | undefined): string {
      const f = writer(locale);
      const middle = midpoint === undefined ? "" : `, diverging at ${f(midpoint)}`;
      const scale = log ? " on a log scale" : "";
      return `Color shows ${title} from ${f(domain[0])} to ${f(domain[1])}${scale}${middle}.`;
    },
  };
}
