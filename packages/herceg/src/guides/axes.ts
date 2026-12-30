// Axes the chart's guides list. Each scale's axis on its default side (x
// below the plots, y on their left, yRight on their right) takes the place
// of the automatic one: its settings are read as the short form's, which
// the model plans as it always has. Axes on other sides (x above the plots,
// y on their right) are drawn beside them. Any listed axis may have tick
// layers of its own (minor ticks, a row of day boundaries), tick marks
// pointing in or out, a line, and labels turned or kept apart. The value
// axes of `yAxes` are axes on their declared side, which the guides may
// refine; a side with several value axes stacks them outward from the plot
// (see `slotsOf`), and on narrow charts those of `yAxes` give way.

import { anchorBlock } from "../layout/block.ts";
import type { MeasureText } from "../layout/text.ts";
import type { Mark } from "../marks/mark.ts";
import type { AxisPlan, LabelsMeet } from "../model/axis.ts";
import type { AxesState, CompiledAxes, GuideKit, OwnScales } from "../model/guides.ts";
import type { ChartConfig, DrawnAxes } from "../model/model.ts";
import type { ScaleName } from "../model/scales.ts";
import type { ChartStyles } from "../model/styles.ts";
import type { AxisGuide, AxisTick, GuideItem, LabelBox, Rect, TextItem } from "../scene/scene.ts";
import type { Side } from "../spec/place.ts";
import type {
  AxisLabelsSpec,
  AxisStyles,
  Room,
  StrokeStyle,
  TextStyle,
  TickLabelsSpec,
  TickMarkSpec,
} from "../spec/spec.ts";
import type { StrokePaint, TextPaint } from "../style/style.ts";
import type { AxisGuideOptions, ChartAxisOptions, Format, GuideOptions, Ticks } from "./options.ts";
import { type Read, restroke, restyle } from "./paints.ts";
import { chosenTicks, countOf, finestOf, tickPlanner } from "./ticks.ts";

/** The side each scale's automatic axis is on. */
const HOME: Record<ScaleName, Side> = { x: "bottom", y: "left", yRight: "right" };
/** The sides each scale's axes go on, as messages refusing others say. */
const SIDES: Record<ScaleName, string> = {
  x: "an x axis goes on the top or the bottom",
  y: "a y axis goes on the left or the right",
  yRight: "the right y axis is on the right",
};
/** Whether `scale` is x, y, or yRight, not one of the chart's own (which may be named "constructor"). */
const builtIn = (scale: string): scale is ScaleName => Object.hasOwn(HOME, scale);
/**
 * The default x axes' tick marks' length (axis-guide.ts), which the labels'
 * gap holds: on both axes, labels stand past outward marks only by what
 * reaches further.
 */
export const TICK = 5;
/** Pixels between rows of labels. */
const ROW_GAP = 2;
/** Pixels between labels and a title, as the default axes keep, and between value axes stacked on a side. */
const GAP = 6;
/** Pixels kept between labels that must not touch. */
const PAD = 4;
/** The most lines a wrapped label takes. */
const WRAPPED = 3;
/** Pixels from labels inside the plot to the ends of the ticks on their side, by default. */
const INSIDE_GAP = 4;

/** A layer of an axis' ticks, resolved. */
export interface Layer {
  id: string;
  /** Where it is set, for messages. */
  path: string;
  ticks: Ticks | undefined;
  format: Format | undefined;
  /**
   * Whether its ticks are the model's plan of the scale: the major layer of
   * the axis on its default side, or with none there, of the first listed.
   */
  planned: boolean;
  tick: Required<TickMarkSpec> | false;
  labels: (AxisLabelsSpec & { row: number }) | false;
  style: { tick?: StrokeStyle; tickLabel?: TextStyle } | undefined;
}

/** An axis the guides list, resolved against the short form. */
export interface ListedAxis {
  key: string;
  /** Where it is listed, for messages. */
  path: string;
  /** x, y, yRight, or a position scale of the chart's own. */
  scale: string;
  side: Side;
  /** On its scale's default side, where the model's plan gives its major ticks. */
  home: boolean;
  /** Whether it runs across the chart (an x axis), its labels in rows, or along y; and above the plots. */
  across: boolean;
  above: boolean;
  /** Whether it is drawn: axes on the default side are shown as the short form's `show` says. */
  show: boolean;
  /** Titles of axes elsewhere; the model writes those on the default side. */
  title: string | undefined;
  /** For an axis moved off the default side: each subplot's own title of the scale, over `title`. */
  titles?: readonly (string | undefined)[];
  /** Subplots whose own settings hide the scale's axis, which axes elsewhere leave out too. */
  off?: readonly boolean[];
  line: boolean;
  layers: Layer[];
  style: AxisStyles | undefined;
  /** Whether it draws as the automatic axis does, so the model's stands as it is. */
  plain: boolean;
  /** For a y axis on the right: whether the panels of each row share y, so the last one's axis is theirs. */
  rows: boolean;
  /** For an x axis above the plots: whether the panels of each column share x, so the first one's axis is theirs. */
  columns: boolean;
  /** Where panels sharing its scale draw it: on their outer edge, or "all" of them. */
  repeat: "outer" | "all" | undefined;
  /** The least and most its ticks and labels take beside the plot, as `room` says. */
  room: Bounds | undefined;
  /** In subplots: each panel's own room, by its place in the layout, over `room` (see `roomIn`). */
  rooms?: readonly (Bounds | undefined)[] | undefined;
  /**
   * For axes along y, what category names give way so that the plots keep
   * enough of the chart, as the last scene laid it out (see
   * `CompiledAxes.beside`): at 1 they grow to no room's most, but keep to
   * their share of its width, or to a wider room's least; at 2 they are
   * written as the model writes them, cut to their share alone, last lines
   * first, and the room between a facet's columns is no wider than they are.
   */
  crowded?: 0 | 1 | 2;
  /** Whether any did grow past that share as they were last placed (see `placedLayers`). */
  grows?: boolean;
  /** For the axis of a value axis of `yAxes`: its place in the list, which orders it outward on its side. */
  named?: number | undefined;
  /** Titles by scale name for axes of `yAxes`, and y and yRight moved off their sides, that give none, filled as the chart's series are known. */
  defaults?: ReadonlyMap<string, string>;
}

/** The least and most pixels a guide takes beside the plots, as its `room` says. */
export type Bounds = { min: number; max: number };

/**
 * A guide, and where it is set, for messages: in `guides`, or by a short
 * form (`short`); `spare` for an axis on a scale's default side the guides
 * list no axis of, the model's until its labels are written in lines.
 */
interface Listed {
  guide: GuideOptions;
  path: string;
  short?: boolean;
  spare?: boolean;
}

/**
 * The axes `config.guides` lists, and those the short forms' `place` and
 * `room` stand for; and the short forms as the model reads them: each
 * scale's settings with those of its listed axis on its default side, or
 * with the automatic axis hidden when the scale's axes are all elsewhere.
 * A scale the guides list no axis of has a plain one on its default side,
 * which the model draws until its labels are written in lines (see
 * `compiledAxes`), or with tick labels `aligned` at their ticks, which
 * listed axes draw, one the guides draw. `listed` says whether there are
 * axes to list.
 */
export function listedAxes(
  config: ChartConfig,
  aligned: boolean,
  defaults: ReadonlyMap<string, string>,
): {
  read: Partial<Record<ScaleName, ChartAxisOptions>> & Pick<ChartConfig, "yAxes">;
  axes: ListedAxis[];
  listed: boolean;
  /** Where a guide sets a value scale's `grid`, by scale name. */
  grids: Map<string, string>;
} {
  const right = config.marks.some((mark) => mark.spec.axis === "right");
  const guides: Listed[] = (config.guides ?? []).map((guide, i) => ({
    guide,
    path: `chart guides[${i}]`,
  }));
  const lists = (scale: string) =>
    guides.some(({ guide }) => guide.type === "axis" && guide.scale === scale);
  for (const scale of ["x", "y", "yRight"] as const) {
    const guide = shortGuide(config, scale, guides);
    if (guide) guides.push({ guide, path: `chart ${scale}`, short: true });
  }
  const listed = guides.some(({ guide }) => guide.type === "axis") || aligned;
  for (const scale of ["x", "y", ...(right ? ["yRight" as const] : [])] as const)
    if (!lists(scale))
      guides.push({ guide: { type: "axis", scale }, path: `chart ${scale}`, spare: !aligned });
  const read: Partial<Record<ScaleName, ChartAxisOptions>> & Pick<ChartConfig, "yAxes"> = {};
  const axes: ListedAxis[] = [];
  const grids = new Map<string, string>();
  const yScope = config.y?.scope ?? (config.panels ? "panel" : "chart");
  const rows = yScope === "chart" || yScope === "row";
  const xScope = config.x?.scope ?? (config.panels ? "panel" : "chart");
  const columns = xScope === "chart" || xScope === "column";
  for (const scale of ["x", "y", "yRight"] as const) {
    const short = config[scale];
    const sides = new Set<Side>();
    let home: AxisGuideOptions | undefined;
    let first: AxisGuideOptions | undefined;
    // Subplots' own rooms, by their place in the layout.
    const own = config.panels?.list.map((panel) => ({
      room: panel[scale]?.room,
      path: `chart panels[${config.panels!.declared.indexOf(panel)}].${scale}`,
    }));
    for (const { guide, path: at, short: synthesized, spare } of guides) {
      if (guide.type !== "axis" || guide.scale !== scale) continue;
      // A spare axis leaves the short form as it is.
      if (spare) {
        axes.push({
          ...resolve(guide, scale, HOME[scale], short, at),
          rows,
          columns,
          repeat: short?.repeat,
        });
        continue;
      }
      const side = guide.place?.side ?? HOME[scale];
      const path = `${at}.place.side`;
      const along =
        scale === "x"
          ? side === "top" || side === "bottom"
          : side === "right" || (scale === "y" && side === "left");
      if (!along) throw new Error(`${path}: ${SIDES[scale]}; received ${JSON.stringify(side)}`);
      // A short form's side is one guide's: the guides listed before it may not take it.
      if (sides.has(side))
        throw new Error(
          synthesized
            ? `${at}.place: guides list ${scale === "x" ? "an x" : "a y"} axis on the ${side} too; give its options in one of them`
            : `${path}: scale ${scale} has an axis on the ${side} already; give this one ${scale === "x" ? (side === "top" ? '"bottom"' : '"top"') : side === "left" ? '"right"' : '"left"'}`,
        );
      sides.add(side);
      first ??= guide;
      if (side === HOME[scale]) home = guide;
      const axis = resolve(guide, scale, side, short, at, own, synthesized);
      axes.push({
        ...axis,
        // Aligned labels are the guides' to draw: the model's automatic axes do not align them.
        plain: axis.plain && !aligned,
        rows,
        columns,
        repeat: guide.repeat ?? short?.repeat,
      });
    }
    if (sides.size === 0) continue;
    // Grid lines follow the axis on the default side, or without one, the
    // first listed: the hidden automatic axis plans its ticks as that one's,
    // and that one draws the ticks it planned.
    const owner = home ?? first!;
    if (!home) {
      // A subplot showing the automatic axis would bring it back beside the moved one.
      const shown = config.panels?.list.findIndex((panel) => panel[scale]?.show === true) ?? -1;
      if (shown >= 0)
        throw new Error(
          `chart panels[${shown}].${scale}.show: the guides list ${scale}'s axes elsewhere, which hides its axis on the ${HOME[scale]}; drop show, or list an axis on the ${HOME[scale]}`,
        );
      // The axis moved off the default side takes the scale's titles with it.
      const moved = axes.find((axis) => axis.scale === scale)!;
      moved.layers[0]!.planned = true;
      // Titles of parts are text by now (guides/compile.ts, `titled`); subplots' are text.
      moved.title ??= short?.title as string | undefined;
      // In charts with `yAxes`, untitled, its series' label (guides/compile.ts, `identify`).
      moved.defaults = defaults;
      const own = config.panels?.list.map((panel) => panel[scale]?.title as string | undefined);
      if (own?.some((title) => title !== undefined)) moved.titles = own;
    }
    // Axes elsewhere leave out the subplots that hide the scale's axis.
    const off = config.panels?.list.map((panel) => panel[scale]?.show === false);
    if (off?.includes(true))
      for (const axis of axes) if (axis.scale === scale && !axis.home) axis.off = off;
    const style = home?.style
      ? mergeStyles(short?.style, home.style)
      : owner.style?.grid
        ? { ...short?.style, grid: { ...short?.style?.grid, ...owner.style.grid } }
        : short?.style;
    if (owner.grid !== undefined && scale !== "x")
      grids.set(scale, guides.find(({ guide }) => guide === owner)!.path);
    read[scale] = {
      ...short,
      show: home ? (home.show ?? short?.show ?? true) : false,
      ...(home?.title !== undefined && { title: home.title }),
      ...(owner.ticks !== undefined && { ticks: owner.ticks }),
      ...(owner.format !== undefined && { format: owner.format }),
      ...(owner.grid !== undefined && { grid: owner.grid }),
      ...(home?.repeat !== undefined && { repeat: home.repeat }),
      ...(style && { style }),
    };
  }
  // The value axes of `yAxes`: each an axis on its declared side, which a
  // guide listing it may refine, not move; the scale's settings take the
  // guide's ticks, format, and grid, as a short form takes its listed axis'.
  const named = new Set<string>();
  if (config.yAxes)
    read.yAxes = config.yAxes.map((declared, at) => {
      const scale = declared.name;
      const where = `chart yAxes[${at}]`;
      named.add(scale);
      const [first, second] = guides.filter(
        ({ guide }) => guide.type === "axis" && guide.scale === scale,
      );
      if (second)
        throw new Error(
          `${second.path}.scale: the guides list value axis ${JSON.stringify(scale)} already; give its options in one guide`,
        );
      const guide = (first?.guide ?? { type: "axis", scale }) as AxisGuideOptions;
      if (guide.grid !== undefined) grids.set(scale, first!.path);
      const side = declared.place.side;
      if (guide.place && guide.place.side !== side)
        throw new Error(
          `${first!.path}.place.side: value axis ${JSON.stringify(scale)} is on the ${side}, as ${where}.place says; change its place there to move it, or drop place here`,
        );
      const panels = config.panels;
      const own = panels?.list.map((panel) => ({
        room: panels.ownAxis(panel, scale)?.room,
        path: `chart ${panels.axisAt(panel, scale)}`,
      }));
      const axis = resolve(guide, scale, side, declared, first?.path ?? where, own, !first, where);
      axis.layers[0]!.planned = true;
      // Titles of parts are text by now (guides/compile.ts, `titled`); subplots' are text.
      const titles = panels?.list.map(
        (panel) => panels.ownAxis(panel, scale)?.title as string | undefined,
      );
      const off = panels?.list.map((panel) => panels.ownAxis(panel, scale)?.show === false);
      axes.push({
        ...axis,
        title: (guide.title ?? declared.title) as string | undefined,
        ...(titles?.some((title) => title !== undefined) && { titles }),
        ...(off?.includes(true) && { off }),
        rows: false,
        columns: false,
        repeat: guide.repeat ?? declared.repeat,
        named: at,
        defaults,
      });
      return {
        ...declared,
        ...(guide.ticks !== undefined && { ticks: guide.ticks }),
        ...(guide.format !== undefined && { format: guide.format }),
        ...(guide.grid !== undefined && { grid: guide.grid }),
        ...(guide.show !== undefined && { show: guide.show }),
      };
    });
  // Axes of the chart's own position scales go where they are placed: along
  // y on the right (outside the value axes of `yAxes` there), or along x
  // above the plots, where no other axis is.
  for (const { guide, path } of guides) {
    if (guide.type !== "axis" || builtIn(guide.scale) || named.has(guide.scale)) continue;
    const side = guide.place?.side;
    if (side !== "right" && side !== "top")
      throw new Error(
        `${path}.place.side: an axis of a scale of the chart's own goes on the "right" (along y) or the "top" (along x); ${side ? `received "${side}"` : "give place: { side }"}`,
      );
    if (
      axes.some((axis) => axis.side === side && axis.named === undefined) ||
      (side === "right" && right)
    )
      throw new Error(`${path}.place.side: the ${side} has an axis already; give its other side`);
    // The panels of a row (or a column) share the scale's instance where
    // the chart or each row (column) has one.
    const scope = (config.scales?.[guide.scale] as { scope?: unknown } | undefined)?.scope;
    const shared = scope === undefined || scope === "chart";
    axes.push({
      ...resolve(guide, guide.scale, side, undefined, path),
      rows: shared || scope === "row",
      columns: shared || scope === "column",
      repeat: guide.repeat,
    });
  }
  return { read, axes, listed, grids };
}

