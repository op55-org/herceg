// Segments: each row from one place to another, its width tapering between
// its ends, with a dot or an arrowhead at either. The custom mark's core
// draws them (custom.ts): its series, picking by shape, tooltips writing
// ranges, selection and dimming, the keyboard, the text alternative, value
// transitions, and every output. This module adds their options, their
// checks, and their outline, which is one filled path per row: the body
// between the ends (or the heads' bases), each head, each dot, all wound
// alike, so that where they overlap they paint once.

import type { MarkData, RowView, SchemaIn } from "../data/row-view.ts";
import type { CategoryField, NumericField, PositionField, Schema, Table } from "../data/table.ts";
import { n } from "../draw/markup.ts";
import type { MarkAxis } from "../options/mark-axis.ts";
import { SEGMENT_NAMES } from "../options/names.ts";
import { made } from "../options/refuse.ts";
import type { IdentityScaleSpec, RowChannelsSpec } from "../spec/encoding.ts";
import type {
  BandShare,
  Dodge,
  Frozen,
  SegmentCap,
  SegmentCapSpec,
  SegmentSpec,
  SegmentWidthSpec,
} from "../spec/spec.ts";
import { markOf, sourceOf, specOf } from "./build.ts";
import { namesColor } from "./colored.ts";
import {
  type CustomCore,
  type CustomDataOptions,
  type CustomSeries,
  customCore,
  isPast,
  later,
} from "./custom.ts";
import { dodgeGroup } from "./dodge.ts";
import type {
  ColorChannels,
  CssColor,
  ItemKeyed,
  RowChannel,
  RowChannels,
  SeriesName,
} from "./encoding.ts";
import type { DrawChannel } from "./features/encoded.ts";
import {
  CATEGORY,
  type Dodging,
  type Frame,
  frozen,
  type Mark,
  requireField,
  type TableMark,
} from "./mark.ts";
import { type Lines, packLines, type Span } from "./pack-lines.ts";
import type { Series } from "./series.ts";
import type { MarkTooltip } from "./tooltip-fields.ts";

/** A segment's width in pixels, as a share of its band, or a channel giving each row's pixels. */
export type SegmentWidth<S extends Schema> = number | BandShare | RowChannels<number, S>;

/**
 * A channel giving each row its cap: a condition, a constant, or a
 * category field through a scale whose outputs are "dot" and "arrow", or
 * holding those names (`scale: { type: "identity" }`). A row without an
 * output has no cap.
 */
export type SegmentCapChannel<S extends Schema> =
  | Exclude<RowChannel<SegmentCap, S>, { field: unknown }>
  | { field: CategoryField<S>; scale: string | IdentityScaleSpec };

/** What one end of a segment draws: a cap, or a channel (or channels tried in order) giving each row's. */
export type SegmentCapOption<S extends Schema> =
  | SegmentCap
  | SegmentCapChannel<S>
  | readonly SegmentCapChannel<S>[];

/**
 * Segments over a table: each row from its `from` place to its `to`
 * place. `x` and `y` are each a field, the same at both ends (a category
 * places rows in its bands), or a pair `[from, to]` of number or time
 * fields; at least one is a pair. Both ends count toward the axes'
 * domains.
 */
