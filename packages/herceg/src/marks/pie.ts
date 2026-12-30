import { bisect } from "../data/bisect.ts";
import type { SchemaIn, TableData } from "../data/row-view.ts";
import type { CategoryField, NumberField, Schema, Table } from "../data/table.ts";
import {
  ArcPath,
  arcDrawing,
  inSector,
  sectorInfo,
  sectorPaints,
  sectorShareRadius,
  traceSector,
} from "../draw/arc.ts";
import { plainLabels } from "../draw/labels.ts";
import { segmentDrawing } from "../draw/segments.ts";
import { shareFormatter } from "../format/share.ts";
import { ELBOW, placePieLabels, RUN } from "../layout/pie-labels.ts";
import { fitText, oneLineText } from "../layout/text.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import { PIE_NAMES } from "../options/names.ts";
import type { ArcGeometry, Geometry, PieSlice, SegmentGeometry } from "../scene/scene.ts";
import type { Frozen, PieSpec } from "../spec/spec.ts";
import { tableMark } from "./build.ts";
import { type CategoryItem, CategoryMark } from "./category-mark.ts";
import { refuseColor } from "./colored.ts";
import {
  type ItemInfo,
  type ItemSources,
  type LayoutFrame,
  type LayoutItem,
  type LayoutResult,
  positive,
  secondOf,
} from "./layout-mark.ts";
import { DIM, type TableMark } from "./mark.ts";
import type { MarkTooltip } from "./tooltip-fields.ts";

export interface PieOptions<S extends Schema> {
  /** Category field: a slice per value. */
  category: CategoryField<S>;
  /** Number field summed per category; without it, slices count rows. */
  value?: NumberField<S>;
  /** The hole's radius as a fraction of the pie's: 0 (the default) for a pie, about 0.6 for a donut. */
  innerRadius?: number;
  /** "value" (the default) orders slices largest first, clockwise from the top; "input" keeps the categories' order. */
  sort?: "value" | "input";
  /** Labels beside the slices, joined to them by lines; true by default. */
  labels?: boolean;
  /** Fields of the row an item is, which tooltips show besides its value where it is one row. */
  tooltip?: MarkTooltip<S>;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
  /** With the chart's `panels`, the id of the panel the pie has to itself. */
  panel?: string;
}

/** Slices start at the top and go clockwise. */
const START = -Math.PI / 2;
const TAU = 2 * Math.PI;
/** Space between neighboring slices, in pixels. */
const GAP = 2;

export class PieMark extends CategoryMark<PieSpec> {
  // Slices stand for their category field's values, as series of it do.
  readonly identity: ItemSources = { field: this.spec.category, read: secondOf };
  protected readonly order = "value";
  protected readonly everyRow = false;

  constructor(input: PieSpec, table: Table) {
    super(input, table);
    const inner = this.spec.innerRadius ?? 0;
    if (!(inner >= 0 && inner < 1)) {
      throw new RangeError(`pie innerRadius: expected at least 0 and below 1; received ${inner}`);
    }
  }

  /** What the slice keyed `key` groups by: its category, and with a value, rows of a positive one. */
  override groupsOf(key: string): ProvenanceGroup[] {
    return [...super.groupsOf(key), ...positive(this.spec.value)];
  }

