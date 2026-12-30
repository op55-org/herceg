// Portable encoding types: how a mark's appearance follows its data. A
// channel is a field's value through a scale, a constant, or a condition on
// each row; categorical scales with fixed mappings go in the chart's
// `scales`; a mark's `style` maps series to looks and styles its parts
// (markers, leaders); `continuity` and `where` decide which observations
// lines and areas connect. See docs/architecture/marks.md, "Encodings".

import type { Expression } from "../data/expression.ts";
import type { FormatSpec, Room } from "./guides.ts";
import type { Side } from "./place.ts";
import type { Dash, Field } from "./spec.ts";
import type { SeriesPair } from "./state.ts";
import type { LabelStyle, PaintStyle, StrokeStyle, TextStyle } from "./style.ts";

/**
 * A point's shape. Every shape covers the area of a circle of the same
 * radius; "cross" is a plus and "x" the same turned 45 degrees.
 */
export type SymbolName =
  | "circle"
  | "square"
  | "triangle"
  | "diamond"
  | "cross"
  | "star"
  | "wye"
  | "triangle-down"
  | "x";

/**
 * A value per row: a field's value read through a scale (the channel's
 * default scale, "color" for colors, the one of the chart's `scales` that
 * `scale` names: of categories for a category field, a channel scale for a
 * number field; or with `scale: { type: "identity" }` the value itself),
 * the series' names through a scale (`{ series: true, scale }`: series of
 * marks naming one scale share colors, legend entries, and dodged places by
 * name, as a line and the band around it do), a constant, or a condition:
 * `then` where `when` (an expression over the row, or a rank test) holds,
 * `otherwise` elsewhere, and without `otherwise` no output there (the next
 * channel of a list, else the mark's fallback, as for a value a scale does
 * not map).
 */
export type ChannelSpec<V> =
  | { field: Field; scale?: string | IdentityScaleSpec }
  | { series: true; scale: string }
  | { value: V }
  | { condition: { when: Expression | RankSpec; then: V; otherwise?: V } };

/**
 * A rank test: true for the rows whose value of `field` (numbers or times)
 * is among the `top` (or `bottom`) n of the mark's rows, before level of
 * detail, facets, and hidden series. Values tied with the nth are in;
 * missing and infinite values never are.
 */
export type RankSpec =
  | {
      /** @integer @minimum 1 */
      top: number;
      field: Field;
      bottom?: never;
    }
  | {
      /** @integer @minimum 1 */
      bottom: number;
      field: Field;
      top?: never;
    };

/**
 * A channel, or channels tried in order: the first that gives a drawn item
 * (a row, or in a mark of several y fields a row of one series) an output
 * wins. A missing value, a value a scale does not map, and a failing
 * condition without `otherwise` give none; "transparent", 0, and a dash are
 * outputs. An entry after one that always gives an output (a constant, the
 * series' names, a condition with `otherwise`) is refused. A list splits
 * no series: a mark keeping its series names them (`series`).
 */
export type ChannelsSpec<V> = ChannelSpec<V> | ChannelList<V>;

/** Channels tried in order (see `ChannelsSpec`). @minItems 1 */
export type ChannelList<V> = readonly ChannelSpec<V>[];

/**
 * The color of the series of a mark of several value fields split by a
 * series field (a series per pair, see `SeriesPair`) by one part of their
 * pairs: their value field ("field": every series of revenue one color,
 * of cost another) or their series field's value ("series", as a `color`
 * naming the series field does). The part's values take the colors and
 * legend entries, and an entry hides every series of its value. A table's
 * field named "field" is no part: parts are the series'.
 */
export interface SeriesPartSpec {
  seriesPart: "field" | "series";
}

/** The color of a mark of series, which may be a part of its series' pairs (`SeriesPartSpec`). */
export interface SeriesColorSpec {
  color?: ChannelsSpec<string> | SeriesPartSpec;
}

/** A channel of each row's own look: any but the series' names, for what has no series (regions). */
export type RowChannelSpec<V> = Exclude<ChannelSpec<V>, { series: true }>;

/** A row channel, or row channels tried in order (see `ChannelsSpec`). */
export type RowChannelsSpec<V> = RowChannelSpec<V> | RowChannelList<V>;

/** Row channels tried in order (see `ChannelsSpec`). @minItems 1 */
export type RowChannelList<V> = readonly RowChannelSpec<V>[];

