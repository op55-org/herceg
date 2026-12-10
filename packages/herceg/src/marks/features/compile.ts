// The feature compiler: draws what only charts asking for it need of their
// marks (see model/features.ts): channels beyond constants, categorical
// scales, styles by value, markers, and which observations lines connect.
// A live chart loads it before drawing such a configuration; static output
// imports it. It imports only types from the chart's modules and is handed
// what it uses of their code (`FeatureKit`).

import type { MarkRows } from "../../data/row-view.ts";
import type { Table } from "../../data/table.ts";
import { symbolReach } from "../../draw/symbol-shapes.ts";
import {
  type CategoryScale,
  isPairValue,
  OrdinalScale,
  ordinalKey,
} from "../../encoding/category-scales.ts";
import { ChannelScale, channelScaleProblem, wholeTable } from "../../encoding/channel-scales.ts";
import {
  checkOutputs,
  compileChannel,
  fieldsOf,
  IDENTITY,
  keyPath,
  type ScaleOf,
  scalePath,
} from "../../encoding/channels.ts";
import { Rank } from "../../encoding/ranks.ts";
import type { ChartFields } from "../../fields/chart.ts";
import { formatWriter, formed } from "../../format/patterns.ts";
import { FittedLabels } from "../../layout/attached.ts";
import { baseline } from "../../layout/baseline.ts";
import { LabelBoxes } from "../../layout/label-boxes.ts";
import type { PointSink, Polyline } from "../../lod/polyline.ts";
import { clearDomain } from "../../model/clearance.ts";
import type {
  CompiledFeatures,
  FeatureCompiler,
  FeatureKit,
  FormatUser,
  FormatWrite,
  Identities,
  MarkFeatures,
  PointChannels,
  RowLooks,
  SeriesFeatures,
  SeriesSwatch,
} from "../../model/features.ts";
import type { LegendEntry, LegendPart } from "../../model/legend.ts";
import type { ChartConfig } from "../../model/model.ts";
import type { AreaGeometry, Geometry, GuideItem, LineGeometry } from "../../scene/scene.ts";
import type {
  AreaLabelsSpec,
  ChannelsSpec,
  EncodingsSpec,
  LabelContent,
  MarkAnchorSpec,
  MarkerStyle,
  OrdinalScaleSpec,
  SymbolName,
  TrackPlaceSpec,
} from "../../spec/encoding.ts";
import type { ChartErrorCode } from "../../spec/errors.ts";
import type { FormatSpec } from "../../spec/guides.ts";
import type { AreaSpec, BarSpec, LineSpec, TextSpec } from "../../spec/spec.ts";
import type { SeriesPair } from "../../spec/state.ts";
import type { PaintReader, Theme } from "../../theme.ts";
import { bandShare, bandSlot } from "../band-slots.ts";
import { keyLegendWith } from "../key-legend.ts";
import type { LayoutMark } from "../layout-mark.ts";
import type { ChartMark, Frame, Mark, Palette } from "../mark.ts";
import type { Series } from "../series.ts";
import type { TraceFrame } from "../trace.ts";
import { outputCheck } from "./channels.ts";
import { writeContent } from "./content.ts";
import { bandRuns, indexedBand, Topology } from "./continuity.ts";
import { type DrawChannel, encodedChannels } from "./encoded.ts";
import {
  type MarkScope,
  pairOfKey,
  scaledIdentity,
  scaledValue,
  scalePrefix,
  scopeOfMark,
  sourceOf,
  tableNames,
} from "./identity.ts";
import { IdentityColors } from "./identity-colors.ts";
import {
  checkAt,
  checkContent,
  checkPlace,
  Drawings,
  edgeOf,
  labelRoom,
  panelLabels,
  placing,
  recording,
  seriesLabels,
} from "./labels.ts";
import { MARKER_RADIUS, markerPath, markers } from "./markers.ts";
import { PointStyles } from "./points.ts";
import { boundFrame, checkPositions } from "./positions.ts";
import {
  type PathEnds,
  pathEnds,
  positionBuffer,
  Recorder,
  type TracedEdge,
  tableRow,
} from "./provenance.ts";
import { type RowStyleSpec, RowStyles, rowLooks } from "./row-styles.ts";
import {
  fillPieces,
  holed,
  keptStretches,
  marksAt,
  RunMarks,
  reduceRuns,
  runAt,
  stretchesOf,
  strokeStretches,
  tracedEnds,
} from "./run-paths.ts";
import type { Look } from "./runs.ts";
import { type SeriesPaint, SeriesStyles } from "./series-styles.ts";
import { type TreeTextUser, treeText } from "./tree-text.ts";

/** The compiler, with the chart's code it uses. */
export function featureCompiler(kit: FeatureKit): FeatureCompiler {
  const trees = treeText(kit);
  return {
    compile: (config, marks, previous, identities) => {
      const zone = config.timeZone ?? "local";
      const display = kit.loaded[2];
      const fields =
        config.fields && display?.chartFieldsOf(config.fields, kit, config.locale, zone);
      // Tree marks draw labels of parts and styles with the compiler's code,
      // and layout marks write formats it writes (gauges) with its writer,
      // and check their fields as the chart's displays give them; a chart
      // giving displays draws once their code is here (`ChartModel.lacks`),
      // so its marks are not checked without them.
      const formats = formatOf(kit, zone);
      if (!config.fields || display)
        config.marks.forEach((mark, index) => {
          (mark as Partial<TreeTextUser>).useTreeText?.(trees);
          (mark as Partial<FormatUser>).useFormats?.(formats, fields, index);
        });
      return compile(kit, config, marks, previous, identities, fields);
    },
    names: (tables, places, last) => tableNames(kit, tables, places, last),
  };
}

/** Marks whose short-form `color` is a field or a color (others' is a field). */
const PAINTED = [
  "line",
  "area",
  "bar",
  "point",
  "histogram",
  "boxplot",
  "boxen",
  "violin",
  "errorbar",
  "rug",
  "segment",
];

/** Scales channels read without naming one. */
const DEFAULT_SCALES = ["color", "symbol", "dash"];
const POSITIONS = ["x", "y", "yRight"];

interface Compiled extends CompiledFeatures {
  readonly scales: ReadonlyMap<string, OrdinalScale>;
}

