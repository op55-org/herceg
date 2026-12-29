// Canvas painting of marks whose paths browsers cannot draw whole. Chrome
// paints nothing of a path of over 16 MiB, and Firefox's time grows with the
// square of the runs in a path. Loaded with the first such mark: while it is
// drawn, the context's path is kept in pieces, and each fill and stroke
// paints them in a way that looks as one path does.

// Imports nothing of the chart's at run time, which would split what a chart
// loads first into more files.

import type { CanvasOptions, contextOf, Geometry, PolygonGeometry } from "../scene/scene.ts";

// What a canvas need not paint of very many segments and rules, loaded with this.
export { shown } from "./covered.ts";

/**
 * Bytes of the longest path Chrome paints: 16 MiB, with room for what it
 * adds itself (under 70 KB measured). A point takes 8, a verb 1, and a
 * conic's weight 4.
 */
const LONGEST = 2 ** 24 - 2 ** 17;

/** Bytes of the pieces a longer one is stroked in: smaller ones take the GPU process less memory. */
const PIECE = 2 ** 20;

/** Bytes each call adds to a path at most. */
const BYTES = {
  closePath: 1,
  quadraticCurveTo: 17,
  bezierCurveTo: 25,
  rect: 37,
  arcTo: 30,
  arc: 93,
  ellipse: 93,
  roundRect: 130,
};

/** Rings closed in a piece at most: Chrome closes one in time that grows with the path (see draw/polygons.ts). */
const RINGS = 25;

/** Runs in a piece in Firefox. */
const RUNS = 100;

/** The opacity at the end of a translucent style, as canvases write it. */
const OPACITY = /([,/] ?)([\d.]+)\)$/;

/** Left, top, right, and bottom, in device pixels. */
type Box = [number, number, number, number];

/** Part of a path: whole subpaths or, of one only stroked, points up to where the next piece starts. */
interface Piece {
  path: Path2D;
  bytes: number;
  runs: number;
  rings: number;
  box: Box;
}

const newPiece = (): Piece => ({
  path: new Path2D(),
  bytes: 0,
  runs: 0,
  rings: 0,
  box: [Infinity, Infinity, -Infinity, -Infinity],
});

/** Whether no pixel holds something of both boxes. */
const apart = (a: Box, b: Box) =>
  Math.floor(a[0]) >= Math.ceil(b[2]) ||
  Math.floor(a[1]) >= Math.ceil(b[3]) ||
  Math.ceil(a[2]) <= Math.floor(b[0]) ||
  Math.ceil(a[3]) <= Math.floor(b[1]);

const around = (a: Box, b: Box): Box => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
];

const joined = (pieces: readonly Piece[]): Path2D => {
  if (pieces.length === 1) return pieces[0]!.path;
  const path = new Path2D();
  for (const piece of pieces) path.addPath(piece.path);
  return path;
};

/** Pieces joined into paths Chrome paints, of a path too long for it. */
function shortPaths(pieces: readonly Piece[]): Path2D[] {
  const groups: Piece[][] = [[]];
  let bytes = 0;
  for (const piece of pieces) {
    bytes += piece.bytes;
    if (bytes > PIECE * 2) {
      groups.push([]);
      bytes = piece.bytes;
    }
    groups.at(-1)!.push(piece);
  }
  return groups.map(joined);
}

/** Whether each piece keeps to pixels of its own, so filled alone they look as they do in one path. */
function allApart(pieces: readonly Piece[]): boolean {
  let before = pieces[0]!.box;
  return pieces.every(({ box }, i) => {
    const clear = i === 0 || apart(box, before);
    before = around(before, box);
    return clear;
  });
}

