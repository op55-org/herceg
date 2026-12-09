// Hydrating server markup: the runtime takes over the nodes
// `renderToSnapshot` wrote and draws again only what differs.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { hydrateChart, hydration } from "../../src/dom/hydrate.ts";
import { legend } from "../../src/guides/options.ts";
import { columns, inset, panel } from "../../src/layout.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToSnapshot } from "../../src/render/snapshot.ts";
import type { ChartSnapshot } from "../../src/render/snapshot-format.ts";
import { ChartError, errorInfo } from "../../src/spec/errors.ts";
import { VERSION } from "../../src/version.ts";
import { MOUSE } from "./helpers.ts";
import { hasWebGL2 } from "./webgl.ts";

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:640px;height:320px";
  document.body.append(host);
});

afterEach(() => {
  host.remove();
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function options(): ChartOptions {
  const start = Date.UTC(2026, 0, 1);
  const data = table({
    t: time(Float64Array.from({ length: 24 }, (_, i) => start + i * 3_600_000)),
    a: Float64Array.from({ length: 24 }, (_, i) => 10 + Math.sin(i / 3) * 4),
    b: Float64Array.from({ length: 24 }, (_, i) => 12 + Math.cos(i / 4) * 3),
  });
  return {
    title: "Requests",
    marks: [line(data, { x: "t", y: ["a", "b"] }), rule({ y: 12, label: "Target" })],
    interaction: { pan: "x" },
  };
}

/** Every geometry node the layer drew: what adoption must keep as it is. */
const geometry = (root: Element) => [...root.querySelectorAll("svg [data-kind]")];

describe("hydrateChart", () => {
  it("takes over the server's nodes, writing none of the data, and answers as a chart", async () => {
    const initial = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "requests" });
    host.innerHTML = initial.html;
    const root = host.firstElementChild!;
    const before = geometry(root);
    expect(before.length).toBeGreaterThan(2);
    const written: MutationRecord[] = [];
    const observer = new MutationObserver((records) => written.push(...records));
    observer.observe(root.querySelector("svg")!, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    const chart = hydrateChart(host, options(), initial);
    await frame();
    observer.disconnect();
    expect(chart.root).toBe(root);
    // The same nodes, none of them written: not the data, the grid, or the axes.
    expect(geometry(chart.root)).toEqual(before);
    const geometryWrites = written.filter(
      ({ target }) => target instanceof Element && target.closest("[data-kind]"),
    );
    expect(geometryWrites).toEqual([]);
    // Ids are the snapshot's, the description is there, and the legend toggles.
    expect(chart.root.getAttribute("aria-describedby")).toBe("requests-description");
    const buttons = chart.root.querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    buttons[1]!.click();
    expect(chart.getHiddenKeys()).toHaveLength(1);
    chart.destroy();
  });

  it("keeps the focus on the chart's element, and takes input", async () => {
    const initial = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "focus" });
    host.innerHTML = initial.html;
    const root = host.firstElementChild as HTMLElement;
    root.focus();
    const chart = hydrateChart(host, options(), initial);
    expect(document.activeElement).toBe(root);
    await chart.loading;
    const { plot } = chart.getPanels()[0]!;
    const rect = chart.root.getBoundingClientRect();
    const at = (type: string, x: number) =>
      chart.root.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: rect.left + x,
          clientY: rect.top + plot.y + plot.height / 2,
          pointerId: MOUSE,
          button: 0,
        }),
      );
    at("pointerdown", plot.x + 200);
    at("pointermove", plot.x + 100);
    at("pointerup", plot.x + 100);
    expect(chart.getViewport().x).not.toBeNull();
    chart.destroy();
  });

  it("draws what differs: a line given another color is drawn again, the others not", () => {
    const initial = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "other" });
    host.innerHTML = initial.html;
    const before = geometry(host);
    const changed = options();
    const [lines, target] = changed.marks as [ReturnType<typeof line>, ReturnType<typeof rule>];
    changed.marks = [lines, rule({ y: 12, label: "Target", stroke: "#d0021b" })];
    void target;
    const chart = hydrateChart(host, changed, initial);
    const after = geometry(chart.root);
    const kinds = (nodes: Element[], kind: string) =>
      nodes.filter((node) => node.getAttribute("data-kind") === kind);
    // The lines' nodes are the server's, untouched; the rule's group is
    // drawn again in its new color.
    expect(kinds(after, "line")).toEqual(kinds(before, "line"));
    expect(kinds(after, "rule")[0]!.innerHTML).toContain("#d0021b");
    chart.destroy();
  });

  it("refuses markup whose text or attributes differ from the snapshot's", () => {
    const initial = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "edited" });
    host.innerHTML = initial.html;
    const label = [...host.querySelectorAll("svg text")].at(-1)!;
    label.textContent = "WRONG";
    expect(() => hydrateChart(host, options(), initial)).toThrow("is not the snapshot's");
    host.innerHTML = initial.html;
    host.querySelector("svg [data-kind] path, svg [data-kind]")!.setAttribute("stroke", "red");
    expect(() => hydrateChart(host, options(), initial)).toThrow("is not the snapshot's");
    // Styles count too: those the page changed, not those a policy refused.
    host.innerHTML = initial.html;
    host.querySelector<SVGElement>("svg")!.style.opacity = "0";
    expect(() => hydrateChart(host, options(), initial)).toThrow("is not the snapshot's");
    // An attribute moved into another namespace is not the snapshot's either.
    host.innerHTML = initial.html;
    const drawn = host.querySelector("svg [data-kind] [stroke]")!;
    const stroke = drawn.getAttribute("stroke")!;
    drawn.removeAttribute("stroke");
    drawn.setAttributeNS("urn:changed", "stroke", stroke);
    expect(() => hydrateChart(host, options(), initial)).toThrow("is not the snapshot's");
  });

  it("keeps the markup's size while code it waits for loads", () => {
    const ticked = (): ChartOptions => ({
      ...options(),
      // Ticks every so often need the guide compiler, which loads.
      x: { ticks: { every: "6 hours" } },
    });
    const initial = renderToSnapshot(ticked(), { width: 640, height: 320, idPrefix: "waits" });
    host.innerHTML = initial.html;
    const chart = hydrateChart(host, ticked(), initial);
    expect(chart.root.getBoundingClientRect().height).toBe(320);
    expect(chart.root.getBoundingClientRect().width).toBe(640);
    chart.destroy();
  });

  it("refuses markup the snapshot does not describe, leaving it as it is", () => {
    const initial = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "odd" });
    host.innerHTML = initial.html;
    host.querySelector("svg")!.lastElementChild!.remove();
    const html = host.innerHTML;
    expect(() => hydrateChart(host, options(), initial)).toThrow(
      'hydrateChart initial: the markup of "odd" in the host is not the snapshot\'s',
    );
    expect(host.innerHTML).toBe(html);
  });

  it("refuses another release's snapshot as a chart error, leaving the markup as it is", () => {
    const initial = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "release" });
    host.innerHTML = initial.html;
    const html = host.innerHTML;
    const refusal = (snapshot: unknown) => {
      try {
        hydrateChart(host, options(), snapshot as ChartSnapshot);
      } catch (error) {
        expect(error).toBeInstanceOf(ChartError);
        return errorInfo(error as ChartError);
      }
      throw new Error("not refused");
    };
    expect(initial.release).toBe(VERSION);
    // Markup changes between releases, so another release's snapshot is refused, even of this format.
    expect(refusal({ ...initial, release: "0.0.1" })).toEqual({
      code: "load-failed",
      phase: "load",
      path: "initial",
      message: `hydrateChart initial: a snapshot of herceg 0.0.1, and this is herceg ${VERSION}; render it again with this one`,
    });
    const { release: _, ...unstamped } = initial;
    expect(refusal({ ...unstamped, version: 2 }).message).toBe(
      `hydrateChart initial: a snapshot of another herceg release, and this is herceg ${VERSION}; render it again with this one`,
    );
    expect(host.innerHTML).toBe(html);
  });

  it("mounts afresh for the adapters when hydration refuses, or throws with errorMode throw", () => {
    const initial = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "afresh" });
    const refused = hydration({ ...initial, release: "0.0.1" });
    host.innerHTML = initial.html;
    expect(() => refused.hydrate(host, { ...options(), errorMode: "throw" })).toThrow(ChartError);
    const errors: ChartError[] = [];
    const chart = refused.hydrate(host, { ...options(), onError: (error) => errors.push(error) });
    expect(errors.map((error) => error.code)).toEqual(["load-failed"]);
    expect(host.children).toHaveLength(1);
    expect(host.firstElementChild).toBe(chart.root);
    chart.destroy();
    // A listener that throws is reported apart, and the chart still mounts.
    host.innerHTML = initial.html;
    const reported = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    const again = refused.hydrate(host, {
      ...options(),
      onError: () => {
        throw new Error("listener");
      },
    });
    expect(reported).toHaveBeenCalledWith(new Error("listener"));
    reported.mockRestore();
    expect(host.children).toHaveLength(1);
    expect(host.firstElementChild).toBe(again.root);
    again.destroy();
  });

  it("tells the console of a refused hydration without onError, as of the chart's own errors", async () => {
    const initial = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "unheard" });
    const refused = hydration({ ...initial, release: "0.0.1" });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      host.innerHTML = initial.html;
      const chart = refused.hydrate(host, options());
      expect(logged).toHaveBeenCalledTimes(1);
      const [error] = logged.mock.calls[0]!;
      expect(error).toBeInstanceOf(ChartError);
      expect((error as ChartError).code).toBe("load-failed");
      expect(host.firstElementChild).toBe(chart.root);
      // The chart mounted afresh draws, and reports nothing more.
      await chart.ready;
      expect(logged).toHaveBeenCalledTimes(1);
      chart.destroy();
      // The chart's own errors, with no onError or "error" listener, go there too.
      const twice = [0, 1].map(() =>
        line(table({ t: [0, 1], v: [1, 2] }), { x: "t", y: "v", id: "a" }),
      );
      const broken = createChart(host, { marks: twice });
      await expect(broken.ready).rejects.toBeInstanceOf(ChartError);
      expect(logged).toHaveBeenCalledTimes(2);
      expect(logged.mock.calls[1]![0]).toBeInstanceOf(ChartError);
      broken.destroy();
      // Heard by onError, the console is not told.
      logged.mockClear();
      host.innerHTML = initial.html;
      const heard: ChartError[] = [];
      const again = refused.hydrate(host, { ...options(), onError: (e) => heard.push(e) });
      expect(heard).toHaveLength(1);
      expect(logged).not.toHaveBeenCalled();
      again.destroy();
    } finally {
      logged.mockRestore();
    }
  });

  it("makes the pointer's overlay at its first hover, held while the controller loads", async () => {
    const initial = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "first" });
    host.innerHTML = initial.html;
    const root = host.firstElementChild!;
    const svgs = () => root.querySelectorAll(":scope > svg");
    // Written before any input, the snapshot has the data's SVG alone.
    expect(svgs()).toHaveLength(1);
    const svg = root.querySelector("svg")!;
    const chart = hydrateChart(host, options(), initial);
    const { plot } = chart.getPanels()[0]!;
    const rect = chart.root.getBoundingClientRect();
    chart.root.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: rect.left + plot.x + plot.width / 2,
        clientY: rect.top + plot.y + plot.height / 2,
        pointerId: MOUSE,
      }),
    );
    await chart.loading;
    await expect.poll(() => svgs().length).toBe(2);
    const overlay = svg.nextElementSibling as SVGSVGElement;
    expect(overlay.tagName).toBe("svg");
    expect(overlay.querySelector("line[visibility='visible']")).not.toBeNull();
    expect(svg.querySelector("line[visibility='visible']")).toBeNull();
    expect(overlay.getAttribute("width")).toBe(svg.getAttribute("width"));
    host.style.width = "500px";
    await expect.poll(() => overlay.getAttribute("width")).toBe("500");
    expect(svg.getAttribute("width")).toBe("500");
    chart.update({ ...options(), renderer: "canvas" });
    chart.render();
    expect([...chart.root.children].slice(0, 3)).toEqual([
      chart.root.querySelector("canvas"),
      svg,
      overlay,
    ]);
    chart.update({ ...options(), renderer: "svg" });
    chart.render();
    expect([...chart.root.children].slice(0, 2)).toEqual([svg, overlay]);
    chart.destroy();
  });

  it("keeps the markup of a chart drawn on canvas until the canvas has drawn", () => {
    const n = 6000;
    const data = table({
      x: Float64Array.from({ length: n }, (_, i) => i),
      y: Float64Array.from({ length: n }, (_, i) => Math.sin(i / 100)),
    });
    const dense: ChartOptions = { renderer: "canvas", marks: [line(data, { x: "x", y: "y" })] };
    const initial = renderToSnapshot(dense, { width: 640, height: 320, idPrefix: "dense" });
    host.innerHTML = initial.html;
    const chart = hydrateChart(host, dense, initial);
    // The canvas drew in the same task as the SVG data went.
    expect(chart.root.querySelector("canvas")).not.toBeNull();
    expect(
      geometry(chart.root).filter((node) => node.getAttribute("data-kind") === "line"),
    ).toHaveLength(0);
    chart.destroy();
  });

  it("lays out at the snapshot's size, then follows its host", async () => {
    const initial = renderToSnapshot(options(), { width: 500, height: 300, idPrefix: "sized" });
    host.innerHTML = initial.html;
    const chart = hydrateChart(host, options(), initial);
    expect(chart.root.querySelector("svg")!.getAttribute("width")).toBe("500");
    await expect.poll(() => chart.root.querySelector("svg")!.getAttribute("width")).toBe("640");
    chart.destroy();
  });

  it("writes the same markup each time, with the ids it is given", () => {
    const a = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "same" });
    const b = renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "same" });
    expect(a.html).toBe(b.html);
    expect(a.html).not.toMatch(/herceg-\d/);
    expect(() =>
      renderToSnapshot(options(), { width: 640, height: 320, idPrefix: "x", timeZone: "local" }),
    ).toThrow('renderToSnapshot timeZone: "local" is the server\'s zone');
    expect(() =>
      renderToSnapshot(
        { ...options(), timeZone: "local" },
        { width: 640, height: 320, idPrefix: "x" },
      ),
    ).toThrow('renderToSnapshot timeZone: "local" is the server\'s zone');
  });

  it("takes over a panel's legend, whose clicks before loading toggle there", async () => {
    const data = table({ t: [0, 1, 0, 1], v: [1, 2, 3, 4], region: ["eu", "eu", "us", "us"] });
    const legends = (): ChartOptions => ({
      marks: [
        line(data, { x: "t", y: "v", color: "region", panel: "a" }),
        line(data, { x: "t", y: "v", color: "region", panel: "b" }),
      ],
      panels: panels(columns([1, 1], [panel("a"), panel("b")])),
      guides: [legend({ panel: "b" })],
    });
    const initial = renderToSnapshot(legends(), { width: 640, height: 320, idPrefix: "own" });
    host.innerHTML = initial.html;
    const chart = hydrateChart(host, legends(), initial);
    // Before the guide compiler loads, a click on the panel's legend (after
    // the chart's, for panel a) hides there only.
    const buttons = [...chart.root.querySelectorAll("button")];
    expect(buttons).toHaveLength(4);
    buttons[2]!.click();
    expect(chart.getHiddenKeys()).toEqual([]);
    expect(chart.getHiddenKeys({ panel: "b" })).toHaveLength(1);
    await chart.loading;
    chart.destroy();
  });

  it("takes over the nodes of a chart with an inset, its box and grid among them", async () => {
    const data = table({ t: [0, 1, 2, 3, 4], v: [3, 1, 2, 5, 4] });
    const insetted = (): ChartOptions => ({
      marks: [
        line(data, { x: "t", y: "v", panel: "main" }),
        line(data, { x: "t", y: "v", panel: "detail" }),
      ],
      panels: panels(
        panel("main", [inset({ id: "detail", x: { domain: [1, 3] } }, { indicator: true })]),
      ),
    });
    const initial = renderToSnapshot(insetted(), { width: 640, height: 320, idPrefix: "inset" });
    host.innerHTML = initial.html;
    const root = host.firstElementChild!;
    const before = geometry(root);
    const groups = [...root.querySelector("svg")!.children];
    const chart = hydrateChart(host, insetted(), initial);
    await frame();
    expect(chart.root).toBe(root);
    expect(geometry(chart.root)).toEqual(before);
    expect([...chart.root.querySelector("svg")!.children]).toEqual(groups);
    expect(chart.getPanels().map(({ key, parent }) => [key, parent])).toEqual([
      ["main", undefined],
      ["detail", "main"],
    ]);
    chart.destroy();
  });

  it("matches a chart created in the browser, node for node", () => {
    const bars = (): ChartOptions => ({
      marks: [bar(table({ k: ["a", "b", "c"], v: [3, 1, 2] }), { x: "k", y: "v" })],
      locale: "en-US",
      timeZone: "UTC",
    });
    const initial = renderToSnapshot(bars(), { width: 640, height: 320, idPrefix: "bars" });
    host.innerHTML = initial.html;
    const hydrated = hydrateChart(host, bars(), initial);
    const other = document.createElement("div");
    other.style.cssText = "width:640px;height:320px";
    document.body.append(other);
    const created = createChart(other, bars());
    // The layers' structure and the data's nodes (the browser's own text
    // measurement may place other tick labels).
    const shape = (root: Element) => [
      [...root.querySelector("svg")!.children].map((node) => node.tagName),
      [...root.querySelectorAll("svg [data-kind]")].map((node) => node.getAttribute("data-kind")),
      [...root.children].map((node) => node.tagName),
    ];
    expect(shape(hydrated.root)).toEqual(shape(created.root));
    hydrated.destroy();
    created.destroy();
    other.remove();
  });

  it.skipIf(!hasWebGL2())(
    "keeps the server's points on screen until the GPU painter draws them",
    async () => {
      const n = 100_000;
      const cloud: ChartOptions = {
        marks: [
          point(
            table({
              x: Float64Array.from({ length: n }, (_, i) => i % 1000),
              y: Float64Array.from({ length: n }, (_, i) => Math.floor(i / 1000)),
            }),
            { x: "x", y: "y" },
          ),
        ],
      };
      const initial = renderToSnapshot(cloud, { width: 640, height: 320, idPrefix: "cloud" });
      host.innerHTML = initial.html;
      const points = host.querySelector('[data-kind="point"]')!;
      const chart = hydrateChart(host, cloud, initial);
      // Its painter loads: the server's points stay, and nothing is painted over them.
      expect(chart.loading).toBeDefined();
      expect(host.contains(points)).toBe(true);
      await chart.loading;
      await frame();
      expect(chart.root.querySelector("canvas")).not.toBeNull();
      expect(host.contains(points)).toBe(false);
      chart.destroy();
    },
  );
});
