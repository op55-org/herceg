// Where subplots go: the cells their layout gives them (layout/compile.ts),
// sized by the solver (layout/grid.ts) from what each panel needs beside
// its plot, then insets on their parents' plots (layout/insets.ts). Which
// panels label their axes follows from the layout too: panels lined up with
// others that share a scale label it on the outer edge only. Loaded with
// subplots only.

import { type CompiledLayout, linedUp, type PanelPlace } from "../layout/compile.ts";
import { isShort, leastLength, solveAxis } from "../layout/grid.ts";
import { clearSpans, indicator, insetSpan, uncovered } from "../layout/insets.ts";
import { aligned } from "../layout/place.ts";
import type { Rect } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { Side } from "../spec/place.ts";
import type { ListedPlacing } from "./guides.ts";
import { EDGE, GAP, type MeasuredLegend } from "./legend.ts";
import {
  attempt,
  type Keep,
  LentRoom,
  leastOf,
  linesGiving,
  type PanelGrid,
  type PanelPlacement,
  type Refuse,
  refuse,
  yReachOf,
} from "./panel-layout.ts";

/** How far x labels may reach past a cell into the gap beside it: half of it, up to this. */
const REACH = 6;

/** Pixels between a legend beside a panel and what is beside it. */
const LEGEND_GAP = 4;

/** Room panels needed beside their plots along an axis, kept from one scene to the next. */
interface Kept {
  key: string;
  before: Float64Array;
  after: Float64Array;
}

/** A panel's cell and plot along an axis: a start and an end per panel. */
interface Spans {
  outer: Float64Array;
  plot: Float64Array;
}

/** A legend beside a panel. */
interface Beside {
  readonly index: number;
  readonly side: Side;
  readonly align: "start" | "center" | "end";
  readonly offset: number;
  /** As it best fits, once the panels are placed down. */
  measured: MeasuredLegend;
}

/**
 * The placement of a layout's panels, kept across scenes: what panels needed
 * beside their plots, which stays the least they get while data streams.
 */
export class Cells {
  readonly #layout: CompiledLayout;
  /** Which panels have titles above them. */
  readonly #titled: readonly boolean[];
  #kept: { x?: Kept; y?: Kept } = {};
  /**
   * The room the last placement with floors took of its own before its
   * first plots and after its last, placed without them: fixed tracks'
   * room left over too.
   */
  #own: readonly number[] = [0, 0];
  #spans: { x?: Spans; y?: Spans } = {};
  /** Space below an inset parent's plot, inside its cell (a map credit). */
  readonly #strips = new Map<number, { room: number; height: number }>();
  /**
   * The last scene's legends beside panels, with their panels' indexes; the
   * room each panel's plot keeps above for them, below for its x labels,
   * and above for the axes the guides list there.
   */
  #beside: Beside[] = [];
  #lifts = new Float64Array(0);
  #under: readonly number[] = [];
  #over: readonly number[] = [];
  /** Each panel's least plot across, for the x labels it writes. */
  #wide: readonly number[] = [];
  /** The widths `span` gave legends of panels this scene, by panel (see `again`). */
  #handed: [index: number, width: number][] = [];
  /** By panel, the widths the last scene's legends beside panels wrapped at, which its plots held. */
  #widths = new Map<number, number>();
  /** With insets, the last scene's panels' keys and boxes in the order they are drawn (see `coveredAt`). */
  #painted: readonly { key: string; cover: Rect | undefined }[] = [];
  /** What the chart's legends give the panels. */
  readonly #lent = new LentRoom();

  constructor(layout: CompiledLayout, titled: readonly boolean[]) {
    this.#layout = layout;
    this.#titled = titled;
  }

