// Proofs of the matrix's integration cells for Python's live surfaces
// (test/contracts/): each surface's driver, which the shared harness
// (integration.ts) proves its cells through. A custom mark's cells are not
// applicable: it is a TypeScript function, which no spec can hold.

import { getChart, type HercegEventMap, observe, unmount } from "herceg/web";
import { describe, expect, it, vi } from "vitest";
import { commands, server } from "vitest/browser";
import { type Chart, MountedChart } from "../../../packages/herceg/src/dom/chart.ts";
import type { ChartErrorInfo } from "../../../packages/herceg/src/spec/errors.ts";
import type { ChartSpec } from "../../../packages/herceg/src/spec/spec.ts";
import type { InputEventPayload } from "../../../packages/herceg/src/web/events.ts";
import { readInline } from "../../../packages/herceg/src/web/payload.ts";
import { click, press } from "../../../packages/herceg/test/browser/contracts/pointer.ts";
import { collectUntilGone } from "../../../packages/herceg/test/browser/helpers.ts";
import { specOf } from "../../../packages/herceg/test/contracts/matrix.ts";
import component from "../streamlit.ts";
import widgetModule, { type Snapshot, type Update } from "../widget.ts";
import { fragment, g } from "./fragment.ts";
import { proveIntegration, type Reported, type Surface } from "./integration.ts";
import { payload } from "./streamlit-payload.ts";
import { MockModel, snapshot } from "./widget-model.ts";

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/**
 * The one chart `make` makes in `host` (one that listens to its events as it
 * runs, as a front end does of a chart it makes), or `kept` where it makes none.
 */
function made(host: HTMLElement, make: () => void, kept?: Chart): Chart {
  const listener = vi.spyOn(MountedChart.prototype, "on");
  try {
    make();
    const charts = [...new Set(listener.mock.instances as unknown as MountedChart[])];
    const shown = charts.filter((chart) => host.contains(chart.root));
    if (kept && shown.length === 0) return kept;
    expect(shown, "charts made in the host").toHaveLength(1);
    return shown[0]!;
  } finally {
    // Holding none of what it saw, which closing must let go of.
    listener.mockClear();
    listener.mockRestore();
  }
}

/**
 * The notebook widget as anywidget runs it, over a stand-in for its model:
 * Python's snapshot of the chart, and its updates in turn; hovers and
 * errors reach Python as the widget's messages.
 */
const widget: Surface = {
  name: "widget",
  changes: "in place",
  refusals: "error",
  async show(host, spec) {
    const sent: Snapshot = {
      revision: 0,
      spec,
      buffers: [],
      selection: null,
      viewport: null,
      drill_root: null,
      item_positions: {},
    };
    const model = new MockModel({ _chart: sent, _listening: ["hover"] });
    const module = widgetModule();
    const stops: (() => void)[] = [module.initialize({ model })];
    let chart = made(host, () => stops.unshift(module.render({ model, el: host })));
    let revision = 0;
    let current = spec;
    const update = (message: Record<string, unknown>) =>
      model.receive({ ...message, revision: ++revision } as Update);
    return {
      chart: () => chart,
      async readAt(at) {
        const before = model.messages("hover").length;
        press(chart, "pointermove", at);
        await expect.poll(() => model.messages("hover").length).toBeGreaterThan(before);
        const { event } = model.messages("hover").at(-1) as { event: InputEventPayload };
        return event.inspection;
      },
      async change(options) {
        current = { ...current, ...options };
        chart = made(host, () => update({ type: "options", options }), chart);
        return chart;
      },
      async refuse(refused) {
        const before = model.messages("error").length;
        update({ type: "chart", spec: refused, rows: {} });
        // Python's next chart draws in its place.
        chart = made(host, () => update({ type: "chart", spec: current, rows: {} }));
        await chart.loading;
        const errors = model.messages("error").slice(before) as { error: ChartErrorInfo }[];
        return errors.map(({ error: { code, path, message } }) => ({ code, path, message }));
      },
      close() {
        for (const stop of stops.splice(0)) stop();
      },
    };
  },
};

