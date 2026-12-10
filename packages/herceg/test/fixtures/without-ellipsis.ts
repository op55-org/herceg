// A test font without an ellipsis: the sans fixture (pdf-fonts/sans.ttf)
// with its cmap's U+2026 moved to U+2027, which the fixture lacks, as fonts
// subset to the text an application writes do.

/** `font` (a TrueType font with a format 4 cmap) with no glyph for U+2026. */
export function withoutEllipsis(font: Uint8Array): Uint8Array {
  const bytes = font.slice();
  const view = new DataView(bytes.buffer);
  const tables = view.getUint16(4);
  let cmap = -1;
  for (let k = 0; k < tables; k++) {
    const record = 12 + 16 * k;
    const tag = String.fromCharCode(...bytes.subarray(record, record + 4));
    if (tag === "cmap") cmap = view.getUint32(record + 8);
  }
  if (cmap < 0) throw new Error("withoutEllipsis: the font has no cmap");
  let moved = 0;
  for (let k = 0; k < view.getUint16(cmap + 2); k++) {
    const table = cmap + view.getUint32(cmap + 4 + 8 * k + 4);
    if (view.getUint16(table) !== 4) continue;
    const segments = view.getUint16(table + 6) / 2;
    const ends = table + 14;
    const starts = ends + 2 * segments + 2;
    const deltas = starts + 2 * segments;
    const ranges = deltas + 2 * segments;
    for (let s = 0; s < segments; s++) {
      if (view.getUint16(ends + 2 * s) !== 0x2026 || view.getUint16(starts + 2 * s) !== 0x2026)
        continue;
      view.setUint16(ends + 2 * s, 0x2027);
      view.setUint16(starts + 2 * s, 0x2027);
      // The same glyph, from one code point on.
      if (view.getUint16(ranges + 2 * s) === 0)
        view.setUint16(deltas + 2 * s, (view.getUint16(deltas + 2 * s) - 1) & 0xffff);
      moved++;
    }
  }
  if (moved === 0) throw new Error("withoutEllipsis: no cmap segment of U+2026 alone");
  return bytes;
}