/**
 * The axis guide a short form's `place` or `room` stands for: with `place`,
 * `axis({ scale, place })`, its side checked as the guides' are; with only
 * a room (its own or a subplot's), the scale's axis on its default side
 * where `guides` list none of the scale, which takes the room as it takes
 * the short form's other settings.
 */
function shortGuide(
  config: ChartConfig,
  scale: ScaleName,
  guides: readonly Listed[],
): AxisGuideOptions | undefined {
  type Placed = { place?: { side: Side }; room?: unknown } | undefined;
  const short = config[scale] as Placed;
  const panels = config.panels?.declared.map((panel) => panel[scale] as Placed) ?? [];
  const placed = panels.findIndex((axis) => axis?.place !== undefined);
  if (placed >= 0)
    throw new Error(
      `chart panels[${placed}].${scale}.place: a panel's axes are on the chart's sides; give place on the chart's ${scale}`,
    );
  if (short?.place !== undefined) {
    if (scale === "yRight") throw new Error(`chart yRight.place: ${SIDES.yRight}; drop place`);
    return { type: "axis", scale, place: short.place };
  }
  const roomed = [short, ...panels].some((axis) => axis?.room !== undefined);
  const listed = guides.some(({ guide }) => guide.type === "axis" && guide.scale === scale);
  return roomed && !listed ? { type: "axis", scale } : undefined;
}

/**
 * `guide`, listed at `path`, resolved against the short form `short` (set
 * at `shortPath`); its room its own or the short form's, and in each
 * subplot the subplot's own (`own`, by its place in the layout). A guide a
 * short form stands for (`synthesized`) has the default tick marks, which
 * its room must hold.
 */
function resolve(
  guide: AxisGuideOptions,
  scale: string,
  side: Side,
  short: ChartAxisOptions | undefined,
  path: string,
  own?: readonly { room: AxisGuideOptions["room"]; path: string }[],
  synthesized = false,
  shortPath = `chart ${scale}`,
): Omit<ListedAxis, "rows" | "columns" | "repeat"> {
  const home = builtIn(scale) && side === HOME[scale];
  const across = side === "top" || side === "bottom";
  const layers = resolveLayers(
    { ...guide, ticks: guide.ticks ?? short?.ticks, format: guide.format ?? short?.format },
    { across, home, path, name: `${scale} axis`, tick: across ? TICK : 3 },
  );
  // The room holds the ticks outside the plot whole; only labels shorten or go.
  const ticks = outward(layers);
  const roomAt = (given: AxisGuideOptions["room"], at: string) => {
    const room = roomOf(given, at);
    if (room && ticks > room.max)
      throw new Error(
        `${at}.room: its tick marks reach ${ticks} px out from the plot, past the ${room.max} px room; give a room of at least ${ticks} px${synthesized ? "" : ", or shorter or inward tick marks"}`,
      );
    return room;
  };
  const room = guide.room !== undefined ? roomAt(guide.room, path) : roomAt(short?.room, shortPath);
  const rooms = own?.map(({ room, path }) => roomAt(room, path));
  const roomed = room !== undefined || !!rooms?.some((one) => one !== undefined);
  return {
    // Ids and generated keys apart: a guide's id cannot take another's key.
    key: guide.id !== undefined ? `id|${guide.id}` : `${scale}|${side}`,
    path,
    scale,
    side,
    home,
    across,
    above: side === "top",
    show: guide.show ?? short?.show ?? true,
    title: home ? undefined : (guide.title as string | undefined),
    line: guide.line ?? across,
    layers,
    // Over the paints the model resolved for the scale's axis in each panel,
    // which take the chart's and subplots' styles already.
    style: home ? undefined : guide.style,
    room,
    ...(rooms?.some((one) => one !== undefined) && { rooms }),
    plain:
      home &&
      guide.tick === undefined &&
      guide.labels === undefined &&
      guide.line === undefined &&
      !roomed &&
      layers.length === 1,
  };
}

/** An axis' or legend's `room`, set at `path`: a fixed one, or bounds. */
export function roomOf(room: Room | undefined, path: string): Bounds | undefined {
  if (room === undefined) return undefined;
  const bounds = typeof room === "object" && room !== null && !Array.isArray(room);
  const { min = 0, max = Number.POSITIVE_INFINITY } =
    typeof room === "number" ? { min: room, max: room } : bounds ? room : {};
  // No most where it is left out; pixels where they are given (null is not left out).
  const given =
    typeof room === "number" ? [room] : [min, bounds && room.max !== undefined ? max : 0];
  if (
    !(typeof room === "number" || bounds) ||
    !(given.every(Number.isFinite) && min >= 0 && max >= min)
  )
    throw new Error(
      `${path}.room: expected finite pixels of at least 0, or { min, max } with min no more than max; received ${bounds ? `{ min: ${room.min}, max: ${room.max} }` : typeof room === "number" ? room : JSON.stringify(room)}`,
    );
  return { min, max };
}

/** The room `axis` takes in panel `i`: the panel's own, or the axis'. */
function roomIn(axis: ListedAxis, i: number): Bounds | undefined {
  return axis.rooms?.[i] ?? axis.room;
}

/** `size` held within `room`'s bounds. */
export function within(size: number, room: Bounds | undefined): number {
  return room ? Math.min(Math.max(size, room.min), room.max) : size;
}

/** What a y axis' labels outside the plot, in `label`, take of its room besides their text: from the line, and as painted. */
function aroundText(
  kit: GuideKit,
  layers: readonly Layer[],
  labels: TickLabelsSpec,
  label: TextPaint,
  gap: number,
): number {
  const { background, padding } = label;
  const [, right, , left] = background ? padding : [0, 0, 0, 0];
  // Past the box's far side: half its outline, or the halo beyond its padding.
  const outline = background?.stroke ? (background.strokeWidth ?? 1) / 2 : 0;
  const halo = (kit.textHalo(label, "")?.width ?? 0) / 2 - Math.min(left, right);
  return firstRow(labels, gap, layers) + left + right + Math.max(0, outline, halo);
}

/**
 * How labels outside the plot of an axis with a `room`, in `label`, are
 * shortened to fit it as painted (boxes, and outlines or halos past them,
 * too): with an ellipsis, line by line, lines where not even the ellipsis
 * fits left out, and a label none of whose lines fit left out whole.
 * Undefined where the room leaves them as they are.
 */
function roomFit(
  kit: GuideKit,
  axis: { layers: readonly Layer[]; across: boolean; room?: Bounds | undefined },
  labels: TickLabelsSpec,
  label: TextPaint,
  gap: number,
  measure: MeasureText,
): ((text: string, middle?: boolean) => string) | undefined {
  const { room } = axis;
  // Rows of labels along x are left out whole instead (see `rowsKept`).
  if (!room || labels.inside || axis.across) return undefined;
  const width = room.max - aroundText(kit, axis.layers, labels, label, gap);
  return (text, middle) => fitLines(kit, text, width, measure, label.css, middle);
}

/** `text` shortened to `width` pixels in font `css` as a room shortens labels (see `roomFit`). */
function fitLines(
  kit: GuideKit,
  text: string,
  width: number,
  measure: MeasureText,
  css: string,
  middle?: boolean,
): string {
  const lines = text.split("\n").map((line) => {
    const shown = kit.fitText(line, width, measure, css, false, middle);
    return measure(shown, css) <= width ? shown : "";
  });
  return lines.some((line) => line) ? lines.join("\n") : "";
}

/**
 * The layers of an axis (or a colorbar) with `settings`: its own ticks,
 * "major" (planned by the model on an axis' default side, `home`), then
 * those it lists. Axes along x draw tick marks by default, as long as the
 * default axes'; others as `tick` says for their layers only.
 */
export function resolveLayers(
  settings: {
    ticks?: Ticks | undefined;
    format?: Format | undefined;
    tick?: TickMarkSpec | false | undefined;
    labels?: AxisLabelsSpec | false | undefined;
    layers?: AxisGuideOptions["layers"] | undefined;
  },
  {
    across,
    home,
    path,
    name,
    tick: minor,
    major = across && { direction: "out", length: TICK },
    beside = true,
  }: {
    across: boolean;
    home: boolean;
    path: string;
    name: string;
    tick: number;
    major?: TickMarkSpec | false;
    /** Whether labels may go inside the plot and apart from their ticks, as axes' may, not colorbars'. */
    beside?: boolean;
  },
): Layer[] {
  const tick = (spec: TickMarkSpec | false | undefined, fallback: TickMarkSpec | false) => {
    const given = spec ?? fallback;
    return given && { direction: given.direction ?? "out", length: given.length ?? TICK };
  };
  const labels = (spec: AxisLabelsSpec | false | undefined, where: string) => {
    if (spec === false) return false;
    const row = spec?.row ?? 0;
    if (
      !across &&
      (row > 0 ||
        spec?.rotation !== undefined ||
        spec?.overlap === "stagger" ||
        spec?.overlap === "wrap")
    )
      throw new Error(
        `${where}: rows, turned labels, staggering, and wrapping are for labels side by side; drop them from this ${name}`,
      );
    const rotation = spec?.rotation;
    for (const turn of typeof rotation === "object" ? rotation.candidates : [rotation ?? 0])
      if (!(turn >= -90 && turn <= 90))
        throw new Error(
          `${where}.rotation: ${turn} degrees is beyond a quarter turn; give degrees from -90 (reading up) to 90 (reading down)`,
        );
    if (spec?.overlap === "wrap" && spec.rotation !== undefined)
      throw new Error(
        `${where}.overlap: "wrap" breaks labels that lie flat; drop rotation, or keep turned labels apart with "hide" or "stagger"`,
      );
    // Labels inside the plot, apart from their ticks, or left out at its
    // ends are an axis' (`ends` is not in a colorbar's types).
    const placing = spec?.inside
      ? "inside"
      : spec?.gap !== undefined
        ? "gap"
        : spec?.ends !== undefined
          ? "ends"
          : undefined;
    if (!beside && placing)
      throw new Error(
        `${where}.${placing}: a colorbar's labels stand beside its ramp; drop ${placing}`,
      );
    return { ...spec, row };
  };
  return [
    {
      id: "major",
      path,
      ticks: settings.ticks,
      format: settings.format,
      planned: home,
      tick: tick(settings.tick, major),
      labels: labels(settings.labels, `${path}.labels`),
      style: undefined,
    },
    ...(settings.layers ?? []).map(
      (layer, k): Layer => ({
        id: layer.id,
        path: `${path}.layers[${k}]`,
        ticks: layer.ticks,
        format: layer.format,
        planned: false,
        tick: tick(layer.tick, { direction: "out", length: minor }),
        labels: labels(layer.labels, `${path}.layers[${k}].labels`),
        style: layer.style,
      }),
    ),
  ];
}

/** Styles by role, `own`'s properties over `base`'s. */
function mergeStyles(
  base: AxisStyles | undefined,
  own: AxisStyles | undefined,
): AxisStyles | undefined {
  if (!base || !own) return own ?? base;
  const out: Record<string, object> = { ...base };
  for (const [role, style] of Object.entries(own))
    out[role] = { ...(base as Record<string, object>)[role], ...style };
  return out as AxisStyles;
}

/** A layer planned for one panel: where its ticks are and what they say, and how its labels are drawn. */
export interface Placed {
  layer: Layer;
  ticks: AxisTick[];
  angle: number;
  /** Lanes its labels take in turn: two when staggered; and each tick's lane. */
  lanes: number;
  lane: readonly number[];
  /** Along y, where each tick's label is drawn, inside the chart. */
  at: readonly number[] | undefined;
  /**
   * For flat labels inside the plot, or aligned by their style: which of
   * their blocks' ends, or middle, is at their tick, in screen order along
   * the axis (left to right, top to bottom), as their style's align (x) or
   * verticalAlign (y) says.
   */
  align: Align | undefined;
  label: TextPaint;
  tick: StrokePaint;
  /**
   * Its ticks as placed, where `ticks` leaves out labels crossing the
   * chart's edge (`ends`): those still size their rows and lanes, and
   * take their tick marks with them, where labels blank for other
   * reasons (overlap, duplicates, rooms) keep theirs.
   */
  sized?: readonly AxisTick[];
  /**
   * Where its first label is written whole, which tick's it is and that
   * label as the others are written (`AxisPlan.lead`).
   */
  lead?: { at: number; text: string } | undefined;
}

/** A block's end at a point along an axis, in screen order: it reaches on from there ("start"), back ("end"), or both ways. */
type Align = "start" | "center" | "end";

/** A span along an axis, from its lower end to its higher. */
type Span = readonly [number, number];

/**
 * A value axis in a side's stack beside a plot: how far out from the plot
 * its line is, and the room its labels and its title (with the gap before
 * it) take past that.
 */
interface Slot {
  readonly axis: ListedAxis;
  offset: number;
  readonly labels: number;
  readonly title: number;
  /** How much of the room for its labels they leave empty, as a room's least does. */
  readonly spare: number;
}