function compile(
  kit: FeatureKit,
  config: ChartConfig,
  marks: readonly Mark[],
  previous: CompiledFeatures | undefined,
  identities: Identities,
  fields: ChartFields | undefined,
): CompiledFeatures {
  // Scales keep their values' places across updates that keep their settings.
  const kept = (previous as Compiled | undefined)?.scales;
  const scales = new Map<string, OrdinalScale>();
  /** A scale named `name` made (or kept) under `key`: its name, or its panel's or field's too. */
  const scaleOf = (name: string, spec: OrdinalScaleSpec | undefined, key = name) => {
    const old = kept?.get(key);
    const same = old && JSON.stringify(old.spec) === JSON.stringify(spec);
    const scale = new OrdinalScale(name, spec, same ? old : undefined);
    scales.set(key, scale);
    return scale;
  };
  // What series and rows stand for beyond the core's scopes, whose hidden keys stay.
  const prefixes = new Set<string>();
  /** Declared scales of each panel's own (`scope: "panel"`), made per panel as marks read them. */
  const ofPanels = new Map<string, OrdinalScaleSpec>();
  /** Declared identity scales, which map nothing. */
  const unmapped = new Set<string>();
  /** Declared channel scales, which map numbers onto widths, opacities, sizes, and colors. */
  const continuous = new Map<string, ChannelScale>();
  /** Rank tests of channels, over their marks' rows: brought up to date as the chart draws. */
  const ranks: Rank[] = [];
  for (const [name, spec] of Object.entries(config.scales ?? {})) {
    if (spec !== undefined && POSITIONS.includes(name) && "range" in spec)
      throw new kit.ChartError({
        code: "invalid-option",
        path: scalePath(name),
        message: `chart ${scalePath(name)}: places values on an axis, which a range does not set; give the channel scale another name, and name it in encode`,
      });
    if (POSITIONS.includes(name) || spec === undefined) continue;
    if ("range" in spec) {
      const problem = channelScaleProblem(spec);
      if (problem)
        throw new kit.ChartError({
          code: "invalid-option",
          path: `${scalePath(name)}${problem.at}`,
          message: `chart ${scalePath(name)}${problem.at}: expected ${problem.expected}; received ${JSON.stringify(problem.value)}`,
        });
      // The default scales map categories: what series and category fields read unnamed.
      if (DEFAULT_SCALES.includes(name))
        throw new kit.ChartError({
          code: "invalid-option",
          path: scalePath(name),
          message: `chart ${scalePath(name)}: "${name}" is the scale marks read categories through by default, which a scale with a range does not map; give the channel scale another name, and name it in encode`,
        });
      continuous.set(name, new ChannelScale(name, spec));
      continue;
    }
    // Malformed first, for good, as the validator checks a spec before what it draws.
    const { scope } = spec as { scope?: unknown };
    if (spec.type === "ordinal" && scope !== undefined && scope !== "chart" && scope !== "panel")
      throw new kit.ChartError({
        code: "invalid-option",
        path: `${scalePath(name)}.scope`,
        message: `chart ${scalePath(name)}.scope: expected "chart" or "panel"; received ${JSON.stringify(scope)}`,
      });
    // Position scales of the chart's own are the guide compiler's (guides/positions.ts).
    if (spec.type === "linear" || spec.type === "log" || spec.type === "time") continue;
    // A value has one output: entries naming it twice, as the validator refuses them.
    const { map } = spec as OrdinalScaleSpec;
    if (Array.isArray(map)) {
      const seen = new Map<string, number>();
      map.forEach(([value], i) => {
        const key = ordinalKey(value);
        const first = seen.get(key);
        if (first !== undefined)
          throw new kit.ChartError({
            code: "invalid-option",
            path: `${scalePath(name)}.map[${i}][0]`,
            message: `chart ${scalePath(name)}.map[${i}][0]: this value already has an output at map[${first}]; give it one output`,
          });
        seen.set(key, i);
      });
    }
    if (spec.type === "identity") {
      unmapped.add(name);
      continue;
    }
    const ordinal = spec as OrdinalScaleSpec;
    if (ordinal.type !== "ordinal")
      throw new Error(
        `chart ${scalePath(name)}: expected type: "ordinal", a scale of categories; marks place values on x, y, and yRight`,
      );
    if (ordinal.scope === "panel") ofPanels.set(name, ordinal);
    else scaleOf(name, ordinal);
  }
  // Whether a mark reads the "color" scale: one declared that none reads is refused.
  let colorRead = false;
  // The chart's palette slots of identity keys, which each scene hands over first.
  const chart: { slot: ((key: string) => number) | undefined } = { slot: undefined };
  // Labels shortened to their room, as fitted for the chart.
  const fitted = new FittedLabels();
  const colors = new Map<string, IdentityColors>();
  /**
   * The scale `name` of a mark drawn in `panel`: the chart's, or for a
   * scale of each panel's own, its subplot's. Facets and marks of every
   * panel have no one subplot.
   */
  const scaleIn = (name: string, panel: string | undefined, path: string) => {
    if (name === "color") colorRead = true;
    const spec = ofPanels.get(name);
    if (!spec) return scales.get(name);
    if (config.facet || panel === "*")
      throw new kit.ChartError({
        code: "unsupported",
        path: `${scalePath(name)}.scope`,
        message: `chart ${scalePath(name)}.scope: "panel" maps values in each subplot, and ${path} ${config.facet ? "is split into facets" : "is drawn in every panel"}; draw it in one subplot, or drop scope`,
      });
    const key = `${name}\0${panel ?? ""}`;
    return scales.get(key) ?? scaleOf(name, spec, key);
  };
  /** The prefix of identity keys of the values of scale `name` in `panel`. */
  const prefixIn = (name: string, panel: string | undefined) => {
    const prefix = scalePrefix(name, ofPanels.has(name) ? (panel ?? "") : undefined);
    prefixes.add(prefix);
    return prefix;
  };
  const readIn = (
    table: Table | undefined,
    mark: Where,
    panel: string | undefined,
    rows?: () => MarkRows,
  ): ScaleOf =>
    Object.assign(
      (name: string, path: string, field?: string) =>
        scaleFor(table, mark, panel, rows, name, path, field),
      {
        // A number field's colors without a scale: its display's, where the chart's give some.
        colors: (field: string) => fields?.of(table, field)?.values,
        // A missing category is a value of its own where the field's display includes it.
        keeps: (field: string) => !!fields?.of(table, field)?.includeMissingCategory,
        // Over the rows the mark draws, before facets and the legend, as channel scales read them.
        rank: (field: string, count: number, top: boolean) => {
          const rank = new Rank(rows ?? (() => wholeTable(table!)), field, count, top);
          ranks.push(rank);
          return rank;
        },
      },
    );
  const scaleFor = (
    table: Table | undefined,
    mark: Where,
    panel: string | undefined,
    rows: (() => MarkRows) | undefined,
    name: string,
    path: string,
    field?: string,
  ): CategoryScale | ChannelScale => {
    if (name === "color") colorRead = true;
    if (unmapped.has(name)) return IDENTITY;
    const channelScale = continuous.get(name);
    if (channelScale) {
      // The rows the mark draws, before facets and the legend, whose values the domain spans.
      if (field !== undefined && table?.has(field))
        channelScale.read(rows ?? (() => wholeTable(table)), field);
      return channelScale;
    }
    const scale = scaleIn(name, panel, path);
    if (scale) return scale;
    // Without a declared "color", a field's values take the colors of what they stand for.
    if (name === "color" && field !== undefined && table) {
      const prefix = identities.field(table, field, mark.index);
      let made = colors.get(prefix);
      if (!made) {
        made = new IdentityColors(
          prefix,
          chart,
          mapped && ((value) => mapped.color(prefix, value)),
        );
        colors.set(prefix, made);
      }
      mapped?.read(prefix, table, field);
      return made;
    }
    // A field's values take the shapes and dashes of its name, apart from other fields'.
    if (DEFAULT_SCALES.includes(name)) {
      const key = field === undefined ? name : `${name}\0${field}`;
      return scales.get(key) ?? scaleOf(name, undefined, key);
    }
    const names = [...new Set([...scales.values()].map((scale) => scale.name)), ...ofPanels.keys()]
      .filter((n) => !DEFAULT_SCALES.includes(n) || config.scales?.[n] !== undefined)
      .map((n) => `"${n}"`)
      .join(", ");
    throw new kit.ChartError({
      code: "unknown-reference",
      path: `marks[${mark.index}].${path.slice(mark.path.length + 1)}`,
      mark: mark.mark,
      message: `${path}: the chart has no scale "${name}"; add it to scales${names ? `, or name one of ${names}` : ""}`,
    });
  };
  const zone = config.timeZone ?? "local";
  /**
   * The scales whose values series and layout items stand for, by the
   * prefix of their identity keys (a panel's own, for scales of each
   * subplot), with the marks reading them and the field each reads them
   * from (`reads`, which name entries; see `ChartFields.entry`): legends
   * list their declared domains for those marks.
   */
  const ownParts = new Map<Mark, LegendPart[]>();
  const listed = new Map<
    string,
    {
      scale: CategoryScale;
      marks: Set<ChartMark>;
      reads: [Table | undefined, string | undefined][];
    }
  >();
  const list = (
    prefix: string,
    scale: CategoryScale,
    mark: ChartMark,
    source?: [Table | undefined, string | undefined],
  ) => {
    const readers = listed.get(prefix) ?? { scale, marks: new Set<ChartMark>(), reads: [] };
    readers.marks.add(mark);
    if (source) readers.reads.push(source);
    listed.set(prefix, readers);
  };
  /**
   * The keys of a declared domain's values, in its order (none without
   * one), which `mark` owns, where given: every category, and the pairs
   * of its value fields where it colors whole pairs.
   */
  const domainKeys = (prefix: string, scale: CategoryScale, mark?: ChartMark) =>
    (scale.spec?.domain ?? []).flatMap((value) =>
      mark && isPairValue(value) && !colorsPair(mark as Mark, value)
        ? []
        : [`${prefix}${ordinalKey(value)}}`],
    );
  /** Pairs' names, by the marks naming them by their displays and parts (see `naming`). */
  const pairNamers = new Map<ChartMark, (pair: SeriesPair) => string>();
  /**
   * The name of a pair a domain lists before any mark draws it: as the
   * first mark of `readers` coloring whole pairs of its value field names
   * it, else by its raw parts.
   */
  const reservedName = (readers: Iterable<ChartMark>, pair: SeriesPair) => {
    for (const mark of readers) {
      const name = colorsPair(mark as Mark, pair) ? pairNamers.get(mark)?.(pair) : undefined;
      if (name !== undefined) return name;
    }
    return `${pair.field}, ${pair.value ?? "–"}`;
  };
  const byMark = new Map<Mark, MarkFeatures & { use(theme: Theme, paint: PaintReader): void }>();
  /**
   * Regions painted per row whose legend entries are their labels' values,
   * by mark key: each entry takes the look of the first row holding it.
   */
  const paintedRows = new Map<Mark, PaintedRows>();
  const declared = config.scales?.color !== undefined;
  // Category values' display colors, through every field standing for them (fields/colors.ts).
  const mapped =
    fields &&
    kit.loaded[2]?.mappedColors(
      fields,
      (message) => new kit.ChartError({ code: "invalid-option", path: "fields", message }),
    );
  // Labels following series: marks' own `labels`, and text `from` a mark
  // (by its id). Their sources' series record what they draw (labels.ts).
  const followed = new Set(
    marks.flatMap((mark) => {
      const from = (mark.spec as Partial<TextSpec>).from;
      // Text following a layout mark's items is placed as text is.
      return mark.spec.type === "text" && from && !("item" in from) ? [from.mark] : [];
    }),
  );
  const drawings = new Map<Mark, Drawings>();
  // How marks write the legend entries they share through color fields (see `naming`).
  const entryDisplays = new Map<string, [Table, string][]>();
  /**
   * What a layout mark's items stand for without a declared scale: its
   * field's values, keyed as `#itemColor` (model.ts) keys them.
   */
  const itemPrefix = (mark: Mark) => {
    const identity = mark.identity as unknown as { field: string; table?: Table };
    return identities.field(
      identity.table ?? mark.table!,
      identity.field,
      config.marks.indexOf(mark as never),
    );
  };
  // What layout items' legend entries and parts are named by, as the display code names them.
  const itemNames =
    fields &&
    kit.loaded[2]?.itemLegends(
      (config.marks as readonly Mark[]).filter(
        (mark) => !marks.includes(mark),
      ) as unknown as LayoutMark[],
      // As `#itemColor` (model.ts) keys what items stand for.
      (mark) => (declared ? prefixIn("color", mark.spec.panel) : itemPrefix(mark as never)),
      fields,
      config.locale,
    );
  marks.forEach((mark, at) => {
    // Named by its place among the chart's marks, layout marks included.
    const index = identities.positions[at]!;
    const spec = mark.spec as { type: string; id?: string; color?: unknown };
    const path = `${spec.type}${spec.id === undefined ? ` (mark ${index})` : ` "${spec.id}"`}`;
    const where: Where = { path, index, mark: spec.id ?? index };
    try {
      const scope = compileMark(mark, identities.scopes[at], spec, path, where);
      // Series take their names and value writers from the chart's displays and their parts.
      const named =
        mark.identity &&
        kit.loaded[2]?.naming(
          kit,
          mark,
          identities.scopes[at],
          scope,
          fields,
          where,
          entryDisplays,
          itemNames,
          pairNamers,
        );
      if (named)
        byMark.set(mark, named(byMark.get(mark) ?? { use() {}, palette: (p) => p, attach() {} }));
      const own = identities.scopes[at];
      const field = mark.identity?.field;
      // Pairs take their series values' display colors where their colors follow those values.
      const pairs = mark.identity?.pairs?.color;
      if (mapped && own !== undefined && field !== undefined && (pairs ?? "series") === "series") {
        mapped.read(own, mark.table, field);
        // Series take their values' display colors where nothing of the mark's
        // colors them, nor a declared scale: below what the mark's features give.
        const features = byMark.get(mark) ?? { use() {}, palette: (p) => p, attach() {} };
        const palette = features.palette.bind(features);
        features.palette = (p) =>
          palette((key, label, color, entry) =>
            p(
              key,
              label,
              color ??
                (entry
                  ? mapped.key(entry)
                  : mapped.color(own, pairs ? sourceOf(key) : (label ?? sourceOf(key)))),
              entry,
            ),
          );
        byMark.set(mark, features);
      }
    } catch (error) {
      throw placed(kit, error, where);
    }
  });
  function compileMark(
    mark: Mark,
    own: string | undefined,
    spec: { type: string; id?: string; color?: unknown },
    path: string,
    where: Where,
  ): MarkScope | undefined {
    const from = spec.type === "text" ? (mark.spec as TextSpec).from : undefined;
    if (from && !("item" in from)) {
      byMark.set(mark, followingText(kit, mark, where, marks, drawings, config, zone, fields));
      return undefined;
    }
    if (mark.bound) checkPositions(mark, where);
    // On marks whose `color` is a field or a color, a name both says neither
    // (their series would read it as a field), and one that is neither is a mistake.
    const short = PAINTED.includes(spec.type) ? spec.color : undefined;
    if (typeof short === "string" && kit.isColor(short) === !!mark.table?.has(short))
      throw new Error(
        kit.isColor(short)
          ? `${path} color: "${short}" names both a field and a color; give encode.color: { field: "${short}" } or { value: "${short}" }`
          : `${path} color: "${short}" is neither a field nor a color; ${mark.table ? `the table has ${fieldsOf(mark.table)}` : "the mark has no table"}, and colors are hex, rgb(), hsl(), var(), or CSS names`,
      );
    const by = (field: string) => identities.field(mark.table!, field, where.index);
    const { panel } = mark.spec;
    // Colors an identity or channel scale gives stand for nothing.
    const scope = scopeOfMark(mark, own, by, declared, (name) =>
      unmapped.has(name) || continuous.has(name) ? undefined : prefixIn(name, panel),
    );
    // A series field is inferred from a color field only through a scale that maps its values.
    const encoded = (spec as { encode?: { color?: object } }).encode?.color;
    const through = (encoded ?? spec.color) as { field?: string; scale?: unknown } | undefined;
    if (
      (mark.spec as { series?: unknown }).series === undefined &&
      through?.field !== undefined &&
      through.field === mark.identity?.field &&
      (unmapped.has(through.scale as string) || continuous.has(through.scale as string))
    )
      throw new Error(
        `${path} ${encoded ? "encode.color" : "color"}.scale: "${through.scale}" is ${unmapped.has(through.scale as string) ? "an identity scale" : "a channel scale"}, whose colors split no series; give series, or series: false`,
      );
    for (const prefix of [scope?.color, scope?.rows])
      if (prefix && prefix !== own) prefixes.add(prefix);
    const read = readIn(mark.table, where, panel, mark.rows && (() => mark.rows!()));
    // A color channel naming series stands for them whatever paints them
    // (scopeOfMark), alone or ending a list, so it is checked where a paint
    // of the mark's own wins too.
    // That entry alone: the list's other entries read their scales after the series take their places.
    const color = (spec as { encode?: { color?: ChannelsSpec<string> } }).encode?.color;
    const listed = Array.isArray(color);
    const last = listed ? color[color.length - 1] : color;
    if (last && "series" in last)
      compileChannel(
        last,
        mark.table,
        read,
        "color",
        outputCheck("color", kit.isColor),
        `${path} encode.color${listed ? `[${color.length - 1}]` : ""}`,
      );
    // The declared scale series' colors follow, its places in their field's dictionary order.
    // Scopes name only scales of categories (`scopeOfMark` leaves channel scales out).
    const scale =
      scope?.scale === undefined
        ? undefined
        : (read(scope.scale, `${path} ${scope.option ?? "color"}`) as CategoryScale);
    if (scale) {
      checkOutputs(scale, outputCheck("color", kit.isColor), `${path} color`);
      // The scale reads the values that color the mark, not series it colors
      // otherwise: no series field's values where the mark's pairs, or their
      // value fields, take the colors.
      if (scope!.field !== undefined && (scope!.pairs ?? "series") === "series")
        scale.read(mark.table!, scope!.field);
      const prefix = scalePrefix(scale.name, ofPanels.has(scale.name) ? (panel ?? "") : undefined);
      if (scope!.color === prefix) list(prefix, scale, mark, [mark.table, scope!.field]);
    }
    // Series of lines and areas labels follow record what they draw.
    const labels = (mark.spec as { labels?: AreaLabelsSpec }).labels;
    const drawn =
      (spec.type === "line" || spec.type === "area") &&
      (labels !== undefined || (spec.id !== undefined && followed.has(spec.id)))
        ? new Drawings(mark)
        : undefined;
    // Series of marks that need nothing else take the declared scale's colors;
    // with the chart's displays, bars' and annotations' labels write through them.
    const shown = fields && kit.loaded[2]?.displayedContent(mark);
    if (!mark.featured && !asks(mark) && !drawn && !shown) {
      if (scale) byMark.set(mark, scaledFeatures(scale, scope!));
      return scope;
    }
    const log = positionsLog(config, mark);
    const at = { scope, path, read, scale, where, labeled: drawn !== undefined };
    if (spec.type === "line") byMark.set(mark, lineFeatures(kit, mark, at, zone, log));
    else if (spec.type === "area") byMark.set(mark, areaFeatures(kit, mark, at, zone, log));
    else if (spec.type === "bar")
      byMark.set(mark, barFeatures(kit, mark, at, zone, config.locale, fields, shown));
    else if (spec.type === "point") byMark.set(mark, pointFeatures(kit, mark, at, fields));
    else if (mark.shapeLayout) byMark.set(mark, customFeatures(kit, mark, at));
    else if (spec.type === "region" && (mark.spec as { encode?: object }).encode) {
      const looks = rowLooks(mark.spec as RowStyleSpec, mark.table, read, path, kit.isColor);
      byMark.set(mark, {
        ...labelFeatures(kit, mark, zone, path, where, config, fields, shown, fitted),
        ...looks,
      });
      const { label } = mark.spec as { label?: string | { field?: string } };
      const field = typeof label === "object" ? label.field : undefined;
      if (field !== undefined && mark.table)
        paintedRows.set(mark, {
          table: mark.table,
          field,
          looks: looks.rowLooks,
          // Outlines of no width, or of no sides, draw nothing (region.ts).
          outlined: outlines(
            mark.spec as { strokeWidth?: number; strokeSides?: readonly string[] },
          ),
        });
    } else if (spec.type === "rule" || spec.type === "region" || spec.type === "text")
      byMark.set(mark, labelFeatures(kit, mark, zone, path, where, config, fields, shown, fitted));
    else
      throw new Error(
        `${path}: encode, style, markers, continuity, and where are not options of ${spec.type} marks`,
      );
    if (!drawn) return scope;
    const features = byMark.get(mark)!;
    recording(features, drawn);
    drawings.set(mark, drawn);
    if (labels)
      Object.assign(
        features,
        placing(
          kit,
          {
            source: mark,
            index: where.index,
            drawings: drawn,
            at: labels.at,
            ...seriesLabels(mark, labels, path),
            content: writeContent(
              kit,
              labels.content ?? [{ series: true }],
              mark.table,
              config.locale,
              zone,
              (i) => `marks[${where.index}].labels.content[${i}]`,
              { series: true, value: true },
              fields,
              mark,
            ),
            style: labels.style,
            place: labels.place,
            layout: labels,
            path: `${path} labels.style`,
          },
          JSON.stringify([where.mark, "labels"]),
          true,
        ),
      );
    return scope;
  }
  // Layout marks' items follow a declared color scale too, reading their fields' values into it.
  let theme: Theme | undefined;
  let paint: PaintReader | undefined;
  /** The declared color scale of a mark's items, in its panel. */
  const colorOf = (mark: Mark) =>
    declared
      ? (scaleIn(
          "color",
          mark.spec.panel,
          `${mark.spec.type} (mark ${(config.marks as readonly Mark[]).indexOf(mark)})`,
        ) ?? scaleOf("color", undefined))
      : undefined;
  // Layout marks' items stand for their field's values, which take its display colors.
  if (mapped)
    for (const mark of config.marks as readonly Mark[]) {
      const identity = mark.identity as
        | { field?: string; value?: string; table?: Table }
        | undefined;
      if (!marks.includes(mark) && identity?.field !== undefined && mark.table)
        mapped.read(itemPrefix(mark), identity.table ?? mark.table, identity.field);
    }
  if (declared)
    for (const mark of config.marks as readonly Mark[]) {
      const identity = mark.identity as
        | { field?: string; value?: string; table?: Table }
        | undefined;
      // Items colored by fields' values they do not stand for: the scale reads them, unlisted.
      const colored = (mark as unknown as LayoutMark).colorFields;
      if (!marks.includes(mark) && colored && mark.table)
        for (const field of colored) colorOf(mark)!.read(mark.table, field);
      if (!marks.includes(mark) && identity && mark.table) {
        const scale = colorOf(mark)!;
        if (identity.field !== undefined) scale.read(identity.table ?? mark.table, identity.field);
        else if (identity.value !== undefined) scale.place(identity.value);
        list(
          prefixIn("color", mark.spec.panel),
          scale,
          mark,
          identity.field === undefined ? undefined : [identity.table ?? mark.table, identity.field],
        );
      }
    }
  // A chart-level option no mark reads is refused, as a projection without maps is.
  if (declared && !colorRead)
    throw new kit.ChartError({
      code: "invalid-option",
      path: "scales.color",
      message:
        "chart scales.color: no mark of the chart colors by it; color a mark by a category field or its series, or drop the scale",
    });
  const compiled: Compiled = {
    scales,
    scopes: prefixes,
    fields,
    items: (mark) => {
      const scale = colorOf(mark);
      if (scale)
        return {
          prefix: prefixIn("color", mark.spec.panel),
          color: (value) =>
            theme && paint!(scale.output(value, theme.palette, theme.muted), "chart scales.color"),
        };
      if (!mapped || (mark.identity as { field?: string } | undefined)?.field === undefined)
        return undefined;
      const prefix = itemPrefix(mark);
      return {
        prefix,
        color: (value) => {
          const color = mapped.color(prefix, value);
          return color === undefined ? undefined : paint!(color, "chart fields");
        },
      };
    },
    of: (mark) => byMark.get(mark),
    labels: (drawings) => panelLabels(kit, drawings, (mark) => byMark.get(mark), fitted),
    listDomains: (entries, plain, parts) => {
      let out = itemNames?.write(entries, parts, theme, paint) ?? [...entries];
      // Marks colored by display colors show a key of them, which they own
      // as marks own their own keys (points theirs): marks left out of
      // legends only where guides name them.
      // Lines and areas reading a scale in a list show a key of its
      // values, owned as display keys are.
      ownParts.clear();
      if (config.legend !== false || !plain)
        for (const [mark, features] of byMark) {
          const listed = mark.spec.legend !== false;
          if (!listed && plain) continue;
          const own = (part: LegendPart | undefined) => {
            if (!part) return;
            ownParts.set(mark, [...(ownParts.get(mark) ?? []), part]);
            if (listed && !parts.some(({ key }) => key === part.key)) parts.push(part);
          };
          for (const field of (fields && features.displayColors) || [])
            own(
              fields!.colorLegend(mark.table, field, (color) =>
                paint!(color, `${mark.spec.type} color`),
              ),
            );
          // Named and written as the field's display writes them.
          for (const raw of features.listKeys?.() ?? [])
            own(keyLegendWith(kit, fields?.key(mark.table!, raw.title, raw) ?? raw));
        }
      for (const [prefix, { scale, marks, reads }] of listed) {
        const domain = scale.spec?.domain;
        // Marks left out of legends list it where guides name them, and only there.
        if (!domain || !theme || (plain && [...marks].every(({ spec }) => spec.legend === false)))
          continue;
        const path = `chart ${scalePath(scale.name)}`;
        // In the place and look of the scale's first entry drawn, at the end
        // without one; values drawn outside the domain (in its `unknown`) follow.
        const at = out.findIndex(({ key }) => key.startsWith(prefix));
        const look = out[at];
        // A pair's entry has the key of its identity, drawn or not.
        const keys = domainKeys(prefix, scale);
        const drawn = new Map(out.map((entry) => [entry.key, entry]));
        const listing = domain.map((value, i): LegendEntry => {
          const entry = drawn.get(keys[i]!);
          if (entry) return entry;
          const color = paint!(scale.output(value, theme!.palette, theme!.muted), path);
          const glyph = look?.glyph;
          // Named as the marks reading the scale write the value, where they all write it alike.
          const label = isPairValue(value)
            ? reservedName(marks, value)
            : (fields?.entry(reads, value) ?? value ?? "–");
          return { key: keys[i]!, label, color, ...(glyph && { glyph }) };
        });
        const included = new Set(listing.map(({ key }) => key));
        const outside = out.filter(({ key }) => key.startsWith(prefix) && !included.has(key));
        out = out.filter(({ key }) => !key.startsWith(prefix));
        out.splice(at < 0 ? out.length : at, 0, ...listing, ...outside);
      }
      return out;
    },
    labelLooks: (mark, entries) => {
      const painted = paintedRows.get(mark);
      return painted ? rowPainted(entries, painted) : entries;
    },
    ownParts: (mark) => ownParts.get(mark as Mark) ?? [],
    ownsKeys(mark) {
      const features = byMark.get(mark as Mark);
      return !!features?.listKeys || !!(fields && features?.displayColors?.length);
    },
    domainKeys: (mark) =>
      [...listed].flatMap(([prefix, { scale, marks }]) =>
        marks.has(mark) ? domainKeys(prefix, scale, mark) : [],
      ),
    frame: (frame, bound) => boundFrame(kit, frame, bound),
    slot: bandSlot,
    share: (mark, s, frame) => bandShare(mark, s, frame, frame[mark.dodging!.along].bandwidth ?? 0),
    update(t, slot, p) {
      theme = t;
      paint = p;
      fitted.use(t);
      itemNames?.scene();
      chart.slot = slot;
      for (const scale of scales.values()) scale.update();
      // Every reader of a channel scale is known: its domain spans them all, whatever their order.
      for (const [name, scale] of continuous) scale.update(p, `chart ${scalePath(name)}`);
      for (const rank of ranks) rank.update();
      for (const features of byMark.values()) features.use(t, p);
    },
  };
  return compiled;
}

