// Legend layout. Series entries, then what marks add (color ramps, size and
// shape keys), flow left to right in rows across the top of the chart,
// wrapping at its right edge; parts that break start a row of their own.

import type { ShownField } from "../fields/chart.ts";
import { type Align, alignedAt } from "../layout/place.ts";
import {
  centeredLines,
  lineCount,
  type MeasureText,
  struckThrough,
  textHalo,
  textHeight,
  textItem,
  textWidth,
} from "../layout/text.ts";
import type { ColorRamp, Mark } from "../marks/mark.ts";
import type { Series } from "../marks/series.ts";
import { type Guide, type GuideItem, LEGEND_SWATCH, type LegendItem } from "../scene/scene.ts";
import type { ColorType } from "../spec/spec.ts";
import type { TextPaint } from "../style/style.ts";
import type { PaintReader, Theme } from "../theme.ts";
import type { CompiledFeatures } from "./features.ts";
import type { PanelSplit } from "./panel-layout.ts";
import type { PanelLegends } from "./panel-legends.ts";

/** Space between the chart's edges and what it draws. */
export const EDGE = 8;
/** Space between axes' labels and their titles, and around the chart's other furniture. */
export const GAP = 6;
const LEGEND_GAP = 16;

/** A series' legend item before layout. */
export type LegendEntry = Omit<LegendItem, "hidden" | "x" | "y">;

/**
 * The legend entry of `mark`'s series `s`: its identity's key and label in
 * the mark's look; none for marks whose series' colors mean nothing.
 */
export function entryOf(
  mark: Mark,
  s: Series,
  theme: Theme,
  paint: PaintReader,
): LegendEntry | undefined {
  const entry = mark.legendEntry ? mark.legendEntry(s, theme, paint) : { color: s.color };
  const label = s.entryLabel === undefined ? s.label : (s.entryLabel ?? "–");
  return entry ? { key: s.entry ?? s.key, label, ...entry } : undefined;
}

/**
 * Hidden keys, where hiding a mark whole (`{"mark":M}`, marks/hidden.ts)
 * hides every series and row it has too, those it gains later included: a
 * series' key (`[M, ...]`, `seriesKey`) and a row predicate's name their
 * mark.
 */
export class Keys extends Set<string> {
  override has(key: string): boolean {
    if (super.has(key)) return true;
    const whole = this.size > 0 ? wholeOf(key) : undefined;
    return whole !== undefined && super.has(whole);
  }
}

/**
 * The key hiding a series' or row predicate's mark whole, by the series'
 * key (`[M, ...]`) or the predicate's (`{"mark":M,"field":...}`): `M` as
 * both write it; undefined for others.
 */
