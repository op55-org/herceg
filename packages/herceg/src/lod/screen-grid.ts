import type { Rect } from "../scene/scene.ts";

/** Grid cells, in pixels a side: at most, and at least where items are dense. */
const CELL = 24;
const SMALLEST_CELL = 6;
/** Boxes covering more square pixels than this are filed in no cell, and found by every query. */
const LARGE = 256 * 256;

/** How a ScreenGrid's items are filed: by boxes they cover, or along segments. */
export interface Filer {
  box(item: number, x0: number, y0: number, x1: number, y1: number): void;
  /** In every cell within `reach` of the segment from (ax, ay) to (bx, by), once. */
  segment(item: number, ax: number, ay: number, bx: number, by: number, reach: number): void;
}

/** Pieces a segment is filed in at most, however long it is on screen. */
const PIECES = 512;

/**
 * Items on screen filed in a uniform grid by the boxes they cover (a point
 * by itself, a segment cell by cell along it), so the pointer finds those
 * near it without looking at every one. The grid's size follows its bounds,
 * not the items' extents: boxes reaching past them are filed at its edges,
 * and very large ones (a continent across a map) are looked at every time.
 */
export class ScreenGrid {
  readonly #x0: number;
  readonly #y0: number;
  readonly #size: number;
  readonly #columns: number;
  readonly #rows: number;
  /** Items by cell: those of cell c from `#starts[c]` to `#starts[c + 1]`. */
  readonly #starts: Uint32Array;
  readonly #items: Uint32Array;
  readonly #large: number[] = [];
  /** The cells a box takes at most; larger ones are large. */
  readonly #most: number;

  /**
   * Files `count` items in `bounds`: `each` files every item through the
   * filer it is given, and is called twice (counting, then filing). Cells
   * are sized by how dense items are, and boxes large by their area, unless
   * `cell` gives a cell's side in pixels and `most` the cells a box takes.
   */
  constructor(
    bounds: Rect,
    count: number,
    each: (filer: Filer) => void,
    cell?: number,
    most?: number,
  ) {
    this.#x0 = bounds.x;
    this.#y0 = bounds.y;
    const area = Math.max(1, bounds.width * bounds.height);
    this.#size =
      cell ??
      Math.min(CELL, Math.max(SMALLEST_CELL, Math.ceil(2 * Math.sqrt(area / Math.max(1, count)))));
    this.#most = most ?? LARGE / this.#size ** 2;
    const columns = Math.max(1, Math.ceil(bounds.width / this.#size));
    const rows = Math.max(1, Math.ceil(bounds.height / this.#size));
    this.#columns = columns;
    this.#rows = rows;
    const counts = new Uint32Array(columns * rows + 1);
    each(
      this.#filer(
        (_, cell) => counts[cell + 1]!++,
        (item) => this.#large.push(item),
      ),
    );
    for (let c = 0; c < columns * rows; c++) counts[c + 1]! += counts[c]!;
    const items = new Uint32Array(counts[columns * rows]!);
    const next = counts.slice(0, columns * rows);
    each(this.#filer((item, cell) => (items[next[cell]!++] = item)));
    this.#starts = counts;
    this.#items = items;
  }

  /** A filer handing `file` each item and cell it is filed in, and `large` each too large to file. */
  #filer(file: (item: number, cell: number) => void, large?: (item: number) => void): Filer {
    const columns = this.#columns;
    const box = (item: number, x0: number, y0: number, x1: number, y1: number) => {
      const [c0, r0, c1, r1] = this.#cells(x0, y0, x1, y1);
      if ((c1 - c0 + 1) * (r1 - r0 + 1) > this.#most) large?.(item);
      else
        for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) file(item, r * columns + c);
    };
    return {
      box,
      segment: (item, ax, ay, bx, by, reach) => {
        const length = Math.hypot(bx - ax, by - ay);
        if (!Number.isFinite(length)) return;
        // Pieces a cell long; each fills the cells its box covers that the last one did not.
        const steps = Math.min(PIECES, Math.max(1, Math.ceil(length / this.#size)));
        let last = [1, 1, 0, 0];
        for (let step = 0; step < steps; step++) {
          const [x0, y0] = [ax + ((bx - ax) * step) / steps, ay + ((by - ay) * step) / steps];
          const [x1, y1] = [
            ax + ((bx - ax) * (step + 1)) / steps,
            ay + ((by - ay) * (step + 1)) / steps,
          ];
          const cells = this.#cells(
            Math.min(x0, x1) - reach,
            Math.min(y0, y1) - reach,
            Math.max(x0, x1) + reach,
            Math.max(y0, y1) + reach,
          );
          const [c0, r0, c1, r1] = cells;
          for (let r = r0; r <= r1; r++)
            for (let c = c0; c <= c1; c++)
              if (!(c >= last[0]! && c <= last[2]! && r >= last[1]! && r <= last[3]!))
                file(item, r * columns + c);
          last = cells;
        }
      },
    };
  }

  #cell(v: number, origin: number, n: number): number {
    return Math.min(n - 1, Math.max(0, Math.floor((v - origin) / this.#size)));
  }

  #cells(x0: number, y0: number, x1: number, y1: number): [number, number, number, number] {
    return [
      this.#cell(x0, this.#x0, this.#columns),
      this.#cell(y0, this.#y0, this.#rows),
      this.#cell(x1, this.#x0, this.#columns),
      this.#cell(y1, this.#y0, this.#rows),
    ];
  }

  /** Calls `visit` with the items filed within `reach` of (x, y) and the large ones, some more than once. */
  near(x: number, y: number, reach: number, visit: (item: number) => void): void {
    const [c0, r0, c1, r1] = this.#cells(x - reach, y - reach, x + reach, y + reach);
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const cell = r * this.#columns + c;
        for (let k = this.#starts[cell]!; k < this.#starts[cell + 1]!; k++) visit(this.#items[k]!);
      }
    this.#large.forEach(visit);
  }
}