/**
 * The features of text following the series of mark `from.mark` (a line or
 * area declared before it, in its panel), whose labels it places as it is
 * drawn: its label's text, a field of the source mark's, or content.
 */
function followingText(
  kit: FeatureKit,
  mark: Mark,
  where: Where,
  marks: readonly Mark[],
  drawings: ReadonlyMap<Mark, Drawings>,
  config: ChartConfig,
  zone: string,
  fields: ChartFields | undefined,
): MarkFeatures & { use(): void } {
  const spec = mark.spec as TextSpec;
  const from = spec.from as MarkAnchorSpec;
  const at = `${where.path} from`;
  const source = marks.find((m) => m.spec.id === from.mark);
  if (!source) {
    const layout = (config.marks as readonly Mark[]).some((m) => m.spec.id === from.mark);
    throw new kit.ChartError({
      code: layout ? "invalid-option" : "unknown-reference",
      path: `marks[${where.index}].from.mark`,
      mark: where.mark,
      message: layout
        ? `${at}.mark: mark "${from.mark}" draws its own layout; text follows the series of lines and areas`
        : `${at}.mark: no mark has id "${from.mark}"; give the line or area it follows id: "${from.mark}"`,
    });
  }
  const { type, panel } = source.spec;
  if (type !== "line" && type !== "area")
    throw new Error(
      `${at}.mark: mark "${from.mark}" is a ${type}; text follows the series of lines and areas`,
    );
  if (marks.indexOf(source) > marks.indexOf(mark))
    throw new Error(
      `${at}.mark: mark "${from.mark}" comes after this text; declare the text after the mark it follows`,
    );
  if (panel !== spec.panel)
    throw new Error(
      `${where.path} panel: the text follows mark "${from.mark}", drawn in ${panel === undefined ? "no panel" : `panel "${panel}"`}; draw it there too`,
    );
  checkAt(from.at, `${at}.at`);
  const edge = edgeOf(source, from.edge, at);
  const label = typeof spec.label === "string" ? { text: spec.label } : spec.label;
  checkContent(label.content, `${where.path} label.content`);
  const room = checkPlace(label.place, `${where.path} label.place`);
  const own = `marks[${where.index}].label`;
  const content: LabelContent = label.content ?? [
    label.field !== undefined
      ? { field: label.field, ...(label.format && { format: label.format }) }
      : label.text!,
  ];
  return {
    use() {},
    palette: (base) => base,
    attach() {},
    ...placing(
      kit,
      {
        source,
        index: identityIndex(config, source),
        drawings: drawings.get(source)!,
        at: from.at,
        edge,
        content: writeContent(
          kit,
          content,
          source.table,
          config.locale,
          zone,
          (i) => (label.content ? `${own}.content[${i}]` : own),
          { series: true, value: true },
          fields,
          source,
        ),
        style: label.style,
        halo: spec.halo,
        place: label.place,
        room,
        layout: label,
        path: `${where.path} label.style`,
      },
      JSON.stringify([where.mark, "text"]),
      false,
    ),
  };
}