export function wholeOf(key: string): string | undefined {
  const mark = /^(?:\[|\{"mark":)(-?\d+|"(?:[^"\\]|\\.)*")[,\]]/.exec(key)?.[1];
  return mark && `{"mark":${mark}}`;
}

/** By panel, the keys a subplot's own legend hid and showed there unlike in the rest of the chart. */
export type PanelVisibility = Readonly<
  Record<string, { hidden: readonly string[]; shown: readonly string[] }>
>;

/**
 * The keys of series, items, and identities hidden through the legend and
 * the visibility methods. A series or item is also hidden while what it
 * stands for is: `groups` maps the keys of series and items to their
 * identities' keys (see model/identity.ts); and a series while its mark is
 * hidden whole.
 */
export class HiddenKeys extends Keys {
  readonly groups = new Map<string, string>();
  /**
   * Per panel, series and item keys hidden (true) or shown (false) there
   * unlike in the rest of the chart, as a panel's legend set them.
   */
  panels = new Map<string, Map<string, boolean>>();
  /** The keys `groups` mapped since the last scene was made (see `prune`). */
  #joined = new Set<string>();

  override has(key: string): boolean {
    return super.has(key) || super.has(this.groups.get(key) ?? key);
  }

  /**
   * Whether `key` is hidden in panel `panel`: as the panel's legend set it
   * or what it stands for, else as in the chart.
   */
  hiddenIn(key: string, panel: string | undefined): boolean {
    // No panel's map is under an undefined key.
    const own = this.panels.get(panel!);
    return (
      own?.get(key) ??
      own?.get(this.groups.get(key)!) ??
      (own?.size ? own.get(wholeOf(key)!) : undefined) ??
      this.has(key)
    );
  }

  /** Maps a series' or item's key to its identity's. */
  join(key: string, identity: string): void {
    this.groups.set(key, identity);
    this.#joined.add(key);
    this.#joined.add(identity);
  }

  /**
   * Once a scene is made, lets go of the keys it mapped no more, as of
   * series a rolling window left behind; keys mapped since the scene before
   * stay, the identities the next scene's series start from.
   */
  prune(): void {
    for (const key of this.groups.keys()) if (!this.#joined.has(key)) this.groups.delete(key);
    this.#joined = new Set();
  }

  /** Scene-owned membership, including the series hidden by their group entries (see `Panels.snapshot`). */
  snapshot(): Keys {
    const keys = new Keys(this);
    for (const key of this.groups.keys()) if (this.has(key)) keys.add(key);
    return keys;
  }
}

/** The series and the layout items legend entries stand for, by key. */
export interface LegendMembers {
  series: string[];
  items: string[];
}

/**
 * Finds what a legend entry's keys (its own, or its targets) stand for: of
 * the series keyed `series`, those named by their own keys, by what they
 * stand for (`hidden.groups`), or by their marks whole; and the layout items
 * standing for them (a pie's slices). Every key is read once, for a legend
 * asking for each of its entries.
 */
export function legendMembers(
  hidden: Pick<HiddenKeys, "groups">,
  series: readonly string[],
): (keys: readonly string[]) => LegendMembers {
  const { groups } = hidden;
  const listed = new Set(series);
  // By name, places in `series` and then in `groups`, ascending.
  const named = new Map<string, number[]>();
  const name = (by: string | undefined, place: number) => {
    if (by === undefined) return;
    const places = named.get(by);
    if (!places) named.set(by, [place]);
    else if (places[places.length - 1] !== place) places.push(place);
  };
  series.forEach((key, i) => {
    for (const by of [key, groups.get(key), wholeOf(key)]) name(by, i);
  });
  const others = [...groups.keys()];
  others.forEach((key, i) => {
    if (!listed.has(key)) name(groups.get(key), series.length + i);
  });
  return (keys) => {
    const places = new Set(keys.flatMap((key) => named.get(key) ?? []));
    const members: LegendMembers = { series: [], items: [] };
    for (const place of [...places].sort((a, b) => a - b))
      if (place < series.length) members.series.push(series[place]!);
      else members.items.push(others[place - series.length]!);
    return members;
  };
}

/** How legend text is measured and set: entries' labels, parts' titles, and the values they write. */
export interface LegendText {
  measure: MeasureText;
  /** Series entries' labels. */
  label: TextPaint;
  /** The titles of color ramps and keys. */
  title: TextPaint;
  /** The values ramps and keys write. */
  value: TextPaint;
  /** The height of a row of the legend. */
  lineHeight: number;
  /** The least height of a series entry that is pressed: `TOUCH_ENTRY` for a finger, else 0. */
  entryHeight: number;
  locale: string | undefined;
  /** What the legend is drawn on, for halos: the chart's background, or a plot's fill. */
  surface: string;
  /** Reads the colors and font of styles legends set (see `ChartStyles.read`). */
  read?: <T extends object>(style: T, path: string) => T;
  /** Reads the colors marks' options give, for their swatches (see `PaintReader`). */
  paint?: PaintReader;
}

/**
 * A legend a mark adds after the series entries, such as a color ramp or a
 * key of sizes (see marks/legend-parts.ts): it lays itself out, puts the
 * guide it draws into the layout, and describes itself.
 */
export interface LegendPart {
  /** Parts with the same key show once: marks sharing a scale share its legend. */
  readonly key: string;
  /** The color scale a colorbar of the part draws, for parts of color scales. */
  readonly colorbar?: ColorbarScale | undefined;
  /** What a key of glyphs varies in; parts without one show color. */
  readonly channel?: "size" | "shape" | "color" | undefined;
  /** The chart's scale of categories a key shows, by name, which legends include by it. */
  readonly scale?: string | undefined;
  /** Starts a row of its own; the model puts such parts after those that do not. */
  readonly breaks?: boolean;
  /**
   * The part's items in the legend's rows, each no wider than `flow` says
   * where it can be; it adds the guide it draws to `out`, and what finishes
   * it once every item is placed.
   */
  items(text: LegendText, out: LegendOut, flow: LegendFlow): LegendFlowItem[];
  /** A sentence for the chart's description, since legends are drawn and hidden from assistive technology. */
  describe(locale: string | undefined): string;
}

export interface LegendContent {
  /** Series entries; empty when the series legend is off. */
  entries: readonly LegendEntry[];
  /** In the order they flow. */
  parts: readonly LegendPart[];
  /** Keys of hidden series, and in charts of panels, what each panel shows unlike the chart. */
  hidden: ReadonlySet<string> & Partial<Pick<HiddenKeys, "hiddenIn" | "panels" | "groups">>;
  /** Layout marks' entries, by key, whose looks swatches draw beside series' (`swatches: "mark"`). */
  also?: readonly LegendEntry[] | undefined;
  /** In charts of subplots, what each panel draws, and what lists it in panels' legends (loaded with subplots). */
  split?: PanelSplit | undefined;
  /** Layout marks' items' colors, by key. */
  color?: ((key: string) => string) | undefined;
  panelLegends?: typeof PanelLegends | undefined;
  /**
   * The chart's compiled features, when it has any: the keys of the declared
   * domains' values a mark's entries stand for, drawn or not, of the parts
   * they list for a mark, and annotations' entries in the paint of their rows.
   */
  features?:
    | Pick<CompiledFeatures, "domainKeys" | "ownParts" | "ownsKeys" | "labelLooks" | "fields">
    | undefined;
}

/**
 * A color scale as a colorbar draws it: a continuous ramp, or the bands of
 * a contour's levels in their colors.
 */
export type ColorbarScale =
  | {
      readonly kind: "ramp";
      readonly ramp: ColorRamp;
      /** Where each of the ramp's stops sits along it, from 0 to 1 (see `rampOffsets`). */
      readonly offsets: readonly number[];
    }
  | {
      readonly kind: "steps";
      readonly title: string;
      /** The bands' edges, ascending: one more than the colors. */
      readonly levels: readonly number[];
      /** How the ramp the colors are of places values; "linear" when undefined. */
      readonly type?: ColorType | undefined;
      readonly colors: readonly string[];
      /** The display of the field the steps are of, which writes their edges. */
      readonly field?: ShownField | undefined;
    };

/** What parts add to the layout: their guides, and what to do once the rows are placed. */
export interface LegendOut {
  guides: Guide[];
  finish: (() => void)[];
  /**
   * Set by parts laid out by the room a legend has (color ramps): gives the
   * legend, `measured` as `flow` says, what fits it to its room (see
   * `MeasuredLegend.again`), which has `measure` measure it otherwise.
   */
  fit?: (
    measured: MeasuredLegend,
    flow: LegendFlow,
    measure: (flow: LegendFlow) => MeasuredLegend | undefined,
  ) => void;
}

/** One thing in a row: its size, and what to do once its row is known. */
export interface LegendFlowItem {
  width: number;
  height: number;
  /** Space after the item, when another follows on its row; infinite where none may. */
  gap: number;
  /** Starts a new row. */
  breaks?: boolean;
  /** Called with the item's left edge and its row's middle. */
  place(x: number, y: number): void;
}

/** Opacity of a hidden series' entry: its swatch's, and its label's share of its paint's. */
export const HIDDEN = 0.4;

/**
 * The least height of an entry a finger presses. With the 4 pixels between
 * rows its button takes too (`Interaction.#rove`), 28: past the 24 that WCAG 2.2 asks for, where
 * rows of 44 would take half of a phone's chart from a legend of a few rows.
 */
export const TOUCH_ENTRY = 24;

/** How the legend's items flow: rows wrapping at a width, or one item per row. */
export interface LegendFlow {
  /** The width rows wrap at, and the widest an item may be; undefined for a column, one item per row. */
  wrap?: number | undefined;
  /** The widest an item of a column should be: beside the plots half the width, inside one its own. */
  room: number;
  /** The widest a shortened one may be where it has to: by default, what leaves a plot its least, and in rows any width. */
  widest?: number | undefined;
  /** The steps an item is shortened by in a legend too tall for its room: none by default. */
  shortened?: number | undefined;
  /**
   * Fits a legend that can take less room to what the chart's panels are
   * short of (see `LentRoom`): `measured`, or what `within` has it be in
   * less width where that fits `height`.
   */
  lend?:
    | ((
        measured: MeasuredLegend,
        height: number,
        within: (width: number) => MeasuredLegend,
      ) => MeasuredLegend)
    | undefined;
  /** Asked for a legend that can take less room and a share limits: whether that did not do, so that it is left out. */
  omits?: (() => boolean) | undefined;
  /** Whether an item takes all its room, as one narrowed for the panels does. */
  whole?: boolean | undefined;
  /** Where a row shorter than the legend goes in its width: its start by default. */
  align?: Align | undefined;
}

/** A legend measured, to be placed once where it goes is known. */
export interface MeasuredLegend {
  width: number;
  height: number;
  /**
   * The legend as it best fits `height` (at its lowest for 0), where its
   * parts are laid out by the room it has (see `LegendOut.fit`): in the
   * width it flows in, or a column in `width`, and at most `widest` for
   * what needs more.
   */
  again?: ((height: number, width?: number, widest?: number) => MeasuredLegend) | undefined;
  /**
   * Places the legend with its top left corner at (x, y), drawn on
   * `surface` (for halos) when that is not the one it was measured for.
   */
  place(x: number, y: number, surface?: string): Guide[];
}

/**
 * Measures the legends: series entries, then what parts add, in rows that
 * wrap at `flow.wrap` (or one item per row); undefined when there is nothing
 * to show.
 */
export function measureLegends(
  content: LegendContent,
  text: LegendText,
  flow: LegendFlow,
): MeasuredLegend | undefined {
  // The parts' own copy, whose surface placing may change before they draw.
  text = { ...text };
  const { measure, label, lineHeight } = text;
  const legend: LegendItem[] = [];
  // A row is as tall as the base text's line, or the labels' line and box,
  // and a label's lines after the first.
  const entryHeight = Math.max(lineHeight, textHeight(label), text.entryHeight);
  const items: LegendFlowItem[] = content.entries.map((entry) => ({
    width: LEGEND_SWATCH + 6 + textWidth(entry.label, label, measure),
    height: entryHeight + (lineCount(entry.label) - 1) * label.lineHeight,
    gap: LEGEND_GAP,
    place: (x, y) => legend.push({ ...entry, hidden: content.hidden.has(entry.key), x, y }),
  }));
  const out: LegendOut = { guides: [], finish: [] };
  for (const part of content.parts) items.push(...part.items(text, out, flow));
  if (items.length === 0) return undefined;
  const rows = arrange(items, flow.wrap);
  const width = Math.max(...rows.map((row) => row.width));
  const height = rows.reduce((sum, row) => sum + row.height + 4, -4);
  const measured: MeasuredLegend = {
    width,
    height,
    place(x, y, surface) {
      if (surface !== undefined) text.surface = surface;
      for (const row of rows) {
        let at = alignedAt(flow.align, x, width, row.width);
        for (const item of row.items) {
          item.place(at, y + row.height / 2);
          at += item.width + item.gap;
        }
        y += row.height + 4;
      }
      for (const finish of out.finish) finish();
      // Static output draws the entries' items; the browser, buttons: built when first read.
      let items: GuideItem[] | undefined;
      if (legend.length > 0)
        out.guides.unshift({
          kind: "legend",
          key: "legend",
          entries: legend,
          label,
          halo: textHalo(label, text.surface),
          get items() {
            items ??= entryItems(legend, text);
            return items;
          },
        });
      return out.guides;
    },
  };
  out.fit?.(measured, flow, (flow) => measureLegends(content, text, flow));
  return measured;
}

/** A row of items, as wide as they are with their gaps and as tall as the tallest. */
interface Row {
  items: LegendFlowItem[];
  width: number;
  height: number;
}

/** Items in rows that wrap at `wrap` pixels (or one per row), and parts that break start their own. */
function arrange(items: readonly LegendFlowItem[], wrap: number | undefined): Row[] {
  const rows: Row[] = [];
  let row: Row | undefined;
  for (const item of items) {
    // A row's width counts the gap before each item after its first.
    const next = row && row.width + row.items.at(-1)!.gap + item.width;
    if (!row || item.breaks || wrap === undefined || next! > wrap) {
      row = { items: [], width: -1, height: 0 };
      rows.push(row);
    }
    row.width = row.items.length > 0 ? next! : item.width;
    row.items.push(item);
    row.height = Math.max(row.height, item.height);
  }
  return rows;
}

/** What static output draws of the series legend's entries: each one's swatch and label. */
function entryItems(entries: readonly LegendItem[], text: LegendText): GuideItem[] {
  const items: GuideItem[] = [];
  for (const entry of entries) {
    const opacity = entry.hidden ? HIDDEN : undefined;
    // Point series show their symbol; others a rounded square.
    items.push(
      entry.glyph
        ? {
            type: "shape",
            d: entry.glyph,
            at: [entry.x + LEGEND_SWATCH / 2, entry.y],
            fill: entry.color,
            stroke: entry.stroke,
            opacity,
          }
        : {
            type: "rect",
            x: entry.x,
            y: entry.y - LEGEND_SWATCH / 2,
            width: LEGEND_SWATCH,
            height: LEGEND_SWATCH,
            radius: 2,
            fill: entry.color,
            opacity,
          },
    );
    // Lines centered on the swatch.
    const at = {
      x: entry.x + LEGEND_SWATCH + 6,
      y: entry.y,
      anchor: "start",
      baseline: "middle",
      angle: 0,
    } as const;
    const label = textItem(
      entry.label,
      centeredLines(entry.label, at, text.label),
      text.label,
      text.surface,
      text.measure,
    );
    // A hidden series' label is drawn at a share of its paint's opacity, struck through.
    if (opacity === undefined) items.push(label);
    else items.push({ ...label, opacity }, struckThrough(label, text.measure, opacity));
  }
  return items;
}
