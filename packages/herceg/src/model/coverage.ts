// Coverage: how much of each target's contributors (data/contributors.ts)
// a store's channel holds, the selected and all of them, and for a count or
// sum of the source's field, what the selected ones measure. It follows the
// channel's membership (memberships.ts) by its changes: rows that left and
// joined, appended and dropped, and values edited in place change the
// counts of the targets they feed, and nothing else is read. A new relation
// revision or target layout, or a membership that cannot say what changed,
// counts every incidence again once.
//
// A row that left is taken from the target it was counted in. One still in
// the table is found there again (its target changes only with the
// relation's revision); one dropped is found in what its producer
// remembered as it dropped it (groups and totals, which follow drops). A
// relation that is no partition, or whose producers cannot say, counts
// again after a drop.

import { addCompensated } from "../data/compensated.ts";
import type { Measure, MeasureOp, Removed } from "../data/contributor-records.ts";
import type { ContributorRelation } from "../data/contributors.ts";
import { quantile } from "../data/quantile.ts";
import { dropsRows } from "../data/removal-log.ts";
import type { SelectionStore } from "../data/selection.ts";
import type { Schema } from "../data/table.ts";
import type {
  MembershipChanges,
  MembershipCursor,
  MembershipHistory,
} from "./membership-changes.ts";
import { membershipHistories } from "./membership-history.ts";
import { type Membership, membershipOf } from "./memberships.ts";

export type CoverageState = "none" | "partial" | "all";

/** What a channel holds of one target's contributors, and of its measure where it has one. */
export interface TargetCoverage {
  readonly selected: number;
  readonly total: number;
  /** No contributors is "none". */
  readonly state: CoverageState;
  /** For a count or sum (`Measure`): what the selected contributors measure, and what all do. */
  readonly measure?: { readonly field: string; readonly selected: number; readonly total: number };
}

/** Work coverage did, for tests and benchmarks: incidences read, and counts from scratch. */
export const coverageWork = { incidences: 0, rebuilds: 0 };

/** Coverages by relation, store, channel, and class (null: the targets' rows), while some reader holds them. */
const coverages = /* @__PURE__ */ new WeakMap<
  ContributorRelation,
  WeakMap<SelectionStore, Map<string, Map<string | null, WeakRef<Coverage>>>>
>();
const forgotten = /* @__PURE__ */ new FinalizationRegistry<() => void>((forget) => forget());
/** Releases what a coverage still holds (its relation's links, its membership's history) once it is collected. */
const released = /* @__PURE__ */ new FinalizationRegistry<Held>((held) => {
  for (const release of held.releases ?? []) release();
});

/** What a coverage holds of its relation and history while read: the releases. */
interface Held {
  releases: (() => void)[] | null;
}

/**
 * The coverage of `relation`'s targets by `store`'s `channel`, for the
 * contributors `field` reads (its target's rows when left out): shared by
 * every reader of a field reading the same rows while one holds it.
 */
export function coverageOf<S extends Schema>(
  relation: ContributorRelation,
  field: string | undefined,
  of: SelectionStore<S>,
  channel: string,
): Coverage {
  const store = of as unknown as SelectionStore;
  if ((store.source as unknown) !== relation.source)
    throw new Error("coverageOf: the store is of another table than the relation's source");
  let byStore = coverages.get(relation);
  if (!byStore) {
    byStore = new WeakMap();
    coverages.set(relation, byStore);
  }
  let byChannel = byStore.get(store);
  if (!byChannel) {
    byChannel = new Map();
    byStore.set(store, byChannel);
  }
  let byClass = byChannel.get(channel);
  if (!byClass) {
    byClass = new Map();
    byChannel.set(channel, byClass);
  }
  const key = relation.classOf(field);
  const known = byClass.get(key)?.deref();
  if (known) return known;
  const made = new Coverage(relation, field, membershipOf(store, channel));
  const ref = new WeakRef(made);
  byClass.set(key, ref);
  const classes = byClass;
  const channels = byChannel;
  forgotten.register(made, () => {
    if (classes.get(key) === ref) classes.delete(key);
    // Channel names no coverage reads any more go with their last class.
    if (classes.size === 0 && channels.get(channel) === classes) channels.delete(channel);
  });
  return made;
}