/**
 * A band's or stack layer's edges as traced over positions [`start`,
 * `end`), in the runs `kept` where rows are left out, for labels: each
 * edge's values, over the other's.
 */
function layerTrace(
  series: Series,
  frame: TraceFrame,
  top: Series["y"],
  bottom: Series["y"] | undefined,
  start: number,
  end: number,
  kept?: TracedEdge["kept"],
): { upper?: TracedEdge; lower?: TracedEdge } {
  const at = { series, frame, start, end, kept };
  return {
    upper: { ...at, values: top, other: bottom },
    ...(bottom && { lower: { ...at, values: bottom, other: top } }),
  };
}

/** A mark's index among the chart's marks, layout marks included. */
function identityIndex(config: ChartConfig, mark: Mark): number {
  return (config.marks as readonly Mark[]).indexOf(mark);
}

/**
 * `error`, thrown compiling the features of the mark `where` names, as a
 * ChartError at the option its message starts with: "line (mark 1)
 * encode.color.field: ..." at `marks[1].encode.color.field`, "chart
 * scales.color.map..." at `scales.color.map...`. Errors made with a `code`
 * keep it.
 */
function placed(kit: FeatureKit, error: unknown, where: Where): unknown {
  if (error instanceof kit.ChartError || !(error instanceof Error)) return error;
  const { message } = error;
  // The mark's name may hold colons (an id's), so the option is read after
  // it, up to a colon or " (read by " outside quoted keys (`map["a:b"]`).
  const at = (text: string) => text.match(/^(?:"(?:[^"\\]|\\.)*"|(?! \(read by )[^:"])*/)![0];
  const own = message.startsWith(`${where.path} `);
  const location = at(own ? message.slice(where.path.length + 1) : message);
  const path = own
    ? `marks[${where.index}].${location.replaceAll(" ", ".")}`
    : location.startsWith("chart ")
      ? location.slice(6)
      : `marks[${where.index}]`;
  const code = (error as { code?: ChartErrorCode }).code ?? "invalid-option";
  return new kit.ChartError({ code, path, mark: where.mark, message }, error);
}

/** Whether `mark` colors whole pairs of value fields and series values, `pair`'s field one of its. */
function colorsPair(mark: Mark, pair: SeriesPair): boolean {
  const identity = mark.identity;
  return identity?.pairs?.color === "pair" && identity.values.includes(pair.field);
}

/** Which mark features are compiled for: its name in messages, its index among the chart's marks, and its id or index. */
export interface Where {
  readonly path: string;
  readonly index: number;
  readonly mark: string | number;
}

/**
 * Where a mark's features are compiled: its scope, its name in messages,
 * its scales, and the declared scale its series' colors follow, if any.
 */
interface At {
  readonly scope: MarkScope | undefined;
  readonly path: string;
  readonly read: ScaleOf;
  readonly scale: CategoryScale | undefined;
  readonly where: Where;
  /** Whether labels follow the mark's series (`labels`, or text `from` it). */
  readonly labeled: boolean;
}

/**
 * A palette giving series the colors of what they stand for: through the
 * scale their mark's scope declares (`scales.color`, or a scale a channel
 * names), where `color` (the mark's own) gives none, and naming the
 * identity of a series standing for a scale's value.
 */
function scaledPalette(
  base: Palette,
  scope: MarkScope | undefined,
  scale: CategoryScale | undefined,
  theme: () => Theme | undefined,
  color: (
    key: string,
    label: string | null | undefined,
    given: string | undefined,
  ) => string | undefined,
): Palette {
  return (key, label, given) => {
    const own = color(key, label, given);
    const t = theme();
    // The missing category's series is null's (`label` null), its source too.
    const name = scaledValue(scope, key, label);
    return base(
      key,
      label,
      own ?? (scale && t ? scale.output(name, t.palette, t.muted) : own),
      // A series its rows color (by another field) stands for their value, which the
      // chart keeps from the last scene; others for their name through the scale.
      scope?.scale === undefined || own === "" ? undefined : scaledIdentity(scope, key, label),
    );
  };
}

/** For a mark needing no other features: its series' colors through a declared scale. */
function scaledFeatures(
  scale: CategoryScale,
  scope: MarkScope,
): MarkFeatures & { use(theme: Theme, paint: PaintReader): void } {
  let theme: Theme | undefined;
  return {
    use(t) {
      theme = t;
    },
    palette: (base) =>
      scaledPalette(
        base,
        scope,
        scale,
        () => theme,
        (_key, _label, given) => given,
      ),
    attach: (s) => identify(s, scope, undefined),
  };
}

/**
 * What a series stands for where its mark's scope says more than the
 * core's default: a declared scale's value (its name), or the value of the
 * field a line or area is colored by (`value`, its rows' one).
 */
function identify(s: Series, scope: MarkScope | undefined, value: string | null | undefined): void {
  if (!scope) return;
  // Series named through a scale stand for their names, whatever their rows' paint.
  if (value !== undefined && !scope.named) {
    s.entry = `${scope.color}${JSON.stringify(value)}}`;
    s.entryLabel = value;
  } else if (scope.scale !== undefined)
    // The missing category's series stands for null; a pair for its part its colors follow.
    s.entry = scaledIdentity(scope, s.key, s.missing ? null : s.label);
  // Pairs keep the slots their stacks give them (`stack.groupBy`), whatever colors them.
  if (scope.named && !s.pair) s.partition = s.entry;
}

/** Whether a mark asks for options only the feature compiler draws. */
function asks(mark: Mark): boolean {
  const spec = mark.spec as unknown as Record<string, unknown>;
  return ["encode", "style", "markers", "continuity", "where"].some(
    (key) => spec[key] !== undefined,
  );
}

/**
 * The axis a line's or area's positions lie in bands along: its orient's,
 * where its position field (named, or a coordinate's) is a category, as the
 * mark orders its series' rows by band then.
 */
function bandAxis(mark: Mark): "x" | "y" | undefined {
  const orient = mark.tooltip === "y" ? "y" : "x";
  const given = (mark.spec as { x?: unknown; y?: unknown })[orient];
  const field = given === undefined ? undefined : positionField(given);
  const table = mark.table;
  return field !== undefined && table?.has(field) && table.kind(field) === "category"
    ? orient
    : undefined;
}

/**
 * Whether a line's or area's positions lie on a log scale, as the chart's
 * settings say (a scale of the chart's own they are placed on; else each
 * panel's axis it draws in, the scale's settings, the short form; log
 * scales are never inferred): where every panel it draws in has one, since
 * its runs are measured once for all of them. Shares and pixels are linear.
 */
function positionsLog(config: ChartConfig, mark: Mark): boolean {
  const spec = mark.spec as { panel?: string; axis?: string };
  const bound = mark.bound?.[mark.tooltip !== "y" ? "x" : "y"];
  if (bound && bound.kind !== "axis")
    return bound.kind === "scale" && config.scales?.[bound.scale]?.type === "log";
  const name = mark.tooltip !== "y" ? "x" : spec.axis === "right" ? "yRight" : "y";
  const chart = config.scales?.[name]?.type ?? config[name]?.type;
  const list = config.panels?.list ?? [];
  const drawn = spec.panel === "*" ? list : list.filter((p) => p.id === spec.panel);
  const types = drawn.length > 0 ? drawn.map((p) => p[name]?.type ?? chart) : [chart];
  return types.every((type) => type === "log");
}

/** A mark's spec as its looks read it: its series field the one it splits rows by, inferred included. */
function resolved<T extends { series?: string | false }>(
  mark: Mark,
): Omit<T, "series" | "encode"> & { series?: string; encode?: EncodingsSpec } {
  const { series: _, ...spec } = mark.spec as unknown as {
    series?: unknown;
    encode?: EncodingsSpec;
  };
  // Colors by a part of the series' pairs are their identities' (the chart model's), no channel's.
  const color: object | undefined = spec.encode?.color;
  if (color && "seriesPart" in color) {
    const { color: __, ...others } = spec.encode!;
    spec.encode = others;
  }
  const field = mark.identity?.field;
  return (field === undefined ? spec : { ...spec, series: field }) as never;
}

/**
 * What a line's or an area's `markers` and marker looks ask: the symbol,
 * whether any series has markers, and how far the furthest reaches past
 * its observations (its symbol's radius and half its outline).
 */
function markerLooks(spec: Pick<LineSpec, "markers" | "style">): {
  symbol: SymbolName;
  marked: boolean;
  reach: number;
} {
  const symbol: SymbolName = typeof spec.markers === "string" ? spec.markers : "circle";
  const looks = Object.values(spec.style?.by?.map ?? {}).flatMap((style) =>
    style.marker ? [style.marker] : [],
  );
  const marked = spec.markers !== false && (spec.markers !== undefined || looks.length > 0);
  let reach = 0;
  if (marked)
    for (const look of [{}, ...looks]) {
      const style = { ...spec.style?.marker, ...look };
      const outlined = style.stroke !== undefined || style.strokeWidth !== undefined;
      const r = (style.radius ?? MARKER_RADIUS) * symbolReach(style.symbol ?? symbol);
      reach = Math.max(reach, r + (outlined ? (style.strokeWidth ?? 1) / 2 : 0));
    }
  return { symbol, marked, reach };
}