/**
 * A scale that maps nothing: each row's value is the channel's output (a
 * color for colors, a symbol's name, an area in square pixels for sizes,
 * pixels for widths, 0 to 1 for opacities, a dash), checked as the channel
 * checks its constants. Its values make no legend entries and split no
 * series.
 */
export interface IdentityScaleSpec {
  type: "identity";
}

/**
 * A continuous scale for channels other than position, in the chart's
 * `scales`: it maps a number field's values onto widths, opacities, sizes
 * (areas), or colors. Its domain is the fields' extent over the rows the
 * marks reading it draw, unless given; `range` is its outputs at the
 * domain's ends: two numbers, or two or more colors (hex, `rgb()`,
 * or "transparent": a ramp through them, evenly spaced). Inputs past the domain extend it, or with
 * `clamp` take its ends' outputs; colors stay at their ends. Outputs stay
 * in what the channel takes (opacities from 0 to 1, widths and sizes from
 * 0). Missing values, and values the scale cannot take (a log's zero or
 * less, a square root's negatives), take the mark's own paint; points,
 * which leave out rows missing a value they encode, leave those out.
 */
export interface ChannelScaleSpec {
  type: "linear" | "log" | "sqrt";
  /** The inputs mapped to `range`'s ends: two different numbers, positive for "log", not negative for "sqrt". */
  domain?: readonly [number, number];
  /** @minItems 2 */
  range: readonly [number, number] | readonly string[];
  clamp?: boolean;
}

/**
 * A mark's channels. `color` is the primary paint: a line's stroke, a bar's,
 * area's, region's, or point's fill, and text's color; `fill` and `stroke`
 * set those paints themselves and win over `color`. Marks take the channels
 * they draw (see each mark).
 */
export interface EncodingsSpec {
  color?: ChannelsSpec<string>;
  fill?: ChannelsSpec<string>;
  stroke?: ChannelsSpec<string>;
  dash?: ChannelsSpec<Dash>;
  symbol?: ChannelsSpec<SymbolName>;
  /** Stroke widths in pixels. @minimum 0 */
  strokeWidth?: ChannelsSpec<number>;
  /** A point's area in square pixels. @minimum 0 */
  size?: ChannelsSpec<number>;
  /** Opacities from 0 to 1. @minimum 0 @maximum 1 */
  opacity?: ChannelsSpec<number>;
}

/**
 * A scale of categories with fixed outputs, shared by the marks that name
 * it: every value takes the same color (or shape, dash, number) in every
 * mark and panel reading it, from any table, before facets and hidden
 * series, and keeps it while the data streams. With `domain`, its values
 * in that order and only those (others take `unknown`); without, the
 * values of the fields it reads, their dictionaries' order first. Values
 * `map` leaves out take the theme's palette (or the channel's defaults) by
 * their place in the domain. A chart declaring "color" colors every mark's
 * series and fields through it, unless a channel names another; without
 * it, values take the chart's colors of what they stand for (the same
 * field of the same table; see docs/architecture/marks.md, "Identity and
 * color").
 */
export interface OrdinalScaleSpec {
  /** Needed only without a `map`, which no other scale has. */
  type?: "ordinal";
  /**
   * Which panels share the scale's mapping: every panel of the chart (the
   * default), or each panel its own ("panel"), whose values then take
   * places in that panel's domain. @default "chart"
   */
  scope?: "chart" | "panel";
  /**
   * The values in order, and only those; legends list every one, drawn or
   * not. Null is the missing category's place (see `includeMissingCategory`),
   * and `{ field, value }` a pair's (see `OrdinalValue`).
   */
  domain?: readonly OrdinalValue[];
  /**
   * Outputs by value: by category (`{ "Site A": "#00ab41" }`), or as
   * `[value, output]` entries, which name pairs by their parts too
   * (`[[{ field: "cost", value: "South" }, "#e0464f"]]`).
   */
  map?: Readonly<Record<string, OrdinalOutput>> | readonly OrdinalEntry[];
  /** For values outside an explicit `domain`: the theme's muted color by default. */
  unknown?: OrdinalOutput;
}

/**
 * A value of a scale of categories: a category, null for the missing
 * category, or the pair of a value field and a series field's value that a
 * series of several value fields split by a series field stands for
 * (`SeriesPair`), named by its parts and never by its written name.
 */
