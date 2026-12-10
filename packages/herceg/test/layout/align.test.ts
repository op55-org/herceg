// Alignment groups without a DOM: the coordinator, floors in the model's
// layouts, and static exports. Charts in a browser: test/browser/align.test.ts.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { type AlignGroup, alignGroup, type Membership } from "../../src/layout/align.ts";
import { estimateText } from "../../src/layout/text.ts";
import { columns, rows as gridRows, inset, panel as subplot } from "../../src/layout.ts";
import { line } from "../../src/marks/line.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { rangeNavigator } from "../../src/model/navigator.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import type { Scene } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { validateSpec } from "../../src/spec/validate.ts";

let named = 0;
/** A group of its own per test: the realm's coordinator outlives them. */
const fresh = (sides?: readonly ("left" | "right" | "top" | "bottom")[]) =>
  alignGroup(`test-${++named}`, sides && { sides });

/**
 * A chart in a group, drawn as a mounted chart draws (dom/chart.ts): with
 * the floors before its layout, reporting after; asked to draw again, it
 * does when the floors would move its plots.
 */
class Member {
  readonly model: ChartModel;
  readonly membership: Membership;
  asked = false;
  scene!: Scene;
  draws = 0;
  errors: string[] = [];

  constructor(config: ChartConfig & { align: AlignGroup }, width = 600, height = 240) {
    this.model = new ChartModel(
      { locale: "en-US", timeZone: "UTC", ...config },
      undefined,
      staticCompilers(),
    );
    this.model.setSize(width, height, 1);
    // The rows from 0, until a pan shows those left of it.
    if (config.marks.some((mark) => (mark as { table?: unknown }).table === metrics))
      this.model.setView("x", "", [0, 49]);
    this.membership = config.align.join({ invalidate: () => (this.asked = true) });
    this.draw();
  }

  draw(): void {
    this.draws++;
    this.model.alignFloors = this.membership.floors();
    this.scene = this.model.scene(estimateText);
    const laid = this.model.aligned!;
    const refusal = this.membership.report(laid);
    if (refusal) this.errors.push(refusal.message);
  }

  /** Draws if asked and the floors move its plots; whether it drew. */
  frame(): boolean {
    if (!this.asked) return false;
    this.asked = false;
    if (!this.membership.moves(this.model.aligned)) return false;
    this.draw();
    return true;
  }

  get plot() {
    return this.scene.panels[0]!.plot;
  }
  get margins() {
    return marginsOf(this.scene);
  }
}

/** The margins of a scene's plots' envelope: left, right, top, bottom. */
function marginsOf(scene: Scene): number[] {
  const plots = scene.panels.map((p) => p.plot);
  const { width, height } = scene;
  return [
    Math.min(...plots.map((p) => p.x)),
    width - Math.max(...plots.map((p) => p.x + p.width)),
    Math.min(...plots.map((p) => p.y)),
    height - Math.max(...plots.map((p) => p.y + p.height)),
  ];
}

/** A chart laid out once at `floors`: its plots' margins, those the model measured, and what it refused. */
function layAt(config: ChartConfig, floors: readonly number[], width: number, height: number) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  model.alignFloors = floors;
  const scene = model.scene(estimateText);
  const { drawn, refused } = model.aligned!;
  return { margins: marginsOf(scene), drawn, refused };
}

/** The end of a task: the group asks its members to draw then. */
const taskEnd = () => Promise.resolve();

/** Frames until no member is asked to draw: how many drew anything. */
async function settle(members: readonly Member[]): Promise<number> {
  let frames = 0;
  for (let i = 0; i < 20; i++) {
    await taskEnd();
    if (!members.some((m) => m.asked)) break;
    if (members.map((m) => m.frame()).includes(true)) frames++;
  }
  return frames;
}

// Rows far to the left, which pans show: each end label written in full is wider.
const rows = [-1e17, -1e15, -1e13, -1e11, -1e9, -1e7, ...Array.from({ length: 50 }, (_, i) => i)];
const full = { format: { number: ",.0f" } } as const;
const metrics = table({
  t: rows,
  gate: rows.map((i) => 40 + 30 * Math.sin(i / 5)),
  hall: rows.map((i) => 400 + 300 * Math.cos(i / 7)),
});
/** A1's charts: the upper names its series outside the plot, the lower does not. */
const upper = (align: AlignGroup): ChartConfig & { align: AlignGroup } => ({
  align,
  x: full,
  marks: [
    line(metrics, {
      x: "t",
      y: ["gate", "hall"],
      labels: { at: "last", place: { outside: true, room: 64 } },
    }),
  ],
});
const lower = (align: AlignGroup): ChartConfig & { align: AlignGroup } => ({
  align,
  x: full,
  marks: [line(metrics, { x: "t", y: "gate" })],
});

