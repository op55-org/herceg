// What the capability rows' charts of herceg 0.1.0's corpus do in the page
// (test/compat/v0.1.0/rows.json, written by scripts/freeze-compat.mjs),
// replayed by this release: the pointer reads the same data, the arrow keys
// announce the same, and each gesture selects the same rows. Each chart is
// the frozen spec itself, its top-level options replaced as a check says,
// so that nothing of this release's fixtures fills it in. The references
// of keys.json's selections resolve here, in a mounted chart. The corpus'
// other items replay in Node (test/compat/replay.test.ts); fragment.html is
// mounted here as a page holds it.

import "./interactive.ts";
import { afterEach, describe, expect, it } from "vitest";
import { commands } from "vitest/browser";
import contracts from "../../../../test/compat/v0.1.0/contracts.json";
import keys from "../../../../test/compat/v0.1.0/keys.json";
import corpus from "../../../../test/compat/v0.1.0/rows.json";
import { compileExpression } from "../../src/data/expression.ts";
import type { SelectionStore } from "../../src/data/selection.ts";
import type { Table } from "../../src/data/table.ts";
import { type Chart, createChart } from "../../src/dom/chart.ts";
import type { Inspection } from "../../src/model/inspect.ts";
import { chartError, errorInfo } from "../../src/spec/errors.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { mount as mountFragment, unmount } from "../../src/web/mount.ts";
import { type Item, itemAt, type Pair, pixel, pixels, press } from "./contracts/pointer.ts";
import { dateTimes } from "./helpers.ts";

type Point = [label: string, row: number | null, text: string];

interface Check {
  capability: string;
  check:
    | "hover"
    | "nothing"
    | "described"
    | "fields"
    | "keys"
    | "refused"
    | "brush"
    | "click"
    | "beside";
  with?: Partial<ChartSpec>;
  at?: Pair | Item;
  points?: Point[];
  inside?: { at: Pair; points: Point[] };
  fields?: [label: string, text: string][];
  keys?: string[];
  code?: string;
  path?: string;
  /** Whether the shipped JSON Schema takes a refused check's spec. */
  valid?: boolean;
  gesture?: "brush-x" | "brush-y" | "brush-xy" | "lasso" | "click";
  x?: Pair;
  y?: Pair;
  click?: Pair | Item;
  lasso?: Pair[] | Item;
  data?: string;
  rows?: number[];
  alone?: Partial<ChartSpec>;
}

interface Row {
  name: string;
  spec: ChartSpec | null;
  describes?: string[];
  checks?: Check[];
}

const placed: { chart: Chart; host: HTMLElement }[] = [];

afterEach(() => {
  for (const { chart, host } of placed.splice(0)) {
    chart.destroy();
    host.remove();
  }
});

/** A chart of a spec in a host 600 by 400 pixels, with the tables and stores it loaded. */
function place(spec: ChartSpec) {
  const loaded = loadSpec(spec);
  const host = document.createElement("div");
  host.style.cssText = "width:600px;height:400px";
  document.body.append(host);
  const chart = createChart(host, loaded.config);
  placed.push({ chart, host });
  return { chart, tables: loaded.tables, stores: loaded.stores };
}