describe("integration.widget", () => {
  proveIntegration(widget);

  // What each row's proof leaves to these: what a closed widget held back
  // is dropped, Python's later changes draw nowhere, and its chart goes.
  it("sends and draws nothing once closed", async () => {
    await withPage(async (page, model) => {
      await closed(page, model);
      model.receive({ type: "options", revision: 1, options: { title: "After" } });
      expect(page.childElementCount).toBe(0);
    });
  });

  // Chrome alone collects exactly: WebKit scans stacks conservatively, and
  // Firefox kept a closed chart through a hundred collections in 2 runs of 25.
  it.skipIf(server.browser !== "chromium")("lets go of its chart once closed", async () => {
    await withPage(async (page, model) => {
      const drawn = await closed(page, model);
      await collectUntilGone(drawn);
      expect(drawn.map((ref) => ref.deref())).toEqual([undefined, undefined]);
    });
  });
});

/** Runs `test` with a page 600 px wide and a model of a line chart, Python listening for hovers. */
async function withPage(test: (page: HTMLElement, model: MockModel) => Promise<void>) {
  const page = document.createElement("div");
  page.style.width = "600px";
  document.body.append(page);
  try {
    await test(page, new MockModel({ _chart: snapshot(), _listening: ["hover"] }));
  } finally {
    vi.useRealTimers();
    page.remove();
  }
}

/**
 * Shows the widget's chart in `page`, moves the pointer twice (the first
 * hover goes at once, the next waits for the throttle), closes the view and
 * disposes of the widget as anywidget does, and lets the throttle's time
 * pass: the held hover is never sent. Returns weak references to the chart
 * and its root, which nothing of the widget's display holds any longer.
 */
async function closed(page: HTMLElement, model: MockModel): Promise<WeakRef<object>[]> {
  const module = widgetModule();
  const dispose = module.initialize({ model });
  let close = () => {};
  const chart = made(page, () => (close = module.render({ model, el: page })));
  for (let loading = chart.loading; loading; loading = chart.loading) await loading;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { plot } = chart.getPanels()[0]!;
  for (const x of [0.2, 0.8]) {
    press(chart, "pointermove", [plot.x + plot.width * x, plot.y + plot.height / 2]);
    await frame();
  }
  expect(model.messages("hover")).toHaveLength(1);
  close();
  expect(page.childElementCount).toBe(0);
  dispose();
  vi.advanceTimersByTime(1000);
  vi.useRealTimers();
  expect(model.messages("hover")).toHaveLength(1);
  return [new WeakRef(chart), new WeakRef(chart.root)];
}

/**
 * Streamlit's component as Streamlit runs it: each script run calls it with
 * the payload Python builds, the script reacting to clicks (`on_click=`), and
 * it reports them as the run's `click` trigger. A run with new bytes draws a
 * new chart in the old one's place; a chart the engine refuses shows as an
 * alert there, which is all Streamlit shows of it.
 */
