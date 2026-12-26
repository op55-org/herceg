// Helpers shared by the browser tests.

import "./interactive.ts";
import { onTestFinished } from "vitest";
import { commands, server } from "vitest/browser";
import type { MouseInput } from "../../../../scripts/browser/commands.ts";

export { MOUSE } from "../../../../scripts/browser/mouse.ts";

import { MOUSE } from "../../../../scripts/browser/mouse.ts";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { type Chart, MountedChart } from "../../src/dom/chart.ts";
import { estimateText } from "../../src/layout/text.ts";
import type { ChartModel } from "../../src/model/model.ts";
import type { LabelsGeometry, ShapesGeometry, TextGeometry } from "../../src/scene/scene.ts";

declare module "vitest/browser" {
  interface BrowserCommands {
    accessibilityTree(root: string, states: readonly string[]): Promise<string[]>;
    bundleHerceg(format: "esm" | "iife", entry?: "index" | "layout"): Promise<string>;
    clipboard(text?: string): Promise<string | null>;
    collectGarbage(): Promise<void>;
    forcedColors(active: boolean): Promise<boolean>;
    heapUsage(): Promise<{ js: number; blink: number } | null>;
    mouse(input: MouseInput): Promise<void>;
    retainers(name: string): Promise<string | null>;
    tap(x: number, y: number): Promise<void>;
  }
}

/** The x and width of a brush outline drawn as a rectangle, "M x0 y0 H x1 V y1 H x0 Z". */
export function bandBox(outline: Element): { x: number; width: number } {
  const [x0, , x1] = (outline.getAttribute("d") ?? "").match(/-?[\d.]+/g)!.map(Number);
  return { x: x0!, width: x1! - x0! };
}

/**
 * The accessibility tree the engine gives screen readers under the one node
 * of role `root`, one node a line: `role "name"`, then its description and
 * the `states` it has, indented by depth (scripts/browser/accessibility.ts).
 * Nodes assistive technology ignores are left out.
 */
export function accessibilityTree(root: string, states: readonly string[]): Promise<string[]> {
  return commands.accessibilityTree(root, states);
}

/**
 * Moves the page's clock a second ahead until the test ends: charts refresh
 * their descriptions and captions at most once a second, so a change drawn
 * next refreshes them at once.
 */
export function passSecond(): void {
  ahead += 1000;
  if (ahead > 1000) return;
  const now = Performance.prototype.now.bind(performance);
  performance.now = () => now() + ahead;
  onTestFinished(() => {
    ahead = 0;
    delete (performance as { now?: () => number }).now;
  });
}
let ahead = 0;

/**
 * Collects garbage in the page, so that what nothing holds is gone from weak
 * references; throws if an object nothing holds survives, so that a
 * collection that did not happen is not taken for a leak.
 */
export async function collectGarbage(): Promise<void> {
  const control = new WeakRef({});
  await commands.collectGarbage();
  if (control.deref()) throw new Error("collectGarbage: the engine collected nothing");
}

/**
 * Collects garbage, a frame apart, until none of `refs` holds its object:
 * ten times between reads of them, at most `rounds` times ten. A
 * collection may leave some for the next one, under load especially, and
 * JavaScriptCore keeps what a stale pointer on the stack reaches, which a
 * later round may no longer find. Reading a reference keeps its object a
 * while (in Firefox, past many collections), hence the ten between reads.
 */
export async function collectUntilGone(
  refs: readonly WeakRef<object>[],
  rounds = 4,
): Promise<void> {
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < 10; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await collectGarbage();
    }
    if (refs.every((ref) => ref.deref() === undefined)) return;
  }
}

/**
 * What holds the objects of `refs` still alive, read from WebKit's heap
 * snapshot (scripts/browser/heap-retainers.ts): for the message of a check
 * that they are gone. Empty when all are gone, and in other engines.
 */
export async function whatHolds(refs: readonly WeakRef<object>[]): Promise<string> {
  const page = globalThis as { hercegSurvivors?: object[] };
  page.hercegSurvivors = refs.flatMap((ref) => {
    const survivor = ref.deref();
    return survivor === undefined ? [] : [survivor];
  });
  try {
    if (page.hercegSurvivors.length === 0) return "";
    return (await commands.retainers("hercegSurvivors")) ?? "";
  } finally {
    delete page.hercegSurvivors;
  }
}

/** What a chart is given in `firstKept`, which nothing else holds: its table, and a function among its options. */
export interface OwnData {
  data: ReturnType<typeof ownTable>;
  format: (value: number) => string;
}

const ownTable = () =>
  table({ t: [0, 1, 2, 3], a: [1, 2, 3, 4], b: [4, 3, 2, 1], name: ["p", "q", "r", "s"] });