describe("alignGroup", () => {
  it("names a group and the sides it lines up, left and right by default", async () => {
    expect(alignGroup("ops").toJSON()).toEqual({ group: "ops", sides: ["left", "right"] });
    expect(alignGroup("kpis", { sides: ["top", "bottom"] }).sides).toEqual(["top", "bottom"]);
  });

  it("refuses an empty name, unknown sides, and sides named twice", async () => {
    expect(() => alignGroup("")).toThrow(
      'align.group: expected a name; received ""; name the group the charts share, such as "ops"',
    );
    expect(() => alignGroup("ops", { sides: ["left", "x" as "left"] })).toThrow(
      'align.sides[1]: expected "left", "right", "top", or "bottom"; received "x"; name the plot\'s edges, not its axes',
    );
    expect(() => alignGroup("ops", { sides: ["left", "left"] })).toThrow(
      'align.sides: names "left" twice; list each side once',
    );
  });
});

describe("the coordinator", () => {
  it("ends a chain of raises two members make in every task in a final fit", async () => {
    const group = fresh(["left"]);
    const asked = new Set<number>();
    const members = [0, 1].map((k) => group.join({ invalidate: () => asked.add(k) }));
    // Each needs a pixel more than the floor it drew at, up to its cap.
    const report = (member: Membership, fresh = false) =>
      member.report({
        needs: [Math.min(100, member.floors()[0]! + 1), 0, 0, 0],
        caps: [100, 0, 0, 0],
        fresh,
      });
    for (const member of members) report(member, true);
    for (let task = 0; task < 12; task++) {
      await taskEnd();
      if (asked.size === 0) break;
      const now = [...asked];
      asked.clear();
      for (const k of now) report(members[k]!);
    }
    expect(members[0]!.floors()[0]).toBe(100);
    expect(asked.size).toBe(0);
  });
});

