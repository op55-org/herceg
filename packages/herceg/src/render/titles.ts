// Native tooltips in static SVG: an invisible pointer target (a point's
// symbol, a bar's or cell's rectangle, a sector's or stage's outline, a
// circle around an observation of a line or area, and for marks drawing
// items of several shapes, what each paints: a candle's wick and body, an
// error bar's stem and caps, a box's box, whiskers, and outliers) with a
// `<title>` for each item a chart's tooltip inspects, with the text the
// tooltip shows for that item read alone. The drawing stays as the SVG
// writer packs it; each geometry's targets follow its markup (a line's
// after its markers), in the order its items paint, so what paints over an
// item, later in it or in a later mark, takes the pointer as it does on
// screen. The scene is drawn here, its geometry saying which row each
// primitive draws, without the DOM; only exports asking for titles load
// this module.

import { escapeXml, n } from "../draw/markup.ts";
import { namedValue } from "../format/named-value.ts";
import type { MeasureText } from "../layout/text.ts";
import type { CandlestickMark } from "../marks/candlestick.ts";
import type { DrawnMark } from "../marks/drawn.ts";
import { partReader } from "../marks/drawn-parts.ts";
import type { Mark } from "../marks/mark.ts";
import { placeAt, rowOf, type Series, visibleRange } from "../marks/series.ts";
import { tooltipWriters } from "../marks/tooltip-writers.ts";
import type { Inspection, Inspector } from "../model/inspect.ts";
import type { ChartModel } from "../model/model.ts";
import {
  clipOf,
  type Geometry,
  type PointGeometry,
  type Rect,
  type RectGeometry,
  type Scene,
  type SvgContext,
} from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { ThemeEnvironment } from "../theme.ts";
import { cellTargets } from "./cell-targets.ts";
import {
  barPieces,
  glyphPieces,
  itemTargets,
  OBSERVATION,
  type Piece,
  paintOrder,
  targetMarkup,
} from "./item-targets.ts";
import { layoutTargets } from "./layout-targets.ts";

/** Targets written with titles by default, at most. */
const BUDGET = 5000;

/**
 * The marks native titles go on, by type, as refusals name them: those
 * read along an axis series by series, layout marks' items, and marks
 * drawing items of several shapes (`SHAPED`). Others are refused.
 */
export const TITLED: ReadonlyMap<string, string> = /* @__PURE__ */ new Map([
  ["bar", "bars"],
  ["point", "points"],
  ["line", "lines"],
  ["area", "areas"],
  ["heatmap", "heatmaps"],
  ["pie", "pies"],
  ["funnel", "funnels"],
  ["waterfall", "waterfalls"],
  ["candlestick", "candlesticks"],
  ["errorbar", "error bars"],
  ["rug", "rugs"],
  ["segment", "segments"],
  ["histogram", "histograms"],
  ["boxplot", "box plots"],
  ["boxen", "boxen plots"],
  ["violin", "violins"],
  ["hexbin", "hexbins"],
  ["contour", "contours"],
  ["treemap", "treemaps"],
  ["sunburst", "sunbursts"],
  ["sankey", "Sankey diagrams"],
  ["graph", "networks"],
  ["gauge", "gauges"],
  ["radar", "radars"],
  ["geopoint", "map points"],
  ["geoshape", "map shapes"],
]);

/** Marks of no items, which titles leave as they are: annotations, and dendrograms, which no tooltip reads. */
export const UNTITLED: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "rule",
  "region",
  "text",
  "dendrogram",
]);

/** Marks whose targets are the shapes their geometry paints of each item (render/item-targets.ts). */
const SHAPED: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "waterfall",
  "candlestick",
  "errorbar",
  "rug",
  "segment",
  "histogram",
  "boxplot",
  "boxen",
  "violin",
]);

/**
 * Why native titles cannot go on `mark` (the chart's `marks[index]`),
 * as a refusal's problem; undefined where they can, or where it needs none.
 */
export function untitled(mark: Mark, index: number): string | undefined {
  const { type } = mark.spec;
  if (UNTITLED.has(type)) return undefined;
  if (TITLED.has(type)) return undefined;
  const nouns = [...TITLED.values()];
  const list = `${nouns.slice(0, -1).join(", ")}, and ${nouns.at(-1)}`;
  return `"title" goes on ${list}, and marks[${index}] (${type}) is none of them`;
}

/** Markup after a geometry's own: its titled targets (see `SvgContext.titles`). */
export type SvgTitles = NonNullable<SvgContext["titles"]>;

/**
 * The model's scene, drawn for titles, and the titles of its items
 * as its tooltips read them: at most `budget` targets,
 * past which it refuses with a ChartError. Its scene reads `page` (a
 * mounted chart's) as the chart's do. Write the scene with
 * `renderSvg(scene, { titles })`.
 */
