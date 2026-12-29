// Paints a scene's panels into a 2D canvas: backgrounds, grid lines, and
// geometry, each panel in the order its paint plan gives. Axes and guides
// stay in SVG above the canvas, so their text is crisp and accessible and
// pointer feedback never repaints the data. Each geometry is painted by the
// drawing it carries.

import { gridLines } from "../scene/grid.ts";
import { eachPainted } from "../scene/paint.ts";
import {
  type AreaGeometry,
  type CloudOptions,
  clipOf,
  contextOf,
  type Geometry,
  type LineGeometry,
  type Panel,
  type PointGeometry,
  plotCuts,
  type RasterEncoder,
  type Rect,
  type Scene,
  type SegmentGeometry,
} from "../scene/scene.ts";
import type { Underlay } from "../scene/underlay.ts";

/**
 * Whether very many of a panel's rules, or of a mark's segments (over
 * `most`), may be hidden by others (see render/covered.ts).
 */
const isDense = ({ marks }: Panel, most: number): boolean =>
  (marks.length > 2_000 && marks.filter(({ kind }) => kind === "rule").length > 2_000) ||
  marks.some((mark) => mark.kind === "segments" && (mark as SegmentGeometry).count > most);

/** What paints marks of long paths, and finds the hidden ones, once `loadLarge` has loaded it. */
let large: typeof import("./large.ts") | undefined;

/** Whether it failed to: marks drawn whole without it, but slower, do not ask for it again. */
let failed = false;

/** Loads what paints those marks: once for the page, unless it fails. */
export const loadLarge = (): Promise<void> =>
  import("./large.ts").then(
    (module) => {
      large = module;
    },
    (error: unknown) => {
      failed = true;
      throw error;
    },
  );

/**
 * Whether a mark's paths may be too long for the browser to draw whole (see
 * render/large.ts): in Chrome by their bytes; in Firefox, those of lines
 * and areas of many runs, which it draws fast up to about 4,000 points.
 */
function isLong(mark: Geometry, engine: string | undefined): boolean {
  const { size, long } = mark.draw;
  if (!long || !engine) return false;
  if (engine === "Chrome") return size(mark) > long;
  const path = (mark as LineGeometry).path ?? (mark as AreaGeometry).upper;
  return path?.starts.length > 100 && size(mark) > 4_000;
}

/**
 * Paints the scene. The canvas backing store is sized to the scene times
 * its pixel ratio; drawing happens in CSS pixels. Geometry whose drawing
 * has no canvas painter is left out: charts draw such scenes in SVG.
 *
 * Returns what `loadLarge` is to load for, after which the scene is painted
 * again: "whole" where a mark of long paths, painted as one, may be missing,
 * "faster" where all of very many segments or rules were painted.
 */