/** How far a stack of `slots` reaches out from the plot. */
function reachOf(slots: readonly Slot[]): number {
  const last = slots.at(-1);
  return last ? last.offset + last.labels + last.title : 0;
}

/** The compiled axes of `listed`, planned and drawn with the chart's code `kit`. */
export function compiledAxes(
  kit: GuideKit,
  listed: readonly ListedAxis[],
  lined: ReadonlySet<string>,
  marks: ChartConfig["marks"],
): CompiledAxes {
  const elsewhere = listed.filter((axis) => !axis.home && axis.show);
  // The axes along y in their order outward from a plot's side: y's,
  // yRight's, those of `yAxes` in its order, then those of the chart's own
  // scales. Sides stack several where the chart has `yAxes`, or y's axis
  // moved beside yRight's.
  const rank = ({ scale, named }: ListedAxis) =>
    scale === "y"
      ? 0
      : scale === "yRight"
        ? 1
        : named !== undefined
          ? 2 + named
          : listed.length + 2;
  const vertical = listed.filter(({ across }) => !across).sort((a, b) => rank(a) - rank(b));
  const stacked =
    listed.some(({ named }) => named !== undefined) ||
    (listed.some(({ scale, home, side }) => scale === "y" && !home && side === "right") &&
      listed.some(({ scale, home }) => scale === "yRight" && home));
  // The value axes of `yAxes`, in the order they give way where the plots
  // would be too narrow.
  const giving = vertical.filter(({ named }) => named !== undefined).reverse();
  // The value axes of `yAxes` too wide for the chart, which the last
  // scene laid out without (see `beside`).
  const yielded = new Set<string>();
  /** Has category names give way as far as `crowded` says, to be measured anew. */
  const crowd = (crowded: 0 | 1 | 2) => {
    for (const axis of vertical) {
      axis.crowded = crowded;
      axis.grows = false;
    }
  };
  // What gives way next where the plots are still too narrow, as `beside` last found.
  let next: (() => void) | undefined;
  // What margins hold of what names and rooms took (see `CompiledAxes.beside`),
  // and when the rows of the marks' tables were last replaced as a whole.
  let level = 0;
  let replaced = "";
  /** Has margins hold nothing of names gone by. */
  const release = () => {
    level = 0;
  };
  /**
   * The axes along y panel `i` draws on `side`, inner first, measured:
   * those on their scale's default side the guides leave as they are as the
   * model keeps room for them (`AxesState.rooms`), the others as their
   * labels and titles take; their offsets are set by `stack`.
   */
  const measured = (state: AxesState, i: number, side: "left" | "right"): Slot[] => {
    const slots: Slot[] = [];
    for (const axis of vertical) {
      const room = axis.home && state.rooms![side === "left" ? 0 : 1];
      // Hidden axes elsewhere take no slot, as they draw nothing (see `elsewhere`).
      const draws = room ? room.labeled[i] : axis.show && drawsIn(axis, state, i);
      if (axis.side !== side || !draws) continue;
      const [labels, spare] =
        room && axis !== changed(axis.scale)
          ? [room.reach[i]!, 0]
          : labelsBreadth(kit, axis, state, i);
      const title = !room
        ? titleDepth(kit, axis, state, i)
        : state.cells && !room.titled.includes(i)
          ? 0
          : room.title;
      slots.push({ axis, offset: 0, labels, title, spare });
    }
    return slots;
  };
  /** `slots` but those yielded, each `GAP` past the one before. */
  const stack = (slots: readonly Slot[]): Slot[] => {
    const kept = slots.filter(({ axis }) => !yielded.has(axis.scale));
    let offset = 0;
    for (const slot of kept) {
      slot.offset = offset;
      offset += slot.labels + slot.title + GAP;
    }
    return kept;
  };
  /** Panel `i`'s stacks on the left and right of its plot. */
  const stacksOf = (state: AxesState, i: number) => ({
    left: stack(measured(state, i, "left")),
    right: stack(measured(state, i, "right")),
  });
  // A plain axis is the model's until its scale's labels are written in
  // lines (`lined`), which the model lays out on one; then it is laid out
  // here, as listed axes are, for the rest of the configuration's life.
  const changed = (scale: string) =>
    listed.find((axis) => axis.scale === scale && axis.home && (!axis.plain || lined.has(scale)));
  // Room above and below the plots is kept before x is planned, from a plan
  // over a column's share of the width. Where the panels' own plans need
  // more (turned labels choosing a steeper angle in narrower plots), the
  // room grows for scenes of this width, as margins do, and the model lays
  // the scene out again.
  // Room below may be less than none: an axis on the default side with no
  // labels outside the plot gives back what the model keeps for them. Each
  // panel's is kept apart, as a room of its own holds it to its bounds.
  let kept = { width: Number.NaN, top: [] as number[], bottom: [] as number[] };
  let reserved = { top: [] as number[], bottom: [] as number[] };
  /**
   * What each panel's x axes take below its plot, beyond what the model
   * keeps for them (`xRoom`), and above it, as their layers are placed
   * over `planOf`'s plans; and where a room of the panel's own holds them.
   */
  const depths = (
    state: AxesState,
    planOf: (axis: ListedAxis, i: number) => AxisPlan | undefined,
  ) => {
    const count = state.labeled.x.length;
    const below = Array<number>(count).fill(Number.NEGATIVE_INFINITY);
    const above = Array<number>(count).fill(0);
    const ownBelow = Array<boolean>(count).fill(false);
    const ownAbove = Array<boolean>(count).fill(false);
    // Whether the layers kept write labels: a room leaves rows out.
    const writing = Array<boolean>(count).fill(false);
    const home = changed("x");
    if (home)
      state.labeled.x.forEach((shows, i) => {
        if (!shows) return;
        const layers = placedLayers(kit, home, state, i, planOf(home, i));
        const extra = extraDepth(kit, home, state, layers);
        const room = roomIn(home, i);
        below[i] = room ? within(state.xRoom + extra, room) - state.xRoom : extra;
        ownBelow[i] = !!room;
        writing[i] = layers.some(({ layer }) => layer.labels);
      });
    for (const axis of elsewhere)
      if (axis.side === "top")
        for (let i = 0; i < count; i++)
          if (drawsIn(axis, state, i)) {
            const layers = placedLayers(kit, axis, state, i, planOf(axis, i));
            above[i] = Math.max(above[i]!, depthOf(kit, axis, state, i, layers));
            ownAbove[i] ||= !!roomIn(axis, i);
            writing[i] ||= layers.some(({ layer }) => layer.labels);
          }
    return { below, above, ownBelow, ownAbove, writing };
  };
  // How far each panel's y labels reach is found before y is planned, from
  // a line of each layer's labels; where the labels planned reach further
  // (several lines), it grows for scenes of this size, and the model lays
  // the scene out again.
  let reaching = { size: "", reach: [] as number[] };
  let reached: readonly number[] = [];
  /**
   * Calls `each` with each listed axis panel `index` draws (those on their
   * scale's default side, then those elsewhere) and its plan: as `drawn`,
   * or of a scale of the chart's `own`.
   */
  const placings = (
    state: AxesState,
    index: number,
    plot: Rect,
    drawn: DrawnAxes,
    own: OwnScales | undefined,
    each: (axis: ListedAxis, plan: AxisPlan | undefined) => void,
  ) => {
    for (const scale of ["x", "y", "yRight"] as const) {
      const axis = changed(scale);
      if (axis) each(axis, drawn.get(scale)?.plan);
    }
    for (const axis of elsewhere) {
      if (yielded.has(axis.scale)) continue;
      const plan =
        drawn.get(axis.scale)?.plan ??
        own?.plan(
          axis.scale,
          index,
          axis.across ? plot.width : plot.height,
          axis.across,
          axis.across ? plot.x : plot.y,
        );
      if (plan && drawsIn(axis, state, index)) each(axis, plan);
    }
  };
  /**
   * Panel `index`'s axes (see `CompiledAxes.panel`), leaving out rows of
   * labels from `cuts` on, and end labels where they cross the panel's edges.
   */
  const panelAxes = (
    axes: readonly AxisGuide[],
    state: AxesState,
    index: number,
    plot: Rect,
    drawn: DrawnAxes,
    own: OwnScales | undefined,
    cuts?: ReadonlyMap<ListedAxis, number>,
  ): AxisGuide[] => {
    const edges = edgesOf(state, index, plot);
    // Where each axis along y stands in its side's stack.
    const stacks = stacked ? stacksOf(state, index) : undefined;
    const slotOf = (axis: ListedAxis) =>
      stacks?.[axis.side as "left" | "right"]?.find((slot) => slot.axis === axis);
    const out = axes.map((guide) => {
      // The model's y axes move out where others stand nearer their plot,
      // their titles past their labels where others stand past them.
      const home = stacks && vertical.find((axis) => axis.scale === guide.scale && axis.home);
      const slot =
        home && stacks[home.side as "left" | "right"].length > 1 ? slotOf(home) : undefined;
      const axis = changed(guide.scale) ?? (slot && home);
      const plan = axis && drawn.get(axis.scale)?.plan;
      return axis
        ? rebuild(
            kit,
            slot ? movedOut(guide, slot) : guide,
            axis,
            placedLayers(kit, axis, state, index, plan, { cut: cuts?.get(axis), edges }),
            state,
            index,
            plan?.scale.categories,
          )
        : guide;
    });
    placings(state, index, plot, drawn, own, (axis, plan) => {
      if (axis.home) return;
      out.push(
        beyond(
          kit,
          axis,
          placedLayers(kit, axis, state, index, plan, { cut: cuts?.get(axis), edges }),
          state,
          index,
          plot,
          plan!.scale.categories,
          slotOf(axis),
        ),
      );
    });
    return out;
  };
  return {
    across(state) {
      if (kept.width !== state.width) kept = { width: state.width, top: [], bottom: [] };
      const home = changed("x");
      const over = state.labeled.x.map(() => false);
      for (const axis of elsewhere) {
        if (axis.side !== "top") continue;
        if (state.headers)
          throw new Error(
            `${axis.path}.place.side: an x axis above the plots needs panels without titles or headers; place it on the "bottom"`,
          );
        const rowCount = Math.ceil(state.labeled.x.length / state.columns);
        if (!state.cells && rowCount > 1 && !axis.columns && axis.repeat !== "all")
          throw new Error(
            `${axis.path}.place.side: an x axis above the plots stands over each column's first panel, so the panels of a column must share ${axis.scale}; give ${axis.scale} scope "column" or "chart", ${builtIn(axis.scale) ? 'repeat "all" for one above every panel, or keep the axis at the bottom' : 'or repeat "all" for one above every panel'}`,
          );
        for (let i = 0; i < over.length; i++) if (drawsIn(axis, state, i)) over[i] = true;
      }
      const taken = depths(state, (axis, i) => provisional(state, axis, i));
      // Panels writing x labels, in the rows their rooms keep.
      const labels = state.labeled.x.map((shows, i) => (shows && !home) || taken.writing[i]!);
      const below = settled(taken.below, taken.ownBelow, kept.bottom);
      const above = settled(taken.above, taken.ownAbove, kept.top);
      reserved = { top: above.each, bottom: below.each };
      const size = `${state.width}x${state.height}`;
      if (reaching.size !== size) reaching = { size, reach: [] };
      const line = over.map((_, i) => {
        let most = 0;
        const of = (label: TextPaint, align?: Align) => {
          most = Math.max(most, blockReach(kit, label, "", align));
        };
        const layers = (axis: ListedAxis) => {
          for (const placed of placedLayers(kit, axis, state, i, undefined))
            if (placed.layer.labels) of(placed.label, placed.align);
        };
        for (const scale of ["y", "yRight"] as const) {
          if (!state.labeled[scale][i]) continue;
          const home = changed(scale);
          if (home) layers(home);
          else of(state.styles.axisText("tickLabel", scale, i));
        }
        for (const axis of elsewhere) if (!axis.across && drawsIn(axis, state, i)) layers(axis);
        return most;
      });
      const reach = line.map((most, i) => Math.max(most, reaching.reach[i] ?? 0));
      reached = reach;
      return {
        top: above.most,
        bottom: below.most,
        tops: above.each,
        bottoms: below.each,
        over,
        labels,
        reach,
        line,
      };
    },
    labelsMeet(scale, panels, state, plotAt) {
      // The axis drawing the scale's plan, on its default side or moved off it.
      const axis = listed.find((one) => one.scale === scale && one.layers[0]!.planned);
      if (!axis || (axis.home && !changed(scale))) return undefined;
      // Each panel's labels in its paint; along y, moved inside the chart (or
      // its inset's box) where its plot stands. The model plans x along the
      // plot, before it stands in the chart: rows past the first, which stay
      // inside the chart, are judged at their ticks.
      const paints: TextPaint[] = [];
      const seen = new Set<string>();
      const tests: (LabelsMeet | undefined)[] = [];
      for (const i of panels)
        if (axis.home ? state.labeled[scale as ScaleName][i] : drawsIn(axis, state, i)) {
          const paint = baseLabel(kit, axis, state.styles, i);
          if (!paints.includes(paint)) paints.push(paint);
          const at = plotAt?.(i) ?? 0;
          const within = plotAt && (state.cells?.within(i) ?? [0, state.height]);
          const key = `${paints.indexOf(paint)} ${at} ${within}`;
          if (seen.has(key)) continue;
          seen.add(key);
          tests.push(meetsAs(kit, axis, axis.layers[0]!, paint, state.measure, { at, within }));
        }
      if (!tests[0]) return false;
      return (a, b) => tests.some((meets) => meets!(a, b));
    },
    tickLabels(scale, i, styles) {
      const home = changed(scale);
      if (!home) return undefined;
      const base = baseLabel(kit, home, styles, i);
      return home.layers
        .filter((layer) => layer.labels)
        .map((layer) =>
          restyle(kit, styles.read, base, layer.style?.tickLabel, `${layer.path}.style.tickLabel`),
        );
    },
    omitted() {
      if (yielded.size === 0) return [];
      const names = vertical.flatMap(({ scale, named }) =>
        named !== undefined && yielded.has(scale) ? [scale] : [],
      );
      return [...new Set(names)];
    },
    movedY(state, value) {
      return elsewhere.some(
        (axis) =>
          axis.scale === "y" && state.drawsY.some((_, i) => value(i) && drawsIn(axis, state, i)),
      );
    },
    // What each panel's axes along y take beyond the room the model keeps for
    // y's and yRight's labels and titles, stacked where there are several.
    beside(state, held, fresh) {
      const { columns } = state;
      if (fresh) {
        crowd(0);
        // Rows appended leave the room of names gone by, as streams may bring
        // more like them; a table's rows replaced take it with them.
        const last = replaced;
        replaced = String(marks.map((mark) => (mark as Mark).table?.replacedVersion));
        if (replaced !== last) release();
      }
      if (held) {
        // The last placement may have been rejected by an alignment group.
        yielded.clear();
        for (const name of held) yielded.add(name);
      } else next!();
      // Axes on the right stand beside each row's last panel; a value axis
      // of `yAxes` stands beside the panels the model says label it.
      for (const axis of elsewhere)
        if (
          axis.side === "right" &&
          axis.named === undefined &&
          !state.cells &&
          columns > 1 &&
          !axis.rows &&
          axis.repeat !== "all"
        )
          throw new Error(
            `${axis.path}.place.side: a y axis on the right stands beside each row's last panel, so the panels of a row must share ${axis.scale}; give ${axis.scale} scope "row" or "chart", ${builtIn(axis.scale) ? 'repeat "all" for one beside every panel, or keep the axis on the left' : 'or repeat "all" for one beside every panel'}`,
          );
      const sides = state.drawsY.map((_, i) => [
        measured(state, i, "left"),
        measured(state, i, "right"),
      ]);
      const crowded = vertical[0]?.crowded ?? 0;
      // What the model keeps beside panel `i` on side `s`: y's labels and title on the left, yRight's on the right.
      const counted = (s: number, i: number) => {
        const room = state.rooms![s]!;
        if (!room.labeled[i]) return 0;
        return room.reach[i]! + (state.cells && !room.titled.includes(i) ? 0 : room.title);
      };
      const reach = [0, 0];
      const own: number[][] = [[], []];
      const drawn: boolean[][] = [[], []];
      // The most a panel beside another takes of the gap between them, and
      // the whitespace past that.
      const between: [number, number] = [0, 0];
      const space: [number, number] = [0, 0];
      // Whether names may be cut as the model cuts them: in subplots, or
      // where an axis there has a room with a least, which may ask more
      // than its labels need.
      let roomy = !!state.cells;
      sides.forEach((both, i) => {
        both.forEach((all, s) => {
          const kept = stack(all);
          const last = kept.at(-1);
          // Past y's labels moved to the right, whitespace as the default axes keep.
          const past =
            !last || last.axis.home || last.axis.named !== undefined
              ? 0
              : pastLabels(last.axis, last.labels);
          const reached = reachOf(kept) + (stacked ? 0 : past);
          reach[s] = Math.max(reach[s]!, reached);
          own[s]![i] = reached - counted(s, i);
          drawn[s]![i] = kept.some(({ axis }) => !axis.home);
          if (!last || (s ? lastInRow(state, i) : i % columns === 0)) return;
          // The title of one on its scale's default side is at the chart's
          // edge, but beside its labels in the panel that draws it where it
          // moves out past others (`movedOut`).
          const moved = kept.length > 1 && state.rooms![s]!.titled.includes(i);
          const beyond = last.axis.home && !moved ? 0 : last.title;
          roomy ||= !!roomIn(last.axis, i)?.min;
          // Labels alone may do without the rest of their room.
          const takes = last.offset + last.labels + (beyond || (crowded > 1 ? -last.spare : 0));
          between[s] = Math.max(between[s]!, takes);
          // Labels on the left stand off the plot before them.
          space[s] = Math.max(space[s]!, !s && takes > 0 && kept[0]!.axis.home ? 8 : past);
        });
      });
      const [y, yRight] = state.rooms!;
      const slots = sides.flat(2);
      const yields = giving.find(
        (axis) => !yielded.has(axis.scale) && slots.some((slot) => slot.axis === axis),
      );
      const grown = vertical.some(({ grows }) => grows);
      level = grown ? 2 : crowded ? 1 : level;
      next = grown
        ? () => crowd(1)
        : crowded < 2 && roomy
          ? () => crowd(2)
          : yields
            ? () => yielded.add(yields.scale)
            : level > 1
              ? release
              : undefined;
      return {
        left: reach[0]! - (y.room + (y.room && y.title)),
        right: reach[1]! - (yRight.room + yRight.title),
        between,
        space,
        lefts: own[0]!,
        rights: own[1]!,
        before: drawn[0]!,
        after: drawn[1]!,
        level,
        gives: !!next,
      };
    },
    ends(plan, state, i) {
      const { measure } = state;
      let lo = Infinity;
      let hi = -Infinity;
      // As painted, outlines and halos too.
      const add = (tick: AxisTick, paint: TextPaint, angle: number, run: Run, align?: Align) => {
        if (!tick.label) return;
        const [from, to] = painted(kit, tick, paint, angle, run, measure, align);
        lo = Math.min(lo, from);
        hi = Math.max(hi, to);
      };
      // Layers without labels have their ticks' labels planned, not
      // written; those whose ends are "hide" ask for no room.
      const addAll = (axis: ListedAxis, placed: readonly Placed[]) => {
        for (const { layer, ticks, label, angle, align } of placed)
          if (layer.labels && layer.labels.ends !== "hide")
            for (const tick of ticks) add(tick, label, angle, runOf(axis, layer), align);
      };
      const home = changed("x");
      if (state.labeled.x[i]) {
        if (home) addAll(home, placedLayers(kit, home, state, i, plan));
        else {
          // The default axis' labels, centered on their ticks.
          const paint = state.styles.axisText("tickLabel", "x", i);
          plan.ticks.forEach((t, k) => {
            add(
              { position: plan.scale.map(t), value: t, label: plan.labels[k] ?? "" },
              paint,
              plan.angle ?? 0,
              "below",
            );
          });
        }
      }
      for (const axis of elsewhere)
        if (axis.side === "top" && drawsIn(axis, state, i))
          addAll(axis, placedLayers(kit, axis, state, i, over(state, axis, i, plan)));
      return lo > hi ? undefined : [lo, hi];
    },
    names(state, i) {
      const axis = listed.find((one) => one.scale === "x" && one.layers[0]!.planned);
      if (!axis || (axis.home && !changed("x"))) return undefined;
      const { labels } = axis.layers[0]!;
      if (!labels || !(axis.home ? state.labeled.x[i] : axis.show && drawsIn(axis, state, i)))
        return false;
      const paint = baseLabel(kit, axis, state.styles, i);
      const gap = axis.home ? state.xGap(i) : kit.tickLabelGap(paint.size);
      const most = roomIn(axis, i)?.max ?? Number.POSITIVE_INFINITY;
      return {
        paint,
        most: laidOwn(labels) ? 0 : most - firstRow(labels, gap, axis.layers) - past(kit, paint),
        above: axis.above,
      };
    },
    fits(state, planOf) {
      const taken = depths(state, (axis, i) => over(state, axis, i, planOf(i)));
      // The y labels as planned, every line of them: how far each block
      // reaches from its tick, and its room to the plot's end it reaches toward.
      const blocks = state.labeled.x.map((_, i) => {
        const out: LabelReach[] = [];
        const add = (axis: ListedAxis, plan: AxisPlan | undefined) => {
          if (!plan) return;
          const [lo, hi] = [...plan.scale.range].sort((a, b) => a - b);
          for (const { layer, ticks, label, align } of placedLayers(kit, axis, state, i, plan))
            if (layer.labels)
              for (const { label: text, position } of ticks) {
                if (!text) continue;
                const room =
                  align === "start"
                    ? hi! - position
                    : align === "end"
                      ? position - lo!
                      : Math.min(hi! - position, position - lo!);
                out.push({
                  reach: blockReach(kit, label, text, align),
                  room,
                  share: room / (hi! - lo! || 1),
                });
              }
        };
        for (const scale of ["y", "yRight"] as const) {
          const home = changed(scale);
          if (home && state.labeled[scale][i]) add(home, state.plan(scale, i, 0));
        }
        for (const axis of elsewhere)
          if (!axis.across && drawsIn(axis, state, i)) add(axis, state.plan(axis.scale, i, 0));
        return out;
      });
      // Where a label reaches past the reach given, the scene is laid out
      // again with what every panel's labels need then. Rows give up at
      // most twice the reach added for each row past the first (weights
      // may put all of it on one).
      const reaches = blocks.every((list, i) =>
        list.every(({ reach, room }) => reach - room <= (reached[i] ?? 0) + 0.5),
      );
      if (!reaches) {
        const shrink = 2 * (Math.ceil(blocks.length / state.columns) - 1);
        blocks.forEach((list, i) => {
          const given = reached[i] ?? 0;
          const need = reachKept(list, given, shrink);
          if (need > given + 0.5) reaching.reach[i] = Math.max(reaching.reach[i] ?? 0, need);
        });
      }
      const deeper = (depths: readonly number[], given: readonly number[]) =>
        depths.some((depth, i) => depth > (given[i] ?? 0) + 0.5);
      if (reaches && !deeper(taken.above, reserved.top) && !deeper(taken.below, reserved.bottom))
        return true;
      const grown = (depths: readonly number[], before: readonly number[]) =>
        depths.map((depth, i) => Math.max(before[i] ?? Number.NEGATIVE_INFINITY, Math.ceil(depth)));
      kept = {
        width: kept.width,
        top: grown(taken.above, kept.top),
        bottom: grown(taken.below, kept.bottom),
      };
      return false;
    },
    panel: panelAxes,
    moving(axes, state, index, plot, drawn, own) {
      // The rows of labels the scene's rooms leave out stay out in frames
      // between, where labels of values between may be shorter: found
      // when a transition first asks for a frame.
      let cuts: Map<ListedAxis, number> | undefined;
      const cutsOf = () => {
        const found = new Map<ListedAxis, number>();
        placings(state, index, plot, drawn, own, (axis, plan) => {
          if (!axis.across || !roomIn(axis, index)) return;
          const cut = cutRow(axis, placedLayers(kit, axis, state, index, plan));
          if (cut !== undefined) found.set(axis, cut);
        });
        return found;
      };
      return {
        defaults: axes,
        at: (defaults, frame) => {
          cuts ??= cutsOf();
          return panelAxes(
            defaults,
            {
              ...state,
              plan: (scale, k, pixels, start) =>
                (k === index && scale !== "x" ? frame.get(scale)?.plan : undefined) ??
                state.plan(scale, k, pixels, start),
            },
            index,
            plot,
            frame,
            own,
            cuts,
          );
        },
      };
    },
  };
}

