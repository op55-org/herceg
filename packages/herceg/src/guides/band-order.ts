// Bands in rows' order (`order: "rows"` on a category axis): each mark's
// bands in order of first appearance among its rows, each row's band read
// from the mark's cached ordinal (marks/mark.ts), found again per rows
// revision. The guide compiler brings it to charts asking for it; panels
// with scales of their own rank their groups' bands by it
// (model/panel-layout.ts). It imports no code: the compiler's chunk would
// otherwise share the chart's (see model/guides.ts).

import type { BandList, Mark, Ordinal } from "../marks/mark.ts";
import type { MarkRows } from "../marks/rows.ts";

/** A mark's bands in order of first appearance among rows: their places in its list, and each one's first row. */
export interface Appearance {
  readonly bands: Int32Array;
  readonly rows: Int32Array;
  /** The bands themselves in that order, made when first asked for. */
  list?: BandList;
}

/** Appearances by list, then by the rows (the list itself for all of the mark's). */
const appearances = new WeakMap<BandList, WeakMap<object, Appearance>>();

/** Each band's first row during a pass, -1 outside one: as long as the longest list yet. */
let firsts = new Int32Array(0);

/**
 * The bands of `list`, a mark's of its `rows` (`fieldBands`,
 * `categoryBands`), in order of first appearance among them or among
 * `some` of them (a panel's), the missing category's band last. Undefined
 * for bands not of a category's rows: of numbers or times, or placed by
 * the mark (a dendrogram's leaves).
 */
export function appearance(
  list: BandList,
  rows: MarkRows,
  some?: Uint32Array,
): Appearance | undefined {
  const { own, values } = list as Partial<Ordinal>;
  if (!own || values) return undefined;
  let kept = appearances.get(list);
  if (!kept) {
    kept = new WeakMap();
    appearances.set(list, kept);
  }
  const found = kept.get(some ?? list);
  if (found) return found;
  const count = list.keys.length;
  if (firsts.length < count) firsts = new Int32Array(count).fill(-1);
  // Ordinals list the missing category's band, labeled null, last.
  const missing = list.labels[count - 1] === null ? count - 1 : -1;
  const bands: number[] = [];
  const { positions, table } = rows;
  const read = some ?? positions;
  const length = read ? read.length : table.length;
  let seen = 0;
  for (let k = 0; k < length && seen < count; k++) {
    const row = read ? read[k]! : k;
    const band = own[row]!;
    if (band < 0 || firsts[band]! >= 0) continue;
    firsts[band] = row;
    seen++;
    if (band !== missing) bands.push(band);
  }
  if (missing >= 0 && firsts[missing]! >= 0) bands.push(missing);
  const made = {
    bands: Int32Array.from(bands),
    rows: Int32Array.from(bands, (band) => firsts[band]!),
  };
  for (const band of bands) firsts[band] = -1;
  kept.set(some ?? list, made);
  return made;
}

/** The error for `order` at `path` ("chart x") over bands of `mark` it cannot order (`list`). */
export function unordered(path: string, mark: Mark, list: BandList): Error {
  const why = (list as Partial<Ordinal>).values
    ? "the axis shows bands of numbers or times"
    : `the ${mark.spec.type} orders its bands itself`;
  return new Error(`${path}.order: ${why}; drop order`);
}

/**
 * `list`, `mark`'s bands, in rows' order; undefined for bands that cannot
 * be ordered so, or with `path` ("chart x"), a refusal naming it.
 */
export function rowsOrder(mark: Mark, list: BandList, path?: string): BandList | undefined {
  const rows = mark.rows?.();
  const found = rows && appearance(list, rows);
  if (!found) {
    if (path) throw unordered(path, mark, list);
    return undefined;
  }
  found.list ??= {
    keys: Array.from(found.bands, (band) => list.keys[band]!),
    labels: Array.from(found.bands, (band) => list.labels[band]!),
  };
  return found.list;
}