export interface SegmentOptions<S extends Schema> extends ItemKeyed<S> {
  x: PositionField<S> | readonly [from: NumericField<S>, to: NumericField<S>];
  y: PositionField<S> | readonly [from: NumericField<S>, to: NumericField<S>];
  /** Category field: one series per value; one series without it. */
  series?: CategoryField<S>;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * segment.
   */
  color?: CategoryField<S> | CssColor;
  /** The series' name in legends and tooltips; by default, the paired fields' ("start – end"). */
  label?: SeriesName<S>;
  /**
   * Pixels across, or a channel giving each row's (as `encode.strokeWidth`
   * on other marks): one for the whole segment, or `{ from, to }`,
   * tapering linearly between the body's ends (an arrowhead's base where
   * an end has one). `{ band: 0.7, max: 28 }` is a share of the band of the
   * category the segment is in, up to `max` pixels. By default, a line's
   * width. A row a channel gives no width is not drawn.
   */
  width?: SegmentWidth<S> | { from: SegmentWidth<S>; to: SegmentWidth<S> };
  /**
   * The least length drawn, in pixels: a shorter segment is drawn this
   * long around its middle, so that a moment shows and can be pointed at.
   * One of no length lies along its pair's axis (x where both are pairs)
   * and takes no arrowhead. Its values, tooltip, and axes stay as they
   * are. 0 by default.
   */
  minLength?: number;
  /**
   * On a category axis: `true`, rows of a band that overlap along the other
   * axis stand side by side, each in the first line free where it starts.
   * Every band divides into as many lines as the busiest needs (hidden
   * series give up theirs), whatever is in view. A width's share of the
   * band is then of its line.
   */
  pack?: boolean;
  /**
   * On a category axis: `true`, with `series`, the series side by side in
   * each band, on the bars (or box plots) splitting rows by that field;
   * `{ group }`, in the slot of the marks naming that group (see `Dodge`).
   * A width's share of the band is then of its series' part, and `pack`
   * packs each series within its own.
   */
  dodge?: Dodge;
  /**
   * What each end draws: nothing by default. A channel gives each row its
   * own (`{ condition: { when: col("open").eq(1), then: "arrow" } }`), and
   * none where it gives none. A segment shorter than its
   * arrowhead draws the head alone, its base at the other end; two heads
   * longer than the segment together each take half of it; a segment of no
   * length draws its dots (and its body, with `minLength`) and no arrowhead.
   */
  caps?: { from?: SegmentCapOption<S>; to?: SegmentCapOption<S> };
  /** Each row's own color (over its series') and opacity (from 0 to 1; by default 1). */
  encode?: { color?: ColorChannels<S>; opacity?: RowChannels<number, S> };
  /** What tooltips show besides the segment's ends: fields of the row, its content, a heading. */
  tooltip?: MarkTooltip<S>;
  /** `false` leaves the mark's series out of the legend; they still draw. */
  legend?: false;
  /** The y axis `y` maps to: "left" (default), "right" (`yRight`), or one of `yAxes`. */
  axis?: MarkAxis;
  /** With the chart's `facet`, draw all rows in every panel instead of splitting them. */
  facet?: "repeat";
  /**
   * What the mark's drawing is cut to: "plot" (the default), "chart", or
   * false for nothing, so dots and heads at the plot's edge show whole.
   */
  clip?: SegmentSpec["clip"];
  /** Where it is drawn among the panel's marks: higher above lower; 0 by default. */
  zIndex?: number;
  /** `false`: the pointer passes through the marks: clicks, hover, and context menus pick what is under them. */
  pick?: boolean;
  /** `false`: tooltips, hover, and the keyboard leave the marks out. */
  inspect?: boolean;
  /** With the chart's `panels`, the id of the panel to draw in, or "*" for every panel. */
  panel?: string;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
}

/** A cap's sizes, defaults filled in; undefined for a cap drawing nothing. */
type Cap = { dot: number } | { arrow: { length: number; width: number } } | undefined;

const DOT = 3;
const ARROW = { length: 10, width: 8 };

/** `value` as a size in pixels, refused unless it is a number of at least 0. */
function size(value: unknown, at: string): number {
  if (typeof value === "number" && value >= 0 && value < Infinity) return value;
  throw new TypeError(`${at}: expected a number of at least 0; received ${JSON.stringify(value)}`);
}

/** Whether a width is a share of the band. */
const isShare = (width: unknown): width is Frozen<BandShare> =>
  typeof width === "object" && width !== null && "band" in width;

const shareOf = (share: Frozen<BandShare>, band: number): number =>
  Math.min(share.band * band, share.max ?? Infinity);

/**
 * A constant width's pixels, checked: as given, or its share of a band
 * `band` pixels wide (undefined where the mark stands in none).
 */
function pixelsOf(width: unknown, at: string, band: number | undefined): number {
  if (!isShare(width)) return size(width, at);
  if (!(typeof width.band === "number" && width.band >= 0 && width.band <= 1))
    throw new TypeError(
      `${at}.band: expected a number from 0 to 1; received ${JSON.stringify(width.band)}`,
    );
  if (band === undefined)
    throw new TypeError(`${at}.band: needs x or y to be a category field; give one, or pixels`);
  if (width.max !== undefined) size(width.max, `${at}.max`);
  return shareOf(width, band);
}

