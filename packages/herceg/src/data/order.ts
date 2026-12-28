// The order rows sort in, shared by derived tables' sort and row views.
//
// Keys compare in priority order; missing values (NaN, missing categories)
// come last whatever the direction; infinities are ordered values;
// categories order by label, lexically. Rows equal on every key keep their
// order, so sorts are stable and ties settle the same way after updates.

import type { Fields } from "./expression.ts";

export interface SortKey<F extends string = string> {
  field: F;
  /** "ascending" by default. */
  order?: "ascending" | "descending";
}

/**
 * Compares rows `a` and `b` of `fields` by `keys` (each as `compareBy`
 * compares it, `keyComparator` by default), then by position: a
 * comparator for sorting row positions. Read the fields once per sort: the
 * comparator holds their current arrays.
 */
export function rowComparator(
  fields: Fields,
  keys: readonly SortKey[],
  compareBy: (key: SortKey) => (a: number, b: number) => number = (key) =>
    keyComparator(fields, key),
): (a: number, b: number) => number {
  const compares = keys.map(compareBy);
  if (compares.length === 1) {
    const [compare] = compares as [(a: number, b: number) => number];
    return (a, b) => compare(a, b) || a - b;
  }
  return (a, b) => {
    for (const compare of compares) {
      const order = compare(a, b);
      if (order !== 0) return order;
    }
    return a - b;
  };
}

/** Compares rows `a` and `b` of `fields` by one key alone (0 where they tie), as `rowComparator` does. */
export function keyComparator(fields: Fields, key: SortKey): (a: number, b: number) => number {
  const sign = key.order === "descending" ? -1 : 1;
  if (fields.kind(key.field) === "category") {
    const { codes, dictionary } = fields.categories(key.field);
    return (a, b) => {
      const x = codes[a]!;
      const y = codes[b]!;
      if (x === y) return 0;
      if (x < 0 || y < 0) return x < 0 ? 1 : -1;
      return compareLabels(dictionary[x]!, dictionary[y]!) * sign;
    };
  }
  const values = fields.numbers(key.field);
  return (a, b) => {
    const x = values[a]!;
    const y = values[b]!;
    if (x < y) return -sign;
    if (x > y) return sign;
    if (x === y) return 0;
    // Unordered: one of them, or both, is missing (NaN).
    return Number.isNaN(x) ? (Number.isNaN(y) ? 0 : 1) : -1;
  };
}

/** Compares labels by their UTF-16 code units, as `<` does. */
const compareLabels = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Items that sort by their keys' digits: comparing fewer costs less, the two
 * being level near 300 for numbers, 130 for a few labels, and 250 for labels
 * that all differ (Node 22, Apple M6).
 */
const MANY = 512;

/**
 * What sorts rows of `fields`, given in ascending order, in place as
 * `rowComparator` orders them. Many rows sort by their keys' digits, in time
 * that grows with the rows and keys alone and 12 bytes a row of scratch,
 * beside ranking a category's labels. Make one per sort: it holds the
 * fields' current arrays.
 */
export function rowSorter(
  fields: Fields,
  keys: readonly SortKey[],
): (rows: Uint32Array | Int32Array) => void {
  const compare = rowComparator(fields, keys);
  return (rows) => {
    const n = rows.length;
    // Ranking many labels that few rows show costs more than comparing those rows.
    const long = ({ field }: SortKey) =>
      fields.kind(field) === "category" && fields.categories(field).dictionary.length > 2 * n;
    if (n < MANY || keys.some(long)) {
      rows.sort(compare);
      return;
    }
    let ordered = 1;
    while (ordered < n && compare(rows[ordered - 1]!, rows[ordered]!) < 0) ordered++;
    if (ordered === n) return;
    const places = positions(n);
    const words = new Uint32Array(n);
    const spare = new Uint32Array(n);
    // Stable sorts by the last key first, and each key's low digits first.
    for (const key of [...keys].reverse()) {
      const flip = key.order === "descending" ? -1 : 0;
      if (fields.kind(key.field) === "category") {
        const { codes, dictionary } = fields.categories(key.field);
        writeRanks(codes, labelRanks(dictionary), rows, flip, words);
        sortByWord(places, words, spare);
      } else sortByNumber(fields.numbers(key.field), rows, flip, places, words, spare);
    }
    reorder(rows, places, spare);
  };
}

/**
 * Sorts `rows` in place by their `values`, of which none is missing, rows of
 * one value staying in their order: what `rowSorter` does for one number
 * field, without the code that orders labels.
 */
export function sortByValue(rows: Uint32Array, values: ArrayLike<number>): void {
  const n = rows.length;
  if (n < MANY) {
    rows.sort((a, b) => values[a]! - values[b]!);
    return;
  }
  let ordered = 1;
  while (ordered < n && values[rows[ordered - 1]!]! <= values[rows[ordered]!]!) ordered++;
  if (ordered === n) return;
  const places = positions(n);
  const spare = new Uint32Array(n);
  sortByNumber(values, rows, 0, places, new Uint32Array(n), spare);
  reorder(rows, places, spare);
}

/** Sorts `places`, indexes of `rows`, stably by the rows' values, turned around by `flip` (-1): each half of them in turn. */
function sortByNumber(
  values: ArrayLike<number>,
  rows: ArrayLike<number>,
  flip: number,
  places: Uint32Array,
  words: Uint32Array,
  spare: Uint32Array,
) {
  for (const half of [0, 1]) {
    writeHalves(values, half, rows, flip, words);
    sortByWord(places, words, spare);
  }
}