/**
 * A statistic of the selected contributors other than a count or sum (a
 * mean reads the sums), kept per target: an extreme moved by the
 * rows that join and leave, worked out again from the target's selected
 * contributors once its last copy leaves; the others worked out again for
 * the targets a change touched, when read.
 */
interface Statistic {
  readonly op: MeasureOp;
  /** The source field it is of. */
  readonly field: string;
  values: Float64Array;
  /** Of an extreme: how many selected contributors hold it. */
  copies: Uint32Array;
  /** Targets whose value is worked out again when read. */
  stale: Uint8Array;
}

/** Sums of the selected contributors' values, compensated, with negative contributions among all. */
interface Sums {
  /** The source field summed. */
  readonly field: string;
  high: Float64Array;
  low: Float64Array;
  error: Float64Array;
  /** Contributions below zero, of every contributor: a part drawn inside its whole needs none. */
  negatives: Uint32Array;
}

/**
 * What a channel holds of each target's contributors. Reads catch up with
 * the membership and the relation first; between changes they read
 * counts.
 *
 * While read, it holds what its relation and the membership's history
 * build for it (`ContributorRelation.hold`). Readers that keep it hold it
 * (`hold`): with the last release, what it holds goes at once, its counts
 * too, and a later read counts again. A read without a hold holds until the
 * coverage is collected.
 */
export class Coverage {
  readonly relation: ContributorRelation;
  /** The field whose contributors are counted; undefined for the targets' rows. */
  readonly field: string | undefined;
  readonly membership: Membership;
  /** Each target stands for one source row: read straight from the membership, nothing kept. */
  readonly #direct: boolean;
  /** The membership's changes, read where counts are kept, once histories have loaded. */
  #history: MembershipHistory | null = null;
  #cursor: MembershipCursor | null = null;
  /** The membership's revision counted last, read where no history says what changed. */
  #counted = Number.NaN;
  #revision = Number.NaN;
  #layout = Number.NaN;
  #selected = new Uint32Array(0);
  #total = new Uint32Array(0);
  #sums: Sums | null = null;
  /** The field sums were asked for (sums and means), made at the next count from scratch. */
  #summing: string | undefined;
  /** Statistics asked for, by operation and field. */
  readonly #statistics = new Map<string, Statistic>();
  #changes = 0;
  readonly #removed: Removed = { target: -1, value: Number.NaN };
  /** Measures by field: what fields measure is fixed by the steps producing them. */
  readonly #measures = new Map<string, Measure | undefined>();
  /** What it holds of its relation and history, shared with the collection's backstop. */
  readonly #held: Held = { releases: null };
  #holds = 0;
  /** A read without a hold took one, kept until the coverage is collected. */
  #unheld = false;

  constructor(relation: ContributorRelation, field: string | undefined, membership: Membership) {
    this.relation = relation;
    this.field = field;
    this.membership = membership;
    this.#direct = relation.single && relation.classOf(field) === null;
    released.register(this, this.#held);
  }

  /**
   * Holds it for a reader (a chart's binding) until the release returned is
   * called; with the last release, what it built goes at once.
   */
  hold(): () => void {
    this.#holds++;
    this.#take();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.#holds--;
      this.#letGo();
    };
  }