export function titlesOf(
  model: ChartModel,
  measure: MeasureText,
  { budget = BUDGET, page }: { budget?: number; page?: ThemeEnvironment } = {},
): { scene: Scene; titles: SvgTitles } {
  // Every mark is drawn as the chart draws it (highlighted, if it is),
  // its bars and points saying which row each draws, and inspected with
  // the fields and content its tooltip shows.
  const { writers } = model;
  model.writers = writers ?? tooltipWriters;
  let scene: Scene;
  try {
    scene = model.scene(measure, false, page);
  } finally {
    model.writers = writers;
  }
  const after = new Map<Geometry, string>();
  let count = 0;
  /** Counts `more` targets, refusing past the budget. */
  const counted = (more: number) => {
    count += more;
    if (count > budget)
      throw new ChartError({
        code: "unsupported",
        path: "tooltip",
        message: `chart tooltip: titles in SVG go on at most ${budget} items, and this chart draws more; draw fewer, or export without titles`,
      });
  };
  /** An invisible target, `element` with `attributes` (and `inside` it, its shapes), titled `title`. */
  const markup = (element: string, attributes: string, title: string, inside = "") =>
    `<${element}${attributes} fill="none" pointer-events="all"><title>${escapeXml(title)}</title>${inside}</${element}>`;
  const chart = { x: 0, y: 0, width: scene.width, height: scene.height };
  const marks = model.config.marks as readonly Mark[];
  /** The index among the chart's marks of the mark `drawn` records. */
  const indexOf = ({ mark }: DrawnMark) =>
    typeof mark === "number" ? mark : marks.findIndex(({ spec }) => spec.id === mark);
  /** What `mark` drew in panel `panel`. */
  const recordOf = (mark: Mark, panel: string) =>
    model
      .drawnMarks()
      .find((drawn) => !drawn.layout && drawn.panel === panel && marks[indexOf(drawn)] === mark);
  const { tooltip } = model.config;
  const headed = !(typeof tooltip === "object" && tooltip.heading === false);
  for (const panel of scene.panels) {
    const inspector = model.inspectorOf(panel.key);
    if (!inspector) continue;
    const owners = new Map<string, Owner>();
    for (const { mark, visible, frame } of inspector.marks) {
      // Marks of shapes of their own, and cells, are titled from their records, below.
      if (SHAPED.has(mark.spec.type) || mark.tooltip === "cell") continue;
      const axis = mark.tooltip === "y" ? "y" : "x";
      const lit = mark.table && frame.highlighted?.(mark.table);
      for (const s of visible) owners.set(s.key, { s, axis, domain: frame[axis].domain, lit });
    }
    /** What the tooltip says of position `k` of `s`. */
    const titleAt = ({ s, axis }: Owner, k: number) => inspectAlone(inspector, s, axis, k);
    // A geometry draws its series (its key's), or a part of it: highlighted
    // rows (its key, then "\u0001" and the part), bars of a look of their
    // own, a line's markers (its key, then "|" and the part).
    const ownerOf = ({ key }: Geometry) => {
      const whole = key.split("\u0001")[0]!;
      return owners.get(whole) ?? owners.get(whole.slice(0, whole.lastIndexOf("|")));
    };
    // Each series' last geometry, its highlighted rows' last apart (drawn
    // over the others), and the series drawn as lines or areas, whose targets follow
    // them (after their markers).
    const lastOf = new Map<Owner, Geometry>();
    const lastLit = new Map<Owner, Geometry>();
    const observations = new Set<Owner>();
    // Bars and points, and the rows of each series they draw, which alone
    // are looked up in it: as many as there are targets.
    const titled: [PointGeometry | RectGeometry, Owner][] = [];
    const wanted = new Map<Owner, Set<number>>();
    for (const geometry of panel.marks) {
      const owner = ownerOf(geometry);
      if (!owner) continue;
      (geometry.key.includes(LIT) ? lastLit : lastOf).set(owner, geometry);
      if (geometry.kind === "line" || geometry.kind === "area") observations.add(owner);
      if (geometry.kind !== "point" && geometry.kind !== "rect") continue;
      const items = geometry as PointGeometry | RectGeometry;
      if ((items as PointGeometry).cloud)
        throw new ChartError({
          code: "unsupported",
          path: "tooltip",
          message: `chart tooltip: a series of ${(items as PointGeometry).cloud!.end} points is drawn on the GPU, whose points have no titles in SVG; draw fewer, or export without titles`,
        });
      if (!items.rows) continue;
      counted(items.count);
      titled.push([items, owner]);
      const rows = wanted.get(owner) ?? new Set<number>();
      wanted.set(owner, rows);
      for (let i = 0; i < items.count; i++) rows.add(items.rows[i]!);
    }
    const positions = new Map(
      [...wanted].map(([owner, rows]) => [owner, positionsOf(owner.s, rows)]),
    );
    for (const [items, owner] of titled) {
      const positionOf = positions.get(owner)!;
      let out = "";
      for (const i of items.kind === "point" ? paintOrder(items) : range(items.count)) {
        const pieces: Piece[] =
          items.kind === "point" ? glyphPieces(items, i) : barPieces(items, i);
        out += targetMarkup(
          pieces,
          titleOf(titleAt(owner, positionOf.get(items.rows![i]!)!), headed),
        );
      }
      after.set(items, (after.get(items) ?? "") + out);
    }
    for (const owner of observations) {
      const last = lastOf.get(owner) ?? lastLit.get(owner)!;
      const lit = lastLit.get(owner) ?? last;
      // An observation each, where it is drawn (within what the mark is cut
      // to, which cuts its targets too), as the keyboard reads it:
      // highlighted ones over the others, as they are drawn.
      const box = clipOf(last) === "plot" ? panel.plot : chart;
      const [start, end] = visibleRange(owner.s, owner.domain[0]!, owner.domain[1]!);
      const out = ["", ""];
      for (let k = start; k < end; k++) {
        const point = titleAt(owner, k);
        const at = point.points[0];
        if (!at || !inside(at.px, at.py, box)) continue;
        counted(1);
        out[owner.lit?.[rowOf(owner.s, k)] ?? 0] += markup(
          "circle",
          ` cx="${n(at.px)}" cy="${n(at.py)}" r="${OBSERVATION}"`,
          titleOf(point, headed),
        );
      }
      after.set(last, (after.get(last) ?? "") + out[0]);
      after.set(lit, (after.get(lit) ?? "") + out[1]);
    }
    // Cells have exact shapes even when their drawing is one raster image:
    // each read as the tooltip reads it (a heatmap's combined series), its
    // mark's after its last geometry, as cells do not overlap. A contour's
    // tooltip is headed by wherever the pointer is along it, which no one
    // title can say: its title says what every reading of it shares.
    for (const { mark, visible, frame } of inspector.marks) {
      if (mark.tooltip !== "cell") continue;
      const geometry = recordOf(mark, panel.key)?.geometry ?? [];
      const last = geometry.at(-1);
      if (!last) continue;
      const box = clipOf(last) === "plot" ? panel.plot : chart;
      const placed = mark.spec.type !== "contour";
      let out = "";
      for (const s of visible)
        cellTargets(mark, s, frame, geometry, ({ position, pieces, box: [x0, y0, x1, y1] }) => {
          if (!(x1 > box.x && x0 < box.x + box.width && y1 > box.y && y0 < box.y + box.height))
            return;
          const point = inspectAlone(inspector, s, "x", position);
          if (!point.points.length) return;
          counted(1);
          out += targetMarkup(pieces(), titleOf(point, headed, placed));
        });
      after.set(last, (after.get(last) ?? "") + out);
    }
  }
  // Marks drawing items of several shapes: each item's, read through the
  // parts picking reads, titled as the keyboard reads it alone.
  const reader = partReader({ rowOf, placeAt });
  for (const drawn of model.drawnMarks()) {
    const mark = drawn.layout ? undefined : marks[indexOf(drawn)];
    if (!mark || !SHAPED.has(mark.spec.type)) continue;
    const inspector = model.inspectorOf(drawn.panel);
    const entry = inspector?.marks.find((one) => one.mark === mark);
    if (!inspector || !entry?.visible.length) continue;
    refuseMerged(mark, marks.indexOf(mark), drawn, entry.visible);
    // The series the panel reads, as it reads them (a rug's on a log axis
    // keep only its positive rows), by key.
    const shown = new Map(entry.visible.map((s) => [s.key, s]));
    const axis = mark.tooltip === "y" ? "y" : "x";
    const texts = new Map<string, string | undefined>();
    for (const { item, geometry, pieces } of itemTargets(mark, drawn, reader)) {
      const s = shown.get(item.series.key);
      const k = !s
        ? -1
        : s === item.series
          ? item.position
          : reader.positionOf(s, rowOf(item.series, item.position));
      if (k < 0) continue;
      const id = `${s!.key}\n${k}`;
      if (!texts.has(id)) {
        const point = inspectAlone(inspector, s!, axis, k);
        texts.set(id, point.points.length ? titleOf(point, headed) : undefined);
      }
      const text = texts.get(id);
      if (text === undefined) continue;
      counted(1);
      after.set(geometry, (after.get(geometry) ?? "") + targetMarkup(pieces, text));
    }
  }
  // Layout marks' items, read as their tooltips read them, after the
  // geometry drawing them, before their labels.
  for (const { key, result, index } of model.items?.panels ?? []) {
    const type = marks[index]?.spec.type;
    const { after: last, targets } = layoutTargets(type ?? "", result);
    if (!last) continue;
    for (const { item, pieces, after: geometry = last } of targets) {
      const point = model.inspectItem(item.key, key);
      if (point?.axis !== "item") continue;
      counted(1);
      after.set(
        geometry,
        (after.get(geometry) ?? "") + targetMarkup(pieces, titleOf(point, headed)),
      );
    }
  }
  return { scene, titles: (mark) => after.get(mark) };
}