/** What a cap draws in a band `band` pixels wide (see `pixelsOf`), its sizes checked. */
function capOf(cap: unknown, at: string, band: number | undefined): Cap {
  if (cap === "dot") return { dot: DOT };
  if (cap === "arrow") return { arrow: ARROW };
  const [[form, sizes] = [], ...others] =
    typeof cap === "object" && cap !== null ? Object.entries(cap) : [];
  if (others.length === 0 && typeof sizes === "object" && sizes !== null) {
    if (form === "dot") {
      const radius = size(sizes.radius ?? DOT, `${at}.dot.radius`);
      return radius > 0 ? { dot: radius } : undefined;
    }
    if (form === "arrow") {
      const length = size(sizes.length ?? ARROW.length, `${at}.arrow.length`);
      const width = pixelsOf(sizes.width ?? ARROW.width, `${at}.arrow.width`, band);
      // A head of no area is none: it takes nothing of the segment's length.
      return length > 0 && width > 0 ? { arrow: { length, width } } : undefined;
    }
  }
  throw new TypeError(
    `${at}: expected "dot", "arrow", { dot }, or { arrow }; received ${JSON.stringify(cap)}`,
  );
}

/** Reads a draw channel by its name, as the core's `encoded` gives it. */
type Encoded = (name: string, row: number, series?: CustomSeries) => unknown;

/**
 * What a row takes of an option, in a band `band` pixels wide: the
 * constant given, or its output of the option's channel.
 */
type RowOption<V> = (read: Encoded, row: number, band: number) => V | undefined;

/** An option its rows read through `channel`, one more of `channels`. */
function reading<V>(channels: DrawChannel[], channel: DrawChannel): RowOption<V> {
  channels.push(channel);
  return (read, row) => read(channel.name, row) as V | undefined;
}

/** The widths at a segment's ends, one option for both where one is given; undefined for a line's width. */
type Widths = readonly [RowOption<number>, RowOption<number>] | undefined;

function widthsOf(
  width: Frozen<SegmentSpec["width"]>,
  channels: DrawChannel[],
  band: number | undefined,
): Widths {
  if (width === undefined) return undefined;
  const one = (given: Frozen<SegmentWidthSpec>, name: string, path: string): RowOption<number> => {
    if (typeof given === "number" || isShare(given)) {
      const pixels = pixelsOf(given, `segment ${path}`, band);
      return isShare(given) ? (_read, _row, band) => shareOf(given, band) : () => pixels;
    }
    if (typeof given !== "object" || given === null)
      throw new TypeError(
        `segment ${path}: expected pixels, { band }, or a channel; received ${JSON.stringify(given)}`,
      );
    return reading(channels, { name, output: "strokeWidth", given, path });
  };
  if (typeof width === "object" && width !== null && ("from" in width || "to" in width)) {
    const ends = width as Frozen<{ from?: SegmentWidthSpec; to?: SegmentWidthSpec }>;
    for (const end of ["from", "to"] as const)
      if (ends[end] === undefined)
        throw new TypeError(
          `segment width.${end}: missing; { from, to } gives the widths at both ends, so give ${end}, or one width for the whole segment`,
        );
    return [one(ends.from!, "from", "width.from"), one(ends.to!, "to", "width.to")];
  }
  const whole = one(width as Frozen<SegmentWidthSpec>, "width", "width");
  return [whole, whole];
}

/** The forms of a channel, which no cap has. */
const CHANNEL_FORMS = ["condition", "value", "field", "series"];

/** What each row draws at an end of the segment; undefined for nothing. */
function capAt(
  given: Frozen<SegmentCapSpec> | undefined,
  end: "from" | "to",
  channels: DrawChannel[],
  band: number | undefined,
): RowOption<Frozen<SegmentCap>> | undefined {
  const path = `caps.${end}`;
  if (given === undefined) return undefined;
  const listed = Array.isArray(given);
  if (!listed && !CHANNEL_FORMS.some((form) => Object.hasOwn(Object(given), form))) {
    capOf(given, `segment ${path}`, band);
    return () => given as Frozen<SegmentCap>;
  }
  for (const [i, entry] of (listed ? given : [given]).entries())
    if ("field" in Object(entry) && entry.scale === undefined)
      throw new TypeError(
        `segment ${path}${listed ? `[${i}]` : ""}.scale: a field gives caps through a scale of "dot" and "arrow"; name one, or give { type: "identity" }`,
      );
  return reading(channels, {
    name: path,
    output: "cap",
    given: given as RowChannelsSpec<unknown>,
    path,
    check: (cap, at) => capOf(cap, at, band),
  });
}

