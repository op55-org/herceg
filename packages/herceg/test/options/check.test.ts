// Options a function does not take are refused, with the lists
// scripts/generate-option-keys.mjs writes from the functions' types: by
// name at once (options/refuse.ts, names.ts), and at every depth and by
// form where a chart takes them, by the full check (options/check.ts,
// keys.ts), which static exports import.
import { describe, expect, it, vi } from "vitest";
import { compileFields } from "../../src/fields.ts";
import { specToPDF, specToSnapshot } from "../../src/from-spec.ts";
import * as herceg from "../../src/index.ts";
import {
  area,
  axis,
  bar,
  ChartError,
  col,
  graph,
  heatmap,
  histogram,
  legend,
  line,
  point,
  radar,
  renderToSVG,
  rowView,
  rule,
  table,
  text,
  time,
} from "../../src/index.ts";
import { checkOptions } from "../../src/options/check.ts";
import { keys, record } from "../../src/options/misfit.ts";
import * as NAMES from "../../src/options/names.ts";
import { REFUSAL, refuseUnknown } from "../../src/options/refuse.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { renderToSnapshot } from "../../src/render/snapshot.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";

const t = table({ day: ["mon", "tue"], x: [1, 2], y: [3, 4], low: [1, 2], high: [5, 6] });

/** What `make` throws: its ChartError's code, path, and message. */
function refusal(make: () => unknown): Pick<ChartError, "code" | "path" | "message" | "phase"> {
  try {
    make();
  } catch (error) {
    expect(error).toBeInstanceOf(ChartError);
    const { code, path, message, phase } = error as ChartError;
    return { code, path, message, phase };
  }
  throw new Error("nothing was refused");
}

/** Options as JavaScript or a cast gives them: unchecked by the compiler. */
const loose = <T>(options: object) => options as T;

