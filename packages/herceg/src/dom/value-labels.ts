// Labels moving to changed values (value-transition.ts): a text mark's rows
// and bars' value labels, matched by name (scene.ts LabelItems) among their
// mark's labels: a text mark's, or a bar series' across the groups its
// labels are drawn in, which a label changes as it moves inside or outside
// its bar. A matched label moves its place on the frame's scales and counts
// the numbers it writes through the values between: a bar's label its
// value, a text label each part of a number field in its content (or the
// one field it labels with). A label without a match
// comes or goes with its bar, keeping its place on it (between its root and
// tip, or past its tip), or else shows or goes at once. Between the two
// scenes, a counting number is laid out by its shape (layout/text.ts
// `shapeOf`), so frames measure only the few shapes a format writes.

import type { MeasureText } from "../layout/text.ts";
import type { LabelItems, LabelsGeometry, TextGeometry, TextItem } from "../scene/scene.ts";
import type { MovingBars } from "./value-bars.ts";
import { movedBy } from "./value-items.ts";
import {
  type Axis,
  before,
  blend,
  COMES,
  type Moving,
  matchNames,
  nameless,
  type ScaleMotion,
} from "./value-motion.ts";

type Labeled = TextGeometry | LabelsGeometry;

/**
 * One geometry's labels as drawn, owned: per label its name, place (x and
 * y alternating), the numbers it writes (one per field `fields` names, else
 * one), and its text (text geometry) or items (labels geometry).
 */
export interface ShownLabels {
  kind: "labels";
  /** The geometry drawn, for the paint of labels going: never its buffers. */
  mark: Labeled;
  count: number;
  names: readonly (string | number)[];
  table: object | undefined;
  generation: number;
  of: string | undefined;
  at: Float32Array;
  fields: readonly string[] | undefined;
  values: Float64Array | undefined;
  /** Bars' labels: where each one's text starts along x. */
  starts: Float32Array | undefined;
  texts: readonly string[] | undefined;
  items: readonly (readonly TextItem[])[] | undefined;
}

/** Whether a geometry's labels are named for value transitions. */
export function named(mark: { kind: string }): mark is Labeled {
  return (mark.kind === "text" || mark.kind === "labels") && (mark as Labeled).named !== undefined;
}

/** Each label's items, by the label they draw. */
function itemsOf(mark: LabelsGeometry): TextItem[][] {
  const { owners, names } = mark.named!;
  const items: TextItem[][] = Array.from({ length: names.length }, () => []);
  mark.items.forEach((item, k) => {
    items[owners![k]!]!.push(item);
  });
  return items;
}

/** A copy of a geometry's named labels, a scene's or a frame's. */
export function copyLabels(mark: Labeled): ShownLabels {
  const { names, table, generation, of, fields, values } = mark.named!;
  const count = names.length;
  const numbers = count * (fields?.length ?? 1);
  const text = mark.kind === "text";
  const at = text ? mark.coords : mark.named!.at!;
  const starts = mark.named!.starts;
  return {
    kind: "labels",
    mark,
    count,
    names: names.slice(0, count),
    table,
    generation,
    of,
    at: Float32Array.from({ length: count * 2 }, (_, k) => at[k]!),
    fields,
    values: values && Float64Array.from({ length: numbers }, (_, k) => values[k]!),
    starts: starts && Float32Array.from({ length: count }, (_, i) => starts[i]!),
    texts: text ? mark.labels.slice(0, count) : undefined,
    items: text ? undefined : itemsOf(mark),
  };
}

/** One geometry's labels moving: the new scene's, then labels going. */
export interface MovingLabels extends Moving {
  readonly kind: "labels";
  /** The geometry's place among its panel's; -1 for labels of a geometry that went. */
  index: number;
  mark: Labeled;
  names: readonly (string | number)[];
  /** Each label's place at both ends (x and y alternating). */
  from: Float32Array;
  to: Float32Array;
  /**
   * Per label, each of its numbers at both ends where it counts; where it
   * does not, the number it shows at both (NaN for none), which frames keep.
   */
  values: Float64Array;
}

