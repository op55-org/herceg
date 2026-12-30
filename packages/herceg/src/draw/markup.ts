// Small helpers for writing SVG markup.

import type { SvgElement } from "../scene/scene.ts";

/** Rounds ordinary coordinates to 0.1 px to keep paths short. */
export function n(value: number): string {
  const tenths = Math.round(value * 10);
  const size = Math.abs(tenths);
  // The text of `tenths / 10` with one decimal, written from integers:
  // several times faster than writing a fraction.
  return tenths % 10 && size < 2147483648
    ? `${tenths < 0 ? "-" : ""}${(size / 10) | 0}.${size % 10}`
    : String(tenths / 10);
}

/**
 * The direction a line of text reads in, its first letter's: from the right
 * where that is of a script that does (Hebrew, Arabic and its neighbors, Adlam).
 */
export function directionOf(line: string): "ltr" | "rtl" {
  return /^\P{L}*(?=\p{L})[\u0590-\u08ff\ufb1d-\ufefc\u{1e900}-\u{1e95f}]/u.test(line)
    ? "rtl"
    : "ltr";
}

// Characters XML 1.0 forbids, even as character references. In Unicode
// mode the surrogate range matches only unpaired halves.
export function escapeXml(text: string): string {
  return text.replace(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the characters XML forbids
    /[&<>"'\0-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu,
    (c) => (c < " " || c > "\ud7ff" ? "" : `&#${c.charCodeAt(0)};`),
  );
}

/** A rectangle's markup, its corners rounded by `radius` when that is set, then the attributes in `rest`. */
export function rectMarkup(
  { x, y, width, height }: { x: number; y: number; width: number; height: number },
  radius: number | undefined,
  rest: string,
): string {
  return `<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}"${radius ? ` rx="${radius}"` : ""}${rest}/>`;
}

/** A `stroke-dasharray` attribute, or nothing for solid strokes. */
export function dashAttribute(value: readonly number[] | undefined): string {
  return value?.length ? ` stroke-dasharray="${value.join(" ")}"` : "";
}

/** Markup of elements, for drawings that describe their output as elements. */
export function markupOf(elements: readonly SvgElement[]): string {
  let out = "";
  for (const { tag, attributes } of elements) {
    out += `<${tag}`;
    for (const name in attributes) out += ` ${name}="${escapeXml(attributes[name]!)}"`;
    out += "/>";
  }
  return out;
}

/** Control point distance of a cubic Bezier quarter circle, per unit of radius. */
export const KAPPA = 0.5522847498;

/** What paths are traced into: a canvas context, or a builder of SVG or PDF path data. */
export type PathSink = Pick<
  CanvasPath,
  "moveTo" | "lineTo" | "bezierCurveTo" | "closePath" | "rect"
>;

/** Builds SVG path data from the calls that trace a path on a canvas. */
export class SvgPath implements PathSink {
  d = "";
  protected number = n;
  moveTo(x: number, y: number): void {
    this.d += `M${this.number(x)} ${this.number(y)}`;
  }
  lineTo(x: number, y: number): void {
    this.d += `L${this.number(x)} ${this.number(y)}`;
  }
  bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number): void {
    this.d += `C${this.number(ax)} ${this.number(ay)} ${this.number(bx)} ${this.number(by)} ${this.number(x)} ${this.number(y)}`;
  }
  rect(x: number, y: number, width: number, height: number): void {
    this.d += `M${this.number(x)} ${this.number(y)}h${this.number(width)}v${this.number(height)}h${this.number(-width)}Z`;
  }
  closePath(): void {
    this.d += "Z";
  }
}
