/** Bytes of the longest path Chrome shows (see large.ts). */
const LONGEST = 2 ** 24 - 2 ** 17;

/** Bytes a path of `d` takes at most: 9 a move, line, or side, 25 a curve. */
const bytesOf = (d: string) =>
  (d.length - d.replace(/[a-z]/gi, "").length) * 9 + (d.length - d.replaceAll("C", "").length) * 16;

/**
 * SVG in which opaque strokes' paths longer than Chrome shows (16 MiB) are
 * several of 4 million characters or so, cut between subpaths, which looks
 * the same. Fills and translucent strokes, whose cuts would show, stay whole.
 */
export function cutLongStrokes(svg: string): string {
  // No path as short is too long, at 4 characters a point or more.
  if (svg.length < 4e6) return svg;
  return svg.replace(
    /<path d="([^"]*)"( fill="none" stroke="#(?:...){1,2}"[^>]*>)/g,
    (path, d: string, rest: string) =>
      d.length < 4e6 || rest.includes("opacity") || bytesOf(d) < LONGEST
        ? path
        : d.replace(/.{1,4000000}[^M]*/g, (part) => `<path d="${part}"${rest}`),
  );
}
