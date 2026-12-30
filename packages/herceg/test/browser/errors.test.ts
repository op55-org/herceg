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
import { renderToSVG } from "../../src/render/static.ts";
import { ChartError } from "../../src/spec/errors.ts";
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

  it("draw once given marks after what were none, and refuse what are none later", () => {
    const good = () => [line(data(), { x: "t", y: "v" })];
    for (const bad of [[null], undefined, "line"]) {
      const errors: string[] = [];
      const onError = (error: ChartError) => errors.push(error.message);
      const chart = createChart(host, { marks: bad as never, onError });
      expect(errors).toHaveLength(1);
      expect(chart.update({ marks: good() })).toBe(true);
      chart.render();
      expect(alert()).toBeNull();
      expect(chart.update({ marks: bad as never })).toBe(false);
      chart.destroy();
    }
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

  it("write the message as text", () => {
    const shown = showFailure(host, new Error('<img src=x onerror="alert(1)">'));
    expect(shown.querySelector("img")).toBeNull();
    expect(shown.textContent).toContain('<img src=x onerror="alert(1)">');
    shown.remove();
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

    it("explain what the chart failed on before it arrived, told once", async () => {
      const marks = [line(data(), { x: "t", y: "v" })];
      const written = 'write { number: ",.0f", prefix: "$" }';
      for (const [options, explained] of [
        // A format in text, which Intl would pass over, draws no wrong ticks meanwhile.
        [{ y: { format: "$,.0f" } }, written],
        [{ y: { format: 5 } }, "y.format: expected an object or a function; received 5"],
        [{ guides: [null] }, "guides[0]: expected an object; received null"],
        // Left to itself: the check has no better word for it.
        [{ y: { domain: [0, 100, null] } }, "chart y.domain: the axis shows numbers or times"],
      ] as const) {
        forgetChecks();
        const errors: string[] = [];
        const onError = ({ message }: Error) => errors.push(message);
        const chart = createChart(host, { marks, onError, ...options } as never);
        await expect(chart.ready).rejects.toThrow(explained);
        expect(alert()!.textContent).toContain(explained);
        chart.render();
        expect(errors).toEqual([expect.stringContaining(explained)]);
        expect(chart.update({ marks, y: undefined, guides: undefined })).toBe(true);
        chart.render();
        expect(alert()).toBeNull();
        chart.destroy();
      }
    });

    it("are messages' too, whose check loads with the first a chart is given", async () => {
      forgetChecks();
      const oops = { other: "oops" } as never;
      const mark = () => line(data(), { x: "t", y: "v" });
      // Drawn in English until the check tells what is wrong with them.
      const cold = createChart(host, {
        marks: [mark()],
        messages: { chart: oops, renderFailed: oops },
      });
      const refused = "messages.chart: expected text";
      await expect(cold.ready).rejects.toMatchObject({ path: "messages.chart", message: refused });
      expect(alert()!.textContent).toBe(`Chart could not be rendered\n${refused}`);
      cold.destroy();

      // With the rest of the check here, an update brings theirs.
      forgetChecks();
      const chart = createChart(host, { marks: [mark()] });
      await chart.ready;
      const lacks = "messages.hide: the text lacks {name}; put it where it goes";
      expect(chart.update({ messages: { hide: "weg" } })).toBe(true);
      await chart.loading;
      expect(alert()!.textContent).toBe(`Chart could not be rendered\n${lacks}`);
      expect(chart.update({ messages: {} })).toBe(true);
      expect(chart.update({ messages: { hide: "weg" } })).toBe(false);
      expect(alert()!.textContent).toBe(`Chart update failed; showing previous data.\n${lacks}`);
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

    it.each(["loaded", "failed"])(
      "reject ready on destruction while the check waits, then stay silent when it %s",
      async (outcome) => {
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
      },
    );
  });
});

it("say once that dates given as text stand side by side, and draw on", async () => {
  const errors: ChartError[] = [];
  const sales = (days: string[]) => days.map((day, v) => ({ day, v }));
  const chart = createChart(host, {
    marks: [bar(sales(["Mon", "Tue"]), { x: "day", y: "v" })],
    onError: (error) => errors.push(error),
  });
  await chart.ready;
  // Each change of the marks is read with the description, at most once a second.
  const dates = ["2026-01-01", "2026-01-05"];
  chart.update({ marks: [bar(sales(dates), { x: "day", y: "v" })] });
  await expect.poll(() => errors.length, { timeout: 5000 }).toBe(1);
  expect(errors[0]).toMatchObject({ fatal: false, code: "field-type", path: "marks[0].x" });
  expect(errors[0]!.message).toContain('fromRows(rows, { types: { day: "time" } })');
  expect(alert()).toBeNull();
  chart.destroy();
});
