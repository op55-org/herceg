import type { Table } from "../data/table.ts";
import type { Formatter } from "../format/format.ts";
import { constantTime, type TimeZone } from "../format/zone.ts";
import { placePanel } from "../layout/placer.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { AnnotationPosition, Frozen, RegionSpec, RuleSpec, TextSpec } from "../spec/spec.ts";
import { type AnnotationData, atThresholds, type Items } from "./annotation.ts";
import {
  frozen,
  type MARK,
  type Mark,
  type MarkKey,
  type RowParts,
  type TimedAxes,
  type TimedChart,
} from "./mark.ts";
import { scaleOfAxis } from "./value-axis.ts";

type Places = readonly (Frozen<AnnotationPosition> | undefined)[];

/** The type a chart's or a panel's settings give the scale named `scale`. */
function typeOn(axes: TimedAxes, scale: string): string | undefined {
  const { yAxes, scales } = axes;
  const named = Array.isArray(yAxes)
    ? yAxes.find(({ name }) => name === scale)
    : (yAxes as TimedAxes["scales"])?.[scale];
  // By name first: an axis or scale may be named as another option of the chart is.
  return named?.type ?? scales?.[scale]?.type ?? axes[scale as "x"]?.type;
}

/** What rules, regions, and texts share: their places on the axes, and what axes and legends read of them. */
export abstract class AnnotationMark<Spec extends RuleSpec | RegionSpec | TextSpec> {
  declare readonly [MARK]: true;
  readonly spec: Frozen<Spec>;
  readonly tooltip = "x";
  readonly domainFallback: boolean;
  readonly placer = placePanel;
  protected abstract readonly data: AnnotationData;
  /** The mark on a clock (`onClock`), kept: a drag knows its rule by it. */
  #placed: { readonly key: string; readonly mark: Mark } | undefined;
  /** Its items in a chart of compiled features: at thresholds, those of the chart's steps. */
  protected readonly items: (features: CompiledFeatures | undefined) => Items = () => ({
    data: this.data,
  });

  constructor(input: Spec) {
    // A copy, which marks read: the caller may change what it passed.
    this.spec = frozen(input);
    this.domainFallback = input.contributeDomain !== true;
  }

  onClock(zone: TimeZone, chart: TimedChart): Mark | undefined {
    // In every panel, or in one.
    const panel = this.spec.panel === "*" ? undefined : this.spec.panel;
    const panels = chart.panels?.list.filter(({ id }) => !panel || id === panel);
    // A scale is of times where its own settings, or the marks placed on it
    // beside this one, make it one: those of its panel, or where they are of
    // numbers alone, of the panels that may share it.
    const timed = (axis: "x" | "y", scale: string) => {
      const telling = (panel?: string) =>
        (chart.marks as readonly Mark[])
          .filter(
            ({ spec }) =>
              (!panel || !spec.panel || spec.panel === "*" || spec.panel === panel) &&
              scale === (axis === "x" ? "x" : scaleOfAxis(spec.axis)),
          )
          .map((mark) => mark.channelKind?.(axis))
          .filter((kind) => kind === "category" || kind === "time");
      const own = telling(panel);
      const kinds = own.length ? own : telling();
      const type = typeOn(chart, scale);
      const types = panels?.length ? panels.map((own) => typeOn(own, scale) ?? type) : [type];
      return !kinds.includes("category") && (kinds.includes("time") || types.includes("time"));
    };
    const spec: Record<string, unknown> = { ...this.spec };
    let key = zone;
    const read = (place: unknown, axis: "x" | "y") => {
      const { data, scale } = (place ?? {}) as { data?: unknown; scale?: string };
      const on = scale ?? (axis === "x" ? "x" : scaleOfAxis(this.spec.axis));
      if (typeof data !== "string" || !timed(axis, on)) return place;
      const time = constantTime(data, zone);
      if (Number.isNaN(time)) return place;
      key += ` ${axis}`;
      return { ...(place as object), data: time };
    };
    const { x, y, at, span } = spec as {
      x?: unknown;
      y?: unknown;
      at?: { x: unknown; y: unknown };
      span?: readonly unknown[];
    };
    const across = x === undefined ? "x" : "y";
    for (const name of Object.keys(spec))
      if (/^[xy][12]?$/.test(name)) spec[name] = read(spec[name], name[0] as "x" | "y");
    if (at) spec.at = { ...at, x: read(at.x, "x"), y: read(at.y, "y") };
    if (span) spec.span = span.map((end) => read(end, across));
    if (key === zone) return undefined;
    if (this.#placed?.key !== key) {
      // A place at thresholds as it was given, with the table it names.
      const { thresholds } = this as { thresholds?: unknown };
      if (atThresholds(x)) spec.x = thresholds;
      if (atThresholds(y)) spec.y = thresholds;
      const Made = this.constructor as new (spec: unknown, table?: Table) => Mark;
      this.#placed = { key, mark: new Made(spec, this.table) };
    }
    return this.#placed.mark;
  }

  /** Its places along an axis. */
  protected abstract places(axis: "x" | "y"): Places;

  get table(): Table | undefined {
    return this.data.table;
  }

  get labelLayout(): Mark["labelLayout"] {
    return this.data.label ? this.data.layout : undefined;
  }

  get scaled(): boolean {
    return this.data.scaled;
  }

  get follows(): readonly string[] | undefined {
    return this.data.follows;
  }

  channelKind(axis: "x" | "y") {
    for (const place of this.places(axis)) {
      const kind = this.data.kind(place);
      if (kind !== undefined) return kind;
    }
    return undefined;
  }

  series() {
    return [];
  }

  labelEntries(
    key: MarkKey,
    locale: string | undefined,
    rows?: RowParts,
    pattern?: (format: object, locale: string | undefined, path: string) => Formatter,
  ) {
    return this.data.entries(key, locale, rows, this.data.writer(locale, pattern));
  }

  xExtent(
    _series: unknown,
    log: boolean,
    _breaks?: unknown,
    rows?: RowParts,
    features?: CompiledFeatures,
  ) {
    return this.items(features).data.extent(this.places("x"), log, undefined, rows);
  }

  yExtent(
    _series: unknown,
    _x0: number,
    _x1: number,
    log: boolean,
    _breaks?: unknown,
    rows?: RowParts,
    features?: CompiledFeatures,
  ) {
    return this.items(features).data.extent(this.places("y"), log, undefined, rows);
  }

  scaleExtent(
    name: string,
    axis: "x" | "y",
    log: boolean,
    rows?: RowParts,
    features?: CompiledFeatures,
  ) {
    return this.items(features).data.extent(this.places(axis), log, undefined, rows, name);
  }
}