/**
 * Whether panel `i` draws `axis`, an axis elsewhere: an x axis above each
 * panel of the first row, a y axis beside the last panel of each row that
 * draws along y (in a layout of cells, the outer panels of those sharing
 * the instance of the axis' scale), or with `repeat` "all" every panel;
 * unless the panel's own settings hide the scale's axis.
 */
function drawsIn(axis: ListedAxis, state: AxesState, i: number): boolean {
  if (axis.off?.[i] || (axis.scale === "y" && state.omitLeft?.(i))) return false;
  // The model says which panels label a value axis of `yAxes`.
  if (axis.named !== undefined)
    return !!state.named?.find((side) => side.axis === axis.scale)?.labeled[i];
  const { cells } = state;
  const all = axis.repeat === "all";
  return axis.side === "top"
    ? cells
      ? cells.top(i, axis)
      : i < state.labeled.x.length && (all || i < state.columns)
    : !!state.drawsY[i] && (cells ? cells.last(i, axis) : all || lastInRow(state, i));
}

/**
 * Each panel's depth of axes, at least what earlier scenes kept for it
 * (`floor`): its own where a room holds it (`own`), else the most any
 * panel without a room takes, which they all keep; and the most of all.
 * Depths of panels drawing none (less than any) are none.
 */
function settled(
  depths: readonly number[],
  own: readonly boolean[],
  floor: readonly number[],
): { most: number; each: number[] } {
  const each = depths.map((depth, i) => Math.max(depth, floor[i] ?? Number.NEGATIVE_INFINITY));
  const free = mostOf(each.filter((_, i) => !own[i]));
  const none = (depth: number) => (Number.isFinite(depth) ? depth : 0);
  return { most: none(mostOf(each)), each: each.map((depth, i) => none(own[i] ? depth : free)) };
}

/** The most of `values`, less than any where there are none. */
function mostOf(values: readonly number[]): number {
  return Math.max(Number.NEGATIVE_INFINITY, ...values);
}

/** A y label's block: how far it reaches from its tick, its room to the plot's end it reaches toward, and that room as a share of the plot's length. */
interface LabelReach {
  reach: number;
  room: number;
  share: number;
}

/**
 * The least reach past a plot's ends that keeps `blocks` within it once
 * the scene is laid out with it: the plots then give up at most `shrink`
 * px of length for each px of reach past `given`, each block's room its
 * share of that. A block whose room would shrink as fast as the reach grows
 * takes its whole reach where it would reach past the rest's.
 */
function reachKept(blocks: readonly LabelReach[], given: number, shrink: number): number {
  let kept = given;
  const fast: LabelReach[] = [];
  for (const block of blocks) {
    const { reach, room, share } = block;
    // The least r with reach - (room - share * shrink * (r - given)) <= r.
    if (share * shrink < 1)
      kept = Math.max(
        kept,
        Math.min(reach, (reach - room - share * shrink * given) / (1 - share * shrink)),
      );
    else fast.push(block);
  }
  for (let grown = true; grown; ) {
    grown = false;
    for (const { reach, room, share } of fast)
      if (reach > kept && reach - room + share * shrink * (kept - given) > kept + 0.5) {
        kept = reach;
        grown = true;
      }
  }
  return kept;
}

/**
 * How far a block of `text` (a line where none is given) in `paint`
 * reaches up or down past its tick: half its box, or its lines (the last
 * as tall as its size), all of it where its end is at the tick (`align`),
 * and its box's outline or a halo past the box's top and bottom padding
 * (as `labelReach` in model/panel-layout.ts for a centered line).
 */
function blockReach(kit: GuideKit, paint: TextPaint, text: string, align?: Align): number {
  const lines = text.split("\n").length;
  const height = paint.background
    ? kit.textHeight(paint, text)
    : (lines - 1) * paint.lineHeight + paint.size;
  return Math.ceil((align === "start" || align === "end" ? height : height / 2) + past(kit, paint));
}

/** Whether panel `i` is the last of its row, where y axes on the right go. */
function lastInRow(state: AxesState, i: number): boolean {
  return i % state.columns === state.columns - 1 || i === state.drawsY.length - 1;
}

/**
 * Pixels from the axis line to a layer's first row of labels: past the
 * ticks on their side by their `gap`; without one, as default axes place
 * labels outside on x and y alike (`gap` from the line, and past outward
 * ticks longer than the default x axes'), or inside, a few pixels past the
 * ticks.
 */
function firstRow(labels: TickLabelsSpec, gap: number, layers: readonly Layer[]): number {
  if (labels.inside) return tickReach(layers, "in") + (labels.gap ?? INSIDE_GAP);
  const reach = outward(layers);
  if (labels.gap !== undefined) return reach + labels.gap;
  return gap + Math.max(0, reach - TICK);
}

/** How far tick marks reach out from the axis line. */
export function outward(layers: readonly Layer[]): number {
  return tickReach(layers, "out");
}