/** A series' markers' look, where the mark asks for markers or its look by series gives them. */
function seriesMarker(
  spec: Pick<LineSpec, "markers" | "style">,
  paint: SeriesPaint,
  paintOf: PaintReader,
  path: string,
): MarkerStyle | undefined {
  if (!spec.markers && !paint.style?.marker) return undefined;
  const marker = { ...spec.style?.marker, ...paint.style?.marker };
  if (marker.fill !== undefined) marker.fill = paintOf(marker.fill, `${path} style.marker.fill`);
  if (marker.stroke !== undefined)
    marker.stroke = paintOf(marker.stroke, `${path} style.marker.stroke`);
  return marker;
}

/**
 * Markers at an area's observations: where the rows of `s` stand on its
 * value edge (a stack's layer at its top), as `frame` places them and
 * `mark` displaces them (dodged series), with the table row and the
 * position of each; rows `drawn` leaves out, rows a break of the x axis
 * hides, and missing values have none.
 */
function edgeMarkers(
  mark: Mark,
  s: Series,
  frame: Frame,
  drawn: ((row: number) => boolean) | undefined,
): { coords: Float32Array; rows: Float64Array; positions: Float64Array; count: number } {
  const coords = frame.floats(s.key, "markers", s.length * 2);
  const rows = frame.doubles(s.key, "marker-rows", s.length);
  const positions = frame.doubles(s.key, "marker-positions", s.length);
  const at = (axis: "x" | "y", row: number) => {
    const value = s[axis][row]!;
    const places = s.places?.[axis];
    return places && value >= 0 ? places.at(value) : value;
  };
  let count = 0;
  for (let k = 0; k < s.length; k++) {
    const source = tableRow(s, k);
    if (drawn && !drawn(source)) continue;
    const row = s.rows === undefined ? k : s.rows[k]!;
    const [vx, vy] = [at("x", row), at("y", row)];
    if (frame.x.breaks?.hides(vx)) continue;
    const [dx, dy] = mark.displace?.(s, row, frame) ?? [0, 0];
    const x = frame.x.map(vx) + dx;
    const y = frame.y.map(vy) + dy;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    coords[count * 2] = x;
    coords[count * 2 + 1] = y;
    positions[count] = k;
    rows[count++] = source;
  }
  return { coords, rows, positions, count };
}

/** Lines' looks by series, markers, and continuity. */
function lineFeatures(
  kit: FeatureKit,
  mark: Mark,
  { scope, path, read, scale, where, labeled }: At,
  zone: string,
  log: boolean,
): MarkFeatures & { use(theme: Theme, paint: PaintReader): void } {
  const spec = mark.spec as LineSpec;
  const table = mark.table!;
  const styles = new SeriesStyles(
    resolved<LineSpec>(mark),
    table,
    read,
    "stroke",
    where,
    kit,
    mark.tooltip as "x" | "y",
    () => mark.rows!(),
    bandAxis(mark),
  );
  const along = mark.tooltip as "x" | "y";
  const field = positionField(spec[along]);
  const topology =
    spec.continuity || spec.where !== undefined
      ? new Topology(kit, table, spec, { field, log }, zone, path)
      : undefined;
  topology?.check(table.kind(field), typeof spec.continuity?.maxGap === "object", path);
  const { symbol, marked, reach } = markerLooks(spec);
  let theme: Theme | undefined;
  let paintOf: PaintReader;
  return {
    ...(reach > 0 && { inset: { x: reach, y: reach }, clearDomain }),
    drawn: topology && ((row) => topology.drawn(row)),
    displayColors: styles.displayColors,
    ...(styles.hasKeys && { listKeys: () => styles.keys() }),
    use(t, p) {
      theme = t;
      paintOf = p;
      styles.use(t, p);
    },
    palette: (base) =>
      scaledPalette(
        base,
        scope,
        scale,
        () => theme,
        (key, label, given) => styles.color(sourceOf(key), given, pairOfKey(key) ?? label),
      ),
    attach(s) {
      const paint = styles.paint(s, sourceOf(s.key));
      identify(s, scope, paint.value);
      const marker = marked ? seriesMarker(spec, paint, paintOf, path) : undefined;
      // The observations the last trace kept, which markers stand at, the
      // row of each, and with runs, the run of each.
      let kept: Float32Array = new Float32Array(0);
      let keptRows: Float64Array = new Float64Array(0);
      let count = 0;
      const markerRuns: number[] = [];
      const rowsOf = new WeakMap<Geometry, ArrayLike<number>>();
      // Which observation each point traced is, where markers or
      // `continuity` ask: the rows ending the series' paths, by panel, as
      // last traced there; and the line as last traced, for labels.
      const recorder = marker || topology ? new Recorder() : undefined;
      const endsIn = new Map<string, PathEnds>();
      let traced: { upper?: TracedEdge } = {};
      // With runs: the points tracing reduced (before curves and steps), and the run of each.
      const marks = paint.runs && new RunMarks(paint.runs.looks);
      let reduced: Polyline | undefined;
      // The width the series was last drawn at, which its runs' looks are over.
      let width = spec.strokeWidth ?? 0;
      /** Look `index` of the series' runs as it draws, over the mark's `width`: its width, dash, and opacity. */
      const drawn = new Map<
        number,
        { look: Look; strokeWidth: number; dash: readonly number[] | undefined; opacity: number }
      >();
      const drawnLook = (index: number, width: number) => {
        let made = drawn.get(index);
        if (!made) {
          const look = styles.look(index, paint);
          const strokeWidth = look.strokeWidth ?? width;
          made = {
            look,
            strokeWidth,
            dash: kit.dashPattern(look.dash ?? spec.dash, strokeWidth),
            opacity: (look.opacity ?? 1) * (paint.strokeOpacity ?? 1),
          };
          drawn.set(index, made);
        }
        return made;
      };
      /** Markers in the looks of their observations' runs, a geometry per look. */
      const runMarkers = (series: Series, width: number) => {
        const byLook = new Map<number, { coords: number[]; rows: number[] }>();
        for (let i = 0; i < count; i++) {
          const look = paint.runs!.looks[markerRuns[i]!]!;
          const at = byLook.get(look) ?? byLook.set(look, { coords: [], rows: [] }).get(look)!;
          at.coords.push(kept[i * 2]!, kept[i * 2 + 1]!);
          at.rows.push(keptRows[i]!);
        }
        return [...byLook].map(([index, { coords, rows }]) => {
          // As the line's stretch there is drawn.
          const { look } = drawnLook(index, width);
          const dots = markers(
            kit,
            series.key,
            Float32Array.from(coords),
            coords.length / 2,
            marker!,
            symbol,
            look.color ?? series.color,
            look.opacity ?? 1,
          );
          const made = { ...dots, key: `${dots.key}${index}` };
          rowsOf.set(made, rows);
          return made;
        });
      };
      const features: SeriesFeatures = {
        swatch(theme) {
          const strokeWidth = paint.strokeWidth ?? spec.strokeWidth ?? theme.style.line.strokeWidth;
          const dash = paint.dash ?? spec.dash;
          const stroke: SeriesSwatch = {
            type: "line",
            stroke: s.color,
            strokeWidth,
            ...(dash !== undefined && { dash }),
            opacity: paint.opacity * (paint.strokeOpacity ?? 1),
          };
          if (!marker) return stroke;
          // The marker as markers draw it: its symbol, outlined where they are.
          const glyph = marker.symbol ?? symbol;
          const r = marker.radius ?? MARKER_RADIUS;
          const outlined = marker.stroke !== undefined || marker.strokeWidth !== undefined;
          const dot: SeriesSwatch = {
            type: "glyph",
            d: markerPath(kit, glyph, 0, 0, r),
            size: 2 * r * symbolReach(glyph),
            fill: marker.fill ?? s.color,
            opacity: paint.opacity * (marker.opacity ?? 1),
            ...(outlined && { stroke: marker.stroke ?? s.color }),
          };
          return { type: "composite", parts: [stroke, dot] };
        },
        geometry(geometry, series, frame) {
          const line = geometry as LineGeometry;
          width = line.strokeWidth;
          if (paint.runs && marks && reduced) {
            // Looks along the series: each run's stretch of line, then markers in their runs' looks.
            const width = line.strokeWidth;
            const looks = paint.runs.looks;
            const stretches = stretchesOf(reduced, line.path, marks, spec.curve);
            const out: Geometry[] = strokeStretches(
              line.path,
              stretches,
              (run) => drawnLook(looks[run]!, width),
              (i) => frame.polyline(series.key, `run${i}`),
            ).map(({ run, path, dashOffset, holes }, i) => {
              const { look, strokeWidth, dash, opacity } = drawnLook(looks[run]!, width);
              const piece: LineGeometry = {
                ...line,
                key: `${line.key}|run${i}`,
                of: line.key,
                stroke: look.color ?? series.color,
                strokeWidth,
                dash,
                ...(dash?.length && { dashOffset }),
                path,
              };
              // Translucent outermost, so a look's opacity replaces the run's (see `opaque`).
              return styles.translucent(holed(piece, holes), opacity);
            });
            if (marker && count > 0) out.push(...runMarkers(series, width));
            count = 0;
            return out;
          }
          if (paint.strokeWidth !== undefined || paint.dash !== undefined) {
            line.strokeWidth = paint.strokeWidth ?? line.strokeWidth;
            line.dash = kit.dashPattern(paint.dash ?? spec.dash, line.strokeWidth);
          }
          const out: Geometry[] = [
            styles.translucent(line, paint.opacity * (paint.strokeOpacity ?? 1)),
          ];
          if (marker && count > 0) {
            const dots = markers(
              kit,
              series.key,
              kept,
              count,
              marker,
              symbol,
              series.color,
              paint.opacity,
            );
            rowsOf.set(dots, keptRows.subarray(0, count));
            out.push(dots);
          }
          count = 0;
          return out;
        },
      };
      if (marker) features.markerRows = (markers) => rowsOf.get(markers);
      if (paint.runs)
        features.lookAt = (series) => {
          const ends = tracedEnds(s, series, paint.runs!.ends);
          return (k) => {
            const look = styles.look(paint.runs!.looks[runAt(ends, k)]!, paint);
            return {
              color: look.color ?? series.color,
              opacity: (look.opacity ?? 1) * (paint.strokeOpacity ?? 1),
              width: look.strokeWidth ?? width,
            };
          };
        };
      if (marker || topology || marks || labeled)
        features.trace = (series, y, frame, stage, out, start, end, reduce) => {
          // Which observation each point is, where markers or path ends read it.
          const sink = recorder && stage === "line" ? recorder : undefined;
          sink?.start(out, positionBuffer(frame, series.key, stage));
          let step = (a: number, b: number, _run?: number) => reduce(a, b, sink);
          if (marker && stage === "line") {
            // Crossings `where` meets are not observations: they get no markers.
            kept = frame.floats(series.key, "markers", 64);
            keptRows = frame.doubles(series.key, "marker-rows", 32);
            count = 0;
            markerRuns.length = 0;
            step = (a, b, run) => {
              const from = out.count;
              reduce(a, b, sink);
              const added = out.count - from;
              if (run !== undefined) for (let i = 0; i < added; i++) markerRuns.push(run);
              const length = (count + added) * 2;
              if (length > kept.length) {
                const grown = frame.floats(series.key, "markers", length);
                grown.set(kept.subarray(0, count * 2));
                kept = grown;
              }
              if (count + added > keptRows.length) {
                const grown = frame.doubles(series.key, "marker-rows", length);
                grown.set(keptRows.subarray(0, count));
                keptRows = grown;
              }
              for (let i = 0; i < added; i++)
                keptRows[count + i] = tableRow(series, sink!.positions[from + i]!);
              kept.set(out.coords.subarray(from * 2, out.count * 2), count * 2);
              // Lines along y are traced with x and y swapped, and swapped back after.
              if (along === "y")
                for (let i = count * 2; i < length; i += 2)
                  [kept[i], kept[i + 1]] = [kept[i + 1]!, kept[i]!];
              count = length / 2;
            };
          }
          let each: (a: number, b: number) => void = step;
          if (marks) {
            // Each run reduced apart, so its boundaries are points of the path.
            reduced = out;
            marks.reset();
            drawn.clear();
            const ends = tracedEnds(s, series, paint.runs!.ends);
            each = (a, b) => reduceRuns(out, marks, ends, series.length, a, b, step);
          }
          const runs = topology?.trace(series, y, frame, sink ?? out, start, end, each);
          if (!topology) each(start, end);
          if (labeled && stage === "line")
            traced = {
              upper: { series, values: y, other: undefined, frame, start, end, kept: runs },
            };
          if (!sink) return;
          sink.settle();
          if (topology) endsIn.set(endsKey(series, frame), pathEnds(out, sink, series));
        };
      if (labeled)
        features.takeTrace = () => {
          const taken = traced;
          traced = {};
          return taken;
        };
      if (topology) {
        features.extent = (...args) => topology.extent(...args);
        // Along y, a line leaves out rows whose values a break hides.
        features.across = (series, values, log, breaks) =>
          topology.across(series, values, log, breaks, true);
        features.drawn = (row) => topology.drawn(row);
        features.pathEnds = (series, frame) => endsOf(endsIn, series, frame);
        features.shown = (series) => topology.shown(series);
      }
      s.features = features;
    },
  };
}