describe("mark functions", () => {
  it("refuse where on marks that draw the rows of their data, saying how to filter them", () => {
    expect(refusal(() => bar(t, loose({ x: "day", y: "y", where: col("y").gt(3) })))).toEqual({
      code: "invalid-option",
      phase: "validate",
      path: "where",
      message: "bar where: no such option; pass rowView(t, { filter }) as the data",
    });
    expect(
      refusal(() => heatmap(t, loose({ x: "day", y: "x", where: col("y").gt(3) }))).message,
    ).toBe("heatmap where: no such option; pass rowView(t, { filter }) as the data");
    // A radar takes a table, not a view of one.
    expect(refusal(() => radar(t, loose({ fields: ["x", "y"], where: true }))).message).toBe(
      "radar where: no such option; pass derive(t).filter(condition).table() as the data",
    );
  });

  it("take where where it is an option, and y2 on an area", () => {
    expect(() => line(t, { x: "x", y: "y", where: col("y").gt(3) })).not.toThrow();
    expect(() => area(t, { x: "x", y1: "low", y2: "high" })).not.toThrow();
    expect(() => bar(rowView(t, { filter: col("y").gt(3) }), { x: "day", y: "y" })).not.toThrow();
  });

  it("name the option likely meant, or say to remove it", () => {
    expect(refusal(() => line(t, loose({ x: "x", y: "y", strokeWidht: 2 })))).toMatchObject({
      path: "strokeWidht",
      message: 'line strokeWidht: no such option; did you mean "strokeWidth"?',
    });
    expect(refusal(() => point(t, loose({ x: "x", y: "y", sparkle: true }))).message).toBe(
      "point sparkle: no such option; remove it",
    );
  });

  it("refuse an option given as undefined that they do not know", () => {
    expect(refusal(() => line(t, loose({ x: "x", y: "y", strokeWidht: undefined }))).path).toBe(
      "strokeWidht",
    );
  });

  it("leave settings to the chart they are given to, which refuses them at their path", () => {
    const tooltip = { fields: ["x", { field: "y", lable: "Y" }] };
    const mark = line(t, loose({ x: "x", y: "y", tooltip }));
    const drawn = () => renderToSVG({ marks: [mark], width: 300, height: 200 });
    expect(refusal(drawn)).toMatchObject({
      path: "tooltip.fields[1].lable",
      message: 'line tooltip.fields[1].lable: no such option; did you mean "label"?',
    });
    // Each chart given the mark refuses it.
    expect(refusal(drawn).path).toBe("tooltip.fields[1].lable");
  });

  it("keep their options as given for the chart: what the caller changes after is not the mark's", () => {
    const drawn = (mark: herceg.ChartMark) => () =>
      renderToSVG({ marks: [mark], width: 300, height: 200 });
    const labels: Record<string, unknown> = { overlpGroup: "a" };
    const options = { x: "day", y: "y", labels };
    const labelled = bar(t, loose(options));
    // Settings replaced, or changed inside, after: the mark keeps what it was given.
    options.labels = { overlapGroup: "a" };
    delete labels.overlpGroup;
    expect(refusal(drawn(labelled)).message).toBe(
      'bar labels.overlpGroup: no such option; did you mean "overlapGroup"?',
    );
    const fields: Record<string, unknown>[] = [{ field: "y", label: "Y" }];
    const valid = line(t, { x: "x", y: "y", tooltip: { fields: fields as never } });
    fields[0]!.lable = "Y";
    expect(drawn(valid)).not.toThrow();
    // Checked once, as each chart given it would.
    expect(drawn(valid)).not.toThrow();
    // Options given as an instance of a class are copied as given too.
    class Settings {
      x = "x";
      y = "y";
      tooltip: Record<string, unknown> = { lable: "Y" };
    }
    const settings = new Settings();
    const classed = line(t, loose(settings));
    settings.tooltip = {};
    expect(refusal(drawn(classed)).path).toBe("tooltip.lable");
  });

  it("take functions, tables, and class instances as they are", () => {
    const ticks = () => [1, 2];
    expect(() => axis({ scale: "x", ticks, format: (value) => `${value}` })).not.toThrow();
    expect(() => text(t, { x: "x", y: "y", label: "note" })).not.toThrow();
    expect(() => rule({ y: 3, label: "limit" })).not.toThrow();
    expect(() =>
      herceg.custom(t, { x: "x", y: "y", draw: () => {}, description: "dots" }),
    ).not.toThrow();
  });

  it("copy class-made options with cycles in unused settings", () => {
    const days = table({ date: time([0, 86_400_000]), y: [1, 2] });
    const x: Record<string, unknown> = {};
    const array: unknown[] = [x];
    x.self = x;
    x.array = array;
    array.push(array);
    class Settings {
      date = "date";
      color = "y";
      x = x;
    }
    const mark = heatmap(days, loose(new Settings()));
    const copied = REFUSAL.origins.get(mark)![1] as Settings;
    expect(copied.x).not.toBe(x);
    expect(copied.x.self).toBe(copied.x);
    const copiedArray = copied.x.array as unknown[];
    expect(copiedArray).not.toBe(array);
    expect(copiedArray[0]).toBe(copied.x);
    expect(copiedArray[1]).toBe(copiedArray);
    expect(refusal(() => renderToSVG({ marks: [mark], width: 300, height: 200 }))).toMatchObject({
      path: "x",
      message: "heatmap x: not taken with date; drop one of them",
    });
  });

  it("check a getter's value at every depth", () => {
    const mark = line(
      t,
      loose({
        x: "x",
        y: "y",
        get tooltip() {
          return { fields: [{ field: "y", lable: "Y" }] };
        },
      }),
    );
    expect(refusal(() => renderToSVG({ marks: [mark], width: 300, height: 200 }))).toMatchObject({
      path: "tooltip.fields[0].lable",
      message: 'line tooltip.fields[0].lable: no such option; did you mean "label"?',
    });
  });

  it("accept an unused getter that returns undefined on calendar heatmap options", () => {
    const days = table({ date: time([0, 86_400_000]), y: [1, 2] });
    const mark = heatmap(
      days,
      loose({
        date: "date",
        color: "y",
        get x() {
          return undefined;
        },
      }),
    );
    expect(() => renderToSVG({ marks: [mark], width: 300, height: 200 })).not.toThrow();
  });

  it("read an enumerable getter on class-made options once per build", () => {
    const days = table({ date: time([0, 86_400_000]), y: [1, 2] });
    const read = vi.fn(() => undefined);
    class Settings {
      date = "date";
      color = "y";
    }
    const options = Object.defineProperty(new Settings(), "x", { get: read, enumerable: true });
    for (let builds = 1; builds <= 2; builds++) {
      const mark = heatmap(days, loose(options));
      expect(read).toHaveBeenCalledTimes(builds);
      expect(() => renderToSVG({ marks: [mark], width: 300, height: 200 })).not.toThrow();
      expect(read).toHaveBeenCalledTimes(builds);
    }
  });

  it("read options of a form not given once, as given, building the form given without them", () => {
    const read = vi.fn(() => undefined);
    const unread = (options: object, name: string) =>
      loose<never>(Object.defineProperty(options, name, { get: read, enumerable: true }));
    const links = table({ a: ["p", "q", "r"], b: ["q", "r", "s"], n: [1, 2, 3] });
    const spokes = table({ p: [1, 2], q: [2, 3], r: [3, 4] });
    for (const [make, times] of [
      [() => histogram(t, unread({ x: "x" }, "colors")), 1],
      // Once more to refuse what cells do not take, or to tell the form.
      [() => histogram(t, unread({ x: "x", y: "y" }, "axis")), 2],
      [() => histogram(t, unread({ x: "x", y: "y" }, "fill")), 2],
      [() => graph(links, unread({ source: "a", target: "b" }, "size")), 1],
      [() => radar(spokes, unread({ fields: ["p", "q", "r"] }, "category")), 1],
      [() => radar(links, unread({ category: "a", value: "n" }, "fields")), 2],
    ] as const) {
      read.mockClear();
      make();
      expect(read).toHaveBeenCalledTimes(times);
    }
  });

  it("keep opaque values in copied settings by identity", () => {
    const values = {
      table: t,
      buffer: new Float64Array([1, 2]),
      date: new Date(0),
      map: new Map([["x", 1]]),
      callback: () => {},
      mark: line(t, { x: "x", y: "y" }),
    };
    const days = table({ date: time([0, 86_400_000]), y: [1, 2] });
    const mark = heatmap(days, loose({ date: "date", color: "y", x: values }));
    const copied = REFUSAL.origins.get(mark)![1] as { x: typeof values };
    expect(copied.x).not.toBe(values);
    for (const key of Object.keys(values) as (keyof typeof values)[])
      expect(copied.x[key], key).toBe(values[key]);
  });

  it("take each form's options, and the chart refuses options of two forms given together", () => {
    const drawn = (mark: herceg.ChartMark) => () =>
      renderToSVG({ marks: [mark], width: 300, height: 200 });
    // A grid of cells, and the days of a calendar.
    expect(drawn(heatmap(t, { x: "day", y: "x", color: "y" }))).not.toThrow();
    const days = table({ date: time([0, 86_400_000]), y: [1, 2] });
    expect(drawn(heatmap(days, { date: "date", color: "y", weekStart: "sun" }))).not.toThrow();
    const mixed = heatmap(days, loose({ x: "y", y: "y", date: "date", color: "y" }));
    expect(refusal(drawn(mixed))).toMatchObject({
      path: "date",
      message: "heatmap date: not taken with x; drop one of them",
    });
    // Options of another form given as undefined are not given.
    const calendar = heatmap(
      days,
      loose({ date: "date", color: "y", x: undefined, x1: undefined }),
    );
    expect(drawn(calendar)).not.toThrow();
  });

  it("refuse an option they do not know, each one", () => {
    // Every mark and guide function whose options names.ts lists checks them
    // (a chart's, a PDF's, and a snapshot's are checked below).
    const functions = Object.keys(NAMES)
      .filter((name) => !["CHART_NAMES", "PDF_NAMES", "SNAPSHOT_NAMES"].includes(name))
      .map((name) => name.slice(0, -"_NAMES".length).toLowerCase());
    expect(functions.length).toBeGreaterThan(35);
    for (const name of functions) {
      const make = (herceg as unknown as Record<string, (...args: unknown[]) => unknown>)[name];
      expect(make, name).toBeTypeOf("function");
      const guide = ["axis", "legend", "colorbar"].includes(name);
      const sentinel = { sentinelOption: 1 };
      const { path, message } = refusal(() => (guide ? make!(sentinel) : make!(t, sentinel)));
      expect(path, name).toBe("sentinelOption");
      expect(message, name).toBe(`${name} sentinelOption: no such option; remove it`);
    }
  });
});