  draw(frame: LayoutFrame): LayoutResult {
    const { bounds, theme, measure } = frame;
    const font = `${theme.fontSize}px ${theme.font}`;
    const lineHeight = Math.round(theme.fontSize * 1.25);
    const { items: slices, held, amount, what, selection, result } = this.read(frame);
    // Each slice's share, through fractions of the largest, so a total of
    // huge values does not overflow.
    const largest = Math.max(0, ...slices.map(({ value }) => value));
    const relative = slices.reduce((sum, { value }) => sum + value / largest, 0);
    const share = (value: number) => value / largest / relative;

    // Room beside the pie for labels, unless that leaves too small a pie.
    let labeled = (this.spec.labels ?? true) && slices.length > 0;
    const textRoom = Math.min(
      Math.max(0, ...slices.map(({ label }) => measure(oneLineText(label), font))),
      bounds.width * 0.25,
    );
    const gutter = textRoom + ELBOW + RUN + 3;
    // Leader lines bend above and below the pie too.
    let r = Math.min(bounds.width / 2 - gutter, bounds.height / 2 - ELBOW - 2);
    if (labeled && r < 24) {
      labeled = false;
      r = Math.min(bounds.width, bounds.height) / 2 - 2;
    } else if (!labeled) {
      r = Math.min(bounds.width, bounds.height) / 2 - 2;
    }
    r = Math.max(0, r);
    const r0 = r * (this.spec.innerRadius ?? 0);
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;

    // Each slice's end, as a fraction of the turn.
    const ends = new Float64Array(slices.length);
    let sum = 0;
    slices.forEach(({ value }, i) => {
      sum += share(value);
      ends[i] = sum;
    });
    if (slices.length > 0) ends[slices.length - 1] = 1;
    const angle = (fraction: number) => START + fraction * TAU;
    const gap = slices.length > 1 ? GAP : 0;
    const draw = (
      items: readonly PieSlice[],
      at: Float64Array,
      radius: number,
      labels: boolean,
    ) => {
      const sectors = this.#sectors(items, at, cx, cy, radius, frame);
      if (!labels) return [sectors];
      return [sectors, ...this.#labels(items, at, cx, cy, radius, frame, font, lineHeight)];
    };
    // With a selection highlighted, each slice's selected share is drawn out
    // from its inner edge, covering that share of its area, the rest dimmed.
    const heldShare = (slice: CategoryItem) => held!.sums[slice.code]! / slice.value;
    const geometry = draw(slices, ends, r, labeled);
    if (held) {
      const [whole] = geometry.splice(0, 1) as [ArcGeometry];
      const { arcs, gap } = whole;
      const [lit, dimmed] = [arcs.slice(), arcs.slice()];
      // The parts keep the whole slice's sides, its gap resolved at its rim.
      const rims = Float32Array.from(slices, (_, i) => arcs[i * 6 + 3]!);
      slices.forEach((slice, i) => {
        const [r0, r1, a0, a1] = arcs.subarray(i * 6 + 2, i * 6 + 6) as unknown as number[];
        const radius = sectorShareRadius(r0!, r1!, a1! - a0!, gap, heldShare(slice));
        lit[i * 6 + 3] = radius;
        dimmed[i * 6 + 2] = radius;
      });
      geometry.unshift(
        { ...whole, key: "pie-dimmed", arcs: dimmed, rims, fillOpacity: DIM },
        { ...whole, arcs: lit, rims },
      );
    }
    // Its slices as layout items, at `at` (fractions of the turn) out to `radius`:
    // those drawn, in a pie with room for its circle.
    const placed = (items: readonly PieSlice[], at: Float64Array, radius: number): ItemInfo[] => {
      const inner = radius * (this.spec.innerRadius ?? 0);
      const cut = items.length > 1 ? GAP : 0;
      return items.flatMap(({ key, label, value }, i) => {
        const a0 = angle(i > 0 ? at[i - 1]! : 0);
        const a1 = angle(at[i]!);
        return sectorPaints(inner, radius, a0, a1, cut)
          ? [
              // Named by its raw category, labeled as written.
              {
                key,
                names: [secondOf(key)!],
                label,
                value,
                ...sectorInfo(cx, cy, inner, radius, a0, a1),
              },
            ]
          : [];
      });
    };
    // Charts that animate changed values draw frames between two scenes as this one draws.
    if (!held && frame.keyed)
      (geometry[0] as ArcGeometry).slices = {
        items: slices,
        ends,
        r,
        labeled,
        draw,
        placed,
      };
    let listed: ItemInfo[] | undefined;

    const percent = shareFormatter(frame.locale);
    const middle = (r0 + r) / 2 || r * 0.6;
    const items: LayoutItem[] = [];
    const itemOf = (i: number): LayoutItem => {
      const cached = items[i];
      if (cached) return cached;
      const slice = slices[i]!;
      const a0 = angle(i > 0 ? ends[i - 1]! : 0);
      const a1 = angle(ends[i]!);
      const outline = new ArcPath();
      traceSector(outline, cx, cy, r0, r, a0, a1, gap);
      const mid = (a0 + a1) / 2;
      const { text, coverage } = selection(slice);
      items[i] = {
        key: slice.key,
        label: slice.label,
        names: [slice.name],
        color: frame.color(slice.key),
        value: slice.value,
        text: `${amount(slice.value)} (${percent(share(slice.value))})${text}`,
        px: cx + middle * Math.cos(mid),
        py: cy + middle * Math.sin(mid),
        outline: outline.d,
        ...(coverage && { coverage }),
      };
      return items[i]!;
    };
    return {
      geometry,
      items: () => {
        listed ??= placed(slices, ends, r);
        return listed;
      },
      itemAt(px, py) {
        const distance = Math.hypot(px - cx, py - cy);
        if (!(distance <= r && distance >= r0) || slices.length === 0) return undefined;
        // The fraction of the turn from the top, clockwise.
        let fraction = (Math.atan2(py - cy, px - cx) - START) / TAU;
        fraction -= Math.floor(fraction);
        const at = bisect(slices.length - 1, (k) => ends[k]! <= fraction);
        // As drawn: not in the gaps between slices, nor in slices too thin to show.
        const a0 = angle(at > 0 ? ends[at - 1]! : 0);
        const a1 = angle(ends[at]!);
        return inSector(px, py, cx, cy, r0, r, a0, a1, gap) ? itemOf(at) : undefined;
      },
      item: itemOf,
      ...result,
      summary: () => {
        if (slices.length === 0) return `Pie of ${what}, with nothing to show.`;
        const top = [...slices]
          .sort((a, b) => b.value - a.value)
          .slice(0, 3)
          .map(({ label, value }) => `${label} ${percent(share(value))}`);
        return `Pie of ${what}: ${slices.length} ${slices.length === 1 ? "slice" : "slices"} totaling ${amount(largest * relative)}. Largest: ${top.join(", ")}.`;
      },
    };
  }

  /** The sectors of slices ending at `ends` (fractions of the turn) around (cx, cy), out to `r`. */
  #sectors(
    slices: readonly PieSlice[],
    ends: Float64Array,
    cx: number,
    cy: number,
    r: number,
    frame: LayoutFrame,
  ): ArcGeometry {
    const r0 = r * (this.spec.innerRadius ?? 0);
    const angle = (fraction: number) => START + fraction * TAU;
    const arcs = new Float32Array(slices.length * 6);
    // Slices sharing a color are drawn together; palettes repeat colors.
    const indexOf = new Map<string, number>();
    const colorIndex = Uint32Array.from(slices, ({ key }) => {
      const color = frame.color(key);
      if (!indexOf.has(color)) indexOf.set(color, indexOf.size);
      return indexOf.get(color)!;
    });
    slices.forEach((_, i) => {
      arcs.set([cx, cy, r0, r, angle(i > 0 ? ends[i - 1]! : 0), angle(ends[i]!)], i * 6);
    });
    return {
      kind: "arc",
      draw: arcDrawing,
      key: "pie",
      arcs,
      count: slices.length,
      colors: [...indexOf.keys()],
      colorIndex,
      fillOpacity: 1,
      gap: slices.length > 1 ? GAP : 0,
    };
  }

