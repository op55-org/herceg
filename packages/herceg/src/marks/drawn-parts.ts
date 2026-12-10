// What each primitive of a drawn-mark record draws (marks/drawn.ts): rows
// that bars and points record per primitive, a point cloud's positions,
// and through marks' own `partOf`, traces, groups, and annotations' rows.
// Pickers load this module; charts that draw without one never do. What it
// reads series and traces with is the chart's code, handed in (`PartKit`),
// so that a picker's chunk imports none of the chart's modules.

import type { Table } from "../data/table.ts";
import { groupKey } from "../model/items.ts";
import type { PointGeometry } from "../scene/scene.ts";
import type { Curve } from "../spec/spec.ts";
import {
  type DrawnMark,
  type DrawnPart,
  madeIn,
  type PartBuilders,
  rowsOfDrawn,
  type TraceReading,
  tracedBy,
} from "./drawn.ts";
import type { Frame, Mark } from "./mark.ts";
import type { placeAt, rowOf, Series } from "./series.ts";

/** The chart's code parts are read with, handed in (see the top). */
export interface PartKit {
  rowOf: typeof rowOf;
  placeAt: typeof placeAt;
}

/**
 * What primitive `index` of `drawn.geometry[g]` draws, `mark` having drawn
 * it, followed back through copies to the geometry it was made in: the
 * row bars and points record for each, a cloud's row, a marker's
 * observation; what the mark says, where it says (`Mark.partOf`); else for
 * a line or area, a trace of its series along the mark's axis. Undefined
 * for primitives of no item.
 */
export type PartOf = (
  mark: Mark,
  drawn: DrawnMark,
  g: number,
  index: number,
  at?: { x: number; y: number },
) => DrawnPart | undefined;

/** What reads drawn-mark records' primitives: `partOf`, the series a geometry draws, and where a row is in one. */
export interface PartReader {
  partOf: PartOf;
  seriesOf: PartBuilders["seriesOf"];
  /** Where table row `row` is in `s`, or -1. */
  positionOf(s: Series, row: number): number;
}

/**
 * By rows arrays, the length they were read at and whether they ascend
 * there: a row a search misses is then not among them. Arrays of rows are
 * new when their order changes (a view's positions are copied per
 * revision, drawn rows written per geometry); rows kept as a table streams
 * are appended and shifted, which keeps them ascending.
 */
const ascending = /* @__PURE__ */ new WeakMap<Uint32Array, [length: number, up: boolean]>();

/** Whether `rows`' first `length` ascend, as a table's do in a series or a drawing of no order of its own. */
export function ascends(rows: Uint32Array, length: number): boolean {
  const known = ascending.get(rows);
  if (known?.[0] === length) return known[1];
  let up = true;
  for (let k = 1; up && k < length; k++) up = rows[k - 1]! < rows[k]!;
  ascending.set(rows, [length, up]);
  return up;
}

