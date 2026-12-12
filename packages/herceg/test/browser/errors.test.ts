// What a chart shows and reports when it cannot draw: a box of its size in
// place of a frame, a banner over a last frame that is still right, an
// "error" event, `onError`, and `ready`; or with errorMode "throw", errors
// thrown where they are made.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { createChart, forgetChecks } from "../../src/dom/chart.ts";
import { showFailure } from "../../src/dom/errors.ts";
import { bar } from "../../src/marks/bar.ts";
import { custom } from "../../src/marks/custom.ts";
import { line } from "../../src/marks/line.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { ChartError, errorInfo } from "../../src/spec/errors.ts";
import { contractTest } from "../helpers/contracts.ts";

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:600px;height:300px";
  document.body.append(host);
});

afterEach(() => host.remove());

const data = () => table({ t: [0, 1, 2], v: [1, 2, 3], kind: ["a", "a", "a"] });
const alert = () => host.querySelector<HTMLElement>('[role="alert"]');
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

describe("charts that cannot draw", () => {
  contractTest("mark.axis.unknown.browser", async () => {
    const errors: ChartError[] = [];
    const marks = [line(data(), { x: "t", y: "v", axis: "right2" } as never)];
    const message =
      'line axis: unknown value axis "right2"; use "left" or "right", or declare it in yAxes';
    const chart = createChart(host, { marks, onError: (error) => errors.push(error) });
    await expect(chart.ready).rejects.toMatchObject({
      code: "unknown-reference",
      phase: "validate",
      path: "axis",
      message,
    });
    expect(errors.map(({ message }) => message)).toEqual([message]);
    expect(alert()!.textContent).toContain(message);
    chart.destroy();
    const valid = createChart(host, {
      marks: [line(data(), { x: "t", y: "v" })],
      onError: (error) => errors.push(error),
    });
    await valid.ready;
    const before = valid.toSVG();
    expect(valid.update({ marks })).toBe(false);
    expect(valid.toSVG()).toBe(before);
    expect(errors.map(({ message }) => message)).toEqual([message, message]);
    valid.destroy();
  });

  it("reject ready with AbortError when destroyed before the first frame with no check pending", async () => {
    const primed = createChart(host, { marks: [] });
    await primed.ready;
    primed.destroy();
    await expect(primed.ready).resolves.toBeUndefined();
    const errors: ChartError[] = [];
    const heard: ChartError[] = [];
    const chart = createChart(host, {
      marks: [line(data(), { x: "t", y: "v" })],
      // No chart on this page has loaded the guide compiler yet.
      x: { ticks: { every: 1 } },
      onError: (error) => errors.push(error),
    });
    chart.on("error", ({ error }) => heard.push(error));
    expect(chart.drawnRevision).toBeUndefined();
    chart.destroy();
    await expect(chart.ready).rejects.toBeInstanceOf(DOMException);
    await expect(chart.ready).rejects.toMatchObject({
      name: "AbortError",
      message: "chart: destroyed before it was ready",
    });
    await chart.loading;
    expect(errors).toEqual([]);
    expect(heard).toEqual([]);
    expect(host.childElementCount).toBe(0);
  });

  it("show options they refuse in their place, at their size, and report them", async () => {
    const errors: ChartError[] = [];
    // Two marks of one id.
    const twice = [
      line(data(), { x: "t", y: "v", id: "a" }),
      line(data(), { x: "t", y: "v", id: "a" }),
    ];
    const chart = createChart(host, { marks: twice, onError: (error) => errors.push(error) });
    await expect(chart.ready).rejects.toBeInstanceOf(ChartError);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.phase).toBe("validate");
    expect(alert()!.textContent).toMatch(/^Chart could not be rendered\n.*"a" names two marks/);
    expect(alert()!.getBoundingClientRect()).toMatchObject({ width: 600, height: 300 });
    // The chart's own drawing is hidden, from input and assistive technology too.
    expect(getComputedStyle(host.querySelector("svg")!).visibility).toBe("hidden");
    expect(getComputedStyle(alert()!).visibility).toBe("visible");
    // An update fixing the options draws the chart, and the box goes.
    chart.update({ marks: twice.slice(0, 1) });
    chart.render();
    expect(alert()).toBeNull();
    expect(chart.getPanels()).toHaveLength(1);
    expect(host.querySelector("svg path")).not.toBeNull();
    chart.destroy();
    await expect(chart.ready).rejects.toBeInstanceOf(ChartError);
  });

  it("show the chart again once an export draws options it takes", async () => {
    const twice = [
      line(data(), { x: "t", y: "v", id: "a" }),
      line(data(), { x: "t", y: "v", id: "a" }),
    ];
    const errors: ChartError[] = [];
    const chart = createChart(host, { marks: twice, onError: (error) => errors.push(error) });
    expect(alert()).not.toBeNull();
    // Options refused export nothing in their place, and are told once.
    expect(() => chart.toSVG()).toThrow(/"a" names two marks/);
    expect(errors).toHaveLength(1);
    // An update refused too is what an export refuses then.
    chart.update({ marks: twice.slice(0, 1), animation: { duration: -1 } });
    expect(() => chart.toSVG()).toThrow(/expected 0 or more ms/);
    expect(errors).toHaveLength(2);
    chart.update({ marks: twice.slice(0, 1) });
    // Drawn by the export, not a frame of the chart's own.
    expect(chart.toSVG()).toContain("<path");
    expect(alert()).toBeNull();
    expect(chart.root.style.visibility).toBe("");
    chart.destroy();
  });

  it("show and tell of a frame an export draws and cannot, and draw again after an export fails", async () => {
    const rows = table({ t: [0, 1], v: [1, 2], kind: ["a", "a"], g: ["p", "p"] });
    const errors: string[] = [];
    const chart = createChart(host, {
      marks: [
        line(rows, { x: "t", y: "v", series: "g", style: { by: { field: "kind", map: {} } } }),
      ],
      onError: (error) => errors.push(error.code),
    });
    await chart.ready;
    rows.append({ t: [2], v: [3], kind: ["b"], g: ["p"] });
    expect(() => chart.toSVG()).toThrow('changes within series "p"');
    expect(errors).toEqual(["series-varies"]);
    expect(alert()).not.toBeNull();
    // Data that draws, then an export that fails after drawing it: the chart shows.
    rows.reset({ t: [0, 1], v: [1, 2], kind: ["a", "a"], g: ["p", "p"] });
    expect(() => renderToPDF(chart, { pageSize: "A4", margin: 1000 })).toThrow(
      "no usable page area",
    );
    expect(alert()).toBeNull();
    expect(chart.root.style.visibility).toBe("");
    chart.destroy();
  });

  it("keep the last frame under a banner when an update is refused, which update returns", async () => {
    const heard: string[] = [];
    const rows = data();
    const chart = createChart(host, { marks: [line(rows, { x: "t", y: "v" })] });
    await chart.ready;
    // A listener writing to the chart's data does not make the refusal taken.
    chart.on("error", ({ error }) => {
      heard.push(error.message);
      rows.replace(0, { v: [1] });
    });
    const path = host.querySelector("svg path")!.getAttribute("d");
    expect(chart.update({ animation: { duration: -1 } })).toBe(false);
    expect(heard).toEqual([expect.stringContaining("expected 0 or more ms")]);
    expect(alert()!.textContent).toMatch(
      /^Chart update failed; showing previous data\.\n.*expected 0 or more ms/,
    );
    // The frame is the options it kept: it still draws and answers.
    chart.render();
    expect(host.querySelector("svg path")!.getAttribute("d")).toBe(path);
    expect(chart.root.style.visibility).toBe("");
    expect(chart.update({ animation: { duration: 100 } })).toBe(true);
    chart.render();
    expect(alert()).toBeNull();
    expect(chart.update({ selection: null })).toBe(true);
    chart.destroy();
  });

  it("show a frame that fails on new data in its place, once, and recover with later data", async () => {
    const rows = table({ t: [0, 1], v: [1, 2], kind: ["a", "a"], g: ["p", "p"] });
    const errors: ChartError[] = [];
    const chart = createChart(host, {
      marks: [
        line(rows, { x: "t", y: "v", series: "g", style: { by: { field: "kind", map: {} } } }),
      ],
      onError: (error) => errors.push(error),
    });
    await chart.ready;
    // A row of another kind in series "p": a style map gives each series one look.
    rows.append({ t: [2], v: [3], kind: ["b"], g: ["p"] });
    chart.render();
    expect(errors.map((e) => [e.code, e.phase])).toEqual([["series-varies", "render"]]);
    expect(alert()!.textContent).toMatch(
      /^Chart could not be rendered\n.*changes within series "p"/,
    );
    // Frames drawn again for the same data fail as quietly as the first was loud.
    chart.render();
    await frame();
    expect(errors).toHaveLength(1);
    rows.reset({ t: [0, 1], v: [1, 2], kind: ["b", "b"], g: ["p", "p"] });
    chart.render();
    expect(alert()).toBeNull();
    chart.destroy();
  });

  it("report a custom mark's draw failing after each redraw() that makes it fail", async () => {
    const errors: ChartError[] = [];
    let failure: string | undefined;
    const drawn = custom({
      draw: ({ text, x, y }) => {
        if (failure) throw new Error(failure);
        text(x(1), y(2), "drawn");
      },
    });
    const chart = createChart(host, {
      x: { domain: [0, 2] },
      y: { domain: [0, 3] },
      marks: [drawn],
      onError: (error) => errors.push(error),
    });
    await chart.ready;
    const messages = () => errors.map((error) => error.message);
    failure = "first";
    drawn.redraw();
    chart.render();
    expect(messages()).toEqual(["first"]);
    expect(alert()!.textContent).toContain("first");
    // Another failing draw is another failure, told of and shown.
    failure = "second";
    drawn.redraw();
    chart.render();
    expect(messages()).toEqual(["first", "second"]);
    expect(alert()!.textContent).toContain("second");
    failure = undefined;
    drawn.redraw();
    chart.render();
    expect(alert()).toBeNull();
    failure = "third";
    drawn.redraw();
    chart.render();
    expect(messages()).toEqual(["first", "second", "third"]);
    chart.destroy();
  });

  it("show the configuration a lazy compiler refuses, and settle ready with the first frame", async () => {
    const chart = createChart(host, {
      marks: [line(data(), { x: "t", y: "v", color: "stie" as never })],
    });
    const failed = await chart.ready.then(
      () => undefined,
      (error: ChartError) => errorInfo(error),
    );
    // Refused as it loads, or at once where a chart of the page loaded it.
    expect(failed).toMatchObject({ code: "invalid-option" });
    expect(alert()!.textContent).toContain('"stie" is neither a field nor a color');
    expect(() => chart.toSVG()).toThrow('"stie" is neither a field nor a color');
    const fine = createChart(host.appendChild(document.createElement("div")), {
      marks: [line(data(), { x: "t", y: "v", color: "kind", markers: true })],
    });
    await fine.ready;
    expect(fine.root.querySelector("svg path")).not.toBeNull();
    fine.destroy();
    chart.destroy();
  });

  it("show interaction options the controller refuses as it loads, and draw again once fixed", async () => {
    const errors: ChartError[] = [];
    const twice = { gesture: { type: "pinch" }, action: { type: "zoom" } } as const;
    const chart = createChart(host, {
      interaction: { zoom: "x", bindings: [twice, twice] },
      marks: [line(data(), { x: "t", y: "v" })],
      onError: (error) => errors.push(error),
    });
    await expect(chart.loading).rejects.toThrow("duplicates binding 0");
    expect(errors.map((e) => [e.code, e.phase])).toEqual([["invalid-option", "validate"]]);
    expect(alert()!.textContent).toMatch(/^Chart could not be rendered\n.*duplicates binding 0/);
    chart.update({ interaction: { zoom: "x" } });
    chart.render();
    expect(alert()).toBeNull();
    await chart.loading;
    chart.destroy();
  });

  it("keep fonts they refused when made out of updates, and take fonts given later", () => {
    const errors: ChartError[] = [];
    const chart = createChart(host, {
      marks: [line(data(), { x: "t", y: "v" })],
      fonts: {} as never,
      onError: (error) => errors.push(error),
    });
    expect(alert()!.textContent).toMatch(/^Chart could not be rendered\n.*fonts/);
    // The options kept still hold the fonts: the update is refused, and shown.
    expect(() => chart.update({ width: 500 })).not.toThrow();
    expect(errors).toHaveLength(2);
    expect(() => chart.toSVG()).toThrow(errors[1]!.message);
    chart.update({ fonts: undefined });
    expect(chart.toSVG()).toContain("<path");
    expect(alert()).toBeNull();
    chart.destroy();
  });

  it("tell of panels that do not fit as a layout's failure", () => {
    const errors: ChartError[] = [];
    host.style.cssText = "width:50px;height:50px";
    const chart = createChart(host, {
      panels: panels([{ id: "a" }, { id: "b" }]),
      marks: [
        line(data(), { x: "t", y: "v", panel: "a" }),
        line(data(), { x: "t", y: "v", panel: "b" }),
      ],
      onError: (error) => errors.push(error),
    });
    chart.render();
    expect(errors.map((e) => [e.code, e.phase])).toEqual([["layout-failed", "layout"]]);
    expect(() => chart.toSVG()).toThrow(expect.objectContaining({ code: "layout-failed" }));
    chart.destroy();
  });

  it("write the message as text", () => {
    const shown = showFailure(host, new Error('<img src=x onerror="alert(1)">'));
    expect(shown.querySelector("img")).toBeNull();
    expect(shown.textContent).toContain('<img src=x onerror="alert(1)">');
    shown.remove();
  });

  it("refuse options they do not know as they take them, in every error mode", async () => {
    const marks = [line(data(), { x: "t", y: "v" })];
    const errors: ChartError[] = [];
    const y2 = { y2: { domain: [0, 1] } } as object;
    const chart = createChart(host, { marks, ...y2, onError: (error) => errors.push(error) });
    await expect(chart.ready).rejects.toMatchObject({ code: "invalid-option", path: "y2" });
    expect(errors.map(({ code, phase, message }) => ({ code, phase, message }))).toEqual([
      {
        code: "invalid-option",
        phase: "validate",
        message: 'y2: no such chart option; did you mean "yRight"?',
      },
    ]);
    expect(alert()!.textContent).toContain('y2: no such chart option; did you mean "yRight"?');
    chart.destroy();
    expect(() => createChart(host, { marks, ...y2, errorMode: "throw" })).toThrow(
      'y2: no such chart option; did you mean "yRight"?',
    );
    expect(host.childElementCount).toBe(0);
  });

  it("keep the chart they drew when an update has an option they do not know", async () => {
    const rows = data();
    const chart = createChart(host, { marks: [line(rows, { x: "t", y: "v" })] });
    await chart.ready;
    const drawn = () =>
      [...host.querySelectorAll("svg path")].map((path) => path.getAttribute("d"));
    const before = drawn();
    // New marks, which would draw, beside a misspelled option: nothing is taken.
    const marks = [line(table({ t: [0, 1, 2], v: [3, 1, 2] }), { x: "t", y: "v" })];
    expect(chart.update({ marks, ...({ lgend: false } as object) })).toBe(false);
    expect(alert()!.textContent).toMatch(
      /^Chart update failed; showing previous data\.\n.*lgend: no such chart option; did you mean "legend"\?/,
    );
    chart.render();
    expect(drawn()).toEqual(before);
    // Each refusal is told and shown, one given as undefined too.
    const heard: string[] = [];
    chart.on("error", ({ error }) => heard.push(error.message));
    expect(chart.update({ ...({ y2: {} } as object) })).toBe(false);
    expect(chart.update({ ...({ lgend: undefined } as object) })).toBe(false);
    expect(heard).toEqual([
      'y2: no such chart option; did you mean "yRight"?',
      'lgend: no such chart option; did you mean "legend"?',
    ]);
    expect(alert()!.textContent).toContain("lgend: no such chart option");
    // The chart draws what it takes after.
    expect(chart.update({ marks })).toBe(true);
    chart.render();
    expect(alert()).toBeNull();
    expect(drawn()).not.toEqual(before);
    expect(() => chart.update({ ...({ lgend: false } as object), errorMode: "throw" })).toThrow(
      expect.objectContaining({ code: "invalid-option", path: "lgend" }),
    );
    chart.destroy();
  });

  describe("settings they do not know, which the full check refuses", () => {
    // What options hold is checked by the full check of options, which
    // charts load once they mount; until it is here they check names alone.
    let release: () => void = () => {};
    const held = () =>
      forgetChecks(
        () =>
          new Promise((resolve) => {
            release = () => resolve(import("../../src/options/check.ts"));
          }),
      );
    afterEach(() => forgetChecks());
    const tooltip = { fields: ["v", { field: "t", lable: "T" }] };
    const typo = 'line tooltip.fields[1].lable: no such option; did you mean "label"?';
    const drawn = () =>
      [...host.querySelectorAll("svg path")].map((path) => path.getAttribute("d"));

    it("are reported once it arrives, as options refused when the chart was made", async () => {
      forgetChecks();
      const errors: ChartError[] = [];
      const marks = [line(data(), { x: "t", y: "v", tooltip: tooltip as never })];
      const chart = createChart(host, { marks, onError: (error) => errors.push(error) });
      // The first frame draws before it.
      expect(alert()).toBeNull();
      expect(chart.loading).toBeDefined();
      await expect(chart.ready).rejects.toMatchObject({
        code: "invalid-option",
        phase: "validate",
        path: "tooltip.fields[1].lable",
        message: typo,
      });
      expect(errors.map(({ message }) => message)).toEqual([typo]);
      expect(alert()!.textContent).toBe(`Chart could not be rendered\n${typo}`);
      expect(getComputedStyle(host.querySelector("svg")!).visibility).toBe("hidden");
      // Taken again only whole: an update leaving them as they were is refused.
      expect(chart.update({ legend: false })).toBe(false);
      expect(chart.update({ marks: [line(data(), { x: "t", y: "v" })] })).toBe(true);
      chart.render();
      expect(alert()).toBeNull();
      chart.destroy();
    });

    it("are refused at once once it is here, made or updated, in every error mode", async () => {
      await createChart(host, { marks: [line(data(), { x: "t", y: "v" })] }).ready;
      host.replaceChildren();
      const errors: string[] = [];
      const labels = { overlpGroup: "values" } as never;
      const marks = [bar(data(), { x: "t", y: "v", labels })];
      const meant = 'bar labels.overlpGroup: no such option; did you mean "overlapGroup"?';
      const refused = createChart(host, { marks, onError: (error) => errors.push(error.message) });
      expect(errors).toEqual([meant]);
      await expect(refused.ready).rejects.toMatchObject({ message: meant });
      expect(alert()!.textContent).toBe(`Chart could not be rendered\n${meant}`);
      refused.destroy();
      expect(() => createChart(host, { marks, errorMode: "throw" })).toThrow(meant);
      // An update holding them keeps the chart it drew.
      const chart = createChart(host, { marks: [line(data(), { x: "t", y: "v" })] });
      await chart.ready;
      const before = drawn();
      const typos = [
        line(table({ t: [0, 1, 2], v: [3, 1, 2] }), { x: "t", y: "v", tooltip } as never),
      ];
      expect(chart.update({ marks: typos })).toBe(false);
      expect(alert()!.textContent).toBe(`Chart update failed; showing previous data.\n${typo}`);
      expect(chart.update({ x: { ticks: { cout: 3 } } as never })).toBe(false);
      expect(alert()!.textContent).toContain('x.ticks.cout: no such option; did you mean "count"?');
      chart.render();
      expect(drawn()).toEqual(before);
      expect(() => chart.update({ marks: typos, errorMode: "throw" })).toThrow(typo);
      chart.destroy();
    });

    it("are reported once it arrives where an update holds them, the chart drawing them until then", async () => {
      held();
      const errors: string[] = [];
      const chart = createChart(host, {
        marks: [line(data(), { x: "t", y: "v" })],
        onError: (error) => errors.push(error.message),
      });
      expect(chart.update({ padding: { lft: 10 } as never })).toBe(true);
      chart.render();
      expect(alert()).toBeNull();
      release();
      await expect(chart.ready).rejects.toMatchObject({ path: "padding.lft" });
      expect(errors).toEqual(['padding.lft: no such option; did you mean "left"?']);
      expect(alert()!.textContent).toContain("padding.lft: no such option");
      // Fixed, it draws again.
      expect(chart.update({ padding: { left: 10 } })).toBe(true);
      chart.render();
      expect(alert()).toBeNull();
      chart.destroy();
    });

    it("are told once it arrives where an update since left them out, the chart drawing on", async () => {
      held();
      const errors: string[] = [];
      const chart = createChart(host, {
        marks: [line(data(), { x: "t", y: "v" })],
        padding: { lft: 10 } as never,
        onError: (error) => errors.push(error.message),
      });
      expect(chart.update({ padding: { left: 10 } })).toBe(true);
      release();
      await chart.ready;
      expect(errors).toEqual(['padding.lft: no such option; did you mean "left"?']);
      expect(alert()).toBeNull();
      chart.destroy();
    });

    it("are judged by the state options given last, and a state option fixes them", async () => {
      held();
      const errors: string[] = [];
      const typo = { x: [0, 1], z: [0, 1] } as never;
      const meant = 'viewport.z: no such option; did you mean "x"?';
      const replaced = createChart(host, {
        marks: [line(data(), { x: "t", y: "v" })],
        viewport: typo,
        onError: (error) => errors.push(error.message),
      });
      expect(replaced.update({ viewport: { x: [0, 2] } })).toBe(true);
      release();
      await replaced.ready;
      expect(errors).toEqual([meant]);
      expect(alert()).toBeNull();
      replaced.destroy();
      held();
      const kept = createChart(host, {
        marks: [line(data(), { x: "t", y: "v" })],
        viewport: typo,
        onError: (error) => errors.push(error.message),
      });
      release();
      await expect(kept.ready).rejects.toMatchObject({ message: meant });
      expect(kept.update({ viewport: { x: [0, 2] } })).toBe(true);
      kept.render();
      expect(alert()).toBeNull();
      kept.destroy();
    });

    it("are reported once it arrives after an update refused for others, in place of it", async () => {
      held();
      const errors: string[] = [];
      const chart = createChart(host, {
        marks: [line(data(), { x: "t", y: "v" })],
        padding: { lft: 10 } as never,
        onError: (error) => errors.push(error.message),
      });
      expect(chart.update({ ...({ y2: {} } as object) })).toBe(false);
      expect(alert()!.textContent).toMatch(/^Chart update failed; showing previous data/);
      release();
      await expect.poll(() => errors.length).toBe(2);
      expect(errors[1]).toBe('padding.lft: no such option; did you mean "left"?');
      expect(alert()!.textContent).toBe(`Chart could not be rendered\n${errors[1]}`);
      chart.destroy();
    });

    it("are refused by an export a listener makes during the update holding them", () => {
      held();
      const errors: string[] = [];
      const chart = createChart(host, {
        marks: [line(data(), { x: "t", y: "v" })],
        onError: (error) => errors.push(error.message),
      });
      const meant = 'padding.lft: no such option; did you mean "left"?';
      let thrown: unknown;
      chart.on("viewport", () => {
        try {
          renderToSVG(chart);
        } catch (error) {
          thrown = error;
        }
      });
      chart.update({ padding: { lft: 10 } as never, viewport: { x: [0, 1] } });
      expect(thrown).toMatchObject({ code: "invalid-option", message: meant });
      expect(errors).toEqual([meant]);
      chart.destroy();
    });

    it("wait for the next try where it fails to load, checking what the chart took", async () => {
      forgetChecks(() => Promise.reject(new Error("offline")));
      const errors: ChartError[] = [];
      const chart = createChart(host, {
        marks: [line(data(), { x: "t", y: "v" })],
        padding: { lft: 10 } as never,
        onError: (error) => errors.push(error),
      });
      await expect(chart.ready).rejects.toMatchObject({ phase: "load" });
      forgetChecks();
      expect(chart.update({ width: 500 })).toBe(true);
      await expect
        .poll(() => errors.at(-1)?.message)
        .toBe('padding.lft: no such option; did you mean "left"?');
      chart.destroy();
    });

    it("keep a corrected submission's pending refusal across a failed load, drawing the latest options", async () => {
      let rejectLoad = (_: Error) => {};
      forgetChecks(() => new Promise((_, reject) => (rejectLoad = reject)));
      const errors: ChartError[] = [];
      const chart = createChart(host, {
        marks: [line(data(), { x: "t", y: "v" })],
        padding: { lft: 10 } as never,
        onError: (error) => errors.push(error),
      });
      try {
        expect(chart.update({ padding: { left: 10 } })).toBe(true);
        rejectLoad(new Error("offline"));
        await expect(chart.ready).rejects.toMatchObject({ phase: "load" });
        expect(errors.map(({ phase }) => phase)).toEqual(["load"]);
        forgetChecks();
        expect(chart.update({ width: 500 })).toBe(true);
        await chart.loading;
        expect(errors.map(({ phase, path }) => [phase, path])).toEqual([
          ["load", undefined],
          ["validate", "padding.lft"],
        ]);
        expect(renderToSVG(chart)).toContain("<path");
        expect(alert()).toBeNull();
        expect(errors).toHaveLength(2);
      } finally {
        chart.destroy();
      }
    });

    it("do not recreate refusals an export drained before a failed load", async () => {
      let rejectLoad = (_: Error) => {};
      forgetChecks(() => new Promise((_, reject) => (rejectLoad = reject)));
      const errors: ChartError[] = [];
      const chart = createChart(host, {
        marks: [line(data(), { x: "t", y: "v" })],
        padding: { lft: 10 } as never,
        onError: (error) => errors.push(error),
      });
      try {
        const loading = chart.loading;
        expect(() => renderToSVG(chart)).toThrow(
          'padding.lft: no such option; did you mean "left"?',
        );
        rejectLoad(new Error("offline"));
        await loading;
        expect(errors.map(({ phase, path }) => [phase, path])).toEqual([
          ["validate", "padding.lft"],
          ["load", undefined],
        ]);
        expect(chart.update({ padding: { left: 10 } })).toBe(true);
        expect(renderToSVG(chart)).toContain("<path");
        expect(renderToSVG(chart)).toContain("<path");
        expect(alert()).toBeNull();
        expect(errors).toHaveLength(2);
      } finally {
        chart.destroy();
      }
    });

    for (const outcome of ["loaded", "failed"])
      it(`reject ready on destruction while the check waits, then stay silent when it ${outcome}`, async () => {
        let finish = () => {};
        forgetChecks(
          () =>
            new Promise((resolve, reject) => {
              finish = () =>
                outcome === "loaded"
                  ? resolve(import("../../src/options/check.ts"))
                  : reject(new Error("offline"));
            }),
        );
        const errors: ChartError[] = [];
        const heard: ChartError[] = [];
        const chart = createChart(host, {
          marks: [],
          padding: { lft: 10 } as never,
          onError: (error) => errors.push(error),
        });
        chart.on("error", ({ error }) => heard.push(error));
        const loading = chart.loading;
        let settled = false;
        const ready = chart.ready.then(
          () => {
            settled = true;
            return undefined;
          },
          (error: unknown) => {
            settled = true;
            return error;
          },
        );
        try {
          await Promise.resolve();
          expect(settled).toBe(false);
          chart.destroy();
          chart.destroy();
          await Promise.resolve();
          expect(settled).toBe(true);
          expect(await ready).toBeInstanceOf(DOMException);
          expect(await ready).toMatchObject({
            name: "AbortError",
            message: "chart: destroyed before it was ready",
          });
        } finally {
          chart.destroy();
          finish();
          await loading;
        }
        expect(errors).toEqual([]);
        expect(heard).toEqual([]);
        await expect(chart.ready).rejects.toMatchObject({ name: "AbortError" });
        expect(host.childElementCount).toBe(0);
        expect(chart.loading).toBeUndefined();
      });

    it("are refused by an export before it arrives, which brings it", () => {
      held();
      const marks = [line(data(), { x: "t", y: "v", tooltip: tooltip as never })];
      const chart = createChart(host, { marks });
      expect(() => renderToSVG(chart)).toThrow(typo);
      expect(alert()!.textContent).toContain(typo);
      chart.destroy();
    });

    describe("where marks' axes name value axes, read on the yAxes an update leaves", () => {
      const yAxes = [{ name: "rate", place: { side: "right" as const } }];
      const rated = () => {
        const rows = table({ t: [0, 1, 2], v: [1, 2, 3], r: [0.1, 0.3, 0.2] });
        return [line(rows, { x: "t", y: "v" }), line(rows, { x: "t", y: "r", axis: "rate" })];
      };
      const unknown =
        'line axis: unknown value axis "rate"; use "left" or "right", or declare it in yAxes';

      it("are refused at once once it is here, whichever of the two an update holds", async () => {
        const errors: ChartError[] = [];
        const marks = rated();
        const chart = createChart(host, { marks, yAxes, onError: (error) => errors.push(error) });
        await chart.ready;
        // The same marks again are on an axis the chart declares.
        expect(chart.update({ marks: [...marks] })).toBe(true);
        chart.render();
        const before = chart.toSVG();
        // Dropping the axis they are on is refused whole: nothing of it is taken.
        expect(chart.update({ yAxes: [] })).toBe(false);
        expect(errors).toEqual([
          expect.objectContaining({ code: "unknown-reference", path: "axis", message: unknown }),
        ]);
        expect(alert()!.textContent).toContain(unknown);
        chart.render();
        expect(chart.toSVG()).toBe(before);
        expect(renderToSVG(chart)).toContain("<svg");
        // Taken with the marks moved off it.
        expect(chart.update({ yAxes: [], marks: [marks[0]!] })).toBe(true);
        chart.render();
        expect(alert()).toBeNull();
        expect(errors).toHaveLength(1);
        chart.destroy();
      });

      it("are taken by name before it arrives, refused once it does, and by an export before", async () => {
        held();
        const errors: string[] = [];
        const marks = rated();
        const kept = createChart(host, {
          marks,
          yAxes,
          onError: (error) => errors.push(error.message),
        });
        // The same marks again are taken, and stay taken once it arrives.
        expect(kept.update({ marks: [...marks] })).toBe(true);
        release();
        await kept.ready;
        expect(errors).toEqual([]);
        kept.destroy();

        held();
        const dropped = createChart(host, {
          marks: rated(),
          yAxes,
          onError: (error) => errors.push(error.message),
        });
        expect(dropped.update({ yAxes: [] })).toBe(true);
        release();
        await expect(dropped.ready).rejects.toMatchObject({
          code: "unknown-reference",
          path: "axis",
          message: unknown,
        });
        expect(errors).toEqual([unknown]);
        expect(alert()!.textContent).toContain(unknown);
        // Declared again, it draws again.
        expect(dropped.update({ yAxes })).toBe(true);
        dropped.render();
        expect(alert()).toBeNull();
        dropped.destroy();

        held();
        const exported = createChart(host, { marks: rated(), yAxes });
        const drawn = exported.toSVG();
        expect(exported.update({ yAxes: [] })).toBe(true);
        // An export, which brings it, exports nothing it would refuse.
        expect(() => renderToSVG(exported)).toThrow(unknown);
        expect(() => renderToPDF(exported)).toThrow(unknown);
        expect(alert()!.textContent).toContain(unknown);
        expect(exported.update({ yAxes })).toBe(true);
        exported.render();
        expect(alert()).toBeNull();
        expect(exported.toSVG()).toBe(drawn);
        expect(renderToSVG(exported)).toContain("<svg");
        exported.destroy();
      });
    });
  });

  it("throw, made to, and report failures later than making and updating them", async () => {
    expect(() =>
      createChart(host, {
        marks: [line(data(), { x: "t", y: "v" })],
        animation: { duration: -1 },
        errorMode: "throw",
      }),
    ).toThrow(ChartError);
    expect(host.childElementCount).toBe(0);
    const rows = table({ t: [0, 1], v: [1, 2], kind: ["a", "a"], g: ["p", "p"] });
    const errors: string[] = [];
    const chart = createChart(host, {
      marks: [
        line(rows, { x: "t", y: "v", series: "g", style: { by: { field: "kind", map: {} } } }),
      ],
      errorMode: "throw",
      onError: (error) => errors.push(error.code),
    });
    await chart.ready;
    expect(() => chart.update({ animation: { duration: -1 } })).toThrow(ChartError);
    rows.append({ t: [2], v: [3], kind: ["b"], g: ["p"] });
    chart.render();
    expect(errors).toEqual(["series-varies"]);
    expect(alert()).toBeNull();
    chart.destroy();
  });
});