export type OrdinalValue = string | null | SeriesPair;

/** What a scale of categories gives a value: a color, a shape, a dash, or a number. */
export type OrdinalOutput = string | number | Dash;

/** A value's output in a scale's `map`: a category or a pair, and what it takes. */
export type OrdinalEntry = readonly [value: string | SeriesPair, output: OrdinalOutput];

/** A point drawn at each observation of a line or an area: its shape, radius, and paint (the series' color by default). */
export interface MarkerStyle {
  symbol?: SymbolName;
  /** In pixels; 3 by default. @exclusiveMinimum 0 @default 3 */
  radius?: number;
  fill?: string;
  stroke?: string;
  /** @minimum 0 */
  strokeWidth?: number;
  /** From 0 to 1. @minimum 0 @maximum 1 */
  opacity?: number;
}

/** How one series (or, for marks of rows, one row) looks: its paint, and a line's or an area's markers. */
export interface SeriesStyle extends PaintStyle {
  marker?: MarkerStyle;
}

/**
 * Looks by value: each series whose `field` (constant within it) has a value
 * `map` names takes that look. Without `field`, series are named by their
 * source: a `series` field's value, or the value field of wide data
 * (`y: ["mean", "p95"]`). Marks of rows (bars, points) read each row's value.
 */
export interface StyleMapSpec {
  field?: Field;
  map: Readonly<Record<string, SeriesStyle>>;
}

/**
 * How a mark's parts look: its markers, and looks mapped by value (`by`).
 * The mark's body takes its flat paint options (`stroke`, `fill`,
 * `strokeWidth`, `dash`, `opacity`, ...); labels take their label object's
 * `style`, and their leaders its `leader`.
 */
export interface MarkStyleSpec {
  by?: StyleMapSpec;
  marker?: MarkerStyle;
}

/**
 * A calendar unit lines break at the boundaries of, in the chart's time
 * zone: weeks start on the chart's `weekStart`, quarters in January.
 */
export type CalendarBreak = "minute" | "hour" | "day" | "week" | "month" | "quarter" | "year";

/**
 * Which neighboring observations a line or area connects, decided before
 * it is drawn or reduced: never across a missing value, a row `defined`
 * rejects, more than `maxGap` along its positions (in their units; for
 * times, milliseconds or `{ milliseconds }`), or a boundary `breakBy` names
 * (a calendar unit, or a change of a field's value).
 */
export interface ContinuitySpec {
  defined?: Expression;
  /** @minimum 0 */
  maxGap?:
    | number
    | {
        /** @minimum 0 */
        milliseconds: number;
      };
  breakBy?: CalendarBreak | { field: Field };
}

/**
 * How an area stack piles its series: `offset` ("zero", "fill" for shares,
 * "center" or "wiggle" for streams), the layers' `order` (as listed, or
 * "inside-out", the largest in the middle), and what a series of a series
 * field counts as at a position other series have rows at but it has not
 * (`gaps`): zero, or the straight line between its rows on either side
 * ("interpolate"; zero beyond its first and last rows), and where the
 * stack stands (`support`): wherever any series has a row ("union"), or
 * only where every shown series has one or runs across ("intersection").
 * A series' run that its `continuity` breaks is a gap of the whole stack.
 */
export interface StackSpec {
  offset?: "zero" | "fill" | "center" | "wiggle";
  order?: "input" | "inside-out";
  gaps?: "zero" | "interpolate";
  support?: "union" | "intersection";
  groupBy?: StackGroup;
}

/**
 * What one stack of a mark of several value fields split by a series field
 * holds (a series per pair, see `SeriesPair`): each value field's series
 * ("field": revenue's regions in one stack, cost's in another) or each
 * series value's ("series": North's fields in one). Without it, every
 * series stands in one stack per position. Stacked bars of several stacks
 * stand side by side in their positions, in the order of the fields or
 * the series values.
 */
export type StackGroup = "field" | "series";

/**
 * A bar stack's parts: `offset` "zero" (signed, `true`'s) or "fill"
 * (shares of each stack's total, `"fill"`'s), and what each stack holds
 * (`groupBy`, see `StackGroup`).
 */
export interface BarStackSpec {
  offset?: "zero" | "fill";
  groupBy?: StackGroup;
}

