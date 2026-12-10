// Alignment groups: separate charts that line up their plots on the sides
// they name, whatever room their tick labels, titles, and legends take, as
// the panels of one chart line up. A member's margin on a side is the
// distance from its content box's edge to its plot envelope. Each member's
// need there is what its own layout takes; the group's floor is the largest
// need of the members naming the side, and each draws with the larger of
// its need and the floor. The chart keeps only its needs, never the floors,
// so a departed member's margins do not stay.
//
// One coordinator per realm, shared by the engine copies in it: plain data
// on `globalThis`, which every copy's code reads and writes alike. A member
// reports after its layout; a floor that rises asks the other members to
// draw again, each through its own frame loop. It never lays out another
// chart itself.

import { ChartError } from "../spec/errors.ts";
import type { AlignSide, AlignSpec } from "../spec/spec.ts";

/** The sides, in the order floors and needs list them. */
const SIDES: readonly AlignSide[] = ["left", "right", "top", "bottom"];
/** A chain of raises past this many passes ends in a final fit (see `report`). */
const PASSES = 3;

/** A chart in a group: asked to draw again, in its own frame loop, when the floors change. */
export interface AlignMember {
  invalidate(): void;
}

/** What a member's layout measured, by side (left, right, top, bottom). */
export interface AlignNeeds {
  /** Margins its own layout takes, whole pixels: at the floors, what it takes there. */
  readonly needs: readonly number[];
  /** Its needs as far as its end labels could widen them: the final fit's floors. */
  readonly caps: readonly number[];
  /** Whether it was laid out anew: its first layout, or another size, fonts, theme, or options. */
  readonly fresh: boolean;
  /** Floors it refused: the margins asked along an axis, the plot they leave, and which way. */
  readonly refused?: readonly [asked: number, plot: number, along: "wide" | "tall"] | undefined;
}

/** A member as the coordinator keeps it: plain data, which every engine copy reads alike. */
interface MemberState {
  readonly member: AlignMember;
  /** Whether it lines up each side. */
  readonly sides: readonly boolean[];
  needs: readonly number[];
  caps: readonly number[];
  /** The pass of a chain of raises it was asked to draw for; 0 when no raise asked it. */
  pass: number;
  /** The epoch it refused the floors in: it keeps its own margins until the next. */
  refused: number;
  /** The floors of its sides, and the group's floors they were read of. */
  floors: readonly number[];
  of: readonly number[] | undefined;
}

interface GroupState {
  epoch: number;
  /** Each side's floor, replaced when one changes. */
  floors: readonly number[];
  readonly members: Map<AlignMember, MemberState>;
  /** Floors changed in this task, which their members are asked to draw at once it ends. */
  asking: Asking | undefined;
}

/** The sides whose floors changed in a task, and the furthest pass that raised one. */
interface Asking {
  readonly changed: boolean[];
  pass: number;
}

const KEY = Symbol.for("herceg.align/1");
/** The floors of a member that refused them: it lays out as its own, and says what it needs. */
const NONE: readonly number[] = Object.freeze([0, 0, 0, 0]);

/** The realm's groups by name, shared by every engine copy in it. */
function groups(): Map<string, GroupState> {
  const realm = globalThis as { [KEY]?: Map<string, GroupState> };
  realm[KEY] ??= new Map();
  return realm[KEY];
}

/** The largest need of the members naming each side, or 0. */
function largest(states: Iterable<{ sides: readonly boolean[]; needs: readonly number[] }>) {
  const most = [0, 0, 0, 0];
  for (const { sides, needs } of states)
    for (let s = 0; s < 4; s++) if (sides[s]) most[s] = Math.max(most[s]!, needs[s]!);
  return most;
}

/**
 * Sets the group's floors to `next`: once the task ends, the members naming
 * a side whose floor changed are asked to draw again, in the furthest pass
 * of the task's raises (`pass`).
 */
function setFloors(group: GroupState, next: readonly number[], pass: number): void {
  const changed = next.map((floor, s) => floor !== group.floors[s]);
  if (!changed.includes(true)) return;
  group.floors = next;
  let asking = group.asking;
  if (!asking) {
    asking = group.asking = { changed: [false, false, false, false], pass: 0 };
    queueMicrotask(() => ask(group));
  }
  changed.forEach((moved, s) => {
    if (moved) asking.changed[s] = true;
  });
  asking.pass = Math.max(asking.pass, pass);
}

/** Asks the members whose floors changed in the task to draw again (see `setFloors`). */
function ask(group: GroupState): void {
  const asking = group.asking;
  group.asking = undefined;
  if (!asking) return;
  for (const state of group.members.values()) {
    const moved = state.sides.map((named, s) => named && asking.changed[s]);
    if (!moved.includes(true)) continue;
    // A member whose needs are the floors moved (a raiser no other member
    // passed) is asked too, in case it drew under a whole pixel's floor,
    // but starts no pass: it drew at them.
    if (moved.some((on, s) => on && state.needs[s] !== group.floors[s])) state.pass = asking.pass;
    state.member.invalidate();
  }
}

