// Alignment groups: a steady scene of a chart in a group of ten against the
// same chart alone, and the work a column of ten does to line up after pans
// that widen an end label: scenes drawn and frames taken (passes).

import { table } from "../../src/data/table.ts";
import { type AlignGroup, alignGroup, type Membership } from "../../src/layout/align.ts";
import { estimateText } from "../../src/layout/text.ts";
import { line } from "../../src/marks/line.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { measure } from "./shared.ts";

// Rows far to the left, which pans show: each end label written in full is wider.
const rows = [
  -1e20,
  -1e19,
  -1e18,
  -1e17,
  -1e16,
  -1e15,
  ...Array.from({ length: 500 }, (_, i) => i),
];
const metrics = table({
  t: rows,
  gate: rows.map((i) => 40 + 30 * Math.sin(i / 5)),
  hall: rows.map((i) => 400 + 300 * Math.cos(i / 7)),
});
const full = { format: { number: ",.0f" } } as const;
/** Every other chart names its series outside its plot, and every third has a y title. */
const config = (k: number): ChartConfig => ({
  x: full,
  ...(k % 3 === 0 && { y: { title: "Requests" } }),
  marks: [
    line(metrics, {
      x: "t",
      y: k % 2 ? ["gate", "hall"] : "gate",
      ...(k % 2 === 1 && { labels: { at: "last", place: { outside: true, room: 64 } } }),
    }),
  ],
});

/** A chart of the group as a mounted one draws: floors before its layout, its report after. */
class Member {
  readonly model: ChartModel;
  readonly membership: Membership | undefined;
  asked = false;
  scenes = 0;

  constructor(config: ChartConfig, group: AlignGroup | undefined) {
    this.model = new ChartModel(config, undefined, staticCompilers());
    this.model.setSize(600, 200, 1);
    this.model.setView("x", "", [0, 499]);
    this.membership = group?.join({ invalidate: () => (this.asked = true) });
  }

  draw(): void {
    this.scenes++;
    this.model.alignFloors = this.membership?.floors();
    this.model.scene(estimateText);
    if (this.membership && this.model.aligned) this.membership.report(this.model.aligned);
  }

  /** A frame: drawn if asked and the floors move its plot. */
  frame(): boolean {
    if (!this.asked) return false;
    this.asked = false;
    if (!this.membership!.moves(this.model.aligned)) return false;
    this.draw();
    return true;
  }
}

/** Frames until no member draws again; the group asks its members once a task ends. */
async function settle(column: readonly Member[]): Promise<number> {
  let frames = 0;
  for (;;) {
    await Promise.resolve();
    if (!column.some((m) => m.asked)) return frames;
    if (column.map((m) => m.frame()).includes(true)) frames++;
  }
}

/** The plot's left edge of a member's last scene. */
const leftOf = (member: Member) => member.model.panels()[0]!.plot.x;

export async function run(): Promise<void> {
  const alone = new Member(config(1), undefined);
  measure("align: a scene of a chart alone", () => alone.draw());
  const group = alignGroup("bench");
  const column = Array.from({ length: 10 }, (_, k) => new Member(config(k), group));
  for (const member of column) member.draw();
  await settle(column);
  const member = column[1]!;
  measure("align: a scene of the chart in a group of ten", () => member.draw());
  await Promise.resolve();
  if (column.some((m) => m.asked))
    throw new Error("bench:core align: a steady scene asked others to draw");

  // Six pans in a row of a chart without a y title, each widening its first
  // x label past the group's left floor.
  const fresh = Array.from({ length: 10 }, (_, k) => new Member(config(k), alignGroup("pans")));
  for (const m of fresh) m.draw();
  await settle(fresh);
  const before = fresh.reduce((sum, m) => sum + m.scenes, 0);
  const frames: number[] = [];
  for (const end of [1e15, 1e16, 1e17, 1e18, 1e19, 1e20]) {
    const floor = leftOf(fresh[0]!);
    fresh[2]!.model.setView("x", "", [-end, 0]);
    fresh[2]!.draw();
    frames.push(await settle(fresh));
    if (!(leftOf(fresh[0]!) > floor))
      throw new Error(`bench:core align: the pan to ${-end} raised no floor`);
  }
  const scenes = fresh.reduce((sum, m) => sum + m.scenes, 0) - before;
  console.log(
    `${"align: six widening pans in a column of ten".padEnd(48)} ${scenes} scenes, frames ${frames.join(" ")}`,
  );
}