/** How far a cap reaches past its end: a dot's radius, an arrowhead's half base. */
const reachOf = (cap: Cap): number => (!cap ? 0 : "dot" in cap ? cap.dot : cap.arrow.width / 2);

/** A point as path data writes it. */
const at = (x: number, y: number) => `${n(x)} ${n(y)}`;

/** A dot of radius `r` about (cx, cy), wound as the rest of the outline (clockwise on screen). */
function dot(cx: number, cy: number, r: number): string {
  // Across twice the radius as written (see draw/symbols.ts).
  const radius = n(r);
  const d = n(+radius * 2);
  return `M${at(cx - r, cy)}a${radius} ${radius} 0 1 1 ${d} 0a${radius} ${radius} 0 1 1 -${d} 0Z`;
}

/**
 * The outline of a segment from (x0, y0) to (x1, y1) in pixels, `w0` and
 * `w1` wide at its body's ends, with caps `from` and `to`; "" for one
 * that paints nothing. Every subpath is wound clockwise on screen, so the
 * nonzero rule fills their union.
 */
export function segmentOutline(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  w0: number,
  w1: number,
  from: Cap,
  to: Cap,
): string {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const r0 = from && "dot" in from ? from.dot : 0;
  const r1 = to && "dot" in to ? to.dot : 0;
  // Of no length, it has no direction for a body or a head: its dots, the larger where both are.
  if (!(length > 0)) {
    const r = Math.max(r0, r1);
    return r > 0 ? dot(x0, y0, r) : "";
  }
  const [ux, uy] = [(x1 - x0) / length, (y1 - y0) / length];
  // Across the segment: (nx, ny) is (ux, uy) turned a quarter clockwise on screen.
  const [nx, ny] = [-uy, ux];
  const head0 = from && "arrow" in from ? from.arrow : undefined;
  const head1 = to && "arrow" in to ? to.arrow : undefined;
  let a0 = head0?.length ?? 0;
  let a1 = head1?.length ?? 0;
  // Heads longer than the segment: two meet in its middle, one alone ends at the other end.
  if (a0 + a1 > length) {
    if (head0 && head1) a0 = a1 = length / 2;
    else if (head0) a0 = length;
    else a1 = length;
  }
  // The bases' middles, where the body ends: computed once, read by the body and the heads alike.
  const [bx0, by0] = [x0 + ux * a0, y0 + uy * a0];
  const [bx1, by1] = [x1 - ux * a1, y1 - uy * a1];
  let d = "";
  if (length - a1 > a0 && (w0 > 0 || w1 > 0))
    d += `M${at(bx0 - (nx * w0) / 2, by0 - (ny * w0) / 2)}L${at(bx1 - (nx * w1) / 2, by1 - (ny * w1) / 2)}L${at(bx1 + (nx * w1) / 2, by1 + (ny * w1) / 2)}L${at(bx0 + (nx * w0) / 2, by0 + (ny * w0) / 2)}Z`;
  if (head1) {
    const half = head1.width / 2;
    d += `M${at(bx1 - nx * half, by1 - ny * half)}L${at(x1, y1)}L${at(bx1 + nx * half, by1 + ny * half)}Z`;
  }
  if (head0) {
    const half = head0.width / 2;
    d += `M${at(x0, y0)}L${at(bx0 - nx * half, by0 - ny * half)}L${at(bx0 + nx * half, by0 + ny * half)}Z`;
  }
  if (r0 > 0) d += dot(x0, y0, r0);
  if (r1 > 0) d += dot(x1, y1, r1);
  return d;
}

/** What a segment of no length draws of a cap: a dot; an arrowhead has nowhere to point. */
const dotOf = (cap: Cap): Cap => (cap && "dot" in cap ? cap : undefined);