  /** Labels beside the slices, with lines from each slice's edge. */
  #labels(
    slices: readonly PieSlice[],
    ends: Float64Array,
    cx: number,
    cy: number,
    r: number,
    frame: LayoutFrame,
    font: string,
    lineHeight: number,
  ): Geometry[] {
    const { bounds, theme, measure } = frame;
    const placed = placePieLabels(
      slices.map(({ value }, i) => ({
        angle: START + ((i > 0 ? ends[i - 1]! : 0) + ends[i]!) * Math.PI,
        priority: value,
      })),
      cx,
      cy,
      r,
      lineHeight,
      bounds.y,
      bounds.y + bounds.height,
    );
    // Each leader is four segments between its five points.
    const lines = new Float32Array(placed.length * 16);
    const sides = { start: [] as number[], end: [] as number[] };
    placed.forEach(({ line }, i) => {
      for (let k = 0; k < 4; k++) lines.set(line.slice(k * 2, k * 2 + 4), i * 16 + k * 4);
      sides[placed[i]!.anchor].push(i);
    });
    const geometry: Geometry[] = [
      {
        kind: "segments",
        draw: segmentDrawing,
        key: "pie-leaders",
        stroke: theme.muted,
        strokeWidth: 1,
        coords: lines,
        count: placed.length * 4,
      } as SegmentGeometry,
    ];
    for (const anchor of ["start", "end"] as const) {
      const which = sides[anchor];
      if (which.length === 0) continue;
      const labels = which.map((i) => {
        const { x, y, index } = placed[i]!;
        const room = anchor === "start" ? bounds.x + bounds.width - x : x - bounds.x;
        return { x, y, text: fitText(oneLineText(slices[index]!.label), room, measure, font) };
      });
      geometry.push(plainLabels(`pie-labels-${anchor}`, labels, theme.text, anchor));
    }
    return geometry;
  }
}

/**
 * A pie or donut chart: a slice per category of `category`, sized by the
 * sum of `value` over its rows, or their count. With the chart's `facet`, a
 * pie per panel, each of its panel's rows; with its `panels`, a pie in the
 * panel it names.
 *
 * ```ts
 * pie(sales, { category: "region", value: "revenue", innerRadius: 0.6 })
 * ```
 */
export function pie<D extends TableData>(
  data: D,
  options: PieOptions<SchemaIn<D>>,
): TableMark<Frozen<PieSpec>, SchemaIn<D>> {
  refuseColor(options, "pie");
  return tableMark(PieMark, "pie", PIE_NAMES, data, options);
}
