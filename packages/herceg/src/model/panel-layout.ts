// What lays a chart out in panels: a facet, which splits rows by category
// values, or subplots, whose marks name their panel. The model reads either
// through these types; their code loads only with a facet or panels.

import type { MarkRows } from "../data/row-view.ts";
import type { Table } from "../data/table.ts";
import { type Appearance, appearance, unordered } from "../guides/band-order.ts";
import type {
  AxisOptions,
  ChartAxisOptions,
  NamedYAxisOptions,
  PanelOptions,
} from "../guides/options.ts";
import type { Align } from "../layout/place.ts";
import { centeredLines, fitText, type MeasureText, textHeight, textItem } from "../layout/text.ts";
import type { Breaks } from "../lod/m4.ts";
import {
  copyTrace,
  type TraceBuffers,
  type TraceColumns,
  type TraceSource,
} from "../lod/point-view.ts";
import type { LayoutMark } from "../marks/layout-mark.ts";
import {
  type AxisBands,
  type BandContext,
  type BandList,
  type ChartBands,
  type ChartMark,
  type Mark,
  MISSING_BAND,
  numericBands,
  type RowParts,
  usesY,
} from "../marks/mark.ts";
import { type BandPlaces, rowOf, type Series } from "../marks/series.ts";
import { scaleOfAxis } from "../marks/value-axis.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { Guide, HeaderGuide, Panel, Rect } from "../scene/scene.ts";
import { ChartError, type ChartErrorCode } from "../spec/errors.ts";
import type { Place, Side } from "../spec/place.ts";
import type { ChartSpec, ScaleScope, XAxisSpec } from "../spec/spec.ts";
import { haloOf, type TextPaint } from "../style/style.ts";
import type { PaintReader, Theme } from "../theme.ts";
import type { AxisType } from "./axis.ts";
import type { AxesState, CompiledAxes } from "./guides.ts";
import type { MarkSeries } from "./inspect.ts";
import { GAP, type LegendFlow, type MeasuredLegend } from "./legend.ts";
import type { Say } from "./messages.ts";
import type { DrawnPanel, InteractionConfig, ScaleInstance } from "./model.ts";
import type { Navigator } from "./navigator.ts";
import {
  instanceType,
  isScaleName,
  mixedPanels,
  type ScaledConfig,
  type Scopes,
  unsuitedDomain,
} from "./scales.ts";
import type { StateScopes } from "./state-scopes.ts";
import type { ChartStyles } from "./styles.ts";

/**
 * A panel's title or header at its place: vertically centered on `y`,
 * starting at, centered on, or ending at `x`, turned `angle` degrees
 * clockwise about that point.
 */
export interface HeaderPlace {
  text: string;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  angle: 0 | 90;
}

/**
 * Header guides for panel `key`, at `places` in `paint` on `surface`; `fit`
 * shortens a header to a room, inside its box when it has one.
 */
export function headerGuides(
  key: string,
  paint: TextPaint,
  surface: string,
  measure: MeasureText,
  places: (fit: (text: string, room: number) => string) => HeaderPlace[],
): HeaderGuide[] {
  const [, right, , left] = paint.background ? paint.padding : [0, 0, 0, 0];
  // Each line shortened to the room.
  const fit = (text: string, room: number) =>
    text
      .split("\n")
      .map((line) => fitText(line, room - left - right, measure, paint.css))
      .join("\n");
  return places(fit).map(({ text, x, y, anchor, angle }, k) => ({
    kind: "header",
    key: `header|${key}|${k}`,
    text,
    x,
    y,
    anchor,
    angle,
    // A header's point is its lines' middle.
    items: [
      textItem(
        text,
        centeredLines(text, { x, y, anchor, baseline: "middle", angle }, paint),
        paint,
        surface,
        measure,
      ),
    ],
  }));
}

/** Where a chart's panels go: a grid of `columns` by `rows`, and the room headers take. */
export interface PanelGrid {
  columns: number;
  rows: number;
  /** Above every panel, for wrapped facets and titled subplots. */
  header: number;
  /** Above the top row and beside the last column, for a grid's columns and rows. */
  columnHeader: number;
  rowHeader: number;
  /** Rows' heights relative to each other; equal without them. */
  rowWeights?: readonly number[] | undefined;
  /** Columns' widths relative to each other; equal without them. */
  columnWeights?: readonly number[] | undefined;
  /**
   * With panels drawing layout marks, which have no axes, the panels that
   * show a shared x scale's labels: the lowest with axes of each column.
   * Without it, the lowest of each column.
   */
  lowest?: readonly boolean[] | undefined;
  /** Whether those labels go between rows, above panels drawing layout marks. */
  between?: boolean | undefined;
  /** Pixels given between rows and between columns beyond what labels and headers take; spaced to them by default. */
  gap?: { readonly row?: number | undefined; readonly column?: number | undefined } | undefined;
}

/** The panels of a scene: their keys, each one's marks and series, and every mark's across panels. */
export interface PanelSplit {
  keys: string[];
  /**
   * What names each panel: its facet values (null for a missing category,
   * until the facet writes them, `named`), or a subplot's title.
   */
  values: (string | null)[][];
  /** Each facet field's values in order of first appearance: a grid's rows, then its columns. */
  dimensions: (string | null)[][];
  /** Per panel, every mark (in the chart's order) with its series there. */
  panels: MarkSeries[][];
  /** Per panel and mark, whether the mark draws there; every mark does, without it. */
  members?: boolean[][];
  /** Each mark's series in all panels; marks that repeat, once. */
  all: MarkSeries[];
  /**
   * Per panel, the layout mark it holds, if any: such a panel draws only
   * that mark, without axes.
   */
  items?: (PanelItem | undefined)[];
  /**
   * With categories resolved per panel along an axis, each panel's bands on
   * it: its group's (see PanelBands).
   */
  bands?: { x?: readonly AxisBands[]; y?: readonly AxisBands[] };
}

/** A layout mark a panel holds: the mark, its index among the chart's marks, and its rows there. */
export interface PanelItem {
  mark: LayoutMark;
  index: number;
  /** The rows of the mark's table the panel draws, ascending; all of them when undefined. */
  rows: Uint32Array | undefined;
  /** For a map: each layer's rows, as `rows` gives a mark's, and those it is fitted to (see `LayoutFrame`). */
  layerRows?: readonly (Uint32Array | undefined)[];
  fitRows?: readonly (Uint32Array | undefined)[];
}

/**
 * What preparing panels' series reads of the chart: its size, which the
 * panels must fit, the series its legend hid, which stacks count as zero,
 * its scales' scopes, and its marks, of which layout marks have panels of
 * their own.
 */
export interface PanelChart extends PanelRoom {
  readonly hidden: ReadonlySet<string>;
  readonly config: ScaledConfig & { readonly marks: readonly ChartMark[] };
  /** The layout marks drawing in panels, as `PanelLayout.check` gave them. */
  readonly layouts: readonly LayoutMark[];
  readonly say: Say;
}

/** A chart's size in CSS pixels, which its panels must fit. */
export interface PanelRoom {
  readonly width: number;
  readonly height: number;
}

/** What goes between rows of panels besides y labels, as the chart lays out its x axes. */
export interface RowSpace {
  /** Whether x labels go under every panel: x is resolved per panel or per row. */
  xBetween: boolean;
  /** Whether panels have x scales of their own, whose titles go under their own rows. */
  ownX: boolean;
  /** Whether any panel shows x labels. */
  showX: boolean;
  /** The room under a plot before the x labels' line of text. */
  xLabels: number;
  lineHeight: number;
  /** A line of x labels' height, which the whitespace between rows follows however deep they are. */
  line: number;
  /** An x title's room. */
  xTitle: number;
}

/**
 * The room between rows of `panels` placed as `grid` says. A wrapped
 * facet's panels each have a header with their value, and rows leave room
 * below for the x labels of panels above an empty cell. A grid of facets
 * has a column per value of its column field, headed once above the top
 * row, and a row per value of its row field, headed once beside the last
 * column. Rows leave room between them for the y labels at their ends, and
 * for x labels and titles between them: an x scale's own title, or the
 * shared one above a layout mark's panel.
 */
export function rowGap(grid: PanelGrid, panels: number, space: RowSpace): number {
  const { rows, columns, header, between } = grid;
  const { xBetween, ownX, showX, xLabels, lineHeight, line, xTitle } = space;
  // A gap given replaces the whitespace, beyond what labels take.
  const gap = grid.gap?.row;
  if (rows <= 1) return 0;
  const title = ownX || between ? xTitle : 0;
  if ((xBetween || between) && showX)
    return xLabels + lineHeight + title + (gap ?? (header ? 8 : Math.ceil(line / 2) + 4));
  if (!header) return gap ?? line + 10;
  const aboveEmpty = showX && panels % columns !== 0;
  if (aboveEmpty) return xLabels + lineHeight + title + (gap ?? 8);
  return gap ?? Math.ceil(line / 2) + 8;
}