const streamlit: Surface = {
  name: "streamlit",
  changes: "in its place",
  refusals: "message",
  async show(host, spec) {
    const clicks: InputEventPayload[] = [];
    let cleanup = () => {};
    // A script run sending `sent`; Streamlit runs the cleanup it got last.
    const rerun = (sent: ChartSpec) => {
      cleanup = component({
        data: payload(sent, [], ["click"], 3, EPOCH, itemEpochOf(sent)),
        parentElement: host,
        setStateValue: () => {},
        setTriggerValue: (name, value) => {
          if (name === "click") clicks.push(value as InputEventPayload);
        },
      });
    };
    let current = spec;
    let chart = made(host, () => rerun(spec));
    return {
      chart: () => chart,
      async readAt(at) {
        const before = clicks.length;
        click(chart, at);
        await expect.poll(() => clicks.length).toBeGreaterThan(before);
        return clicks.at(-1)!.inspection;
      },
      async change(options) {
        current = { ...current, ...options };
        chart = made(host, () => rerun(current));
        for (let loading = chart.loading; loading; loading = chart.loading) await loading;
        return chart;
      },
      async refuse(refused) {
        // Every alert shown meanwhile, even one a later run took away.
        const added: Node[] = [];
        const record = (records: MutationRecord[]) =>
          added.push(...records.flatMap(({ addedNodes }) => [...addedNodes]));
        const alerts = new MutationObserver(record);
        alerts.observe(host, { childList: true, subtree: true });
        // The component logs the error's stack for the app's developer.
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { root } = chart;
        try {
          rerun(refused);
          // A run that comes while the chart restores what the user had waits for it.
          await expect.poll(() => host.querySelector(ALERT)).not.toBeNull();
          // The alert shows in the chart's place: the chart is gone.
          expect(root.isConnected, "the chart the alert replaced").toBe(false);
          expect([...host.children].map((child) => child.matches(ALERT))).toEqual([true]);
          // The script's next run draws its chart in the alert's place.
          chart = made(host, () => rerun(current));
          expect(host.querySelector(ALERT), "the alert, once the chart is back").toBeNull();
          await chart.loading;
        } finally {
          logged.mockRestore();
          record(alerts.takeRecords());
          alerts.disconnect();
        }
        return added
          .filter((node): node is Element => node instanceof Element && node.matches(ALERT))
          .map(alerted);
      },
      close() {
        cleanup();
      },
    };
  },
};

/** What the component shows in place of a chart it cannot draw. */
const ALERT = '[role="alert"]';

/** The refusal an alert of Streamlit's shows, below its heading. */
function alerted(alert: Element): Reported {
  const [heading, ...message] = (alert.textContent ?? "").split("\n");
  expect(heading).toBe("Chart could not be rendered");
  return { message: message.join("\n") };
}

/** Python's digest of the proofs' data, which no run changes. */
const EPOCH = "contract-data";

/** Python's epoch of a chart's networks' layouts (`_item_epoch`): of its graph marks, none without. */
function itemEpochOf(spec: ChartSpec): string | undefined {
  return spec.marks.some((mark) => mark.type === "graph") ? "contract-graph" : undefined;
}

describe("integration.streamlit", () => {
  proveIntegration(streamlit);

  // What each row's proof leaves to this: what the component held of its
  // charts goes once it is removed. Chrome alone collects exactly (see the
  // widget's).
  it.skipIf(server.browser !== "chromium")("lets go of its charts once removed", async () => {
    const page = document.createElement("div");
    page.style.width = "600px";
    document.body.append(page);
    try {
      const drawn = await removed(page);
      await collectUntilGone(drawn);
      expect(drawn.map((ref) => ref.deref())).toEqual([undefined, undefined, undefined, undefined]);
    } finally {
      page.remove();
    }
  });

  // So with a chart a run replaced, while the run's own chart is shown.
  it.skipIf(server.browser !== "chromium")("lets go of a chart a run replaced", async () => {
    const page = document.createElement("div");
    page.style.width = "600px";
    document.body.append(page);
    try {
      const shown = await streamlit.show(page, { ...specOf("line")!, height: 300 });
      const replaced = [shown.chart(), shown.chart().root].map((held) => new WeakRef(held));
      await shown.change!({ title: "Updated" });
      await collectUntilGone(replaced);
      expect(replaced.map((ref) => ref.deref())).toEqual([undefined, undefined]);
      shown.close();
    } finally {
      page.remove();
    }
  });
});

/**
 * Shows a line chart in `page` through Streamlit's driver, runs the script
 * again with a new title, drawn in a chart made in its place, and removes
 * the component. Returns weak references to both charts and their roots.
 */
async function removed(page: HTMLElement): Promise<WeakRef<object>[]> {
  const shown = await streamlit.show(page, { ...specOf("line")!, height: 300, theme: "light" });
  const first = shown.chart();
  const second = await shown.change!({ title: "Updated" });
  shown.close();
  expect(page.childElementCount).toBe(0);
  return [first, first.root, second, second.root].map((held) => new WeakRef(held));
}

