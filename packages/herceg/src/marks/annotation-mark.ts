import type { Table } from "../data/table.ts";
import type { Formatter } from "../format/format.ts";
import { placePanel } from "../layout/placer.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { AnnotationPosition, Frozen, RegionSpec, RuleSpec, TextSpec } from "../spec/spec.ts";
import type { AnnotationData, Items } from "./annotation.ts";
import { frozen, type MARK, type Mark, type MarkKey, type RowParts } from "./mark.ts";

type Places = readonly (Frozen<AnnotationPosition> | undefined)[];

/** What rules, regions, and texts share: their places on the axes, and what axes and legends read of them. */
export abstract class AnnotationMark<Spec extends RuleSpec | RegionSpec | TextSpec> {
  declare readonly [MARK]: true;
  readonly spec: Frozen<Spec>;
  readonly tooltip = "x";
  readonly domainFallback: boolean;
  readonly placer = placePanel;
  protected abstract readonly data: AnnotationData;
  /** Its items in a chart of compiled features: at thresholds, those of the chart's steps. */
  protected readonly items: (features: CompiledFeatures | undefined) => Items = () => ({
    data: this.data,
  });

  constructor(input: Spec) {
    // A copy, which marks read: the caller may change what it passed.
    this.spec = frozen(input);
    this.domainFallback = input.contributeDomain !== true;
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