  /** Takes what it reads through: its relation's links and its membership's history. */
  #take() {
    if (this.#held.releases) return;
    const releases = [this.relation.hold()];
    if (this.#history) releases.push(this.#history.hold());
    this.#held.releases = releases;
  }

  /** The membership's history, held while the coverage holds what it reads; null until histories load. */
  #historyNow(): MembershipHistory | null {
    if (this.#history || this.#direct) return this.#history;
    const histories = membershipHistories(true);
    if (!histories) return null;
    this.#history = histories.historyOf(this.membership);
    this.#held.releases?.push(this.#history.hold());
    return this.#history;
  }

  /** With no reader left, lets what it holds go, and its counts: a later read counts again. */
  #letGo() {
    const held = this.#held;
    if (this.#holds > 0 || this.#unheld || !held.releases) return;
    for (const release of held.releases) release();
    held.releases = null;
    this.#history = null;
    this.#cursor = null;
    this.#selected = new Uint32Array(0);
    this.#total = new Uint32Array(0);
    this.#sums = null;
    this.#statistics.clear();
    // Taken again, everything is counted again.
    this.#counted = Number.NaN;
    this.#revision = Number.NaN;
  }

  /** Moves whenever a count may have changed: readers keep what they draw of them by it. */
  get revision(): number {
    if (this.#direct)
      return this.membership.revision + this.relation.revision + this.relation.layout;
    this.#sync();
    return this.#changes;
  }

  /** Bytes of the counts and sums. */
  get byteLength(): number {
    const sums = this.#sums;
    return (
      this.#selected.byteLength +
      this.#total.byteLength +
      (sums
        ? sums.high.byteLength +
          sums.low.byteLength +
          sums.error.byteLength +
          sums.negatives.byteLength
        : 0)
    );
  }

  /** Targets its counts have room for. */
  get room(): number {
    return this.#selected.length;
  }

  /** Whether it keeps sums, or makes them at its next count from scratch. */
  get sums(): boolean {
    return this.#summing !== undefined;
  }

  /** Selected contributors of `target`. */
  selected(target: number): number {
    this.#sync();
    if (this.#direct) return this.#directly(target, true);
    return this.#selected[target] ?? 0;
  }

  /**
   * The counts as they are now, caught up once, for readers of many
   * targets (a line's selected runs, a bar per group): `selected` and
   * `total` catch up at every call, through the relation's records.
   */
  counts(): { selected(target: number): number; total(target: number): number } {
    this.#sync();
    if (this.#direct)
      return {
        selected: (target) => this.#directly(target, true),
        total: (target) => this.#directly(target, false),
      };
    const [selected, total] = [this.#selected, this.#total];
    return {
      selected: (target) => selected[target] ?? 0,
      total: (target) => total[target] ?? 0,
    };
  }

  /** All contributors of `target`. */
  total(target: number): number {
    this.#sync();
    if (this.#direct) return this.#directly(target, false);
    return this.#total[target] ?? 0;
  }

  state(target: number): CoverageState {
    const selected = this.selected(target);
    return selected === 0 ? "none" : selected >= this.total(target) ? "all" : "partial";
  }

  /**
   * The coverage of `target`, with the measure of `field` (one of this
   * coverage's class: see `ContributorRelation.classOf`) where it has one
   * with values (a mean of no selected rows has none).
   * Fields of a class share one coverage, so a measure is only of the
   * field named.
   */
  of(target: number, field?: string): TargetCoverage {
    const selected = this.selected(target);
    const total = this.total(target);
    const state = selected === 0 ? "none" : selected >= total ? "all" : "partial";
    const measured = field === undefined ? undefined : this.measure(target, field);
    // A statistic of no value (of no rows, a deviation of one) says nothing of the selection.
    const said = measured && Number.isFinite(measured.selected) && Number.isFinite(measured.total);
    return said ? { selected, total, state, measure: measured } : { selected, total, state };
  }

  /**
   * What the selected contributors of `target` measure of `field` and what
   * all do, where `field` is an aggregate of the source's field (see
   * `Measure`): a count or sum of them, or their own mean, extreme,
   * quantile, deviation, distinct count, first or last value (NaN with none
   * selected); undefined otherwise. The whole is the target's value as its
   * table holds it, so every row selected reads it exactly.
   */
  measure(
    target: number,
    field: string,
  ): { readonly field: string; readonly selected: number; readonly total: number } | undefined {
    // The producer caught up first, so what the field measures is of the
    // rows there; sums asked for before counts are made, so they are made once.
    const relation = this.relation;
    if (relation.revision !== this.#revision || relation.layout !== this.#layout)
      this.#measures.clear();
    let measure = this.#measures.get(field);
    if (!this.#measures.has(field)) {
      measure = relation.measureOf(field);
      this.#measures.set(field, measure);
    }
    const op = measure?.op;
    if ((op === "sum" || op === "mean") && this.#summing !== measure!.field) {
      this.#summing = measure!.field;
      this.#revision = Number.NaN;
    }
    // Caught up: the target's value is read as of the rows counted.
    this.#sync();
    if (!measure) return undefined;
    const table = relation.target;
    const whole = table.has(field)
      ? (table.numbers(field as never)[target] ?? Number.NaN)
      : Number.NaN;
    const selected = this.selected(target);
    if (op === "count") return { field, selected, total: whole };
    // Of no values a distinct count is 0, every other statistic missing.
    if (selected === 0)
      return { field, selected: op === "distinct" ? 0 : Number.NaN, total: whole };
    if (selected >= this.total(target)) return { field, selected: whole, total: whole };
    if (op === "sum" || op === "mean") {
      const sums = this.#sums!;
      const sum = sums.high[target]! + sums.low[target]!;
      return { field, selected: op === "sum" ? sum : sum / selected, total: whole };
    }
    return { field, selected: this.#statistic(measure, target), total: whole };
  }

  /**
   * A statistic's value of a target's selected contributors: kept where no
   * change touched it since it was worked out, else worked out again from
   * them, in the aggregate's order (as its producer reads its rows).
   */
  #statistic(measure: Measure, target: number): number {
    const key = `${measure.op} ${measure.field}`;
    let statistic = this.#statistics.get(key);
    if (!statistic) {
      const targets = this.#selected.length;
      statistic = {
        op: measure.op,
        field: measure.field!,
        values: new Float64Array(targets),
        copies: new Uint32Array(targets),
        stale: new Uint8Array(targets).fill(1),
      };
      this.#statistics.set(key, statistic);
    }
    if (!statistic.stale[target]) return statistic.values[target]!;
    const relation = this.relation;
    const bytes = this.membership.selected;
    const values = relation.source.numbers(statistic.field as never);
    const picked: number[] = [];
    let read = 0;
    relation.contributors(
      target,
      (position) => {
        read++;
        if (bytes[position]) picked.push(values[position]!);
      },
      this.field,
    );
    coverageWork.incidences += read;
    const [value, copies] = statisticOf(statistic.op, picked);
    statistic.values[target] = value;
    statistic.copies[target] = copies;
    statistic.stale[target] = 0;
    return value;
  }

  /**
   * Moves the statistics of a target a row joined or left (`sign`), of
   * value `value` of the field the coverage counts: extremes by the row,
   * the others worked out again when read.
   */
  #moved(target: number, sign: 1 | -1, value: (field: string) => number) {
    for (const statistic of this.#statistics.values()) {
      if (statistic.stale[target]) continue;
      const { op, values, copies } = statistic;
      if (op !== "min" && op !== "max") {
        statistic.stale[target] = 1;
        continue;
      }
      const v = value(statistic.field) + 0;
      const extreme = values[target]!;
      if (sign > 0) {
        if (this.#selected[target] === 1 || (op === "min" ? v < extreme : v > extreme)) {
          values[target] = v;
          copies[target] = 1;
        } else if (v === extreme) copies[target]!++;
      } else if (this.#selected[target] === 0) {
        values[target] = Number.NaN;
        copies[target] = 0;
      } else if (v === extreme && --copies[target]! === 0) statistic.stale[target] = 1;
    }
  }

  /** Contributions below zero among `target`'s contributors, for its measured field; 0 without sums. */
  negatives(target: number): number {
    this.#sync();
    return this.#sums?.negatives[target] ?? 0;
  }

  /** Of a target standing for one source row: whether it is selected (`selected`), or there (else). */
  #directly(target: number, selected: boolean): number {
    let found = 0;
    const bytes = selected ? this.membership.selected : null;
    this.relation.contributors(target, (position) => {
      found = bytes ? bytes[position]! : 1;
    });
    return found;
  }

  /** Catches up with the relation and the membership. */
  #sync() {
    // Read without a hold: held from now on until collected.
    if (!this.#held.releases) {
      this.#unheld = this.#holds === 0;
      this.#take();
    }
    if (this.#direct) {
      void this.relation.revision;
      return;
    }
    const relation = this.relation;
    const revision = relation.revision;
    const layout = relation.layout;
    const cursor = this.#cursor;
    // Without a history, counted again only when the membership moved.
    const same = revision === this.#revision && layout === this.#layout;
    if (!cursor && same && this.membership.revision === this.#counted) return;
    if (!cursor || !same) {
      this.#rebuild();
      return;
    }
    const changes = this.#history!.changes(cursor);
    if (changes.kind === "unchanged") return;
    if (changes.kind === "rebuild" || !this.#follow(changes)) {
      this.#rebuild();
      return;
    }
    this.#cursor = changes.to;
    this.#changes++;
  }

  /** Counts every incidence again. */
  #rebuild() {
    // What fields measure can change with the relation (groups stopped at a limit measure nothing).
    this.#measures.clear();
    const relation = this.relation;
    const field = this.field;
    // Rows dropped from now on are remembered for the counts to take away.
    const source = relation.source;
    if (relation.partition && dropsRows(source)) relation.retain();
    const targets = relation.targets;
    const selected = new Uint32Array(targets);
    const total = new Uint32Array(targets);
    const summing = this.#summing;
    const sums: Sums | null =
      summing === undefined
        ? null
        : {
            field: summing,
            high: new Float64Array(targets),
            low: new Float64Array(targets),
            error: new Float64Array(targets),
            negatives: new Uint32Array(targets),
          };
    const values = sums ? source.numbers(sums.field as never) : null;
    const bytes = this.membership.selected;
    let read = 0;
    relation.incidences((position, target) => {
      read++;
      total[target]!++;
      if (sums && values![position]! < 0) sums.negatives[target]!++;
      if (!bytes[position]) return;
      selected[target]!++;
      if (sums) addCompensated(sums.high, sums.low, sums.error, target, values![position]!);
    }, field);
    coverageWork.incidences += read;
    coverageWork.rebuilds++;
    this.#selected = selected;
    this.#total = total;
    this.#sums = sums;
    // Statistics are worked out again when read.
    for (const statistic of this.#statistics.values()) {
      statistic.values = new Float64Array(targets);
      statistic.copies = new Uint32Array(targets);
      statistic.stale = new Uint8Array(targets).fill(1);
    }
    this.#counted = this.membership.revision;
    this.#cursor = this.#historyNow()?.cursor() ?? null;
    this.#revision = relation.revision;
    this.#layout = relation.layout;
    this.#changes++;
  }

  /**
   * Applies a membership's delta; false where it cannot, and the counts
   * are made again.
   */
  #follow(delta: Extract<MembershipChanges, { kind: "delta" }>): boolean {
    const relation = this.relation;
    const field = this.field;
    const { from, to, dropped, left, joined, updated } = delta;
    const partition = relation.partition;
    // Rows dropped are taken away by what their producers remembered.
    if (dropped > 0 && !partition) return false;
    const operand = relation.operandOf(field);
    const reads = (fields: readonly string[]) =>
      fields.includes(operand!) ||
      (this.#sums !== null && fields.includes(this.#sums.field)) ||
      [...this.#statistics.values()].some((statistic) => fields.includes(statistic.field));
    // What they remember of rows edited before they went is not what was counted.
    if (delta.droppedEdited && reads(delta.fields)) return false;
    const source = relation.source;
    // Targets appended since (a new key) start at zero.
    if (relation.targets > this.#selected.length) this.#grow(relation.targets);
    const selected = this.#selected;
    const total = this.#total;
    const sums = this.#sums;
    const values = sums ? source.numbers(sums.field as never) : null;
    const out = this.#removed;
    let read = 0;
    for (let slot = from.rowOffset; slot < from.rowOffset + dropped; slot++) {
      if (!relation.removed(slot, field, out)) return false;
      read++;
      if (out.target < 0) continue;
      total[out.target]!--;
      if (sums && out.value < 0) sums.negatives[out.target]!--;
    }
    const kept = from.length - dropped;
    /** Targets whose sums changed, to check their accuracy. */
    const summed = new Set<number>();
    const statistics = this.#statistics.size > 0;
    /**
     * Changes a target's selected count, sum, and statistics by a row of
     * value `value` (the summed field's), at `position` (-1 for a row
     * dropped, whose value of the field counted is `value`).
     */
    const pick = (target: number, sign: 1 | -1, value: number, position: number) => {
      read++;
      selected[target]! += sign;
      if (statistics)
        this.#moved(target, sign, (name) =>
          position < 0 ? value : source.numbers(name as never)[position]!,
        );
      if (!sums) return;
      addCompensated(sums.high, sums.low, sums.error, target, sign * value);
      summed.add(target);
    };
    /** Picks a source row still in the table in the targets it counts in: every row a brush moves over. */
    const move = (position: number, sign: 1 | -1) => {
      const value = values ? values[position]! : 0;
      if (partition) {
        const target = relation.targetAt(position, field);
        if (target >= 0) pick(target, sign, value, position);
      } else relation.targetsOf(position, (target) => pick(target, sign, value, position), field);
    };
    /** Visits the targets a source row counts in, of the contributors `field` reads. */
    const eachTarget = (
      position: number,
      field: string | undefined,
      visit: (target: number) => void,
    ) => {
      if (partition) {
        const target = relation.targetAt(position, field);
        if (target >= 0) visit(target);
      } else relation.targetsOf(position, visit, field);
    };
    for (let i = 0; i < left.length; i++) {
      const at = left[i]!;
      if (at < dropped) {
        if (!relation.removed(from.rowOffset + at, field, out)) return false;
        if (out.target >= 0) pick(out.target, -1, out.value, -1);
        continue;
      }
      move(at - dropped, -1);
    }
    // Rows appended join the totals, whether selected or not.
    for (let position = kept; position < to.length; position++)
      eachTarget(position, field, (target) => {
        read++;
        total[target]!++;
        if (sums && values![position]! < 0) sums.negatives[target]!++;
      });
    for (let i = 0; i < joined.length; i++) move(joined[i]!, 1);
    coverageWork.incidences += read;
    // Values edited in place: their targets, wherever they belong now, are counted again.
    if (updated && reads(delta.fields)) {
      const dirty = new Set<number>();
      for (let position = updated.start; position < updated.end; position++)
        eachTarget(position, undefined, (target) => dirty.add(target));
      for (const target of dirty) this.#recount(target);
    }
    // Sums that lost their accuracy, values cancelling, are summed again.
    for (const target of summed) this.#settle(target);
    return true;
  }

  /** Counts a target again from its contributors. */
  #recount(target: number) {
    const relation = this.relation;
    const bytes = this.membership.selected;
    const sums = this.#sums;
    const values = sums ? relation.source.numbers(sums.field as never) : null;
    let [selected, total] = [0, 0];
    if (sums)
      sums.high[target] = sums.low[target] = sums.error[target] = sums.negatives[target] = 0;
    relation.contributors(
      target,
      (position) => {
        total++;
        if (sums && values![position]! < 0) sums.negatives[target]!++;
        if (!bytes[position]) return;
        selected++;
        if (sums) addCompensated(sums.high, sums.low, sums.error, target, values![position]!);
      },
      this.field,
    );
    coverageWork.incidences += total;
    this.#selected[target] = selected;
    this.#total[target] = total;
    for (const statistic of this.#statistics.values()) statistic.stale[target] = 1;
  }

  /** Room for `targets`, the counts kept and new targets at zero. */
  #grow(targets: number) {
    const room = Math.max(targets, this.#selected.length + (this.#selected.length >> 1));
    const grown = <T extends Uint32Array | Float64Array>(array: T): T => {
      const next = new (array.constructor as new (length: number) => T)(room);
      next.set(array);
      return next;
    };
    this.#selected = grown(this.#selected);
    this.#total = grown(this.#total);
    const sums = this.#sums;
    if (sums) {
      sums.high = grown(sums.high);
      sums.low = grown(sums.low);
      sums.error = grown(sums.error);
      sums.negatives = grown(sums.negatives);
    }
    for (const statistic of this.#statistics.values()) {
      const size = statistic.stale.length;
      statistic.values = grown(statistic.values);
      statistic.copies = grown(statistic.copies);
      const stale = new Uint8Array(room).fill(1);
      stale.set(statistic.stale.subarray(0, size));
      statistic.stale = stale;
    }
  }

  /** Sums a target's selected values again where its compensated sum may be off by more than an ulp. */
  #settle(target: number) {
    const sums = this.#sums!;
    const sum = sums.high[target]! + sums.low[target]!;
    const error = sums.error[target]!;
    if (error === 0 || error <= 2 ** -52 * Math.abs(sum)) return;
    this.#recount(target);
  }
}

/**
 * A statistic of `values` (a target's selected contributors' values, in the
 * aggregate's order) as derived tables compute it (data/derive.ts): linear
 * quantiles, sample deviations, distinct finite values, the first and last
 * value; with, for extremes, how many values hold the extreme.
 */
function statisticOf(op: MeasureOp, values: number[]): [value: number, copies: number] {
  const n = values.length;
  if (op === "min" || op === "max") {
    let [extreme, copies] = [Number.NaN, 0];
    for (const v of values) {
      if (copies === 0 || (op === "min" ? v < extreme : v > extreme)) [extreme, copies] = [v, 1];
      else if (v === extreme) copies++;
    }
    return [extreme + 0, copies];
  }
  if (op === "first" || op === "last")
    return [n > 0 ? values[op === "first" ? 0 : n - 1]! : Number.NaN, 0];
  if (op === "distinct") return [new Set(values).size, 0];
  if (op === "stdev" || op === "variance") {
    // Welford's running mean and squared deviations, as derived tables run them.
    let [mean, squares] = [0, 0];
    for (let i = 0; i < n; i++) {
      const delta = values[i]! - mean;
      mean += delta / (i + 1);
      squares += delta * (values[i]! - mean);
    }
    const variance = n > 1 ? squares / (n - 1) : Number.NaN;
    return [op === "stdev" ? Math.sqrt(variance) : variance, 0];
  }
  const p = op === "median" ? 0.5 : op === "q1" ? 0.25 : 0.75;
  return [quantile(Float64Array.from(values, (v) => v + 0).sort(), p), 0];
}

/** Bytes lineage keeps for a binding, as `lineageCost` counts them. */
export interface LineageCost {
  /** Every byte the binding's lineage takes, built or not: what a budget admits. */
  readonly required: number;
  /** Of those, the bytes not built yet. */
  readonly additional: number;
  /** Bytes producers keep anyway (groups' own arrays), reported beside the budget. */
  readonly owned: number;
  /** Of `required`, the membership's and its history's, which every relation of one channel shares. */
  readonly membership: number;
}

/**
 * The bytes lineage keeps for highlighting `fields` of `relation`'s
 * targets by `store`'s `channel`, counted before anything is made: the
 * membership with its transitions, the relation's links (a derivation's
 * trace and inverses), what producers remember of dropped rows, and each
 * class of fields' counts per target and sums per measured field. What is
 * built already counts as it is; what is not, as estimated. Shared parts
 * count once however many fields share them.
 */
export function lineageCost<S extends Schema>(
  relation: ContributorRelation,
  fields: readonly (string | undefined)[],
  of: SelectionStore<S>,
  channel: string,
): LineageCost {
  const store = of as unknown as SelectionStore;
  const source = relation.source;
  const membership = membershipOf(store, channel);
  // Of the rows there now: the relation and the membership catch up first
  // (a source listener may ask before the producers heard of a change).
  void relation.revision;
  void membership.revision;
  const rows = source.length;
  const history = membershipHistories()?.historyBytes(membership) ?? 0;
  // Each part as it is where it is larger: the bytes, with a quarter more
  // room, and transitions up to an eighth of the rows.
  // Bytes past their room move, at the next read, to an array for twice the rows.
  const grown = membership.byteLength > 0 && rows > membership.room ? Math.max(64, 2 * rows) : 0;
  const membershipBytes =
    Math.max(membership.byteLength, grown, Math.max(64, rows + (rows >> 2))) +
    Math.max(history, 4 * Math.max(16, rows >> 3));
  const linkBytes = relation.estimate();
  let built = membership.byteLength + history + relation.byteLength;
  let counts = 0;
  const classes = new Map<string | null, boolean>();
  /** Statistics kept besides counts and sums: 13 B a target each (a value, its copies, a mark). */
  let statistics = 0;
  for (const field of fields) {
    const key = relation.classOf(field);
    const measure = field === undefined ? undefined : relation.measureOf(field);
    const summed = measure?.op === "sum" || measure?.op === "mean";
    classes.set(key, (classes.get(key) ?? false) || summed);
    if (measure && !summed && measure.op !== "count") statistics++;
  }
  const targets = relation.targets;
  const made = coverages.get(relation)?.get(store)?.get(channel);
  for (const [key, summed] of classes) {
    const coverage = made?.get(key)?.deref();
    const held = coverage?.byteLength ?? 0;
    // A coverage of the class others made keeps the sums it was asked for.
    const sums = summed || coverage?.sums === true;
    // Targets past the counts' room move them, at the next read, to half again as many.
    const room = coverage?.room ?? 0;
    const slots = room > 0 && targets > room ? Math.max(targets, room + (room >> 1)) : targets;
    const bytes = relation.single && key === null ? 0 : slots * (8 + (sums ? 28 : 0));
    counts += Math.max(bytes, held);
    built += held;
  }
  counts += 13 * statistics * relation.targets;
  const required = membershipBytes + linkBytes + counts;
  return {
    required,
    additional: Math.max(0, required - built),
    owned: relation.owned,
    membership: membershipBytes,
  };
}