/**
 * Where a label goes on what it labels. `attachment` is along the geometry:
 * a rule's start, middle, or end (left to right, or top to bottom), a
 * region's edge (`side`, top by default) from its start, or a bar's root,
 * middle, or tip. `outside` puts a label at a plot edge beyond it, and
 * `reserve` keeps room for it there; `offset` moves it away from its place,
 * in pixels.
 */
export interface LabelPlaceSpec {
  attachment?: "start" | "center" | "end";
  side?: Side;
  outside?: boolean;
  reserve?: boolean;
  offset?: number;
}

/**
 * Where labels in a track beside the plot go (series labels, text
 * following series, rules' labels): inside the plot or `outside` it, at
 * their `offset`; outside, keeping room in their side's track unless
 * `reserve` is false. Labels that keep room may give its `room`: the
 * labels' width in their track, box padding and halo inside it and
 * `offset` on top, in place of what they measure (a fixed room, kept from
 * the first frame, labels drawn or not), or bounds on what they measure
 * (`{ min, max }`). Labels wider than a fixed room, or than `max`, are
 * shortened with an ellipsis; `{ min }` alone never shortens. The track is
 * the most any mark's labels on that side keep, so charts whose sides hold
 * the same rooms line up (see docs/guide/layout.md, "What lines up").
 */
export type TrackPlaceSpec =
  | { outside: true; reserve?: true; offset?: number; room?: Room }
  | { outside?: boolean; reserve?: boolean; offset?: number; room?: never };

/**
 * A label place of a side track's labels (`TrackPlaceSpec`), with the
 * places along the geometry that `LabelPlaceSpec` gives: series labels'
 * and rules' (a vertical rule's labels stand above or below the plot,
 * where no track is kept, so they take no `room`).
 */
export type TrackLabelPlaceSpec = Pick<LabelPlaceSpec, "attachment" | "side"> & TrackPlaceSpec;

/**
 * One part of a label's text: literal text, a field's value of the row
 * the label is at (written with `format`, else as the field's display
 * writes it), the name of the series it labels (`{ series: true }`), its
 * value there (`{ value: true }`, the value the geometry has at the
 * label's place, written with `format`, else as its field's display writes
 * it), or a field's label (`{ label }`, its name without one).
 */
export type LabelPart =
  | string
  | {
      field: Field;
      format?: FormatSpec;
      style?: PartStyle;
      series?: never;
      value?: never;
      label?: never;
    }
  | {
      series: true;
      style?: PartStyle;
      field?: never;
      value?: never;
      format?: never;
      label?: never;
    }
  | {
      value: true;
      format?: FormatSpec;
      style?: PartStyle;
      field?: never;
      series?: never;
      label?: never;
    }
  | {
      label: Field;
      style?: PartStyle;
      field?: never;
      series?: never;
      value?: never;
      format?: never;
    };

/**
 * A part of a series' name: literal text, the series' own name (`{ series:
 * true }`: its value field's label, or its series value as its field's
 * display writes it), the value of a field constant within the series
 * (`{ field }`: the mark's series field, or a line's or area's color
 * field), written through its display, a field's label (`{ label }`,
 * its name without one), or for a series of a pair of a value field and a
 * series field's value, one part of it (`{ seriesPart: "field" }`: its
 * value field's label; `"series"`: its series value as written), which
 * orders and joins the parts of a pair's name: `[{ seriesPart: "series" },
 * ": ", { seriesPart: "field" }]` names "North: Revenue".
 */
export type NamePart =
  | string
  | { series: true; field?: never; label?: never; seriesPart?: never }
  | { field: Field; series?: never; label?: never; seriesPart?: never }
  | { label: Field; series?: never; field?: never; seriesPart?: never }
  | { seriesPart: "field" | "series"; series?: never; field?: never; label?: never };

/**
 * A series mark's name: text naming its one series, or parts naming each
 * series (`[{ series: true }, " p99"]`).
 */
export type NameSpec = string | NameParts;

/** @minItems 1 */
export type NameParts = readonly NamePart[];

/** A part of an axis' title: literal text, or a field's label (`{ label: "p99" }`). */
export type TitlePart = string | { label: Field };

/** An axis' title: text, or literal text and fields' labels in order. */
export type AxisTitleSpec = string | TitleParts;

/** @minItems 1 */
export type TitleParts = readonly TitlePart[];

/**
 * How a part of a label looks over the label's style: its size, weight,
 * slant, color, and opacity. Its halo, box, and alignment are the label's.
 */