/** How a draw places rows within their bands. */
interface Placing {
  /** The axis a category places rows in bands along, if either. */
  readonly along: "x" | "y" | undefined;
  readonly pack: boolean;
  /** A dodged series' part of its bands, in pixels: its center from theirs, and its width. */
  part(s: Series, frame: Frame): { center: number; width: number } | undefined;
}

/**
 * The library's draw of segments from their options: for each row of each
 * series shown, its outline as its item, at least `least` pixels long,
 * filled in its color (its own, or its series'), at its opacity, within its
 * band as `placing` says. Rows missing a place, an end, or a width a
 * channel gives draw nothing, and take no line.
 */
function drawOf(
  [toX, toY]: readonly [string | undefined, string | undefined],
  placing: Placing,
  widths: Widths,
  caps: readonly (RowOption<Frozen<SegmentCap>> | undefined)[],
  least: number,
  colored: boolean,
  opaque: boolean,
  ink: { reach: number },
): CustomCore["draw"] {
  const { along } = placing;
  /** Each panel's rows as last packed, which the frames of a value transition to them keep. */
  const packs = new WeakMap<Frame["plot"], Lines>();
  return ({ table, series, x, y, bandwidth, item, path, encoded, theme }, shown, frame, seen) => {
    const read = encoded as Encoded;
    ink.reach = 0;
    // The second field of a pair: the frame's values while values move.
    // A field may be named "": a pair's second is there when given.
    const ends = [
      toX === undefined ? undefined : table.numbers(toX as never),
      toY === undefined ? undefined : table.numbers(toY as never),
    ];
    const line = theme.style.line.strokeWidth;
    /** Where a row's ends are in pixels, in the middle of its band; undefined for a row without an end, or outside every band. */
    const placeOf = (s: CustomSeries, row: number) => {
      if (along && !(s[along][row]! >= 0)) return undefined;
      const x0 = x(s.x[row]!);
      const y0 = y(s.y[row]!);
      const x1 = ends[0] ? x(ends[0][row]!) : x0;
      const y1 = ends[1] ? y(ends[1][row]!) : y0;
      return Number.isFinite(x0 + y0 + x1 + y1) ? ([x0, y0, x1, y1] as const) : undefined;
    };
    /** Reads rows' widths and caps in bands `band` pixels wide; undefined for a row given no width. */
    const looksIn = (band: number) => {
      // What each cap given draws: options and conditions give few.
      const drawn = new Map<unknown, Cap>();
      const capIn = (cap: RowOption<Frozen<SegmentCap>> | undefined, row: number) => {
        const given = cap?.(read, row, band);
        if (given === undefined) return undefined;
        if (!drawn.has(given)) drawn.set(given, capOf(given, "caps", band));
        return drawn.get(given);
      };
      return (row: number) => {
        const w0 = widths ? widths[0](read, row, band) : line;
        const w1 = !widths || widths[1] === widths[0] ? w0 : widths[1](read, row, band);
        return w0 === undefined || w1 === undefined
          ? undefined
          : ([w0, w1, capIn(caps[0], row), capIn(caps[1], row)] as const);
      };
    };
    // Each series' part of its bands, read once: series may share one (a stack's companions).
    const parts = shown.map(
      (s) => placing.part(s, frame) ?? { center: 0, width: along ? bandwidth[along] : 0 },
    );
    let lines = frame.between && packs.get(frame.plot);
    if (placing.pack && !lines) {
      const [across, second] =
        along === "x" ? (["y", ends[1]!] as const) : (["x", ends[0]!] as const);
      // A band of any width tells what draws nothing, and so takes no line.
      const lookOf = looksIn(1);
      const spans: Span[] = [];
      series.forEach((s, i) => {
        const slot = parts.findIndex(({ center }) => center === parts[i]!.center);
        for (let k = 0; k < s.length; k++) {
          const row = s.rowAt(k);
          const look = placeOf(s, row) && lookOf(row);
          if (!look) continue;
          const [a, b] = [s[across][row]!, second[row]!];
          const [w0, w1, from, to] = look;
          // Of no length, a row draws its dots, and its body where a least length gives it one.
          const heads = a === b ? dotOf(from) || dotOf(to) : from || to;
          if (heads || ((w0 || w1) && (a !== b || least)))
            spans.push({
              row,
              group: s[along!][row]! * series.length + slot,
              start: Math.min(a, b),
              end: Math.max(a, b),
            });
        }
      });
      lines = packLines(spans);
      if (frame.keyed) packs.set(frame.plot, lines);
    }
    series.forEach((s, i) => {
      const { center, width } = parts[i]!;
      // Of the series' part, or of the row's line in it.
      const band = width / (lines?.count ?? 1);
      const lookOf = looksIn(band);
      for (let k = 0; k < s.length; k++) {
        const row = s.rowAt(k);
        const place = placeOf(s, row);
        const look = place && lookOf(row);
        if (!look) continue;
        let [w0, w1, from, to] = look;
        const shift = center + band * (lines?.of.get(row) ?? 0);
        const [dx, dy] = along === "x" ? [shift, 0] : [0, shift];
        const [px0, py0, px1, py1] = place;
        const length = Math.hypot(px1 - px0, py1 - py0);
        if (!length) [from, to] = [dotOf(from), dotOf(to)];
        // How far each end moves out from the middle: along the segment, or its pair's axis.
        const out = Math.max(0, least - length) / 2;
        const [ox, oy] = length
          ? [((px1 - px0) / length) * out, ((py1 - py0) / length) * out]
          : ends[0]
            ? [out, 0]
            : [0, out];
        const [ax, ay] = [px0 + dx - ox, py0 + dy - oy];
        const [bx, by] = [px1 + dx + ox, py1 + dy + oy];
        const thick = Math.max(w0 / 2, w1 / 2, reachOf(from), reachOf(to));
        // What may paint nothing (no length left between its ends, or nothing along it) is
        // written now, as it is no item then.
        const unseen =
          isPast(seen, ax, ay, bx, by, thick) && thick > 0 && Math.hypot(bx - ax, by - ay) > 0;
        const d = (unseen ? later(segmentOutline) : segmentOutline)(
          ax,
          ay,
          bx,
          by,
          w0,
          w1,
          from,
          to,
        );
        if (!d) continue;
        ink.reach = Math.max(ink.reach, out + thick);
        const fill =
          (colored ? (read("color", row, s) as string | undefined) : undefined) ?? s.color;
        const opacity = opaque ? undefined : (read("opacity", row) as number | undefined);
        item(s, row, () => path(d, { fill, opacity }));
      }
    });
  };
}

