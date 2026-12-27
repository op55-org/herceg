import {
  contextOf,
  type Drawing,
  type RasterCells,
  type RasterGeometry,
  type RasterSource,
  type Scene,
  type SvgContext,
  type SvgElement,
} from "../scene/scene.ts";
import { markupOf, n } from "./markup.ts";

type Canvas = HTMLCanvasElement | OffscreenCanvas;

/** The scene drawn, for `contextOf` to say in what it leaves out. */
type Drawn = Pick<Scene, "unpainted">;

/**
 * Offscreen canvases holding the pixels of rasters without a source of
 * their own (a look's colored copy, a transition's frame), by the pixels'
 * buffer: put whole at every draw, and gone with the buffer.
 */
const loose = new WeakMap<ArrayBuffer, Canvas>();

/** Each raster source's offscreen canvas, and the revision of the source it holds. */
const held = new WeakMap<RasterSource, { canvas: Canvas; revision: number }>();

/** Pixels put to offscreen canvases, for tests and benchmarks of what a draw uploads. */
export const rasterWork = { put: 0 };

/** Changed rectangles a draw puts one by one; past this, it puts the whole image. */
const MOST_RECTS = 16;

/** `contextOf` for an image of cells, which SVG draws as rectangles while few are in view. */
function cellsContext(canvas: Canvas, scene: Drawn): CanvasRenderingContext2D | undefined {
  const context = contextOf(canvas, scene);
  if (!context) scene.unpainted!.message += " with at most 4,096 cells in view";
  return context;
}

/**
 * Raster pixels as a PNG data URL, which the browser encodes through
 * `canvas`. Without its 2D context the image is left out of `scene`, or
 * fails where none is given.
 */
function encodeOn(
  canvas: HTMLCanvasElement,
  { columns, rows, pixels }: RasterGeometry,
  scene?: Drawn,
): string | undefined {
  canvas.width = columns;
  canvas.height = rows;
  const drawn = scene ?? {};
  const context = cellsContext(canvas, drawn);
  if (!context) {
    if (scene) return undefined;
    throw drawn.unpainted;
  }
  context.putImageData(new ImageData(pixels, columns, rows), 0, 0);
  return canvas.toDataURL();
}

/** The raster as an image, left out without an encoder or its URL. */
function imageElements(mark: RasterGeometry, { encodeRaster }: SvgContext): SvgElement[] {
  const href = encodeRaster?.(mark, encodeOn);
  if (!href) return [];
  return [
    {
      tag: "image",
      attributes: {
        x: n(mark.x),
        y: n(mark.y),
        width: n(mark.width),
        height: n(mark.height),
        preserveAspectRatio: "none",
        "image-rendering": "pixelated",
        href,
      },
    },
  ];
}

/** Two hex digits of a byte. */
const hex = (byte: number) => byte.toString(16).padStart(2, "0");

/**
 * Cells as rectangles, one per cell in its color, at their exact edges;
 * without a gap between them, drawn with crisp edges, as the image is
 * pixelated, so that neighbors leave no seam between them on screen.
 */
function cellsMarkup({ count, boxes, colors }: RasterCells, gap: number | undefined): string {
  // Edges as markup writes them, so that a cell ends where its neighbor
  // starts: to tenths of a pixel, or as they are where a cell is thinner,
  // which rounding would take away.
  let thinnest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < count * 4; i += 4)
    thinnest = Math.min(thinnest, boxes[i + 2]! - boxes[i]!, boxes[i + 3]! - boxes[i + 1]!);
  const rounded = thinnest >= 0.1;
  const at = (value: number) => (rounded ? Math.round(value * 10) / 10 : value);
  const write = rounded ? n : String;
  let out = gap ? "<g>" : '<g shape-rendering="crispEdges">';
  for (let k = 0; k < count; k++) {
    const alpha = colors[k * 4 + 3]!;
    if (alpha === 0) continue;
    const [x0, y0, x1, y1] = [
      at(boxes[k * 4]!),
      at(boxes[k * 4 + 1]!),
      at(boxes[k * 4 + 2]!),
      at(boxes[k * 4 + 3]!),
    ];
    const fill = `#${hex(colors[k * 4]!)}${hex(colors[k * 4 + 1]!)}${hex(colors[k * 4 + 2]!)}`;
    const opacity = alpha < 255 ? ` fill-opacity="${Math.round((alpha / 255) * 1000) / 1000}"` : "";
    out += `<rect x="${write(x0)}" y="${write(y0)}" width="${write(at(x1 - x0))}" height="${write(at(y1 - y0))}" fill="${fill}"${opacity}/>`;
  }
  return `${out}</g>`;
}

/** Cells with a gap between them, on a canvas. */
function paintCells(
  context: CanvasRenderingContext2D,
  { count, boxes, colors }: RasterCells,
): void {
  for (let i = 0; i < count * 4; i += 4) {
    context.fillStyle = `rgba(${colors[i]},${colors[i + 1]},${colors[i + 2]},${colors[i + 3]! / 255})`;
    const [x, y] = [boxes[i]!, boxes[i + 1]!];
    context.fillRect(x, y, boxes[i + 2]! - x, boxes[i + 3]! - y);
  }
}

/**
 * A raster draws its cells as rectangles where it has them few enough
 * (`RasterGeometry.cells`), else as an image; canvases draw the image,
 * unless there are gaps between the cells.
 */
