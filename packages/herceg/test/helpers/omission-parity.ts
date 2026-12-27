// Checks each omission report a test file reads against the report of the
// chart's options alone (`omissions(options)`) and against SVG exports of
// them at other sizes: what marks leave out depends on neither drawing nor
// the size drawn at. A file calls `checkOmissionParity()` once; from then
// on every report its tests read of a model (`model.omissions()`, an
// export's `report: true`, a live chart's `getOmissions()`, the
// description's sentences) is compared, once per configuration, data, and
// state it is read in.

import { afterAll, beforeAll, expect } from "vitest";
import type { ChartOptions } from "../../src/dom/chart.ts";
import { ChartModel } from "../../src/model/model.ts";
import type { MarkOmissions, OmissionReport } from "../../src/model/omissions.ts";
import { omissions } from "../../src/render/omissions.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { ChartError } from "../../src/spec/errors.ts";

/**
 * Sizes the options are exported at, from tiny to large. A size a chart
 * refuses (its subplots do not fit) is no size it draws at, and is passed
 * over; at least two are compared.
 */
const SIZES = [
  [60, 40],
  [160, 120],
  [517, 283],
  [2000, 1200],
] as const;

/**
 * The options a model's state is drawn from: its configuration, with the
 * keys its legend hid (in the chart and in its subplots) and the node its
 * tree is drilled into as state options.
 */
function optionsOf(model: ChartModel): ChartOptions {
  // The size it was drawn at is left out: `omissions` lays out at its own.
  const { width, height, ...config } = model.config as ChartOptions;
  const { hidden } = model;
  const visibility = {
    hidden: [...hidden],
    ...config.panels?.overrides(hidden.panels),
  };
  const root = model.items?.drillRoot()?.key;
  return {
    ...config,
    visibility: visibility.hidden.length || visibility.panels ? visibility : undefined,
    drillRoot: root ?? undefined,
  };
}

/**
 * What a model's report is read of: its configuration (by identity), its
 * marks' tables' and views' revisions, and its state; a read of the same
 * is compared once.
 */
function stateOf(model: ChartModel, options: ChartOptions, marks: MarkOmissions[]) {
  const data = model.config.marks.map((mark) => {
    const { table, view } = mark as unknown as {
      table?: { version: number };
      view?: { revision: number };
    };
    return [table?.version, view?.revision];
  });
  return JSON.stringify([marks, data, options.visibility, options.drillRoot]);
}

/** Compares the report `marks` read of `model` with its options' (see the file's head). */
export function checkOmissionParity(): void {
  const { omissions: read, scene } = ChartModel.prototype;
  // Reads made while a scene is drawn (its caption's) and those of the
  // comparison itself are not compared.
  let quiet = 0;
  const checked = new WeakMap<ChartModel, { config: object; state: string }>();
  const compare = (model: ChartModel, marks: MarkOmissions[]) => {
    const options = optionsOf(model);
    const { config } = model;
    const state = stateOf(model, options, marks);
    const last = checked.get(model);
    if (last?.config === config && last.state === state) return;
    const report = omissions(options);
    expect(report.marks, "omissions(options) and the report read").toEqual(marks);
    // Static exports refuse a brush's selection, which counts nothing.
    const { selection, ...exported } = options;
    let compared = 0;
    for (const [width, height] of SIZES) {
      let drawn: OmissionReport;
      try {
        drawn = renderToSVG({ ...exported, width, height }, { report: true }).reports[0]!;
      } catch (error) {
        if (error instanceof ChartError && error.code === "layout-failed") continue;
        throw error;
      }
      // What there is room for depends on the size. Check the full report at
      // that size and keep comparing the counts and layer omissions across sizes.
      const { omittedAxes, omittedLegend, ...rest } = drawn;
      const { omittedAxes: axes, omittedLegend: legend, ...expected } = report;
      expect(rest, `SVG at ${width} x ${height}`).toEqual(expected);
      if (omittedAxes || axes || omittedLegend || legend)
        expect(drawn).toEqual(omissions({ ...options, width, height }));
      compared++;
    }
    expect(compared, "sizes compared").toBeGreaterThanOrEqual(2);
    checked.set(model, { config, state });
  };
  beforeAll(() => {
    ChartModel.prototype.scene = function (this: ChartModel, ...args) {
      quiet++;
      try {
        return scene.apply(this, args);
      } finally {
        quiet--;
      }
    };
    ChartModel.prototype.omissions = function (this: ChartModel) {
      const marks = read.call(this);
      if (quiet > 0) return marks;
      quiet++;
      try {
        compare(this, marks);
      } finally {
        quiet--;
      }
      return marks;
    };
  });
  afterAll(() => {
    ChartModel.prototype.scene = scene;
    ChartModel.prototype.omissions = read;
  });
}