/** Segments from a spec, over `table` or a view of it (`view`): a custom mark of ranges whose draw is the library's. */
export function segmentMark(input: SegmentSpec, table: Table, view?: RowView): Mark {
  const spec = frozen(input);
  const pair = (axis: "x" | "y") => {
    const given = spec[axis] as unknown;
    if (typeof given === "string") return undefined;
    if (
      !Array.isArray(given) ||
      given.length !== 2 ||
      !given.every((field) => typeof field === "string")
    )
      throw new TypeError(
        `segment ${axis}: expected a field, or a pair of fields [from, to]; received ${JSON.stringify(given)}`,
      );
    return given as unknown as readonly [string, string];
  };
  const [xs, ys] = [pair("x"), pair("y")];
  if (!xs && !ys)
    throw new TypeError(
      "segment x, y: a segment goes from one place to another; give x or y a pair of field names [from, to]",
    );
  // A category names the series unless it is a color (colored.ts).
  let { series } = spec;
  let color: string | undefined;
  if (spec.color !== undefined) {
    if (
      namesColor(
        "segment",
        spec.color,
        table,
        `give series: "${spec.color}", or encode.color: { value: "${spec.color}" }`,
      )
    )
      color = spec.color;
    else {
      requireField(table, spec.color, CATEGORY, "segment color");
      if (series !== undefined && series !== spec.color)
        throw new TypeError(
          "segment color: colors the series, so it names their field; give series or color, or the same field for both",
        );
      series = spec.color;
    }
  }
  const bandedOn = (axis: "x" | "y", fields: readonly string[] | undefined) =>
    !fields && table.has(spec[axis] as string) && table.kind(spec[axis] as never) === "category";
  const along = bandedOn("x", xs) ? "x" : bandedOn("y", ys) ? "y" : undefined;
  // Constants are checked now, in a band of any width; draws read them in theirs.
  const band = along && 1;
  const channels: DrawChannel[] = [];
  const widths = widthsOf(spec.width, channels, band);
  const caps = (["from", "to"] as const).map((end) => capAt(spec.caps?.[end], end, channels, band));
  const least = spec.minLength === undefined ? 0 : size(spec.minLength, "segment minLength");
  const { encode } = spec;
  if (encode?.color !== undefined)
    channels.push({ name: "color", output: "color", given: encode.color, path: "encode.color" });
  if (encode?.opacity !== undefined)
    channels.push({
      name: "opacity",
      output: "opacity",
      given: encode.opacity,
      path: "encode.opacity",
    });
  if (spec.pack !== undefined && typeof spec.pack !== "boolean")
    throw new TypeError(
      `segment pack: expected true or false; received ${JSON.stringify(spec.pack)}`,
    );
  const group = dodgeGroup(spec.dodge, "segment");
  if ((spec.pack || spec.dodge) && !along)
    throw new Error(
      `segment ${spec.pack ? "pack" : "dodge"}: places rows side by side in the bands of a category; give x or y a category field`,
    );
  if (spec.dodge && series === undefined && group === undefined)
    throw new Error("segment dodge: places series side by side; give a series field");
  // Its slots are the feature compiler's to read (band-slots.ts).
  const dodging: Dodging | undefined = spec.dodge
    ? { along: along!, owner: false, group, apart: series !== undefined, lazy: true }
    : undefined;
  const ink = { reach: 0 };
  const draw = drawOf(
    [xs?.[1], ys?.[1]],
    {
      along,
      pack: !!spec.pack,
      part: (s, frame) => (dodging ? frame.features?.share(mark, s, frame) : undefined),
    },
    widths,
    caps,
    least,
    encode?.color !== undefined,
    encode?.opacity === undefined,
    ink,
  );
  const mark: Mark = customCore(
    table,
    {
      x: xs ?? (spec.x as string),
      y: ys ?? (spec.y as string),
      ...(series !== undefined && { series }),
      ...(spec.label !== undefined && { label: spec.label as string }),
      ...(spec.tooltip && {
        tooltip: spec.tooltip as NonNullable<CustomDataOptions<Schema>["tooltip"]>,
      }),
    },
    view,
    {
      spec: series === spec.series ? spec : frozen({ ...input, series }),
      channels,
      draw,
      // Transitions move what the channels read, as a custom mark's encode;
      // caps read the new rows alone, so their change leaves the ends moving.
      declared: {
        itemKey: spec.itemKey,
        series,
        encode: Object.fromEntries(
          channels.filter((c) => c.output !== "cap").map((c) => [c.name, c.given]),
        ),
      },
      color,
      noun: "segment",
    },
  );
  return Object.assign(mark, { inkReach: () => ink.reach, dodging });
}

