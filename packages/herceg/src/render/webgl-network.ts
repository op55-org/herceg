// Draws large networks with WebGL2, through the page's cloud painter
// (render/webgl.ts), as the Canvas path draws them (draw/network.ts):
//
// - Each stroke of links is one composite, as a Canvas stroke is: its links
//   write their coverage into a mask, each covering what the others leave,
//   and the mask is then composited once in the stroke's color.
// - Nodes are instanced in stacking order, each filled and then ringed in
//   its fragment; blending follows instance order, so a later node covers
//   an earlier one's ring as on Canvas.
//
// Positions come as a texture of nodes' CSS pixels, uploaded when they
// move; what a sketch draws (links' ends, nodes' order, radii, and colors)
// is uploaded once. Everything is drawn into the shared canvas over the
// network's device pixels, then copied into the chart's canvas unscaled.

import type { LinkStroke, NetworkGeometry, NetworkSketch, Rect } from "../scene/scene.ts";
import { linksOverlap } from "./network-overlap.ts";
import { type Gpu, link, rgba } from "./webgl.ts";

/** Texels a row of the positions texture holds: x, y per node. */
const ROW = 1024;
/**
 * Pieces a bowed link's curve is drawn in (see `startOf`): within a tenth
 * of a pixel of curves bowed 28 pixels, and at most a sixteenth of its
 * turning apart.
 */
const PIECES = 32;
/**
 * Positions farther than this from the network's pixels, in device pixels,
 * are placed on the CPU: float32 holds them to an eighth of a pixel.
 */
const REACH = 2 ** 21;

// Coverage of a pixel by a band `h` wide either side of a line, the pixel
// `d` from it: a box filter across the band.
const COVER = `float cover(float d, float h) { return clamp(min(d + .5, h) - max(d - .5, -h), 0., 1.); }`;

