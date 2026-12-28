// The repulsion between a force layout's nodes, falling off with distance as
// in two dimensions, summed between cells of nodes rather than node by node
// (after Dehnen, "A hierarchical O(N) force calculation algorithm", 2002):
// two cells far apart for their size push each other once, as wholes. What
// pushes a cell is kept as the push at its middle and how that changes across
// it, and handed down to its nodes at the end.

/** Nodes in a cell that is not halved further, at most. */
const LEAF = 8;
/** Cells are far apart when their nodes reach less than this share of the way between their middles. */
const FAR = 0.8;
/** Nodes this close (links are 30 long) are as good as at one place, as the leaves of a star start. */
const ONE_PLACE = 0.1;
/** Passes over what is left of a cell to halve it, at most; about ten are usual. */
const MAX_PASSES = 64;
/** The golden ratio's fraction: its multiples' fractions spread evenly between 0 and 1. */
const GOLDEN = 0.618034;

/**
 * Orders places from `start` up to `end` so those of the first half have no
 * larger value in `along` than the second's (Hoare's quickselect), carrying
 * `across` and `nodes` with them. The pivot stands in the middle, which
 * is nearly right for nodes in the last build's order, and every other pass
 * elsewhere in what is left, so no plain ordering of the values makes every
 * pass take off only a few. The passes are capped all the same: halves mixed at
 * their edge only make cells wider, and no sum wrong.
 */
export function orderHalves(
  along: Float64Array,
  across: Float64Array,
  nodes: Int32Array,
  start: number,
  end: number,
): void {
  const middle = (start + end) >> 1;
  let low = start;
  let high = end - 1;
  for (let pass = 0; low < high && pass < MAX_PASSES; pass++) {
    const place = pass % 2 ? low + Math.floor(((pass * GOLDEN) % 1) * (high - low + 1)) : middle;
    const pivot = along[place]!;
    let i = low;
    let j = high;
    while (i <= j) {
      while (along[i]! < pivot) i++;
      while (along[j]! > pivot) j--;
      if (i > j) break;
      const value = along[i]!;
      const other = across[i]!;
      const node = nodes[i]!;
      along[i] = along[j]!;
      across[i] = across[j]!;
      nodes[i] = nodes[j]!;
      along[j] = value;
      across[j] = other;
      nodes[j] = node;
      i++;
      j--;
    }
    if (j < middle) low = i;
    if (i > middle) high = j;
  }
}

/**
 * Nodes in a balanced binary tree of cells, each halved across its longer
 * side. Halving by count rather than by place fixes the cells for good, and
 * nodes at one place need no care of their own. Cell c's halves are
 * 2c + 1 and 2c + 2.
 */
export class NodeTree {
  /** The nodes, cell by cell; each build starts from the last one's order, which is nearly right. */
  readonly nodes: Int32Array;
  /** Per place in `nodes`: the node's position, and the push on it, toward other nodes. */
  readonly #x: Float64Array;
  readonly #y: Float64Array;
  readonly pushX: Float64Array;
  readonly pushY: Float64Array;
  /** Cells before this one have halves; those from it on are leaves. */
  readonly #leaves: number;
  /** Per cell: its nodes' places in `nodes`, from `start` up to `end`. */
  readonly #start: Int32Array;
  readonly #end: Int32Array;
  /** Per cell: its middle (its nodes' mean position), and how far its nodes reach from it. */
  readonly #middleX: Float64Array;
  readonly #middleY: Float64Array;
  readonly #reach: Float64Array;
  /** Per cell: the push on a node at its middle, and its change (a, b): by (ax + by, bx - ay) at (x, y) from there. */
  readonly #cellX: Float64Array;
  readonly #cellY: Float64Array;
  readonly #changeA: Float64Array;
  readonly #changeB: Float64Array;
  /** Pairs of cells left to compare: a stack, at most three pairs for each level of the two trees. */
  readonly #pairs = new Int32Array(512);
  #left = 0;

