// The TypeScript forms of marks' encoding options: the portable types of
// spec/encoding.ts with field names checked against the table's schema and
// expressions built with `col`. Types only; the feature compiler reads the
// specs these become (see model/features.ts).

import type { Expr } from "../data/expr.ts";
import type { Expression } from "../data/expression.ts";
import type {
  CategoryField,
  NumberField,
  NumericField,
  PositionField,
  Schema,
} from "../data/table.ts";
import type {
  AtLevel,
  BarLabelPlaceSpec,
  CalendarBreak,
  IdentityScaleSpec,
  LabelAt,
  LabelLayoutSpec,
  MarkerStyle,
  PartStyle,
  SeriesPartSpec,
  SeriesStyle,
  SymbolName,
  TrackLabelPlaceSpec,
} from "../spec/encoding.ts";
import type { FormatSpec } from "../spec/guides.ts";
import type { Frame } from "../spec/place.ts";
import type { Dash } from "../spec/spec.ts";
import type { LabelStyle, TextStyle } from "../spec/style.ts";

/**
 * The option of marks whose items are rows (lines' and points'
 * observations, bars, annotations' rows): the field whose value names
 * each row's item, so that what addresses items (selections, a pinned
 * tooltip, transitions) follows the same item across appends, drops,
 * `reset`, and a table replaced by another. Without it, an item is its
 * row (its identity in its table), and a bar is named by its position.
 * Rows sharing a value are one item; a missing value names the row by its
 * identity. It neither splits series nor colors.
 */
export interface ItemKeyed<S extends Schema> {
  /** A category, number, or time field. */
  itemKey?: CategoryField<S> | NumericField<S>;
}

/** An expression: one built with `col`, or its JSON form. */
export type Condition = Expr<"boolean"> | Expression;

/** A CSS color: hex, `rgb()`, `hsl()`, a variable, or a name. */
export type CssColor =
  | `#${string}`
  | `rgb${string}`
  | `hsl${string}`
  | `var(${string})`
  | "transparent"
  | "currentColor"
  | NamedColor;

/**
 * A channel: a category field's values through a scale (`scale` names one of
 * the chart's `scales`; colors take "color" by default), a number or time
 * field's values through a channel scale of the chart's (one with a
 * `range`: widths, opacities, sizes, or colors), a field's values as they
 * are (`scale: { type: "identity" }`, or the name of an identity scale of
 * the chart's: colors, shapes, and dashes from category fields, sizes,
 * widths, and opacities from number fields), the series' names through a
 * scale (`{ series: true, scale }`, which joins marks' series by name: a
 * line and its band), a constant, or a condition on each row: `then` where
 * `when` (an expression, or a rank test) holds, `otherwise` elsewhere, and
 * without `otherwise` no output there.
 */
export type Channel<V, S extends Schema> =
  | { field: CategoryField<S>; scale?: string }
  | { field: NumericField<S>; scale: string }
  | {
      field: V extends number ? NumberField<S> : CategoryField<S>;
      scale: IdentityScaleSpec;
    }
  | { series: true; scale: string }
  | { value: V }
  | { condition: { when: Condition | RankTest<S>; then: V; otherwise?: V } };

/**
 * A rank test (see `RankSpec`): true for rows whose value of a number or
 * time field is among the `top` (or `bottom`) n of the mark's rows, ties
 * with the nth included.
 */
export type RankTest<S extends Schema> =
  | { top: number; field: NumericField<S>; bottom?: never }
  | { bottom: number; field: NumericField<S>; top?: never };

/**
 * A channel, or channels tried in order: the first that gives a drawn item
 * an output wins (see `ChannelsSpec`). A list splits no series.
 */
export type Channels<V, S extends Schema> = Channel<V, S> | readonly Channel<V, S>[];

/** A channel of each row's own look: any but the series' names (see `Channel`). */
export type RowChannel<V, S extends Schema> = Exclude<Channel<V, S>, { series: true }>;

/** A row channel, or row channels tried in order (see `Channels`). */
export type RowChannels<V, S extends Schema> = RowChannel<V, S> | readonly RowChannel<V, S>[];

/**
 * A color channel (see `Channel`), which also reads a number field without
 * a scale: its values take the colors the chart's field displays give
 * them (thresholds, and mappings with colors; docs/guide/fields.md).
 */
export type ColorChannel<S extends Schema> =
  | Channel<string, S>
  | { field: NumberField<S>; scale?: never };