/** How far tick marks reach from the axis line, into the plot or out from it. */
function tickReach(layers: readonly Layer[], way: "in" | "out"): number {
  let reach = 0;
  for (const { tick } of layers)
    if (tick && (tick.direction === way || tick.direction === "cross"))
      reach = Math.max(reach, tick.direction === way ? tick.length : tick.length / 2);
  return reach;
}

/**
 * Pixels from the axis line to `labels`' row: past its first row (see
 * `firstRow`) and the rows before it, as deep as `rows` says.
 */
function rowStart(
  labels: TickLabelsSpec & { row: number },
  gap: number,
  layers: readonly Layer[],
  rows: readonly (number | undefined)[],
): number {
  let away = firstRow(labels, gap, layers);
  for (let row = 0; row < labels.row; row++) away += (rows[row] ?? 0) + ROW_GAP;
  return away;
}

/**
 * The plan of `axis`, above or below panel `i`, over the pixels x's `plan`
 * spans there: x's own, or its scale's (a scale of the chart's own).
 */
function over(state: AxesState, axis: ListedAxis, i: number, plan: AxisPlan): AxisPlan | undefined {
  if (axis.scale === "x") return plan;
  const [a, b] = plan.scale.range;
  return state.plan(axis.scale, i, Math.abs(b - a), Math.min(a, b));
}

/** The x plan an axis' room is measured with before x is planned: over a column's share of the width. */
function provisional(state: AxesState, axis: ListedAxis, i: number): AxisPlan | undefined {
  return state.plan(axis.scale, i, state.cells?.width(i) ?? state.width / state.columns);
}

/**
 * Panel `i`'s layers of `axis` over `plan`: each one's ticks and labels, as
 * its overlap policy keeps them; with `edges`, the labels of layers whose
 * `ends` are "hide" left out where they cross them along x, or along y the
 * span they are kept inside, at their ticks, as painted. They are left out
 * once rooms, overlaps, and priorities have placed every label, so that
 * `ends` changes none of those. `cut` is the first row of labels to leave
 * out whatever fits; `whole` leaves labels as they are before the axis'
 * room shortens them.
 */
function placedLayers(
  kit: GuideKit,
  axis: ListedAxis,
  state: AxesState,
  i: number,
  plan: AxisPlan | undefined,
  { cut, edges, whole }: { cut?: number | undefined; edges?: Span; whole?: boolean } = {},
): Placed[] {
  const { styles } = state;
  const base = {
    label: baseLabel(kit, axis, styles, i),
    tick: restroke(
      kit,
      styles.read,
      styles.axisStroke("tick", axis.scale, i),
      axis.style?.tick,
      `${axis.path}.style.tick`,
    ),
  };
  const span = state.cells?.within(i) ?? [0, state.height];
  // A panel's own room, and below the plots, the gap the model draws labels at.
  const room = roomIn(axis, i);
  const gap = axis.home && axis.across ? state.xGap(i) : undefined;
  // Names in smaller print than the model's are no longer than in its own.
  const share =
    plan?.most &&
    plan.most * Math.min(1, base.label.size / styles.axisText("tickLabel", axis.scale, i).size);
  const names = share ? namesFit(kit, axis, room, base.label, share) : undefined;
  const grows = names?.grows;
  const placed = layered(
    kit,
    { ...axis, room: whole ? undefined : room, cut, names: grows ? undefined : names },
    base,
    styles.read,
    state.measure,
    plan,
    span,
    gap,
    state.width,
  );
  if (grows)
    axis.grows ||= placed[0]!.ticks.some(
      ({ label }) => state.measure(label, placed[0]!.label.css) > names!.most,
    );
  // Along y, labels stay in the span they are kept inside.
  const [lo, hi] = edges && axis.across ? edges : span;
  for (const p of placed)
    if (edges && p.layer.labels && p.layer.labels.ends === "hide") {
      const run = runOf(axis, p.layer);
      const inside = (tick: AxisTick) => {
        const [from, to] = painted(kit, tick, p.label, p.angle, run, state.measure, p.align);
        return from >= lo - 0.5 && to <= hi + 0.5;
      };
      // A first label written whole that crosses them is written as the
      // others are, where that stays inside.
      const { lead } = p;
      p.sized = p.ticks;
      p.ticks = p.ticks.map((tick, k) => {
        if (inside(tick)) return tick;
        const plain = k === lead?.at && { ...tick, label: lead.text };
        return plain && inside(plain) ? plain : { ...tick, label: "" };
      });
    }
  return placed;
}

/** Whether an x axis' `labels` say how they lie; category names otherwise lie as the model arranges them. */
function laidOwn(labels: TickLabelsSpec): boolean {
  return !!labels.inside || labels.rotation !== undefined || labels.overlap !== undefined;
}

/** How category names are shortened: to `most` pixels, whole or line by line as a room shortens labels (`fitLines`). */
interface NamesFit {
  readonly most: number;
  readonly lines: boolean;
  /** Whether they are whole instead, as the room lets them grow past `most`. */
  readonly grows?: boolean;
}

/**
 * How category names are shortened: along x, line by line to a `share` of
 * the plot's width; along y, in `room`, their text in `label`, to a share of
 * the chart's, which spares the plot, or all of a wider room the axis takes
 * anyway (its least), unless they give way there (`ListedAxis.crowded`).
 * Where they may grow past that to the room's most, they are only as short
 * as it makes them (`grows`); inside the plot, where they take no room, they
 * are whole with an overlap policy given.
 */
function namesFit(
  kit: GuideKit,
  axis: ListedAxis,
  room: Bounds | undefined,
  label: TextPaint,
  share: number,
): NamesFit | undefined {
  const { labels } = axis.layers[0]!;
  if (axis.across) return labels && laidOwn(labels) ? undefined : { most: share, lines: true };
  const spared = { most: share, lines: false };
  if (!labels) return spared;
  if (labels.inside) return labels.overlap ? undefined : spared;
  if (!room) return spared;
  const around = aroundText(kit, axis.layers, labels, label, kit.tickLabelGap(label.size));
  const last = axis.crowded! > 1;
  const most = last ? share : Math.max(share, room.min - around);
  const grows = !axis.crowded && room.max < Infinity && room.max - around > most;
  return { most, lines: !last, grows };
}

/** Names as `namesOf` shortened them, by plan: a scene asks for each several times. */
const shortened = new WeakMap<AxisPlan, { of: string; names: string[]; middles: string[] }>();

/** The name of each of `plan`'s bands in font `css`, shortened as `fit` says, or in its `middle`. */
function namesOf(
  kit: GuideKit,
  plan: AxisPlan,
  fit: NamesFit | undefined,
  css: string,
  measure: MeasureText,
): (band: number, middle?: boolean) => string {
  const texts = plan.texts!;
  if (!fit) return (band) => texts[band]!;
  const { most, lines } = fit;
  const of = `${css} ${most} ${lines}`;
  let kept = shortened.get(plan);
  if (kept?.of !== of) {
    kept = { of, names: [], middles: [] };
    shortened.set(plan, kept);
  }
  const { names, middles } = kept;
  return (band, middle) => {
    const written = middle ? middles : names;
    written[band] ??= lines
      ? fitLines(kit, texts[band]!, most, measure, css, middle)
      : kit.fitText(texts[band]!, most, measure, css, false, middle);
    return written[band];
  };
}

/** `ticks` with their `at`-th label, written whole, written as `lead` (`AxisPlan.lead`). */
function unled(ticks: readonly AxisTick[], at: number, lead: string): AxisTick[] {
  return ticks.map((tick, k) => (k === at ? { ...tick, label: lead } : tick));
}

/**
 * The span along x panel `i`'s end labels stay inside (see
 * `AxisLabelsSpec.ends`): at the layout's sides, what padding and legends
 * keep beside the plots, labels standing under marks' labels' tracks
 * (`AxesState.head`); elsewhere, and in an inset, its `plot`'s sides.
 */
function edgesOf(state: AxesState, i: number, plot: Rect): Span {
  const { head, columns, cells } = state;
  const column = i % columns;
  const outer = (end: boolean) =>
    cells ? !cells.within(i) && cells.edge(i, end) : end ? column === columns - 1 : !column;
  const inset = (side: "left" | "right") =>
    head.outerInset[side === "left" ? 0 : 1] + (head.auto(side) ? 2 : 0);
  return [
    outer(false) ? inset("left") : plot.x,
    outer(true) ? state.width - inset("right") : plot.x + plot.width,
  ];
}

/** The first row of labels outside the plot that `placed`, `axis`' layers laid out, leaves out. */
function cutRow(axis: ListedAxis, placed: readonly Placed[]): number | undefined {
  let cut: number | undefined;
  for (const { layer } of placed) {
    const labels = axis.layers.find(({ id }) => id === layer.id)?.labels;
    if (labels && !labels.inside && !layer.labels) cut = Math.min(cut ?? labels.row, labels.row);
  }
  return cut;
}

/** How `axis` writes panel `i`'s tick labels, before its layers' own styles. */
function baseLabel(kit: GuideKit, axis: ListedAxis, styles: ChartStyles, i: number): TextPaint {
  return restyle(
    kit,
    styles.read,
    styles.axisText("tickLabel", axis.scale, i),
    axis.style?.tickLabel,
    `${axis.path}.style.tickLabel`,
  );
}

/**
 * The layers of an axis (or a colorbar's) over `plan`, their labels and
 * tick marks drawn with `base`'s paints under their own styles. Along x, a
 * room holds rows of labels outside the plot from the line outward: angles
 * needing more depth than a row has left are not tried, wrapped labels keep
 * the lines that fit, and rows that do not fit are left out whole.
 */
export function layered(
  kit: GuideKit,
  axis: {
    layers: readonly Layer[];
    scale: string;
    across: boolean;
    above: boolean;
    room?: Bounds | undefined;
    /** The first row of labels outside the plot to leave out, whatever fits. */
    cut?: number | undefined;
    /** How category names are shortened before its room shortens them, for an axis along y. */
    names?: NamesFit | undefined;
  },
  base: { label: TextPaint; tick: StrokePaint },
  read: Read,
  measure: MeasureText,
  plan: AxisPlan | undefined,
  /**
   * The span down labels along y stay inside (the chart, or an inset's
   * box); undefined to leave them at their ticks.
   */
  within: readonly [number, number] | undefined,
  /**
   * Along x, pixels from the line to the labels as they are drawn (the
   * model's, below the plots); by default the default axes', for their size.
   */
  labelGap?: number,
  /** The chart's width, which rows of x labels past the first stay inside (see `drawn`). */
  width?: number,
): Placed[] {
  // Labels stand off the line as default axes place them, by the gap for their size.
  const gap = kit.tickLabelGap(base.label.size);
  /** `layer` placed, its labels outside the plot within `room` px of where its row starts. */
  const place = (layer: Layer, room: number): Placed => {
    const run = runOf(axis, layer);
    const at = `${layer.path}.style`;
    const label = restyle(kit, read, base.label, layer.style?.tickLabel, `${at}.tickLabel`);
    const tick = restroke(kit, read, base.tick, layer.style?.tick, `${at}.tick`);
    let ticks: AxisTick[] = [];
    // The first label written whole, as the others are written, and its tick.
    let lead: string | undefined;
    let leadAt = -1;
    const labels = layer.labels;
    // Shortened to a y axis' room first: what is left out hides and
    // reaches nothing.
    const fit = labels ? roomFit(kit, axis, labels, label, gap, measure) : undefined;
    // A category axis' own layer labels its categories, on any side: names
    // along y at the bands that keep them apart where they are drawn, and
    // turned or kept-apart ones chosen among all.
    const categories = !!plan && !plan.context && layer.id === "major";
    // An x axis writes them as the model arranged them, unless its labels' settings say how they lie.
    const laid = !!labels && axis.across && laidOwn(labels);
    const arranged = categories && plan.angle !== undefined && !laid;
    const names = categories && !arranged && plan.texts;
    if (plan) {
      const own =
        layer.planned || categories
          ? plan
          : planLayer(
              kit,
              layer,
              axis,
              plan,
              meetsAs(kit, axis, layer, label, measure, {
                at: Math.min(...plan.scale.range),
                within,
                width,
              }),
            );
      if (names) {
        const written = namesOf(kit, plan, axis.names, label.css, measure);
        const nameOf = (band: number, middle?: boolean) => {
          const name = written(band, middle);
          return fit ? fit(name, middle) : name;
        };
        const all = labels && (labels.rotation !== undefined || labels.overlap !== undefined);
        const meet =
          all || (axis.across && !laid)
            ? undefined
            : meetsAs(kit, axis, layer, label, measure, {
                at: 0,
                within,
                height: kit.nameHeight,
              });
        // Each is written once, to find whether it meets another and as it is drawn.
        const tried: AxisTick[] = [];
        for (let every = all ? 1 : (plan.every ?? 1), met = true; met; every++) {
          ticks = [];
          met = false;
          // The last name written: blank ones draw nothing to meet.
          let last: AxisTick | undefined;
          for (let band = 0; band < names.length; band += every) {
            const tick = tried[band] ?? {
              position: plan.scale.map(band),
              value: band,
              label: nameOf(band),
            };
            tried[band] = tick;
            ticks.push(tick);
            if (tick.label) {
              met ||= !!last && !!meet?.(last, tick);
              last = tick;
            }
          }
        }
        const bands = ticks.map(({ value }) => value);
        const apart = kit.fitApart(
          bands.map((band) => names[band]!),
          (k, middle) => (middle ? nameOf(bands[k]!, true) : ticks[k]!.label),
        );
        ticks = ticks.map((tick, k) => ({ ...tick, label: apart[k]! }));
      } else
        ticks = own.ticks.map((value, k) => ({
          position: own.scale.map(value),
          value,
          label: own.labels[k] ?? "",
        }));
      if (own.lead !== undefined) {
        lead = own.lead;
        leadAt = ticks.findIndex((t) => t.label);
      }
    }
    let angle = 0;
    let lanes = 1;
    let lane: number[] = [];
    let labelAt: number[] | undefined;
    let align: Align | undefined;
    if (labels) {
      // A first label written whole that a room would shorten is written as
      // the others are.
      if (fit && lead !== undefined) {
        const whole = ticks[leadAt]!.label;
        if (fit(whole) !== whole) [ticks, lead] = [unled(ticks, leadAt, lead), undefined];
      }
      if (fit && !names) ticks = ticks.map((t) => ({ ...t, label: fit(t.label) }));
      // Flat labels stand at their ticks as their style aligns them: inside
      // the plot centered by default, outside it where the style says.
      const aligned = (axis.across ? label.align : label.verticalAlign) !== undefined;
      const flat = labels.inside || aligned ? alignAt(axis.across, label) : undefined;
      if (labels.overlap === "stagger") lanes = 2;
      // The depth the room leaves these labels as painted, past their boxes too.
      const depth = room - past(kit, label);
      /** Whether the room holds `row` turned `turn` degrees, as painted. */
      const holds = (row: AxisTick[]) => (turn: number) =>
        rowDepth(kit, { ticks: row, angle: turn, label, lanes }, measure) +
          past(kit, label, turn) <=
        room + 0.5;
      const fits = room < Number.POSITIVE_INFINITY ? holds(ticks) : undefined;
      let turned =
        arranged && plan.angle
          ? { angle: plan.angle, thin: false }
          : angleOf(kit, labels, ticks, label, measure, run, flat, fits);
      // A first label written whole whose row the room cannot hold is
      // written as the others are, where the row then fits.
      if (fits && lead !== undefined && !fits(turned.angle)) {
        const plain = unled(ticks, leadAt, lead);
        const again = angleOf(kit, labels, plain, label, measure, run, flat, holds(plain));
        if (holds(plain)(again.angle)) [ticks, turned, lead] = [plain, again, undefined];
      }
      angle = turned.angle;
      if (!angle) align = flat;
      // Labels the room keeps from turning further are kept apart as "hide"
      // keeps them.
      const overlap = labels.overlap ?? (turned.thin ? "hide" : "show");
      if (overlap === "wrap")
        ticks = wrapped(kit, ticks, label, measure, fits && linesWithin(kit, label, depth));
      // Labels along y stay inside the chart (an inset's box), where the
      // plot's ends leave no room for a layer's taller ones: they meet
      // where they are drawn.
      if (run === "along" && within !== undefined) {
        const [lo, hi] = within;
        labelAt = ticks.map(({ position, label: text }) => {
          if (!text) return position;
          const height = kit.textHeight(label, text);
          if (height > hi - lo + 0.5) {
            // Labels left out where they cross the span's ends stay at their ticks.
            if (labels.ends === "hide") return position;
            throw new kit.ChartError({
              code: "layout-failed",
              phase: "layout",
              path: layer.path,
              message: `${layer.path}: a label ${Math.ceil(height)} px tall does not fit the ${Math.floor(hi - lo)} px down it stays inside; make the chart or inset taller, or its labels smaller or of fewer lines`,
            });
          }
          return alongWithin(position, height, align, within);
        });
      }
      if (overlap === "hide" || overlap === "stagger") {
        const drawnAt = labelAt;
        const shown = drawnAt ? ticks.map((t, k) => ({ ...t, position: drawnAt[k]! })) : ticks;
        const result = kept(kit, shown, label, measure, angle, lanes, run, align);
        ticks = ticks.map((t, k) => ({ ...t, label: result.ticks[k]!.label }));
        lane = result.lane;
      }
    }
    return {
      layer,
      ticks,
      angle,
      lanes,
      lane,
      at: labelAt,
      align,
      label,
      tick,
      lead: lead === undefined ? undefined : { at: leadAt, text: lead },
    };
  };
  const room = axis.across ? axis.room : undefined;
  const from = labelGap ?? gap;
  const placed = room
    ? rowsWithin(kit, axis.layers, room.max, from, measure, place)
    : axis.layers.map((layer) => place(layer, Number.POSITIVE_INFINITY));
  const ranked = prioritized(kit, placed, measure, axis, gap);
  return room ? rowsKept(kit, ranked, room.max, from, measure, axis.cut) : ranked;
}

