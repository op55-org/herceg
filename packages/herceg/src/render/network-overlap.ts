// Whether links of a GPU-drawn network run along each other in one of its
// strokes: from nodes at one place, or straight on one line and
// overlapping. Canvas covers such links once, as one path; the GPU painter
// (`webgl-network.ts`), counting each link's coverage as if apart from the
// others', would draw them darker, so it leaves the network to Canvas.

/**
 * Whether two links of one of `strokes` run along each other where `at`
 * (x, y per node) puts `nodes`: links by their nodes (`ends`, source and
 * target each), a stroke's `count` from its `first`. A place that is not
 * finite counts as shared.
 */
export function linksOverlap(
  nodes: Int32Array,
  ends: Int32Array,
  strokes: readonly { first: number; count: number }[],
  at: Float64Array,
): boolean {
  return shareAPlace(nodes, at) || shareALine(strokes, ends, at);
}

/** Whether two of `nodes` stand at one place in `at`, or one at a place not finite. */
function shareAPlace(nodes: Int32Array, at: Float64Array): boolean {
  // Nodes by their place's bits, in a table twice the network's size, probed linearly.
  const mask = 2 ** Math.ceil(Math.log2(at.length + 1)) - 1;
  const slots = new Int32Array(mask + 1).fill(-1);
  const place = new Float64Array(2);
  const bits = new Uint32Array(place.buffer);
  return nodes.some((node) => {
    const x = at[node * 2]!;
    const y = at[node * 2 + 1]!;
    // NaN and infinities: no place, and never equal to one.
    if (x - x !== 0 || y - y !== 0) return true;
    // -0 as 0; the words of x and y mixed, so places on a grid spread too.
    place[0] = x + 0;
    place[1] = y + 0;
    let h = 0;
    for (let w = 0; w < 4; w++) h = Math.imul(h ^ bits[w]!, 0x9e3779b1) ^ (h >>> 15);
    h = Math.imul(h ^ (h >>> 13), 0x85ebca6b);
    let slot = (h ^ (h >>> 16)) & mask;
    for (; slots[slot] !== -1; slot = (slot + 1) & mask) {
      const other = slots[slot]! * 2;
      if (at[other] === x && at[other + 1] === y) return true;
    }
    slots[slot] = node;
    return false;
  });
}

/**
 * How far, in pixels, a link's ends may stand off another's line for the
 * two to count as on one line: the rounding of places' arithmetic, many
 * times over, and far less than links that merely meet at a slant come to.
 */
const ONE_LINE = 2 ** -30;
/** How far apart, relatively, rounding alone leaves the slopes and crossings of links on one line. */
const ROUNDING = 1e-9;
/**
 * Bins of links' slopes, and of where their lines cross an axis (in
 * pixels): far wider than rounding, and narrow enough that links merely
 * near one line seldom share one.
 */
const SLOPE_BIN = 2 ** -20;
const CROSSING_BIN = 2 ** -6;

/**
 * Whether two straight links of one of `strokes` lie on one line in `at`
 * and overlap along it. Each link is binned by
 * its line, as its slope along its longer axis and where it crosses the
 * other (in a neighboring bin too where it falls within rounding of their
 * edge, and along both axes about 45°); each bin is swept along its axis,
 * and the links that overlap there are compared.
 */
function shareALine(
  strokes: readonly { first: number; count: number }[],
  ends: Int32Array,
  at: Float64Array,
): boolean {
  const bins = new LineBins(ends.length / 2);
  for (let stroke = 0; stroke < strokes.length; stroke++) {
    const { first, count } = strokes[stroke]!;
    for (let link = first; link < first + count; link++) {
      const s = ends[link * 2]! * 2;
      const t = ends[link * 2 + 1]! * 2;
      const x0 = at[s]!;
      const y0 = at[s + 1]!;
      const dx = at[t]! - x0;
      const dy = at[t + 1]! - y0;
      const across = Math.abs(dx);
      const up = Math.abs(dy);
      // Both ends at one place: a link of a node to itself, or of two found sharing it.
      if (across + up === 0) continue;
      const reach = ROUNDING * (1 + 2 * (Math.abs(x0) + Math.abs(y0)) + across + up);
      const steep = up > across ? 1 : 0;
      bins.line(link, stroke, steep, x0, y0, dx, dy, reach);
      if (Math.abs(up - across) <= ROUNDING * (up + across))
        bins.line(link, stroke, 1 - steep, x0, y0, dx, dy, reach);
    }
  }
  // Whether link q's ends stand on link p's line, and the two overlap along it.
  const onLine = (p: number, q: number) => {
    const x0 = at[ends[p * 2]! * 2]!;
    const y0 = at[ends[p * 2]! * 2 + 1]!;
    const dx = at[ends[p * 2 + 1]! * 2]! - x0;
    const dy = at[ends[p * 2 + 1]! * 2 + 1]! - y0;
    const length = Math.hypot(dx, dy);
    let [low, high] = [Infinity, -Infinity];
    for (let end = 0; end < 2; end++) {
      const ex = at[ends[q * 2 + end]! * 2]! - x0;
      const ey = at[ends[q * 2 + end]! * 2 + 1]! - y0;
      if (Math.abs(dx * ey - dy * ex) > ONE_LINE * length) return false;
      const along = (dx * ex + dy * ey) / length;
      low = Math.min(low, along);
      high = Math.max(high, along);
    }
    return Math.min(length, high) - Math.max(0, low) > ONE_LINE;
  };
  // Where link p starts and stops along an axis.
  const span = (p: number, axis: number, end: (a: number, b: number) => number) =>
    end(at[ends[p * 2]! * 2 + axis]!, at[ends[p * 2 + 1]! * 2 + axis]!);
  return bins.overlap(
    (p, axis) => span(p, axis, Math.min),
    (p, axis) => span(p, axis, Math.max),
    (p, q) => bins.stroke(p) === bins.stroke(q) && onLine(p, q) && onLine(q, p),
  );
}