/**
 * The least plot a panel among others keeps along an axis whose tick
 * labels it draws: across, room for two short labels and their gap; down,
 * two labels reaching `reach` past their ticks (half a label's height) and
 * their gap. Along an axis it does not label, a pixel.
 */
export const leastAcross = (labeled: boolean): number => (labeled ? 48 : 1);
export const leastDown = (reach: number): number => (reach ? 2 * reach + GAP : 1);

/**
 * The least plot panel `i` keeps across and down, for the labels it
 * writes: x labels where the guides say, or else where it has room for
 * them under it; y labels reaching as far as the guides say, or else as
 * its automatic axes' do.
 */
export function leastOf(v: VerticalPlacing, i: number): { across: number; down: number } {
  return {
    across: leastAcross(v.guided ? v.guided.labels[i]! : v.under[i]! > 0),
    down: leastDown(yReachOf(v, i)),
  };
}

/**
 * How far panel `i`'s y labels reach past their end ticks, as painted
 * (see `labelReach`): the guides' say where they list axes (unless
 * `automatic`), else its automatic axes', on the sides it labels.
 */
export function yReachOf(v: VerticalPlacing, i: number, automatic = false): number {
  if (v.guided && !automatic) return v.guided.reach[i]!;
  let most = 0;
  for (const side of v.ySides)
    if (side.labeled[i])
      most = Math.max(most, labelReach(v.styles.axisText("tickLabel", side.axis, i)));
  return most;
}

/** What `placing` finds, or undefined where that does not fit the chart's size. */
export function attempt<T>(placing: () => T): T | undefined {
  try {
    return placing();
  } catch (error) {
    if (!layoutFailed(error)) throw error;
    return undefined;
  }
}

/** Whether `error` says that what the chart must draw does not fit its size. */
export function layoutFailed(error: unknown): boolean {
  return error instanceof ChartError && error.code === "layout-failed";
}

/**
 * How far a label in `paint` reaches up or down past its middle: half its
 * box, or its text, and what is painted past that, its box's outline or a
 * halo past the box's top and bottom padding.
 */
export function labelReach(paint: TextPaint): number {
  const box = paint.background;
  const [top, , bottom] = box ? paint.padding : [0, 0, 0];
  return Math.ceil(
    (box ? textHeight(paint) : paint.size) / 2 +
      Math.max(
        box?.stroke ? (box.strokeWidth ?? 1) / 2 : 0,
        (haloOf(paint.halo, "")?.width ?? 0) / 2 - Math.min(top, bottom),
      ),
  );
}

/** What placing panels does where they are `lack` pixels short: throws `error`, or returns to have them placed as if they had those. */
export type Refuse = (error: ChartError, lack: number) => void;

/** Refuses panels short of any room. */
export const refuse: Refuse = (error) => {
  throw error;
};

/** The least width a legend keeps of what it gives panels: a short ramp's. */
const LEAST_LENDER = 40;

/**
 * What the chart's own legends that can take less room (those with color
 * ramps) give panels short of it, as one chart draws them. Such panels are
 * placed as if they had the pixels they lack, and the scene is laid out
 * again, a few times at most: with the legends beside them that much
 * narrower together, each in turn giving what it can, and those above and
 * below as short as they go in their width, then past it. Where that does
 * not do, those a share limits are left out: beside the panels one more
 * every third time, those nearest the plots first, as shares do, and the
 * rest are asked anew. What legends gave stays while the layout does, as
 * margins do.
 */
export class LentRoom {
  /** How many times panels asked for room, and for how many pixels across and down. */
  times = 0;
  #asked = { x: 0, y: 0 };
  /** Whether legends above and below gave what they can in their width. */
  #low = false;
  /** What the panels being placed lack, and whether a legend can give any. */
  #lack = { x: 0, y: 0 };
  #lender = false;
  /** Of the pixels asked for across, those the legends fitted so far did not give. */
  #left = 0;
  /** How many legends beside the panels may be left out, as far as they are measured. */
  #optional = 0;

  /** Starts a placement. */
  start(): void {
    this.#lack = { x: 0, y: 0 };
    this.#lender = false;
    this.#left = this.#asked.x;
    this.#optional = 0;
  }

