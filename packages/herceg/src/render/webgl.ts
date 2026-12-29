// Draws point clouds (large point series) with WebGL2. The DOM runtime loads
// this module on demand, so charts without large point series never download
// it. One WebGL context serves every chart on the page: browsers allow only
// a few contexts, and dashboards can hold many charts. Each cloud is drawn
// into the shared, plot-sized canvas and copied into the chart's 2D canvas at
// its place in mark order. 3D charts' clouds are drawn by render/webgl3d.ts,
// through the same context.

import type { NumericArray } from "../data/column.ts";
import type { Mapping } from "../lod/m4.ts";
import type {
  CloudPainter,
  FaceGeometry,
  NetworkGeometry,
  PointCloud,
  PointGeometry,
  Rect,
} from "../scene/scene.ts";
import type { NetworkPainter } from "./webgl-network.ts";

/** Marks missing values; uploaded values otherwise lie in [0, 1]. */
export const MISSING = 3e38;
/** Uniforms beyond this magnitude lose too much precision in float32. */
const UNIFORM_LIMIT = 1e30;

// Coverage of a pixel by a band `h` wide either side of a line, the pixel
// `d` from it (a disc of radius `h`, from its center): a box filter across the band.
export const COVER = `float cover(float d, float h) { return clamp(min(d + .5, h) - max(d - .5, -h), 0., 1.); }`;

// Points are sprites (gl.POINTS), or, past the size a browser draws those at
// (64 pixels in some), instances of a square each. Without a GPU, browsers
// draw instances tens of times slower.
const vertexSource = (shapes: boolean) => `#version 300 es
layout(location = 0) in vec2 high;
layout(location = 1) in vec2 low;
// A point's own, or one for all: its radius in CSS pixels (where there are
// shapes, 4,096 more for each before its own), and what multiplies the fill.
layout(location = 2) in float radius;
layout(location = 3) in vec4 tint;
// The view origin in the data's normalized units, split like the data.
uniform vec2 shiftHigh;
uniform vec2 shiftLow;
uniform vec2 scale;
uniform vec2 offset;
// How far from the plot's center points' own centers are drawn, in clip space.
uniform vec2 within;
uniform vec4 fill;
uniform float ratio;
// How far shapes reach, in radii.
uniform float wide;
// The canvas, and half the ring's width, in device pixels as all below.
uniform vec2 size;
uniform float edge;
uniform bool sprites;
// From the point's center, for squares; and how far one reaches with its antialiased edge.
out vec2 local;
flat out float extent;
flat out vec4 color;
flat out float reach;
flat out float shape;
void main() {
  // Subtracting the large parts first keeps precision deep in a zoom.
  vec2 center = ((high - shiftHigh) + (low - shiftLow)) * scale + offset;
  if (high.x > 1e30 || any(greaterThan(abs(center), within))) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  shape = ${shapes ? "floor(radius / 4096.0)" : "0.0"};
  reach = (radius - shape * 4096.0) * ratio;
  extent = reach * wide + edge + 0.5;
  local = sprites ? vec2(0.0) : (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0) * extent;
  gl_PointSize = 2.0 * extent;
  color = fill * tint;
  // Discs smaller than a pixel cover less of it than a band as wide.
  color.a *= reach < 0.5 ? 3.0 * reach / (1.5 + 2.0 * reach * reach) : min(1.0, 0.5 + 0.5 * reach);
  color.rgb *= color.a;
  gl_Position = vec4(center + local * 2.0 / size, 0.0, 1.0);
}`;

/** Pixels a side of the squares shapes' distances are kept in, and how many radii they reach from the center. */
const TILE = 128;
const FAR = 2.6;
/** The farthest places read of them, half a pixel within: rings reaching farther are left to a canvas. */
const NEAR = FAR - 0.03;

/** Coverage by the distance from a circle's center or, for points of other `shapes`, off their outline. */
const fragmentSource = (shapes: boolean) => `#version 300 es
precision highp float;
in vec2 local;
flat in float extent;
flat in vec4 color;
flat in float reach;
uniform float edge;
uniform bool sprites;
uniform vec4 ring;
// Where the series' depths start, toward the viewer, and how deep they reach at full coverage.
uniform vec2 depth;
out vec4 fragment;
${COVER}
${
  shapes
    ? `flat in float shape;
uniform highp sampler2DArray outlines;
float away(vec2 p) {
  if (shape == 0.0) return length(p);
  // In radii: past its square, as far again as from there, which is too far for a ring.
  vec2 at = p / reach;
  vec2 near = clamp(at, -${NEAR}, ${NEAR});
  return (1.0 + textureLod(outlines, vec3(near / ${2 * FAR} + 0.5, shape), 0.0).r + distance(at, near)) * reach;
}`
    : "#define away length"
}
void main() {
  float d = away(sprites ? (gl_PointCoord * 2.0 - 1.0) * extent : vec2(local.x, -local.y));
  vec4 stroke = ring * cover(d - reach, edge);
  fragment = stroke + color * cover(d, reach) * (1.0 - stroke.a);
  gl_FragDepth = depth.x - depth.y * round(fragment.a * 4096.0) / 4096.0;
}`;