export function paintCanvas(
  canvas: HTMLCanvasElement,
  scene: Scene,
  clouds: CloudOptions = {},
  kerning = true,
  underlay?: Pick<Underlay, "paint">,
): "whole" | "faster" | undefined {
  const ratio = scene.pixelRatio;
  const width = Math.round(scene.width * ratio);
  const height = Math.round(scene.height * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = contextOf(canvas, scene);
  if (!context) return undefined;
  const engine = /(Chrome|Firefox)\//.exec(globalThis.navigator?.userAgent)?.[1];
  const firefox = engine === "Firefox";
  // Chrome strokes up to so many, on a GPU, in less time than it takes to join them.
  const most = engine === "Chrome" ? 200_000 : 15_000;
  let whole = false;
  let slow = false;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.lineJoin = "round";
  context.lineCap = "round";
  // Supplied fonts measure glyph by glyph: text is drawn so, unkerned and,
  // where the canvas can leave them out (Chrome), without ligatures.
  context.fontKerning = kerning ? "auto" : "none";
  context.textRendering = kerning ? "auto" : "optimizeSpeed";

  const { theme } = scene;
  const background = theme.background !== "transparent" && theme.background;
  const fill = (rects: readonly Rect[], color: string) => {
    context.fillStyle = color;
    for (const { x, y, width, height } of rects) context.fillRect(x, y, width, height);
  };
  // Paths stroked or filled this frame (grid batches and geometry).
  let paths = 0;
  const grid = (panel: Panel) => (batch: Panel["grids"][number]) => {
    paths++;
    const paint = batch.paint ?? theme.style.grid;
    const c = gridLines(batch, panel.plot, ratio);
    context.beginPath();
    for (let i = 0; i < c.length; i += 4) {
      context.moveTo(c[i]!, c[i + 1]!);
      context.lineTo(c[i + 2]!, c[i + 3]!);
    }
    context.save();
    // Lines end where they do, as SVG and PDF draw them: insets cut them.
    context.lineCap = "butt";
    context.strokeStyle = paint.stroke;
    // One-pixel grid lines are a device pixel wide, crisp at any ratio.
    context.lineWidth = paint.strokeWidth === 1 ? 1 / ratio : paint.strokeWidth;
    context.globalAlpha = paint.opacity;
    context.setLineDash([...paint.dash]);
    context.stroke();
    context.restore();
  };
  // Under every panel, the chart's background; then each panel in its
  // paint order (an inset over its box): its plot's background, then its plan.
  if (background) fill([{ x: 0, y: 0, width: scene.width, height: scene.height }], background);
  // The GPU draws points wherever they are cut to, the rest over the plot only.
  const cpu: CloudOptions = {};
  // Clouds drawn as they are, not faded or cut by a highlight.
  const clouded = (mark: Geometry) =>
    (mark as PointGeometry).cloud && mark.draw.opacity === undefined && !mark.draw.clip;
  for (const panel of scene.painted ?? scene.panels) {
    const { plot, visible, keep, cover, frame } = panel;
    if (cover && background) fill([cover], background);
    if (frame?.fill) fill(visible ?? [plot], frame.fill);
    // A street map's tiles, over the plot's background (dom/underlay.ts).
    underlay?.paint(context, panel);
    const dense = isDense(panel, most);
    const show = dense ? large?.shown(panel, scene, context, most, eachPainted) : undefined;
    slow ||= dense && !large && !failed;
    // Clouds with another right after them, which the painter copies together.
    const followed = new Set<Geometry>();
    let last: Geometry | undefined;
    if (clouds.painter && !clouds.defer)
      eachPainted(
        panel,
        () => {
          last = undefined;
        },
        (mark) => {
          if (last && clouded(mark) && clipOf(last) === clipOf(mark)) followed.add(last);
          last = clouded(mark) ? mark : undefined;
        },
      );
    eachPainted(panel, grid(panel), (geometry) => {
      const mark = show ? show(geometry) : geometry;
      const paint = mark?.draw.canvas;
      if (!mark || !paint) return;
      // All of a chart's points wait together, few or many.
      if (clouds.defer! & 8 && mark.kind === "point") return;
      const clip = clipOf(mark);
      // Cut to the plot (where insets over it leave it visible), or for
      // the rest, off those insets; the canvas' edges cut it anyway.
      const rects = clip === "plot" ? plotCuts(panel) : keep;
      context.save();
      if (rects) {
        context.beginPath();
        for (const { x, y, width, height } of rects) context.rect(x, y, width, height);
        context.clip();
      }
      const options = {
        plot,
        pixelRatio: ratio,
        clouds: followed.has(mark)
          ? { ...clouds, more: true }
          : clip === "plot" || mark.kind === "point"
            ? clouds
            : cpu,
        theme,
        scene,
        stroked: (more: number) => {
          paths += more;
        },
      };
      const draw = () => paint(context, mark, options);
      const long = isLong(mark, engine);
      if (long && large)
        paths += large.paintLarge(context, mark, options, firefox, contextOf, draw);
      else {
        whole ||= long;
        paths++;
        draw();
      }
      context.restore();
    });
  }
  // Chrome prints what is drawn on a canvas now as shapes, over 100 MB of
  // them for 200,000 points; copied onto itself, the canvas is an image.
  if (clouds.print) {
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = "copy";
    context.drawImage(canvas, 0, 0);
    context.restore();
  }
  // Firefox stops accelerating a canvas once, in over 30% of its frames
  // (from its tenth on), most draws uploaded a new path (DrawTargetWebgl's
  // usage profile), and rasterizes it on the main thread from then on. A
  // chart whose lines change every frame (streaming, zooming, new data)
  // draws little else here, axes and text being SVG: 15 lines of 3,000
  // points went from about 1 ms a frame to 20. Firefox counts a solid fill
  // as an ordinary draw, so two transparent ones per path painted (an area
  // fills and strokes) keep every frame under that share.
  context.fillStyle = "#0000";
  for (let i = 0; firefox && i < 2 * paths; i++) context.fillRect(0, 0, 1, 1);
  return whole ? "whole" : slow ? "faster" : undefined;
}

/** Encodes rasters, those of `scene`, through a canvas each of the chart's `document` (see `contextOf`). */
export const encodeInPage =
  (document: Document, scene?: Scene): RasterEncoder =>
  (raster, encodeOn) =>
    encodeOn(document.createElement("canvas"), raster, scene);