/**
 * Segments over a table or a view of its rows: each row from one place
 * to another, its width tapering between its ends, with a dot or an
 * arrowhead at either. Rows are items, picked by their shapes; tooltips
 * write their ends as ranges ("12 – 40", "(1, 2) – (3, 4)"); legends,
 * selection, the keyboard, value transitions of both ends and of their
 * channels, and every output follow, as custom marks' do. Meant for
 * thousands of segments, not millions.
 *
 * ```ts
 * segment(forecasts, {
 *   x: ["start", "end"],
 *   y: "id",
 *   color: "category",
 *   width: { from: { field: "confidence", scale: "widths" }, to: 1 },
 *   caps: { from: "dot", to: "arrow" },
 * })
 * ```
 */
export function segment<D extends MarkData>(
  data: D,
  options: SegmentOptions<SchemaIn<D>>,
): TableMark<Frozen<SegmentSpec>, SchemaIn<D>> {
  const [table, view] = sourceOf(data, "segment");
  const spec = specOf<SegmentSpec>("segment", SEGMENT_NAMES, options, table);
  return made(
    markOf(table, spec, () => segmentMark(spec, table, view)) as unknown as TableMark<
      Frozen<SegmentSpec>,
      SchemaIn<D>
    >,
    "segment",
    options,
  );
}
