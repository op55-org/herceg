// Point symbols as SVG path data and canvas paths (shapes in symbol-shapes.ts).

import { SYMBOLS } from "../spec/symbols.ts";
import { n } from "./markup.ts";
import { type SymbolName, vertices } from "./symbol-shapes.ts";

export { CYCLE, SYMBOLS } from "../spec/symbols.ts";
export { type SymbolName, symbolReach } from "./symbol-shapes.ts";

const PI = Math.PI;

let all: readonly (readonly number[])[] | undefined;

/** Every symbol's vertices, in SYMBOLS' order; none for the circle. */
export const outlines = () =>
  (all ??= SYMBOLS.map((symbol) => (symbol === "circle" ? [] : vertices(symbol))));

/** SVG path data of a symbol of radius `r` centered at (x, y). */
export function symbolPath(symbol: SymbolName, x: number, y: number, r: number): string {
  if (symbol === "circle") {
    // Two half arcs, clockwise (sweep flag 1), as canvas arcs turn by default,
    // across twice the radius as written: rounded apart, a shorter diameter
    // would bend the large arcs out past the radius.
    const radius = n(r);
    const d = n(+radius * 2);
    return `M${n(x - r)} ${n(y)}a${radius} ${radius} 0 1 1 ${d} 0a${radius} ${radius} 0 1 1 -${d} 0`;
  }
  const v = vertices(symbol);
  let d = `M${n(x + v[0]! * r)} ${n(y + v[1]! * r)}`;
  for (let i = 2; i < v.length; i += 2) d += `L${n(x + v[i]! * r)} ${n(y + v[i + 1]! * r)}`;
  return `${d}Z`;
}

/** Bytes `traceSymbol` adds to a path in Chrome (see render/large.ts). */
export const symbolBytes = (symbol: SymbolName): number =>
  symbol === "circle" ? 93 : vertices(symbol).length * 4.5 + 1;

/**
 * Adds a symbol of radius `r` centered at (x, y) to the canvas' current
 * path: closed, or left open for a fill (`open`), which closes it itself
 * (see `RINGS` in draw/polygons.ts: Chrome closes a subpath in time that
 * grows with the path).
 */
export function traceSymbol(
  context: CanvasRenderingContext2D,
  symbol: SymbolName,
  x: number,
  y: number,
  r: number,
  open = false,
): void {
  if (symbol === "circle") {
    context.moveTo(x + r, y);
    context.arc(x, y, r, 0, PI * 2);
    return;
  }
  const v = vertices(symbol);
  context.moveTo(x + v[0]! * r, y + v[1]! * r);
  for (let i = 2; i < v.length; i += 2) context.lineTo(x + v[i]! * r, y + v[i + 1]! * r);
  if (!open) context.closePath();
}