  /** Has legends take what they do by themselves. */
  #reset(): void {
    this.times = 0;
    this.#asked = { x: 0, y: 0 };
    this.#low = false;
    this.#left = 0;
  }

  /** How a legend at `place` flows, in a layout placed anew (`fresh`) or as it was. */
  flow(place: Place, fresh: boolean): Partial<LegendFlow> | undefined {
    if (fresh) this.#reset();
    if (!("side" in place)) return undefined;
    const beside = place.side === "left" || place.side === "right";
    return {
      ...(!beside &&
        this.#asked.y && {
          shortened: Number.POSITIVE_INFINITY,
          widest: this.#low ? undefined : 0,
        }),
      omits: () => (beside ? this.#optional++ < Math.floor(this.times / 3) : this.#low),
      lend: (measured, height, within) => {
        this.#lender = true;
        if (!beside || !this.#left) return measured;
        let least = Math.max(LEAST_LENDER, measured.width - this.#left);
        let narrowed = within(least);
        if (narrowed.height > height + 0.01) {
          // Too tall as narrow as asked: as narrow as fits, and the next
          // legend gives the rest.
          narrowed = measured;
          for (let most = measured.width; most - least > 0.01; ) {
            const width = (least + most) / 2;
            const tried = within(width);
            if (tried.height > height + 0.01) least = width;
            else {
              narrowed = tried;
              most = width;
            }
          }
        }
        this.#left -= measured.width - narrowed.width;
        return narrowed;
      },
    };
  }

  /** Whether legends may give panels more room; an alignment group's floors are refused first. */
  lends(floors: readonly number[] | undefined): boolean {
    return this.#lender && this.times < 3 * this.#optional + 2 && !floors?.some(Boolean);
  }

  /** Refuses panels short along `axis`, unless legends may give them what they lack. */
  refuse(axis: "x" | "y", floors: readonly number[] | undefined): Refuse {
    return (error, lack) => {
      if (!this.lends(floors)) {
        this.#reset();
        throw error;
      }
      this.#lack[axis] = Math.max(this.#lack[axis], lack);
    };
  }

  /** Whether the panels placed lack room, so that the scene is to be laid out again. */
  again(): boolean {
    const { x, y } = this.#lack;
    if (!x && !y) return false;
    this.#low ||= y > 0 && this.#asked.y > 0;
    this.times++;
    // Without another legend, the rest are asked anew.
    this.#asked = { x: this.times % 3 ? this.#asked.x + x : 0, y: this.#asked.y + y };
    return true;
  }
}

/**
 * `place`, but where rows have no space for y labels of several lines, as
 * tall as a line each needs: labels then reach over the rows beside. Legends
 * that can give rows room do so before that; `again` says it is the second
 * try, for which `place` may start where its first ended.
 */
export function linesGiving(
  place: (v: VerticalPlacing, refuse: Refuse, again?: boolean) => VerticalPlacement,
  lent: LentRoom,
): PanelPlacement["vertical"] {
  return (v) => {
    const { guided, floors } = v;
    const last = lent.refuse("y", floors);
    if (!guided || lent.lends(floors)) return place(v, last);
    return (
      attempt(() => place(v, refuse)) ??
      place({ ...v, guided: { ...guided, reach: guided.line } }, last, true)
    );
  };
}

/** Refuses `panels` in rows of `columns` that do not fit `room`, saying what to do: `remedy`. */
function tooSmall(panels: number, columns: number, room: PanelRoom, remedy: string): ChartError {
  const rows = Math.ceil(panels / columns);
  return new ChartError({
    code: "layout-failed",
    phase: "layout",
    message: `chart size: ${panels} panels in ${rows} rows of ${columns} do not fit a ${room.width}×${room.height} chart; make it larger or ${remedy}`,
  });
}

/**
 * Throws when `panels` in `rows` and `columns` could never fit `room`, a
 * pixel each at least, so that panels are refused before they are listed.
 */
export function checkFit(
  { rows, columns }: { rows: number; columns: number },
  panels: number,
  room: PanelRoom,
  remedy: string,
): void {
  if (rows > room.height || columns > room.width) throw tooSmall(panels, columns, room, remedy);
}

/**
 * The shares of `count` rows or columns, equal or by `weights` (scaled to
 * the largest first, so huge ones cannot overflow), and their sum.
 */
function sharesOf(
  count: number,
  weights: readonly number[] | undefined,
): { shares: number[]; total: number } {
  const largest = weights ? Math.max(...weights) : 1;
  const shares = Array.from({ length: count }, (_, k) => (weights ? weights[k]! / largest : 1));
  let total = 0;
  for (const share of shares) total += share;
  return { shares, total };
}

/**
 * The least whole height rows, equal or weighted by `weights`, share
 * without `trackSizes` refusing them: each row as tall as `least` says.
 */
export function leastHeight(
  least: readonly number[],
  weights: readonly number[] | undefined,
): number {
  const { shares, total } = sharesOf(least.length, weights);
  let need = 0;
  shares.forEach((share, k) => {
    const whole = Math.ceil((least[k]! * total) / share);
    // A hair more where trackSizes, dividing it again, rounds under.
    need = Math.max(
      need,
      (whole * share) / total < least[k]! ? Math.ceil(whole * (1 + 1e-9)) : whole,
    );
  });
  return need;
}

/**
 * `free` pixels shared by `count` rows or columns of `panels` in rows of
 * `columns`, equally or by `weights` (see `sharesOf`); refuses when one of
 * several panels would be smaller than its track's `least` (see `leastDown`).
 */
export function trackSizes(
  free: number,
  count: number,
  weights: readonly number[] | undefined,
  panels: number,
  columns: number,
  room: PanelRoom,
  remedy: string,
  least: readonly number[],
  refuse: Refuse,
): number[] {
  const { shares, total } = sharesOf(count, weights);
  const sizes = shares.map((share) => (free * share) / total);
  if (panels === 1 || sizes.every((size, k) => size >= least[k]!)) return sizes;
  const needed = Math.max(...shares.map((share, k) => (least[k]! * total) / share));
  refuse(tooSmall(panels, columns, room, remedy), needed - free);
  return shares.map((share) => (needed * share) / total);
}

/** The chart options a layout checks; the x axis as panels read it, breaks aside. */
export type LayoutOptions = Pick<ChartSpec, "inspection" | "tooltip"> & {
  interaction?: InteractionConfig | undefined;
  x?: (ChartAxisOptions & Pick<XAxisSpec, "seams">) | undefined;
  y?: ChartAxisOptions | undefined;
  yRight?: ChartAxisOptions | undefined;
  yAxes?: readonly NamedYAxisOptions[] | undefined;
};

/** The chart options a layout checks, and those its layout marks are drawn with (a map's projection and street map). */
export type LayoutConfig = LayoutOptions &
  Pick<ChartSpec, "projection" | "basemap"> & {
    readonly marks: readonly ChartMark[];
    /** The chart's subplots, which facets refuse. */
    readonly panels?: object | undefined;
  };

/**
 * Splits a chart's series into panels, keeping what it can from one scene
 * to the next, and refuses panels the chart has no room for; `bands` are
 * the chart's band axes' bands, in order, and `context` what labels them
 * (and the zone of calendar bins).
 */
export interface PanelSplitter {
  split(
    base: readonly MarkSeries[],
    chart: PanelChart,
    bands: ChartBands,
    context: BandContext,
  ): PanelSplit;
  /** For facets: how many of `table`'s rows the panels hold, as a layout mark's are split. */
  placed?(table: Table): number;
}

/** The margins a uniform grid keeps from one scene to the next, so that plots do not move as labels change. */
export interface Margins {
  left: number;
  right: number;
  columnGap: number;
  /** What the guides' axes took of them (`CompiledAxes.beside`). */
  level?: number | undefined;
}

/**
 * Whether what panels needed in the last scene of a layout stays the least
 * they get ("grow", as data streams), they are placed as then ("frozen",
 * while a change of view plays), or afresh ("reset", after a resize or a
 * change of configuration).
 */
export type Keep = "reset" | "grow" | "frozen";

/** What the scene measured that placing panels from top to bottom reads. */
export interface VerticalPlacing {
  /** Reusing the heights measured for inset parents in this scene. */
  readonly refittingInsets?: boolean;
  readonly height: number;
  /** Where the panels' room starts, under the chart's title and legends. */
  readonly top: number;
  /** In a uniform grid: the room under the lowest row, and what goes between rows. */
  readonly below: number;
  readonly space: RowSpace;
  /**
   * The chart's furniture: what it keeps under everything (legends below
   * it), whether its spacing is automatic, and the legends beside one
   * subplot each (the panel's key, the side, and the legend's size).
   */
  readonly head: {
    readonly lift: number;
    readonly auto: (side: Side) => boolean;
    readonly beside: readonly PanelLegend[];
  };
  /**
   * How much further than their text boxed y labels reach past their end
   * ticks, and how far in all (0 unboxed).
   */
  readonly yOver: number;
  readonly yReach: number;
  /**
   * The chart's styles, and each y side's axis and the panels labelling
   * it, from which `yReachOf` finds how far each panel's labels reach.
   */
  readonly styles: ChartStyles;
  readonly ySides: readonly { readonly axis: string; readonly labeled: readonly boolean[] }[];
  /**
   * Per panel: whether it has axes, the room its x labels and title take
   * under its plot, and the room the guides' axes take above it.
   */
  readonly axes: readonly boolean[];
  readonly under: readonly number[];
  readonly over: readonly number[];
  /**
   * Where the guides list axes, what they say of each panel's labels:
   * whether it writes x labels anywhere (below, above, or inside), and how
   * far its y labels reach, and would of a line each (see
   * `CompiledAxes.across`, `leastOf`).
   */
  readonly guided:
    | {
        readonly labels: readonly boolean[];
        readonly reach: readonly number[];
        readonly line: readonly number[];
      }
    | undefined;
  readonly navigator: Navigator | undefined;
  readonly keep: Keep;
  /**
   * The least margins above and below the plots an alignment group asks
   * for, in whole pixels, which a placement may hold itself (returning its
   * `needs`); the chart otherwise moves the plots in for them. A placement
   * that cannot hold them throws, as for a chart too small.
   */
  readonly floors: readonly [number, number] | undefined;
  /** A navigator's strip as placed before the chart moved the plots in for floors, which it keeps. */
  readonly strip?: number | undefined;
  /** The chart's size, for errors. */
  readonly room: PanelRoom;
}

/** A legend beside one subplot: its key, where it goes beside it, and the legend before it is fitted there. */
export interface PanelLegend {
  readonly panel: string;
  readonly place: {
    readonly side: Side;
    readonly align?: "start" | "center" | "end" | undefined;
    readonly offset?: number | undefined;
  };
  readonly measured: MeasuredLegend;
}

/** Where panels' plots are from top to bottom, the first plot's top, and the room a navigator's strip takes. */
export interface VerticalPlacement {
  ys: number[];
  hs: number[];
  top: number;
  strip: number;
  /** With floors it held, the margins it needs above and below the plots, of its own. */
  needs?: readonly number[] | undefined;
}

/** What y labels on one side of the plots take. */
export interface YLabelRoom {
  readonly labeled: readonly boolean[];
  /** Panel `i`'s labels as the model writes them; none where it has nothing to label. */
  labelsOf(i: number): readonly string[];
  /** Each panel's room for its labels (0 for those without), and the most of them. */
  readonly reach: readonly number[];
  readonly room: number;
  /** The room a title takes, and the panels with one. */
  readonly title: number;
  readonly titled: readonly number[];
  /** Whether panels have scales of their own on this side, so that each labels its own. */
  readonly own: boolean;
}

/** What the scene measured that placing panels from left to right reads. */
export interface HorizontalPlacing {
  readonly width: number;
  /** The chart's furniture beside the plots (see `AxesState.head`). */
  readonly head: AxesState["head"];
  /** The left and right y labels and titles. */
  readonly sides: readonly [YLabelRoom, YLabelRoom];
  /**
   * What the guides' axes take beside the plots, the most and each panel's
   * (see `CompiledAxes.beside`), and which panels draw a y axis on the right.
   */
  readonly beside: ReturnType<CompiledAxes["beside"]> | undefined;
  readonly kept: Margins;
  readonly keep: Keep;
  /**
   * The least margins left and right of the plots an alignment group asks
   * for, in whole pixels; with them, margins are whole pixels too. A
   * placement that cannot hold them throws, as for a chart too small.
   */
  readonly floors: readonly [number, number] | undefined;
  /**
   * Pixels marks' labels outside panel `i`'s plot (see `Mark.room`) take
   * left and right of it: at the chart's sides they have tracks of their
   * own, so a placement keeps this room where panels are beside others.
   */
  labels(i: number): readonly [number, number];
  /** Whether x labels may reach past plots: there is data to label, and labels or listed axes. */
  readonly widens: boolean;
  /**
   * Where panel `i`'s x labels start and end over a plot `width` wide
   * starting at the `left` last planned; undefined for a panel whose labels
   * need no room.
   */
  ends(i: number, width: number): readonly [number, number] | undefined;
  /** Plans the x scales for plots `widths` wide (by panel), starting at `left`. */
  plan(left: number, widths: readonly number[]): void;
  /** Whether the axes beside the plots gave way already, so that panels short of room ask the chart's legends for it. */
  readonly final: boolean;
  /** The chart's size, for errors. */
  readonly room: PanelRoom;
}

/** Where panels' plots are from left to right, where x plans start, and the margins to keep. */
export interface HorizontalPlacement {
  xs: number[];
  ws: number[];
  left: number;
  kept?: Margins | undefined;
  /**
   * With floors, the margins the placement needs left and right of the
   * plots: past a floor, what it takes there; under one, what it would
   * take at the widths drawn.
   */
  needs?: readonly number[] | undefined;
}

/** How an x title is written and placed, as the scene measured it. */
export interface XTitling {
  /** The title of panel `i`'s scale, and of its own x settings. */
  readonly text: string | undefined;
  readonly own: string | undefined;
  /** The scope of the scale: panels have x scales of their own unless it is "chart". */
  readonly scope: ScaleScope;
  readonly align: Align | undefined;
  /** The title's height, and the room x labels take under the plot. */
  readonly size: number;
  readonly labels: number;
}

/** A panel with axes as `PanelPlacement.finish` reads it and sets what insets make of it. */
export interface InsetView {
  readonly key: string;
  readonly inspector: { readonly frame: { readonly x: PositionScale; readonly y: PositionScale } };
  cover?: Rect | undefined;
  visible?: readonly Rect[] | undefined;
}

/**
 * Where the panels of one scene go, as their layout places them: which
 * label their axes, their plots from top to bottom and from left to right,
 * and their titles.
 */
export interface PanelPlacement {
  /**
   * Which `eligible` panels label their axis along `along`, before their
   * plots (left, or above) or `after` them (right, or below): every panel
   * with `own` (scales by panel) or `repeat` "all", else those on the outer
   * edge of the panels lined up with them that draw with the same instance
   * of the scale (`groupOf`).
   */
  labels(
    along: "x" | "y",
    after: boolean,
    groupOf: readonly number[],
    eligible: readonly boolean[],
    repeat: "outer" | "all" | undefined,
    own: boolean,
  ): boolean[];
  vertical(v: VerticalPlacing): VerticalPlacement;
  horizontal(h: HorizontalPlacing): HorizontalPlacement;
  /** Whether panel `i` is at the start (with `end`, the end) of the panels along x. */
  edge(i: number, end: boolean): boolean;
  /**
   * How a legend at `place` flows, in a chart whose panels go from `start`
   * to `end`, where that is not by the chart's width alone: one of a panel
   * (the first one without a name) by the panel's. Above and below its
   * plot, by what the last scene's legends there wrapped at, or for a
   * layout placed anew (`fresh`, at another size or configuration) a guess
   * no narrower than the plot will be. Left and right of it, by that guess
   * in every scene, so that a legend measured by it takes the same room in
   * each. Those of the whole chart, by what they give its panels (see
   * `LentRoom`).
   */
  flow(place: Place, start: number, end: number, fresh: boolean): Partial<LegendFlow> | undefined;
  /**
   * Once placed across, whether the scene is to be laid out again, as it
   * was `times` before: a panel's legend flowed in a width its plot did not
   * take, or the panels lack room the chart's legends may give them.
   */
  again(times: number): boolean;
  /** Whether a parent's plot shrank inside its room and its insets need placing again. */
  refitInsets?(panels: readonly Panel[]): boolean;
  /** The `k`th legend `VerticalPlacing.beside` listed, as it fits beside its panel's `plot`, placed there. */
  beside?(k: number, plot: Rect): Guide[];
  /**
   * Moves `beyond`, where what stands beside panel `i`'s `plot` ends on its
   * left and right (its y axes, as drawn), out past what the layout puts
   * there: a grid's row headers, legends beside a panel at the layout's sides.
   */
  aside?(i: number, plot: Rect, beyond: number[]): void;
  /**
   * Where panel `i`'s y title, `size` tall, goes across (its middle) and
   * the span it is aligned along, beside `plot` (on the right with `right`).
   */
  yTitle(
    i: number,
    plot: Rect,
    right: boolean,
    size: number,
    chart: {
      readonly width: number;
      readonly left: number;
      readonly right: number;
      /** Whether the spacing on the title's side is automatic. */
      readonly auto: boolean;
    },
  ): { x: number; span: [number, number] };
  /** Panel `i`'s x title under `plot`, if it has one there. */
  xTitle(i: number, plot: Rect, titling: XTitling): AxisTitlePlace | undefined;
  /**
   * In a layout with insets, a scene's panels (with the navigator's strip
   * after them) and the views of those with axes as insets make them: an
   * inset's box over the panels drawn before it (`cover`) and its border, a
   * panel's plot left visible by the insets over it (`visible`), the part of
   * the `chart` its other drawings keep to (`keep`), and its grid lines'
   * spans there, at `ratio` device pixels to a CSS pixel, and their
   * indicators among its marks, with `theme` and their colors read by
   * `paint`; returns the order panels are painted in (see `Scene.painted`).
   */
  finish?(
    panels: Panel[],
    views: readonly InsetView[],
    chart: Rect,
    theme: Theme,
    ratio: number,
    paint: PaintReader,
  ): Panel[] | undefined;
  /**
   * In a layout of cells, where the guides' axes go (see `AxesState.cells`),
   * by each panel's instance of the scale an axis along x or y shows (`groupOf`).
   */
  cells?(
    groupOf: (scale: string, along: "x" | "y") => readonly number[],
    withAxes: readonly boolean[],
    drawsY: readonly boolean[],
    start: number,
    end: number,
  ): NonNullable<AxesState["cells"]>;
}

/** An axis title at its place: its text, the middle of its line, and how it is anchored there. */
export interface AxisTitlePlace {
  text: string;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
}

/**
 * The instance of scale `scale` that panel `panel` of the last scene
 * (`views`, the panels with axes among `all`, drawing `instances`) draws
 * with, undefined when it has no such axis; without a panel, the one every
 * panel shares (insets aside), or the only one, and undefined where panels
 * have instances of their own.
 * Throws, naming `where`, for a panel the chart does not have, and where
 * an instance is `needed`, for none: an unknown panel, or an axis the
 * panel or chart lacks, as an unknown reference (path "panel", or the
 * scale), and several instances to choose from as an invalid option, so
 * other runtimes can tell them apart.
 */
export function instanceIn(
  views: readonly Pick<DrawnPanel, "key" | "axes">[],
  all: readonly { readonly key: string }[],
  instances: Iterable<ScaleInstance>,
  scale: string,
  panel: string | undefined,
  where: string,
  needed: boolean,
): string | undefined {
  const builtin = isScaleName(scale);
  const name = scale === "yRight" ? "right y" : builtin ? scale : JSON.stringify(scale);
  const path = builtin ? scale : `yAxes[${JSON.stringify(scale)}]`;
  const drop = builtin ? scale : "it";
  let missing: string;
  let code: ChartErrorCode = "unknown-reference";
  if (panel !== undefined) {
    const view = views.find(({ key }) => key === panel);
    // A panel a layout mark draws in (a pie's) has no axes.
    if (!view && !all.some(({ key }) => key === panel))
      throw new ChartError({
        code: "unknown-reference",
        path: "panel",
        message: all.length
          ? `${where}: no panel ${JSON.stringify(panel)}; name one of ${all.map(({ key }) => JSON.stringify(key)).join(", ")}`
          : `${where}: no panel ${JSON.stringify(panel)} yet, as the chart draws its panels with its first frame; call it once chart.ready resolves`,
        panel,
      });
    const own = view?.axes.get(scale);
    if (own) return own.group;
    missing = `panel ${JSON.stringify(panel)} has no ${scale === "y" && view ? "left y" : name} axis; drop ${drop}`;
  } else {
    const found = [...instances].filter((instance) => instance.scale === scale);
    // Before a scene, the one the chart will have every panel share.
    if (all.length === 0 || found.some(({ instance }) => instance === "")) return "";
    if (found.length === 1) return found[0]!.instance;
    if (found.length) code = "invalid-option";
    missing = found.length
      ? `the panels have ${name} scales of their own; name one with { panel }`
      : `the chart has no ${name} axis; drop ${drop}`;
  }
  if (needed)
    throw new ChartError({
      code,
      path,
      panel,
      message: `${where} ${builtin ? scale : `yAxes ${name}`}: ${missing}`,
    });
  return undefined;
}

export interface PanelLayout {
  /** What the chart's state does with the scopes panels make (see `ChartModel.stateScopes`). */
  readonly stateScopes: StateScopes;
  /** The scale instance a panel draws with (see `instanceIn`, which the layouts' code holds). */
  instanceOf(...args: Parameters<typeof instanceIn>): string | undefined;
  /** Where the panels of a scene go (a facet's uniform grid, or subplots' layout of cells). */
  placement(split: PanelSplit, grid: PanelGrid): PanelPlacement;
  /** The layout as one chart draws it, keeping what that chart's scenes placed apart from others'. */
  forChart(): PanelLayout;
  /** Restores the panels' own margin history if the chart refuses its group's floors. */
  saveMargins?(): () => void;
  /**
   * Whether panel `key` of the last scene is under an inset at a point of
   * the chart: the box of an inset drawn after it holds the point.
   */
  coveredAt?(key: string, x: number, y: number): boolean;
  /**
   * Rejects marks along axes, layout marks, and options the panels cannot
   * draw; returns the layout marks that draw in panels (a map's layers joined).
   */
  check(
    marks: readonly Mark[],
    config: LayoutConfig,
    layouts?: readonly LayoutMark[],
  ): LayoutMark[];
  /** Whether the panels split the mark's rows (see `Mark.series`), rather than draw it whole. */
  splits(mark: Mark): boolean;
  /**
   * Where a y view synced charts share lands before a scene says, as the
   * chart takes it once one has: on panel `key`'s left y axis, or its right
   * one where its marks of `marks` (the chart's along axes) place values
   * only there (see `yAxesOf`); without a key, on the y axis every panel
   * shares under `config`'s scopes, the left one first. Undefined where it
   * lands nowhere, or where only a scene can tell.
   */
  syncedY(
    key: string | undefined,
    marks: readonly Mark[],
    config: ScaledConfig & { readonly marks: readonly ChartMark[] },
  ): "y" | "yRight" | undefined;
  /**
   * Which panels share each position scale, as the chart's scales' settings
   * say (see `scopesOf`): by default y's scope is each panel in subplots,
   * the whole chart in facets.
   */
  scopes(config: ScaledConfig): Scopes;
  /**
   * Each panel's instance of a position scale of the chart's own under
   * `scope`, or the layout's default (each subplot its own, facets one),
   * in a grid of `columns`; `path` says where the scope is set.
   */
  instances(
    scope: ScaleScope | undefined,
    split: PanelSplit,
    columns: number,
    path: string,
  ): number[];
  /** In subplots, the error for numbers sharing scale `scale` with another mark's categories (see `mixedPanels`). */
  mixed?(numbers: Mark, categories: Mark, scale: string): Error;
  splitter(): PanelSplitter;
  /**
   * Where `split`'s panels go and the room their headers take: a line of
   * header text `lineHeight` tall, and each line after the first, `step`.
   */
  grid(split: PanelSplit, lineHeight: number, step: number): PanelGrid;
  /**
   * The headers panel `index`, named by `values`, at `plot`, carries, in
   * `paint` on `surface` (see `headerGuides`); `aside` is the room right of
   * it its right axis' labels take.
   */
  headers(
    index: number,
    values: readonly (string | null)[],
    row: number,
    column: number,
    plot: Rect,
    grid: PanelGrid,
    paint: TextPaint,
    aside: number,
    surface: string,
    measure: MeasureText,
    key: string,
  ): HeaderGuide[];
  /**
   * The first panel of `split` drawing on `axis`' side, whose settings a
   * scale every panel shares takes (as `groups` takes a group's); facets'
   * panels share the chart's, so they leave it out.
   */
  firstOn?(axis: PanelAxis, split: PanelSplit): number;
  /** Panel `index`'s `axis` settings: the chart's, with the panel's own. */
  panelAxis(
    axis: PanelAxis,
    index: number,
    chart: AxisOptions | undefined,
  ): AxisOptions | undefined;
  /**
   * The instances of `axis`' scale under `scope` (see `groups`), each with its
   * axis: the chart's settings `chart` (with, in subplots, its first panel's
   * own), and its type, from the marks its panels draw (see `instanceType`).
   */
  groups(
    scope: ScaleScope,
    split: PanelSplit,
    columns: number,
    axis: PanelAxis,
    chart: AxisOptions | undefined,
  ): ScaleGroups;
  /** See `across`. */
  across(
    split: PanelSplit,
    groupOf: readonly number[],
    by: readonly number[],
  ): [number, MarkSeries[]][][];
  /** A sentence naming the panels, up to `max` of their labels. */
  describe(
    labels: readonly string[],
    max: number,
    say: Say,
    label?: (field: string) => string,
  ): string;
  /** See `annotations`. */
  annotations(
    views: readonly AnnotatedPanel[],
    all: readonly AnnotatedPanel[],
    marks: readonly Mark[],
    describe: DescribeAnnotation,
    panel?: string,
  ): string[];
}

/**
 * A panel of the last scene as its annotations' summaries read it: in
 * facets, its marks along axes there, with their rows.
 */
export interface AnnotatedPanel {
  key: string;
  label: string;
  inspector?: { readonly marks: readonly MarkSeries[] };
}

/** A mark's sentences, as panel `panel` formats values (the first drawing it without), of `rows`. */
export type DescribeAnnotation = (mark: Mark, panel?: string, rows?: RowParts) => string | string[];

/** Panels' own annotations described, at most this many panels' in a chart's summary. */
const ANNOTATED = 20;

/**
 * Sentences describing annotations (marks with `describe`), and marks with
 * a `description` of their own, in a chart's panels. With `panel`, of what
 * that panel alone draws: its rows of annotations that facets split
 * (`MarkSeries.rows`), and in subplots the marks naming it. Without, every
 * one: what every panel draws once, then what panels draw alone after their
 * names, up to ANNOTATED panels.
 */
export function annotations(
  views: readonly AnnotatedPanel[],
  marks: readonly Mark[],
  describe: DescribeAnnotation,
  subplots: boolean,
  panel?: string,
): string[] {
  const alone = new Set<Mark>();
  const own = ({ key, inspector }: AnnotatedPanel) => {
    const here: readonly Pick<MarkSeries, "mark" | "rows">[] = subplots
      ? marks.flatMap((mark) => (mark.spec.panel === key ? [{ mark }] : []))
      : (inspector?.marks ?? []).filter(({ rows }) => rows);
    return here.flatMap(({ mark, rows }) => {
      // A mark's own words are of all its rows, wherever facets split them.
      if (mark.spec.description === undefined ? !mark.describe : rows) return [];
      alone.add(mark);
      return describe(mark, key, rows);
    });
  };
  if (panel !== undefined) {
    const view = views.find(({ key }) => key === panel);
    return view ? own(view) : [];
  }
  const named = views.flatMap((view) => {
    const sentences = own(view);
    return sentences.length > 0 ? [`${view.label}: ${sentences.join(" ")}`] : [];
  });
  if (named.length > ANNOTATED)
    named.splice(ANNOTATED, Infinity, `Annotations in ${named.length - ANNOTATED} more panels.`);
  return [...marks.flatMap((mark) => (alone.has(mark) ? [] : describe(mark))), ...named];
}

/** Panels' names, at most `max` of them and how many more, joined by `by`. */
export function namedList(labels: readonly string[], max: number, by: string, say: Say): string {
  const count = labels.length - max;
  return [
    ...labels.slice(0, max),
    ...(count > 0
      ? [say("morePanels", ["{count} more panel", "{count} more panels"], { count })]
      : []),
  ].join(by);
}

/**
 * A panel's axes by their scale's name: "x", and its value axes, "y",
 * "yRight", and those of the chart's `yAxes`.
 */
export type PanelAxis = string;

/**
 * Whether a panel drawing `marks` has the value axis of scale `scale`, as
 * the model gives it: where a mark places values on it (its `axis`), and
 * for y also where none places values on another.
 */
export function hasValueAxis(marks: readonly Mark[], scale: string): boolean {
  let other = false;
  for (const mark of marks) {
    if (!usesY(mark)) continue;
    if (scaleOfAxis(mark.spec.axis) === scale) return true;
    other = true;
  }
  return scale === "y" && !other;
}

/** The chart's settings of axis `axis`: its x, y, or yRight, or the entry of its `yAxes` so named. */
export function chartAxis(config: LayoutOptions, axis: PanelAxis): ChartAxisOptions | undefined {
  return isScaleName(axis) ? config[axis] : config.yAxes?.find(({ name }) => name === axis);
}

/**
 * A subplot's own settings of axis `axis`: its x, y, or yRight, or those
 * its `yAxes` give the value axis of `yAxes` so named (own keys only: a
 * name may be "constructor").
 */
export function ownAxis(panel: PanelOptions | undefined, axis: PanelAxis): AxisOptions | undefined {
  if (isScaleName(axis)) return panel?.[axis];
  const named = panel?.yAxes;
  return named && Object.hasOwn(named, axis) ? named[axis] : undefined;
}

/** Where messages say subplot settings at `at` set axis `axis`: "panels[0].y", or "panels[0].yAxes["rate"]". */
export function axisAt(at: string, axis: PanelAxis): string {
  return isScaleName(axis) ? `${at}.${axis}` : `${at}.yAxes[${JSON.stringify(axis)}]`;
}

/** Whether a mark places its values along axis `axis`: every mark is along x, and on the value axis its `axis` names. */
export function onAxis(mark: Mark, axis: PanelAxis): boolean {
  return axis === "x" || scaleOfAxis(mark.spec.axis) === axis;
}

/** Groups of panels sharing a scale, with each group's axis: its settings and type. */
export interface ScaleGroups extends PanelGroups {
  axes: { type: AxisType; spec: AxisOptions | undefined }[];
}

/** Panels sharing a scale: each panel's group, and each group's marks and name. */
export interface PanelGroups {
  groupOf: number[];
  /**
   * Each group's first panel with axes, whose settings its axis takes (its
   * first panel when none has, all drawing layout marks).
   */
  first: number[];
  drawn: MarkSeries[][];
  /**
   * Its panels' keys, so a group whose panels change is another group; on
   * an axis of their own categories, and the number of those, as a group
   * whose categories change places other categories at its band indices.
   */
  keys: string[];
}

/**
 * The groups of a split's panels that share a scale along `axis`, each
 * panel's being `groupOf` (see `groupsOf`): what each group's panels draw on
 * that axis' side. A right axis' group takes its settings from its first
 * panel drawing a mark on it.
 */
export function groups(groupOf: number[], split: PanelSplit, axis: PanelAxis): PanelGroups {
  const drawn = drawnBy(split, groupOf, axis) as MarkSeries[][];
  const members: (string | number)[][] = drawn.map(() => []);
  const first = drawn.map(() => -1);
  groupOf.forEach((g, i) => {
    members[g]!.push(split.keys[i]!);
    if (first[g]! >= 0 || split.items?.[i]) return;
    // A y group's settings are its first panel's that has the axis.
    if (axis !== "x") {
      const drawn = split.panels[i]!.flatMap(({ mark }, m) => (drawsAt(split, i, m) ? mark : []));
      if (!hasValueAxis(drawn, axis)) return;
    }
    first[g] = i;
  });
  // Categories are on x and the left axis only.
  const lists = axis === "x" || axis === "y" ? split.bands?.[axis] : undefined;
  return {
    groupOf,
    first: first.map((at, g) => (at < 0 ? groupOf.indexOf(g) : at)),
    drawn,
    keys: members.map((keys, g) =>
      JSON.stringify(lists ? [...keys, numbers.get(lists[groupOf.indexOf(g)]!)!] : keys),
    ),
  };
}

/**
 * `found` with each instance's axis: its settings (`specOf` the group) and
 * the type the marks its panels draw on it give (see `instanceType`), where
 * `panelOf` names the panel a subplot's mark draws in, for errors. An
 * instance whose marks place nothing along it is a band scale where other
 * instances of the scale are, so a panel beside panels of categories shows
 * no numbers of its own.
 */
export function typedGroups(
  found: PanelGroups,
  axis: PanelAxis,
  specOf: (group: number) => AxisOptions | undefined,
  panelOf?: (mark: Mark) => string | undefined,
): ScaleGroups {
  const channel = axis === "x" ? "x" : "y";
  const marksOf = found.drawn.map((drawn) => drawn.map(({ mark }) => mark));
  const banded = marksOf.some((marks) =>
    marks.some((mark) => mark.channelKind(channel) === "category"),
  );
  const axes = marksOf.map((marks, g) => {
    const spec = specOf(g);
    const unplaced = marks.every(
      (mark) => mark.channelKind(channel) === undefined && mark.measures !== channel,
    );
    const type =
      banded && unplaced
        ? "band"
        : instanceType(marks, spec, {
            scale: axis,
            mixed:
              panelOf && ((numbers, categories) => mixedPanels(numbers, categories, axis, panelOf)),
          });
    return { type, spec };
  });
  return { ...found, axes };
}

/**
 * The instance of a scale each of `count` panels in rows of `columns` draws
 * with under `scope`; a facet's grid takes no scope naming layout grids or
 * panels.
 */
export function groupsOf(scope: ScaleScope, count: number, columns: number): number[] {
  return Array.from({ length: count }, (_, i) =>
    scope === "panel"
      ? i
      : scope === "row"
        ? Math.floor(i / columns)
        : scope === "column"
          ? i % columns
          : 0,
  );
}

/**
 * Splits each group of `groupOf` by the groups of `by` its panels are in
 * (y scales by x scales): per group, each such `by` group with what the
 * panels in both draw.
 */
export function across(
  split: PanelSplit,
  groupOf: readonly number[],
  by: readonly number[],
): [number, MarkSeries[]][][] {
  // The pairs of groups that have panels, numbered as they first appear.
  const numbers = new Map<string, number>();
  const pairs: [number, number][] = [];
  const pairOf = groupOf.map((g, i) => {
    const key = `${g} ${by[i]}`;
    let at = numbers.get(key);
    if (at === undefined) {
      at = pairs.length;
      numbers.set(key, at);
      pairs.push([g, by[i]!]);
    }
    return at;
  });
  const drawn = drawnBy(split, pairOf);
  const parts: [number, MarkSeries[]][][] = [];
  pairs.forEach(([g, h], k) => {
    const group = parts[g] ?? [];
    group.push([h, drawn[k]!]);
    parts[g] = group;
  });
  return parts;
}

/**
 * What the panels of each group draw, for panels grouped by `groupOf`: the
 * marks drawn in any of them, in the chart's order, with their series
 * there (and annotations' rows, each panel's a part); undefined for a group
 * without panels.
 */
function drawnBy(
  split: PanelSplit,
  groupOf: readonly number[],
  axis: PanelAxis = "x",
): (MarkSeries[] | undefined)[] {
  const drawn: ((MarkSeries & { rows?: Uint32Array[] }) | undefined)[][] = [];
  split.panels.forEach((marks, i) => {
    const at = groupOf[i]!;
    drawn[at] ??= marks.map(() => undefined);
    const group = drawn[at];
    marks.forEach(({ mark, series, rows }, m) => {
      if (!drawsAt(split, i, m) || !onAxis(mark, axis)) return;
      group[m] ??= rows ? { mark, series: [], rows: [] } : { mark, series: [] };
      const entry = group[m];
      // A mark with no rows in a panel adds nothing to its group, not even
      // the zero a bar stands on; a mark repeated in every panel, once.
      for (const s of series) if (s.length > 0 && !entry.series.includes(s)) entry.series.push(s);
      if (rows) entry.rows?.push(...rows);
    });
  });
  return Array.from(drawn, (group) => group?.filter((entry) => entry !== undefined));
}

/** Whether panel `i` of a split draws its mark `m` (subplots draw only the marks naming them). */
function drawsAt(split: PanelSplit, i: number, m: number): boolean {
  return !split.members || split.members[i]![m]!;
}

/**
 * The panels of `split`, in rows of `columns`, that label a shared x axis
 * when panels draw layout marks, which have no axes: the lowest of each
 * column with axes; and whether such a panel is above a layout mark's.
 */
export function lowestWithAxes(
  split: PanelSplit,
  columns: number,
): Pick<PanelGrid, "lowest" | "between"> {
  const { items } = split;
  if (!items) return {};
  const lowest = items.map(() => false);
  const seen = new Set<number>();
  let between = false;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i] || seen.has(i % columns)) continue;
    seen.add(i % columns);
    lowest[i] = true;
    if (i + columns < items.length) between = true;
  }
  return { lowest, between };
}