// Mode 0: a link between two nodes from the positions texture, and with
// `arrow`, its arrowhead's sides (pieces 1 and 2). Mode 1: a segment as
// given. Both are rectangles with butt ends. Mode 2: a piece of a quadratic
// curve, between the curve's normals at the piece's ends, as Canvas sweeps
// a stroke along a curve: butt ends at the curve's ends only.
const LINK_VERTEX = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec2 ends;
layout(location = 1) in float tip;
layout(location = 2) in vec4 a;
layout(location = 3) in vec2 b;
uniform highp sampler2D places;
uniform int mode;
uniform vec2 origin;
uniform vec2 size;
uniform float ratio;
uniform float halfWidth;
uniform vec2 arrow;
// From the link's start along it, across the piece drawn, from the link's
// end back along it, and from the piece's start along it.
out vec4 local;
// Whether the piece's start and end are the link's own (butt) ends, and its length.
flat out vec3 piece;
vec2 place(float at) { int node = int(at); return texelFetch(places, ivec2(node % ${ROW}, node / ${ROW}), 0).xy; }
vec2 bezier(float t) { return mix(mix(a.xy, a.zw, t), mix(a.zw, b, t), t); }
float cross2(vec2 u, vec2 v) { return u.x * v.y - u.y * v.x; }
// Where the curve's k-th piece starts: pieces span equal parts of t plus
// the share of the curve's turning done by t, so a curve trimmed to turn
// back at its end gets pieces around the turn. (Its direction moves along
// a line from the start's to the end's, turning less than half a turn.)
float startOf(int k) {
  vec2 from = a.zw - a.xy, to = b - a.zw;
  float whole = length(from) > 0. && length(to) > 0. ? atan(cross2(from, to), dot(from, to)) : 0.;
  float goal = 2. * float(k) / ${PIECES}.;
  float lo = 0., hi = 1.;
  for (int i = 0; i < 14; i++) {
    float t = .5 * (lo + hi);
    vec2 d = mix(from, to, t);
    float turned = whole != 0. ? atan(cross2(from, d), dot(from, d)) / whole : t;
    if (t + turned < goal) lo = t;
    else hi = t;
  }
  return k == 0 ? 0. : k == ${PIECES} ? 1. : .5 * (lo + hi);
}
// The curve's direction at t, or its chord's where the curve stops there.
vec2 heading(float t) {
  vec2 d = mix(a.zw - a.xy, b - a.zw, t);
  if (length(d) == 0.) d = b - a.xy;
  return length(d) > 0. ? normalize(d) : vec2(0.);
}
vec4 clip(vec2 at, bool drawn) {
  return drawn ? vec4(at.x / size.x * 2. - 1., 1. - at.y / size.y * 2., 0., 1.) : vec4(2., 2., 0., 1.);
}
void main() {
  int k = gl_VertexID / 6;
  int corner = gl_VertexID % 6;
  bool atEnd = corner == 1 || corner >= 4;
  float side = corner >= 2 && corner != 4 ? 1. : -1.;
  float reach = halfWidth + .5;
  if (mode == 2) {
    float t0 = startOf(k), t1 = startOf(k + 1);
    vec2 u = heading(atEnd ? t1 : t0), u0 = heading(0.), u1 = heading(1.);
    vec2 p0 = a.xy * ratio - origin, p1 = b * ratio - origin;
    vec2 c0 = bezier(t0) * ratio - origin, c1 = bezier(t1) * ratio - origin;
    vec2 at = (atEnd ? c1 : c0) + vec2(-u.y, u.x) * side * reach;
    // Half a pixel past the curve's own ends, for their antialiasing.
    if (k == 0 && !atEnd) at -= u0 * .5;
    if (k == ${PIECES - 1} && atEnd) at += u1 * .5;
    // Coverage comes from the distance to the piece's chord: where a tight
    // turn folds the pieces' inner sides over, that still measures.
    float l = length(c1 - c0);
    vec2 v = l > 0. ? (c1 - c0) / l : u;
    local = vec4(dot(at - p0, u0), dot(at - c0, vec2(-v.y, v.x)), dot(p1 - at, u1), dot(at - c0, v));
    piece = vec3(k == 0, k == ${PIECES - 1}, l);
    gl_Position = clip(at, length(u0) > 0.);
    return;
  }
  vec2 p0 = a.xy, p1 = a.zw;
  if (mode == 0) {
    vec2 s = place(ends.x), t = place(ends.y);
    float l = length(t - s);
    vec2 u = l > 0. ? (t - s) / l : vec2(0.);
    vec2 e = tip > 0. ? t - u * tip : t;
    p0 = k == 0 ? s : e;
    float turn = k == 1 ? arrow.y : -arrow.y;
    p1 = k == 0 ? e : e - arrow.x * vec2(u.x * cos(turn) - u.y * sin(turn), u.x * sin(turn) + u.y * cos(turn));
  }
  p0 = p0 * ratio - origin;
  p1 = p1 * ratio - origin;
  float l = length(p1 - p0);
  vec2 u = l > 0. ? (p1 - p0) / l : vec2(1., 0.);
  // Out to where coverage ends, half a pixel past the edges: links' area is what the GPU spends on.
  float along = atEnd ? l + .5 : -.5;
  vec2 at = p0 + u * along + vec2(-u.y, u.x) * side * reach;
  local = vec4(along, side * reach, l - along, along);
  piece = vec3(1., 1., l);
  // Nothing of a link without length, as Canvas strokes it with butt ends.
  gl_Position = clip(at, l > 0.);
}`;

const LINK_FRAGMENT = `#version 300 es
precision highp float;
in vec4 local;
flat in vec3 piece;
uniform float halfWidth;
uniform vec4 color;
out vec4 fragment;
${COVER}
void main() {
  // A box filter along the link, cut at its butt ends; across, the
  // distance to the piece, round where pieces of a curve meet.
  float along = min(.5, piece.x > 0. ? local.x : 1.) + min(.5, piece.y > 0. ? local.z : 1.);
  float beyond = (piece.x > 0. ? 0. : max(0., -local.w)) + (piece.y > 0. ? 0. : max(0., local.w - piece.z));
  fragment = color * cover(length(vec2(beyond, local.y)), halfWidth) * clamp(along, 0., 1.);
}`;

// The mask over the network's pixels, in the stroke's color.
const COMPOSITE_VERTEX = `#version 300 es
void main() { gl_Position = vec4(float(gl_VertexID & 1) * 2. - 1., float(gl_VertexID >> 1) * 2. - 1., 0., 1.); }`;

const COMPOSITE_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D mask;
uniform vec4 color;
out vec4 fragment;
void main() { fragment = color * texelFetch(mask, ivec2(gl_FragCoord.xy), 0).r; }`;

