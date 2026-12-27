// Portable style types: how text and shapes look, by visual role. Styles
// cascade from the theme to the chart's guides, then to a panel's, each
// level giving only the properties it changes (see
// docs/architecture/layout.md, "Themes and styles"). Colors are CSS colors, or CSS variables with a fallback for
// static output (`var(--ink, #1c2333)`).

import type { Dash } from "./spec.ts";

/**
 * Space around or inside a box, in CSS pixels: the same on every side, or each side's own.
 * @minimum 0
 */
export type Insets =
  | number
  | {
      /** @minimum 0 */
      readonly top?: number;
      /** @minimum 0 */
      readonly right?: number;
      /** @minimum 0 */
      readonly bottom?: number;
      /** @minimum 0 */
      readonly left?: number;
    };

/**
 * An outline drawn around text to keep it readable over lines and fills:
 * "auto" (the default for text over data) is the color of the surface
 * under the text, whatever the text's own color (under a transparent
 * background, black behind light text and white behind dark, as the page
 * likely is); `false` draws none; or a color of its own, 3 pixels wide by
 * default.
 */
export type Halo =
  | "auto"
  | false
  | {
      color: string;
      /** @minimum 0 */
      width?: number;
      /** @minimum 0 @maximum 1 */
      opacity?: number;
    };

/** A box drawn behind text. */
export interface TextBox {
  fill: string;
  stroke?: string;
  /** @minimum 0 */
  strokeWidth?: number;
  /** Corner radius in pixels. @minimum 0 */
  radius?: number;
}

/**
 * How text looks. Every property is optional: what a level of the cascade
 * leaves out it inherits. Text takes its color from `color`, never `fill`.
 */
export interface TextStyle {
  /** A CSS font family list. */
  font?: string;
  /** In CSS pixels. @exclusiveMinimum 0 */
  fontSize?: number;
  /** 100 to 900; 400 is normal, 600 semibold, 700 bold. @integer @minimum 1 @maximum 1000 */
  fontWeight?: number;
  fontStyle?: "normal" | "italic";
  color?: string;
  /** From 0 to 1. @minimum 0 @maximum 1 */
  opacity?: number;
  /**
   * The distance between lines of text, as a multiple of `fontSize`; 1.25 by default.
   * @exclusiveMinimum 0 @default 1.25
   */
  lineHeight?: number;
  /**
   * Where text sits in the span it is placed in: the chart's width for its
   * title, the plot's for a panel's title, an axis' length for its title;
   * for text placed at a point (text marks, labels of rules, regions, and
   * series, flat tick labels along x), which side of its block, or its
   * middle, is there. Each text has a natural alignment when this is left
   * out (a chart's title starts at the left, an axis title is centered).
   */
  align?: "start" | "center" | "end";
  /**
   * Where a block of text stands across its lines from the point it is
   * placed at: that point at its top, middle, or bottom (its box's edge,
   * when it has a background), before any turn. For text marks, labels of
   * rules, regions, and series, and flat tick labels along y (at their
   * ticks). Each text has a natural placement when this is left out (a
   * rule's label above it, tick labels centered on their ticks); titles and
   * legends fill rows of their own, which it does not move them in. A mark's
   * label also takes "baseline" (`LabelStyle`).
   */
  verticalAlign?: "top" | "middle" | "bottom";
  halo?: Halo;
  /** A box behind the text; `false` for none. */
  background?: TextBox | false;
  /** Room between the text and its box, in pixels. */
  padding?: Insets;
}

/**
 * How a mark's label looks (text marks' `label.style`, rules' and regions'
 * labels, series' `labels.style`): a `TextStyle` whose `verticalAlign` also
 * takes "baseline", which puts the first line's alphabetic baseline at the
 * label's point, later lines `lineHeight` below it. Its box, halo, and
 * where it stays inside the chart are its block's, the first line's box
 * reaching half a line and half the font's x-height above the baseline. It
 * keeps apart from other labels as the other alignments do: by its block,
 * except a text mark's label with neither a background nor parts in styles
 * of their own, which keeps apart by its text (0.6 em above its first
 * line's middle and below its last's). Style
 * roles (`text`, `tickLabel`, ...), titles, legends, and tick labels take
 * `TextStyle`, so nothing inherits "baseline".
 */
export interface LabelStyle extends Omit<TextStyle, "verticalAlign"> {
  /**
   * Where the label's block stands across its lines from its point: that
   * point at its top, middle, or bottom (its box's edge, when it has a
   * background), or at its first line's alphabetic baseline ("baseline"),
   * before any turn. Each label has a natural placement when this is left
   * out (a rule's label above it, a series' label on its point's height).
   */
  verticalAlign?: "top" | "middle" | "bottom" | "baseline";
}