/**
 * A series a panel inspects, along which axis its tooltip reads it, what
 * the panel shows of that axis, and with a selection highlighted, which of
 * its table's rows it holds.
 */
interface Owner {
  readonly s: Series;
  readonly axis: "x" | "y";
  readonly domain: readonly number[];
  readonly lit: Uint8Array | undefined;
}

/**
 * What the keyboard reads of position `k` of `s` (`keyedPoint` in
 * model/keyboard.ts): its point alone, along `axis`, headed by its place.
 */
function inspectAlone(inspector: Inspector, s: Series, axis: "x" | "y", k: number) {
  return inspector.inspectAt(axis, placeAt(s, axis, rowOf(s, k)), [s], undefined, s, k);
}

/**
 * Refuses candles of `mark` merged into pixel columns in `drawn`'s panel,
 * each standing for several rows, whose body is no row's.
 */
function refuseMerged(mark: Mark, index: number, drawn: DrawnMark, shown: readonly Series[]): void {
  if (mark.spec.type !== "candlestick" || !drawn.frame) return;
  const frame = drawn.frame;
  const candles = mark as unknown as CandlestickMark;
  const columns = Math.max(1, Math.ceil(frame.plot.width));
  const keys = new Set(shown.map((s) => s.key));
  for (const s of drawn.series)
    if (keys.has(s.key) && candles.inView(s.whole ?? s, frame, columns) > columns)
      throw new ChartError({
        code: "unsupported",
        path: "tooltip",
        message: `chart tooltip: marks[${index}] (candlestick) draws more candles${drawn.panel ? ` in panel ${JSON.stringify(drawn.panel)}` : ""} than its plot has pixel columns, so each column stands for several, which a title cannot name; widen the chart, draw fewer candles, or export without tooltip`,
      });
}

