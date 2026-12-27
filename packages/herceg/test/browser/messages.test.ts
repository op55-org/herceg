// A chart given every one of its words says none of its own: what is written
// around the places of each comes in brackets, the data's names are Greek,
// and what is left of all a chart shows, names, and says through its main
// gestures, what fills the places included, holds no English.
import { expect, onTestFinished } from "vitest";
import { table } from "../../src/data/table.ts";
import type { Chart } from "../../src/dom/chart.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { graph } from "../../src/marks/graph.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { facet } from "../../src/model/facet.ts";
import { rangeNavigator } from "../../src/model/navigator.ts";
import type { ChartMessages } from "../../src/spec/messages.ts";
import { GERMAN } from "../fixtures/german-messages.ts";
import { contractTest } from "../helpers/contracts.ts";
import { until } from "./frames.ts";
import { labelsOf } from "./helpers.ts";
import { mounting } from "./mounted.ts";

const mount = mounting(600, 400);

const around = (text: string) => text.replace(/[^{}]+(?![^{}]*\})/g, "⟦$&⟧");
const bracketed = (message: object | string): unknown =>
  typeof message === "string"
    ? around(message)
    : Object.fromEntries(Object.entries(message).map(([form, text]) => [form, around(text)]));
const messages = Object.fromEntries(
  Object.entries(GERMAN).map(([key, message]) => [key, bracketed(message)]),
) as ChartMessages;

/** The Latin words of `text` outside brackets. */
const english = (text: string) => text.replace(/⟦[^⟦⟧]*⟧/g, " ").match(/[a-z]{2,}/gi) ?? [];

/** Every text and accessible name under `root` now. */
function words(root: Element): string[] {
  return [root, ...root.querySelectorAll("*:not(style)")].flatMap((element) => [
    ...["title", "aria-label", "aria-description", "aria-valuetext"].flatMap(
      (name) => element.getAttribute(name) ?? [],
    ),
    ...[...element.childNodes].flatMap((node) =>
      node.nodeType === 3 ? (node.nodeValue ?? "") : [],
    ),
  ]);
}

/** What the live regions under a chart say from now on. */
function heard(chart: Chart): string[] {
  const said: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      const element = target instanceof Element ? target : target.parentElement;
      const live = element?.closest("[aria-live]");
      if (live?.textContent) said.push(live.textContent);
    }
  });
  observer.observe(chart.root, { subtree: true, childList: true, characterData: true });
  onTestFinished(() => observer.disconnect());
  return said;
}

/** Whether message `key` is among what was said, whatever its parts. */
function says(said: readonly string[], key: keyof typeof GERMAN): boolean {
  const message = GERMAN[key];
  const text = typeof message === "string" ? message : message.other;
  return said.some((one) => text.split(/\{\w+\}/).every((piece) => one.includes(piece)));
}

const press = (target: Element, key: string, shiftKey = false) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true }));
const button = (chart: Chart, name: string) =>
  [...chart.root.querySelectorAll("button")].find((one) =>
    one.getAttribute("aria-label")?.includes(name),
  )!;

contractTest(
  "messages.spoken",
  async () => {
    const rows = Array.from({ length: 24 }, (_, i) => i);
    const data = table({
      x: rows.map((i) => i % 6),
      y: rows.map((i) => (i === 4 ? Number.NaN : (i * 7) % 11)),
      k: rows.map((i) => (i % 12 < 6 ? "α" : "β")),
      g: rows.map((i) => (i < 12 ? "γ" : "δ")),
    });
    const chart = await mount({
      marks: [line(data, { x: "x", y: "y", series: "k", tooltip: { total: true } })],
      facet: facet("g"),
      interaction: { brush: "x", zoom: "x" },
      navigator: rangeNavigator(),
      omissionCaption: true,
      messages,
    });
    const said = heard(chart);
    const { root } = chart;
    root.focus();
    const slider = root.querySelector("[role=slider]")!;
    for (const gesture of [
      ...["ArrowRight", "ArrowDown", "ArrowDown", "i"].map((key) => () => press(root, key)),
      () => press(root, "ArrowRight", true),
      () => press(root, "Escape"),
      () => button(chart, "α").click(),
      () => button(chart, "α").click(),
      () => press(slider, "ArrowRight"),
    ]) {
      gesture();
      // What it says is heard before the next says something else.
      await Promise.resolve();
    }
    // The navigator says where it is once keys settle.
    await until(() => says(said, "showing"));
    for (const key of [
      ...(["at", "rank", "allSeriesAt", "rangeSelected", "zoomSelectionKeys"] as const),
      ...(["selectionCleared", "hidden", "shown"] as const),
    ])
      expect(says(said, key), key).toBe(true);
    expect(words(root).flatMap(english)).toEqual([]);
    expect(said.flatMap(english)).toEqual([]);

    // Points on categories count what they draw themselves.
    const points = table({ x: ["α", "β"], y: [1, 2] });
    const scatter = await mount({ marks: [point(points, { x: "x", y: "y" })], messages });
    expect(words(scatter.root).flatMap(english)).toEqual([]);

    // Other messages reach what is on screen, and leave the focus where it is.
    const entry = button(chart, "α");
    entry.focus();
    chart.update({ messages: { hide: "– {name}" } });
    chart.render();
    expect(document.activeElement).toBe(entry);
    expect(entry.title).toBe("– α");
    expect(slider.getAttribute("aria-label")).toBe("Start of the shown range");
  },
  "lines and points, their legend, keys, selections, navigator, and omissions",
);

contractTest(
  "messages.spoken.controls",
  async () => {
    const links = table({ a: ["α", "β"], b: ["β", "γ"] });
    const leaves = table({ p: ["α", "α", "β"], q: ["γ", "δ", "ε"], v: [3, 2, 4] });
    const places = table({ λ: [0, 10], φ: [0, 10], z: [1, 2] });
    const drawn = [
      {
        marks: [geopoint(places, { longitude: "λ", latitude: "φ" })],
        interaction: { zoom: true, brush: "lasso" },
      },
      {
        marks: [graph(links, { source: "a", target: "b" })],
        interaction: { zoom: true, drag: true },
      },
      {
        marks: [treemap(leaves, { path: ["p", "q"], value: "v" })],
        interaction: { zoom: true },
        drillRoot: ["α"],
      },
      { marks: [point3d(places, { x: "λ", y: "φ", z: "z" })] },
    ] as const;
    for (const options of drawn) {
      // Too narrow for a row of buttons, the toolbar is a menu.
      for (const width of [600, 120]) {
        const chart = await mount({ ...options, messages } as never, width);
        const toolbar = chart.root.querySelector("[role=toolbar]")!;
        const { type } = options.marks[0].spec;
        expect(toolbar.querySelectorAll("button").length, type).toBeGreaterThan(1);
        const said = heard(chart);
        for (const tool of toolbar.querySelectorAll("button")) {
          tool.click();
          await Promise.resolve();
        }
        await until(() => said.length > 0);
        // Families' own summaries are English.
        const summary = chart.root.querySelector("[id$=-description]")!.textContent!;
        expect(summary).toContain("⟧");
        const controls = [toolbar, ...chart.root.querySelectorAll("nav")];
        expect([...controls.flatMap(words), ...labelsOf(chart)].flatMap(english), type).toEqual([]);
        if (type !== "treemap") expect(said.flatMap(english), type).toEqual([]);
      }
    }
  },
  "the controls of maps, networks, trees, and 3D charts",
);