// A node over a square of its reach: its fill, its ring over it in the
// fragment, then over what is drawn.
const NODE_VERTEX = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in float node;
layout(location = 1) in float radius;
layout(location = 2) in vec4 fill;
uniform highp sampler2D places;
uniform vec2 origin;
uniform vec2 size;
uniform float ratio;
uniform float ring;
out vec2 local;
flat out float r;
flat out vec4 color;
void main() {
  int i = int(node);
  vec2 c = texelFetch(places, ivec2(i % ${ROW}, i / ${ROW}), 0).xy * ratio - origin;
  r = radius * ratio;
  local = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * (r + ring * .5 + .5);
  color = fill;
  vec2 at = c + local;
  gl_Position = vec4(at.x / size.x * 2. - 1., 1. - at.y / size.y * 2., 0., 1.);
}`;

const NODE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 local;
flat in float r;
flat in vec4 color;
uniform vec4 stroke;
uniform float ring;
uniform float opacity;
out vec4 fragment;
${COVER}
void main() {
  float d = length(local);
  float f = color.a * opacity * cover(d, r);
  vec4 k = stroke * cover(d - r, ring * .5);
  fragment = k + (1. - k.a) * vec4(color.rgb * f, f);
}`;

/** What one network sketch holds on the GPU. */
interface Held {
  links: WebGLVertexArrayObject;
  nodes: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  places: WebGLTexture;
  /** x, y per node as uploaded, and the positions' revision they are. */
  staged: Float32Array;
  revision: string | undefined;
  bytes: number;
  /** Charts that drew it; released when none did in its last frame. */
  owners: Set<object>;
}

type Program = { program: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };

function program(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program | null {
  const made = link(gl, vertex, fragment);
  if (!made) return null;
  const u: Program["u"] = {};
  for (let i = gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
    const name = gl.getActiveUniform(made, i)!.name;
    u[name] = gl.getUniformLocation(made, name);
  }
  return { program: made, u };
}

export class NetworkPainter {
  readonly #gpu: Gpu;
  readonly #links: Program;
  readonly #composite: Program;
  readonly #nodes: Program;
  /** Coverage of the stroke being drawn, as large as the largest network drawn. */
  #mask: { texture: WebGLTexture; framebuffer: WebGLFramebuffer; width: number; height: number };
  /** Segments and curves given each draw, the bytes its store holds, and their vertex array. */
  readonly #given: WebGLBuffer;
  #givenBytes = 0;
  readonly #givenArray: WebGLVertexArrayObject;
  readonly #held = new Map<NetworkSketch, Held>();
  /** Per sketch, whether links of a stroke run along each other, where nodes stood unzoomed. */
  readonly #overlaps = new WeakMap<NetworkSketch, { revision: string; overlaps: boolean }>();
  readonly #painted = new Map<object, Set<Held>>();
  #bytes = 0;

  static create(gpu: Gpu): NetworkPainter | null {
    const gl = gpu.gl;
    const links = program(gl, LINK_VERTEX, LINK_FRAGMENT);
    const composite = program(gl, COMPOSITE_VERTEX, COMPOSITE_FRAGMENT);
    const nodes = program(gl, NODE_VERTEX, NODE_FRAGMENT);
    return links && composite && nodes ? new NetworkPainter(gpu, links, composite, nodes) : null;
  }

  constructor(gpu: Gpu, links: Program, composite: Program, nodes: Program) {
    const gl = gpu.gl;
    this.#gpu = gpu;
    this.#links = links;
    this.#composite = composite;
    this.#nodes = nodes;
    this.#mask = {
      texture: gl.createTexture()!,
      framebuffer: gl.createFramebuffer()!,
      width: 0,
      height: 0,
    };
    this.#given = gl.createBuffer()!;
    this.#givenArray = gl.createVertexArray()!;
  }

  get bytes(): number {
    return this.#bytes + this.#mask.width * this.#mask.height + this.#givenBytes;
  }

  /**
   * Draws `mark` over `plot` into `context`; false, drawing nothing, when a
   * position lies beyond what float32 holds to an eighth of a device pixel,
   * or while links of a stroke run along each other (see `linksOverlap`),
   * which Canvas covers once and the mask, counting each link's coverage as
   * if apart from the others', would draw darker.
   */
  paint(
    context: CanvasRenderingContext2D,
    mark: NetworkGeometry,
    plot: Rect,
    ratio: number,
    owner: object,
  ): boolean {
    const gl = this.#gpu.gl;
    // The device pixels the plot covers, so the copy lands on them unscaled.
    const x0 = Math.floor(plot.x * ratio);
    const y0 = Math.floor(plot.y * ratio);
    const width = Math.max(1, Math.ceil((plot.x + plot.width) * ratio) - x0);
    const height = Math.max(1, Math.ceil((plot.y + plot.height) * ratio) - y0);
    // Before anything is uploaded, so a network the CPU draws holds nothing here.
    if (!within(mark.at, x0, y0, ratio)) return false;
    for (const { segments, curves } of mark.strokes)
      for (const given of [segments, curves])
        if (given && !within(given, x0, y0, ratio)) return false;
    if (this.#overlap(mark)) return false;
    const held = this.#hold(context, mark);
    this.#place(held, mark);
    held.owners.add(owner);
    const painted = this.#painted.get(owner) ?? new Set();
    this.#painted.set(owner, painted.add(held));

    const canvas = this.#gpu.canvas;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, held.places);
    const view = (p: Program) => {
      gl.useProgram(p.program);
      gl.uniform2f(p.u.origin!, x0, y0);
      gl.uniform2f(p.u.size!, width, height);
      gl.uniform1f(p.u.ratio!, ratio);
    };
    const target = { x0, y0, width, height, ratio };
    // The first stroke drawn lands on nothing: its coverage goes straight to the canvas.
    let direct = true;
    for (const stroke of mark.strokes)
      if (this.#stroke(context, mark, stroke, held, view, target, direct)) direct = false;
    gl.disable(gl.SCISSOR_TEST);
    view(this.#nodes);
    const u = this.#nodes.u;
    gl.uniform1f(u.ring!, mark.ring.width * ratio);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(held.nodes);
    const [rr, rg, rb, ra] = rgba(context, mark.ring.color);
    let at = 0;
    for (const run of mark.sketch.runs) {
      const alpha = ra * run.opacity;
      gl.uniform4f(u.stroke!, rr * alpha, rg * alpha, rb * alpha, alpha);
      gl.uniform1f(u.opacity!, run.opacity);
      // Instances from the run's first node: no base instance in WebGL2.
      gl.bindBuffer(gl.ARRAY_BUFFER, held.buffers[2]!);
      gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, at * 4);
      gl.bindBuffer(gl.ARRAY_BUFFER, held.buffers[3]!);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, at * 4);
      gl.bindBuffer(gl.ARRAY_BUFFER, held.buffers[4]!);
      gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 0, at * 4);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, run.count);
      at += run.count;
    }
    gl.bindVertexArray(null);
    gl.disable(gl.SCISSOR_TEST);
    context.imageSmoothingEnabled = false;
    context.drawImage(canvas, x0 / ratio, y0 / ratio, width / ratio, height / ratio);
    return true;
  }

  /**
   * Draws one stroke of links, within its box: their coverage, the largest
   * at each pixel, into the mask and then the mask in their color, or with
   * `direct` (nothing drawn under it), their color straight onto the canvas.
   * Whether it drew anything.
   */
  #stroke(
    context: CanvasRenderingContext2D,
    mark: NetworkGeometry,
    stroke: LinkStroke,
    held: Held,
    view: (p: Program) => void,
    target: { x0: number; y0: number; width: number; height: number; ratio: number },
    direct: boolean,
  ): boolean {
    const { first, count, segments, curves } = stroke;
    if (!(count || segments || curves) || stroke.width <= 0) return false;
    const { x0, y0, width, height, ratio } = target;
    const box = strokeBox(mark.sketch, held.staged, stroke);
    // In device pixels from the bottom left, as the scissor counts them.
    const reach = stroke.width / 2 + (stroke.arrow?.[0] ?? 0) + 1;
    const left = Math.max(0, Math.floor((box[0] - reach) * ratio - x0));
    const right = Math.min(width, Math.ceil((box[2] + reach) * ratio - x0));
    const bottom = Math.max(0, height - Math.ceil((box[3] + reach) * ratio - y0));
    const top = Math.min(height, height - Math.floor((box[1] - reach) * ratio - y0));
    if (right <= left || top <= bottom) return false;
    const gl = this.#gpu.gl;
    const u = this.#links.u;
    const [r, g, b, a] = rgba(context, stroke.color);
    const alpha = a * stroke.opacity;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(left, bottom, right - left, top - bottom);
    if (!direct) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.#masked(width, height));
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    // Each link covers what the others leave, as if they were independent:
    // close to Canvas's union of them, which the largest coverage alone
    // falls short of in bundles. Alpha carries that coverage (the mask's, or
    // the color's over nothing, with the stroke's opacity as a constant).
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.CONSTANT_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.blendColor(0, 0, 0, direct ? alpha : 1);
    view(this.#links);
    gl.uniform1f(u.halfWidth!, (stroke.width * ratio) / 2);
    if (direct) gl.uniform4f(u.color!, r * alpha, g * alpha, b * alpha, 1);
    else gl.uniform4f(u.color!, 1, 1, 1, 1);
    if (count) {
      const [side, angle] = stroke.arrow ?? [0, 0];
      gl.uniform1i(u.mode!, 0);
      gl.uniform2f(u.arrow!, side, angle);
      gl.bindVertexArray(held.links);
      gl.bindBuffer(gl.ARRAY_BUFFER, held.buffers[0]!);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, first * 8);
      gl.bindBuffer(gl.ARRAY_BUFFER, held.buffers[1]!);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, first * 4);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, side > 0 ? 18 : 6, count);
    }
    gl.bindVertexArray(this.#givenArray);
    for (const [given, mode] of [
      [segments, 1],
      [curves, 2],
    ] as const) {
      if (!given) continue;
      const stride = mode === 1 ? 16 : 24;
      gl.uniform1i(u.mode!, mode);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.#given);
      gl.bufferData(gl.ARRAY_BUFFER, given, gl.STREAM_DRAW);
      this.#givenBytes = given.byteLength;
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 0);
      gl.vertexAttribDivisor(2, 1);
      if (mode === 2) {
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 16);
        gl.vertexAttribDivisor(3, 1);
      } else gl.disableVertexAttribArray(3);
      gl.drawArraysInstanced(
        gl.TRIANGLES,
        0,
        mode === 1 ? 6 : 6 * PIECES,
        (given.length * 4) / stride,
      );
    }
    gl.bindVertexArray(null);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (direct) return true;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.#composite.program);
    gl.uniform4f(this.#composite.u.color!, r * alpha, g * alpha, b * alpha, alpha);
    gl.uniform1i(this.#composite.u.mask!, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }

  /** Whether `mark`'s links run along each other: checked again only as its nodes move (`unzoomed`). */
  #overlap(mark: NetworkGeometry): boolean {
    const { sketch, strokes, unzoomed } = mark;
    const known = this.#overlaps.get(sketch);
    if (known?.revision === unzoomed.revision) return known.overlaps;
    const overlaps = linksOverlap(sketch.nodes, sketch.ends, strokes, unzoomed.at());
    this.#overlaps.set(sketch, { revision: unzoomed.revision, overlaps });
    return overlaps;
  }

  /** The mask's framebuffer, made large enough for `width` by `height` device pixels. */
  #masked(width: number, height: number): WebGLFramebuffer {
    const gl = this.#gpu.gl;
    const mask = this.#mask;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, mask.texture);
    if (mask.width < width || mask.height < height) {
      mask.width = Math.max(mask.width, width);
      mask.height = Math.max(mask.height, height);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R8,
        mask.width,
        mask.height,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        null,
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, mask.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mask.texture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.activeTexture(gl.TEXTURE0);
    return mask.framebuffer;
  }

  /** Uploads where the nodes are, unless they are where they were uploaded. */
  #place(held: Held, mark: NetworkGeometry): void {
    const { at } = mark;
    if (held.revision === mark.revision) return;
    const staged = held.staged;
    for (let i = 0; i < at.length; i++) staged[i] = at[i]!;
    held.revision = mark.revision;
    const gl = this.#gpu.gl;
    gl.bindTexture(gl.TEXTURE_2D, held.places);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ROW, staged.length / ROW / 2, gl.RG, gl.FLOAT, staged);
  }

  /** What `mark`'s sketch holds on the GPU, uploaded the first time it is drawn. */
  #hold(context: CanvasRenderingContext2D, mark: NetworkGeometry): Held {
    const { sketch } = mark;
    const kept = this.#held.get(sketch);
    if (kept) return kept;
    const gl = this.#gpu.gl;
    const { tips, nodes, radii } = sketch;
    // Node numbers as floats, which hold them exactly (networks have at most 50,000).
    const ends = Float32Array.from(sketch.ends);
    const order = Float32Array.from(nodes);
    // Each node's fill, as its run's palette gives it.
    const fills = new Uint8Array(nodes.length * 4);
    let at = 0;
    for (const run of sketch.runs) {
      const palette = run.palette.map((color) => rgba(context, color));
      for (let k = at; k < at + run.count; k++) {
        const color = palette[sketch.colors[k]!] ?? [0, 0, 0, 0];
        for (let c = 0; c < 4; c++) fills[k * 4 + c] = Math.round(color[c]! * 255);
      }
      at += run.count;
    }
    const uploaded = [ends, tips, order, radii, fills];
    const buffers = uploaded.map((data) => {
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return buffer;
    });
    const array = (attributes: number[]) => {
      const made = gl.createVertexArray()!;
      gl.bindVertexArray(made);
      for (const location of attributes) {
        gl.enableVertexAttribArray(location);
        gl.vertexAttribDivisor(location, 1);
      }
      gl.bindVertexArray(null);
      return made;
    };
    const rows = Math.max(1, Math.ceil(mark.at.length / 2 / ROW));
    const places = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, places);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG32F, ROW, rows);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const staged = new Float32Array(ROW * rows * 2);
    let bytes = staged.byteLength;
    for (const data of uploaded) bytes += data.byteLength;
    const held: Held = {
      links: array([0, 1]),
      nodes: array([0, 1, 2]),
      buffers,
      places,
      staged,
      revision: undefined,
      bytes,
      owners: new Set(),
    };
    this.#held.set(sketch, held);
    this.#bytes += bytes;
    return held;
  }

  endFrame(owner: object): void {
    const painted = this.#painted.get(owner);
    for (const [sketch, held] of this.#held) {
      if (!held.owners.has(owner) || painted?.has(held)) continue;
      held.owners.delete(owner);
      if (held.owners.size === 0) this.#discard(sketch, held);
    }
    this.#painted.delete(owner);
  }

  release(owner: object): void {
    this.#painted.delete(owner);
    this.endFrame(owner);
  }

  #discard(sketch: NetworkSketch, held: Held): void {
    const gl = this.#gpu.gl;
    for (const buffer of held.buffers) gl.deleteBuffer(buffer);
    gl.deleteVertexArray(held.links);
    gl.deleteVertexArray(held.nodes);
    gl.deleteTexture(held.places);
    this.#held.delete(sketch);
    this.#bytes -= held.bytes;
    // With the last network goes the mask's memory; the next one grows it again.
    const mask = this.#mask;
    if (this.#held.size === 0) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, mask.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, null);
      gl.activeTexture(gl.TEXTURE0);
      mask.width = mask.height = 0;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.#given);
      gl.bufferData(gl.ARRAY_BUFFER, 0, gl.STREAM_DRAW);
      this.#givenBytes = 0;
    }
  }
}