/** A `PartReader` reading with `kit`. */
export function partReader(kit: PartKit): PartReader {
  const { rowOf, placeAt } = kit;
  const partOf: PartOf = (mark, drawn, g, painted, at) => {
    if (!drawn.geometry[g] || !(painted >= 0)) return undefined;
    const [geometry, index] = madeIn(drawn.geometry[g], painted);
    const rows = rowsOfDrawn(geometry);
    if (rows)
      return index < ((geometry as { count?: number }).count ?? rows.length)
        ? parts.row(drawn, geometry, mark.table!, rows[index]!)
        : undefined;
    const cloud = (geometry as PointGeometry).cloud;
    if (geometry.kind === "point" && cloud) {
      const position = cloud.start + index;
      if (position >= cloud.end) return undefined;
      // A cloud draws rows of its own (a highlight's), or its series' positions.
      const s = parts.seriesOf(drawn, geometry);
      const row = cloud.rows ? cloud.rows[position]! : s ? rowOf(s, position) : position;
      return parts.row(drawn, geometry, mark.table!, row);
    }
    const s = parts.seriesOf(drawn, geometry);
    const markers = s?.features?.markerRows?.(geometry);
    if (markers)
      return index < markers.length
        ? parts.row(drawn, geometry, mark.table!, markers[index]!)
        : undefined;
    if (mark.partOf) return mark.partOf(drawn, geometry, index, parts, at);
    const { frame } = drawn;
    const along = mark.tooltip;
    if (!s || !frame || (along !== "x" && along !== "y")) return undefined;
    if (geometry.kind !== "line" && geometry.kind !== "area") return undefined;
    // A highlight's selected values are traced from a masked copy of the series.
    const traced = tracedBy(geometry);
    // Rows in bands are drawn in band order; a dodged series' shift moves no point out.
    const banded = frame[along].bandwidth !== undefined;
    const sorted = banded || (along === "x" ? s.sorted : (s.ySorted ?? false));
    const curve = (mark.spec as { curve?: Curve }).curve;
    const unsorted = sorted ? undefined : { curve };
    if (geometry.kind === "area") {
      const stacked = Boolean((mark.spec as { stack?: unknown }).stack);
      const values = along === "x" ? frame.y : frame.x;
      const edges = traced ?? s;
      return tracePart(s, {
        along,
        frame,
        lower: along === "x" ? edges.y0 : edges.x0,
        lowZero: stacked && values.type === "log",
        unsorted,
        traced,
      });
    }
    return tracePart(s, { along, frame, unsorted, traced });
  };

  const parts: PartBuilders = {
    seriesOf(drawn, geometry) {
      const base = (geometry.of ?? geometry.key).split("\u0001")[0]!;
      return (
        drawn.series.find((s) => s.key === base) ??
        drawn.series.find((s) => s.key === base.slice(0, base.lastIndexOf("|")))
      );
    },
    row(drawn, geometry, table, row) {
      const s = parts.seriesOf(drawn, geometry);
      const position = s ? positionIn(s, row) : -1;
      return {
        kind: "row",
        table,
        position: row,
        series: s && position >= 0 ? { series: s, position } : undefined,
      };
    },
    annotation(drawn, table: Table | undefined, row) {
      return table
        ? { kind: "row", table, position: row }
        : { kind: "group", key: groupKey(drawn.mark, [], [row]) };
    },
    group(drawn, keyParts, names, point) {
      return { kind: "group", key: groupKey(drawn.mark, keyParts, names), point };
    },
    trace: tracePart,
  };

  /** Where table row `row` is in `s`, or -1: by binary search where its rows ascend. */
  function positionIn(s: Series, row: number): number {
    const { rows } = s;
    if (!rows) return row < s.length ? row : -1;
    let lo = 0;
    let hi = s.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid]! < row) lo = mid + 1;
      else hi = mid;
    }
    if (lo < s.length && rows[lo] === row) return lo;
    // A view's rows may be in an order of its own, as may a mark's (band order).
    if (ascends(rows, s.length)) return -1;
    for (let k = 0; k < s.length; k++) if (rows[k] === row) return k;
    return -1;
  }

  /**
   * The trace part of a line's or area's path drawing `s`: rows the series'
   * predicates keep and the frame can place, in runs nothing breaks, read
   * of the series as traced (`reading.traced`, else `s`).
   */
  function tracePart(s: Series, reading: TraceReading): DrawnPart {
    const { along, frame, lower, lowZero, unsorted } = reading;
    const traced = reading.traced ?? s;
    const values = along === "x" ? frame.y : frame.x;
    // A value drawable on the axis of values: stacks on log axes draw zeros at its low end.
    const value = (v: number) => placeable(values, v) || (lowZero === true && v === 0);
    // Series hold the chart's x and y whichever way they run; positions in
    // bands are band indices, -1 for none.
    const drawable = (row: number) => {
      const x = traced.x[row]!;
      const y = traced.y[row]!;
      if (
        !(along === "x"
          ? frame.x.bandwidth !== undefined
            ? x >= 0
            : placeable(frame.x, x)
          : value(x))
      )
        return false;
      if (
        !(along === "y"
          ? frame.y.bandwidth !== undefined
            ? y >= 0
            : placeable(frame.y, y)
          : value(y))
      )
        return false;
      if (hidden(row)) return false;
      return lower === undefined || value(lower[row]!);
    };
    // Rows a break of the time axis hides: not drawn, but joining what is either side.
    const hidden = (row: number) => frame.x.breaks?.hides(s.x[row]!) === true;
    const kept = s.features?.drawn;
    const eligible = (row: number) => (kept ? kept(row) : true) && drawable(row);
    const ends = traced.features?.pathEnds?.(traced, frame);
    let positions: Int32Array | undefined;
    let worked = !unsorted;
    // A stack's layer whose rows do not ascend stacked through them in order;
    // a panel's bands in rows' order draw the series in the order of their places.
    const order = byPlace(s, along, s.edges?.positionOrder);
    const placeOf = (row: number) => (order ? order.indexOf(row) : positionIn(s, row));
    const rowAt = (k: number) => (order ? order[k]! : rowOf(s, k));
    return {
      kind: "trace",
      series: s,
      along,
      order,
      eligible,
      sameRun(a, b) {
        let from = placeOf(a);
        let to = placeOf(b);
        if (from < 0 || to < 0) return false;
        if (from > to) [from, to] = [to, from];
        for (let k = from; k <= to; k++) {
          const row = rowAt(k);
          // Tracing passes over rows breaks hide, joining their neighbors.
          if (hidden(row)) continue;
          if (!eligible(row)) return false;
          if (k < to && ends?.(row, 1)) return false;
        }
        return true;
      },
      get positions() {
        if (!worked) positions = tracedPositions(traced, frame, along, unsorted!.curve, drawable);
        worked = true;
        return positions;
      },
    };
  }

  /**
   * Rows (those of `order`, else the series') in the order of their places
   * along `along`, where a panel places its bands in an order of their own
   * (the rows'): as lines and areas there are drawn. Else `order`.
   */
  function byPlace(
    s: Series,
    along: "x" | "y",
    order: Uint32Array | undefined,
  ): Uint32Array | undefined {
    if (s.places?.[along]?.ascending !== false) return order;
    const rows = Array.from({ length: order ? order.length : s.length }, (_, k) =>
      order ? order[k]! : rowOf(s, k),
    );
    // Stable: rows at one place stay in the series' order.
    return Uint32Array.from(rows.sort((a, b) => placeAt(s, along, a) - placeAt(s, along, b)));
  }

  function placeable(scale: Frame["x"], value: number): boolean {
    return Number.isFinite(value) && (scale.type !== "log" || value > 0);
  }

  /**
   * For a series traced unsorted (no level of detail), as `tracePath`
   * traces it: the position in the series of each point of its path, a
   * vertex a step inserts taking the position of the observation it leaves.
   * Unsorted series are traced whole: rows a break of the time axis hides
   * are passed over, and a row its scales cannot place (`drawable`) ends a
   * run. Undefined for monotone curves, copies of points (bands of a panel,
   * breaks along y), and series whose features trace them (`where` and
   * `continuity` add crossings).
   */
  function tracedPositions(
    s: Series,
    frame: Frame,
    along: "x" | "y",
    curve: Curve | undefined,
    drawable: (row: number) => boolean,
  ): Int32Array | undefined {
    // Points tracing copies (as `copiesPoints` says: bands of a panel, breaks along y).
    const copied = s.places?.[along] !== undefined || (along === "y" && !!frame.x.breaks);
    if (curve === "monotone" || s.features?.trace || copied) return undefined;
    const steps = curve === "step" ? 2 : curve === "step-before" || curve === "step-after" ? 1 : 0;
    const out: number[] = [];
    let previous = -1;
    for (let k = 0; k < s.length; k++) {
      const row = rowOf(s, k);
      if (frame.x.breaks?.hides(s.x[row]!)) continue;
      if (!drawable(row)) {
        previous = -1;
        continue;
      }
      if (previous >= 0) for (let step = 0; step < steps; step++) out.push(previous);
      out.push(k);
      previous = k;
    }
    return Int32Array.from(out);
  }

  return { partOf, seriesOf: parts.seriesOf, positionOf: positionIn };
}