/** The positions of `n` rows, in order. */
export function positions(n: number): Uint32Array<ArrayBuffer> {
  const rows = new Uint32Array(n);
  for (let i = 0; i < n; i++) rows[i] = i;
  return rows;
}

/** Puts `items` in the order of `places`, their indexes. */
function reorder(items: Uint32Array | Int32Array, places: Uint32Array, spare: Uint32Array) {
  for (let i = 0; i < places.length; i++) spare[i] = items[places[i]!]!;
  items.set(spare);
}

/** Writes the place of each row's label among the labels, turned around by `flip` (-1), missing last. */
function writeRanks(
  codes: Int32Array,
  ranks: Uint32Array,
  rows: ArrayLike<number>,
  flip: number,
  words: Uint32Array,
) {
  for (let i = 0; i < words.length; i++) {
    const code = codes[rows[i]!]!;
    words[i] = code < 0 ? -1 : ranks[code]! ^ flip;
  }
}

/**
 * Writes the low (0) or high (1) half of each row's value, as words that
 * order as the numbers do: a double's bits, with the sign bit set, or all
 * inverted for a negative one. Missing values come last.
 */
function writeHalves(
  values: ArrayLike<number>,
  half: number,
  rows: ArrayLike<number>,
  flip: number,
  words: Uint32Array,
) {
  const double = new Float64Array([1]);
  const halves = new Int32Array(double.buffer);
  // The half of 1 with bits set is the high one: machines differ in which they store first.
  const high = halves[1] ? 1 : 0;
  const read = half ? high : 1 - high;
  const positive = half << 31;
  for (let i = 0; i < words.length; i++) {
    // Adding 0 makes -0 the 0 it equals.
    const value = values[rows[i]!]! + 0;
    double[0] = value;
    words[i] = Number.isNaN(value) ? -1 : halves[read]! ^ ((halves[high]! >> 31) | positive) ^ flip;
  }
}

/** Sorts `places` stably by the word at each, 11 bits at a time: `words` has one for every place. */
function sortByWord(places: Uint32Array, words: Uint32Array, spare: Uint32Array) {
  const counts = [new Uint32Array(2048), new Uint32Array(2048), new Uint32Array(2048)] as const;
  const [low, middle, high] = counts;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    low[word & 2047]!++;
    middle[(word >>> 11) & 2047]!++;
    high[word >>> 22]!++;
  }
  let [from, to] = [places, spare];
  counts.forEach((starts, digit) => {
    const shift = 11 * digit;
    // Every word has this digit.
    if (starts[(words[0]! >>> shift) & 2047] === words.length) return;
    for (let value = 0, start = 0; value < 2048; value++) {
      const count = starts[value]!;
      starts[value] = start;
      start += count;
    }
    for (let i = 0; i < from.length; i++) {
      const place = from[i]!;
      to[starts[(words[place]! >>> shift) & 2047]!++] = place;
    }
    [from, to] = [to, from];
  });
  if (from !== places) places.set(from);
}

/** Each dictionary code's place among the labels, which differ, in lexical order: from 1, as turned around none may be -1. */
function labelRanks(dictionary: readonly string[]): Uint32Array {
  const codes = positions(dictionary.length);
  sortLabels(dictionary, codes);
  const ranks = new Uint32Array(codes.length);
  for (let i = 0; i < codes.length; i++) ranks[codes[i]!] = i + 1;
  return ranks;
}

/**
 * Sorts dictionary codes by their labels: many by the characters after the
 * start they share, as two words, and then those alike in them. Where most
 * are alike, they are compared: each round would sort few of them.
 */
function sortLabels(dictionary: readonly string[], codes: Uint32Array) {
  const n = codes.length;
  const compare = (a: number, b: number) => compareLabels(dictionary[a]!, dictionary[b]!);
  if (n < MANY) {
    codes.sort(compare);
    return;
  }
  const high = new Uint32Array(n);
  const low = new Uint32Array(n);
  // Eight characters of a byte, or four of any.
  if (!writeStarts(dictionary, codes, 8, high, low)) writeStarts(dictionary, codes, 16, high, low);
  const places = positions(n);
  const spare = new Uint32Array(n);
  sortByWord(places, low, spare);
  sortByWord(places, high, spare);
  reorder(codes, places, spare);
  for (let from = 0, to = 1; from < n; from = to++) {
    const place = places[from]!;
    while (to < n && high[places[to]!] === high[place] && low[places[to]!] === low[place]) to++;
    const alike = codes.subarray(from, to);
    if (alike.length > n * 0.875) alike.sort(compare);
    else if (alike.length > 1) sortLabels(dictionary, alike);
  }
}

/**
 * Writes the characters of each label after the start all share, `bits`
 * each, as two words that order as they do (a label's end as 0, which it
 * comes before). False where a character needs more bits.
 */
function writeStarts(
  dictionary: readonly string[],
  codes: Uint32Array,
  bits: number,
  high: Uint32Array,
  low: Uint32Array,
): boolean {
  let start = dictionary[codes[0]!]!;
  for (const code of codes) {
    const label = dictionary[code]!;
    if (label.startsWith(start)) continue;
    let shared = 0;
    while (label.charCodeAt(shared) === start.charCodeAt(shared)) shared++;
    start = start.slice(0, shared);
  }
  for (let i = 0; i < codes.length; i++) {
    const label = dictionary[codes[i]!]!;
    let at = start.length;
    for (const words of [high, low]) {
      let word = 0;
      for (let k = 0; k < 32; k += bits, at++) {
        const unit = at < label.length ? label.charCodeAt(at) : 0;
        if (unit >>> bits > 0) return false;
        word = (word << bits) | unit;
      }
      words[i] = word;
    }
  }
  return true;
}