/** Layout marks that can split rows into facet panels. */
const IN_PANELS = new Set([
  ...["pie", "treemap", "sunburst", "tree", "gauge", "funnel", "radar", "sankey"],
  ...["graph", "geoshape", "geopoint"],
]);

/** Refuses layout marks panels cannot draw yet. */
export function checkLayouts(layouts: readonly LayoutMark[], subplots = false): void {
  for (const { spec } of layouts)
    if (
      !IN_PANELS.has(spec.type) &&
      !(subplots && ["point3d", "line3d", "surface"].includes(spec.type))
    )
      throw new ChartError({
        code: "unsupported",
        path: "facet",
        message: `facet: ${spec.type} cannot split into facets; draw each group's marks in a panel of their own`,
      });
}

/** Band lists of groups of panels, numbered: a list of other keys has another number. */
const numbers = new WeakMap<BandList, number>();
let numbered = 0;

/** A group's bands as rows' order last ranked them, and what it read. */
interface Ranked {
  chart: AxisBands;
  /** The group's bands before ranking. */
  held: Int32Array;
  found: readonly (Appearance | undefined)[];
  order: Int32Array;
}

/** A group's bands: the chart bands its panels hold, and where each is among them. */
interface GroupBands {
  /** The chart's bands they were taken from. */
  chart: AxisBands;
  /** The chart bands the group's panels hold, in their order: the chart's, or in rows' order the group's own. */
  held: Int32Array;
  list: AxisBands;
  /** Undefined when they are the chart's first bands, each at its own place. */
  places: Places | undefined;
}