/**
 * `layers` placed by `place` in the order of their rows of labels outside
 * the plot, from the line outward: each given the pixels from where its
 * row starts, past the rows before it as placed, to `most` px from the line.
 */
function rowsWithin(
  kit: GuideKit,
  layers: readonly Layer[],
  most: number,
  gap: number,
  measure: MeasureText,
  place: (layer: Layer, room: number) => Placed,
): Placed[] {
  const out: Placed[] = [];
  const rows: number[] = [];
  const rowOf = ({ labels }: Layer) => (labels && !labels.inside ? labels.row : -1);
  const order = layers.map((_, k) => k).sort((a, b) => rowOf(layers[a]!) - rowOf(layers[b]!));
  for (const k of order) {
    const layer = layers[k]!;
    const row = rowOf(layer);
    if (row < 0) {
      out[k] = place(layer, Number.POSITIVE_INFINITY);
      continue;
    }
    const labels = layer.labels as Exclude<Layer["labels"], false>;
    const placed = place(layer, most - rowStart(labels, gap, layers, rows));
    out[k] = placed;
    rows[row] = Math.max(rows[row] ?? 0, rowDepth(kit, placed, measure));
  }
  return out;
}

/**
 * `placed` with its rows of labels outside the plot kept from the line
 * outward while they end, as painted, within `most` px of it: the first
 * row reaching past, and every row beyond it, are left out whole, every
 * layer and lane in them (their labels, not their tick marks). Labels
 * inside the plot stay.
 */
function rowsKept(
  kit: GuideKit,
  placed: readonly Placed[],
  most: number,
  gap: number,
  measure: MeasureText,
  from = Number.POSITIVE_INFINITY,
): Placed[] {
  const layers = placed.map(({ layer }) => layer);
  const rows = rowDepths(kit, placed, measure);
  let cut = from;
  for (const { layer, label, angle } of placed) {
    const { labels } = layer;
    if (!labels || labels.inside) continue;
    const end =
      rowStart(labels, gap, layers, rows) + (rows[labels.row] ?? 0) + past(kit, label, angle);
    if (end > most + 0.5) cut = Math.min(cut, labels.row);
  }
  if (cut === Number.POSITIVE_INFINITY) return placed as Placed[];
  return placed.map((one) => {
    const { labels } = one.layer;
    if (!labels || labels.inside || labels.row < cut) return one;
    return {
      ...one,
      layer: { ...one.layer, labels: false },
      ticks: one.ticks.map((tick) => ({ ...tick, label: "" })),
      lane: [],
    };
  });
}

/**
 * How many lines of wrapped labels in `paint` fit `depth` px, or all they
 * have where none fits (their row is then left out whole).
 */
function linesWithin(kit: GuideKit, paint: TextPaint, depth: number): number {
  const lines = Math.floor((depth - kit.textHeight(paint)) / paint.lineHeight) + 1;
  return lines >= 1 ? lines : Number.POSITIVE_INFINITY;
}

/**
 * How far what is painted of a label, turned `angle` degrees, reaches
 * past its box's top and bottom: its outline, which widens the box on
 * every side (its corners further when turned), or its halo, which
 * reaches as far every way past the text, less the box's padding as
 * turned.
 */
function past(kit: GuideKit, paint: TextPaint, angle = 0): number {
  const box = paint.background;
  const [top, right, bottom, left] = box ? paint.padding : [0, 0, 0, 0];
  const { cos, sin } = turned(angle);
  return Math.max(
    0,
    box?.stroke ? ((box.strokeWidth ?? 1) / 2) * (cos + sin) : 0,
    (kit.textHalo(paint, "")?.width ?? 0) / 2 -
      (Math.min(top, bottom) * cos + Math.min(left, right) * sin),
  );
}

/** How an axis' labels lie: side by side below or above the plots, or one above another along y. */
type Run = "below" | "above" | "along";

/** How `layer`'s labels lie on `axis`: those inside the plot on the line's other side. */
function runOf(axis: { across: boolean; above: boolean }, layer: Layer): Run {
  if (!axis.across) return "along";
  return axis.above !== (layer.labels ? !!layer.labels.inside : false) ? "above" : "below";
}

/**
 * Where flat labels stand at their ticks along the axis, in screen order:
 * as their style's `align` says along x, `verticalAlign` along y.
 */
function alignAt(across: boolean, paint: TextPaint): Align {
  if (across) return paint.align ?? "center";
  return paint.verticalAlign === "top"
    ? "start"
    : paint.verticalAlign === "bottom"
      ? "end"
      : "center";
}

/**
 * The layers with labels that overlap a label of a layer of higher
 * priority in their row left out, as a day's date at midnight in place of
 * the hour there: where they meet along the axis and off it (their gaps
 * past the ticks, `gap` by default, and their lanes).
 */
function prioritized(
  kit: GuideKit,
  layers: Placed[],
  measure: MeasureText,
  axis: { across: boolean; above: boolean },
  gap: number,
): Placed[] {
  const rank = (placed: Placed) => (placed.layer.labels ? (placed.layer.labels.priority ?? 0) : 0);
  const inside = ({ layer }: Placed) => (layer.labels ? !!layer.labels.inside : false);
  const all = layers.map(({ layer }) => layer);
  // Each label's box, as drawn: its extent along the axis, in its layer's
  // paint, turn, and alignment, and how far it stands off the line to how
  // far it reaches. Measured once a layer is compared.
  const boxes = new Map<Placed, ([number, number, number, number] | undefined)[]>();
  const boxesOf = (of: Placed) => {
    let found = boxes.get(of);
    if (found) return found;
    const run = runOf(axis, of.layer);
    const lane = laneDepth(kit, of, measure);
    const first = firstRow(of.layer.labels || {}, gap, all);
    found = of.ticks.map((tick, k) => {
      if (!tick.label) return undefined;
      const at = of.at ? { ...tick, position: of.at[k]! } : tick;
      const [lo, hi] = extent(at, of.label, of.angle, run, measure, of.align);
      const near = first + (of.lane[k] ?? 0) * (lane + ROW_GAP);
      const depth = axis.across
        ? labelDepth(kit, of, tick.label, measure)
        : kit.textWidth(tick.label, of.label, measure);
      return [lo, hi, near, near + depth];
    });
    boxes.set(of, found);
    return found;
  };
  return layers.map((placed) => {
    const { labels } = placed.layer;
    if (!labels) return placed;
    // Rows inside the plot and outside it are apart.
    const above = layers.filter(
      (other) =>
        other.layer.labels &&
        other.layer.labels.row === labels.row &&
        inside(other) === inside(placed) &&
        rank(other) > rank(placed),
    );
    if (above.length === 0) return placed;
    const own = boxesOf(placed);
    const ticks = placed.ticks.map((tick, k) => {
      const box = own[k];
      if (!box) return tick;
      const [lo, hi, near, far] = box;
      const meets = above.some((other) =>
        boxesOf(other).some(
          (kept) =>
            !!kept && lo < kept[1] + PAD && kept[0] < hi + PAD && near < kept[3] && kept[2] < far,
        ),
      );
      return meets ? { ...tick, label: "" } : tick;
    });
    return { ...placed, ticks };
  });
}

/**
 * Where a label reaches along its axis: its box's extent, as it turns from
 * its tick, or for flat labels inside the plot, as `align` puts it there.
 */
export function extent(
  tick: AxisTick,
  paint: TextPaint,
  angle: number,
  run: Run,
  measure: MeasureText,
  align?: Align,
): [number, number] {
  const { width, height } = boxOf(tick.label, paint, measure);
  const at = tick.position;
  if (align) {
    const size = run === "along" ? height : width;
    return align === "start"
      ? [at, at + size]
      : align === "end"
        ? [at - size, at]
        : [at - size / 2, at + size / 2];
  }
  if (run === "along") return [at - height / 2, at + height / 2];
  const { anchor, cos, sin } = turned(angle, run === "above");
  const along = width * cos;
  const across = (height / 2) * sin;
  const from = anchor === "middle" ? along / 2 : anchor === "end" ? along : 0;
  const to = anchor === "middle" ? along / 2 : anchor === "start" ? along : 0;
  return [at - from - across, at + to + across];
}

/**
 * Where a label paints along its axis: its box (see `extent`) and the box's
 * outline, and its glyphs (half a leading inside each line, so past a short
 * line) and their halo, less the padding on each end as the label turns.
 */
function painted(
  kit: GuideKit,
  tick: AxisTick,
  paint: TextPaint,
  angle: number,
  run: Run,
  measure: MeasureText,
  align?: Align,
): Span {
  const box = paint.background;
  const [top, right, bottom, left] = box ? paint.padding : [0, 0, 0, 0];
  // Along y a flat label stands as one turned a quarter back would along x;
  // turned clockwise, a box's left end is its start and its bottom.
  const { cos, sin } = turned(run === "along" ? -90 : angle);
  const over = (start: number, side: number) =>
    Math.max(
      box ? ((box.stroke ? (box.strokeWidth ?? 1) : 0) / 2) * (cos + sin) : -Infinity,
      (kit.textHalo(paint, "")?.width ?? 0) / 2 -
        start * cos -
        (side + (paint.lineHeight - paint.size) / 2) * sin,
    );
  const [from, to] = extent(tick, paint, angle, run, measure, align);
  return [from - over(left, angle > 0 ? bottom : top), to + over(right, angle > 0 ? top : bottom)];
}

/** A label's box: its lines of text and, with a background, the box's padding. */
function boxOf(
  label: string,
  paint: TextPaint,
  measure: MeasureText,
): { width: number; height: number } {
  const [top, right, bottom, left] = paint.background ? paint.padding : [0, 0, 0, 0];
  const lines = label.split("\n");
  return {
    width: Math.max(...lines.map((line) => measure(line, paint.css))) + left + right,
    height: lines.length * paint.lineHeight + top + bottom,
  };
}

/**
 * Where a label along y with its tick at `position` is drawn: its block,
 * `height` tall, aligned at the tick as `align` says, moved inside `[lo, hi]` where it
 * would cross either end; at its tick where it is taller than the span
 * (which `layered` refuses, or `ends: "hide"` leaves out).
 */
function alongWithin(
  position: number,
  height: number,
  align: Align | undefined,
  [lo, hi]: readonly [number, number],
): number {
  if (height > hi - lo + 0.5) return position;
  // From the tick to its block's middle.
  const middle = align === "start" ? height / 2 : align === "end" ? -height / 2 : 0;
  return Math.min(Math.max(position + middle, lo + height / 2), hi - height / 2) - middle;
}

/**
 * A layer's own plan over the scale of the axis' plan `plan`: about its own
 * count of ticks, or the axis'; automatic ticks fitting its labels as
 * `meets` says, not the axis' plan's, and as fine as its own ticks let
 * them go, or without any, its axis' (its first layer's), or the scale's.
 */
function planLayer(
  kit: GuideKit,
  layer: Layer,
  axis: { scale: string; layers: readonly Layer[] },
  plan: AxisPlan,
  meets: LabelsMeet | undefined,
): AxisPlan {
  const context = plan.context;
  if (!context || plan.within === undefined || plan.count === undefined)
    throw new Error(
      `${layer.path}: a category axis labels its categories in one layer; drop the ${axis.scale} axis' layers`,
    );
  const set = [layer, axis.layers[0]!].find((one) => one.ticks !== undefined);
  const finest = set ? finestOf(set.ticks, context.type, `${set.path}.ticks`) : context.finest;
  const planner = tickPlanner(
    kit,
    layer.ticks,
    layer.format,
    context,
    axis.scale,
    { ticks: `${layer.path}.ticks`, format: `${layer.path}.format` },
    layer.labels || {},
    finest,
  );
  const [from, to] = plan.scale.range as [number, number];
  const count = countOf(layer.ticks);
  const chosen = chosenTicks(layer.ticks);
  return kit.planAxis(
    { ...context, plan: planner, meets, finest, chosen },
    plan.scale.domain as [number, number],
    [from, to],
    count === undefined ? plan.count : kit.wholeCount(count, Math.abs(to - from)),
    plan.within,
  );
}