/**
 * Web fragments as Python's pages hold them (herceg.web.fragment's markup,
 * fragment.ts), mounted as the page's script mounts them (python/js/web.ts
 * observes the document; here, the proof's host): clicks and failures reach
 * the page as the fragment's DOM events. Python's next chart is a fragment
 * of the same id in the old one's place, as HTMX swaps it in; fragments take
 * no change of options yet.
 */
const web: Surface = {
  name: "web",
  refusals: "error",
  async show(page, spec) {
    const id = `fragment-${++fragments}`;
    const listening = new AbortController();
    const { signal } = listening;
    const clicks: HercegEventMap["herceg:click"][] = [];
    const errors: ChartErrorInfo[] = [];
    page.addEventListener("herceg:click", ({ detail }) => clicks.push(detail), { signal });
    // The page keeps each error out of the console, as it may.
    page.addEventListener(
      "herceg:error",
      (event) => {
        event.preventDefault();
        errors.push(event.detail.error);
      },
      { signal },
    );
    // Python's markup in the page as served, before its script runs.
    page.insertAdjacentHTML("beforeend", fragment(id, spec));
    let host = page.querySelector<HTMLElement>(`#${id}`)!;
    let wrote = held(host);
    const ready = next(host, "herceg:ready");
    const stop = observe(page);
    let chart: Chart;
    try {
      await ready;
      chart = getChart(host)!;
    } catch (error) {
      stop();
      listening.abort();
      throw error;
    }
    let closed = false;
    return {
      chart: () => chart,
      async readAt(at) {
        const before = clicks.length;
        click(chart, at);
        await expect.poll(() => clicks.length).toBeGreaterThan(before);
        const { id: from, inspection } = clicks.at(-1)!;
        expect(from).toBe(id);
        return inspection;
      },
      async refuse(refused) {
        const before = errors.length;
        const { root } = chart;
        const old = host;
        host = swap(host, fragment(id, refused));
        await next(host, "herceg:error");
        // The page's script unmounted the chart it replaced.
        expect(getChart(old), "the chart the refused one replaced").toBeUndefined();
        expect(root.isConnected, "the chart the refused one replaced").toBe(false);
        // The refusal shows in the chart's place.
        const alert = host.querySelector(':scope > [data-herceg-runtime] > [role="alert"]');
        expect(alert?.textContent).toBe(`Chart could not be rendered\n${errors.at(-1)?.message}`);
        expect(host.querySelector(":scope > [data-herceg-fallback]")?.hasAttribute("hidden")).toBe(
          true,
        );
        // Python's next chart draws in its place.
        host = swap(host, fragment(id, spec));
        wrote = held(host);
        await next(host, "herceg:ready");
        chart = getChart(host)!;
        return errors.slice(before).map(({ code, path, message }) => ({ code, path, message }));
      },
      close() {
        if (closed) return;
        closed = true;
        try {
          const { root } = chart;
          unmount(host);
          // What mounting added is gone, and the fragment holds what Python
          // wrote, its fallback shown again. The style element that reserved
          // its size gave it to the host's own style when mounted, which
          // keeps its place on the page. Soft: a close after a failure
          // reports its own beside it.
          expect.soft(getChart(host)).toBeUndefined();
          expect.soft(root.isConnected).toBe(false);
          expect.soft(held(host), "the fragment").toEqual(wrote);
          expect.soft(host.style.height).toBe(`${spec.height}px`);
        } finally {
          host.remove();
          stop();
          listening.abort();
        }
      },
    };
  },
};

/** How many fragments the proofs made, for their ids. */
let fragments = 0;

/** How long a fragment may take to tell the page it drew or failed, in ms. */
const TOLD = 10_000;

/**
 * What `host` dispatches next of `herceg:ready` and `herceg:error`: resolves
 * with the detail of `type`, and fails with the other, or once TOLD has
 * passed without either, so that a driver waiting always goes on to clean up.
 */
