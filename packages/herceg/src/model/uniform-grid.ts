// Where a facet's panels go: a uniform grid of `columns` by `rows`, panel i
// at row floor(i / columns) and column i % columns, rows sharing the height
// left for plots and columns the width (equally, or by weights), with one
// gap between rows and one between columns. The model places a chart of one
// panel itself, and subplots go where their layout puts them
// (model/panels.ts); this loads with facets.

import { aligned } from "../layout/place.ts";
import { LEAST_PLOT } from "./guides.ts";
import { EDGE, GAP } from "./legend.ts";
import {
  columnGap,
  type HorizontalPlacement,
  type HorizontalPlacing,
  type LentRoom,
  layoutFailed,
  leastHeight,
  leastOf,
  linesGiving,
  type PanelGrid,
  type PanelPlacement,
  type Refuse,
  refuse,
  rowGap,
  trackSizes,
  type VerticalPlacement,
  type VerticalPlacing,
  yReachOf,
} from "./panel-layout.ts";

/** Pixels between the last column's right y labels and a grid's row headers beside it. */
export const HEADER_GAP = 4;

/** What a chart's facet keeps from one placement to the next. */
export interface GridState {
  readonly lent: LentRoom;
  /** Where margins started in a scene laid out again for its legends' room, which is not to grow from its first try's. */
  from?: Pick<HorizontalPlacing, "keep" | "kept"> | undefined;
}

/**
 * The placement of `count` panels in `grid`, refusing panels too small with
 * `remedy` saying what to do.
 *
 * What the guides say of their axes' labels, past what the model would keep
 * for its own, refuses no panels. The whitespace between labels and the
 * plots beside them goes first, where that leaves every plot `LEAST_PLOT`
 * wide. Where labels have no space otherwise, and nothing beside them gives
 * way, rows and columns stand as close as they would without, and labels
 * that take more reach over the panels beside. Legends that can give
 * panels room do so before that (see `LentRoom`).
 */
export function uniformPlacement(
  grid: PanelGrid,
  count: number,
  remedy: string,
  state: GridState,
): PanelPlacement {
  const { lent, from } = state;
  state.from = undefined;
  lent.start();
  let started = from;
  const { columns } = grid;
  const placement = placementIn(grid, count, remedy);
  return {
    ...placement,
    vertical: linesGiving(placement.vertical, lent),
    horizontal(given) {
      started = (given.keep === "grow" && from) || given;
      const { keep, kept } = started;
      const h = { ...given, keep, kept };
      const { beside, sides, floors } = h;
      const last = h.final ? lent.refuse("x", floors) : refuse;
      if (!beside || keep === "frozen") return placement.horizontal(h, last);
      const { between, space } = beside;
      const place = (left: number, right: number, refusing = refuse, across = kept) =>
        placement.horizontal(
          { ...h, beside: { ...beside, between: [left, right] }, kept: across },
          refusing,
        );
      // The model's own labels, and axes elsewhere as wide as in the margins.
      const near = (after: boolean) => {
        const side = sides[after ? 1 : 0];
        const drawn = (after ? beside.after : beside.before).some(
          (axis, i) => axis && i % columns !== (after ? columns - 1 : 0),
        );
        return (
          (side.own ? columnGap(side.labeled, after, columns, side.room, 0) : 0) +
          (drawn ? beside[after ? "right" : "left"] : 0)
        );
      };
      const closer = [near(false), near(true)] as const;
      // The gap kept may be a wider one.
      const closest = () => place(...closer, last, { ...kept, columnGap: 0 });
      const lends = lent.lends(floors);
      // All that follows was tried, and only legends may give way.
      if (h.final) return lends ? place(...between, last) : closest();
      const spaced = () => place(between[0] + space[0], between[1] + space[1]);
      let refused: unknown;
      const attempt = (placing: () => HorizontalPlacement) => {
        try {
          return placing();
        } catch (error) {
          if (!layoutFailed(error)) throw error;
          refused = error;
          return undefined;
        }
      };
      const narrowest = ({ ws }: HorizontalPlacement) => Math.min(...ws);
      const placed = attempt(spaced);
      // How much wider the narrowest plot should be, which the whitespace may make up.
      const short = placed ? LEAST_PLOT - narrowest(placed) : 0;
      const whitespace = space[0] + space[1];
      if (placed && (short <= 0 || short > whitespace)) return placed;
      const close = whitespace ? attempt(() => place(...between)) : undefined;
      if (close && (!placed || narrowest(close) >= LEAST_PLOT)) return close;
      if (placed) return spaced();
      if (beside.gives || lends) throw refused;
      return attempt(() => place(...closer)) ?? closest();
    },

    flow: (place, _start, _end, fresh) => lent.flow(place, fresh),

    again() {
      if (!lent.again()) return false;
      state.from = started;
      return true;
    },
  };
}