/** A color channel, or color channels tried in order (see `Channels`). */
export type ColorChannels<S extends Schema> = ColorChannel<S> | readonly ColorChannel<S>[];

/** A color channel of each row's own look, or such channels tried in order: any but the series' names. */
export type RowColorChannels<S extends Schema> =
  | Exclude<ColorChannel<S>, { series: true }>
  | readonly Exclude<ColorChannel<S>, { series: true }>[];

/** A number or time field through the channel's own mapping: a color ramp, sizes by area, opacities. */
export interface MappedField<S extends Schema> {
  field: NumericField<S>;
  scale?: never;
}

/**
 * A place along an axis for each row (see `RowCoordinate`): a field `F`
 * (any position field, or a number or time one for values) on the axis'
 * scale or on a position scale of the chart's `scales` (`scale`), a share
 * of the plot read from a number field (`{ fraction: { field } }`), or
 * pixels from its edge (`{ px: { field } }`), each moved `offset` pixels.
 */
export type FieldCoordinate<S extends Schema, F extends string = PositionField<S>> =
  | { field: F; scale?: string; offset?: number }
  | { fraction: { field: NumberField<S> }; frame?: Frame; offset?: number }
  | { px: { field: NumberField<S> }; frame?: Frame; offset?: number };

/** A part of a label's text, reading fields `F` (see `LabelPart`). */
export type LabelPartOf<F extends string> =
  | string
  | {
      field: F;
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
  | { label: F; style?: PartStyle; field?: never; series?: never; value?: never; format?: never };

/** A part of a tree node's label, reading fields `F` (see `TreeLabelsSpec`). */
export type TreeLabelPartOf<F extends string> = AtLevel<
  Exclude<LabelPartOf<F>, { series: true } | { label: string }>
>;

/** A part of a series' name, of category fields `F` and labels of fields `L` (see `NamePart`). */
export type NamePartOf<F extends string, L extends string> =
  | string
  | { series: true; field?: never; label?: never; seriesPart?: never }
  | { field: F; series?: never; label?: never; seriesPart?: never }
  | { label: L; series?: never; field?: never; seriesPart?: never }
  | { seriesPart: "field" | "series"; series?: never; field?: never; label?: never };

/**
 * A pair's name of its own (see `PairName`), its value field one of the
 * table's number fields; the mark checks it is one of its own.
 */
export interface PairNameOf<S extends Schema> {
  field: NumericField<S>;
  value: string | null;
  name: string;
}

/**
 * A series mark's name (see `NameSpec`): text naming its one series, or
 * parts naming each: `[{ series: true }, " (", { field: "region" }, ") p99"]`.
 */
export type SeriesName<S extends Schema> =
  | string
  | readonly NamePartOf<CategoryField<S>, keyof S & string>[];

/** Labels following each series of a line (see `SeriesLabelsSpec`). */
export interface SeriesLabels<S extends Schema> extends Omit<LabelLayoutSpec, "overlapGroup"> {
  at: LabelAt;
  content?: readonly LabelPartOf<keyof S & string>[];
  place?: TrackLabelPlaceSpec;
  style?: LabelStyle;
}

/** Labels following each series of an area: along `edge` for a band's (see `AreaLabelsSpec`). */
export interface AreaLabels<S extends Schema> extends SeriesLabels<S> {
  edge?: "y1" | "y2" | "x1" | "x2";
}

/** A mark's channels (each mark takes those it draws). */
export interface Encodings<S extends Schema> {
  color?: ColorChannels<S>;
  fill?: ColorChannels<S>;
  stroke?: ColorChannels<S>;
  dash?: Channels<Dash, S>;
  symbol?: Channels<SymbolName, S>;
  strokeWidth?: Channels<number, S>;
  size?: Channels<number, S>;
  opacity?: Channels<number, S>;
}

/**
 * The channels `K` of a mark of series, whose `color` may also be a part
 * of its series' pairs (`{ seriesPart: "field" }`, see `SeriesPartSpec`).
 */
export type SeriesEncodings<S extends Schema, K extends keyof Encodings<S>> = Pick<
  Encodings<S>,
  Exclude<K, "color">
> & { color?: ColorChannels<S> | SeriesPartSpec };

/** Looks by value: by a field's value, or without `field`, by series (see `StyleMapSpec`). */
export interface StyleMap<S extends Schema> {
  field?: CategoryField<S>;
  map: Readonly<Record<string, SeriesStyle>>;
}

/** How a mark's parts look, and looks mapped by value (see `MarkStyleSpec`). */
export interface MarkStyle<S extends Schema> {
  by?: StyleMap<S>;
  marker?: MarkerStyle;
}

/** Which observations a line or area connects (see `ContinuitySpec`). */
export interface Continuity<S extends Schema> {
  defined?: Condition;
  maxGap?: number | { milliseconds: number };
  breakBy?: CalendarBreak | { field: CategoryField<S> };
}

/** A bar's value label (see `BarLabelsSpec`). */
export type BarLabels<S extends Schema> = (
  | { field?: CategoryField<S> | string; format?: FormatSpec; content?: never }
  | { content: readonly LabelPartOf<keyof S & string>[]; field?: never; format?: never }
) & {
  style?: TextStyle;
  minLength?: number;
  place?: BarLabelPlaceSpec;
  overlap?: "show" | "hide";
  overlapGroup?: string;
  priority?: number;
};

/** CSS's named colors. */
export type NamedColor =
  | "aliceblue"
  | "antiquewhite"
  | "aqua"
  | "aquamarine"
  | "azure"
  | "beige"
  | "bisque"
  | "black"
  | "blanchedalmond"
  | "blue"
  | "blueviolet"
  | "brown"
  | "burlywood"
  | "cadetblue"
  | "chartreuse"
  | "chocolate"
  | "coral"
  | "cornflowerblue"
  | "cornsilk"
  | "crimson"
  | "cyan"
  | "darkblue"
  | "darkcyan"
  | "darkgoldenrod"
  | "darkgray"
  | "darkgreen"
  | "darkgrey"
  | "darkkhaki"
  | "darkmagenta"
  | "darkolivegreen"
  | "darkorange"
  | "darkorchid"
  | "darkred"
  | "darksalmon"
  | "darkseagreen"
  | "darkslateblue"
  | "darkslategray"
  | "darkslategrey"
  | "darkturquoise"
  | "darkviolet"
  | "deeppink"
  | "deepskyblue"
  | "dimgray"
  | "dimgrey"
  | "dodgerblue"
  | "firebrick"
  | "floralwhite"
  | "forestgreen"
  | "fuchsia"
  | "gainsboro"
  | "ghostwhite"
  | "gold"
  | "goldenrod"
  | "gray"
  | "green"
  | "greenyellow"
  | "grey"
  | "honeydew"
  | "hotpink"
  | "indianred"
  | "indigo"
  | "ivory"
  | "khaki"
  | "lavender"
  | "lavenderblush"
  | "lawngreen"
  | "lemonchiffon"
  | "lightblue"
  | "lightcoral"
  | "lightcyan"
  | "lightgoldenrodyellow"
  | "lightgray"
  | "lightgreen"
  | "lightgrey"
  | "lightpink"
  | "lightsalmon"
  | "lightseagreen"
  | "lightskyblue"
  | "lightslategray"
  | "lightslategrey"
  | "lightsteelblue"
  | "lightyellow"
  | "lime"
  | "limegreen"
  | "linen"
  | "magenta"
  | "maroon"
  | "mediumaquamarine"
  | "mediumblue"
  | "mediumorchid"
  | "mediumpurple"
  | "mediumseagreen"
  | "mediumslateblue"
  | "mediumspringgreen"
  | "mediumturquoise"
  | "mediumvioletred"
  | "midnightblue"
  | "mintcream"
  | "mistyrose"
  | "moccasin"
  | "navajowhite"
  | "navy"
  | "oldlace"
  | "olive"
  | "olivedrab"
  | "orange"
  | "orangered"
  | "orchid"
  | "palegoldenrod"
  | "palegreen"
  | "paleturquoise"
  | "palevioletred"
  | "papayawhip"
  | "peachpuff"
  | "peru"
  | "pink"
  | "plum"
  | "powderblue"
  | "purple"
  | "rebeccapurple"
  | "red"
  | "rosybrown"
  | "royalblue"
  | "saddlebrown"
  | "salmon"
  | "sandybrown"
  | "seagreen"
  | "seashell"
  | "sienna"
  | "silver"
  | "skyblue"
  | "slateblue"
  | "slategray"
  | "slategrey"
  | "snow"
  | "springgreen"
  | "steelblue"
  | "tan"
  | "teal"
  | "thistle"
  | "tomato"
  | "turquoise"
  | "violet"
  | "wheat"
  | "white"
  | "whitesmoke"
  | "yellow"
  | "yellowgreen";