export type PartStyle = Pick<
  TextStyle,
  "fontSize" | "fontWeight" | "fontStyle" | "color" | "opacity"
>;

/**
 * A label's text, its parts in order: `["Capacity: ", { value: true, format: { number: ".1f" } }]`.
 * @minItems 1
 */
export type LabelContent = readonly LabelPart[];

/**
 * A part naming a tree node's levels, in treemaps', sunbursts', and trees'
 * tooltips: its names from the top of the whole tree down to it, each as
 * its path field's display writes it, joined by `separator` (" / " by
 * default, as the default tooltip joins them). A node of the first level
 * writes its own name; the middle of a drilled view writes the levels it
 * stands for.
 */
export interface PathPart {
  path: true;
  separator?: string;
  style?: PartStyle;
  field?: never;
  series?: never;
  value?: never;
  label?: never;
  format?: never;
}

/**
 * A part writing a number the mark worked out for the item a tooltip is
 * on, by its name (`{ measure: "median" }`), with `format`, else as the
 * mark writes it. Marks say which measures their items have.
 */
export type MeasurePart<M extends string = string> = {
  measure: M;
  format?: FormatSpec;
  style?: PartStyle;
  field?: never;
  series?: never;
  value?: never;
  label?: never;
};

/**
 * A row or heading of the tooltip of a mark whose items summarize rows, its
 * parts in order: the parts labels take, and measures (`{ measure }`).
 * @minItems 1
 */
export type SummaryContent<M extends string> = readonly (LabelPart | MeasurePart<M>)[];

/**
 * A part of what a tree's nodes say (`Part`), written only for nodes of
 * `level` where it gives one, and left out for the others. Levels count in
 * the whole tree, whatever is drilled into: 0 is the whole tree's node
 * ("All"), 1 the top level (a path's first field), 2 the nodes under it.
 */
export type AtLevel<Part> = Part extends string
  ? Part
  : Part & {
      /** @integer @minimum 0 */
      level?: number;
    };

/** A part of a tree node's label: text, a field's value, or the node's value. */
export type TreeLabelPart = Exclude<LabelPart, { series: true } | { label: string }>;

/**
 * A tree node's tooltip row or heading, its parts in order: the parts
 * labels take, and `{ path: true }`, each for every node or for one `level`.
 * @minItems 1
 */
export type TreeContent = readonly AtLevel<LabelPart | PathPart>[];

/**
 * A label's text: constant `text`, each row's `field` (numbers written with
 * `format`), or `content` made of parts, styled as `style` says.
 */
export type LabelTextSpec = (
  | { text: string; field?: never; content?: never }
  | { field: Field; text?: never; content?: never }
  | { content: LabelContent; text?: never; field?: never; format?: never }
) & {
  format?: FormatSpec;
  style?: LabelStyle;
};

/**
 * What a label does where it would cover another of its overlap group:
 * drawn at its place anyway ("show"), left out ("hide", those of lower
 * `priority` first), or moved to the nearest free place its kind of label
 * allows, and left out where none is ("move").
 */
export type Overlap = "show" | "hide" | "move";

/**
 * How labels keep apart, written the same wherever a kind of label can
 * honor it: what a label does where it would cover another (`overlap`),
 * which labels keep apart (`overlapGroup`: the labels of every mark in a
 * panel naming the group; by default, every label of the panel naming
 * none, bars' value labels too), a line from each label
 * moved more than 6 pixels back to what it labels (`leader`: `true`, or its
 * look; in the color of what it labels, a series', a rule's stroke, or a
 * text mark's color, unless its look gives a stroke), and which labels
 * stay where some must go (`priority`, the
 * higher; 0 by default). Each kind takes the parts it honors (see
 * docs/guide/marks.md, "Labels that would overlap").
 */
export interface LabelLayoutSpec {
  overlap?: Overlap;
  overlapGroup?: string;
  leader?: boolean | StrokeStyle;
  priority?: number;
}

/**
 * A label of an annotation (text, rule, region): its text
 * (`LabelTextSpec`), placed as `place` says, kept apart from others as its
 * layout says ("show" by default).
 */
export type LabelSpec = LabelTextSpec & { place?: LabelPlaceSpec } & LabelLayoutSpec;

/** A rule's label: an annotation's label (`LabelSpec`) whose place is a track's, outside the plot taking a `room`. */
export type RuleLabelSpec = LabelTextSpec & { place?: TrackLabelPlaceSpec } & LabelLayoutSpec;