export const rasterDrawing: Drawing<RasterGeometry> = {
  size: (mark) => mark.columns * mark.rows,
  // The live SVG layer updates an image in place; cells it draws from markup.
  elements: (mark, context) => (mark.cells?.() ? undefined : imageElements(mark, context)),
  svg(mark, context) {
    const cells = mark.cells?.();
    return cells ? cellsMarkup(cells, mark.gap) : markupOf(imageElements(mark, context));
  },
  canvas(context, mark, { scene }) {
    const cells = mark.gap ? mark.cells?.() : undefined;
    if (cells) return paintCells(context, cells);
    const { source } = mark;
    const image =
      source && source.pixels === mark.pixels
        ? sourceCanvas(context, source, scene)
        : looseCanvas(context, mark, scene);
    if (!image) return;
    // Cells are flat colors; smoothing would blur their edges.
    const smoothing = context.imageSmoothingEnabled;
    context.imageSmoothingEnabled = false;
    context.drawImage(image, mark.x, mark.y, mark.width, mark.height);
    context.imageSmoothingEnabled = smoothing;
  },
};

function newCanvas(context: CanvasRenderingContext2D, columns: number, rows: number): Canvas {
  return typeof OffscreenCanvas !== "undefined"
    ? new OffscreenCanvas(columns, rows)
    : Object.assign(context.canvas.ownerDocument.createElement("canvas"), {
        width: columns,
        height: rows,
      });
}

/** A canvas of the raster's pixels, put whole. */
function looseCanvas(
  context: CanvasRenderingContext2D,
  mark: RasterGeometry,
  scene: Drawn,
): Canvas | undefined {
  let canvas = loose.get(mark.pixels.buffer);
  if (!canvas || canvas.width !== mark.columns || canvas.height !== mark.rows) {
    canvas = newCanvas(context, mark.columns, mark.rows);
    loose.set(mark.pixels.buffer, canvas);
  }
  const target = cellsContext(canvas, scene);
  if (!target) return;
  target.putImageData(new ImageData(mark.pixels, mark.columns, mark.rows), 0, 0);
  rasterWork.put += mark.columns * mark.rows;
  return canvas;
}

/**
 * The source's canvas, brought to its revision: as it is when it holds it
 * (a hover frame puts nothing); when the patches since the revision it
 * holds are kept, shifted once and the rectangles they changed put; else,
 * and on a new canvas, the whole image put.
 */
function sourceCanvas(
  context: CanvasRenderingContext2D,
  source: RasterSource,
  scene: Drawn,
): Canvas | undefined {
  const { columns, rows } = source;
  let entry = held.get(source);
  if (!entry || entry.canvas.width !== columns || entry.canvas.height !== rows) {
    const made = { canvas: newCanvas(context, columns, rows), revision: Number.NaN };
    // A canvas whose context was lost and given back holds nothing.
    made.canvas.addEventListener?.("contextrestored", () => {
      made.revision = Number.NaN;
    });
    entry = made;
    held.set(source, entry);
  }
  const { canvas } = entry;
  const target = cellsContext(canvas, scene);
  if (!target) return;
  if (entry.revision === source.revision) return canvas;
  const image = new ImageData(source.pixels, columns, rows);
  const changed = changedSince(source, entry.revision);
  if (!changed) {
    target.putImageData(image, 0, 0);
    rasterWork.put += columns * rows;
  } else {
    const { shift, rects } = changed;
    if (shift !== 0) {
      // Replacing, so that pixels the image moved leave none of theirs behind.
      const mode = target.globalCompositeOperation;
      target.globalCompositeOperation = "copy";
      target.drawImage(canvas, shift, 0);
      target.globalCompositeOperation = mode;
    }
    for (let i = 0; i < rects.length; i += 4) {
      target.putImageData(image, 0, 0, rects[i]!, rects[i + 1]!, rects[i + 2]!, rects[i + 3]!);
      rasterWork.put += rects[i + 2]! * rects[i + 3]!;
    }
  }
  entry.revision = source.revision;
  return canvas;
}

/**
 * What changed in `source` since `revision`, in its pixels now: the
 * columns its patches moved the image by in all, and the rectangles they
 * painted, each earlier one moved by the later shifts and cut at the
 * edges. Undefined when a patch since is no longer kept, one painted
 * everything, or the rectangles are too many to put one by one.
 */
export function changedSince(
  source: RasterSource,
  revision: number,
): { shift: number; rects: number[] } | undefined {
  const { patches, columns } = source;
  const first = patches.findIndex((patch) => patch.revision === revision + 1);
  if (first < 0 || patches[patches.length - 1]!.revision !== source.revision) return undefined;
  let shift = 0;
  let rects: number[] = [];
  for (let p = first; p < patches.length; p++) {
    const patch = patches[p]!;
    if (!patch.rects) return undefined;
    if (patch.shift !== 0) {
      const moved: number[] = [];
      for (let i = 0; i < rects.length; i += 4) {
        const x0 = Math.max(0, rects[i]! + patch.shift);
        const x1 = Math.min(columns, rects[i]! + rects[i + 2]! + patch.shift);
        if (x1 > x0) moved.push(x0, rects[i + 1]!, x1 - x0, rects[i + 3]!);
      }
      rects = moved;
      shift += patch.shift;
    }
    for (const value of patch.rects) rects.push(value);
  }
  return rects.length / 4 > MOST_RECTS ? undefined : { shift, rects };
}