/** The placement of a grid's panels as they are asked for, refused by what each call says. */
function placementIn(
  grid: PanelGrid,
  count: number,
  remedy: string,
): Omit<PanelPlacement, "vertical" | "horizontal" | "flow" | "again"> & {
  vertical(v: VerticalPlacing, refuse: Refuse): VerticalPlacement;
  horizontal(h: HorizontalPlacing, refuse: Refuse): HorizontalPlacement;
} {
  const { columns, rows, header, columnHeader, rowHeader } = grid;
  const rowOf = (i: number) => Math.floor(i / columns);
  // What placing the panels found, for their titles.
  let rowHeights: number[] = [];
  let between = 0;
  let widths: number[] = [];
  let offsets: number[] = [];
  let left = 0;
  let top = 0;
  // Where the lowest row's x titles go: above what the chart keeps under everything.
  let bottom = 0;
  // Each panel's least plot across, for the x labels it writes, as placing them down found.
  let wide: readonly number[] = [];
  // The room the right y labels and the guides' axes there take, which row headers stand past.
  let rightRoom = 0;
  /** The least of `tracks` tracks (rows, or columns), the most its panels need each (see `leastOf`). */
  const tracksLeast = (
    tracks: number,
    track: (i: number) => number,
    need: (i: number) => number,
  ) => {
    const least = new Array<number>(tracks).fill(1);
    for (let i = 0; i < count; i++) least[track(i)] = Math.max(least[track(i)]!, need(i));
    return least;
  };
  return {
    labels(along, after, _groupOf, eligible, repeat, own) {
      // x labels under the lowest panel with axes of each column; y labels
      // beside each row's first panel on the left, its last on the right;
      // with `repeat` "all", beside every panel.
      return eligible.map(
        (shows, i) =>
          shows &&
          (own ||
            repeat === "all" ||
            (along === "x"
              ? (grid.lowest?.[i] ?? i + columns >= count)
              : after
                ? i % columns === columns - 1 || i === count - 1
                : i % columns === 0)),
      );
    },

    vertical(v, refuse) {
      top = v.top;
      // Rows of panels leave room between them for what goes there (see
      // `rowGap`), and for both rows' y label boxes reaching into it, past
      // what goes between them (x labels too, then the next row's boxes).
      // Axes the guides list above the plots take room over the first row,
      // and between rows when the panels under them draw them too.
      let first = 0;
      let later = 0;
      v.over.forEach((room, i) => {
        if (rowOf(i) === 0) first = Math.max(first, room);
        else later = Math.max(later, room);
      });
      // The y labels at a row's ends reach into the room between rows as
      // painted, boxed or not (which `yOver` keeps room for only where the
      // guides do not say how far they reach).
      let reach = 0;
      for (let i = 0; i < count; i++) reach = Math.max(reach, yReachOf(v, i));
      between =
        Math.max(
          rowGap(grid, count, v.space) + (v.guided ? 0 : v.yOver),
          2 * reach - header + (grid.gap?.row ?? 0),
        ) + later;
      wide = Array.from({ length: count }, (_, i) => leastOf(v, i).across);
      // Rows share the height left for plots equally, or by the grid's
      // weights, each as tall as its y labels need at least, and a
      // navigator's strip goes under the x axis when they leave room for it.
      const least = tracksLeast(rows, rowOf, (i) => leastOf(v, i).down);
      let free =
        v.height - top - first - v.below - columnHeader - (rows - 1) * between - rows * header;
      const strip =
        v.strip ??
        (v.navigator
          ? v.navigator.room(free, count > 1 ? leastHeight(least, grid.rowWeights) : 0)
          : 0);
      free -= strip;
      bottom = v.height - v.head.lift - strip - (v.head.auto("bottom") ? 2 : 0);
      rowHeights = trackSizes(
        free,
        rows,
        grid.rowWeights,
        count,
        columns,
        v.room,
        remedy,
        least,
        refuse,
      );
      if (count === 1) rowHeights = rowHeights.map((h) => Math.max(10, h));
      const plotTop = top + first + columnHeader + header;
      const ys: number[] = [];
      const hs: number[] = [];
      for (let i = 0; i < count; i++) {
        const row = rowOf(i);
        let offset = 0;
        for (let r = 0; r < row; r++) offset += rowHeights[r]! + header + between;
        ys[i] = plotTop + offset;
        hs[i] = rowHeights[row]!;
      }
      return { ys, hs, top: plotTop, strip };
    },

    horizontal(h, refuse) {
      const { width, head, kept, keep, beside } = h;
      const edgeRoom = Math.floor(width / 4);
      const [leftSide, rightSide] = h.sides;
      const sameLayout = keep !== "reset";
      const frozen = keep === "frozen";
      // The widest label starts at the chart's edge inset, in line with the title.
      left =
        head.left +
        leftSide.room +
        (leftSide.room && leftSide.title) +
        (head.auto("left") ? EDGE : 0) +
        (beside?.left ?? 0);
      if (frozen) left = kept.left;
      else if (sameLayout) left = Math.max(left, kept.left);
      // The right labels decide the right margin, with a grid's row headers
      // and the right title beyond them.
      rightRoom = rightSide.room + (beside?.right ?? 0);
      let right =
        head.right +
        (rightRoom || rowHeader
          ? rightRoom +
            (rowHeader && rowHeader + GAP) +
            rightSide.title +
            (head.auto("right") ? EDGE : 0)
          : head.auto("right")
            ? 12
            : 0);
      if (frozen) right = kept.right;
      else if (sameLayout) right = Math.max(right, kept.right);
      // An alignment group's floors (see `HorizontalPlacing.floors`).
      const { floors } = h;
      const own = [left, right];
      if (floors)
        [left, right] = [
          Math.ceil(Math.max(left, floors[0])),
          Math.ceil(Math.max(right, floors[1])),
        ];
      // Between columns: the right labels of the panels before, and the left
      // ones of those after, when panels label their own, or what the
      // guides' axes take there in their place and beside them.
      const room = (side: typeof leftSide, after: boolean) =>
        beside
          ? beside.between[after ? 1 : 0]
          : side.own
            ? columnGap(side.labeled, after, columns, side.room, 0)
            : 0;
      // Marks' labels outside the plots right of panels before the last of
      // a row, and left of those after the first, beyond their y labels.
      const marks = [0, 0];
      for (let i = 0; i < count && columns > 1; i++) {
        const [before, after] = h.labels(i);
        if (i % columns > 0) marks[0] = Math.max(marks[0]!, before);
        if (i % columns < columns - 1) marks[1] = Math.max(marks[1]!, after);
      }
      const labelRoom =
        room(leftSide, false) +
        room(rightSide, true) +
        marks.reduce((sum, size) => sum + (size && size + GAP), 0);
      // A gap given replaces the whitespace beyond the labels' room.
      const given = grid.gap?.column;
      let gapAcross =
        columns > 1
          ? given !== undefined
            ? Math.max(labelRoom + given, sameLayout ? kept.columnGap : 0)
            : Math.max(16, labelRoom, sameLayout ? kept.columnGap : 0)
          : 0;
      if (frozen) gapAcross = kept.columnGap;
      const weighted = grid.columnWeights !== undefined;
      const xs: number[] = [];
      const ws: number[] = [];
      // Each column as wide as its x labels need at least.
      const least = tracksLeast(
        columns,
        (i) => i % columns,
        (i) => wide[i]!,
      );
      // How far columns short of room reach past the chart (see `LentRoom`).
      let past = 0;
      const layoutColumns = () => {
        const free = width - left - right - (columns - 1) * gapAcross;
        widths = trackSizes(
          free,
          columns,
          grid.columnWeights,
          count,
          columns,
          h.room,
          remedy,
          least,
          refuse,
        );
        past = widths.reduce((sum, w) => sum + w, 0) - free;
        if (count === 1) widths = widths.map((w) => Math.max(10, w));
        // Where each column starts, from `left`; equal columns a whole step apart.
        offsets = widths.map((_, c) => (weighted ? 0 : c * (widths[0]! + gapAcross)));
        for (let c = 1; weighted && c < columns; c++)
          offsets[c] = offsets[c - 1]! + widths[c - 1]! + gapAcross;
        for (let i = 0; i < count; i++) {
          xs[i] = left + offsets[i % columns]!;
          ws[i] = widths[i % columns]!;
        }
        h.plan(left, ws);
      };
      layoutColumns();
      // Widen until the labels fit or the limits are reached: the margins if
      // the first or last label would be clipped, and the gap between columns
      // if labels at the edges of neighboring panels would meet, by up to a
      // quarter of the width each, so that labels that cannot fit do not
      // squeeze the plots away. Whatever still needs more after a few passes
      // goes straight to its limit, so the margins kept for the next scene
      // are ones that scene keeps too.
      // How far the end labels last passed the chart's sides: under 0 where they fit.
      let overflow = [-Infinity, -Infinity];
      for (let pass = 0; pass < 10 && h.widens && !frozen; pass++) {
        // How far labeled panels' labels pass the chart's sides, and reach
        // past their panels' sides into the gaps between columns.
        let overflowLeft = -Infinity;
        let overflowRight = -Infinity;
        let spillLeft = 0;
        let spillRight = 0;
        let labeled = false;
        for (let i = 0; i < count; i++) {
          const column = i % columns;
          const end = h.ends(i, widths[column]!);
          if (!end) continue;
          labeled = true;
          const [firstStart, lastEnd] = end;
          // At the chart's sides, labels may stand under marks' labels'
          // tracks (see `AxesState.head`).
          if (column > 0) spillLeft = Math.max(spillLeft, left - firstStart);
          else
            overflowLeft = Math.max(
              overflowLeft,
              head.outerInset[0] + (head.auto("left") ? 2 : 0) - firstStart,
            );
          if (column < columns - 1)
            spillRight = Math.max(spillRight, lastEnd - (left + widths[column]!));
          else
            overflowRight = Math.max(
              overflowRight,
              lastEnd +
                offsets[column]! -
                (width + past - head.outerInset[1] - (head.auto("right") ? 2 : 0)),
            );
        }
        if (!labeled) break;
        overflow = [overflowLeft, overflowRight];
        const spill = spillRight + spillLeft;
        const widen = (current: number, need: number) =>
          need <= current
            ? current
            : Math.max(current, pass < 3 ? Math.min(need, edgeRoom) : edgeRoom);
        const nextLeft = overflowLeft > 0.5 ? widen(left, left + Math.ceil(overflowLeft)) : left;
        const nextRight =
          overflowRight > 0.5 ? widen(right, right + Math.ceil(overflowRight)) : right;
        // Panels with their own y labels need room for those and the x
        // labels that reach past the panel before them, and the gap given
        // beyond both, or else some whitespace where neither takes any.
        const beyond = given !== undefined ? labelRoom + given : labelRoom || 8;
        const nextGap = columns > 1 ? widen(gapAcross, Math.ceil(spill) + beyond) : 0;
        if (nextLeft === left && nextRight === right && nextGap === gapAcross) break;
        left = nextLeft;
        right = nextRight;
        gapAcross = nextGap;
        layoutColumns();
      }
      // Under a floor, what the grid would take at the widths drawn: its
      // own room, or as far as its end labels reach, as it would widen.
      const needs =
        floors &&
        [left, right].map((m, s) =>
          m > floors[s]! ? m : Math.max(own[s]!, Math.min(Math.ceil(m + overflow[s]!), edgeRoom)),
        );
      return {
        xs,
        ws,
        left,
        kept: { left: needs?.[0] ?? left, right: needs?.[1] ?? right, columnGap: gapAcross },
        needs,
      };
    },

    edge(i, end) {
      const column = i % columns;
      return end ? column === columns - 1 : column === 0;
    },

    aside(i, plot, beyond) {
      // A row's header beside its last panel (see `Facet.headers`), short of a right y title.
      if (rowHeader && i % columns === columns - 1)
        beyond[1] = Math.max(beyond[1]!, plot.x + plot.width + rightRoom + rowHeader + HEADER_GAP);
    },

    yTitle(_i, _plot, right, size, chart) {
      // Once for the chart: at its edge, centered along the grid.
      const edge = size / 2 + (chart.auto ? 2 : 0);
      const bottom = top + rowHeights.reduce((sum, h) => sum + h, 0);
      return {
        x: right ? chart.width - chart.right - edge : chart.left + edge,
        span: [bottom + rows * header + (rows - 1) * between, top],
      };
    },

    xTitle(i, plot, titling) {
      // Each x scale's title goes once, under the last panel labeled with
      // it: centered under the grid when every panel shares x, else under
      // its panel's column, or for a row's scale under all the row's panels.
      const { text } = titling;
      if (!text) return undefined;
      const rowEnd = Math.min(count, (rowOf(i) + 1) * columns) - 1;
      const end = left + offsets[rowEnd % columns]! + widths[rowEnd % columns]!;
      const gridEnd = left + offsets[columns - 1]! + widths[columns - 1]!;
      const [from, to] =
        titling.scope !== "chart"
          ? titling.scope === "row"
            ? [left, end]
            : [plot.x, plot.x + plot.width]
          : [left, gridEnd];
      const along = aligned(titling.align ?? "center", from, to - from);
      return {
        text,
        x: along.at,
        anchor: along.anchor,
        y:
          rowOf(i) === rows - 1
            ? bottom - titling.size / 2
            : plot.y + plot.height + titling.labels + titling.size / 2 + GAP,
      };
    },
  };
}