/** How a line looks: its color, width in pixels, dash pattern, and opacity. */
export interface StrokeStyle {
  stroke?: string;
  /** @minimum 0 */
  strokeWidth?: number;
  dash?: Dash;
  /** From 0 to 1. @minimum 0 @maximum 1 */
  opacity?: number;
}

/** How a filled shape looks: a fill and an outline. */
export interface PaintStyle extends StrokeStyle {
  fill?: string;
  /** @minimum 0 @maximum 1 */
  fillOpacity?: number;
  /** @minimum 0 @maximum 1 */
  strokeOpacity?: number;
}

/** A plot's area: a background under its grid lines and a border around it. */
export interface PlotStyle {
  fill?: string;
  stroke?: string;
  /** @minimum 0 */
  strokeWidth?: number;
}

/**
 * Styles by visual role. A theme gives every role its defaults; a guide or
 * panel gives the roles it draws. Text roles start from `text`.
 */
export interface StyleRoles {
  /** Every text's base: the font and size most of all. */
  text?: TextStyle;
  /** The chart's title. */
  title?: TextStyle;
  /** Subplots' titles and facet panels' headers. */
  panelTitle?: TextStyle;
  axisTitle?: TextStyle;
  /** The labels of an axis' ticks, and the values a legend of a color ramp or a key writes. */
  tickLabel?: TextStyle;
  /** A legend's entries. */
  legendLabel?: TextStyle;
  /** The titles of a legend's color ramps and keys. */
  legendTitle?: TextStyle;
  /** Each panel's plot area. */
  plot?: PlotStyle;
  /** Grid lines across a plot. */
  grid?: StrokeStyle;
  /** An axis' line along the plot. */
  axisLine?: StrokeStyle;
  /** An axis' tick marks. */
  tick?: StrokeStyle;
  /** The line the pointer's, the keyboard's, and other charts' cursors draw across a plot. */
  crosshair?: StrokeStyle;
  /**
   * The outline of the item the pointer or the pinned tooltip is on, in
   * charts of items (slices, sectors, nodes, stages): the theme's text color
   * at 2 pixels by default. `stroke: "none"`, a zero width, or a zero opacity
   * leaves it out. The keyboard's cursor keeps that default whatever this
   * says, as its ring on series points does, so this cannot hide its focus.
   */
  inspectionOutline?: StrokeStyle;
  /**
   * Brushes and lassos, of charts, maps, and networks, while drawn and
   * after (and a brush that zooms, while drawn): the theme's muted color at
   * `fillOpacity` 0.18 by default. A brush has no outline unless `stroke`
   * gives one; a lasso's is its fill's color at `strokeOpacity` 0.6 unless
   * `stroke` gives one (`"none"` for none). `opacity` scales both.
   */
  brush?: PaintStyle;
  /** Lines, area outlines, and contour lines that do not set their own width. */
  line?: {
    /** @exclusiveMinimum 0 */
    strokeWidth?: number;
  };
  /** Bars: the radius of the corners at the value end of unstacked bars; 0 for square bars. */
  bar?: {
    /** @minimum 0 */
    radius?: number;
  };
  /** The tooltip's box; its text is the theme's text color. */
  tooltip?: { fill?: string; stroke?: string };
}

/** The roles an axis draws: its line, ticks, tick labels, title, and grid lines. */
export type AxisStyles = Pick<StyleRoles, "axisLine" | "tick" | "tickLabel" | "axisTitle" | "grid">;

/** The roles a legend draws. */
export type LegendStyles = Pick<StyleRoles, "legendLabel" | "legendTitle" | "tickLabel">;

/** The roles a panel's own style gives everything it draws. */
export type PanelStyles = Pick<
  StyleRoles,
  "plot" | "panelTitle" | "axisLine" | "tick" | "tickLabel" | "axisTitle" | "grid"
>;

/**
 * A theme's tokens: the colors its role styles are made from. Changing a
 * token changes every role that uses it (`muted` the tick labels, `axis` the
 * axis lines and ticks), unless a role sets its own.
 */
export interface ThemeTokens {
  /** The chart's background; "transparent" shows the page (or, in exports, what they are shown on). */
  background?: string;
  /** Titles and labels. */
  text?: string;
  /** Tick labels and secondary text. */
  muted?: string;
  /** Grid lines. */
  grid?: string;
  /** Axis lines and ticks. */
  axis?: string;
  /** Categorical colors in assignment order. @minItems 1 */
  palette?: readonly string[];
  /** Ramp for continuous color (heatmaps), from low to high values; its colors may be translucent. @minItems 2 */
  sequential?: readonly string[];
  /** Ramp for colors on either side of a midpoint, low to high. @minItems 2 */
  diverging?: readonly string[];
  /** Colors of candlesticks that close at or above, and below, their open. */
  rise?: string;
  fall?: string;
}