  /** Each placement replaces its axis' entry, leaving the saved arrays untouched. */
  saveMargins(): () => void {
    const kept = { ...this.#kept };
    // `again` replaces the map of legend widths rather than changing it.
    const widths = this.#widths;
    return () => {
      this.#kept = kept;
      this.#widths = widths;
    };
  }

  /** The placement of one scene's panels, their titles `grid.header` tall. */
  placement(grid: PanelGrid): PanelPlacement {
    const layout = this.#layout;
    this.#handed = [];
    this.#lent.start();
    // What earlier scenes kept, for a scene laid out again (see `again`),
    // and whether this one starts anew (at another size).
    const kept = { ...this.#kept };
    let reset = false;
    const count = layout.order.length;
    // What each panel needs beside its plot across, as the last horizontal placing found.
    let before = new Float64Array(count);
    let after = new Float64Array(count);
    // Of that, what each panel's axes take (y labels, titles, the guides'
    // axes) before and after it, nearest the plot, and legends beside the
    // panels, outermost.
    let axes = [before, after];
    let legends = { left: new Float64Array(count), right: new Float64Array(count) };
    // The panels' cells before anything beside their plots is known, which `span` goes by.
    let guessed: Float64Array | undefined;
    const labels = (
      along: "x" | "y",
      after: boolean,
      groupOf: readonly number[],
      eligible: readonly boolean[],
      repeat: "outer" | "all" | undefined,
    ) => {
      const beyond = after ? 1 : -1;
      return eligible.map(
        (shows, i) =>
          shows &&
          (repeat === "all" ||
            !groupOf.some(
              (g, j) =>
                j !== i &&
                g === groupOf[i] &&
                eligible[j] &&
                linedUp(layout, i, j, along) === beyond,
            )),
      );
    };
    return {
      labels,

      vertical: linesGiving((v, last, again) => {
        // A new width can shorten or remove a strip. Do not reject an
        // inset against the old one before measuring its parent again.
        if (v.keep === "reset" && !v.refittingInsets) this.#strips.clear();
        // Above a plot, its title, or the reach of its y labels' boxes past
        // the top tick (of any labels in an inset's box, which holds them),
        // and the axes the guides list above it.
        // (Not the guides' reach: which of their layers label anything is
        // known only once y is planned.)
        const reach = (i: number) =>
          layout.places[i]!.inset ? yReachOf(v, i, true) : v.axes[i] ? v.yReach : 0;
        const above = Float64Array.from(
          layout.order,
          (_, i) => Math.max(this.#titled[i] ? grid.header : 0, reach(i)) + v.over[i]!,
        );
        const below = Float64Array.from(layout.order, (_, i) => Math.max(v.under[i]!, reach(i)));
        // Legends above and below a panel take room there, beyond the axes
        // there, its title staying above them.
        this.#under = v.under;
        this.#over = v.over;
        this.#wide = layout.order.map((_, i) => leastOf(v, i).across);
        this.#beside = v.head.beside.map(({ panel, place, measured }) => {
          const index = layout.order.indexOf(panel);
          if (index < 0)
            throw new ChartError({
              code: "unknown-reference",
              message: `chart legend place.panel: no panel "${panel}"; name one of ${layout.order.map((key) => `"${key}"`).join(", ")}`,
            });
          return {
            index,
            side: place.side,
            align: place.align ?? "start",
            offset: place.offset ?? 0,
            measured,
          };
        });
        // A plot is at least as tall as its y labels need (see `leastOf`),
        // and the legends beside it at their lowest.
        const tall = Float64Array.from(layout.order, (_, i) => leastOf(v, i).down);
        // Columns take room from others for what is wider in a legend than half of theirs.
        const fitted = (
          measured: MeasuredLegend,
          height: number,
          widest = Number.POSITIVE_INFINITY,
        ) => measured.again?.(height, undefined, widest) ?? measured;
        const rows = this.#beside.filter(({ side }) => side === "top" || side === "bottom");
        const columns = this.#beside.filter((legend) => !rows.includes(legend));
        for (const { index, measured } of columns)
          tall[index] = Math.max(tall[index]!, fitted(measured, 0).height);
        const bottom = v.height - v.head.lift - (v.head.auto("bottom") ? 2 : 0);
        const { floors } = v;
        let strip = 0;
        let under = 0;
        const placeRows = (refuse: Refuse) => {
          const lifts = new Float64Array(count);
          const after = below.slice();
          for (const { index, side, measured, offset } of rows)
            (side === "top" ? lifts : after)[index]! += measured.height + LEGEND_GAP + offset;
          this.#lifts = lifts;
          const before = above.map((room, i) => room + lifts[i]!);
          const least = leastLength(layout, "y", { before, after, least: tall });
          strip = v.navigator ? v.navigator.room(bottom - v.top, least) : 0;
          // An alignment group's floors are least room above the first row's
          // plots and under the last's, beyond the layout's own.
          under = v.height - (bottom - strip);
          return this.#place(
            "y",
            v.top,
            bottom - strip,
            before,
            after,
            v.keep,
            v.height,
            tall,
            floors && [Math.max(0, floors[0] - v.top), Math.max(0, floors[1] - under)],
            refuse,
          );
        };
        // Panels without room for the legends above and below them have these
        // as short as they go in their width, then on one line past it.
        const whole = rows.map(({ measured }) => measured);
        const shortened = (refuse: Refuse, widest?: number) => {
          rows.forEach((row, k) => {
            row.measured = fitted(whole[k]!, 0, widest);
          });
          return placeRows(refuse);
        };
        const spans = !whole.some((measured) => measured.again)
          ? placeRows(last)
          : ((again
              ? undefined
              : (attempt(() => placeRows(refuse)) ?? attempt(() => shortened(refuse, 0)))) ??
            shortened(last));
        const { plot } = spans;
        // Beside the plots so placed, the legends fit their heights.
        for (const column of columns) {
          const { index, measured } = column;
          column.measured = fitted(measured, plot[2 * index + 1]! - plot[2 * index]!);
        }
        const ys: number[] = [];
        const hs: number[] = [];
        for (let i = 0; i < count; i++) {
          ys[i] = plot[2 * i]!;
          hs[i] = Math.max(1, plot[2 * i + 1]! - plot[2 * i]!);
        }
        // Past a floor, what the layout takes; under one, its own room.
        const drawn = [Math.min(...ys), v.height - Math.max(...ys.map((y, i) => y + hs[i]!))];
        const needs =
          floors &&
          drawn.map((m, s) =>
            v.keep !== "frozen" && m > floors[s]! + 0.5 ? m : (s ? under : v.top) + this.#own[s]!,
          );
        return { ys, hs, top: drawn[0]!, strip, needs };
      }, this.#lent),

      horizontal: (h) => {
        const { head } = h;
        reset = h.keep === "reset";
        // Placed again in the same scene (stacked axes giving way), from what earlier scenes kept.
        if (kept.x) this.#kept.x = kept.x;
        else delete this.#kept.x;
        const edgeRoom = Math.floor(h.width / 4);
        const [left, right] = h.sides;
        const title = (side: typeof left, i: number) => (side.titled.includes(i) ? side.title : 0);
        // Beside a plot, its y labels and titles, and what the guides' axes add there.
        before = Float64Array.from(
          layout.order,
          (_, i) =>
            (left.labeled[i] ? left.reach[i]! + title(left, i) : 0) +
            (left.labeled[i] || h.beside?.before[i] ? (h.beside?.lefts[i] ?? 0) : 0),
        );
        after = Float64Array.from(
          layout.order,
          (_, i) =>
            (right.labeled[i] ? right.reach[i]! + title(right, i) : 0) +
              (right.labeled[i] || h.beside?.after[i] ? (h.beside?.rights[i] ?? 0) : 0) ||
            (head.auto("right") ? 12 - EDGE : 0),
        );
        axes = [before.slice(), after.slice()];
        // Legends beside a panel take room there, beyond its y labels and titles.
        legends = { left: new Float64Array(count), right: new Float64Array(count) };
        for (const { index, side, measured, offset } of this.#beside) {
          if (side === "left") legends.left[index]! += measured.width + 2 * LEGEND_GAP + offset;
          if (side === "right") legends.right[index]! += measured.width + 2 * LEGEND_GAP + offset;
        }
        for (let i = 0; i < count; i++) {
          before[i]! += legends.left[i]!;
          after[i]! += legends.right[i]!;
          // Marks' labels outside the plot beside other panels, beyond its y
          // labels (at the chart's sides they have tracks of their own).
          const [labelsBefore, labelsAfter] = h.labels(i);
          if (labelsBefore && !this.edge(i, false)) before[i]! += labelsBefore + GAP;
          if (labelsAfter && !this.edge(i, true)) after[i]! += labelsAfter + GAP;
        }
        const start = head.left + (head.auto("left") ? EDGE : 0);
        const end = h.width - head.right - (head.auto("right") ? EDGE : 0);
        // A plot is at least as wide as its x labels need.
        const wide = Float64Array.from(this.#wide);
        const xs: number[] = [];
        const ws: number[] = [];
        let spans: Spans;
        // An alignment group's floors are least room at the layout's sides,
        // inside its edge cells, where end labels may stand, beyond its own.
        const { floors } = h;
        const least =
          floors &&
          ([Math.max(0, floors[0] - start), Math.max(0, floors[1] - (h.width - end))] as const);
        const place = () => {
          spans = this.#place(
            "x",
            start,
            end,
            before,
            after,
            h.keep,
            h.width,
            wide,
            least,
            h.final ? this.#lent.refuse("x", floors) : refuse,
          );
          for (let i = 0; i < count; i++) {
            xs[i] = spans.plot[2 * i]!;
            ws[i] = Math.max(1, spans.plot[2 * i + 1]! - spans.plot[2 * i]!);
          }
          h.plan(Math.min(...xs), ws);
        };
        place();
        // How much room the end labels last left at the layout's sides.
        let slack = [Infinity, Infinity];
        const tracks = [head.left - head.outerInset[0], head.right - head.outerInset[1]];
        // A panel whose first or last x label reaches past its cell (by more
        // than half the gap between cells, or into the chart's edge, where
        // labels may stand under marks' labels' tracks)
        // needs that much more room beside its plot, up to a quarter of the
        // chart; an inset's labels stay in its box, which is refused when too small.
        for (let pass = 0; pass < 10 && h.widens && h.keep !== "frozen"; pass++) {
          let grew = false;
          const left0 = Math.min(...xs);
          slack = [Infinity, Infinity];
          for (let i = 0; i < count; i++) {
            const ends = h.ends(i, ws[i]!);
            if (!ends) continue;
            const inset = !!layout.places[i]!.inset;
            const most = inset ? Infinity : edgeRoom;
            const reach = (end: boolean) =>
              inset
                ? 0
                : this.edge(i, end)
                  ? (head.auto(end ? "right" : "left") ? EDGE - 2 : 0) + tracks[+end]!
                  : Math.min(REACH, this.#gutter(i, end) / 2);
            const lo = spans!.outer[2 * i]! - reach(false);
            const hi = spans!.outer[2 * i + 1]! + reach(true);
            const shift = xs[i]! - left0;
            if (!inset && this.edge(i, false)) slack[0] = Math.min(slack[0]!, ends[0] + shift - lo);
            if (!inset && this.edge(i, true)) slack[1] = Math.min(slack[1]!, hi - ends[1] - shift);
            if (ends[0] + shift < lo - 0.5 && before[i]! < most) {
              before[i] = Math.min(most, before[i]! + Math.ceil(lo - ends[0] - shift));
              grew = true;
            }
            if (ends[1] + shift > hi + 0.5 && after[i]! < most) {
              after[i] = Math.min(most, after[i]! + Math.ceil(ends[1] + shift - hi));
              grew = true;
            }
          }
          if (!grew) break;
          place();
        }
        // Past a floor, what the layout takes; under one, its own room, or
        // as far as its end labels reach at the widths drawn, as it would widen.
        const drawn = [Math.min(...xs), h.width - Math.max(...xs.map((x, i) => x + ws[i]!))];
        const own = this.#own;
        // A frozen layout's spans are an earlier scene's, at its floors: its own room is its need.
        const frozen = h.keep === "frozen";
        const needs =
          floors &&
          drawn.map((m, s) =>
            !frozen && m > floors[s]! + 0.5
              ? m
              : Math.max(
                  (s ? h.width - end : start) + own[s]!,
                  Math.min(m - slack[s]!, (s ? h.width - end : start) + edgeRoom),
                ),
          );
        return { xs, ws, left: drawn[0]!, needs };
      },

      edge: (i, end) => this.edge(i, end),

      flow: (place, start, end, fresh) => {
        if (!("side" in place) || place.scope !== "panel") return this.#lent.flow(place, fresh);
        const i = place.panel === undefined ? 0 : layout.order.indexOf(place.panel);
        guessed ??= this.#estimate(start, end);
        const cells = guessed;
        if (place.side === "left" || place.side === "right") {
          // An inset is as wide as its settings say, on a plot as wide as its parent's cell.
          const width = (i: number): number => {
            const { inset, parent } = layout.places[i] ?? {};
            if (!inset) return cells[2 * i + 1]! - cells[2 * i]!;
            const at = insetSpan(inset.spec, "x", 0, width(parent!), start, end, inset.path);
            return at[1] - at[0];
          };
          return { room: (width(i) || end - start) / 2 };
        }
        // What the last scene of the layout as it is wrapped at; anew, a
        // guess no narrower than the plot will be (its cell, or the chart
        // for an inset), so that the legend is no taller than it will be.
        const kept = fresh ? undefined : this.#widths.get(i);
        const width = kept ?? (cells[2 * i + 1]! - cells[2 * i]! || end - start);
        this.#handed.push([i, width]);
        return { wrap: width };
      },

      again: (times) => {
        // Laid out again, the room this scene's first try kept goes: back to
        // what earlier scenes kept, or none for a scene starting anew.
        const restore = () => {
          this.#kept = reset ? {} : kept;
          return true;
        };
        if (this.#lent.again()) return restore();
        // The plots hold legends wrapped again twice.
        if (times > this.#lent.times + 1) return false;
        const { plot } = this.#spans.x!;
        const handed = this.#handed;
        this.#handed = [];
        // A legend wider than its plot wraps again at the plot's width; one
        // narrower stays as it is, as margins do while the layout stays.
        const actual = (i: number) => plot[2 * i + 1]! - plot[2 * i]!;
        const over = handed.some(([i, width]) => width > actual(i) + 1);
        this.#widths = new Map(
          handed.map(([i, width]) => [i, over ? Math.min(width, actual(i)) : width]),
        );
        return over && restore();
      },

      refitInsets: (panels) => {
        let changed = false;
        for (const { parent } of layout.places) {
          if (parent === undefined) continue;
          const { plot, basemap } = panels[parent]!;
          const height = basemap?.credit?.strip.height ?? 0;
          if (height !== (this.#strips.get(parent)?.height ?? 0)) changed = true;
          if (height) this.#strips.set(parent, { room: plot.height + height, height });
          else this.#strips.delete(parent);
        }
        return changed;
      },

      beside: (k, plot) => {
        const { index, side, align, offset, measured } = this.#beside[k]!;
        const { width, height } = measured;
        const across = side === "top" || side === "bottom";
        // Each further from the plot than the legends of its side before it,
        // and where its `align` says along the plot. Beside the plot, those
        // after it take the room further out.
        let [nearer, farther] = [0, 0];
        this.#beside.forEach((other, j) => {
          if (other.index !== index || other.side !== side || j === k) return;
          const size = other.measured[across ? "height" : "width"] + LEGEND_GAP + other.offset;
          if (j < k) nearer += size;
          else farther += size;
        });
        const share = align === "start" ? 0 : align === "center" ? 0.5 : 1;
        const x = plot.x + share * (plot.width - width);
        const y = plot.y + share * (plot.height - height);
        const bottom = plot.y + plot.height + this.#under[index]!;
        if (side === "top")
          return measured.place(
            x,
            plot.y - this.#over[index]! - LEGEND_GAP - offset - height - nearer,
          );
        if (side === "bottom") return measured.place(x, bottom + LEGEND_GAP + offset + nearer);
        if (side === "left")
          return measured.place(plot.x - before[index]! + LEGEND_GAP + farther, y);
        return measured.place(
          plot.x + plot.width + after[index]! - LEGEND_GAP - width - farther,
          y,
        );
      },

      finish: (panels, views, chart, theme, ratio, paint) => {
        if (!layout.places.some(({ inset }) => inset)) return undefined;
        this.#apart();
        const viewOf = (i: number) => views.find(({ key }) => key === layout.order[i]);
        const scalesOf = (i: number) => {
          const frame = viewOf(i)?.inspector.frame;
          return frame && { x: frame.x, y: frame.y };
        };
        layout.places.forEach((place, i) => {
          const panel = panels[i]!;
          const view = viewOf(i);
          if (place.inset) {
            // An inset has a border of its own over what it covers.
            panel.cover = this.#box(i);
            panel.frame ??= {
              fill: undefined,
              stroke: theme.style.axisLine.stroke,
              strokeWidth: 1,
            };
            if (view) view.cover = panel.cover;
          }
          // The insets drawn over its plot: its own (insets stay inside their
          // parents' plots, so no other panel's reach it).
          const { plot } = panel;
          const boxes = layout.places.flatMap((other, j) =>
            other.parent === i ? [this.#box(j)] : [],
          );
          if (boxes.length > 0) {
            panel.reclip = (clip) => uncovered(clip, boxes);
            panel.visible = uncovered(plot, boxes);
            panel.cuts = panel.reclip(panel.clip ?? plot);
            // What it does not cut to its plot keeps off the boxes too.
            panel.keep = uncovered(chart, boxes);
            if (view) view.visible = panel.visible;
            // Its grid lines where their strokes, on pixels, keep clear of the boxes.
            // A line of one pixel is a device pixel wide on a canvas, and
            // snapped to a device pixel's center, moves by up to one.
            const half = ({ strokeWidth } = theme.style.grid) =>
              (strokeWidth === 1 ? Math.max(1, 1 / ratio) : strokeWidth) / 2 +
              1 / Math.min(1, ratio);
            panel.grids = panel.grids.map((batch) => ({
              ...batch,
              spans: batch.at.map((at) =>
                clearSpans(boxes, plot, batch.along === "x" ? "x" : "y", at, half(batch.paint)),
              ),
            }));
          }
          for (const [j, other] of layout.places.entries()) {
            const node = other.inset;
            if (other.parent !== i || !node?.spec.indicator) continue;
            const shown = indicator(
              node.spec,
              node.path,
              layout.order[j]!,
              scalesOf(i),
              scalesOf(j),
              this.#box(j),
              theme,
              paint,
            );
            // Over everything the parent panel paints.
            if (shown) panel.marks.push({ ...shown, zIndex: Number.MAX_VALUE });
          }
        });
        // Panels in cells, the navigator's strip among them, then each inset over them.
        const painted = [
          ...panels.filter((panel) => !panel.cover),
          ...panels.filter((panel) => panel.cover),
        ];
        this.#painted = painted.map(({ key, cover }) => ({ key, cover }));
        return painted;
      },

      yTitle: (i, plot, right, size) => {
        // At the outer edge of the room its axes take beside its plot:
        // marks' labels and legends there stand past it.
        const room = axes[+right]![i]! - size / 2;
        return {
          x: right ? plot.x + plot.width + room : plot.x - room,
          span: [plot.y + plot.height, plot.y],
        };
      },

      aside: (i, plot, beyond) => {
        // Legends beside a panel at the layout's sides stand past its axes,
        // before the chart's tracks for marks' labels; elsewhere past the
        // room it keeps for those.
        if (legends.left[i] && this.edge(i, false)) beyond[0] = plot.x - before[i]! + LEGEND_GAP;
        if (legends.right[i] && this.edge(i, true))
          beyond[1] = plot.x + plot.width + after[i]! - LEGEND_GAP;
      },

      xTitle: (_i, plot, titling) => {
        // Under each labeled panel's own labels.
        if (!titling.own) return undefined;
        const along = aligned(titling.align ?? "center", plot.x, plot.width);
        return {
          text: titling.own,
          x: along.at,
          anchor: along.anchor,
          y: plot.y + plot.height + titling.labels + titling.size / 2 + GAP,
        };
      },

      cells: (groupOf, withAxes, drawsY, start, end) => {
        // By axis: where it goes, of the panels it is not hidden in.
        const kept = new Map<object, boolean[]>();
        let guess: Float64Array | undefined;
        const place = (axis: ListedPlacing, along: "x" | "y") => {
          let found = kept.get(axis);
          if (!found) {
            const eligible = along === "x" ? withAxes : drawsY;
            const shown = eligible.map((drawn, j) => drawn && !axis.off?.[j]);
            found = labels(along, along === "y", groupOf(axis.scale, along), shown, axis.repeat);
            kept.set(axis, found);
          }
          return found;
        };
        return {
          top: (i, axis) => place(axis, "x")[i]!,
          last: (i, axis) => place(axis, "y")[i]!,
          width: (i) => {
            guess ??= this.#estimate(start, end);
            return guess[2 * i + 1]! - guess[2 * i]!;
          },
          within: (i) => {
            const down = this.#spans.y?.outer;
            return layout.places[i]?.inset && down ? [down[2 * i]!, down[2 * i + 1]!] : undefined;
          },
          edge: (i, end) => this.edge(i, end),
        };
      },
    };
  }

  /** Whether panel `key` of the last scene is under an inset at a point (see `PanelLayout.coveredAt`). */
  coveredAt(key: string, x: number, y: number): boolean {
    const painted = this.#painted;
    const at = painted.findIndex((panel) => panel.key === key);
    return painted.some(
      ({ cover }, k) =>
        k > at &&
        cover !== undefined &&
        x >= cover.x &&
        x <= cover.x + cover.width &&
        y >= cover.y &&
        y <= cover.y + cover.height,
    );
  }

  /**
   * Refuses insets whose boxes overlap but for one inside the other: an
   * inset covers its parent's data only, so insets side by side keep apart.
   */
  #apart(): void {
    const { places, order } = this.#layout;
    const within = (i: number, j: number): boolean => {
      for (let p = places[i]!.parent; p !== undefined; p = places[p]!.parent)
        if (p === j) return true;
      return false;
    };
    for (let i = 0; i < places.length; i++)
      for (let j = i + 1; j < places.length; j++) {
        if (!places[i]!.inset || !places[j]!.inset || within(i, j) || within(j, i)) continue;
        const [a, b] = [this.#box(i), this.#box(j)];
        if (
          Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1e-6 &&
          Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1e-6
        )
          throw new ChartError({
            code: "layout-failed",
            phase: "layout",
            path: places[j]!.inset!.path,
            panel: order[j],
            message: `${places[j]!.inset!.path}: inset "${order[j]}" overlaps inset "${order[i]}"; place them apart, or one inside the other`,
          });
      }
  }

  /** Panel `i`'s cell (an inset's box) as the last scene placed it. */
  #box(i: number): Rect {
    const x = this.#spans.x!.outer;
    const y = this.#spans.y!.outer;
    return {
      x: x[2 * i]!,
      y: y[2 * i]!,
      width: x[2 * i + 1]! - x[2 * i]!,
      height: y[2 * i + 1]! - y[2 * i]!,
    };
  }

  /** The room above panel `i`'s plot the last scene's legends there took, under its title. */
  lift(i: number): number {
    return this.#lifts[i] ?? 0;
  }

  /** Whether panel `i`'s cell starts (or with `end`, ends) where the layout does along x. */
  edge(i: number, end: boolean): boolean {
    const chain = this.#layout.places[i]!.chain;
    return (
      chain.length > 0 &&
      chain.every((f) => (end ? f.column1 === f.grid.columns.length : f.column0 === 0))
    );
  }

  /**
   * The gap between panel `i`'s cell and the next one before it (or with
   * `end`, after it): of the innermost grid where its cell has a neighbor
   * on that side.
   */
  #gutter(i: number, end: boolean): number {
    const chain = this.#layout.places[i]!.chain;
    for (let k = chain.length - 1; k >= 0; k--) {
      const f = chain[k]!;
      if (end ? f.column1 < f.grid.columns.length : f.column0 > 0) return f.grid.columnGap;
    }
    return 0;
  }

  /** Each panel's plot across from `start` to `end`, needing no room beside it: a first guess. */
  #estimate(start: number, end: number): Float64Array {
    const none = new Float64Array(this.#layout.order.length);
    const solved = solveAxis(this.#layout, "x", start, end, {
      before: none,
      after: none,
      least: 0,
    });
    return isShort(solved) ? new Float64Array(2 * none.length) : solved.plot;
  }

  /**
   * Places every panel's cell and plot along `axis` between `start` and
   * `end`, each panel needing `before` and `after` its plot: grids by the
   * solver, then insets on their parents' plots. With `keep` "grow", what
   * panels needed in the last scene of this layout stays the least they
   * get, so that plots do not move as labels change while data streams;
   * "frozen" places them as the last scene did. Insets placed on the chart
   * take its `size` along the axis. Panels that cannot fit are refused.
   */
  #place(
    axis: "x" | "y",
    start: number,
    end: number,
    before: Float64Array,
    after: Float64Array,
    keep: Keep,
    size: number,
    least: Float64Array,
    outer: readonly [number, number] | undefined,
    refuse: Refuse,
  ): Spans {
    const key = `${start} ${end}`;
    const kept = this.#kept[axis];
    // What panels needed stays in `before` and `after` while frozen too,
    // which measure what the layout needs of its own.
    if (keep !== "reset" && kept?.key === key)
      for (let i = 0; i < before.length; i++) {
        before[i] = Math.max(before[i]!, kept.before[i]!);
        after[i] = Math.max(after[i]!, kept.after[i]!);
      }
    const layout = this.#layout;
    const needs = { before, after, least };
    // Floors past what the layout takes of its own move its plots in; it
    // keeps its own room on each side, fixed tracks' room left over too,
    // or cannot hold them.
    if (outer) {
      const own = solveAxis(layout, axis, start, end, needs);
      let [lo, hi] = [Infinity, -Infinity];
      if (!isShort(own))
        layout.places.forEach(({ inset }, i) => {
          if (inset) return;
          lo = Math.min(lo, own.plot[2 * i]!);
          hi = Math.max(hi, own.plot[2 * i + 1]!);
        });
      this.#own = lo <= hi ? [lo - start, end - hi] : [0, 0];
      outer = [Math.max(outer[0], this.#own[0]!), Math.max(outer[1], this.#own[1]!)];
    }
    if (keep === "frozen" && kept && this.#spans[axis]) return this.#spans[axis];
    let solved = solveAxis(layout, axis, start, end, needs, outer);
    const word =
      axis === "x" ? ["width", "wider", "column", "across"] : ["height", "taller", "row", "down"];
    if (isShort(solved)) {
      const { fixed, needed } = solved;
      const error = new ChartError({
        code: "layout-failed",
        phase: "layout",
        ...(fixed && { panel: layout.order[fixed.panel] }),
        message: fixed
          ? `layout: panel "${layout.order[fixed.panel]}" needs a plot of ${Math.ceil(fixed.needed)} px ${word[3]}, and its ${word[2]} gives it ${Math.floor(fixed.size)} px; make the ${word[2]} larger`
          : `layout: needs at least ${Math.ceil(solved.needed)} px of ${word[0]} for its panels' plots, titles, and axes, and has ${Math.floor(end - start)} px; make the chart ${word[1]}, or use fewer fixed tracks, minimum sizes, or guides`,
      });
      if (fixed) throw error;
      refuse(error, needed - (end - start));
      const held = solveAxis(layout, axis, start, start + needed, needs, outer);
      if (isShort(held)) throw error;
      solved = held;
    }
    for (const [i, place] of layout.places.entries()) {
      const node = place.inset;
      if (!node) continue;
      const p = place.parent!;
      const first = solved.plot[2 * p]!;
      let last = solved.plot[2 * p + 1]!;
      const strip = axis === "y" && this.#strips.get(p);
      if (strip) {
        // A parent that is itself an inset may have shrunk. Refit its
        // credit in the new room before judging whether its children fit.
        if (Math.abs(last - first - strip.room) > 1e-6) this.#strips.delete(p);
        else last -= strip.height;
      }
      const span = insetSpan(node.spec, axis, first, last, 0, size, node.path);
      // Over its parent's data only: what else the parent and other panels
      // draw (axes, titles, legends, the pointer's marks) stays clear of it.
      const past = Math.max(first - span[0], span[1] - last);
      if (past > 1e-6)
        refuse(
          new ChartError({
            code: "layout-failed",
            phase: "layout",
            path: node.path,
            panel: layout.order[i],
            message: `${node.path}: inset "${layout.order[i]}" reaches outside its parent's plot ${word[3]}; place it inside the plot, or make it smaller`,
          }),
          past,
        );
      [solved.outer[2 * i], solved.outer[2 * i + 1]] = span;
      solved.plot[2 * i] = span[0] + before[i]!;
      solved.plot[2 * i + 1] = span[1] - after[i]!;
      const given = span[1] - span[0];
      const needed = before[i]! + after[i]! + least[i]!;
      // A share of its parent's plot grows by that share of what the plot gains.
      if (given < needed - 0.5)
        refuse(
          insetShort(node, layout.order[i]!, word[3]!, given, needed),
          ((needed - given) * (last - first)) / given,
        );
    }
    this.#kept[axis] = { key, before: before.slice(), after: after.slice() };
    this.#spans[axis] = solved;
    return solved;
  }
}

/** An inset too small for its plot and guides. */
function insetShort(
  node: NonNullable<PanelPlace["inset"]>,
  id: string,
  across: string,
  size: number,
  needed: number,
): ChartError {
  return new ChartError({
    code: "layout-failed",
    phase: "layout",
    path: node.path,
    panel: id,
    message: `${node.path}: inset "${id}" needs ${Math.ceil(needed)} px ${across} for its plot, title, and axes, and has ${Math.floor(size)} px; make it larger or hide its axes`,
  });
}