/** How one axis was normalized: uploaded u = (v - min) / span, v in log10 units on log axes. */
interface Normalized {
  min: number;
  span: number;
  /** False when the data's range overflows; such clouds are placed on the CPU. */
  finite: boolean;
}

/**
 * Relative error of a position after normalization and the float32
 * high/low split (about 48 bits, with margin). Clouds whose error at the
 * current zoom would exceed a quarter pixel are placed on the CPU instead.
 */
const RELATIVE_ERROR = 2 ** -46;
/** Room for appended points in streams' buffers, as a multiple of the points uploaded. */
const STREAM_GROWTH = 1.5;
/** Streams' normalized range reaches this share of their data's span past each end, for points to come. */
const STREAM_HEADROOM = 0.5;

interface Upload extends Held {
  x: NumericArray;
  y: NumericArray;
  rows: Uint32Array | undefined;
  version: number;
  length: number;
  xLog: boolean;
  yLog: boolean;
  axes: [Normalized, Normalized];
  /** Two floats a point each: its place's two parts, then with looks, its radius and its color's bytes. */
  buffers: WebGLBuffer[];
  /** The least radius uploaded of points with their own. */
  least: number;
  /**
   * For streams: the row identity and table `modifiedVersion` of what is
   * uploaded, where its first point sits in the buffers, and how many points
   * they hold.
   */
  stream?: {
    offset: number;
    modified: number;
    start: number;
    capacity: number;
    /** Whether points were dropped since the normalization was chosen, so their range may be wider than needed. */
    dropped: boolean;
  };
}

/** What charts hold on the GPU, until none of them painted it in its last frame. */
export interface Held {
  bytes: number;
  /** Charts that painted it. */
  owners: Set<object>;
}

/** A painter's uploads, each kept while a chart paints it. */
export class Uploads {
  bytes = 0;
  /** Each upload, and what deletes it. */
  readonly #held = new Map<Held, () => void>();
  /** Those each chart painted since its last `endFrame`. */
  readonly #painted = new Map<object, Set<Held>>();

  /** Keeps `upload`; `remove` deletes it from the GPU, and from where its painter finds it. */
  hold<T extends Held>(upload: T, remove: () => void): T {
    this.#held.set(upload, remove);
    this.bytes += upload.bytes;
    return upload;
  }

  /** Notes that chart `owner` paints `upload` in this frame. */
  paint(upload: Held, owner: object): void {
    upload.owners.add(owner);
    const painted = this.#painted.get(owner);
    if (painted) painted.add(upload);
    else this.#painted.set(owner, new Set([upload]));
  }

  discard(upload: Held): void {
    const remove = this.#held.get(upload)!;
    this.#held.delete(upload);
    this.bytes -= upload.bytes;
    for (const painted of this.#painted.values()) painted.delete(upload);
    remove();
  }

  /** Lets go of what `owner` held and did not paint in the frame that ends. */
  endFrame(owner: object): void {
    const painted = this.#painted.get(owner);
    for (const upload of this.#held.keys()) {
      if (painted?.has(upload) || !upload.owners.delete(owner)) continue;
      if (upload.owners.size === 0) this.discard(upload);
    }
    this.#painted.delete(owner);
  }

  /** Lets go of all `owner` held. */
  release(owner: object): void {
    this.#painted.delete(owner);
    this.endFrame(owner);
  }
}

/** What the page's painter lends those of 3D charts and networks (render/webgl3d.ts, render/webgl-network.ts). */
export interface Gpu {
  readonly gl: WebGL2RenderingContext;
  /** The plot-sized canvas clouds are drawn into, then copied from. */
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly maxPointSize: number;
  /** Sizes the canvas and the viewport, in device pixels. */
  resize(width: number, height: number): void;
  /** As `resize`, to `plot` at `pixelRatio`; its device size. */
  fit(plot: Rect, pixelRatio: number): [number, number];
}

/** Draws 3D charts' clouds through the page's painter (render/webgl3d.ts). */
export interface DeepClouds {
  paint(
    context: CanvasRenderingContext2D,
    mark: FaceGeometry,
    plot: Rect,
    pixelRatio: number,
    owner: object,
  ): boolean;
  endFrame(owner: object): void;
  release(owner: object): void;
  readonly bytes: number;
}

let shared: Painter | null | undefined;

/** The page's cloud painter, or undefined when WebGL2 is unavailable. */
export function cloudPainter(): CloudPainter | undefined {
  if (shared === undefined || (shared && !shared.usable)) shared = Painter.create();
  return shared ?? undefined;
}

/**
 * The page's painter if its context already has the parts `cloudsIn` asks
 * for, null where WebGL2 is unavailable, and undefined while it has to load.
 */
export function loadedPainter(parts: number): CloudPainter | null | undefined {
  return shared === null ? null : shared?.ready(parts) ? shared : undefined;
}

/** A part that fails to load leaves its marks to the CPU and 2D points to the painter. */
export function painterFor(parts: number): Promise<CloudPainter | undefined> {
  return load(parts).catch(cloudPainter);
}

/** Loads only the parts needed beyond 2D points (bits 2 and 4 of `cloudsIn`). */
async function load(parts: number): Promise<CloudPainter | undefined> {
  const [three, network] = await Promise.all([
    parts & 2 && import("./webgl3d.ts"),
    parts & 4 && import("./webgl-network.ts"),
  ]);
  const painter = cloudPainter() as Painter | undefined;
  if (three) painter?.deepen(three.deepClouds);
  if (network) painter?.network(network.NetworkPainter);
  return painter;
}

class Painter implements CloudPainter {
  /** What is drawn on the canvas for `owner` and not copied yet: where it goes, in CSS pixels, and how many series after the first. */
  #layer:
    | { owner: object; at: [x: number, y: number, width: number, height: number]; more: number }
    | undefined;
  /** Series the depth buffer tells apart, at 2 ** 15 depths each, and room before the nearest: under 2, none. */
  readonly #depths: number;
  readonly #canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly #gl: WebGL2RenderingContext;
  readonly #program: Program;
  /** Draws points of other shapes too, once there are any: null where it does not link. */
  #shapes: Program | null | undefined;
  readonly #vao: WebGLVertexArrayObject;
  /**
   * Clouds uploaded, by series (its rows for long-format series, which
   * share one y column, otherwise its y column), then by their looks.
   */
  readonly #clouds = new Map<object, Map<string, Upload>>();
  #uploads = new Uploads();
  readonly #gpu: Gpu;
  /** The 3D clouds' painter, once a 3D chart loaded it; null when it cannot draw. */
  #deep: DeepClouds | null | undefined;
  /** Networks' painter, once render/webgl-network.ts has loaded; null when its programs did not link. */
  #networks: NetworkPainter | null | undefined;
  #usable = true;