/** 0, 1, ..., `count` - 1. */
const range = (count: number) => Array.from({ length: count }, (_, i) => i);

/** What the keys of geometries drawing highlighted rows hold (model/highlight.ts). */
const LIT = "\u0001on";

/** The position in `s` of each of table rows `wanted`, which a part of it drawn (a highlight's) names. */
function positionsOf(s: Series, wanted: ReadonlySet<number>): Map<number, number> {
  const at = new Map<number, number>();
  const { rows } = s;
  if (!rows) for (const row of wanted) at.set(row, row);
  else
    for (let k = 0; k < rows.length && at.size < wanted.size; k++)
      if (wanted.has(rows[k]!)) at.set(rows[k]!, k);
  return at;
}

/**
 * What the tooltip says of an inspection, a line each: its heading (none
 * unless `headed`, as the chart's `tooltip.heading` says), then each point
 * (its name and value, or its content) and its fields. The heading is the
 * tooltip's (`headingOf` in dom/tooltip.ts, not imported: exports would
 * share a chunk with the interaction controller for it): a point shown
 * alone is headed by its mark's heading where it has one, else by its
 * place, unless that is not the item's (`placed` false).
 */
function titleOf(inspection: Inspection, headed: boolean, placed = true): string {
  const { points } = inspection;
  const heading = points.length === 1 && points[0]!.heading;
  return [
    ...(headed && (heading || placed) ? [heading ? textOf(heading) : inspection.label] : []),
    ...points.map(({ label, text, content, fields = [] }) =>
      [
        content ? textOf(content) : namedValue(label, text),
        ...fields.map((field) => namedValue(field.label, field.link?.text ?? field.text)),
      ].join(", "),
    ),
  ].join("\n");
}

/** Runs of content or a heading as text. */
const textOf = (runs: readonly { text: string }[]) => runs.map((run) => run.text).join("");

/** Whether a pixel is in `box`, as observations drawn are. */
function inside(x: number, y: number, box: Rect): boolean {
  // Scale arithmetic can put an endpoint a few ulps beyond the plot's edge.
  const epsilon = 1e-9;
  return (
    x >= box.x - epsilon &&
    x <= box.x + box.width + epsilon &&
    y >= box.y - epsilon &&
    y <= box.y + box.height + epsilon
  );
}