/**
 * Paints `mark` as `paint` does, in Chrome or, lines and areas only, in
 * `firefox`, and returns how many paths it drew.
 *
 * - Strokes are drawn piece by piece: opaque ones look alike however they
 *   are cut between runs (but for the edges of two pieces in one pixel, which
 *   add up), and a line's runs where round joins hide it, but dashed runs
 *   are never cut. Translucent ones are drawn opaque on a canvas
 *   of their own, which is copied over at their opacity.
 * - Fills show where they are cut. In Firefox they are cut only between runs
 *   that share no pixel; one Chrome cannot paint is drawn whole on a canvas
 *   kept in memory, which has no longest path (strokes there take minutes).
 */
export function paintLarge(
  context: CanvasRenderingContext2D,
  mark: Geometry,
  options: Pick<CanvasOptions, "scene" | "pixelRatio">,
  firefox: boolean,
  contextFor: typeof contextOf,
  paint: () => void,
): number {
  const { pixelRatio: ratio } = options;
  const fill = context.fill.bind(context) as (path: Path2D, rule?: CanvasFillRule) => void;
  const stroke = context.stroke.bind(context);
  const clip = context.clip.bind(context) as typeof fill;
  const shapes = mark.kind === "polygons" ? (mark as PolygonGeometry).shapes : [];
  let pieces = [newPiece()];
  let piece = pieces[0]!;
  // Lines, and an area's outline after its fill, are stroked only: their runs may be cut.
  let filled = mark.kind !== "line";
  let shape = -1;
  let drawn = 0;
  let bytes = 0;
  // The last point, where a cut run goes on, and the one a line came to it from.
  let [x, y, fromX, fromY] = [0, 0, 0, 0];

  const next = () => {
    piece = newPiece();
    pieces.push(piece);
  };
  /** Before a subpath: starts a new piece where this one is full. */
  const start = () => {
    if (firefox ? piece.runs >= RUNS : piece.bytes > PIECE || piece.rings >= RINGS) next();
  };
  const add = (more: number) => {
    piece.bytes += more;
    bytes += more;
  };
  /**
   * Within a run of a line, once the path is too long: goes on in a new
   * piece where this one is full, joined as the run is.
   */
  const go = () => {
    if (filled || firefox || bytes < LONGEST - 50 || piece.bytes < PIECE * 2) return;
    if (context.getLineDash().length) return;
    next();
    piece.path.moveTo(fromX, fromY);
    piece.path.lineTo(x, y);
    add(18);
  };
  const reach = (px: number, py: number) => {
    if (!firefox) return;
    const { box } = piece;
    if (px * ratio < box[0]) box[0] = px * ratio;
    if (py * ratio < box[1]) box[1] = py * ratio;
    if (px * ratio > box[2]) box[2] = px * ratio;
    if (py * ratio > box[3]) box[3] = py * ratio;
  };

  /** Draws on a canvas of the context's size and state, and copies it over at `alpha`. */
  const elsewhere = (
    inMemory: boolean,
    alpha: number,
    draw: (other: CanvasRenderingContext2D) => void,
  ) => {
    const canvas = context.canvas.cloneNode() as HTMLCanvasElement;
    const other = contextFor(canvas, options.scene, { willReadFrequently: inMemory });
    if (!other) return;
    try {
      other.setTransform(context.getTransform());
      for (const key of [
        "fillStyle",
        "strokeStyle",
        "lineWidth",
        "lineCap",
        "lineJoin",
        "miterLimit",
        "lineDashOffset",
      ] as const)
        (other as unknown as Record<string, unknown>)[key] = context[key];
      other.setLineDash(context.getLineDash());
      draw(other);
      // Lost meanwhile, there is nothing to copy, which the scene then says.
      if (!contextFor(canvas, options.scene)) return;
      context.save();
      try {
        context.resetTransform();
        context.globalAlpha *= alpha;
        context.drawImage(canvas, 0, 0);
      } finally {
        context.restore();
      }
    } finally {
      // Frees its memory now, not when it is collected.
      canvas.width = canvas.height = 0;
    }
  };

  const calls = {
    beginPath() {
      pieces = [newPiece()];
      piece = pieces[0]!;
      bytes = 0;
    },
    moveTo(px: number, py: number) {
      // A fill in Firefox is cut only before a run that starts clear of all before it.
      if (
        !(firefox && filled) ||
        apart([px * ratio, py * ratio, px * ratio, py * ratio], piece.box)
      )
        start();
      piece.path.moveTo(px, py);
      add(9);
      piece.runs++;
      x = fromX = px;
      y = fromY = py;
      reach(px, py);
    },
    lineTo(px: number, py: number) {
      go();
      piece.path.lineTo(px, py);
      add(9);
      fromX = x;
      fromY = y;
      x = px;
      y = py;
      reach(px, py);
    },
    clip(path?: Path2D | CanvasFillRule, rule?: CanvasFillRule) {
      if (path instanceof Path2D) clip(path, rule);
      else clip(joined(pieces), path);
    },
    fill(path?: Path2D | CanvasFillRule, rule?: CanvasFillRule) {
      if (path instanceof Path2D) {
        // A polygon's path, kept from frame to frame: traced again where too long.
        if (!trace(++shape)) return fill(path, rule);
      } else rule = path;
      if (mark.kind === "area") filled = false;
      if (firefox && pieces.length > 1 && allApart(pieces)) {
        for (const each of pieces) fill(each.path, rule);
        drawn += pieces.length;
      } else if (firefox || bytes < LONGEST) {
        fill(joined(pieces), rule);
        drawn++;
      } else elsewhere(true, 1, (other) => other.fill(joined(pieces), rule));
    },
    stroke(path?: Path2D) {
      if (path && !trace(shape)) return stroke(path);
      const style = String(context.strokeStyle);
      const alpha = Number(OPACITY.exec(style)?.[2] ?? 1);
      const opaque = alpha * context.globalAlpha === 1;
      const cut = firefox ? opaque : bytes >= LONGEST;
      let paths = [joined(pieces)];
      if (cut) paths = firefox ? pieces.map((each) => each.path) : shortPaths(pieces);
      if (opaque || paths.length === 1) {
        for (const each of paths) stroke(each);
        drawn += paths.length;
      } else
        elsewhere(false, alpha, (other) => {
          other.strokeStyle = style.replace(OPACITY, (_, before) => `${before}1)`);
          for (const each of paths) other.stroke(each);
        });
    },
  };
  /** Traces polygon `i` if its path is too long for Chrome. */
  const trace = (i: number): boolean => {
    const of = shapes[i];
    if (!of || of.coords.length * 4.5 + of.rings.length < LONGEST) return false;
    calls.beginPath();
    const { coords, rings } = of;
    for (let r = 0; r + 1 < rings.length; r++) {
      const [from, to] = [rings[r]!, rings[r + 1]!];
      calls.moveTo(coords[from * 2]!, coords[from * 2 + 1]!);
      for (let k = from + 1; k < to; k++) calls.lineTo(coords[k * 2]!, coords[k * 2 + 1]!);
      context.closePath();
    }
    return true;
  };

  const all: Record<string, unknown> = { ...calls };
  for (const [name, more] of Object.entries(BYTES))
    all[name] = (...args: number[]) => {
      if (name === "bezierCurveTo") go();
      if (name === "rect" || name === "roundRect") start();
      (piece.path[name as "bezierCurveTo"] as (...args: number[]) => void)(...args);
      add(more);
      if (name === "closePath") piece.rings++;
      if (name !== "bezierCurveTo") return;
      x = fromX = args[4]!;
      y = fromY = args[5]!;
      for (let i = 0; i < 6; i += 2) reach(args[i]!, args[i + 1]!);
    };
  // Over the context's own calls, which are its prototype's.
  Object.assign(context, all);
  try {
    paint();
  } finally {
    for (const name of Object.keys(all)) delete (context as unknown as typeof all)[name];
  }
  return drawn;
}