/** Rejects after five seconds: a chart whose loading never settles fails, not the test's timeout. */
function settled<T>(promise: Promise<T> | undefined, what: string): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not settle in 5 s`)), 5000);
  });
  return Promise.race([promise, stalled]).finally(() => clearTimeout(timer));
}

/** A chart of a spec once its code has loaded and it has drawn. */
async function mount(spec: ChartSpec) {
  const mounted = place(spec);
  await settled(mounted.chart.loading, "chart.loading");
  mounted.chart.render();
  return mounted;
}

/** What a chart of a spec refuses: the error loading it throws, or the one its `ready` rejects with. */
async function refusalOf(spec: ChartSpec): Promise<unknown> {
  let chart: Chart;
  try {
    ({ chart } = place(spec));
  } catch (error) {
    return error;
  }
  chart.on("error", () => {});
  return settled(
    chart.ready.then(
      () => undefined,
      (error: unknown) => error,
    ),
    "chart.ready",
  );
}

/** The pixel of a value pair, or under an item. */
const pixelOf = (chart: Chart, at: Pair | Item): Pair =>
  Array.isArray(at) ? pixels(chart, at) : itemAt(chart, at).at;

/** What the pointer at a pixel reads, as the chart's hover event reports it. */
async function hover(chart: Chart, at: Pair): Promise<Inspection | undefined> {
  const read: (Inspection | undefined)[] = [];
  const off = chart.on("hover", ({ inspection }) => read.push(inspection));
  press(chart, "pointermove", at);
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  off();
  return read.at(-1);
}

const pointsOf = (inspection: Inspection | undefined): Point[] =>
  inspection?.points.map((p) => [dateTimes(p.label), p.row ?? null, dateTimes(p.text)]) ?? [];

function descriptionOf(chart: Chart): string {
  const id = chart.root.getAttribute("aria-describedby")!.split(" ")[0]!;
  return dateTimes(document.getElementById(id)?.textContent ?? "");
}

/** The first two announcements of the arrow keys, from a focused chart. */
function arrowRight(chart: Chart): string[] {
  const live = chart.root.querySelector("[aria-live]")!;
  chart.root.focus();
  const said: string[] = [];
  for (let i = 0; i < 2; i++) {
    chart.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    chart.render();
    said.push(dateTimes(live.textContent ?? ""));
  }
  return said;
}

/** The rows a store's channel focus holds now: a row set's, or those its condition holds for. */
function heldRows(store: SelectionStore, source: Table): number[] | null {
  const held = store.get("focus");
  if (!held) return null;
  if (held.kind === "rows") return Array.from(held.rows.positions());
  const test = compileExpression(held.expression, source);
  return Array.from({ length: source.length }, (_, row) => row).filter((row) => test.at(row));
}

/** A closed square outline around a pixel. */
const around = ([x, y]: Pair, r = 12): Pair[] => [
  [x - r, y - r],
  [x + r, y - r],
  [x + r, y + r],
  [x - r, y + r],
  [x - r, y - r],
];

/** The pixels a check's gesture goes through: brushes at the plot's middle along the other axis. */
function pathOf(chart: Chart, check: Check): Pair[] {
  const { plot } = chart.getPanels()[0]!;
  const middle: Pair = [plot.x + plot.width / 2, plot.y + plot.height / 2];
  const { gesture, x, y, click, lasso } = check;
  if (gesture === "brush-x") return x!.map((v) => [pixel(chart, v, "x"), middle[1]]);
  if (gesture === "brush-y") return y!.map((v) => [middle[0], pixel(chart, v, "y")]);
  if (gesture === "brush-xy") return [0, 1].map((i) => pixels(chart, [x![i]!, y![i]!]));
  if (gesture === "click") return [pixelOf(chart, click!)];
  if (!Array.isArray(lasso)) return around(itemAt(chart, lasso!).anchor);
  return [...lasso, lasso[0]!].map((at) => pixels(chart, at));
}

/** Makes a check's gesture: a press and release for a click, a drag for the others. */
function gesture(chart: Chart, check: Check): void {
  const path = pathOf(chart, check);
  press(chart, "pointerdown", path[0]!);
  for (const at of path.slice(1)) press(chart, "pointermove", at);
  press(chart, "pointerup", path.at(-1)!);
}

const RUN: Record<Check["check"], (spec: ChartSpec, check: Check, row: Row) => Promise<void>> = {
  async hover(spec, check) {
    const { chart } = await mount(spec);
    expect(pointsOf(await hover(chart, pixelOf(chart, check.at!)))).toEqual(check.points);
    if (check.inside) {
      // Away first: a pointer moving within the item it reads reports no new hover.
      await hover(chart, [1, 1]);
      const inside = pointsOf(await hover(chart, pixels(chart, check.inside.at)));
      expect(inside, "inside the item").toEqual(check.inside.points);
    }
  },
  async nothing(spec, check) {
    const { chart } = await mount(spec);
    expect(pointsOf(await hover(chart, pixelOf(chart, check.at!)))).toEqual([]);
  },
  async described(spec, _, row) {
    const { chart } = await mount(spec);
    const { plot } = chart.getPanels()[0] ?? { plot: chart.root.getBoundingClientRect() };
    for (const [fx, fy] of [
      [0.25, 0.5],
      [0.5, 0.25],
      [0.75, 0.75],
    ] as const)
      expect(
        pointsOf(await hover(chart, [plot.x + plot.width * fx, plot.y + plot.height * fy])),
      ).toEqual([]);
    expect(arrowRight(chart)).toEqual(["", ""]);
    for (const part of row.describes!)
      await expect.poll(() => descriptionOf(chart), { timeout: 3000 }).toContain(part);
    expect(descriptionOf(chart)).not.toContain("arrow keys");
  },
  async fields(spec, check) {
    const { chart } = await mount(spec);
    const [point] = (await hover(chart, pixelOf(chart, check.at!)))?.points ?? [];
    expect(point?.fields?.map((f) => [f.label, f.text])).toEqual(check.fields);
  },
  async keys(spec, check) {
    const { chart } = await mount(spec);
    expect(arrowRight(chart)).toEqual(check.keys);
  },
  async refused(spec, check) {
    const error = await refusalOf(spec);
    // A valid spec refused as unsupported may draw in a later release: lifting it is no format change.
    if (error === undefined && check.code === "unsupported" && check.valid) return;
    expect(error, "refused").toBeDefined();
    const { code, path } = errorInfo(chartError(error, "validate"));
    expect({ code, path }).toEqual({ code: check.code, path: check.path });
  },
  async brush(spec, check) {
    const { chart, stores, tables } = await mount(spec);
    gesture(chart, check);
    expect(heldRows(stores.get(check.data!)!, tables.get(check.data!)!)).toEqual(check.rows);
  },
  click(spec, check, row) {
    return RUN.brush(spec, check, row);
  },
  async beside(_, check, row) {
    // Alone, the line selects rows; beside it, the mark leaves them as they are.
    const selected: (number[] | null)[] = [];
    for (const replaced of [check.alone!, check.with!]) {
      const { chart, stores, tables } = await mount({ ...row.spec!, ...replaced });
      gesture(chart, check);
      selected.push(heldRows(stores.get("samples")!, tables.get("samples")!));
    }
    expect(selected[0], "the line's rows").not.toEqual([]);
    expect(selected[0], "the line's rows").not.toBeNull();
    expect(selected[1]).toEqual(selected[0]);
  },
};

describe("herceg 0.1.0's capability rows, in the page", () => {
  for (const row of (corpus.items as unknown as Row[]).filter(({ spec }) => spec))
    describe(row.name, () => {
      for (const check of row.checks!)
        it(`${check.capability}: ${check.check}`, () =>
          RUN[check.check]({ ...row.spec!, ...check.with } as ChartSpec, check, row));
    });
});

describe("herceg 0.1.0's references, in the page", () => {
  const chartOf = async (contract: string) => {
    const { spec } = contracts.items.find((item) => item.contract === contract)!;
    return (await mount(spec as unknown as ChartSpec)).chart;
  };

  it("restores the named axis' view and limits subsequent moves of it", async () => {
    const chart = await chartOf("axis.named.view");
    expect(chart.getViewport().yAxes).toEqual({ rate: [1, 4] });
    chart.setViewport({ yAxes: { rate: [4, 6] } });
    expect(chart.getViewport().yAxes).toEqual({ rate: [3, 5] });
  });

  it("reads the brush in the units of the axis it names", async () => {
    const chart = await chartOf("axis.prices");
    expect(chart.selection).toMatchObject({ kind: "brush", yScale: "rate", y: [2, 3] });
    expect(chart.selectionOwner?.scales.map(({ scale }) => scale)).toEqual(["rate"]);
  });

  it("selects the flow between missing ends, keeping the two field names", async () => {
    const chart = await chartOf("sankey.ends");
    expect(chart.selection).toEqual({
      kind: "items",
      items: ['["flows",{"missing":"source"},{"missing":"target"}]'],
    });
  });

  for (const { name, spec, selected } of keys.items.filter((item) => "selected" in item))
    it(`${name}: the spec's selection names the same series`, async () => {
      const { chart } = await mount(spec as unknown as ChartSpec);
      const selection = chart.selection;
      expect(selection?.kind).toBe("series");
      const series = selection?.kind === "series" ? selection.series : [];
      expect(series.map((key) => chart.referenceOf("series", key as string))).toEqual(selected);
    });
});

describe("herceg 0.1.0's fragment (experimental at 0.1, frozen for reference)", () => {
  it("mounts as a page holds it, and tells the page it is ready", async () => {
    const html = await commands.readFile("../../test/compat/v0.1.0/fragment.html");
    const page = document.createElement("div");
    page.innerHTML = html;
    document.body.append(page);
    const element = page.querySelector<HTMLElement>("[data-herceg]")!;
    const ready: unknown[] = [];
    const listen = (event: Event) => ready.push((event as CustomEvent).detail);
    document.addEventListener("herceg:ready", listen);
    try {
      const chart = await mountFragment(element);
      expect(ready).toEqual([{ id: "frozen" }]);
      expect(chart.root.isConnected).toBe(true);
    } finally {
      document.removeEventListener("herceg:ready", listen);
      unmount(element);
      page.remove();
    }
  });
});