describe("guides", () => {
  it("refuse what they do not take", () => {
    expect(refusal(() => axis(loose({ scale: "x", tiks: { count: 3 } }))).message).toBe(
      'axis tiks: no such option; did you mean "ticks"?',
    );
  });

  it("check a guide by its type: options and settings of another type are refused", () => {
    const marks = [line(t, { x: "x", y: "y" })];
    const drawn = (guide: object) => () =>
      renderToSVG({ width: 300, height: 200, marks, guides: [loose(guide)] });
    expect(refusal(drawn({ type: "axis", scale: "x", thickness: 100 })).message).toBe(
      'renderToSVG guides[0].thickness: not taken with type "axis"; drop one of them',
    );
    expect(refusal(drawn({ type: "legend", tick: { length: 3 } })).message).toBe(
      'renderToSVG guides[0].tick: not taken with type "legend"; drop one of them',
    );
    // A legend's title style is no axis' style.
    expect(
      refusal(drawn({ type: "axis", scale: "x", style: { legendTitle: { fontSize: 3 } } })).path,
    ).toBe("guides[0].style.legendTitle");
    expect(drawn({ type: "axis", scale: "x", tick: { length: 3 } })).not.toThrow();
  });

  it("are checked at every depth by the chart, which refuses settings held inside themselves", () => {
    const marks = [line(t, { x: "x", y: "y" })];
    const swatch = (part: object) => () =>
      renderToSVG({
        marks,
        width: 300,
        height: 200,
        guides: [
          legend(
            loose({ entries: [{ label: "a", swatch: { type: "composite", parts: [part] } }] }),
          ),
        ],
      });
    expect(refusal(swatch({ type: "line", stroke: "black", storkeWidth: 8 })).message).toBe(
      'renderToSVG guides[0].entries[0].swatch.parts[0].storkeWidth: no such option; did you mean "strokeWidth"?',
    );
    expect(swatch({ type: "line", stroke: "black", strokeWidth: 8 })).not.toThrow();
  });
});