  constructor(nodes: Int32Array) {
    const n = nodes.length;
    this.nodes = Int32Array.from(nodes);
    this.#x = new Float64Array(n);
    this.#y = new Float64Array(n);
    this.pushX = new Float64Array(n);
    this.pushY = new Float64Array(n);
    let leaves = 1;
    while (n > leaves * LEAF) leaves *= 2;
    const cells = 2 * leaves - 1;
    this.#leaves = leaves - 1;
    this.#start = new Int32Array(cells);
    this.#end = new Int32Array(cells);
    this.#end[0] = n;
    for (let cell = 0; cell < this.#leaves; cell++) {
      const [start, end] = [this.#start[cell]!, this.#end[cell]!];
      this.#start[2 * cell + 1] = start;
      this.#end[2 * cell + 1] = this.#start[2 * cell + 2] = (start + end) >> 1;
      this.#end[2 * cell + 2] = end;
    }
    this.#middleX = new Float64Array(cells);
    this.#middleY = new Float64Array(cells);
    this.#reach = new Float64Array(cells);
    this.#cellX = new Float64Array(cells);
    this.#cellY = new Float64Array(cells);
    this.#changeA = new Float64Array(cells);
    this.#changeB = new Float64Array(cells);
  }

  /** Files the nodes where `positions` (x, y per node) puts them, with no push on them yet. */
  build(positions: Float64Array): void {
    const { nodes } = this;
    for (let i = 0; i < nodes.length; i++) {
      this.#x[i] = positions[nodes[i]! * 2]!;
      this.#y[i] = positions[nodes[i]! * 2 + 1]!;
    }
    for (let cell = 0; cell < this.#leaves; cell++) this.#halve(cell);
    for (let cell = this.#start.length - 1; cell >= 0; cell--) this.#measure(cell);
    for (const sums of [this.#cellX, this.#cellY, this.#changeA, this.#changeB]) sums.fill(0);
    this.pushX.fill(0);
    this.pushY.fill(0);
  }

  /** Orders a cell's nodes so its first half's come before its second's, across its longer side. */
  #halve(cell: number): void {
    const xs = this.#x;
    const ys = this.#y;
    const start = this.#start[cell]!;
    const end = this.#end[cell]!;
    let [x0, x1] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    let [y0, y1] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (let i = start; i < end; i++) {
      const x = xs[i]!;
      const y = ys[i]!;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (x1 - x0 >= y1 - y0) orderHalves(xs, ys, this.nodes, start, end);
    else orderHalves(ys, xs, this.nodes, start, end);
  }

  /** A cell's middle and reach, from its nodes or its halves. */
  #measure(cell: number): void {
    const halves = cell < this.#leaves;
    const xs = halves ? this.#middleX : this.#x;
    const ys = halves ? this.#middleY : this.#y;
    const from = halves ? 2 * cell + 1 : this.#start[cell]!;
    const to = halves ? 2 * cell + 3 : this.#end[cell]!;
    const nodes = this.#end[cell]! - this.#start[cell]!;
    let x = 0;
    let y = 0;
    for (let i = from; i < to; i++) {
      const count = halves ? this.#end[i]! - this.#start[i]! : 1;
      x += xs[i]! * count;
      y += ys[i]! * count;
    }
    x /= nodes;
    y /= nodes;
    let reach = 0;
    for (let i = from; i < to; i++) {
      const dx = xs[i]! - x;
      const dy = ys[i]! - y;
      reach = Math.max(reach, Math.sqrt(dx * dx + dy * dy) + (halves ? this.#reach[i]! : 0));
    }
    this.#middleX[cell] = x;
    this.#middleY[cell] = y;
    this.#reach[cell] = reach;
  }

  /**
   * Adds the pushes between this tree's nodes and `other`'s (between its
   * own, when it is this tree) to both, comparing up to `most` pairs of
   * cells; returns whether all are, and otherwise goes on from there when
   * called again. A tree whose nodes stay still never needs to `settle`.
   */
  pushApart(other: NodeTree, jiggle: () => number, most: number): boolean {
    const pairs = this.#pairs;
    let top = this.#left;
    if (top === 0) {
      if (this.nodes.length === 0 || other.nodes.length === 0) return true;
      pairs[top++] = 0;
      pairs[top++] = 0;
    }
    for (let compared = 0; top > 0 && compared < most; compared++) {
      const b = pairs[--top]!;
      const a = pairs[--top]!;
      const halvesA = a < this.#leaves;
      const halvesB = b < other.#leaves;
      if (this === other && a === b) {
        if (!halvesA) this.#pushNodes(a, other, b, jiggle);
        else {
          // Each half with itself, and the two with each other.
          pairs[top++] = 2 * a + 1;
          pairs[top++] = 2 * a + 1;
          pairs[top++] = 2 * a + 2;
          pairs[top++] = 2 * a + 2;
          pairs[top++] = 2 * a + 1;
          pairs[top++] = 2 * a + 2;
        }
        continue;
      }
      if (this.#pushCells(a, other, b, jiggle)) continue;
      if (!halvesA && !halvesB) this.#pushNodes(a, other, b, jiggle);
      // The wider of the two is halved.
      else if (!halvesB || (halvesA && this.#reach[a]! >= other.#reach[b]!)) {
        pairs[top++] = 2 * a + 1;
        pairs[top++] = b;
        pairs[top++] = 2 * a + 2;
        pairs[top++] = b;
      } else {
        pairs[top++] = a;
        pairs[top++] = 2 * b + 1;
        pairs[top++] = a;
        pairs[top++] = 2 * b + 2;
      }
    }
    this.#left = top;
    return top === 0;
  }

  /** The push of two cells on each other as wholes, if they are far apart or at one place; whether they are. */
  #pushCells(a: number, other: NodeTree, b: number, jiggle: () => number): boolean {
    let x = other.#middleX[b]! - this.#middleX[a]!;
    let y = other.#middleY[b]! - this.#middleY[a]!;
    let l = x * x + y * y;
    const reach = this.#reach[a]! + other.#reach[b]!;
    // Nodes closer than a unit push less than the distance says: none may be.
    const far = reach * reach < FAR * FAR * l && (reach + 1) * (reach + 1) < l;
    if (!far) {
      if (reach > ONE_PLACE || l > ONE_PLACE * ONE_PLACE) return false;
      if (x === 0) x = jiggle();
      if (y === 0) y = jiggle();
      l = Math.sqrt(x * x + y * y);
    }
    x /= l;
    y /= l;
    const countA = this.#end[a]! - this.#start[a]!;
    const countB = other.#end[b]! - other.#start[b]!;
    this.#cellX[a]! += countB * x;
    this.#cellY[a]! += countB * y;
    other.#cellX[b]! -= countA * x;
    other.#cellY[b]! -= countA * y;
    if (!far) return true;
    const changeA = x * x - y * y;
    const changeB = 2 * x * y;
    this.#changeA[a]! += countB * changeA;
    this.#changeB[a]! += countB * changeB;
    other.#changeA[b]! += countA * changeA;
    other.#changeB[b]! += countA * changeB;
    return true;
  }

  /** The pushes between two leaves' nodes, or between one's own, node by node. */
  #pushNodes(a: number, other: NodeTree, b: number, jiggle: () => number): void {
    const own = this === other && a === b;
    const xs = other.#x;
    const ys = other.#y;
    const { pushX, pushY } = other;
    const from = other.#start[b]!;
    const to = other.#end[b]!;
    const end = this.#end[a]!;
    for (let i = this.#start[a]!; i < end; i++) {
      const xi = this.#x[i]!;
      const yi = this.#y[i]!;
      let sumX = 0;
      let sumY = 0;
      for (let j = own ? i + 1 : from; j < to; j++) {
        let x = xs[j]! - xi;
        let y = ys[j]! - yi;
        let l = x * x + y * y;
        // Capped for nodes closer than a unit; those at one place part any way.
        if (l < 1) {
          if (x === 0) x = jiggle();
          if (y === 0) y = jiggle();
          l = Math.sqrt(x * x + y * y);
        }
        x /= l;
        y /= l;
        sumX += x;
        sumY += y;
        pushX[j]! -= x;
        pushY[j]! -= y;
      }
      this.pushX[i]! += sumX;
      this.pushY[i]! += sumY;
    }
  }

  /** Hands the pushes on cells down to their nodes, once every tree that pushes has. */
  settle(): void {
    const changeA = this.#changeA;
    const changeB = this.#changeB;
    for (let cell = 0; cell < this.#start.length; cell++) {
      const halves = cell < this.#leaves;
      const xs = halves ? this.#middleX : this.#x;
      const ys = halves ? this.#middleY : this.#y;
      const toX = halves ? this.#cellX : this.pushX;
      const toY = halves ? this.#cellY : this.pushY;
      const from = halves ? 2 * cell + 1 : this.#start[cell]!;
      const to = halves ? 2 * cell + 3 : this.#end[cell]!;
      const pushX = this.#cellX[cell]!;
      const pushY = this.#cellY[cell]!;
      const a = changeA[cell]!;
      const b = changeB[cell]!;
      for (let i = from; i < to; i++) {
        const x = xs[i]! - this.#middleX[cell]!;
        const y = ys[i]! - this.#middleY[cell]!;
        toX[i]! += pushX + a * x + b * y;
        toY[i]! += pushY + b * x - a * y;
        if (!halves) continue;
        changeA[i]! += a;
        changeB[i]! += b;
      }
    }
  }
}