/**
 * Where along a series a label goes. At an observation, before level of
 * detail, in the series' own order: its first or last drawn ("first",
 * "last"), or its first or last drawn whose position is in the view along
 * the series' axis ("visible-start", "visible-end"); none where the series
 * has none in view. Or where the line as drawn meets the view's edge along
 * that axis, or its own end inside the view ("view-start", "view-end"):
 * the crossing nearest the path's start or end, read from the drawn path
 * (curves and steps as drawn, the last point before a gap). A label whose
 * point is outside the plot is not drawn.
 */
export type LabelAt =
  | "first"
  | "last"
  | "visible-start"
  | "visible-end"
  | "view-start"
  | "view-end";

/**
 * Labels that follow each series of a line: placed at `at`, saying
 * `content` (the series' name by default), placed as `place` says (beside
 * the point within the plot, or `outside` the plot at its edge, in a
 * `room` of their own where given) and styled as `style` says. A panel's series labels keep apart as `overlap` says:
 * "move" (the default) moves them along y as little as keeps them apart,
 * in the order of their points, and leaves out those of lowest `priority`
 * (then the last in series order) where the plot is too short for all;
 * "show" draws each at its point; "hide" leaves out those that would cover
 * one of higher priority. `leader` draws a line from each label displaced
 * more than 6 pixels from its place at its point back to that point, in
 * its series' color unless the leader's look gives a stroke.
 */
export interface SeriesLabelsSpec extends Omit<LabelLayoutSpec, "overlapGroup"> {
  at: LabelAt;
  content?: LabelContent;
  place?: TrackLabelPlaceSpec;
  style?: LabelStyle;
}

/**
 * Labels that follow each series of an area (see `SeriesLabelsSpec`): a
 * band's (`y1` and `y2`, or `x1` and `x2`) follow the edge `edge` names.
 */
export interface AreaLabelsSpec extends SeriesLabelsSpec {
  edge?: "y1" | "y2" | "x1" | "x2";
}

/**
 * A place on another mark's geometry that text follows: mark `mark`'s
 * series at `at` (see `SeriesLabelsSpec`).
 */
export interface MarkAnchorSpec {
  mark: string;
  at: LabelAt;
  edge?: "y1" | "y2" | "x1" | "x2";
}

/**
 * A bar's value label: the value (or with `field`, a field's), written with
 * `format`, or `content` made of parts (each written with its own format),
 * styled as `style` says (black or white by contrast with the bar inside
 * it unless `style.color` is set), on bars at least `minLength` pixels
 * long, placed as `place` says.
 */
export type BarLabelsSpec = (
  | { field?: Field; format?: FormatSpec; content?: never }
  | { content: LabelContent; field?: never; format?: never }
) & {
  style?: TextStyle;
  /** @minimum 0 */
  minLength?: number;
  place?: BarLabelPlaceSpec;
  /**
   * Labels that would cover another of their overlap group: drawn anyway
   * ("show", the default, keeping their place from labels that give way),
   * or left out ("hide"), the lower `priority`, then the later mark, then
   * the later in series and row order. Bars' labels stay at their bars: a
   * value moved away could read as its neighbor's. @default "show"
   */
  overlap?: "show" | "hide";
  /**
   * The labels these keep apart from: those of every mark in the panel
   * naming the group; by default, every label of the panel naming none
   * (see `LabelLayoutSpec`).
   */
  overlapGroup?: string;
  /** Which labels stay where some must give way: the higher; 0 by default. */
  priority?: number;
};

/**
 * Where bars' labels go: past each bar's end (`outside`, the default for
 * bars not stacked, just inside where past would leave the plot), or
 * inside it at its root, middle, or tip (`attachment`: "start", "center",
 * "end"; stacked bars' labels are inside, centered by default).
 */
export type BarLabelPlaceSpec =
  | {
      attachment?: "start" | "end";
      outside?: boolean;
      /**
       * Pixels between the label and the edge of its bar it stands at: past
       * the end, from the end outward; inside, from the end or the root
       * inward. Labels centered in their bar take none, nor do stacked
       * bars' unless attached at "start" or "end". @minimum 0 @default 4
       */
      offset?: number;
    }
  | { attachment: "center"; outside?: boolean; offset?: never };
