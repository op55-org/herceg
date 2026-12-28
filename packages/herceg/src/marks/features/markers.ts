// Markers: a symbol at each observation a line draws, as point geometry
// (which every renderer draws: PDF reads its fields), drawn here in SVG
// and on a canvas from the symbols' shapes, with the chart's markup
// helpers handed in (see `GuideKit`).

import { type SymbolName, vertices } from "../../draw/symbol-shapes.ts";
import type { GuideKit } from "../../model/guides.ts";
import type { Drawing, PointGeometry, SvgElement } from "../../scene/scene.ts";

/** A marker's radius by default, in pixels. */
export const MARKER_RADIUS = 3;

const drawings = new WeakMap<GuideKit, Drawing<PointGeometry>>();

/** SVG path data of a symbol of radius `r` at (x, y), as `symbolPath` writes it. */
export function markerPath(
  { n }: GuideKit,
  symbol: SymbolName,
  x: number,
  y: number,
  r: number,
): string {
  if (symbol === "circle") {
    // Across twice the radius as written (see draw/symbols.ts).
    const radius = n(r);
    const d = n(+radius * 2);
    return `M${n(x - r)} ${n(y)}a${radius} ${radius} 0 1 1 ${d} 0a${radius} ${radius} 0 1 1 -${d} 0`;
  }
  const v = vertices(symbol);
  let d = `M${n(x + v[0]! * r)} ${n(y + v[1]! * r)}`;
  for (let i = 2; i < v.length; i += 2) d += `L${n(x + v[i]! * r)} ${n(y + v[i + 1]! * r)}`;
  return `${d}Z`;
}

/** The drawing of markers, made once per kit. */
export function markerDrawing(kit: GuideKit): Drawing<PointGeometry> {
  let drawing = drawings.get(kit);
  if (drawing) return drawing;
  const elements = (mark: PointGeometry): SvgElement[] => {
    const c = mark.coords;
    let d = "";
    for (let i = 0; i < mark.count; i++)
      d += markerPath(kit, mark.symbol, c[i * 2]!, c[i * 2 + 1]!, mark.radius);
    const attributes: Record<string, string> = { d, fill: mark.fill };
    if (mark.fillOpacity !== 1) attributes["fill-opacity"] = String(mark.fillOpacity);
    const ring = mark.ring;
    if (ring) {
      attributes.stroke = ring.color;
      attributes["stroke-width"] = String(ring.width);
      attributes["stroke-linejoin"] = "round";
      if (ring.opacity !== undefined) attributes["stroke-opacity"] = String(ring.opacity);
    }
    return [{ tag: "path", attributes }];
  };
  drawing = {
    size: (mark) => mark.count,
    elements,
    svg: (mark) => kit.markupOf(elements(mark)),
    canvas(context, mark) {
      const c = mark.coords;
      const r = mark.radius;
      const ring = mark.ring;
      const alpha = context.globalAlpha;
      const fillAlpha = alpha * mark.fillOpacity;
      const ringAlpha = ring ? alpha * (ring.opacity ?? 1) : 1;
      context.fillStyle = mark.fill;
      if (ring) context.strokeStyle = ring.color;
      // Opaque ones are drawn as many a path as Chrome paints: none of one
      // of over 16 MiB (see render/large.ts), 153,000 crosses. A canvas
      // writes opaque styles as hex.
      const opaque =
        fillAlpha * ringAlpha === 1 &&
        /^#[^r]*$/.test(`${context.fillStyle}${ring ? context.strokeStyle : ""}`);
      const bytes = mark.symbol === "circle" ? 93 : vertices(mark.symbol).length * 4.5 + 1;
      const longest = 2 ** 24 - 2 ** 17;
      const most =
        opaque && mark.count * bytes > longest ? Math.floor(longest / bytes / 25) * 25 : mark.count;
      const paths: Path2D[] = [];
      // Markers only filled are left open, which the fill closes; ringed
      // ones closed, in paths of 25 joined into one, as polygons' rings are
      // (see `RINGS` in draw/polygons.ts). Circles are arcs, never closed,
      // and never joined: WebKit strokes arcs joined from parts a little apart.
      const size = ring && mark.symbol !== "circle" ? 25 : most;
      for (let at = 0; at < mark.count; at += size) {
        const part = new Path2D();
        for (let i = at; i < Math.min(mark.count, at + size); i++) {
          const x = c[i * 2]!;
          const y = c[i * 2 + 1]!;
          if (mark.symbol === "circle") {
            part.moveTo(x + r, y);
            part.arc(x, y, r, 0, Math.PI * 2);
            continue;
          }
          const v = vertices(mark.symbol);
          part.moveTo(x + v[0]! * r, y + v[1]! * r);
          for (let j = 2; j < v.length; j += 2) part.lineTo(x + v[j]! * r, y + v[j + 1]! * r);
          if (ring) part.closePath();
        }
        if (at % most) paths.at(-1)!.addPath(part);
        else paths.push(part);
      }
      context.globalAlpha = fillAlpha;
      for (const path of paths) context.fill(path);
      if (ring) {
        context.globalAlpha = ringAlpha;
        context.lineWidth = ring.width;
        context.lineJoin = "round";
        for (const path of paths) context.stroke(path);
      }
      context.globalAlpha = alpha;
    },
  };
  drawings.set(kit, drawing);
  return drawing;
}