/**
 * A new epoch: floors are taken again from the members' current needs, so
 * they may shrink; refusals and chains of raises end.
 */
function newEpoch(group: GroupState): void {
  const ended = group.epoch++;
  if (group.asking) group.asking.pass = 0;
  for (const state of group.members.values()) {
    state.pass = 0;
    // Members that refused the last epoch's floors try this one's.
    if (state.refused === ended) state.member.invalidate();
  }
  setFloors(group, largest(group.members.values()), 0);
}

/** A chart's place in its group, which the chart holds while it names it. */
export class Membership {
  readonly #name: string;
  /** Its group, which the realm keeps while it has members, this one among them. */
  readonly #group: GroupState;
  readonly #state: MemberState;

  constructor(name: string, group: GroupState, state: MemberState) {
    this.#name = name;
    this.#group = group;
    this.#state = state;
  }

  /** Whether it lines up the same sides of the same group as `align`. */
  matches(align: AlignGroup): boolean {
    return (
      align.group === this.#name &&
      SIDES.every((side, s) => align.sides.includes(side) === this.#state.sides[s])
    );
  }

  /**
   * The floors to lay out with, by side (0 for sides not named): the same
   * array while they stay; none (zeros) while it keeps its own margins.
   */
  floors(): readonly number[] {
    const group = this.#group;
    const state = this.#state;
    if (state.refused === group.epoch) return NONE;
    if (state.of !== group.floors) {
      state.floors = group.floors.map((floor, s) => (state.sides[s] ? floor : 0));
      state.of = group.floors;
    }
    return state.floors;
  }

  /**
   * Whether the floors move the plots of the chart that laid `laid` out
   * (its needs and the margins it drew): asked to draw again, it does only
   * then.
   */
  moves(
    laid: { readonly needs: readonly number[]; readonly drawn: readonly number[] } | undefined,
  ) {
    const floors = this.floors();
    return !laid || floors.some((floor, s) => Math.max(laid.needs[s]!, floor) !== laid.drawn[s]);
  }

  /**
   * Takes what its layout measured: the error to report of floors it
   * refused, the first time in the epoch (see `refuse`). Fresh needs start
   * a new epoch; needs past a floor raise it, and the other members draw
   * again at it. Each raise is a pass of a chain, one further than the
   * raise that asked the member to draw: past three, the sides it raises
   * go to the largest of the members' capped needs, which no later need of
   * theirs passes.
   */
  report({ needs, caps, fresh, refused }: AlignNeeds): ChartError | undefined {
    const group = this.#group;
    const state = this.#state;
    state.needs = needs;
    state.caps = caps;
    const pass = state.pass + 1;
    state.pass = 0;
    const raised = group.floors.map((floor, s) => state.sides[s]! && needs[s]! > floor);
    if (fresh) newEpoch(group);
    else if (raised.includes(true)) {
      // Floors are the largest needs, so a raise is this member's need; a
      // final fit takes every member's cap.
      const next =
        pass > PASSES
          ? largest([...group.members.values()].map((m) => ({ sides: m.sides, needs: m.caps })))
          : needs;
      setFloors(
        group,
        group.floors.map((floor, s) => (raised[s] ? Math.max(floor, next[s]!) : floor)),
        pass > PASSES ? 0 : pass,
      );
    }
    // Refused in the epoch it starts, if it starts one.
    return refused && this.#refuse(...refused);
  }

  /**
   * Refuses the floors for the rest of the epoch, `asked` pixels of
   * margins along an axis leaving a plot `plot` pixels long (`along`, wide
   * or tall): the error to report, the first time in the epoch.
   */
  #refuse(asked: number, plot: number, along: "wide" | "tall"): ChartError | undefined {
    const group = this.#group;
    if (this.#state.refused === group.epoch) return undefined;
    this.#state.refused = group.epoch;
    return new ChartError({
      code: "layout-failed",
      phase: "layout",
      path: "align",
      message: `align: the group "${this.#name}" asks for ${Math.round(asked)} px of margins, which leaves this chart's plot ${Math.max(0, Math.round(plot))} px ${along}; it keeps its own margins until the group changes; ${along === "wide" ? "widen the chart" : "make the chart taller"}, or take it out of the group`,
    });
  }

  /** Leaves the group: the others take floors again from their needs. */
  leave(): undefined {
    const group = this.#group;
    if (!group.members.delete(this.#state.member)) return undefined;
    if (group.members.size > 0) newEpoch(group);
    else if (groups().get(this.#name) === group) groups().delete(this.#name);
    return undefined;
  }
}

/** A member of a static export's group: laid out at floors, it says what it needs. */
export interface StaticMember {
  readonly align: AlignGroup;
  /** Lays it out at `floors`: what it needs there, and whether it refused them. */
  lay(floors: readonly number[]): AlignNeeds | undefined;
}

/**
 * The value of a chart's `align` option: the group it lines up with and
 * the sides it lines up, which carries the coordinator's code, so charts
 * that name no group carry none.
 */
export class AlignGroup {
  readonly group: string;
  readonly sides: readonly AlignSide[];

  constructor(group: string, sides: readonly AlignSide[] = ["left", "right"]) {
    if (typeof group !== "string" || group === "")
      throw new TypeError(
        `align.group: expected a name; received ${JSON.stringify(group) ?? String(group)}; name the group the charts share, such as "ops"`,
      );
    if (!Array.isArray(sides) || sides.length === 0)
      throw new TypeError(
        'align.sides: expected a nonempty list of "left", "right", "top", or "bottom"; list the plot edges to line up',
      );
    sides.forEach((side, i) => {
      if (!SIDES.includes(side))
        throw new TypeError(
          `align.sides[${i}]: expected "left", "right", "top", or "bottom"; received ${JSON.stringify(side) ?? String(side)}; name the plot's edges, not its axes`,
        );
      if (sides.indexOf(side) !== i)
        throw new TypeError(`align.sides: names "${side}" twice; list each side once`);
    });
    this.group = group;
    this.sides = Object.freeze([...sides]);
  }

  /** The option as a spec holds it; adapters compare and serialize by it. */
  toJSON(): AlignSpec {
    return { group: this.group, sides: [...this.sides] };
  }

  /**
   * Joins the realm's group for `member`, which `previous` held (kept if it
   * is of the same group and sides): a new epoch, whose floors the member
   * reads before its first frame, so that it starts aligned.
   */
  join(member: AlignMember, previous?: Membership): Membership {
    if (previous?.matches(this)) return previous;
    previous?.leave();
    const all = groups();
    let group = all.get(this.group);
    if (!group) {
      group = { epoch: 0, floors: [0, 0, 0, 0], members: new Map(), asking: undefined };
      all.set(this.group, group);
    }
    const state: MemberState = {
      member,
      sides: SIDES.map((side) => this.sides.includes(side)),
      needs: [0, 0, 0, 0],
      caps: [0, 0, 0, 0],
      pass: 0,
      refused: -1,
      floors: [0, 0, 0, 0],
      of: undefined,
    };
    group.members.set(member, state);
    newEpoch(group);
    return new Membership(this.group, group, state);
  }

  /**
   * Lines up the members of a static export, each laid out at its final
   * size and fonts, as mounted charts line up: for their needs, then at
   * the floors until none rises, at most three times, then at the capped
   * needs. Members are matched by group name (this one's or another's); a
   * member that refuses the floors keeps its own margins.
   * @internal
   */
  lineUp(members: readonly StaticMember[]): void {
    const byName = new Map<string, StaticMember[]>();
    for (const member of members) {
      const list = byName.get(member.align.group) ?? [];
      list.push(member);
      byName.set(member.align.group, list);
    }
    for (const list of byName.values()) {
      if (list.length < 2) continue;
      const sides = list.map(({ align }) => SIDES.map((side) => align.sides.includes(side)));
      let floors = [0, 0, 0, 0];
      let laid: ReturnType<StaticMember["lay"]>[] = [];
      const layAll = () => {
        laid = list.map((member, k) =>
          member.lay(floors.map((floor, s) => (sides[k]![s] ? floor : 0))),
        );
      };
      // Whether the members' needs (or capped needs) raise a floor.
      const raise = (from: "needs" | "caps") => {
        const most = largest(
          laid.flatMap((own, k) =>
            own && !own.refused ? [{ sides: sides[k]!, needs: own[from] }] : [],
          ),
        );
        const next = floors.map((floor, s) => Math.max(floor, most[s]!));
        const rose = next.some((floor, s) => floor !== floors[s]);
        floors = next;
        return rose;
      };
      layAll();
      for (let pass = 0; raise("needs"); pass++) {
        if (pass === PASSES) raise("caps");
        layAll();
        if (pass === PASSES) break;
      }
    }
  }
}

/**
 * Lines a chart up with the others naming `group`, on `sides` (its left and
 * right by default): plot edges, whatever room their tick labels, titles,
 * legends, and marks' outside labels take. Charts line up when their boxes
 * start at the same place and have the same width (or height, for top and
 * bottom), as in a column of a dashboard.
 *
 * ```ts
 * import { alignGroup } from "herceg/layout";
 *
 * const ops = alignGroup("ops");
 * createChart(upper, { align: ops, marks: [line(metrics, { x: "time", y: "gate" })] });
 * createChart(lower, { align: ops, marks: [line(metrics, { x: "time", y: "hall" })] });
 * createChart(row, { align: alignGroup("kpis", { sides: ["top", "bottom"] }), marks });
 * ```
 */
export function alignGroup(
  group: string,
  options: { sides?: readonly ("left" | "right" | "top" | "bottom")[] } = {},
): AlignGroup {
  return new AlignGroup(group, options.sides);
}