/**
 * How a label turned `angle` degrees clockwise is anchored at its tick on
 * an axis along x: running away from the plot, below it or (`above`) above.
 */
export function turned(
  angle: number,
  above = false,
): { anchor: TextItem["anchor"]; cos: number; sin: number } {
  const turn = (angle * Math.PI) / 180;
  const away = above ? -angle : angle;
  return {
    anchor: away > 0 ? "start" : away < 0 ? "end" : "middle",
    cos: Math.abs(Math.cos(turn)),
    sin: Math.abs(Math.sin(turn)),
  };
}

/**
 * The angle labels are drawn at: their rotation, or the first candidate at
 * which neighbors do not overlap. Where a room leaves too little depth for
 * some candidates (`fits`), they are not tried: with none of the others
 * keeping labels apart, the last of them, and the labels are to be kept
 * apart as "hide" keeps them (`thin`).
 */
function angleOf(
  kit: GuideKit,
  labels: TickLabelsSpec,
  ticks: readonly AxisTick[],
  paint: TextPaint,
  measure: MeasureText,
  run: Run,
  flat?: Align,
  fits?: (angle: number) => boolean,
): { angle: number; thin: boolean } {
  const rotation = labels.rotation;
  if (typeof rotation !== "object") return { angle: rotation ?? 0, thin: false };
  const candidates = fits ? rotation.candidates.filter(fits) : rotation.candidates;
  // With no candidate the room has depth for, flat labels thinned where
  // they fit, else the row is left out (see `rowsKept`).
  if (candidates.length === 0)
    return fits!(0)
      ? { angle: 0, thin: true }
      : { angle: rotation.candidates.at(-1)!, thin: false };
  // Neighbors are the labels drawn: blank ticks between them keep no room.
  const shown = ticks.filter((tick) => tick.label);
  for (const angle of candidates) {
    let fits = true;
    for (let k = 1; k < shown.length && fits; k++)
      fits = !overlaps(
        kit,
        shown[k - 1]!,
        shown[k]!,
        paint,
        measure,
        angle,
        run,
        angle ? undefined : flat,
      );
    if (fits) return { angle, thin: false };
  }
  return { angle: candidates.at(-1)!, thin: candidates.length < rotation.candidates.length };
}

/**
 * Whether two labels at the same angle overlap: on an axis along x, their
 * boxes compared along the labels' direction and across it; along y, their
 * lines one above the other.
 */
function overlaps(
  kit: GuideKit,
  first: AxisTick,
  second: AxisTick,
  paint: TextPaint,
  measure: MeasureText,
  angle: number,
  run: Run,
  align?: Align,
  height = kit.textHeight,
): boolean {
  if (!first.label || !second.label) return false;
  // In pixel order, `a` before `b`, as reversed axes have them otherwise.
  const [a, b] = first.position <= second.position ? [first, second] : [second, first];
  const d = b.position - a.position;
  // One above the other, blocks meet within half of each one's height, or
  // aligned at their ticks, all of the one's that reaches toward the other.
  if (run === "along") {
    const [above, below] = [height(paint, a.label), height(paint, b.label)];
    return d < (align === "start" ? above : align === "end" ? below : (above + below) / 2);
  }
  // Blocks aligned at their ticks meet where their extents do.
  if (align) {
    const [, end] = extent(a, paint, angle, run, measure, align);
    const [start] = extent(b, paint, angle, run, measure, align);
    return start < end + PAD;
  }
  // Labels in boxes take their padding too.
  const { width: wa, height: tall } = boxOf(a.label, paint, measure);
  const wb = boxOf(b.label, paint, measure);
  const { anchor, cos, sin } = turned(angle, run === "above");
  // As drawn, turned blocks of more lines stand farther off the line, their
  // middles half their height off it (see `drawn`); flat ones, which hang
  // from it, meet across it whatever their heights.
  const dy = ((run === "above" ? -1 : 1) * (wb.height - tall) * cos) / 2;
  const rise = Math.sign(angle) * sin;
  if (Math.abs(dy * cos - d * rise) >= (tall + wb.height) / 2) return false;
  const reach = anchor === "middle" ? (wa + wb.width) / 2 : anchor === "start" ? wa : wb.width;
  return d * cos + dy * rise < reach + PAD;
}

/**
 * Whether neighbouring labels of `layer` on `axis`, written in `paint`,
 * overlap as "show" draws them (aligned, turned, inside the plot; with the
 * plot's low end `at` in the chart, along y moved inside `within`, and in
 * rows past the first inside the chart's `width`; along y, those `ends`
 * leaves out at their ticks), judged as "hide" judges them, by widths no
 * narrower than their shapes; undefined where the layer writes no labels
 * or keeps them apart its own way, whose automatic ticks keep their count
 * (see `AxisContext.meets`).
 */
export function meetsAs(
  kit: GuideKit,
  axis: { across: boolean; above: boolean },
  layer: Layer,
  paint: TextPaint,
  measure: MeasureText,
  place?: {
    at: number;
    within?: readonly [number, number] | undefined;
    width?: number | undefined;
    /** How tall labels along y count as: names, as near as they stand. */
    height?: GuideKit["textHeight"];
  },
): LabelsMeet | undefined {
  const labels = layer.labels;
  if (!labels || (labels.overlap ?? "show") !== "show" || typeof labels.rotation === "object")
    return undefined;
  const angle = labels.rotation ?? 0;
  const run = runOf(axis, layer);
  const aligned = (axis.across ? paint.align : paint.verticalAlign) !== undefined;
  const flat = !angle && (labels.inside || aligned) ? alignAt(axis.across, paint) : undefined;
  const shaped = kit.shapedMeasure(measure);
  // Where each label is drawn in the chart, as `layered` and `drawn` place
  // them: along y moved inside the span, those `ends` leaves out (their ink
  // crossing it at their ticks) kept at their ticks, so that they still part
  // the labels either side of them (judged, though not drawn, they can only
  // coarsen the interval); in rows past the first, moved inside the chart.
  const { within, width } = place ?? {};
  const moved =
    run === "along"
      ? within &&
        ((t: AxisTick): AxisTick => {
          if (labels.ends === "hide") {
            const [from, to] = painted(kit, t, paint, angle, run, measure, flat);
            if (from < within[0] - 0.5 || to > within[1] + 0.5) return t;
          }
          const height = kit.textHeight(paint, t.label);
          return { ...t, position: alongWithin(t.position, height, flat, within) };
        })
      : !angle && !flat && labels.row > 0 && width !== undefined
        ? (t: AxisTick): AxisTick => ({
            ...t,
            position: inside(t.position, t.label, paint, measure, labels.row, width),
          })
        : undefined;
  const drawnAt = (t: AxisTick) => (moved ? moved({ ...t, position: t.position + place!.at }) : t);
  return (a, b) =>
    overlaps(kit, drawnAt(a), drawnAt(b), paint, shaped, angle, run, flat, place?.height);
}

/**
 * Labels as "hide" and "stagger" keep them: every n-th label (blank ticks
 * not counted), for the least n at which those kept, on `lanes` lanes
 * taken in turn, no longer overlap; and the lane of each tick's label.
 */
function kept(
  kit: GuideKit,
  ticks: AxisTick[],
  paint: TextPaint,
  measure: MeasureText,
  angle: number,
  lanes: number,
  run: Run,
  align?: Align,
): { ticks: AxisTick[]; lane: number[] } {
  const labelled = ticks.filter((tick) => tick.label);
  for (let every = 1; every <= labelled.length; every++) {
    const shown = labelled.filter((_, k) => k % every === 0);
    let fits = true;
    for (let k = lanes; k < shown.length && fits; k++)
      fits = !overlaps(kit, shown[k - lanes]!, shown[k]!, paint, measure, angle, run, align);
    if (fits) {
      let n = 0;
      const lane: number[] = [];
      const out = ticks.map((tick) => {
        const keep = tick.label !== "" && n++ % every === 0;
        lane.push(keep ? ((n - 1) / every) % lanes : 0);
        return keep || !tick.label ? tick : { ...tick, label: "" };
      });
      return { ticks: out, lane };
    }
  }
  return { ticks, lane: [] };
}

/**
 * Labels broken at spaces into lines that fit between their neighbors,
 * each of their own lines into three at most. Where an axis' room holds
 * fewer (`most`), a label keeps that many, the last ending with an
 * ellipsis to say it is cut short; one whose ellipsis does not fit is
 * left out.
 */
function wrapped(
  kit: GuideKit,
  ticks: AxisTick[],
  paint: TextPaint,
  measure: MeasureText,
  most?: number,
): AxisTick[] {
  const { css } = paint;
  // Room reaches the labels either side, past blank ticks.
  const labelled = ticks.filter((tick) => tick.label);
  let k = -1;
  return ticks.map((tick) => {
    if (!tick.label) return tick;
    k++;
    const near = [labelled[k - 1], labelled[k + 1]].filter((other) => other !== undefined);
    const room = Math.min(...near.map((other) => Math.abs(other.position - tick.position))) - PAD;
    const width = room > 0 ? room : Number.POSITIVE_INFINITY;
    const lines = tick.label
      .split("\n")
      .flatMap((line) => kit.breakLine(line, width, WRAPPED, measure, css));
    if (most !== undefined && lines.length > most) {
      lines.length = most;
      const last = kit.fitText(lines[most - 1]!, width, measure, css, true);
      if (measure(last, css) > width) return { ...tick, label: "" };
      lines[most - 1] = last;
    }
    const label = lines.join("\n");
    return label === tick.label ? tick : { ...tick, label };
  });
}

/** How a row of labels' depth is measured: a layer's ticks, turn, paint, and lanes. */
type RowLabels = Pick<Placed, "ticks" | "sized" | "angle" | "label" | "lanes">;

/** How deep a layer's row of labels is: its lanes, each as deep as its deepest label. */
function rowDepth(kit: GuideKit, placed: RowLabels, measure: MeasureText): number {
  return laneDepth(kit, placed, measure) * placed.lanes + (placed.lanes - 1) * ROW_GAP;
}

/** How tall a layer's row of labels is: a line (or a wrapped label's lines), or turned labels' extent. */
function laneDepth(kit: GuideKit, placed: RowLabels, measure: MeasureText): number {
  let deepest = labelDepth(kit, placed, "", measure);
  for (const { label } of placed.sized ?? placed.ticks)
    deepest = Math.max(deepest, labelDepth(kit, placed, label, measure));
  return deepest;
}

/** How far `text`, a label of `placed` on an x axis, reaches from its row's start, as turned: its lines' block. */
function labelDepth(
  kit: GuideKit,
  { angle, label }: Pick<Placed, "angle" | "label">,
  text: string,
  measure: MeasureText,
): number {
  const height = kit.textHeight(label, text);
  return angle ? kit.textDepth(kit.textWidth(text, label, measure), height, angle) : height;
}

/** Each row's depth: the deepest of the layers labeled in it, their lanes included. */
export function rowDepths(
  kit: GuideKit,
  layers: readonly Placed[],
  measure: MeasureText,
  inside = false,
): number[] {
  const rows: number[] = [];
  for (const placed of layers) {
    const { labels } = placed.layer;
    if (!labels || !!labels.inside !== inside) continue;
    rows[labels.row] = Math.max(rows[labels.row] ?? 0, rowDepth(kit, placed, measure));
  }
  return Array.from(rows, (row) => row ?? 0);
}

/**
 * Pixels `layers`' tick marks and labels outside the plot take out from
 * the line of an x axis: its ticks, and each row of labels past them, the
 * first `gap` from the line unless its layer gives its own, with what is
 * painted past their boxes (`past`). Labels inside the plot take none.
 */
function outsideDepth(
  kit: GuideKit,
  layers: readonly Placed[],
  measure: MeasureText,
  gap: number,
): number {
  const all = layers.map(({ layer }) => layer);
  const rows = rowDepths(kit, layers, measure);
  let depth = outward(all);
  for (const { layer, label, angle } of layers) {
    const { labels } = layer;
    if (!labels || labels.inside) continue;
    const away = rowStart(labels, gap, all, rows);
    depth = Math.max(depth, away + (rows[labels.row] ?? 0) + past(kit, label, angle));
  }
  return depth;
}

/**
 * Pixels a y axis' tick marks and labels outside the plot take beside its
 * line: its ticks, and its widest labels past them, the first `gap` from
 * the line for the axis' paint unless its layer gives its own. Labels
 * inside take none.
 */
function outsideBreadth(kit: GuideKit, layers: readonly Placed[], measure: MeasureText): number {
  const all = layers.map(({ layer }) => layer);
  const gap = kit.tickLabelGap(layers[0]!.label.size);
  let breadth = outward(all);
  for (const placed of layers) {
    const { labels } = placed.layer;
    if (!labels || labels.inside) continue;
    const away = firstRow(labels, gap, all);
    breadth = Math.max(breadth, away + Math.ceil(widest(kit, [placed], measure)));
  }
  return breadth;
}

/** Pixels an x axis' ticks, rows of labels outside the plot, and title, `layers` placed in panel `i`, take out from the line. */
function depthOf(
  kit: GuideKit,
  axis: ListedAxis,
  state: AxesState,
  i: number,
  layers: readonly Placed[],
): number {
  const gap = kit.tickLabelGap(layers[0]!.label.size);
  const depth = within(outsideDepth(kit, layers, state.measure, gap), roomIn(axis, i));
  return depth + titleDepth(kit, axis, state, i);
}

/**
 * Pixels the x axis on the default side, `layers` placed, takes beyond
 * what the model keeps for its ticks and labels' lines: less than
 * none with no labels outside the plot, whose room it gives back.
 */
function extraDepth(
  kit: GuideKit,
  axis: ListedAxis,
  state: AxesState,
  layers: readonly Placed[],
): number {
  if (!layers.some(({ layer }) => layer.labels && !layer.labels.inside))
    return outward(axis.layers) - state.xRoom;
  const gap = kit.tickLabelGap(layers[0]!.label.size);
  const ticks = Math.max(0, outward(axis.layers) - TICK);
  const labels = outsideDepth(kit, layers, state.measure, gap) - gap - ticks;
  return ticks + Math.max(0, labels - state.xLabelLines);
}

/** The widest of `layers`' labels. */
export function widest(kit: GuideKit, layers: readonly Placed[], measure: MeasureText): number {
  let most = 0;
  for (const { ticks, label } of layers)
    for (const tick of ticks) most = Math.max(most, kit.textWidth(tick.label, label, measure));
  return most;
}

/**
 * Pixels a y axis' tick marks and labels outside the plot take beside panel
 * `i`, within its room there: the labels as they are, before the room
 * shortens them; and how much of that they leave empty. On the scale's
 * default side the major layer writes none where the model has none to write
 * (no data; see `rebuild`).
 */