/**
 * Links in bins of lines, chained by hash: each entry a link, the axis it
 * is binned along (0 for x, 1 for y), and its bin's hash.
 */
class LineBins {
  #link: Int32Array;
  #axis: Uint8Array;
  #hash: Int32Array;
  #total = 0;
  /** Per link, its stroke, as entered. */
  #strokes: Int32Array;

  constructor(links: number) {
    this.#link = new Int32Array(links + 64);
    this.#axis = new Uint8Array(links + 64);
    this.#hash = new Int32Array(links + 64);
    this.#strokes = new Int32Array(links);
  }

  stroke(link: number): number {
    return this.#strokes[link]!;
  }

  /**
   * Enters `link` of `stroke`, from (x0, y0) by (dx, dy), by its line along
   * `steep`'s axis: its slope, and where it crosses the other axis, within
   * `reach` of rounding.
   */
  line(
    link: number,
    stroke: number,
    steep: number,
    x0: number,
    y0: number,
    dx: number,
    dy: number,
    reach: number,
  ) {
    this.#strokes[link] = stroke;
    const slope = steep ? dx / dy : dy / dx;
    const m = slope / SLOPE_BIN;
    const c = (steep ? x0 - slope * y0 : y0 - slope * x0) / CROSSING_BIN;
    const m0 = Math.round(m);
    const c0 = Math.round(c);
    // Near a bin's edge, the neighbor's too.
    const m1 = Math.abs(m - m0) > 0.5 - ROUNDING / SLOPE_BIN ? m0 + Math.sign(m - m0) : m0;
    const c1 = Math.abs(c - c0) > 0.5 - reach / CROSSING_BIN ? c0 + Math.sign(c - c0) : c0;
    this.#enter(link, stroke, steep, m0, c0);
    if (m1 !== m0) this.#enter(link, stroke, steep, m1, c0);
    if (c1 !== c0) this.#enter(link, stroke, steep, m0, c1);
    if (m1 !== m0 && c1 !== c0) this.#enter(link, stroke, steep, m1, c1);
  }

  #enter(link: number, stroke: number, steep: number, km: number, kc: number) {
    if (this.#total === this.#link.length) {
      const size = this.#total * 2;
      this.#link = grown(this.#link, new Int32Array(size));
      this.#axis = grown(this.#axis, new Uint8Array(size));
      this.#hash = grown(this.#hash, new Int32Array(size));
    }
    let h = Math.imul(stroke + 1, 0x9e3779b1) ^ steep;
    h = Math.imul(h ^ km, 0x85ebca6b) ^ (h >>> 15);
    h = Math.imul(h ^ kc, 0xc2b2ae35) ^ (h >>> 13);
    this.#link[this.#total] = link;
    this.#axis[this.#total] = steep;
    this.#hash[this.#total++] = h ^ (h >>> 16);
  }

  /**
   * Whether two entries of one bin are links that `overlap` says do: each
   * bin swept along its axis (where links start, `from`, and stop, `to`),
   * every entry against those open where it starts.
   */
  overlap(
    from: (link: number, axis: number) => number,
    to: (link: number, axis: number) => number,
    overlap: (p: number, q: number) => boolean,
  ): boolean {
    const [link, axis, hash, total] = [this.#link, this.#axis, this.#hash, this.#total];
    // A table twice the entries' number, where other bins' entries may share a chain.
    const mask = 2 ** Math.ceil(Math.log2(2 * total + 1)) - 1;
    const head = new Int32Array(mask + 1).fill(-1);
    const next = new Int32Array(total);
    for (let e = 0; e < total; e++) {
      const slot = hash[e]! & mask;
      next[e] = head[slot]!;
      head[slot] = e;
    }
    const start = (e: number) => from(link[e]!, axis[e]!);
    const order = (a: number, b: number) =>
      hash[a]! - hash[b]! || axis[a]! - axis[b]! || start(a) - start(b);
    const group: number[] = [];
    const open: number[] = [];
    for (let e = 0; e < total; e++) {
      // Each chain once, from its head, where two of its entries may share a bin.
      if (next[e] === -1 || head[hash[e]! & mask] !== e) continue;
      group.length = 0;
      let shared = false;
      for (let f = e; f !== -1; f = next[f]!) {
        for (let i = 0; i < group.length && !shared; i++) shared = hash[group[i]!] === hash[f];
        group.push(f);
      }
      if (!shared) continue;
      group.sort(order);
      open.length = 0;
      for (const f of group) {
        let kept = 0;
        const begins = start(f);
        for (const g of open)
          if (hash[g] === hash[f] && axis[g] === axis[f] && to(link[g]!, axis[g]!) > begins)
            open[kept++] = g;
        open.length = kept;
        for (const g of open) if (link[f] !== link[g] && overlap(link[f]!, link[g]!)) return true;
        open.push(f);
      }
    }
    return false;
  }
}

/** `into`, holding what `from` holds. */
function grown<T extends Int32Array | Uint8Array>(from: T, into: T): T {
  into.set(from);
  return into;
}