function next<K extends "herceg:ready" | "herceg:error">(
  host: HTMLElement,
  type: K,
): Promise<HercegEventMap[K]> {
  const heard = new AbortController();
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => {
      heard.abort();
      reject(new Error(`fragment ${host.id}: neither ready nor failed after ${TOLD} ms`));
    }, TOLD);
    heard.signal.addEventListener("abort", () => clearTimeout(late));
    const listener = (event: Event) => {
      if (event.target !== host) return;
      heard.abort();
      const { detail } = event as CustomEvent<
        HercegEventMap[K] & Partial<HercegEventMap["herceg:error"]>
      >;
      if (event.type === type) resolve(detail);
      else reject(new Error(`fragment ${host.id}: ${detail.error?.message ?? "it drew"}`));
    };
    for (const name of ["herceg:ready", "herceg:error"] as const)
      host.addEventListener(name, listener, { signal: heard.signal });
  });
}

/** Puts `html` in `host`'s place, as HTMX's outerHTML swap does; returns the host it holds. */
function swap(host: HTMLElement, html: string): HTMLElement {
  const template = document.createElement("template");
  template.innerHTML = html;
  const swapped = template.content.firstElementChild as HTMLElement;
  host.replaceWith(swapped);
  return swapped;
}

/**
 * What a fragment's host holds but the style element mounting moves to the
 * host's own style: each child's markup, and the payload's text.
 */
function held(host: Element): string[] {
  return [...host.children]
    .filter((child) => !child.matches("style[data-herceg-style]"))
    .map((child) =>
      child instanceof HTMLTemplateElement ? (child.content.textContent ?? "") : child.outerHTML,
    );
}

describe("integration.web", () => {
  proveIntegration(web);

  // What each row's proof leaves to these: that the stand-in writes what
  // Python writes, and that nothing holds an unmounted fragment's chart.
  it("writes fragments as herceg.web.fragment writes them", async () => {
    // herceg 0.1.0's fragment, which Python wrote: its markup but for the
    // spelling of the payload's numbers (Python's 3.0 is JavaScript's 3).
    const frozen = parse(await commands.readFile("../../test/compat/v0.1.0/fragment.html"));
    const payload = frozen.querySelector("template")!.content.textContent ?? "";
    const { spec, buffers } = readInline(payload);
    expect(buffers.length).toBeGreaterThan(0);
    expect(shape(parse(fragment(frozen.id, spec, buffers)))).toEqual(shape(frozen));
    // Sizes as Python's format(size, "g") writes them.
    expect([123.456789, 400, 0.5, 1e6, 1234567].map(g)).toEqual([
      "123.457",
      "400",
      "0.5",
      "1e+06",
      "1.23457e+06",
    ]);
  });

  // Chrome alone collects exactly (see the widget's).
  it.skipIf(server.browser !== "chromium")("lets go of its chart once unmounted", async () => {
    const page = document.createElement("div");
    page.style.width = "600px";
    document.body.append(page);
    try {
      const drawn = await unmounted(page);
      await collectUntilGone(drawn);
      expect(drawn.map((ref) => ref.deref())).toEqual([undefined, undefined]);
    } finally {
      page.remove();
    }
  });
});

/**
 * Shows a line chart in `page` as a fragment and unmounts it. Returns weak
 * references to the chart and its root, which nothing of the page holds.
 */
async function unmounted(page: HTMLElement): Promise<WeakRef<object>[]> {
  const shown = await web.show(page, { ...specOf("line")!, height: 300, theme: "light" });
  const chart = shown.chart();
  shown.close();
  expect(page.childElementCount).toBe(0);
  return [chart, chart.root].map((held) => new WeakRef(held));
}

/** The element markup `html` makes. */
function parse(html: string): HTMLElement {
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  return template.content.firstElementChild as HTMLElement;
}

/** A fragment's markup, its payload parsed. */
function shape(host: Element) {
  return {
    attributes: [...host.attributes].map(({ name, value }) => [name, value]),
    content: [...host.childNodes].map((node) =>
      node instanceof HTMLTemplateElement
        ? { payload: JSON.parse(node.content.textContent ?? "") }
        : node instanceof Element
          ? node.outerHTML
          : node.textContent,
    ),
  };
}