/** A label as drawn: which of which geometry's. */
interface ShownLabel {
  labels: ShownLabels;
  i: number;
  name: string | number;
}

/** How a label's text is anchored: its geometry's, as recorded, or its first item's. */
function anchorOf(mark: Labeled, items: readonly TextItem[] | undefined): string | undefined {
  return mark.kind === "text" ? mark.anchor : (mark.named?.anchor ?? items?.[0]?.anchor);
}

/**
 * Where a label at (lx, ly) of bar `b` in `here` (parts of `MovingBars`)
 * stands in `there`, the bar's other end: moved across with the bar's
 * middle, and along it as far as it is between its root and tip (inside
 * it), or as far past its tip.
 */
function follow(
  { horizontal }: MovingBars,
  b: number,
  here: Float32Array,
  there: Float32Array,
  lx: number,
  ly: number,
): [number, number] {
  const [across, along] = horizontal ? [ly, lx] : [lx, ly];
  const [root, tip] = [here[b * 4 + 2]!, here[b * 4 + 3]!];
  const [otherRoot, otherTip] = [there[b * 4 + 2]!, there[b * 4 + 3]!];
  const length = tip - root;
  const past = length === 0 ? along !== tip : (along - tip) * length > 0;
  const moved = past
    ? otherTip + (along - tip)
    : otherRoot + (length === 0 ? 0 : (along - root) / length) * (otherTip - otherRoot);
  const middle = (parts: Float32Array) => parts[b * 4]! + parts[b * 4 + 1]! / 2;
  const placed = across + middle(there) - middle(here);
  return horizontal ? [moved, placed] : [placed, moved];
}

/**
 * How the labels of one mark, or one bar series (labels whose `of` names
 * it), move: `shown`, their geometries as drawn, to `next`, the new scene's
 * (with their places among the panel's geometry), on scales moving as `x`
 * and `y` (the y scale `side`) do, counting numbers measured with `count`
 * (by their shapes, `shapeOf`). Bars' labels without a match follow their
 * bar in `bars`.
 */