  static create(): Painter | null {
    const canvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(1, 1)
        : globalThis.document?.createElement("canvas");
    // A depth buffer for 3D clouds; 2D clouds leave it off. Without a GPU, a
    // browser may offer WebGL drawn on the CPU, which takes 2 to 10 times a
    // canvas' time: refused.
    const gl = canvas?.getContext("webgl2", {
      premultipliedAlpha: true,
      antialias: false,
      depth: true,
      stencil: false,
      failIfMajorPerformanceCaveat: true,
    }) as WebGL2RenderingContext | null | undefined;
    if (!canvas || !gl) return null;
    const program = link(gl, vertexSource(false), fragmentSource(false));
    return program ? new Painter(canvas, gl, program) : null;
  }

  constructor(
    canvas: HTMLCanvasElement | OffscreenCanvas,
    gl: WebGL2RenderingContext,
    program: Program,
  ) {
    this.#canvas = canvas;
    this.#gl = gl;
    this.#program = program;
    this.#vao = gl.createVertexArray()!;
    this.#depths = 2 ** (Math.min(24, gl.getParameter(gl.DEPTH_BITS)) - 15);
    const resize = (width: number, height: number) => {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
    };
    this.#gpu = {
      gl,
      canvas,
      maxPointSize: (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array)[1]!,
      resize,
      fit: (plot, pixelRatio) => {
        const width = Math.max(1, Math.round(plot.width * pixelRatio));
        const height = Math.max(1, Math.round(plot.height * pixelRatio));
        resize(width, height);
        return [width, height];
      },
    };
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.#usable = false;
      this.#clouds.clear();
      this.#uploads = new Uploads();
      this.#deep = undefined;
      this.#networks = undefined;
      this.#shapes = undefined;
    });
  }

  get usable(): boolean {
    return this.#usable && !this.#gl.isContextLost();
  }

  /**
   * Whether the context is usable and has the parts `cloudsIn` asks for (bits
   * 2 and 4). A part that failed to link (null) counts: its marks draw on the CPU.
   */
  ready(parts: number): boolean {
    return (
      this.usable &&
      (!(parts & 2) || this.#deep !== undefined) &&
      (!(parts & 4) || this.#networks !== undefined)
    );
  }

  get bytes(): number {
    return this.#uploads.bytes + (this.#deep?.bytes ?? 0) + (this.#networks?.bytes ?? 0);
  }

  /** Draws 3D clouds with the painter `create` makes, unless one was made. */
  deepen(create: (gpu: Gpu) => DeepClouds | null): void {
    if (this.#deep === undefined && this.usable) this.#deep = create(this.#gpu);
  }

  /** Draws networks with `painter`, unless one was made. */
  network(painter: typeof NetworkPainter): void {
    if (this.#networks === undefined && this.usable) this.#networks = painter.create(this.#gpu);
  }

  paint3d(
    context: CanvasRenderingContext2D,
    mark: FaceGeometry,
    plot: Rect,
    pixelRatio: number,
    owner: object,
  ): boolean {
    return this.usable && (this.#deep?.paint(context, mark, plot, pixelRatio, owner) ?? false);
  }

  paintNetwork(
    context: CanvasRenderingContext2D,
    mark: NetworkGeometry,
    plot: Rect,
    pixelRatio: number,
    owner: object,
  ): boolean {
    return this.usable && (this.#networks?.paint(context, mark, plot, pixelRatio, owner) ?? false);
  }

  paint(
    context: CanvasRenderingContext2D,
    mark: PointGeometry,
    plot: Rect,
    pixelRatio: number,
    owner: object,
    more = false,
  ): boolean {
    // Left by a chart whose painting failed.
    if (this.#layer?.owner !== owner) this.#layer = undefined;
    try {
      const drawn = this.#draw(context, mark, plot, pixelRatio, owner);
      // What is held goes under the points the caller draws when this was not.
      if (this.#layer && !(drawn && more && this.#depths >= 2)) {
        context.drawImage(this.#canvas, ...this.#layer.at);
        this.#layer = undefined;
      }
      return drawn;
    } catch (error) {
      const gl = this.#gl;
      this.#layer = undefined;
      gl.disable(gl.DEPTH_TEST);
      gl.colorMask(true, true, true, true);
      gl.blendEquation(gl.FUNC_ADD);
      gl.bindVertexArray(null);
      throw error;
    }
  }

  /** Draws a cloud on the canvas: over those not copied yet, or alone. */
  #draw(
    context: CanvasRenderingContext2D,
    mark: PointGeometry,
    plot: Rect,
    pixelRatio: number,
    owner: object,
  ): boolean {
    const { cloud, ring } = mark;
    if (!cloud || !this.usable) return false;
    if (cloud.end <= cloud.start) return true;
    const gl = this.#gl;
    // Opaque points of several colors paint color by color (see draw/point.ts).
    const { shapes } = cloud;
    // A selection may draw them larger than their mark does.
    if (shapes && mark.radius * pixelRatio > shapes.largest) return false;
    const edge = ((ring?.width ?? 0) / 2) * pixelRatio;
    /** Whether the ring of points of radius `r` reaches past what is known of their shape. */
    const past = (r: number) =>
      shapes && edge > 0 && edge + 0.5 > r * pixelRatio * (NEAR - shapes.reach);
    if (past(mark.radius)) return false;
    if (shapes && this.#shapes === undefined) this.#shapes = shapesProgram(gl, shapes.outlines);
    const drawing = shapes ? this.#shapes : this.#program;
    if (!drawing) return false;
    const byColor = mark.opaque && !ring && cloud.looks?.palette !== undefined;
    let upload = this.#upload(context, mark, byColor);
    // A stream's range may still reach points it has dropped (an outlier
    // gone), costing precision; one fresh upload fits it to what is left.
    if (!this.#placeable(upload, cloud, pixelRatio) && upload.stream?.dropped) {
      upload = this.#upload(context, mark, byColor, true);
    }
    this.#uploads.paint(upload, owner);
    if (cloud.looks?.radius && past(upload.least)) return false;

    // Clip space from the scales' mappings: pixel = offset + (v - origin) * factor,
    // with v = min + u * span for the uploaded u.
    const axis = (
      map: Mapping,
      normalized: Normalized,
      start: number,
      length: number,
      flip: boolean,
    ) => {
      // From the value drawn nearest the view's center, not the mapping's
      // origin, which may lie so many pixels off (a map's plane's) that
      // float32 loses the view.
      const { min, span } = normalized;
      const center = map.origin + (start + length / 2 - map.offset) / map.factor;
      const origin = Math.min(min + span, Math.max(min, center || 0));
      const at = map.offset + (origin - map.origin) * map.factor;
      const shift = (origin - min) / span;
      const high = Math.fround(shift);
      const sign = flip ? -1 : 1;
      return {
        high,
        low: shift - high,
        scale: (sign * normalized.span * map.factor * 2) / length,
        offset: sign * (((at - start) * 2) / length - 1),
      };
    };
    if (!this.#placeable(upload, cloud, pixelRatio)) return false;
    // The device pixels the plot covers, so the copy lands on them unscaled.
    const x0 = Math.floor(plot.x * pixelRatio);
    const y0 = Math.floor(plot.y * pixelRatio);
    const width = Math.max(1, Math.ceil((plot.x + plot.width) * pixelRatio) - x0);
    const height = Math.max(1, Math.ceil((plot.y + plot.height) * pixelRatio) - y0);
    const css = (pixels: number) => pixels / pixelRatio;
    const wide = shapes?.reach ?? 1;
    const extent = mark.radius * wide * pixelRatio + edge + 0.5;
    const sprites = 2 * extent <= this.#gpu.maxPointSize;
    // Browsers may leave out sprites whose center is out of view, so it
    // takes in those that reach the plot.
    const pad = sprites ? Math.ceil(extent) : 0;
    const [across, down] = [width + 2 * pad, height + 2 * pad];
    const [ax, ay] = upload.axes;
    const x = axis(cloud.xMap, ax, css(x0 - pad), css(across), false);
    const y = axis(cloud.yMap, ay, css(y0 - pad), css(down), true);
    const safe = [x, y].every(
      (a) =>
        Math.abs(a.high) < UNIFORM_LIMIT &&
        Math.abs(a.scale) < UNIFORM_LIMIT &&
        Number.isFinite(a.offset),
    );
    if (!safe) return false;

    const under = this.#layer;
    if (!under) {
      this.#gpu.resize(width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.#layer = { owner, at: [css(x0), css(y0), css(width), css(height)], more: 0 };
    }
    gl.viewport(-pad, -pad, across, down);
    gl.useProgram(drawing.program);
    gl.bindVertexArray(this.#vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const { u } = drawing;
    gl.uniform2f(u.shiftHigh!, x.high, y.high);
    gl.uniform2f(u.shiftLow!, x.low, y.low);
    gl.uniform2f(u.scale!, x.scale, y.scale);
    gl.uniform2f(u.offset!, x.offset, y.offset);
    const margin = 2 * (cloud.margin ?? UNIFORM_LIMIT) * pixelRatio;
    gl.uniform2f(u.within!, (width + margin) / across, (height + margin) / down);
    gl.uniform1f(u.ratio!, pixelRatio);
    gl.uniform1f(u.wide!, wide);
    gl.uniform2f(u.size!, across, down);
    gl.uniform1f(u.edge!, edge);
    gl.uniform1i(u.sprites!, sprites ? 1 : 0);
    // In an order of their own, points in the plot are anywhere among the others.
    const [first, count] = byColor
      ? [0, upload.length]
      : [(upload.stream?.start ?? 0) + cloud.start, cloud.end - cloud.start];
    // From the first point: no base instance in WebGL2.
    const read = (location: number, buffer: number, floats: number, at = 0) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, upload.buffers[buffer]!);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribDivisor(location, sprites ? 0 : 1);
      if (floats) gl.vertexAttribPointer(location, floats, gl.FLOAT, false, 8, first * 8 + at);
      else gl.vertexAttribPointer(location, 4, gl.UNSIGNED_BYTE, true, 8, first * 8 + at);
    };
    read(0, 0, 2);
    read(1, 1, 2);
    gl.disableVertexAttribArray(2);
    gl.disableVertexAttribArray(3);
    gl.vertexAttrib1f(2, (shapes?.symbol ?? 0) * 4096 + mark.radius);
    gl.vertexAttrib4f(3, 1, 1, 1, 1);
    const { radius, palette, opacity, shape } = cloud.looks ?? {};
    if (radius || shape) read(2, 2, 1);
    if (palette || opacity) read(3, 2, 0, 4);
    const [r, g, b, a] = palette ? [1, 1, 1, 1] : rgba(context, mark.fill);
    gl.uniform4f(u.fill!, r, g, b, a * mark.fillOpacity);
    const [sr, sg, sb, sa] = ring ? rgba(context, ring.color) : [0, 0, 0, 0];
    const alpha = sa * (ring?.opacity ?? 1);
    gl.uniform4f(u.ring!, sr * alpha, sg * alpha, sb * alpha, alpha);
    // Opaque points of one fill cover a pixel once, as in one path on a
    // canvas, however many lie at one place. Dots within a pixel add up.
    const once = mark.opaque && !ring && !palette && mark.radius * pixelRatio >= 1;
    const draw = () => {
      if (sprites) gl.drawArrays(gl.POINTS, 0, count);
      else gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    };
    if (!once) draw();
    else if (!under) {
      gl.blendEquation(gl.MAX);
      draw();
      gl.blendEquation(gl.FUNC_ADD);
    } else {
      // Over other colors, the greatest coverage is found first, as depth in
      // steps of 8 (of a series' 2 ** 15), each series nearer than the last;
      // then it alone passes, once: drawn 4 nearer than it was found, it
      // hides its equals.
      const nth = under.more++ % (this.#depths - 1);
      if (nth === 0) gl.clear(gl.DEPTH_BUFFER_BIT);
      const start = 1 - nth / this.#depths;
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.colorMask(false, false, false, false);
      gl.uniform2f(u.depth!, start, 1 / this.#depths);
      draw();
      gl.colorMask(true, true, true, true);
      gl.uniform2f(u.depth!, start - 2 ** -13 / this.#depths, 1 / this.#depths);
      draw();
      gl.disable(gl.DEPTH_TEST);
    }
    gl.bindVertexArray(null);
    return true;
  }

  endFrame(owner: object): void {
    if (this.#layer?.owner === owner) this.#layer = undefined;
    this.#uploads.endFrame(owner);
    this.#deep?.endFrame(owner);
    this.#networks?.endFrame(owner);
  }

  release(owner: object): void {
    this.#uploads.release(owner);
    this.#deep?.release(owner);
    this.#networks?.release(owner);
  }

  /** Whether the GPU can place an upload's points within a quarter pixel at the cloud's zoom. */
  #placeable(upload: Upload, cloud: PointCloud, pixelRatio: number): boolean {
    const [ax, ay] = upload.axes;
    if (!(ax.finite && ay.finite)) return false;
    const error =
      Math.max(ax.span * Math.abs(cloud.xMap.factor), ay.span * Math.abs(cloud.yMap.factor)) *
      pixelRatio *
      RELATIVE_ERROR;
    return error < 0.25;
  }

  /**
   * The cloud's columns and looks on the GPU, uploaded again only when they
   * changed (or always, `fresh`); streams take appended points and drop the
   * first ones in place, but for those drawn color by color (`byColor`).
   */
  #upload(
    context: CanvasRenderingContext2D,
    mark: PointGeometry,
    byColor: boolean,
    fresh = false,
  ): Upload {
    const cloud = mark.cloud!;
    const { looks } = cloud;
    const xLog = cloud.xMap.log;
    const yLog = cloud.yMap.log;
    const length = cloud.rows?.length ?? cloud.y.length;
    const key = cloud.stream?.key ?? cloud.rows ?? cloud.y;
    // Of radii and shapes, which are uploaded as one, those rows do not have are the mark's.
    const rest = looks?.shape ? !looks.radius && mark.radius : looks?.radius && mark.symbol;
    const look = `${cloud.places?.key}|${looks && byColor + looks.key + rest}`;
    const held = this.#clouds.get(key) ?? new Map<string, Upload>();
    const cached = held.get(look);
    if (cached && cached.xLog === xLog && cached.yLog === yLog) {
      const current =
        cached.x === cloud.x &&
        cached.y === cloud.y &&
        cached.rows === cloud.rows &&
        cached.version === cloud.version &&
        cached.length === length;
      if (!fresh && (current || (cloud.stream && this.#follow(context, cached, mark))))
        return cached;
    }
    const owners = cached?.owners ?? new Set<object>();
    if (cached) this.#uploads.discard(cached);

    // Values in the axis' units: log10 on log axes, NaN where unplaceable.
    const rows = byColor ? colorOrder(looks!.color!, cloud.rows, length) : cloud.rows;
    const xs = axisValues(cloud, "x", rows, 0, length);
    const ys = axisValues(cloud, "y", rows, 0, length);
    // Normalizing each axis to [0, 1] over its data keeps every value, and
    // the sentinel for missing ones, within float32 range. A stream seen
    // changing gets room in its buffers and range for points to come; until
    // then its upload is as small as any.
    const stream = byColor ? undefined : cloud.stream;
    const growing = stream !== undefined && cached?.stream !== undefined;
    const axes: [Normalized, Normalized] = growing
      ? [padded(normalization(xs)), padded(normalization(ys))]
      : [normalization(xs), normalization(ys)];
    const capacity = growing ? Math.max(1024, Math.ceil(length * STREAM_GROWTH)) : length;
    const high = new Float32Array(capacity * 2).fill(MISSING);
    const low = new Float32Array(capacity * 2);
    encode(xs, ys, length, axes, high, low);
    const columns = [high, low];
    let least = Infinity;
    if (looks) {
      const own = new Float32Array(capacity * 2);
      least = encodeLooks(context, mark, (i) => (rows ? rows[i]! : i), length, own, high);
      columns.push(own);
    }
    const gl = this.#gl;
    const buffers = columns.map((data) => bufferOf(gl, data, stream && gl.DYNAMIC_DRAW));
    const upload: Upload = {
      x: cloud.x,
      y: cloud.y,
      rows: cloud.rows,
      version: cloud.version,
      length,
      xLog,
      yLog,
      axes,
      buffers,
      least,
      bytes: columns.length * high.byteLength,
      owners,
      ...(stream && {
        stream: {
          offset: stream.offset,
          modified: stream.modified,
          start: 0,
          capacity,
          dropped: false,
        },
      }),
    };
    this.#clouds.set(key, held.set(look, upload));
    return this.#uploads.hold(upload, () => {
      for (const buffer of buffers) gl.deleteBuffer(buffer);
      held.delete(look);
      if (held.size === 0) this.#clouds.delete(key);
    });
  }

  /**
   * Brings a stream's upload up to date when rows were only appended and
   * dropped from the front since: the first points are skipped and new ones
   * written after the last, when they fit the buffers and the normalized
   * range. Whether it could.
   */
  #follow(context: CanvasRenderingContext2D, upload: Upload, mark: PointGeometry): boolean {
    const cloud = mark.cloud!;
    const held = upload.stream;
    const stream = cloud.stream!;
    if (!held || held.modified !== stream.modified) return false;
    const length = cloud.rows?.length ?? cloud.y.length;
    const dropped = stream.offset - held.offset;
    const kept = upload.length - dropped;
    if (dropped < 0 || kept < 0 || length < kept) return false;
    const start = held.start + dropped;
    if (start + length > held.capacity) return false;
    // A window that shrank far below its buffers gives the room back.
    if (held.capacity > 1024 && length * 4 < held.capacity) return false;
    if (length > kept) {
      const count = length - kept;
      const high = new Float32Array(count * 2).fill(MISSING);
      const low = new Float32Array(count * 2);
      const { rows } = cloud;
      const xs = axisValues(cloud, "x", rows, kept, length);
      const ys = axisValues(cloud, "y", rows, kept, length);
      if (!encode(xs, ys, count, upload.axes, high, low)) return false;
      const columns = [high, low];
      if (cloud.looks) {
        const own = new Float32Array(count * 2);
        const rowOf = (i: number) => (rows ? rows[kept + i]! : kept + i);
        upload.least = Math.min(upload.least, encodeLooks(context, mark, rowOf, count, own, high));
        columns.push(own);
      }
      const gl = this.#gl;
      for (const [i, data] of columns.entries()) {
        gl.bindBuffer(gl.ARRAY_BUFFER, upload.buffers[i]!);
        gl.bufferSubData(gl.ARRAY_BUFFER, (start + kept) * 8, data);
      }
    }
    held.start = start;
    held.offset = stream.offset;
    held.dropped ||= dropped > 0;
    upload.length = length;
    upload.version = cloud.version;
    upload.x = cloud.x;
    upload.y = cloud.y;
    upload.rows = cloud.rows;
    return true;
  }
}

/**
 * Where a cloud's positions `[from, to)` are along `axis`, in its units: a
 * view of the column for whole columns on linear axes, otherwise gathered
 * rows, places in bands, or log10 values (NaN when not positive).
 */
function axisValues(
  cloud: PointCloud,
  axis: "x" | "y",
  rows: Uint32Array | undefined,
  from: number,
  to: number,
): NumericArray {
  const column = cloud[axis];
  const place = cloud.places?.[axis];
  const { log } = cloud[`${axis}Map`];
  if (!rows && !log && !place) return column.subarray(from, to);
  const out = new Float64Array(to - from);
  for (let k = from; k < to; k++) {
    const row = rows ? rows[k]! : k;
    const v = place ? place(row) : column[row]!;
    out[k - from] = log ? (v > 0 ? Math.log10(v) : Number.NaN) : v;
  }
  return out;
}

/**
 * Writes the first `length` points as normalized float32 pairs and their
 * remainders into `high` and `low`. Missing values keep the sentinel.
 * Whether every placeable point fell inside the normalized range.
 */
function encode(
  xs: NumericArray,
  ys: NumericArray,
  length: number,
  [ax, ay]: readonly [Normalized, Normalized],
  high: Float32Array,
  low: Float32Array,
): boolean {
  let fits = true;
  for (let k = 0; k < length; k++) {
    const vx = xs[k]!;
    const vy = ys[k]!;
    // Missing values keep the sentinel.
    if (!(vx - vx === 0 && vy - vy === 0)) continue;
    const ux = (vx - ax.min) / ax.span;
    const uy = (vy - ay.min) / ay.span;
    // A placeable value whose normalized position overflows cannot be drawn
    // with this normalization.
    if (!(ux - ux === 0 && uy - uy === 0)) {
      fits = false;
      continue;
    }
    if (ux < 0 || ux > 1 || uy < 0 || uy > 1) fits = false;
    const at = k * 2;
    const hx = Math.fround(ux);
    const hy = Math.fround(uy);
    high[at] = hx;
    high[at + 1] = hy;
    low[at] = ux - hx;
    low[at + 1] = uy - hy;
  }
  return fits;
}

/**
 * Writes what the looks give the first `length` points, `rowOf` each its
 * row, into `own`: a radius, then a color's four bytes. Those without a
 * look they need are marked missing in `high` (see `encode`). The least
 * radius of the others.
 */
function encodeLooks(
  context: CanvasRenderingContext2D,
  mark: PointGeometry,
  rowOf: (i: number) => number,
  length: number,
  own: Float32Array,
  high: Float32Array,
): number {
  const { shapes, looks } = mark.cloud!;
  const { radius, color, palette, opacity, shape } = looks!;
  const bytes = new Uint8ClampedArray(own.buffer);
  const colors: number[][] = [];
  const white = [1, 1, 1, 1];
  let least = Infinity;
  for (let i = 0; i < length; i++) {
    const row = rowOf(i);
    const r = radius ? radius(row) : mark.radius;
    const tone = color ? color(row) : 0;
    const alpha = opacity ? opacity(row) : 1;
    const index = shape ? shape(row) : (shapes?.symbol ?? 0);
    if (!(r > 0 && tone >= 0 && alpha >= 0 && index >= 0)) {
      high[i * 2] = MISSING;
      continue;
    }
    if (r < least) least = r;
    own[i * 2] = index * 4096 + r;
    let tint = white;
    if (palette) {
      colors[tone] ??= rgba(context, palette[tone]!);
      tint = colors[tone]!;
    }
    const at = i * 8 + 4;
    bytes[at] = tint[0]! * 255;
    bytes[at + 1] = tint[1]! * 255;
    bytes[at + 2] = tint[2]! * 255;
    bytes[at + 3] = tint[3]! * alpha * 255;
  }
  return least;
}

/** The program for points of every shape, bound to how far each place is off each of `outlines`. */
function shapesProgram(
  gl: WebGL2RenderingContext,
  outlines: readonly (readonly number[])[],
): Program | null {
  const program = link(gl, vertexSource(true), fragmentSource(true));
  // In radii, negative inside, a layer each.
  const off = new Float32Array(outlines.length * TILE * TILE);
  let at = 0;
  for (const v of outlines)
    for (let j = 0; j < TILE; j++)
      for (let i = 0; i < TILE; i++) {
        let nearest = Infinity;
        let side = 1;
        // Along each edge, from the corner before to this one.
        for (let k = 0, from = v.length - 2; k < v.length; from = k, k += 2) {
          const x = ((i + 0.5) / TILE - 0.5) * 2 * FAR - v[from]!;
          const y = ((j + 0.5) / TILE - 0.5) * 2 * FAR - v[from + 1]!;
          const dx = v[k]! - v[from]!;
          const dy = v[k + 1]! - v[from + 1]!;
          const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy)));
          nearest = Math.min(nearest, (x - t * dx) ** 2 + (y - t * dy) ** 2);
          if (y < 0 !== y < dy && x < (y * dx) / dy) side = -side;
        }
        off[at++] = side * Math.sqrt(nearest);
      }
  // The only texture of its kind, so it stays bound.
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R16F, TILE, TILE, outlines.length);
  const box = [0, 0, 0, 0, TILE, TILE, outlines.length] as const;
  gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, ...box, gl.RED, gl.FLOAT, off);
  return program;
}

/** A cloud's first `length` rows by their colors, low to high, then as they are. */
function colorOrder(
  color: (row: number) => number,
  rows: Uint32Array | undefined,
  length: number,
): Uint32Array {
  // A counting sort, those without a color (-1) first.
  const starts: number[] = [];
  const tones = new Float32Array(length);
  for (let k = 0; k < length; k++) {
    const tone = color(rows ? rows[k]! : k) + 1;
    tones[k] = tone;
    starts[tone + 1] = (starts[tone + 1] ?? 0) + 1;
  }
  for (let c = 0; c < starts.length; c++) starts[c] = (starts[c] ?? 0) + (starts[c - 1] ?? 0);
  const order = new Uint32Array(length);
  for (let k = 0; k < length; k++) order[starts[tones[k]!]!++] = rows ? rows[k]! : k;
  return order;
}

/** A normalization widened past each end of the data, for values still to come. */
function padded(normalized: Normalized): Normalized {
  if (!normalized.finite) return normalized;
  const pad = normalized.span * STREAM_HEADROOM;
  const span = normalized.span + 2 * pad;
  return Number.isFinite(span) ? { min: normalized.min - pad, span, finite: true } : normalized;
}

/** The finite range of values, as an origin and a nonzero span. */
function normalization(values: NumericArray): Normalized {
  let min = Infinity;
  let max = -Infinity;
  for (let k = 0; k < values.length; k++) {
    const v = values[k]!;
    if (v < min && v > -Infinity) min = v;
    if (v > max && v < Infinity) max = v;
  }
  if (!(min <= max)) return { min: 0, span: 1, finite: true };
  const span = max - min;
  if (!Number.isFinite(span)) return { min, span: 1, finite: false };
  return { min, span: span > 0 ? span : 1, finite: true };
}

/** A linked program, and where each uniform it reads is, by name. */
export interface Program {
  readonly program: WebGLProgram;
  readonly u: Readonly<Record<string, WebGLUniformLocation | null>>;
}

/** The program of two shaders; null where they do not compile or link. */
export function link(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
): Program | null {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
  };
  const vertex = compile(gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
  if (!vertex || !fragment) return null;
  const program = gl.createProgram()!;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
    const { name } = gl.getActiveUniform(program, i)!;
    u[name] = gl.getUniformLocation(program, name);
  }
  return { program, u };
}

/** A new buffer of `data`, bound to `target`: vertices drawn many times, by default. */
export function bufferOf(
  gl: WebGL2RenderingContext,
  data: AllowSharedBufferSource,
  usage: number = gl.STATIC_DRAW,
  target: number = gl.ARRAY_BUFFER,
): WebGLBuffer {
  const buffer = gl.createBuffer()!;
  gl.bindBuffer(target, buffer);
  gl.bufferData(target, data, usage);
  return buffer;
}

const colors = new Map<string, [number, number, number, number]>();
type Swatch = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
let swatch: Swatch | null | undefined;

/**
 * A CSS color as sRGB RGBA in [0, 1], found by painting one pixel, so every
 * syntax the browser accepts (color(), oklch(), named colors) converts the
 * same way Canvas would. `currentColor` resolves against the chart's canvas.
 */
export function rgba(
  context: CanvasRenderingContext2D,
  color: string,
): [number, number, number, number] {
  const resolved =
    color.toLowerCase() === "currentcolor" && "ownerDocument" in context.canvas
      ? getComputedStyle(context.canvas).color
      : color;
  const cached = colors.get(resolved);
  if (cached) return cached;
  if (swatch === undefined) {
    const canvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(1, 1)
        : document.createElement("canvas");
    swatch = canvas.getContext("2d", { willReadFrequently: true }) as Swatch | null;
  }
  if (!swatch) return [0, 0, 0, 1];
  swatch.clearRect(0, 0, 1, 1);
  swatch.fillStyle = "#000";
  swatch.fillStyle = resolved;
  swatch.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = swatch.getImageData(0, 0, 1, 1).data;
  const value: [number, number, number, number] = [r! / 255, g! / 255, b! / 255, a! / 255];
  if (colors.size > 256) colors.clear();
  colors.set(resolved, value);
  return value;
}