describe("static output", () => {
  const marks = [line(t, { x: "x", y: "y" })];

  it("refuses a chart's y2, naming yRight", () => {
    expect(
      refusal(() => renderToSVG(loose({ marks, width: 300, height: 200, y2: { domain: [0, 1] } }))),
    ).toEqual({
      code: "invalid-option",
      phase: "validate",
      path: "y2",
      message: 'renderToSVG y2: no such chart option; did you mean "yRight"?',
    });
  });

  it("takes settings given as undefined inside options, which adapters leave out of their comparisons", () => {
    const options = { marks, width: 300, height: 200, padding: { lft: undefined } };
    expect(() => renderToSVG(loose(options))).not.toThrow();
    // Options themselves given as undefined are refused.
    expect(
      refusal(() => renderToSVG(loose({ marks, width: 300, height: 200, y2: undefined }))).path,
    ).toBe("y2");
  });

  it("refuses chart settings at any depth", () => {
    const options = loose<herceg.StaticOptions>({
      marks,
      width: 300,
      height: 200,
      x: { ticks: { cout: 3 } },
    });
    expect(refusal(() => renderToSVG(options))).toMatchObject({
      path: "x.ticks.cout",
      message: 'renderToSVG x.ticks.cout: no such option; did you mean "count"?',
    });
  });

  it("takes a mounted chart's options beside its own", () => {
    expect(() =>
      renderToSVG({
        ...{ marks, errorMode: "throw" as const, onError: () => {}, renderTooltip: () => null },
        width: 300,
        height: 200,
      }),
    ).not.toThrow();
  });

  it("takes compiled fields as built, and displays by field name as settings", () => {
    const fields = compileFields({ y: { label: "Y" } });
    expect(() => renderToSVG({ marks, width: 300, height: 200, fields })).not.toThrow();
    expect(
      refusal(() =>
        renderToSVG({ marks, width: 300, height: 200, fields: loose({ y: { lable: "Y" } }) }),
      ).message,
    ).toBe('renderToSVG fields.y.lable: no such option; did you mean "label"?');
  });

  it("refuses PDF settings and snapshot environments they do not take", () => {
    const options = { marks, width: 300, height: 200 };
    expect(refusal(() => renderToPDF(options, loose({ pageSzie: "Letter" }))).message).toBe(
      'renderToPDF pageSzie: no such option; did you mean "pageSize"?',
    );
    expect(refusal(() => renderToPDF(options, loose({ pageSzie: undefined }))).path).toBe(
      "pageSzie",
    );
    const spec = {
      version: 1,
      data: { t: { columns: { x: [1, 2], y: [3, 4] } } },
      marks: [{ type: "line", x: "x", y: "y" }],
    } as unknown as ChartSpec;
    expect(refusal(() => specToPDF(spec, loose({ pageSzie: "Letter" }))).message).toBe(
      'specToPDF pageSzie: no such option; did you mean "pageSize"?',
    );
    const env = { width: 300, height: 200, idPrefix: "c" };
    expect(refusal(() => renderToSnapshot(options, loose({ ...env, snetinel: 1 }))).message).toBe(
      "renderToSnapshot snetinel: no such option; remove it",
    );
    expect(
      refusal(() => specToSnapshot(spec, [], loose({ idPrefix: "c", lcale: "fr" }))).message,
    ).toBe('renderToSnapshot lcale: no such option; did you mean "locale"?');
  });

  it("names the setting likely meant", () => {
    expect(
      refusal(() => renderToSVG({ marks, width: 300, height: 200 }, loose({ sise: [1, 1] })))
        .message,
    ).toBe('renderToSVG sise: is not a setting of SVG export; did you mean "size"?');
  });

  it("loads specs with unknown properties ignored, nested ones too", () => {
    const tooltip = { fields: ["x", { field: "y", lable: "Y" }] };
    const spec = {
      version: 1,
      data: { t: { columns: { x: [1, 2], y: [3, 4] } } },
      marks: [{ type: "line", x: "x", y: "y", strokeWidht: 2, tooltip }],
      x: { tiks: 4, ticks: { count: 3, cout: 2 } },
      glitter: true,
    } as unknown as ChartSpec;
    const { config, unknown } = loadSpec(spec, [], { unknown: "ignore" });
    expect([...unknown].sort()).toEqual([
      "glitter",
      "marks[0].strokeWidht",
      "marks[0].tooltip.fields[1].lable",
      "x.ticks.cout",
      "x.tiks",
    ]);
    expect(config.x).toEqual({ ticks: { count: 3 } });
    expect(config.marks[0]!.spec).not.toHaveProperty("strokeWidht");
    expect(() => renderToSVG({ ...config, width: 300, height: 200 })).not.toThrow();
    // The spec itself is unchanged.
    expect(spec.x).toEqual({ tiks: 4, ticks: { count: 3, cout: 2 } });
  });

  it("leaves out each unknown property where it was found", () => {
    const shared = { length: 9, fontSize: 24 };
    const spec = {
      version: 1,
      data: { t: { columns: { x: [1, 2], y: [3, 4] } } },
      marks: [{ type: "line", x: "x", y: "y" }],
      // The chart's y is checked as a copy without its place.
      y: { tiks: 4, title: "Y" },
      // One object in two places: a tick's fontSize and a label's length are unknown.
      guides: [{ type: "axis", scale: "x", tick: shared, style: { tickLabel: shared } }],
      scales: { "p 99": { type: "linear", tiks: 1 } },
    } as unknown as ChartSpec;
    for (const unknown of ["ignore", "warn"] as const) {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { config } = loadSpec(spec, [], { unknown });
      warn.mockRestore();
      expect(config.y).toEqual({ title: "Y" });
      expect(config.guides).toEqual([
        { type: "axis", scale: "x", tick: { length: 9 }, style: { tickLabel: { fontSize: 24 } } },
      ]);
      expect(config.scales).toEqual({ "p 99": { type: "linear" } });
      expect(() => renderToSVG({ ...config, width: 300, height: 200 })).not.toThrow();
    }
    expect(shared).toEqual({ length: 9, fontSize: 24 });
  });

  it("leaves out the unknown property itself where names hold dots", () => {
    const spec = {
      version: 1,
      data: { t: { columns: { x: [1, 2], y: [3, 4] } } },
      marks: [{ type: "line", x: "x", y: "y" }],
      scales: { s: { type: "linear", tiks: 1 }, "s.tiks": { type: "linear" } },
    } as unknown as ChartSpec;
    const { config, unknown } = loadSpec(spec, [], { unknown: "ignore" });
    expect(unknown).toEqual(["scales.s.tiks"]);
    expect(config.scales).toEqual({ s: { type: "linear" }, "s.tiks": { type: "linear" } });
    expect(() => renderToSVG({ ...config, width: 300, height: 200 })).not.toThrow();
  });
});