/**
 * How a panel's axis orders its bands: the categories it lists (its
 * `domain`), or rows' order (`order: "rows"`), and the path naming the
 * setting ("chart x").
 */
export interface BandOrder {
  /** In order; null is the missing category's band. */
  categories?: readonly (string | null)[] | undefined;
  rows?: boolean | undefined;
  path: string;
}

/** The rows a facet panel draws of a mark that splits, in its order; undefined for every row. */
export type DrawnRows = (mark: Mark, panel: number) => Uint32Array | undefined;

/**
 * Categories resolved per panel (a scope other than "chart" on a band
 * axis): each group of panels sharing the axis gets the chart's bands that
 * the rows its panels draw hold, in the chart's order, and every series
 * banding that axis reads its rows' chart band indices through their
 * places there (`Series.places`), so no panel copies or remaps a table's
 * rows. Marks drawn whole (facet repeats, subplots) count all their rows in
 * every panel they draw in. Both axes may be resolved apart (heatmaps,
 * points over two category fields). A chart keeps one, so groups keep
 * their bands while they are unchanged.
 */
export class PanelBands {
  /**
   * Each axis' groups' bands as of the last split, by their panels' keys: a
   * group of other panels is another.
   */
  readonly #groups = { x: new Map<string, GroupBands>(), y: new Map<string, GroupBands>() };
  /**
   * Per axis, the chart bands rows hold, by the rows (or the whole column)
   * and their band indices: a heatmap's rows are banded along both.
   */
  readonly #held = {
    x: new WeakMap<object, { bands: Series["x"]; held: Int32Array }>(),
    y: new WeakMap<object, { bands: Series["x"]; held: Int32Array }>(),
  };
  /** A flag per chart band, cleared after each use. */
  #seen = new Uint8Array(0);
  /** Each chart's band indices by key. */
  readonly #indexes = new WeakMap<AxisBands, ReadonlyMap<string, number>>();
  /**
   * Per axis, each group in rows' order as last ranked, by its panels' keys:
   * kept while its marks' appearances (found again per rows revision) and
   * its bands are the same.
   */
  #ranked = { x: new Map<string, Ranked>(), y: new Map<string, Ranked>() };

  /**
   * Gives `split`'s panels their groups' bands along the axes whose
   * categories they resolve apart (by `scopes`, grouped by `groupsOf`), if
   * any, from the chart's `bands`.
   */
  place(
    split: PanelSplit,
    groupsOf: (scope: ScaleScope, axis: "x" | "y") => number[],
    bands: ChartBands,
    scopes: Scopes,
    context: BandContext,
    listed: (axis: "x" | "y", panel: number) => BandOrder | undefined,
    drawn?: DrawnRows,
  ): void {
    const axes = (["x", "y"] as const).flatMap((axis) => {
      const chart = bands[axis];
      // The chart's scale is one group but where insets have their own.
      const groupOf = chart && groupsOf(scopes[axis], axis);
      if (chart && groupOf && (scopes[axis] !== "chart" || groupOf.some((g) => g !== 0)))
        return [
          {
            axis,
            ...this.#placeAxis(split, groupOf, chart, axis, context, (p) => listed(axis, p), drawn),
          },
        ];
      this.#groups[axis].clear();
      return [];
    });
    // Series share a copy per pair of groups, as they share the groups'
    // places. Their chart band indices may ascend where their places do not
    // reach the panel's domain, so they are searched as unsorted.
    const copies = new Map<string, Map<Series, Series>>();
    split.panels = split.panels.map((marks, p) => {
      marks.forEach(({ mark }, m) => {
        if (mark.resolveBands && split.members?.[p]?.[m] !== false)
          mark.resolveBands({
            x: split.bands?.x?.[p] ?? bands.x,
            y: split.bands?.y?.[p] ?? bands.y,
          });
      });
      const at = axes.map(({ groupOf, groups }) => groups[groupOf[p]!]!.places);
      if (at.every((places) => !places)) return marks;
      const pair = axes.map(({ groupOf }) => groupOf[p]).join();
      const copied = copies.get(pair) ?? new Map<Series, Series>();
      copies.set(pair, copied);
      return marks.map((entry) => {
        const { mark, series } = entry;
        // Only the axes a mark bands: its other positions are values.
        const own = axes.flatMap(({ axis }, i) =>
          at[i] && mark.channelKind(axis) === "category" ? [[axis, at[i]] as const] : [],
        );
        if (own.length === 0) return entry;
        const places = Object.fromEntries(own);
        return {
          ...entry,
          series: series.map((s) => {
            let copy = copied.get(s);
            if (!copy) {
              // Bands sorted keep their order at places that ascend.
              const placesSorted =
                s.sorted && (!places.x || (places.x.ascending && placesHold(s, places.x)));
              const ySorted = s.ySorted && (!places.y || places.y.ascending);
              copy = { ...s, places, sorted: false, placesSorted, ySorted };
              copied.set(s, copy);
            }
            return copy;
          }),
        };
      });
    });
  }

  /**
   * The groups of `split`'s panels along `axis`, each panel's `groupOf`, and
   * each group's bands from the chart's `chart`: those its rows hold, and
   * the categories its axis' domain lists (`listed`), whether rows hold them
   * or not, in the chart's order, or in rows' order the group's own. Sets
   * the panels' band lists.
   */
  #placeAxis(
    split: PanelSplit,
    groupOf: number[],
    chart: AxisBands,
    axis: "x" | "y",
    context: BandContext,
    listed: (panel: number) => BandOrder | undefined,
    drawn: DrawnRows | undefined,
  ): { groupOf: number[]; groups: GroupBands[] } {
    const count = chart.keys.length;
    let index: ReadonlyMap<string, number> | undefined;
    if (this.#seen.length < count) this.#seen = new Uint8Array(count);
    const panelsOf: number[][] = [];
    groupOf.forEach((g, p) => {
      panelsOf[g] ??= [];
      panelsOf[g].push(p);
    });
    const last = this.#groups[axis];
    const kept = new Map<string, GroupBands>();
    const ranked = new Map<string, Ranked>();
    const groups = panelsOf.map((panels) => {
      const found: number[] = [];
      // Where the group's axis lists categories, which its bands must all be,
      // or takes rows' order.
      let listing: string | undefined;
      let rows: string | undefined;
      for (const p of panels) {
        const own = listed(p);
        if (own?.rows) rows ??= own.path;
        if (!own?.categories?.length) continue;
        listing ??= own.path;
        index ??= this.#indexOf(chart);
        for (const category of own.categories)
          found.push(index.get(category === null ? MISSING_BAND : `c:${category}`)!);
      }
      for (const p of panels)
        split.panels[p]!.forEach(({ mark, series }, m) => {
          if (split.members?.[p]?.[m] === false) return;
          const whole = series.length === 0 && !!mark.resolveBands;
          const bands = listing || whole ? mark.bands?.(axis, context) : undefined;
          // Told from the marks' fields, which say so before any row has a band.
          if (listing && bands && numericBands(bands)) throw unsuitedDomain(listing, true, true);
          if (mark.channelKind(axis) !== "category") return;
          // Whole-table marks without series contribute their bands directly.
          if (whole) {
            const keys = bands?.keys;
            if (keys?.length) index ??= this.#indexOf(chart);
            for (const key of keys ?? []) {
              const band = index!.get(key);
              if (band !== undefined) found.push(band);
            }
          }
          for (const s of series)
            for (const band of this.#rowBands(s, axis, count)) found.push(band);
        });
      const members = JSON.stringify(panels.map((p) => split.keys[p]));
      const held = this.#distinct(found);
      const ordered = rows
        ? this.#rowsOrder(members, held, split, panels, chart, axis, context, drawn, rows, ranked)
        : held.sort();
      const group = this.#group(last.get(members), chart, ordered);
      kept.set(members, group);
      return group;
    });
    this.#groups[axis] = kept;
    this.#ranked[axis] = ranked;
    split.bands = { ...split.bands, [axis]: groupOf.map((g) => groups[g]!.list) };
    return { groupOf, groups };
  }

  /** A group's bands for `held`, keeping its `last` ones, or their list, while they are the same. */
  #group(last: GroupBands | undefined, chart: AxisBands, held: Int32Array): GroupBands {
    if (last?.chart === chart && same(last.held, held)) return last;
    const keys = Array.from(held, (band) => chart.keys[band]!);
    const labels = Array.from(held, (band) => chart.labels[band]!);
    const texts = Array.from(held, (band) => chart.texts[band]!);
    // Bands at their own places need none (as when every panel holds all of them).
    const places = held.every((band, place) => band === place) ? undefined : new Places(held);
    const sameKeys = last !== undefined && same(last.list.keys, keys);
    if (sameKeys && same(last.list.labels, labels) && same(last.list.texts, texts))
      return { chart, held, list: last.list, places };
    // Frozen: axes share the labels with the chart's panels, which show them to applications.
    const list = { keys, labels: Object.freeze(labels), texts };
    // Labels alone changing (another locale) leaves the bands the same.
    numbers.set(list, sameKeys ? numbers.get(last.list)! : ++numbered);
    return { chart, held, list, places };
  }

  /**
   * The chart bands the rows of `s` hold, found once per rows and band
   * indices: facets split a table's rows once per version, and series drawn
   * whole read whole columns.
   */
  #rowBands(s: Series, axis: "x" | "y", count: number): Int32Array {
    const bands = s[axis];
    const key = s.rows ?? bands;
    const cached = this.#held[axis].get(key);
    if (cached?.bands === bands) return cached.held;
    const seen = this.#seen;
    const found: number[] = [];
    for (let k = 0; k < s.length; k++) {
      const band = bands[rowOf(s, k)]!;
      if (band < 0 || band >= count || seen[band]) continue;
      seen[band] = 1;
      found.push(band);
    }
    for (const band of found) seen[band] = 0;
    const held = Int32Array.from(found);
    this.#held[axis].set(key, { bands, held });
    return held;
  }

  /**
   * The bands a group holds (`held`) in rows' order: each mark's, in the
   * chart's order of marks, by the first of the rows it draws in the
   * group's `panels` (`drawn`; all of them without), as its rows are
   * ordered; the missing category's band last. Refuses bands of numbers
   * or times, and bands marks order themselves, as `path` ("chart x") orders them.
   */
  #rowsOrder(
    members: string,
    held: Int32Array,
    split: PanelSplit,
    panels: readonly number[],
    chart: AxisBands,
    axis: "x" | "y",
    context: BandContext,
    drawn: DrawnRows | undefined,
    path: string,
    ranked: Map<string, Ranked>,
  ): Int32Array {
    // Each mark's appearances in each of the group's panels (undefined where
    // it draws none there), in the marks' order.
    const marks = split.panels[panels[0]!]?.length ?? 0;
    const found: (Appearance | undefined)[] = [];
    const read: { list: BandList; rows: MarkRows }[] = [];
    for (let m = 0; m < marks; m++)
      for (const p of panels) {
        const { mark } = split.panels[p]![m]!;
        const list =
          split.members?.[p]?.[m] === false || mark.channelKind(axis) !== "category"
            ? undefined
            : mark.bands?.(axis, context);
        const rows = list && mark.rows?.();
        const one = rows && appearance(list, rows, drawn?.(mark, p));
        if (list && !one) throw unordered(path, mark, list);
        found.push(one);
        if (one) read[found.length - 1] = { list: list!, rows: rows! };
      }
    const last = this.#ranked[axis].get(members);
    if (
      last?.chart === chart &&
      same(last.held, held) &&
      last.found.length === found.length &&
      last.found.every((one, i) => one === found[i])
    ) {
      ranked.set(members, last);
      held.set(last.order);
      return held;
    }
    const index = this.#indexOf(chart);
    const unsorted = held.slice();
    // Each chart band's place in the order, as marks' rows place them.
    const place = new Map<number, number>();
    for (let m = 0; m < marks; m++) {
      // Each band's first row, by its place in the mark's order of rows.
      const first = new Map<number, number>();
      for (let i = 0; i < panels.length; i++) {
        const at = m * panels.length + i;
        const one = found[at];
        if (!one) continue;
        const { list, rows } = read[at]!;
        for (let k = 0; k < one.bands.length; k++) {
          const band = index.get(list.keys[one.bands[k]!]!);
          const row = one.rows[k]!;
          const rank = rows.rank ? rows.rank(row) : row;
          if (band !== undefined && !(first.get(band)! <= rank)) first.set(band, rank);
        }
      }
      for (const [band] of [...first].sort((a, b) => a[1] - b[1]))
        if (!place.has(band) && chart.keys[band] !== MISSING_BAND) place.set(band, place.size);
    }
    // Bands no mark's rows place (none drawn there) in the chart's order,
    // then the missing category's, last.
    const after = place.size;
    const rank = (band: number) =>
      place.get(band) ?? after + band + (chart.keys[band] === MISSING_BAND ? chart.keys.length : 0);
    held.sort((a, b) => rank(a) - rank(b));
    ranked.set(members, { chart, held: unsorted, found, order: held.slice() });
    return held;
  }

  /** Chart `chart`'s band indices by key, made once per chart. */
  #indexOf(chart: AxisBands): ReadonlyMap<string, number> {
    let index = this.#indexes.get(chart);
    if (!index) {
      index = new Map(chart.keys.map((key, i) => [key, i]));
      this.#indexes.set(chart, index);
    }
    return index;
  }

  /** The distinct bands of `bands`, in order of first appearance. */
  #distinct(bands: readonly number[]): Int32Array {
    const seen = this.#seen;
    const out: number[] = [];
    for (const band of bands) {
      if (seen[band]) continue;
      seen[band] = 1;
      out.push(band);
    }
    for (const band of out) seen[band] = 0;
    return Int32Array.from(out);
  }
}