/**
 * As `SeriesFeatures.pathEnds`: whether a row ends a path, as `series` was
 * last traced in `frame`'s panel (a highlight's masked copy of it apart).
 */
function endsOf(
  endsIn: ReadonlyMap<string, PathEnds>,
  series: Series,
  frame: Frame,
): ((row: number, way: 1 | -1) => boolean) | undefined {
  const ends = endsIn.get(endsKey(series, frame));
  return ends && ((row, way) => (way === 1 ? ends.last : ends.first).has(row));
}

/** Where a series' path ends are kept: by panel, and by series key, which a masked copy changes. */
function endsKey(series: Series, frame: { readonly panel?: string | undefined }): string {
  return `${frame.panel ?? ""}\u0000${series.key}`;
}

/**
 * The field a line's or area's positions read: its own, or its
 * coordinate's (marks/row-bindings.ts), whichever scale places it.
 */
function positionField(position: unknown): string {
  if (typeof position !== "object") return position as string;
  const coordinate = position as {
    field?: string;
    fraction?: { field: string };
    px?: { field: string };
  };
  return coordinate.field ?? (coordinate.fraction ?? coordinate.px)!.field;
}

/**
 * How marks write values in a format the compiler writes (a pattern, a
 * duration, a unit with prefixes): times for a time pattern, numbers
 * otherwise.
 */
function formatOf(kit: FeatureKit, zone: string): FormatWrite {
  return (format, locale, path) => formatWriter(kit, format, false, zone, locale, path);
}

/** Bars' looks by series and by row, and their labels' pattern formats. */
function barFeatures(
  kit: FeatureKit,
  mark: Mark,
  { scope, path, read, scale, where }: At,
  zone: string,
  locale: string | undefined,
  fields: ChartFields | undefined,
  shown: LabelContent | undefined,
): MarkFeatures & { use(theme: Theme, paint: PaintReader): void } {
  const spec = mark.spec as BarSpec;
  const styles = new RowStyles(
    resolved<BarSpec>(mark),
    mark.table!,
    () => mark.rows!(),
    read,
    path,
    kit.isColor,
    fields,
  );
  const format = formatOf(kit, zone);
  // A pattern refused is refused now, not when the first label is drawn.
  const labels = typeof spec.labels === "object" ? spec.labels : undefined;
  if (formed(labels?.format)) format(labels!.format!, undefined, `${path} labels.format`);
  if (labels) checkBarLayout(labels as Record<string, unknown>, `${path} labels`);
  // Labels of parts: a field at the bar's row, its series, its value; with
  // the chart's displays, a value or field label is written through them.
  const given = labels?.content ?? shown;
  const content =
    given &&
    writeContent(
      kit,
      given,
      mark.table,
      locale,
      zone,
      (i) => `marks[${where.index}].labels${labels?.content ? `.content[${i}]` : ""}`,
      { series: true, value: true },
      fields,
      mark,
    );
  let theme: Theme | undefined;
  let paintOf: PaintReader;
  return {
    labelBoxes: (paint, halo) => {
      const boxes = new LabelBoxes();
      // How far labels paint past their boxes, without a halo and with one:
      // half the box's outline, or the halo past its padding (as
      // `paintedReach` in marks/labels.ts, which this chunk does not import).
      const box = paint.background;
      const outline = box?.stroke ? (box.strokeWidth ?? 1) / 2 : 0;
      const past = (halo?.width ?? 0) / 2 - (box ? Math.min(...paint.padding) : 0);
      const reach = [outline, Math.max(0, outline, past)];
      return {
        takes(x, y, width, height, haloed) {
          const r = reach[haloed ? 1 : 0]!;
          const [x0, y0, x1, y1] = [x - r, y - r, x + width + r, y + height + r];
          if (boxes.hits(x0, y0, x1, y1)) return false;
          boxes.add(x0, y0, x1, y1);
          return true;
        },
      };
    },
    use(t, p) {
      theme = t;
      paintOf = p;
      styles.use(t, p);
    },
    palette: (base) =>
      scaledPalette(
        base,
        scope,
        styles.byRow ? undefined : scale,
        () => theme,
        (key, label, given) => styles.color(sourceOf(key), given, pairOfKey(key) ?? label),
      ),
    attach(s) {
      identify(s, scope, undefined);
      const rows = styles.rows(s, sourceOf(s.key));
      if (!rows) return;
      // A series of bars of one look shows it in legends that draw marks' looks
      // (its fill the series' own where a list ends in it).
      const look = rows.paints.length === 1 ? rows.paints[0] : undefined;
      const stroke = look?.stroke ?? (spec.stroke && paintOf(spec.stroke, `${path} stroke`));
      s.features = {
        rows,
        legends: () => styles.keys().map((key) => keyLegendWith(kit, key)),
        swatch: look
          ? () => ({
              type: "rect",
              fill: (styles.tailed ? undefined : look.fill) ?? s.color,
              ...(stroke !== undefined && { stroke }),
              fillOpacity: look.fillOpacity ?? spec.fillOpacity ?? 1,
              opacity: look.opacity ?? spec.opacity ?? 1,
            })
          : undefined,
      };
    },
    format,
    content,
    displayColors: styles.displayColors,
  };
}

/**
 * Annotations' labels in pattern formats, and of parts (`content`): a
 * field of their table's, or a rule's value at its place; and the steps of
 * rules and regions at a field's thresholds, whose labels write the step's
 * value through the field's display. Rules' labels shortened to their room
 * are as `fitted`, the chart's, has fitted them.
 */
function labelFeatures(
  kit: FeatureKit,
  mark: Mark,
  zone: string,
  path: string,
  where: Where,
  config: ChartConfig,
  fields: ChartFields | undefined,
  shown: LabelContent | undefined,
  fitted: FittedLabels,
): MarkFeatures & { use(theme: Theme, paint: PaintReader): void } {
  const { locale } = config;
  const placed = mark.thresholds && placedSteps(kit, mark, config, fields, path);
  const format = formatOf(kit, zone);
  const label = (mark.spec as { label?: unknown }).label;
  const own =
    typeof label === "object"
      ? (label as { format?: FormatSpec; content?: LabelContent; place?: TrackPlaceSpec })
      : undefined;
  // A format refused is refused now, not when the first label is drawn; Intl options are the chart's.
  if (formed(own?.format)) format(own!.format!, undefined, `${path} label.format`);
  if (own) checkContent(own.content, `${path} label.content`);
  // A rule's labels outside the plot in a room (rules refuse it on vertical rules, regions everywhere).
  const bounds = own?.place && labelRoom(own.place, `${path} label.place`);
  // With the chart's displays, a label of a field is written through its display.
  const parts = own?.content ?? shown;
  const content =
    parts &&
    writeContent(
      kit,
      parts,
      mark.table,
      locale,
      zone,
      (i) => `marks[${where.index}].label${own?.content ? `.content[${i}]` : ""}`,
      { series: false, value: mark.spec.type === "rule" || !!placed },
      fields,
      undefined,
      placed?.shown,
    );
  return {
    use() {},
    palette: (base) => base,
    attach() {},
    format,
    content,
    steps: placed?.steps,
    baseline,
    labelRoom: bounds && {
      bounds,
      fit: (text, parts, width, font, measure) =>
        fitted.fit(text, parts, width, font, measure, kit.fitText),
    },
  };
}

/**
 * The steps of a rule or region at a field's thresholds (`Mark.thresholds`)
 * as the chart's displays give them, over the tables its marks read, and
 * the field's display; refused where they give none.
 */
function placedSteps(
  kit: FeatureKit,
  mark: Mark,
  config: ChartConfig,
  fields: ChartFields | undefined,
  path: string,
) {
  const place = mark.thresholds!;
  const axis = (mark.spec as { x?: unknown }).x === undefined ? "y" : "x";
  const at = `${path} ${axis}.thresholds`;
  // Every table marks read: a network's nodes as well as its links.
  const tables = new Set(
    config.marks.flatMap((m) => {
      const { table, otherTables = [] } = m as { table?: Table; otherTables?: readonly Table[] };
      return table ? [table, ...otherTables] : otherTables;
    }),
  );
  const found = fields && kit.loaded[2]?.stepsAt(fields, place, [...tables], at);
  if (found) return found;
  const name = place.thresholds;
  throw new Error(
    `${at}: fields give ${JSON.stringify(name)} no thresholds; give ${keyPath("fields", name)}.thresholds, or ${mark.spec.type === "rule" ? "place the rule at a value" : `give ${axis}1 and ${axis}2`}`,
  );
}

/**
 * As `SeriesFeatures.pathEnds`, for a layer of a series field's stack: its
 * path stops where its edges have a gap between a row and the layer's next
 * along the stack (its own missing value, or a break or a position without
 * support, which every layer's edges have). Undefined over category bands.
 */