/**
 * Left, top, right, bottom in CSS pixels of what a stroke draws: its
 * straight links' ends (placed in `places`) and where each stops before its
 * target (behind its source, for a link shorter than that), its segments'
 * ends, and its curves' ends and controls, which bound them.
 */
function strokeBox(
  { ends, tips }: NetworkSketch,
  places: Float32Array,
  { first, count, segments, curves }: LinkStroke,
): [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number) => {
    if (x < box[0]) box[0] = x;
    if (y < box[1]) box[1] = y;
    if (x > box[2]) box[2] = x;
    if (y > box[3]) box[3] = y;
  };
  for (let k = first; k < first + count; k++) {
    const sx = places[ends[k * 2]! * 2]!;
    const sy = places[ends[k * 2]! * 2 + 1]!;
    const tx = places[ends[k * 2 + 1]! * 2]!;
    const ty = places[ends[k * 2 + 1]! * 2 + 1]!;
    add(sx, sy);
    add(tx, ty);
    const tip = tips[k]!;
    const l = Math.sqrt((tx - sx) ** 2 + (ty - sy) ** 2);
    if (tip > 0 && l > 0) add(tx - ((tx - sx) / l) * tip, ty - ((ty - sy) / l) * tip);
  }
  for (const given of [segments, curves])
    for (let i = 0; given && i < given.length; i += 2) add(given[i]!, given[i + 1]!);
  return box;
}

/** Whether every x, y of `coords` (CSS pixels) lies within `REACH` device pixels of x0, y0. */
function within(
  coords: Float32Array | Float64Array,
  x0: number,
  y0: number,
  ratio: number,
): boolean {
  for (let i = 0; i < coords.length; i += 2) {
    const x = Math.abs(coords[i]! * ratio - x0);
    const y = Math.abs(coords[i + 1]! * ratio - y0);
    if (!(x < REACH && y < REACH)) return false;
  }
  return true;
}