describe("refuseUnknown", () => {
  it("takes only whole names of its list, an empty one or two together not", () => {
    const names = [" x y "] as const;
    expect(() => refuseUnknown("f", { x: 1, y: undefined }, names)).not.toThrow();
    expect(refusal(() => refuseUnknown("f", { "x y": 1 }, names)).path).toBe('["x y"]');
    expect(refusal(() => refuseUnknown("f", { "": 1 }, names)).path).toBe('[""]');
  });
});

describe("checkOptions", () => {
  const inner = keys("label");
  const outer = keys("a b*|c|d", inner);

  it("unpacks only the settings in use and shares each lookup across checks", () => {
    const labels = keys("label");
    const settings = keys("a b*", labels);
    expect(settings.options).toBeUndefined();
    checkOptions("f", { a: 1, b: false }, settings, REFUSAL);
    expect(labels.options).toBeUndefined();
    checkOptions("f", { b: { label: 2 } }, settings, REFUSAL);
    const options = labels.options;
    expect(options?.has("label")).toBe(true);
    checkOptions("f", { b: { label: 3 } }, settings, REFUSAL);
    expect(labels.options).toBe(options);
  });

  it("checks records by any name, and lists of a record's items", () => {
    const named = record(inner);
    expect(() =>
      checkOptions("f", { p: { label: 1 }, "q r": { label: 2 } }, named, REFUSAL),
    ).not.toThrow();
    expect(refusal(() => checkOptions("f", { "q r": { lable: 2 } }, named, REFUSAL))).toMatchObject(
      {
        path: '["q r"].lable',
        message: 'f ["q r"].lable: no such option; did you mean "label"?',
      },
    );
    const fields = keys("fields*", record(inner, keys("match label")));
    expect(() =>
      checkOptions("f", { fields: [{ match: 1, label: 2 }] }, fields, REFUSAL),
    ).not.toThrow();
    expect(() => checkOptions("f", { fields: { p: { label: 1 } } }, fields, REFUSAL)).not.toThrow();
    expect(
      refusal(() => checkOptions("f", { fields: [{ mach: 1 }] }, fields, REFUSAL)).message,
    ).toBe('f fields[0].mach: no such option; did you mean "match"?');
  });

  it("refuses forms given together, of those given defined", () => {
    expect(() => checkOptions("f", { a: 1, c: 1 }, outer, REFUSAL)).not.toThrow();
    expect(() => checkOptions("f", { c: 1, d: undefined }, outer, REFUSAL)).not.toThrow();
    expect(refusal(() => checkOptions("f", { c: 1, d: 2 }, outer, REFUSAL)).message).toBe(
      "f d: not taken with c; drop one of them",
    );
  });

  it("checks settings in lists and leaves values that are not objects alone", () => {
    expect(() => checkOptions("f", { b: [{ label: 1 }, 2, null] }, outer, REFUSAL)).not.toThrow();
    expect(
      refusal(() => checkOptions("f", { b: [{ label: 1 }, { lable: 1 }] }, outer, REFUSAL)).path,
    ).toBe("b[1].lable");
    expect(() => checkOptions("f", { b: new Map([["lable", 1]]) }, outer, REFUSAL)).not.toThrow();
  });
});