function labelsBreadth(
  kit: GuideKit,
  axis: ListedAxis,
  state: AxesState,
  i: number,
): [takes: number, spare: number] {
  const plan = state.plan(axis.scale, i, 0);
  const layers = placedLayers(kit, axis, state, i, plan, { whole: true });
  if (axis.home && !state.rooms![axis.side === "left" ? 0 : 1].labelsOf(i).length)
    layers[0]!.ticks = [];
  const room = roomIn(axis, i);
  const needs = outsideBreadth(kit, layers, state.measure);
  const takes = within(needs, room);
  return [takes, Math.max(0, takes - needs)];
}

/** Pixels a y axis on the right takes beside its plot: ticks, labels outside it, and title. */
function breadth(kit: GuideKit, axis: ListedAxis, state: AxesState, i: number): number {
  const [beside] = labelsBreadth(kit, axis, state, i);
  return beside + pastLabels(axis, beside) + titleDepth(kit, axis, state, i);
}

/** Room past what labels take on a y axis on the right, as the default axes keep; none where it writes none. */
function pastLabels(axis: ListedAxis, takes: number): number {
  return takes > outward(axis.layers) ? GAP + 2 : 0;
}

/** Panel `i`'s default axis `guide` drawn as the listed axis `axis` asks, its layers placed. */
function rebuild(
  kit: GuideKit,
  guide: AxisGuide,
  axis: ListedAxis,
  layers: Placed[],
  state: AxesState,
  i: number,
  categories: readonly (string | null)[] | undefined,
): AxisGuide {
  // The major layer shows what the default axis shows: none where the panel has nothing to label.
  if (guide.ticks.length === 0) layers[0]!.ticks = [];
  // The model resolves line paints for x axes only, which draw lines by default.
  const line = axis.line && state.styles.axisStroke("axisLine", axis.scale, i);
  const labelBoxes: LabelBox[] = [];
  const items = drawn(kit, guide, layers, line, state.measure, state, {
    boxes: labelBoxes,
    categories,
  });
  if (guide.title)
    items.push(
      titleItem(kit, guide.side, guide.title, guide.paints.title, guide.surface, state.measure),
    );
  return {
    ...guide,
    ticks: layers[0]!.ticks,
    items,
    layers: axis.layers.map(({ id }) => id),
    labelBoxes,
  };
}

/**
 * `guide`, a y axis the model drew at its plot's side, moved out to `slot`
 * of the side's stack, its title past its labels.
 */
function movedOut(guide: AxisGuide, slot: Slot): AxisGuide {
  const out = guide.side === "left" ? -1 : 1;
  const edge = guide.edge + out * slot.offset;
  return {
    ...guide,
    edge,
    ...(guide.title && {
      title: { ...guide.title, x: edge + out * (slot.labels + (slot.title + GAP) / 2) },
    }),
  };
}

/** The title of an axis elsewhere in panel `i`: a subplot's own, or the axis'. */
function titleOf(axis: ListedAxis, i: number): string | undefined {
  return axis.titles?.[i] ?? axis.title ?? axis.defaults?.get(axis.scale);
}

/** How an axis elsewhere writes its title in panel `i`: the scale's axis title paint, and its own style. */
function titlePaint(kit: GuideKit, axis: ListedAxis, state: AxesState, i: number): TextPaint {
  return restyle(
    kit,
    state.styles.read,
    state.styles.axisText("axisTitle", axis.scale, i),
    axis.style?.axisTitle,
    `${axis.path}.style.axisTitle`,
  );
}

/** Pixels the title of an axis elsewhere takes in panel `i`, with the gap before it. */
function titleDepth(kit: GuideKit, axis: ListedAxis, state: AxesState, i: number): number {
  const text = titleOf(axis, i);
  return text ? kit.textHeight(titlePaint(kit, axis, state, i), text) + GAP : 0;
}

/** Panel `i`'s listed axis `axis` on a side of `plot` other than its scale's default one, its layers placed. */
function beyond(
  kit: GuideKit,
  axis: ListedAxis,
  layers: Placed[],
  state: AxesState,
  i: number,
  plot: Rect,
  categories: readonly (string | null)[] | undefined,
  slot?: Slot,
): AxisGuide {
  const { styles, surface, measure } = state;
  const above = axis.side === "top";
  const paints = {
    line: restroke(
      kit,
      styles.read,
      styles.axisStroke("axisLine", axis.scale, i),
      axis.style?.axisLine,
      `${axis.path}.style.axisLine`,
    ),
    tick: layers[0]!.tick,
    label: layers[0]!.label,
    title: titlePaint(kit, axis, state, i),
  };
  // Along y, out from the plot's side by its place in the side's stack.
  const out = axis.side === "left" ? -1 : 1;
  const placement = {
    side: axis.side,
    edge: above
      ? plot.y
      : (axis.side === "left" ? plot.x : plot.x + plot.width) + out * (slot?.offset ?? 0),
    start: above ? plot.x : plot.y + plot.height,
    end: above ? plot.x + plot.width : plot.y,
    tickLength: outward(axis.layers),
    gap: kit.tickLabelGap(paints.label.size),
    surface,
    paints,
  };
  const labelBoxes: LabelBox[] = [];
  const items = drawn(kit, placement, layers, axis.line && paints.line, measure, state, {
    boxes: labelBoxes,
    categories,
  });
  let title: AxisGuide["title"];
  const text = titleOf(axis, i);
  if (text) {
    // Beyond the labels: the axis' room less half the title's lines, at their middle.
    const room = above ? depthOf(kit, axis, state, i, layers) : breadth(kit, axis, state, i);
    const half = kit.textHeight(paints.title, text) / 2;
    // Along the plot as its style aligns it: left to right above, top to bottom on the right.
    const along = kit.aligned(
      paints.title.align ?? "center",
      above ? plot.x : plot.y,
      above ? plot.width : plot.height,
    );
    title = above
      ? { text, x: along.at, y: placement.edge - room + half, anchor: along.anchor }
      : {
          text,
          x: slot
            ? placement.edge + out * (slot.labels + GAP + half)
            : placement.edge + room - half,
          y: along.at,
          anchor: along.anchor,
        };
    items.push(titleItem(kit, axis.side, title, paints.title, surface, measure));
  }
  return {
    kind: "axis",
    key: `${axis.key}|${i}`,
    scale: axis.scale,
    ...placement,
    ticks: layers[0]!.ticks,
    title,
    items,
    layers: axis.layers.map(({ id }) => id),
    labelBoxes,
  };
}

/**
 * Where a label centered at `x` goes: there, or for rows beyond the first,
 * whose labels' room the margins do not keep, moved inside the chart.
 */
function inside(
  x: number,
  label: string,
  paint: TextPaint,
  measure: MeasureText,
  row: number,
  width: number,
): number {
  if (row === 0) return x;
  const half = Math.max(...label.split("\n").map((line) => measure(line, paint.css))) / 2;
  return Math.min(Math.max(x, half + 2), width - half - 2);
}

/** An axis' title: across an axis along x, turned beside one along y. */
function titleItem(
  kit: GuideKit,
  side: Side,
  title: NonNullable<AxisGuide["title"]>,
  paint: TextPaint,
  surface: string,
  measure: MeasureText,
): TextItem {
  const angle = side === "left" ? -90 : side === "right" ? 90 : 0;
  const at = {
    x: title.x,
    y: title.y,
    anchor: title.anchor ?? "middle",
    baseline: "middle",
    angle,
  } as const;
  // Its point is its lines' middle, in its turn.
  return kit.textItem(
    title.text,
    kit.centeredLines(title.text, at, paint),
    paint,
    surface,
    measure,
  );
}

/**
 * The items of an axis at `placement`: its line, each layer's tick marks
 * (one stroke for those that look alike, each position once, as long as
 * the longest there; none for a label `ends` leaves out, where another
 * layer's mark stays), and labels in rows outward from the line. With
 * `record`, each label's box goes into its `boxes` as it is laid out
 * (`AxisGuide.labelBoxes`), named by its category on a category axis.
 */
export function drawn(
  kit: GuideKit,
  placement: Pick<AxisGuide, "side" | "edge" | "start" | "end" | "gap" | "surface">,
  layers: readonly Placed[],
  line: StrokePaint | false,
  measure: MeasureText,
  { width }: { readonly width: number },
  record?: { boxes: LabelBox[]; categories: readonly (string | null)[] | undefined },
): GuideItem[] {
  const { side } = placement;
  const across = side === "top" || side === "bottom";
  const out = side === "bottom" || side === "right" ? 1 : -1;
  // Lines fall on pixel centers, so 1-pixel lines are crisp.
  const edge = Math.round(placement.edge) + 0.5;
  const point = (along: number, from: number) => (across ? [along, from] : [from, along]);
  const strokes = new Map<
    string,
    { paint: StrokePaint; coords: number[]; at: Map<number, number[]> }
  >();
  const strokeOf = (paint: StrokePaint) => {
    const key = kit.strokeKey(paint);
    let found = strokes.get(key);
    if (!found) {
      found = { paint, coords: [], at: new Map() };
      strokes.set(key, found);
    }
    return found;
  };
  if (line)
    strokeOf(line).coords.push(...point(placement.start, edge), ...point(placement.end, edge));
  for (const { layer, ticks, sized, tick: paint } of layers) {
    const tick = layer.tick;
    if (!tick) continue;
    const { length, direction } = tick;
    const reach =
      direction === "out"
        ? [0, length]
        : direction === "in"
          ? [-length, 0]
          : [-length / 2, length / 2];
    const { at } = strokeOf(paint);
    for (const [k, { position, label }] of ticks.entries()) {
      // A label `ends` leaves out takes its tick mark with it.
      if (!label && sized?.[k]?.label) continue;
      const where = Math.round(position) + 0.5;
      const before = at.get(where);
      if (before) at.set(where, [Math.min(before[0]!, reach[0]!), Math.max(before[1]!, reach[1]!)]);
      else at.set(where, reach);
    }
  }
  const items: GuideItem[] = [];
  for (const { paint, coords, at } of strokes.values()) {
    for (const [where, [from, to]] of at)
      coords.push(...point(where, edge + out * from!), ...point(where, edge + out * to!));
    if (coords.length > 0) items.push({ type: "segments", coords, paint });
  }
  const all = layers.map(({ layer }) => layer);
  // Rows of labels from the line outward, or inward for labels inside the plot.
  const rows = [false, true].map((inside) => rowDepths(kit, layers, measure, inside));
  for (const placed of layers) {
    const { layer, ticks, angle, lane: lanes, label: paint, align } = placed;
    const labels = layer.labels;
    if (!labels) continue;
    const inner = !!labels.inside;
    const dir = inner ? -out : out;
    const away = rowStart(labels, placement.gap, all, rows[+inner]!);
    const lane = laneDepth(kit, placed, measure) + ROW_GAP;
    const { anchor, cos } = turned(angle, dir < 0);
    ticks.forEach(({ position, value, label }, k) => {
      if (!label) return;
      const distance = away + (lanes[k] ?? 0) * lane;
      const recorded = (box: Rect) =>
        record?.boxes.push({
          layer: layer.id,
          value,
          category: record.categories?.[value],
          text: label,
          box,
        });
      if (align) {
        // Flat labels aligned at their ticks: blocks as their style aligns
        // them along the axis, standing off the line on their side.
        const point = across
          ? { x: position, y: edge + dir * distance }
          : { x: placement.edge + dir * distance, y: placed.at?.[k] ?? position };
        const block = anchorBlock(
          kit.textLines(label, paint, measure),
          {
            ...point,
            align: across ? align : dir > 0 ? "start" : "end",
            verticalAlign: across
              ? dir > 0
                ? "top"
                : "bottom"
              : align === "start"
                ? "top"
                : align === "end"
                  ? "bottom"
                  : "middle",
            angle: 0,
          },
          paint,
        );
        const item = kit.textItem(label, block.at, paint, placement.surface, measure, block.box);
        items.push(item);
        if (record) recorded(itemBox(kit, item, measure));
        return;
      }
      let at: Parameters<GuideKit["textItem"]>[1];
      if (!across) {
        // As the default y axes place labels: from the axis' line as given,
        // inside the chart (see `layered`).
        at = {
          x: placement.edge + out * distance,
          // The first of a label's lines, the block centered where it is drawn.
          y: (placed.at?.[k] ?? position) - ((label.split("\n").length - 1) * paint.lineHeight) / 2,
          anchor: side === "left" ? "end" : "start",
          baseline: "middle",
          angle: 0,
        };
      } else if (angle)
        // A turned block of lines, its middle where a line's would be.
        at = kit.centeredLines(
          label,
          {
            x: position,
            y: edge + dir * (distance + (kit.textHeight(paint, label) / 2) * cos),
            anchor,
            baseline: "middle",
            angle,
          },
          paint,
        );
      else
        at =
          dir > 0
            ? {
                x: inside(position, label, paint, measure, labels.row, width),
                y: edge + distance,
                anchor: "middle",
                baseline: "hanging",
                angle: 0,
              }
            : {
                x: inside(position, label, paint, measure, labels.row, width),
                // The first line, of as many as the label has, whose block
                // (and box) ends where labels below it begin.
                y:
                  edge -
                  distance -
                  kit.textHeight(paint) / 2 -
                  (label.split("\n").length - 1) * paint.lineHeight,
                anchor: "middle",
                baseline: "middle",
                angle: 0,
              };
      const item = kit.textItem(label, at, paint, placement.surface, measure);
      items.push(item);
      if (record) recorded(itemBox(kit, item, measure));
    });
  }
  return items;
}

/**
 * The box a label's text item covers: its lines (and its box's padding),
 * from its point as its anchor and baseline say, and turned as it is, the
 * box around the turned one.
 */
function itemBox(kit: GuideKit, item: TextItem, measure: MeasureText): Rect {
  const { paint, x, y, angle } = item;
  let box = item.box;
  if (!box) {
    const { width, height } = kit.textLines(item.text, paint, measure);
    const top =
      item.baseline === "middle"
        ? y - paint.lineHeight / 2
        : item.baseline === "hanging"
          ? y - (paint.lineHeight - paint.size) / 2
          : y - paint.size;
    const share = item.anchor === "middle" ? 0.5 : item.anchor === "end" ? 1 : 0;
    box = { x: x - width * share, y: top, width, height };
  }
  if (!angle) return box;
  const turn = (angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [cx, cy] of [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x, box.y + box.height],
    [box.x + box.width, box.y + box.height],
  ] as const) {
    xs.push(x + (cx - x) * cos - (cy - y) * sin);
    ys.push(y + (cx - x) * sin + (cy - y) * cos);
  }
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  return { x: x0, y: y0, width: Math.max(...xs) - x0, height: Math.max(...ys) - y0 };
}