export function moveLabels(
  shown: readonly ShownLabels[],
  next: readonly { index: number; mark: Labeled }[],
  x: ScaleMotion,
  y: ScaleMotion,
  side: Axis,
  bars: MovingBars | undefined,
  count: MeasureText,
): MovingLabels[] {
  const old = shown.flatMap((labels) =>
    labels.names.map((name, i): ShownLabel => ({ labels, i, name })),
  );
  const target = next[0]?.mark.named;
  const { source, exits } = matchNames(
    old.map(({ name }) => name),
    next.flatMap(({ mark }) => mark.named!.names),
    // Names of rows match labels of the same table generation only.
    (name, i) => {
      const { table, generation } = old[i]!.labels;
      return nameless(name) && (table !== target!.table || generation !== target!.generation);
    },
  );
  // Labels coming find their bar among the new scene's, labels going among
  // those going, by their names in the old scene (names of rows of another
  // generation may name others in the new one).
  const kept = (bars?.names.length ?? 0) - (bars?.left.length ?? 0);
  const barsHere = new Map(bars?.names.slice(0, kept).map((name, b) => [name, b]));
  const barsGoing = new Map(bars?.left.map((name, e) => [name, kept + e]));
  // Only labels that follow a bar out go, drawn in their geometry where the
  // new scene has it, else in one of their own; others go at once.
  const going = new Map<string, ShownLabel[]>();
  for (const e of exits) {
    const label = old[e]!;
    const { key } = label.labels.mark;
    if (barsGoing.has(label.name)) going.set(key, [...(going.get(key) ?? []), label]);
  }

  /** One geometry's labels: `matches`, per label, what it was among `old`; then `leaving`, those going. */
  const move = (
    index: number,
    mark: Labeled,
    matches: Int32Array,
    leaving: readonly ShownLabel[],
  ): MovingLabels => {
    const labels = mark.named!;
    const kept = matches.length;
    const total = kept + leaving.length;
    // How many numbers each label writes.
    const stride = labels.fields?.length ?? 1;
    const names = labels.names.slice(0, kept);
    const from = new Float32Array(total * 2);
    const to = new Float32Array(total * 2);
    const values = new Float64Array(total * stride * 2).fill(Number.NaN);
    // Bars' labels: how far each one's place is past where its text starts (NaN: not known).
    const offsets = new Float32Array(total).fill(Number.NaN);
    // Whether frames write a label again, as one of its numbers counts.
    const writes = new Array<boolean>(total).fill(false);
    // Whether a frame drew it by its number's shape: kept, it goes on
    // counting, so laid out, though its number stays, until the scene;
    // going, its items keep that layout.
    const shaped = new Array<boolean>(total).fill(false);
    // Labels going: their texts; and all labels' items (labels geometry).
    const texts: string[] = [];
    const items: (readonly TextItem[])[] =
      mark.kind === "labels" ? itemsOf(mark).slice(0, kept) : [];
    const places = mark.kind === "text" ? mark.coords : labels.at!;
    let moves = leaving.length > 0;
    matches.forEach((m, i) => {
      const [px, py] = [places[i * 2]!, places[i * 2 + 1]!];
      to[i * 2] = px;
      to[i * 2 + 1] = py;
      offsets[i] = px - (labels.starts?.[i] ?? Number.NaN);
      if (m < 0) {
        moves = true;
        for (let k = i * stride; k < (i + 1) * stride; k++)
          values[k * 2] = values[k * 2 + 1] = labels.values?.[k] ?? Number.NaN;
        // With its bar, or at once where its values are on the scales before.
        const b = m === COMES ? barsHere.get(names[i]!) : undefined;
        const start =
          b === undefined
            ? [before(x, px), before(y, py)]
            : follow(bars!, b, bars!.to, bars!.from, px, py);
        from.set(start, i * 2);
        return;
      }
      const { labels: was, i: j } = old[m]!;
      const numbers = was.fields?.length ?? 1;
      let counts = false;
      let changes = false;
      for (let k = 0; k < stride; k++) {
        // A number counts from the old label's at its place among its
        // numbers, of the same field; only finite numbers at both ends
        // count, others show the new one.
        const a =
          was.fields?.[k] === labels.fields?.[k]
            ? (was.values?.[j * numbers + k] ?? Number.NaN)
            : Number.NaN;
        const b = labels.values?.[i * stride + k] ?? Number.NaN;
        const moves = Number.isFinite(a) && Number.isFinite(b) && !!labels.write;
        values[(i * stride + k) * 2] = moves ? a : b;
        values[(i * stride + k) * 2 + 1] = b;
        counts ||= moves;
        // (Zeros of either sign are written apart.)
        changes ||= moves && !Object.is(a, b);
      }
      shaped[i] = changes || (counts && !!was.mark.named?.shaped?.[j]);
      writes[i] = shaped[i]!;
      // Frames lay a label out by its number's shape as it counts: its
      // text starts as far before its place as they write it. (Bars'
      // labels tell it, of one number each, from `values[i * 2]` to the next.)
      const written = writes[i] && labels.offset;
      if (written) offsets[i] = written(i, values[i * 2 + 1]!, count);
      from[i * 2] = was.at[j * 2]!;
      from[i * 2 + 1] = was.at[j * 2 + 1]!;
      // Anchored otherwise now (moving inside or outside its bar), its text
      // starts where it did, before its place by as much as frames write it.
      if (anchorOf(was.mark, was.items?.[j]) !== anchorOf(mark, items[i])) {
        const start =
          (was.starts?.[j] ?? Number.NaN) +
          (written ? written(i, values[i * 2]!, count) : offsets[i]!);
        if (Number.isFinite(start)) from[i * 2] = start;
      }
      moves ||= changes || from[i * 2] !== px || from[i * 2 + 1] !== py;
    });
    // (Labels going are bars', of one number each.)
    leaving.forEach(({ labels: was, i, name }, e) => {
      const k = kept + e;
      const b = barsGoing.get(name)!;
      const [px, py] = [was.at[i * 2]!, was.at[i * 2 + 1]!];
      from.set([px, py], k * 2);
      to.set(follow(bars!, b, bars!.from, bars!.to, px, py), k * 2);
      // Named in frames as its bar is.
      names.push(bars!.names[b]!);
      values[k * 2] = values[k * 2 + 1] = was.values?.[i] ?? Number.NaN;
      offsets[k] = px - (was.starts?.[i] ?? Number.NaN);
      if (was.texts) texts[k] = was.texts[i]!;
      if (was.items) items[k] = was.items[i]!;
      shaped[k] = !!was.mark.named?.shaped?.[i];
    });
    // A frame's places and numbers (`stride` per label).
    const at = new Float32Array(total * 2);
    const numbers = new Float64Array(total * stride);
    const { write, stayInside } = labels;
    // Bars' labels are cut to the plot as they come and go past its end (scenes leave out those outside it).
    const clip = labels.of !== undefined && mark.clip === undefined ? "plot" : mark.clip;
    return {
      kind: "labels",
      moves,
      index,
      mark,
      names,
      from,
      to,
      values,
      draw({ t, blends, count: measure }, put) {
        const [across, up] = [blends.get("x")!, blends.get(side)!];
        for (let i = 0; i < total; i++) {
          at[i * 2] = blend(across, from[i * 2]!, to[i * 2]!);
          at[i * 2 + 1] = blend(up, from[i * 2 + 1]!, to[i * 2 + 1]!);
        }
        // Each end as it is (and a number that does not count, an infinity among
        // them, always), and between them a blend that stays within its ends.
        for (let k = 0; k < total * stride; k++) {
          const a = values[k * 2]!;
          const b = values[k * 2 + 1]!;
          numbers[k] = t <= 0 ? a : t >= 1 || Object.is(a, b) ? b : a * (1 - t) + b * t;
        }
        const record: LabelItems = { ...labels, names, values: numbers, shaped };
        if (record.starts)
          record.starts = Float32Array.from(offsets, (offset, i) => at[i * 2]! - offset);
        // Text labels stay inside the chart, as their scene keeps them: those
        // written again by what they write, others by their scene's blocks.
        if (mark.kind === "text") {
          const drawn = Array.from({ length: total }, (_, i) => {
            if (writes[i]) return write!(i, numbers, at, measure) as string;
            if (i >= kept) return texts[i]!;
            stayInside?.(i, at);
            return mark.labels[i]!;
          });
          const frame: TextGeometry = {
            ...mark,
            coords: at,
            labels: drawn,
            count: total,
            named: record,
            clip,
          };
          put(index, frame);
          return;
        }
        // Each label's items move by its place, or are written again at it as it counts.
        const drawn = Array.from({ length: total }, (_, i) => {
          if (writes[i]) return write!(i, numbers, at, measure) as readonly TextItem[];
          if (i < kept) stayInside?.(i, at);
          const own = i < kept ? places : from;
          const [dx, dy] = [at[i * 2]! - own[i * 2]!, at[i * 2 + 1]! - own[i * 2 + 1]!];
          return items[i]!.map((item) => movedBy(item, dx, dy));
        });
        record.at = at;
        record.owners = Uint32Array.from(drawn.flatMap((made, i) => made.map(() => i)));
        const frame: LabelsGeometry = { ...mark, items: drawn.flat(), named: record, clip };
        put(index, frame);
      },
    };
  };

  let first = 0;
  const moving = next.map(({ index, mark }) => {
    const matches = source.subarray(first, first + mark.named!.names.length);
    first += matches.length;
    const leaving = going.get(mark.key) ?? [];
    going.delete(mark.key);
    return move(index, mark, matches, leaving);
  });
  for (const leaving of going.values())
    moving.push(move(-1, leaving[0]!.labels.mark, new Int32Array(0), leaving));
  return moving;
}