/** Gives each of `count` charts data and options of its own (`give`): weak references to them, by chart. */
async function giveOwn(
  count: number,
  give: (own: readonly OwnData[]) => unknown,
): Promise<WeakRef<object>[][]> {
  const refs: WeakRef<object>[][] = [];
  const own = Array.from({ length: count }, (): OwnData => {
    const data = ownTable();
    // Reached by the function alone.
    const reached = {};
    refs.push([new WeakRef(data), new WeakRef(reached)]);
    return { data, format: (value) => (reached ? `${value}` : "") };
  });
  await give(own);
  return refs;
}

/**
 * Of `count` mounted charts that `give` gave data and options, which `read`
 * then read as a user does, and that `give` gave others since: how many
 * keep some of the first, of which a check takes `KEPT_BY_JIT` as none; and
 * what holds it, as `holding` tells.
 */
export async function firstKept(
  count: number,
  give: (own: readonly OwnData[]) => unknown,
  read: () => Promise<void>,
  holding = whatHolds,
): Promise<{ kept: number; holders: string }> {
  const first = await giveOwn(count, give);
  await read();
  // Frameworks keep what the render or two before the last gave.
  for (let i = 0; i < 5; i++) {
    await giveOwn(count, give);
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  await collectUntilGone(first.flat());
  // Asked before they are read here, which would hold them while asking.
  const holders = await holding(first.flat());
  const kept = first.filter((refs) => refs.some((ref) => ref.deref() !== undefined)).length;
  return { kept, holders };
}

/**
 * How many of a page's charts made alike may keep what the others let go
 * of: Firefox's JIT keeps what one of them held (which one depends on what
 * ran before; with the JIT off, none), so a check there makes several.
 */
export const KEPT_BY_JIT = server.browser === "firefox" ? 1 : 0;

/**
 * The options of tests that collect garbage many times: a page starved by
 * the files beside it, on a busy machine, takes seconds for one collection.
 */
export const COLLECTING = { timeout: 60_000 };

/**
 * Real mouse input, at a point of the page the browser's input lands on
 * (the test's frame is inside it).
 */
export function realMouse(input: MouseInput): Promise<void> {
  return commands.mouse(input);
}

/** Where `element` is in the page real input lands on. */
export function pageOrigin(element: Element): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
  return { x: frame.left + rect.left, y: frame.top + rect.top };
}

/**
 * `text` with dates and times as Chrome's and Firefox's `Intl` write them,
 * "Jan 1, 2026, 00:00": WebKit's joins them with "at".
 */
export const dateTimes = (text: string) => text.replace(/(\d{4}) at (\d)/g, "$1, $2");

/** The model a chart draws from, for what no public method reports. */
export function modelOf(chart: Chart): ChartModel {
  return MountedChart.modelOf(chart);
}

/** A press and release of the mouse on the middle of the item keyed `key`, where the chart drew it. */
export function clickItem(chart: Chart, key: string): void {
  const { px, py } = modelOf(chart).inspectItem(key)!.points[0]!;
  const rect = chart.root.getBoundingClientRect();
  for (const type of ["pointerdown", "pointerup"])
    chart.root.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        button: 0,
        clientX: rect.left + px,
        clientY: rect.top + py,
        pointerId: MOUSE,
      }),
    );
}

/**
 * Three flows, one missing its source and one its target, and the field
 * displays that keep both fields' missing categories: a Sankey diagram's
 * nodes `["flows",{"missing":"from"}]` and `["flows",{"missing":"to"}]`.
 */
export const missingEnds = () => ({
  flows: table({
    from: category(["Email", null, "Search"]),
    to: category(["North", "South", null]),
    count: [4, 6, 2],
  }),
  fields: [{ match: { field: ["from", "to"] }, includeMissingCategory: true, missing: "(empty)" }],
});

/**
 * The groups of what a chart's panels paint in its SVG layer, in paint
 * order (after its backgrounds; an inset's box group before its own).
 */
export function panelGroups(root: Element): Element[] {
  const children = [...root.querySelector("svg")!.children];
  // Defs and backgrounds first, guides last (the pointer's overlay is an SVG of its own).
  return children.slice(2, -1);
}

/** The text a chart's marks draw, as its scene holds it: a canvas holds no text to read. */
export function labelsOf(chart: Chart): string[] {
  return modelOf(chart)
    .scene(estimateText)
    .panels.flatMap((panel) => panel.marks)
    .flatMap((mark) =>
      mark.kind === "text"
        ? (mark as TextGeometry).labels
        : mark.kind === "labels"
          ? (mark as LabelsGeometry).items.map((item) => item.text)
          : mark.kind === "shapes"
            ? (mark as ShapesGeometry).shapes.flatMap((shape) =>
                "text" in shape ? [shape.text] : [],
              )
            : [],
    );
}