function stackEnds(
  series: Series,
  along: "x" | "y",
): ((row: number, way: 1 | -1) => boolean) | undefined {
  const edges = series.edges;
  if (!edges || series.places?.[along]) return undefined;
  const values = series[along];
  const { x: positions, top } = edges;
  // The layer's rows in order along the stack.
  const order = edges.positionOrder ?? series.rows;
  const count = order ? order.length : series.length;
  const rowAt = (k: number) => (order ? order[k]! : k);
  // The first of `length` places from which `before` is false.
  const search = (length: number, before: (k: number) => boolean) => {
    let lo = 0;
    let hi = length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (before(mid)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const from = (value: number) => search(positions.length, (e) => positions[e]! < value);
  // Each row's own top, which its entry holds too.
  const tops = along === "x" ? series.y : series.x;
  // The entry of the layer's `k`th row: the entries at its position hold
  // its rows there in turn, and a row with a top is at the next entry with
  // one, past breaks between them.
  const entryOf = (k: number) => {
    const value = values[rowAt(k)]!;
    let first = k;
    while (first > 0 && values[rowAt(first - 1)] === value) first--;
    let e = from(value);
    for (let j = first; ; j++, e++) {
      if (Number.isFinite(tops[rowAt(j)]!))
        while (e < positions.length && Number.isNaN(top[e]!)) e++;
      if (j === k) return e;
    }
  };
  return (row, way) => {
    const value = values[row]!;
    let k = search(count, (j) => values[rowAt(j)]! < value);
    while (k < count && rowAt(k) !== row && values[rowAt(k)] === value) k++;
    if (k >= count || rowAt(k) !== row) return false;
    const next = k + way;
    if (next < 0 || next >= count) return true;
    // Any entry without a top between the two rows' entries breaks the path.
    const end = entryOf(Math.max(k, next));
    for (let e = entryOf(Math.min(k, next)) + 1; e < end; e++)
      if (Number.isNaN(top[e]!)) return true;
    return false;
  };
}

/** Areas' looks by series, and continuity: traced, or for a series field's stack, its breaks. */
function areaFeatures(
  kit: FeatureKit,
  mark: Mark,
  { scope, path, read, scale, where, labeled }: At,
  zone: string,
  log: boolean,
): MarkFeatures & { use(theme: Theme, paint: PaintReader): void } {
  const spec = mark.spec as AreaSpec & { stack?: unknown };
  const table = mark.table!;
  const styles = new SeriesStyles(
    resolved<AreaSpec>(mark),
    table,
    read,
    "fill",
    where,
    kit,
    mark.tooltip as "x" | "y",
    () => mark.rows!(),
    bandAxis(mark),
  );
  if (
    spec.continuity &&
    spec.curve === "monotone" &&
    (spec.y1 !== undefined || spec.x1 !== undefined)
  )
    throw new Error(
      `${path} continuity: monotone bands cannot break yet; give a linear or step curve`,
    );
  const along = mark.tooltip as "x" | "y";
  const field = positionField(spec[along]);
  // A series field's stack (its series given, or its color's field, as the
  // mark resolved it) breaks its layers' edges where their runs do; stacks
  // of fields share rows, so trace their runs as single areas do, as do
  // pairs stacked by series value (each value's fields, row by row).
  const unioned =
    spec.stack &&
    spec.y1 === undefined &&
    spec.x1 === undefined &&
    mark.identity?.field !== undefined &&
    !(typeof spec.stack === "object" && spec.stack.groupBy === "series");
  const filtered = spec.where !== undefined;
  const continuity =
    spec.continuity || filtered
      ? new Topology(
          kit,
          table,
          spec,
          { field, log, series: unioned ? mark.identity!.field : undefined },
          zone,
          path,
        )
      : undefined;
  continuity?.check(table.kind(field), typeof spec.continuity?.maxGap === "object", path);
  const topology = unioned ? undefined : continuity;
  // The stack's breaks: none for a condition on the series field alone, which picks layers.
  const breaks = unioned && (spec.continuity || !continuity?.picks) ? continuity : undefined;
  const { symbol, marked, reach } = markerLooks(spec);
  let theme: Theme | undefined;
  let paintOf: PaintReader;
  return {
    ...(reach > 0 && { inset: { x: reach, y: reach }, clearDomain }),
    continuity: breaks,
    drawn: continuity && ((row) => continuity.drawn(row)),
    layer: unioned && filtered ? (rows, x) => continuity!.layer(rows, x) : undefined,
    kept: spec.stack && !unioned && filtered ? (s) => continuity!.kept(s) : undefined,
    displayColors: styles.displayColors,
    ...(styles.hasKeys && { listKeys: () => styles.keys() }),
    use(t, p) {
      theme = t;
      paintOf = p;
      styles.use(t, p);
    },
    palette: (base) =>
      scaledPalette(
        base,
        scope,
        scale,
        () => theme,
        (key, label, given) => styles.color(sourceOf(key), given, pairOfKey(key) ?? label),
      ),
    attach(s) {
      const paint = styles.paint(s, sourceOf(s.key));
      const marker = marked ? seriesMarker(spec, paint, paintOf, path) : undefined;
      const rowsOf = new WeakMap<Geometry, ArrayLike<number>>();
      // A stack's layers share edges, which looks along a layer would have to follow too.
      if (paint.runs && spec.stack)
        throw new kit.ChartError({
          code: "unsupported",
          path: `marks[${where.index}].encode`,
          mark: where.mark,
          message: `${path} encode: the look of series "${s.label}" changes along it, and stacked areas take one look per layer; keep each layer's look, or drop the stack`,
        });
      identify(s, scope, paint.value);
      const banded = spec.y1 !== undefined || spec.x1 !== undefined;
      // With runs: each edge's points as tracing reduced them (before steps), and the run of each.
      const runs = paint.runs;
      const marks = runs && { upper: new RunMarks(runs.looks), lower: new RunMarks(runs.looks) };
      let reduced: { upper: Polyline | undefined; lower: Polyline | undefined } = {
        upper: undefined,
        lower: undefined,
      };
      // With runs: the area as last drawn, whose outline its runs' looks follow.
      let drawn: AreaGeometry | undefined;
      const features: SeriesFeatures = {
        // As areas fill by default (see the guide compiler's samples): stacks nearly opaque.
        swatch: () => ({
          type: "rect",
          fill: s.color,
          opacity:
            (paint.fillOpacity ?? spec.fillOpacity ?? (spec.stack ? 0.85 : banded ? 0.2 : 0.25)) *
            paint.opacity,
        }),
        geometry(geometry, series, frame) {
          const area = geometry as AreaGeometry;
          const out: Geometry[] = runs && marks ? [] : [area];
          if (runs && marks) {
            drawn = area;
            out.push(...runAreas(styles, area, series, frame, paint, marks, reduced, spec, banded));
          } else {
            // A stack's layer whose rows all take one look keeps the series' color
            // for its legend; an outline in the series' color follows the look.
            if (paint.color !== undefined) {
              if (area.stroke && spec.stroke === undefined) area.stroke = paint.color;
              area.fill = paint.color;
            }
            if (paint.stroke !== undefined) area.stroke = paint.stroke;
            if (paint.strokeWidth !== undefined) area.strokeWidth = paint.strokeWidth;
            if (paint.fillOpacity !== undefined) area.fillOpacity = paint.fillOpacity;
            // Opacity is the fill's and the outline's: canvases draw areas at their own alphas.
            area.fillOpacity *= paint.opacity;
            if (paint.opacity !== 1 || paint.strokeOpacity !== undefined)
              area.strokeOpacity = (paint.strokeOpacity ?? 1) * paint.opacity;
          }
          if (marker) {
            const drawnRow = continuity && ((row: number) => continuity.drawn(row));
            const found = edgeMarkers(mark, series, frame, drawnRow);
            const { coords, rows, count } = found;
            if (runs && count > 0) {
              // Each marker in the look of its observation's run, a geometry per look.
              const ends = tracedEnds(s, series, runs.ends);
              const byLook = new Map<number, { at: number[]; rows: number[] }>();
              for (let i = 0; i < count; i++) {
                const index = runs.looks[runAt(ends, found.positions[i]!)]!;
                const group =
                  byLook.get(index) ?? byLook.set(index, { at: [], rows: [] }).get(index)!;
                group.at.push(coords[i * 2]!, coords[i * 2 + 1]!);
                group.rows.push(rows[i]!);
              }
              for (const [index, group] of byLook) {
                const look = styles.look(index, paint);
                const dots = markers(
                  kit,
                  series.key,
                  Float32Array.from(group.at),
                  group.rows.length,
                  marker,
                  symbol,
                  look.color ?? series.color,
                  look.opacity ?? 1,
                );
                const made = { ...dots, key: `${dots.key}${index}` };
                rowsOf.set(made, group.rows);
                out.push(made);
              }
            } else if (count > 0) {
              const dots = markers(
                kit,
                series.key,
                coords,
                count,
                marker,
                symbol,
                paint.color ?? series.color,
                paint.opacity,
              );
              rowsOf.set(dots, rows.subarray(0, count));
              out.push(dots);
            }
          }
          return out;
        },
      };
      if (marker) features.markerRows = (markers) => rowsOf.get(markers);
      // A layer of a series field's stack stops where the stack's edges break.
      if (breaks) features.pathEnds = (series) => stackEnds(series, along);
      if (runs)
        features.lookAt = (series) => {
          const ends = tracedEnds(s, series, runs.ends);
          const looks = drawn && areaLooks(styles, drawn, series, paint, spec.stroke);
          return (k) => {
            const run = runAt(ends, k);
            return {
              color: looks?.strokeOf(run) ?? looks?.fill(run) ?? series.color,
              opacity: (paint.strokeOpacity ?? 1) * (looks?.opacity(run) ?? 1),
              width: looks?.width(run) ?? 0,
            };
          };
        };
      if (topology || marks || labeled) {
        // Which observation each point traced is, where `continuity` asks:
        // the rows ending the series' paths, by panel, as last traced there
        // (its upper edge's: both edges' runs end alike); and its edges as
        // last traced, for labels.
        const recorder = topology ? new Recorder() : undefined;
        const endsIn = new Map<string, PathEnds>();
        let traced: { upper?: TracedEdge; lower?: TracedEdge } = {};
        features.trace = (series, y, frame, stage, out, start, end, reduce) => {
          recorder?.start(out, positionBuffer(frame, series.key, stage));
          const step = (a: number, b: number) => reduce(a, b, recorder);
          let each = step;
          if (marks) {
            reduced = { upper: out, lower: undefined };
            marks.upper.reset();
            const ends = tracedEnds(s, series, runs!.ends);
            each = (a, b) => reduceRuns(out, marks.upper, ends, series.length, a, b, step);
          }
          const kept = topology?.trace(series, y, frame, recorder ?? out, start, end, each);
          if (!topology) each(start, end);
          if (labeled)
            traced = { upper: { series, values: y, other: undefined, frame, start, end, kept } };
          if (!recorder) return;
          recorder.settle();
          if (topology) endsIn.set(endsKey(series, frame), pathEnds(out, recorder, series));
        };
        features.band = (series, top, bottom, frame, upper, lower, start, end, reduce, indexes) => {
          traced = {};
          recorder?.start(upper, positionBuffer(frame, series.key, "upper"));
          // The upper edge written through the recorder, where there is one.
          const [up, down]: [PointSink, PointSink] = [recorder ?? upper, lower];
          let each: (edge: Series["y"], a: number, b: number, out: PointSink) => void = reduce;
          if (marks) {
            reduced = { upper, lower };
            marks.upper.reset();
            marks.lower.reset();
            const ends = tracedEnds(s, series, runs!.ends);
            each = (edge, a, b, out) =>
              reduceRuns(
                out === up ? upper : lower,
                out === up ? marks.upper : marks.lower,
                ends,
                series.length,
                a,
                b,
                (from, to) => reduce(edge, from, to, out),
              );
          }
          let kept: TracedEdge["kept"];
          if (topology)
            kept = topology.band(series, top, bottom, frame, up, down, start, end, each);
          else if (
            !marks &&
            indexes &&
            indexedBand(series, top, bottom, frame, start, end, indexes)
          ) {
            reduce(top, start, end, up, indexes.top);
            reduce(bottom, start, end, down, indexes.bottom);
          } else bandRuns(series, top, bottom, frame, up, down, start, end, each);
          // A stack's layer drawn through its edges (no series of the mark's)
          // runs through the stack's positions, which name none of its rows.
          if (!series.features) return;
          if (labeled) traced = layerTrace(series, frame, top, bottom, start, end, kept);
          if (!recorder) return;
          recorder.settle();
          if (topology) endsIn.set(endsKey(series, frame), pathEnds(upper, recorder, series));
        };
        if (topology) features.pathEnds = (series, frame) => endsOf(endsIn, series, frame);
        if (labeled) {
          features.takeTrace = () => {
            const taken = traced;
            traced = {};
            return taken;
          };
          // Layers curved together are traced together, without `band`.
          features.curved = (series, frame, [start, end]) => {
            traced = layerTrace(series, frame, series.y, series.y0, start, end);
          };
        }
      }
      if (marks)
        features.runs = {
          ends: (series) => tracedEnds(s, series, runs!.ends),
          kept(series, positions) {
            // Layers curved together keep the points of both edges at the same positions.
            const ends = tracedEnds(s, series, runs!.ends);
            marksAt(marks.upper, positions, ends);
            marksAt(marks.lower, positions, ends);
            reduced = { upper: undefined, lower: undefined };
          },
        };
      if (topology) {
        features.extent = (...args) => topology.extent(...args);
        // Along y, an area leaves out rows whose values a break hides; a band keeps them at its seam.
        features.across = (series, values, log, breaks) =>
          topology.across(
            series,
            values,
            log,
            breaks,
            spec.y1 === undefined && spec.x1 === undefined,
          );
        features.drawn = (row) => topology.drawn(row);
        features.shown = (series) => topology.shown(series);
      }
      s.features = features;
    },
  };
}

/**
 * An area whose looks change along its series, drawn in its runs'
 * stretches (run-paths.ts): each run's fill, then each run's outline over
 * them, as an area draws its outline over its fill.
 */
function runAreas(
  styles: SeriesStyles,
  area: AreaGeometry,
  series: Series,
  frame: Frame,
  paint: SeriesPaint,
  marks: { upper: RunMarks; lower: RunMarks },
  reduced: { upper: Polyline | undefined; lower: Polyline | undefined },
  { curve, stroke }: AreaSpec,
  banded: boolean,
): Geometry[] {
  const upper = stretchesOf(reduced.upper ?? area.upper, area.upper, marks.upper, curve);
  // A band's lower edge; an area along y closes at its baseline through one of its own.
  const lower =
    banded && area.lower
      ? stretchesOf(reduced.lower ?? area.lower, area.lower, marks.lower, curve)
      : undefined;
  const { fill, opacity, strokeOf, width } = areaLooks(styles, area, series, paint, stroke);
  const out: Geometry[] = fillPieces(area, upper, lower, (i, edge) =>
    frame.polyline(series.key, `run${i}-${edge}`),
  ).map(({ area: piece, run }) => ({
    ...piece,
    fill: fill(run),
    fillOpacity: (paint.fillOpacity ?? area.fillOpacity) * opacity(run),
  }));
  // Outlines where the area has one, and dots for observations standing
  // alone: areas of no fill, so they end as the area's outline does.
  // Each run's own width decides, which the series' style may give where the area's is 0.
  const outlined = keptStretches(
    upper,
    (st) => width(st.run) > 0 && (st.from === st.to || strokeOf(st.run) !== null),
  );
  if (outlined.length > 0) {
    strokeStretches(
      area.upper,
      outlined,
      (run) => ({ strokeWidth: width(run), dash: undefined }),
      (i) => frame.polyline(series.key, `run${i}-outline`),
    ).forEach(({ run, path, holes }, i) => {
      const piece: AreaGeometry = {
        ...area,
        key: `${area.key}|outline${i}`,
        of: area.key,
        fill: fill(run),
        fillOpacity: 0,
        upper: path,
        lower: null,
        stroke: strokeOf(run),
        strokeWidth: width(run),
        strokeOpacity: (paint.strokeOpacity ?? 1) * opacity(run),
        curve: undefined,
      };
      out.push(holed(piece, holes));
    });
  }
  return out;
}

/**
 * The looks of the runs of an area's series (`area` as the mark draws it,
 * `stroke` its option): each run's look, fill, opacity, and outline, which
 * also paints dots of observations standing alone (null for none).
 */
function areaLooks(
  styles: SeriesStyles,
  area: AreaGeometry,
  series: Series,
  paint: SeriesPaint,
  stroke: string | undefined,
) {
  const { runs } = paint;
  const looks = new Map<number, Look>();
  const lookOf = (run: number) => {
    const index = runs!.looks[run]!;
    const look = looks.get(index) ?? styles.look(index, paint);
    looks.set(index, look);
    return look;
  };
  const fill = (run: number) => lookOf(run).color ?? series.color;
  // An outline the option colors whole; else each run's in its own color.
  // What the series has whatever its rows is in each look already.
  const whole = stroke === undefined ? undefined : area.stroke;
  return {
    lookOf,
    fill,
    opacity: (run: number) => lookOf(run).opacity ?? 1,
    width: (run: number) => lookOf(run).strokeWidth ?? area.strokeWidth,
    strokeOf: (run: number) =>
      lookOf(run).stroke ?? (area.stroke === null ? null : (whole ?? fill(run))),
  };
}

/**
 * The channels a custom mark's `draw` reads per row (and a segment's,
 * which the custom mark's core draws), and the colors they give its series.
 */
function customFeatures(
  kit: FeatureKit,
  mark: Mark,
  { scope, path, read, scale }: At,
): MarkFeatures & { use(theme: Theme, paint: PaintReader): void } {
  // What its draw reads: a custom mark's `encode`, a segment's widths, color, and opacity.
  const { channels: given } = mark as Mark & { channels: readonly DrawChannel[] };
  const { type } = mark.spec;
  const channels = encodedChannels(
    kit,
    given,
    mark.table!,
    mark.identity?.field,
    read,
    path,
    type === "custom" ? "draw" : `the ${type}`,
  );
  let theme: Theme | undefined;
  return {
    use(t, p) {
      theme = t;
      channels.use(t, p);
    },
    palette: (base) =>
      scaledPalette(
        base,
        scope,
        scale,
        () => theme,
        // An encoded color of the series' wins over a segment's color for every series.
        (key, label, given) => channels.seriesColor(sourceOf(key), label) ?? given,
      ),
    attach: (s) => identify(s, scope, undefined),
    encoded: channels.encoded,
    copyEncoded: channels.copyEncoded,
    ...(mark.rows && channels.hasKeys && { listKeys: () => channels.keys(mark.rows!()) }),
    displayColors: channels.displayColors,
  };
}

/** Points' looks by their channels (points.ts), which every series of the mark shares. */
function pointFeatures(
  kit: FeatureKit,
  mark: Mark,
  { scope, path, read, scale }: At,
  fields: ChartFields | undefined,
): MarkFeatures & { use(theme: Theme, paint: PaintReader): void } {
  const channels = (mark as Mark & { channels: PointChannels }).channels;
  const styles = new PointStyles(
    kit,
    channels,
    mark.table!,
    () => mark.rows!(),
    read,
    path,
    mark.identity?.field,
    fields,
  );
  let theme: Theme | undefined;
  return {
    use(t, p) {
      theme = t;
      styles.use(t, p);
    },
    // Sizes and shapes the channels give reach as far as the largest.
    get inset() {
      if (!channels.size && !channels.symbol) return undefined;
      const reach = styles.inset();
      return { x: reach, y: reach };
    },
    palette: (base) =>
      scaledPalette(
        base,
        scope,
        scale,
        () => theme,
        (key, label, given) => given ?? styles.seriesColor(sourceOf(key), label),
      ),
    attach(s) {
      identify(s, scope, undefined);
      s.features = { points: styles.looks() };
      styles.attach(s);
    },
    displayColors: styles.displayColors,
  };
}

/**
 * Checks how bars' labels (`labels`, named `at` in messages) keep apart:
 * left out where they would cover another of the mark's ("hide"), or not;
 * they take no group and draw no leaders, staying at their bars.
 */
function checkBarLayout(labels: Record<string, unknown>, at: string): void {
  if (labels.overlapGroup !== undefined)
    throw new Error(
      `${at}.overlapGroup: bar labels keep apart within their mark; drop overlapGroup`,
    );
  if (labels.leader !== undefined)
    throw new Error(`${at}.leader: bar labels stay at their bars and draw none; drop leader`);
  if (labels.priority !== undefined)
    throw new Error(
      `${at}.priority: bar labels that would cover an earlier one are left out, the later in series and row order; drop priority`,
    );
  const { overlap } = labels;
  if (overlap !== undefined && overlap !== "show" && overlap !== "hide")
    throw new Error(
      overlap === "move"
        ? `${at}.overlap: bar labels fit at their bar or are left out; use "show" or "hide"`
        : `${at}.overlap: expected "show" or "hide"; received ${JSON.stringify(overlap)}`,
    );
}

/** Whether a region's outlines draw: of a width above 0, on a side at least (all by default). */
function outlines({
  strokeWidth = 1,
  strokeSides,
}: {
  strokeWidth?: number;
  strokeSides?: readonly string[];
}) {
  return strokeWidth > 0 && strokeSides?.length !== 0;
}

/** A region painted per row whose legend lists it by its label field (see `rowPainted`). */
interface PaintedRows {
  readonly table: Table;
  readonly field: string;
  readonly looks: () => RowLooks | undefined;
  /** Whether its outlines draw (see `outlines`). */
  readonly outlined: boolean;
}

/**
 * A region's legend entries (their keys name the label's value,
 * marks/hidden.ts `rowKey`) in the paint of the first row holding each:
 * its fill as the entry's color, its opacity over the swatch's, and its
 * outline, which makes the swatch an outlined box (1 pixel wide, as
 * legends' outlines are).
 */
function rowPainted(
  entries: LegendEntry[],
  { table, field, looks: of, outlined }: PaintedRows,
): LegendEntry[] {
  const looks = of();
  if (!looks) return entries;
  // The first row holding each value, null a missing one's ("null" names a missing number too).
  const first = new Map<string | null, number>();
  for (let row = table.length - 1; row >= 0; row--) {
    const value = table.value(field as never, row);
    first.set(value === null ? null : String(value), row);
  }
  const numeric = table.kind(field as never) !== "category";
  return entries.map((entry) => {
    const { equals } = JSON.parse(entry.key) as { equals?: string | null };
    const row =
      equals === undefined ? undefined : first.get(numeric && equals === "null" ? null : equals);
    if (row === undefined) return entry;
    const look = looks.paints[looks.of(row)]!;
    const color = look.fill ?? entry.color;
    const stroke = outlined ? look.stroke : undefined;
    const items = entry.sample?.items.map((item): GuideItem => {
      if (item.type === "rect" && stroke !== undefined) {
        // The box's fill at the swatch's opacity, under the row's own.
        const [w, h] = [item.width, item.height];
        return {
          type: "shape",
          d: `M${-w / 2},${-h / 2}h${w}v${h}h${-w}z`,
          at: [item.x + w / 2, item.y + h / 2],
          fill: color,
          stroke,
          ...(item.opacity !== undefined && { fillOpacity: item.opacity }),
          ...(look.opacity !== undefined && { opacity: look.opacity }),
        };
      }
      if (item.type !== "rect" && item.type !== "shape") return item;
      return {
        ...item,
        fill: color,
        ...(item.type === "shape" && stroke !== undefined && { stroke }),
        ...(look.opacity !== undefined && { opacity: (item.opacity ?? 1) * look.opacity }),
      };
    });
    return { ...entry, color, ...(items && { sample: { ...entry.sample!, items } }) };
  });
}
