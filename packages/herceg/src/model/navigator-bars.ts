import { rectDrawing } from "../draw/rect.ts";
import type { BarEnds, BarMark } from "../marks/bar.ts";
import type { Frame, MarkKey } from "../marks/mark.ts";
import { rowOf, type Series } from "../marks/series.ts";
import { alphaOf } from "../scale/alpha.ts";
import type { Geometry, RectGeometry } from "../scene/scene.ts";
import type { RowPaint } from "./features.ts";

/**
 * Dense bars as one envelope per intersected CSS column and side of zero.
 * Placement determines coverage; the extreme bar supplies the color. Stacks
 * keep every segment at the position reaching the extreme, rather than
 * adding maxima from different positions. Ties keep the first series/row.
 */
export function overviewBars(
  mark: BarMark,
  series: readonly Series[],
  frame: Frame,
  key: MarkKey,
): Geometry[] {
  const visible = series.filter((s) => !frame.hidden.has(s.key));
  const ranges = visible.map((s) => mark.range(s, frame));
  const columns = Math.ceil(frame.plot.width);
  if (ranges.reduce((n, [start, end]) => n + end - start, 0) < columns * 2)
    return mark.geometry(series, frame);

  const { x, y, plot } = frame;
  const { width, offset } = mark.placement(visible, x, frame, true);
  // Keep only a bounded prefix of exact rectangles while determining density.
  // A missing-heavy source is walked once, without table-sized output buffers.
  const exact = visible.map(() => [] as number[]);
  const rows = visible.map(() => [] as number[]);
  const threshold = columns * 2;
  let drawable = 0;
  const winners = frame.doubles(String(key), "bar-overview", columns * 2 * 4);
  winners.fill(0, 0, columns * 2 * 4);
  const zero = y.type === "log" ? y.range[0] : y.map(0);
  // Match full geometry's float coordinates, including clipped edges.
  const pixelWidth = Math.fround(width);
  const rightEdge = plot.x + plot.width;
  const bottomEdge = plot.y + plot.height;
  /**
   * Where a bar shows, and the columns it crosses, up to `last` (an object
   * reused by the next call); undefined out of view.
   */
  const crossed = { left: 0, top: 0, height: 0, first: 0, last: 0 };
  const boxOf = ({ center, tip, root }: BarEnds, displacement: number) => {
    const left = Math.fround(center + displacement);
    const top = Math.fround(Math.min(tip, root));
    const height = Math.fround(Math.abs(tip - root));
    if (!intersects(left, top, pixelWidth, height, plot.x, plot.y, rightEdge, bottomEdge))
      return undefined;
    crossed.first = Math.max(0, Math.floor(left - plot.x));
    crossed.last = Math.min(columns, Math.ceil(left + pixelWidth - plot.x));
    [crossed.left, crossed.top, crossed.height] = [left, top, height];
    return crossed;
  };
  const { spec } = mark;
  for (let i = 0; i < visible.length; i++) {
    const s = visible[i]!;
    const [start, end] = ranges[i]!;
    const displacement = offset(s);
    // Bars drawn without fill win no column, so the strip shows what draws
    // (sparse bars are drawn as the mark draws them, outlines too).
    const looks = spec.stack ? undefined : s.features?.rows;
    const alpha = (look: RowPaint | undefined) =>
      alphaOf(look?.fill ?? s.color) *
      (look?.fillOpacity ?? spec.fillOpacity ?? 1) *
      (look?.opacity ?? spec.opacity ?? 1);
    const clear = spec.stack
      ? undefined
      : (looks?.paints ?? [undefined]).map((l) => alpha(l) === 0);
    for (let k = start; k < end; k++) {
      const row = rowOf(s, k);
      // The strip only accepts vertical bars. Reject missing tips before
      // calling placement logic, especially for mostly missing columns.
      if (!Number.isFinite(s.y[row]!)) continue;
      const ends = mark.ends(s, row, x, y);
      if (!ends) continue;
      const box = boxOf(ends, displacement);
      if (!box) continue;
      const { tip, at } = ends;
      if (drawable < threshold) {
        exact[i]!.push(box.left, box.top, pixelWidth, box.height);
        rows[i]!.push(row);
      }
      drawable++;
      if (clear?.[looks ? looks.of(row) : 0]) continue;
      const side = tip < zero ? 0 : 1;
      const distance = Math.abs(tip - zero);
      for (let column = box.first; column < box.last; column++) {
        const slot = (column * 2 + side) * 4;
        if (distance > winners[slot]!) {
          winners[slot] = distance;
          winners[slot + 1] = at;
          winners[slot + 2] = i;
          winners[slot + 3] = row;
        }
      }
    }
  }
  if (drawable < threshold) {
    // Labels and corner metadata use the full mark's authoring logic, over
    // just the retained rows rather than another walk of the source table.
    // So do looks of their own (the feature compiler's) and outlines.
    const styled =
      spec.stroke !== undefined ||
      spec.strokeWidth !== undefined ||
      visible.some((s) => s.features?.rows);
    if (spec.labels || frame.theme.style.bar.radius > 0 || frame.keyed || styled) {
      // Keep hidden series in place: label turns use the complete series order
      // when the strip places one mark's labels across its facets.
      let i = 0;
      return mark.geometry(
        series.map((s) => {
          if (frame.hidden.has(s.key)) return s;
          const kept = rows[i++]!;
          return { ...s, whole: s.whole ?? s, rows: Uint32Array.from(kept), length: kept.length };
        }),
        frame,
      );
    }
    return visible.map((s, i) => {
      const rects = frame.floats(s.key, "bar-overview-exact", exact[i]!.length);
      rects.set(exact[i]!);
      return {
        kind: "rect",
        draw: rectDrawing,
        key: s.key,
        fill: s.color,
        fillOpacity: (spec.fillOpacity ?? 1) * (spec.opacity ?? 1),
        rects,
        count: exact[i]!.length / 4,
      };
    });
  }

  const out: RectGeometry[] = [];
  const selected = new Map<number, number[]>();
  if (!mark.spec.stack) {
    for (let slot = 0; slot < columns * 2 * 4; slot += 4) {
      if (!(winners[slot]! > 0)) continue;
      const index = winners[slot + 2]!;
      const slots = selected.get(index) ?? [];
      if (!selected.has(index)) selected.set(index, slots);
      slots.push(slot);
    }
  }
  // Shared scratch for one layer's segments at the chosen stack positions.
  // Repeated rows at a position may be segments of the same series: merge
  // their touching intervals instead of emitting unbounded rectangles.
  const segments = mark.spec.stack
    ? frame.doubles(String(key), "bar-overview-segments", columns * 2 * 2)
    : undefined;
  segments?.fill(Number.NaN, 0, columns * 2 * 2);
  visible.forEach((s, i) => {
    const slots = mark.spec.stack ? [] : selected.get(i);
    if (!slots) return;
    // Bars of looks of their own (the feature compiler's) draw each look's
    // winners apart, in its paint: a stack's segment takes its first row's.
    const looks = s.features?.rows;
    const stacked = new Map<number, number>();
    if (mark.spec.stack) {
      const [start, end] = ranges[i]!;
      const displacement = offset(s);
      for (let k = start; k < end; k++) {
        const ends = mark.ends(s, rowOf(s, k), x, y);
        if (!ends) continue;
        const box = boxOf(ends, displacement);
        if (!box) continue;
        const { tip, root, at } = ends;
        const side = tip < zero ? 0 : 1;
        for (let column = box.first; column < box.last; column++) {
          const winner = (column * 2 + side) * 4;
          if (!(winners[winner]! > 0 && at === winners[winner + 1])) continue;
          const slot = (column * 2 + side) * 2;
          if (Number.isNaN(segments![slot])) {
            slots.push(slot);
            if (looks) stacked.set(slot, looks.of(rowOf(s, k)));
            segments![slot] = Math.min(tip, root);
            segments![slot + 1] = Math.max(tip, root);
          } else {
            segments![slot] = Math.min(segments![slot]!, tip, root);
            segments![slot + 1] = Math.max(segments![slot + 1]!, tip, root);
          }
        }
      }
    }
    if (slots.length === 0) return;
    const lookOf = (slot: number) =>
      !looks ? 0 : spec.stack ? stacked.get(slot)! : looks.of(winners[slot + 3]!);
    const parts = looks?.paints.length ?? 1;
    const sizes = new Uint32Array(parts);
    for (const slot of slots) sizes[lookOf(slot)]!++;
    for (let part = 0; part < parts; part++) {
      if (sizes[part] === 0) continue;
      const key = part === 0 ? s.key : `${s.key}|${part}`;
      // Allocate only emitted rectangles, including for sparse stack layers
      // and per-row series colors. Empty layers retain no rectangle buffer.
      const rects = frame.floats(key, "bar-overview-rect", sizes[part]! * 4);
      let count = 0;
      for (const slot of slots) {
        if (lookOf(slot) !== part) continue;
        const ends = spec.stack ? undefined : mark.ends(s, winners[slot + 3]!, x, y)!;
        const top = ends ? Math.min(ends.tip, ends.root) : segments![slot]!;
        const bottom = ends ? Math.max(ends.tip, ends.root) : segments![slot + 1]!;
        const column = Math.floor(slot / (spec.stack ? 4 : 8));
        const offset = count++ * 4;
        rects[offset] = plot.x + column;
        rects[offset + 1] = top;
        rects[offset + 2] = Math.min(1, plot.width - column);
        rects[offset + 3] = bottom - top;
      }
      const look = looks?.paints[part];
      out.push({
        kind: "rect",
        draw: rectDrawing,
        key,
        fill: look?.fill ?? s.color,
        fillOpacity:
          (look?.fillOpacity ?? spec.fillOpacity ?? 1) * (look?.opacity ?? spec.opacity ?? 1),
        rects,
        count,
      });
    }
    if (segments) for (const slot of slots) segments[slot] = Number.NaN;
  });
  return out;
}

/** The nonempty part of a full bar's rectangle can paint inside the strip. */
function intersects(
  left: number,
  top: number,
  width: number,
  height: number,
  x: number,
  y: number,
  right: number,
  bottom: number,
): boolean {
  return (
    width > 0 && height > 0 && left < right && left + width > x && top < bottom && top + height > y
  );
}