describe("lining up", () => {
  it("lines up A1's plots, which the upper's outside labels move apart alone", async () => {
    const alone = [new Member(upper(fresh())), new Member(lower(fresh()))];
    expect(alone[0]!.plot.width).toBeLessThan(alone[1]!.plot.width - 40);
    const ops = fresh();
    const pair = [new Member(upper(ops)), new Member(lower(ops))];
    await settle(pair);
    expect(pair[1]!.plot.x).toBe(pair[0]!.plot.x);
    expect(pair[1]!.plot.width).toBe(pair[0]!.plot.width);
    // The upper keeps its own margins: the floors are its needs.
    expect(pair[0]!.plot).toEqual(alone[0]!.plot);
  });

  it("stays lined up after pans that widen an end label, more than four in a row", async () => {
    const ops = fresh();
    const pair = [new Member(upper(ops)), new Member(lower(ops))];
    await settle(pair);
    let last = pair[0]!.margins[0]!;
    let widened = 0;
    for (const end of [1e7, 1e9, 1e11, 1e13, 1e15, 1e17]) {
      const panned = pair[1]!;
      panned.model.setView("x", "", [-end, 0]);
      panned.draw();
      const frames = await settle(pair);
      expect(frames).toBeLessThanOrEqual(2);
      expect(pair[1]!.margins.slice(0, 2)).toEqual(pair[0]!.margins.slice(0, 2));
      if (pair[0]!.margins[0]! > last) widened++;
      last = pair[0]!.margins[0]!;
    }
    expect(widened).toBeGreaterThan(4);
  });

  it("lines up ten charts in a column, each pan widening an end label", async () => {
    const ops = fresh();
    const column = Array.from({ length: 10 }, (_, k) =>
      k % 2 ? new Member(upper(ops)) : new Member(lower(ops)),
    );
    await settle(column);
    for (const end of [1e7, 1e9, 1e11, 1e13, 1e15, 1e17]) {
      const panned = column[3]!;
      panned.model.setView("x", "", [-end, 0]);
      panned.draw();
      expect(await settle(column)).toBeLessThanOrEqual(2);
      const edges = column.map((m) => m.margins.slice(0, 2).join());
      expect(new Set(edges).size).toBe(1);
    }
    // Steady: a frame of every member, the floors unchanged, asks nothing.
    for (const member of column) member.draw();
    await taskEnd();
    expect(column.some((m) => m.asked)).toBe(false);
  });

  it("lets floors shrink when a member leaves, and keeps none of them", async () => {
    const ops = fresh();
    const [wide, plain] = [new Member(upper(ops)), new Member(lower(ops))];
    await settle([wide, plain]);
    const aligned = plain.plot.width;
    wide.membership.leave();
    await taskEnd();
    expect(plain.asked).toBe(true);
    await settle([plain]);
    expect(plain.plot.width).toBeGreaterThan(aligned + 40);
    // Its history kept its own needs, not the floors it drew at.
    plain.model.alignFloors = undefined;
    expect(plain.model.scene(estimateText).panels[0]!.plot.width).toBe(plain.plot.width);
  });

  it("takes floors again from needs in a new epoch: a member's new size", async () => {
    const ops = fresh();
    const [a, b] = [new Member(upper(ops), 600), new Member(lower(ops), 600)];
    await settle([a, b]);
    a.model.setSize(900, 240, 1);
    a.draw();
    await settle([a, b]);
    expect(b.margins.slice(0, 2)).toEqual(a.margins.slice(0, 2));
  });

  it("refuses floors that leave a plot under 10 pixels, once an epoch, keeping its own margins", async () => {
    const ops = fresh();
    const wide = new Member(
      {
        ...lower(ops),
        y: { title: "a title" },
        marks: [
          line(metrics, {
            x: "t",
            y: "hall",
            labels: { at: "last", place: { outside: true, room: 220 } },
          }),
        ],
      },
      600,
    );
    const narrow = new Member(lower(ops), 260);
    await settle([wide, narrow]);
    expect(narrow.errors).toHaveLength(1);
    expect(narrow.errors[0]).toMatch(
      /^align: the group "test-\d+" asks for \d+ px of margins, which leaves this chart's plot \d+ px wide; it keeps its own margins until the group changes; widen the chart, or take it out of the group$/,
    );
    expect(narrow.plot.width).toBeGreaterThan(150);
    narrow.draw();
    expect(narrow.errors).toHaveLength(1);
    // Widened, it lines up in the epoch its new size starts, though the floors stay.
    narrow.model.setSize(600, 240, 1);
    narrow.draw();
    await settle([wide, narrow]);
    expect(narrow.margins.slice(0, 2)).toEqual(wide.margins.slice(0, 2));
  });

  it("refuses floors that leave a plot under 10 pixels beside the chart's own margins", async () => {
    const left = fresh(["left"]);
    const roomy = new Member({ ...lower(left), y: { room: 170 } }, 600);
    const labelled = new Member(
      {
        ...lower(left),
        marks: [
          line(metrics, {
            x: "t",
            y: "gate",
            labels: { at: "last", place: { outside: true, room: 110 } },
          }),
        ],
      },
      260,
    );
    await settle([roomy, labelled]);
    expect(labelled.errors).toHaveLength(1);
    expect(labelled.errors[0]).toMatch(/which leaves this chart's plot \d px wide/);
    expect(labelled.plot.width).toBeGreaterThan(80);
  });

  it("lays a chart refusing floors along one axis out as its own along the other too", () => {
    const labelled: ChartConfig = {
      title: "Gate",
      marks: [
        line(metrics, {
          x: "t",
          y: "gate",
          labels: { at: "last", place: { outside: true, room: 110 } },
        }),
      ],
    };
    const own = layAt(labelled, [0, 0, 0, 0], 260, 240);
    const refusing = layAt(labelled, [180, 0, own.margins[2]! + 50, 0], 260, 240);
    expect(refusing.refused?.[2]).toBe("wide");
    expect(refusing.margins).toEqual(own.margins);
  });

  it("replans both axes when vertical floors make horizontal placement fail", () => {
    const config: ChartConfig = {
      panels: panels(columns([1, 1], [subplot({ id: "p" }), subplot({ id: "q" })])),
      marks: [line(table({ x: [0, 1], y: [0, 1] }), { x: "x", y: "y", panel: "*" })],
      y: {
        domain: [0, 1],
        nice: false,
        format: (v) => (v === 0.5 ? "A very long label for the intermediate tick" : String(v)),
      },
    };
    const own = layAt(config, [0, 0, 0, 0], 480, 300);
    const refusing = layAt(config, [0, 0, 60, 100], 480, 300);
    expect(refusing.refused?.[2]).toBe("wide");
    expect(refusing.margins).toEqual(own.margins);
  });

  it.each([false, true])(
    "restores margin history after refusing floors (previous scene: %s)",
    (previous) => {
      const start = Date.UTC(2026, 8, 28, 9);
      const config: ChartConfig = {
        legend: false,
        locale: "en-US",
        timeZone: "UTC",
        marks: [line(table({ t: time([start, start + 1]), v: [0, 1] }), { x: "t", y: "v" })],
      };
      const own = layAt(config, [0, 0, 0, 0], 480, 240);
      const model = new ChartModel(config, undefined, staticCompilers());
      model.setSize(480, 240, 1);
      if (previous) model.scene(estimateText);
      model.alignFloors = [430, 0, 0, 0];
      const refusing = model.scene(estimateText);
      expect(model.aligned!.refused?.[2]).toBe("wide");
      expect.soft(marginsOf(refusing)).toEqual(own.margins);
      model.alignFloors = [0, 0, 0, 0];
      expect(marginsOf(model.scene(estimateText))).toEqual(own.margins);
    },
  );

  it("refuses floors that facets' columns or rows have no room for", () => {
    const sides = table({ t: [0, 1, 0, 1], v: [1, 2, 3, 4], side: ["a", "a", "b", "b"] });
    const faceted = (by: "column" | "row"): ChartConfig => ({
      facet: facet({ [by]: "side" }),
      marks: [line(sides, { x: "t", y: "v" })],
    });
    for (const [by, floors, along] of [
      ["column", [150, 30, 0, 0], "wide"],
      ["row", [0, 0, 60, 80], "tall"],
    ] as const) {
      const own = layAt(faceted(by), [0, 0, 0, 0], 260, 180);
      const refusing = layAt(faceted(by), floors, 260, 180);
      expect(refusing.refused?.[2]).toBe(along);
      expect(refusing.margins).toEqual(own.margins);
    }
  });

  it("keeps a navigator's strip under facets moved in for top and bottom floors", () => {
    const config: ChartConfig = {
      facet: facet({ column: "side" }),
      navigator: rangeNavigator(),
      marks: [
        line(table({ t: [0, 1, 0, 1], v: [1, 2, 3, 4], side: ["a", "a", "b", "b"] }), {
          x: "t",
          y: "v",
        }),
      ],
    };
    // The strip is a panel of the scene: the model measures the plots' envelope.
    const own = layAt(config, [0, 0, 0, 0], 400, 240);
    const floors = [0, 0, own.drawn[2]! + 80, own.drawn[3]!];
    const floored = layAt(config, floors, 400, 240);
    expect(floored.refused).toBeUndefined();
    expect(floored.drawn.slice(2)).toEqual(floors.slice(2));
  });

  it("keeps its needs while a change of view plays, whatever labels pass", () => {
    const chart = new Member(lower(fresh()));
    const own = chart.model.aligned!.needs[0]!;
    chart.model.alignFloors = [own + 20, 0, 0, 0];
    chart.model.scene(estimateText);
    expect(chart.model.aligned!.needs[0]).toBe(own);
    // Passing through the far left rows, whose end labels are wider.
    chart.model.setTransitionDomains({ x: [rows[0]!, 49], y: null, yRight: null });
    chart.model.scene(estimateText);
    expect(chart.model.aligned!.needs[0]).toBe(own);
    chart.model.setTransitionDomains(null);
    chart.model.scene(estimateText);
    expect(chart.model.aligned!.needs[0]).toBe(own);
  });

  it("lines up top and bottom when named", async () => {
    const kpis = fresh(["top", "bottom"]);
    const titled = new Member({ ...lower(kpis), title: "Gate" }, 300, 200);
    const plain = new Member(lower(kpis), 300, 200);
    await settle([titled, plain]);
    expect(plain.margins.slice(2)).toEqual(titled.margins.slice(2));
    expect(plain.plot.x).toBe(new Member(lower(fresh(["top"])), 300, 200).plot.x);
  });

  it("lines up the envelope of facets and subplots", async () => {
    const ops = fresh();
    const faceted = new Member({
      align: ops,
      facet: facet({ column: "side" }),
      marks: [
        line(table({ t: [0, 1, 0, 1], v: [1, 2, 300000, 4], side: ["a", "a", "b", "b"] }), {
          x: "t",
          y: "v",
        }),
      ],
    });
    const plots = new Member({
      align: ops,
      panels: panels(columns([1, 1], [subplot({ id: "p" }), subplot({ id: "q" })])),
      marks: [
        line(metrics, { x: "t", y: "gate", panel: "p" }),
        line(metrics, { x: "t", y: "hall", panel: "q" }),
      ],
    });
    const plain = new Member(lower(ops));
    await settle([faceted, plots, plain]);
    const edges = [faceted, plots, plain].map((m) => m.margins.slice(0, 2));
    expect(edges[1]).toEqual(edges[0]);
    expect(edges[2]).toEqual(edges[0]);
  });
});

describe("layouts of cells", () => {
  const subplots = (align: AlignGroup, widths: Parameters<typeof columns>[0] = [1, 1]) =>
    new Member({
      align,
      x: full,
      panels: panels(columns(widths, [subplot({ id: "p" }), subplot({ id: "q" })])),
      marks: [
        line(metrics, { x: "t", y: "gate", panel: "p" }),
        line(metrics, { x: "t", y: "hall", panel: "q" }),
      ],
    });
  const wide = (align: AlignGroup) =>
    new Member({
      ...upper(align),
      marks: [
        line(metrics, {
          x: "t",
          y: "hall",
          labels: { at: "last", place: { outside: true, room: 120 } },
        }),
      ],
    });

  it("keep their own needs under the floors, and shrink back when the group lets them", async () => {
    const ops = fresh();
    const [cells, other] = [subplots(ops), wide(ops)];
    await settle([cells, other]);
    expect(cells.margins.slice(0, 2)).toEqual(other.margins.slice(0, 2));
    const floor = cells.margins[1]!;
    expect(cells.model.aligned!.needs[1]).toBeLessThan(floor - 40);
    other.membership.leave();
    await settle([cells]);
    expect(cells.margins[1]).toBe(cells.model.aligned!.needs[1]);
    expect(cells.margins[1]).toBeLessThan(floor - 40);
  });

  it("keep what they needed of their own while a change of view plays", () => {
    const cells = subplots(fresh());
    // A pan to the far left widens the first end label, which the layout keeps.
    cells.model.setView("x", "", [rows[0]!, 49]);
    cells.model.alignFloors = [0, 0, 0, 0];
    cells.model.scene(estimateText);
    cells.model.setView("x", "", [0, 49]);
    cells.model.scene(estimateText);
    const grown = cells.model.aligned!.needs[0]!;
    expect(grown).toBeGreaterThan(cells.margins[0]! - 1);
    cells.model.setTransitionDomains({ x: [0, 49], y: null, yRight: null });
    cells.model.alignFloors = [grown + 80, 0, 0, 0];
    cells.model.scene(estimateText);
    expect(cells.model.aligned!.needs[0]).toBe(grown);
  });

  it("refuse floors their fixed tracks cannot hold, keeping their own room, joining first or last", async () => {
    // Its tracks leave room after them, which is its own: a wider left
    // floor would move them into it.
    const roomy = (align: AlignGroup) => new Member({ ...lower(align), y: { room: 170 } });
    for (const first of [true, false]) {
      const ops = fresh();
      const other = first ? undefined : roomy(ops);
      if (other) await settle([other]);
      const cells = subplots(ops, [{ px: 150 }, { px: 150 }]);
      const members = [cells, other ?? roomy(ops)];
      await settle(members);
      expect(cells.errors).toHaveLength(1);
      expect(cells.errors[0]).toMatch(/^align: the group "test-\d+" asks for \d+ px of margins/);
      // It keeps its own margins, what its tracks leave over among them.
      expect(cells.margins).toEqual(cells.model.aligned!.needs);
    }
  });
});

describe("top and bottom in layouts", () => {
  const kpiCells = (
    align: AlignGroup,
    rows: Parameters<typeof columns>[0],
    insets: Parameters<typeof subplot>[1] = undefined,
  ) =>
    new Member(
      {
        align,
        x: full,
        panels: panels(gridRows(rows, [subplot({ id: "p" }), subplot({ id: "q" }, insets)])),
        marks: [
          line(metrics, { x: "t", y: "gate", panel: "p" }),
          line(metrics, { x: "t", y: "hall", panel: "q" }),
          ...(insets ? [line(metrics, { x: "t", y: "gate", panel: "zoom" })] : []),
        ],
      },
      600,
      400,
    );
  const titled = (align: AlignGroup) =>
    new Member({ ...lower(align), title: "A title\nover\nthe plot" }, 600, 400);

  it("keep an inset placed in the chart's coordinates where it was", async () => {
    const at = {
      x: { fraction: 0.5, frame: "chart" },
      y: { fraction: 0.3, frame: "chart" },
    } as const;
    const zoom = [inset("zoom", { place: { at }, height: { fraction: 0.45 } })];
    const alone = kpiCells(fresh(["top", "bottom"]), [1, 1], zoom);
    const before = alone.scene.panels.find((p) => p.key === "zoom")!.plot;
    const kpis = fresh(["top", "bottom"]);
    const aligned = kpiCells(kpis, [1, 1], zoom);
    const other = titled(kpis);
    await settle([aligned, other]);
    expect(aligned.margins[2]).toBe(other.margins[2]);
    expect(aligned.margins[2]).toBeGreaterThan(alone.margins[2]! + 10);
    const box = aligned.scene.panels.find((p) => p.key === "zoom")!.plot;
    // Its box's top is 60% down the chart, as without the group.
    expect(box.y).toBeCloseTo(before.y, 6);
  });

  it("refuse floors their fixed rows cannot hold, lining the others up with them", async () => {
    const kpis = fresh(["top", "bottom"]);
    const fixed = kpiCells(kpis, [{ px: 80 }, { px: 80 }]);
    const other = titled(kpis);
    await settle([fixed, other]);
    // Its rows leave room under them, which is its need there: a taller top
    // leaves too little for both.
    expect(fixed.errors).toHaveLength(1);
    expect(fixed.errors[0]).toMatch(
      /px tall; it keeps its own margins until the group changes; make the chart taller/,
    );
    expect(other.margins[3]).toBe(fixed.margins[3]);
    expect(fixed.margins[3]).toBeGreaterThan(100);
  });
});

describe("static exports", () => {
  it("line up the members of a group in one PDF call", async () => {
    const ops = fresh();
    const configs = [upper(ops), lower(ops)].map((config) => ({
      ...config,
      width: 600,
      height: 240,
    }));
    const lay = configs.map((config) => {
      const model = new ChartModel(config);
      model.setSize(600, 240, 1);
      let scene: Scene | undefined;
      return {
        align: config.align,
        lay: (floors: readonly number[]) => {
          model.alignFloors = floors;
          scene = model.scene(estimateText);
          return model.aligned;
        },
        plot: () => scene!.panels[0]!.plot,
      };
    });
    ops.lineUp(lay);
    expect(lay[1]!.plot().x).toBe(lay[0]!.plot().x);
    expect(lay[1]!.plot().width).toBe(lay[0]!.plot().width);
    const pdf = renderToPDF(configs);
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
  });
});

describe("specs", () => {
  it("load a group's name, or a group with sides", async () => {
    const named = loadSpec({ version: 1, marks: [], align: "ops" }).config.align;
    expect(named?.toJSON()).toEqual({ group: "ops", sides: ["left", "right"] });
    const sided = loadSpec({ version: 1, marks: [], align: { group: "kpis", sides: ["top"] } });
    expect(sided.config.align?.toJSON()).toEqual({ group: "kpis", sides: ["top"] });
  });

  it("refuse what alignGroup refuses, in the spec's spelling", async () => {
    const refusal = (align: unknown) => {
      try {
        validateSpec({ version: 1, marks: [], align });
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(refusal("")).toBe(
      'align.group: expected a name; received ""; name the group the charts share, such as "ops"',
    );
    expect(refusal({ group: "ops", sides: ["left", "x"] })).toBe(
      'align.sides[1]: expected "left", "right", "top", or "bottom"; received "x"; name the plot\'s edges, not its axes',
    );
    expect(refusal({ group: "ops", sides: ["top", "top"] })).toBe(
      'align.sides: names "top" twice; list each side once',
    );
    expect(refusal({ sides: ["top"] })).toBe("align.group: required");
  });
});
