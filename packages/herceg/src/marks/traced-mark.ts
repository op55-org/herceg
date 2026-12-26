import type { AreaSpec, LineSpec } from "../spec/spec.ts";
import { dodgeGroup, STILL } from "./dodge.ts";
import {
  type BandContext,
  type Bands,
  categoryBands,
  categoryIndices,
  type Dodging,
  type Frame,
  type Mark,
  valueKind,
} from "./mark.ts";
import type { Roles } from "./orient.ts";
import { offAxis, type RowBindings } from "./row-bindings.ts";
import { RowsMark } from "./rows-mark.ts";
import type { Series } from "./series.ts";

/**
 * What lines and areas share: the positions they run along, on x or y,
 * their series dodged within the bands of categories, and the labels
 * following them.
 */
export abstract class TracedMark<Spec extends LineSpec | AreaSpec> extends RowsMark<Spec> {
  protected abstract readonly roles: Roles;
  abstract readonly dodging: Dodging | undefined;
  abstract readonly bound: RowBindings | undefined;

  get along(): "x" | "y" {
    return this.roles.orient;
  }

  get tooltip(): "x" | "y" {
    return this.roles.orient;
  }

  channelKind(axis: "x" | "y") {
    if (offAxis(this.bound, axis)) return undefined;
    const { orient, position, values } = this.roles;
    return axis === orient ? this.table.kind(position) : valueKind(this.table, values);
  }

  bands(axis: "x" | "y", context: BandContext) {
    const { orient, position, banded } = this.roles;
    return banded && axis === orient ? categoryBands(this.rows(), position, context) : undefined;
  }

  /** The positions of the table's rows: a category's, each row's band index on the chart's axis. */
  protected positions(bands: Bands, context: BandContext | undefined) {
    const { orient, position, banded } = this.roles;
    return banded
      ? categoryIndices(this.rows(), position, orient, bands[orient]?.keys ?? [], context)
      : this.table.numbers(position as never);
  }

  /** Whether the rows of a series are in the order of their positions; over categories, bands order them. */
  protected inOrder(s: Series): boolean {
    const { orient, banded } = this.roles;
    return banded || (orient === "x" ? s.sorted : (s.ySorted ?? false));
  }

  /** How `dodge` places its series, `apart` where there may be several, in the bands of a category position. */
  protected dodgingOf(apart: boolean): Dodging | undefined {
    const { type, dodge }: LineSpec | AreaSpec = this.spec;
    const { orient, banded } = this.roles;
    const group = dodgeGroup(dodge, type);
    if (!dodge) return undefined;
    if (!banded)
      throw new Error(
        `${type} dodge: places series side by side in the bands of a category ${orient}; give a category field as ${orient}, or drop dodge`,
      );
    if (!apart && group === undefined)
      throw new Error(`${type} dodge: places series side by side; give a series field`);
    // Its slots are the feature compiler's to read (band-slots.ts).
    return { along: orient, owner: false, group, apart, lazy: true };
  }

  /** How far a dodged series stands from its bands' centers, in pixels (parts in their wholes' slots). */
  protected shift(this: this & Mark, s: Series, frame: Frame): number {
    return (this.dodging && frame.features?.share(this, s, frame).center) || 0;
  }

  /** Where a dodged series' points are drawn, from their bands' centers. */
  displace(this: this & Mark, s: Series, _row: number, frame: Frame): readonly [number, number] {
    if (!this.dodging) return STILL;
    const shift = this.shift(s, frame);
    return this.roles.orient === "x" ? [shift, 0] : [0, shift];
  }

  /** Dodged series stand within their bands: at most half a band off along x. */
  maxDisplacement(_s: Series, frame: Frame): number {
    return this.dodging && this.roles.orient === "x" ? Math.abs(frame.x.bandwidth ?? 0) / 2 : 0;
  }

  /**
   * Labels following its series (`labels`) are placed as drawn
   * (marks/features/labels.ts), and keep what they take then, but for a
   * fixed `room`, which they keep from their options before anything is drawn.
   */
  get roomPlaced(): boolean {
    const { labels }: LineSpec | AreaSpec = this.spec;
    return labels !== undefined && typeof labels.place?.room !== "number";
  }

  room(
    this: this & Mark,
    ...[, , , features]: Parameters<NonNullable<Mark["room"]>>
  ): [number, number] {
    return features?.of(this)?.room?.() ?? [0, 0];
  }
}