/**
 * Groups whose bands span at most this many chart bands, or this many times
 * as many as they hold, look places up in an array over the span.
 */
const SPAN = 4096;
const SPREAD = 8;

/**
 * Where chart bands are among those a group holds, at its places: by an
 * array over the chart bands from its least to its greatest, when that is
 * short or they are close together (as in data sorted by panel), else by a
 * binary search of those it holds, so many panels of few categories each
 * keep nothing as long as the chart's band list per panel.
 */
class Places implements BandPlaces {
  readonly #held: Int32Array;
  readonly #first: number;
  readonly #span: Int32Array | undefined;
  /** Whether the bands ascend with their places: as the chart orders them, not rows' order. */
  readonly ascending: boolean;
  /** For a binary search where they do not: places in the order of their bands. */
  readonly #byBand: Int32Array | undefined;

  constructor(held: Int32Array) {
    this.#held = held;
    let [least, most] = [held[0] ?? 0, held[0] ?? 0];
    let ascending = true;
    for (let place = 1; place < held.length; place++) {
      const band = held[place]!;
      if (band < held[place - 1]!) ascending = false;
      least = Math.min(least, band);
      most = Math.max(most, band);
    }
    this.ascending = ascending;
    this.#first = least;
    const length = held.length && most - least + 1;
    if (length > Math.max(SPAN, held.length * SPREAD)) {
      if (!this.ascending)
        this.#byBand = Int32Array.from(held.keys()).sort((a, b) => held[a]! - held[b]!);
      return;
    }
    const span = new Int32Array(length).fill(-1);
    held.forEach((band, place) => {
      span[band - this.#first] = place;
    });
    this.#span = span;
  }

  at(band: number): number {
    if (this.#span) return this.#span[band - this.#first] ?? -1;
    const held = this.#held;
    const order = this.#byBand;
    let lo = 0;
    let hi = held.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (held[order ? order[mid]! : mid]! < band) lo = mid + 1;
      else hi = mid;
    }
    const place = order ? (order[lo] ?? -1) : lo;
    return held[place] === band ? place : -1;
  }

  trace(s: TraceSource, buffers: TraceBuffers, breaks?: Breaks): TraceColumns {
    const copied = copyTrace(s, buffers, this, breaks);
    return this.ascending ? copied : byPlace(copied);
  }

  band(place: number): number {
    return this.#held[place] ?? -1;
  }
}

/**
 * A trace's points (copied into buffers of their own) in the order of their
 * places, which bands in rows' order need not keep: as lines and areas on
 * bands run.
 */
function byPlace(trace: TraceColumns): TraceColumns {
  const { x, length } = trace;
  const order = Array.from({ length }, (_, k) => k).sort((a, b) => x[a]! - x[b]! || a - b);
  if (order.every((k, i) => k === i)) return trace;
  for (const column of [trace.x, trace.y, trace.y0, trace.sources]) {
    if (!column) continue;
    const copy = Array.from({ length }, (_, k) => column[order[k]!]!);
    copy.forEach((value, k) => {
      (column as Float64Array)[k] = value;
    });
  }
  return trace;
}

function same<T>(a: ArrayLike<T>, b: ArrayLike<T>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Gaps are needed only where a panel labels a y axis inside the grid. */
export function columnGap(
  labeled: readonly boolean[],
  right: boolean,
  columns: number,
  room: number,
  title: number,
): number {
  const inner = labeled.some(
    (shows, i) =>
      shows && (right ? i % columns < columns - 1 && i !== labeled.length - 1 : i % columns > 0),
  );
  return room && inner ? room + (right ? 0 : 8) + title : 0;
}

/**
 * Whether the panel's places hold every band of `s` along x: then a series
 * sorted by band is sorted by place too (its bands keep their order).
 */
function placesHold(s: Series, places: BandPlaces): boolean {
  for (let k = 0; k < s.length; k++) {
    const band = s.x[rowOf(s, k)]!;
    if (band >= 0 && places.at(band) < 0) return false;
  }
  return true;
}
