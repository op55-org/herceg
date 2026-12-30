import type { Table } from "../data/table.ts";
import {
  frozen,
  type LegendScale,
  type MARK,
  type Mark,
  type MarkIdentity,
  type MarkSources,
} from "./mark.ts";

/**
 * The mark of fields `absent` from its table (data/origin.ts), as a query
 * of no rows makes it: nothing tells what they hold, so it takes no part in the axes, whose types and
 * categories the other marks and the chart's options say, has no series,
 * and draws nothing. Options and guides that name it hold as they will
 * once there are rows.
 */
export class BlankMark<Spec extends MarkIdentity> implements Mark {
  declare readonly [MARK]: true;
  readonly blank = true;
  readonly spec: Mark["spec"];
  readonly table: Table;
  /** For annotations and custom marks, which are no marks of data (see `ChartModel.empty`). */
  readonly describe?: () => undefined;
  readonly tooltip = "x";
  /** Beside a pie, a decoration as well as any. */
  readonly follows = [];
  readonly identity: MarkSources = { values: [] };
  readonly legendScales: readonly LegendScale[] = ["series", "ramp", "key", "size", "symbol"];

  constructor(spec: Spec, table: Table) {
    this.spec = frozen(spec as MarkIdentity);
    this.table = table;
    if (["text", "rule", "region", "custom"].includes(spec.type)) this.describe = () => undefined;
  }

  channelKind() {
    return undefined;
  }
  series() {
    return [];
  }
  xExtent() {
    return undefined;
  }
  yExtent() {
    return undefined;
  }
  geometry() {
    return [];
  }
  /** Of custom marks, whose drawing here is nothing to draw again. */
  redraw() {}
}
