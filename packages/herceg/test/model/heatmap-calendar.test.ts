// Calendar heatmaps: the days of a time field by week and weekday, or by
// month and day of the month, in the chart's time zone.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { fromWall } from "../../src/format/zone.ts";
import { estimateText } from "../../src/layout/text.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { placeCalendar } from "../../src/marks/heatmap-calendar.ts";
import { rowOf } from "../../src/marks/series.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import type { RasterGeometry, Scene, SegmentGeometry } from "../../src/scene/scene.ts";
import type { ChartSpec, HeatmapCalendarSpec } from "../../src/spec/spec.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { DARK } from "../../src/theme.ts";
import { cellOf } from "../helpers/keyboard.ts";
import { panelSeries, xScale, yScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function build(config: ChartConfig, width = 600, height = 300) {
  const model = new ChartModel({ locale: "en-US", timeZone: "UTC", legend: false, ...config });
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

/** Days from `first` (a UTC date), `count` of them, skipping `missing` (offsets), valued by offset. */
function days(first: number, count: number, missing: number[] = []) {
  const offsets = [...Array(count).keys()].filter((d) => !missing.includes(d));
  return table({ day: time(offsets.map((d) => first + d * DAY)), n: offsets });
}

/** The value of the cell under a pixel, if any. */
function valueAt(model: ChartModel, px: number, py: number) {
  return model.inspect(px, py)?.points[0]?.value;
}

const categories = (model: ChartModel) => yScale(model)!.categories;

describe("calendar heatmaps by week", () => {
  // Thursday, January 1, 2026, to Wednesday the 14th.
  const january = Date.UTC(2026, 0, 1);

  it("put each week in a column along time and each weekday in a row, Monday first", () => {
    const { model, scene } = build({
      marks: [heatmap(days(january, 14, [6]), { date: "day", color: "n" })],
    });
    expect(xScale(model)!.type).toBe("time");
    // Whole weeks from Monday, December 29, to Sunday, January 18.
    expect(xScale(model)!.domain).toEqual([Date.UTC(2025, 11, 29), Date.UTC(2026, 0, 19)]);
    expect(categories(model)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    const raster = scene.panels[0]!.marks[0] as RasterGeometry;
    // UTC weeks are a lattice: a pixel per week and weekday.
    expect([raster.columns, raster.rows]).toEqual([3, 7]);
    const x = xScale(model)!;
    const y = yScale(model)!;
    const at = (offset: number, weekday: number) =>
      valueAt(model, x.map(january + offset * DAY + 12 * HOUR), y.map(weekday));
    // January 1 is a Thursday, January 12 a Monday; the 7th has no row.
    expect(at(0, 3)).toBe(0);
    expect(at(11, 0)).toBe(11);
    expect(at(6, 2)).toBeUndefined();
    // Days before the first and after the last are empty.
    expect(valueAt(model, x.map(Date.UTC(2025, 11, 29, 12)), y.map(0))).toBeUndefined();
    const inspection = model.inspect(x.map(january + 12 * HOUR), y.map(3))!;
    expect(inspection.points[0]!.label).toBe("Thu");
    expect(describeChart(model)).toContain("n: 13 cells in 3 columns and 7 rows");
  });

  it("start weeks on the day asked for", () => {
    const { model } = build({
      marks: [heatmap(days(january, 14), { date: "day", color: "n", weekStart: "sun" })],
    });
    expect(categories(model)).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    expect(xScale(model)!.domain).toEqual([Date.UTC(2025, 11, 28), Date.UTC(2026, 0, 18)]);
  });

  it("follow the zone's midnights across a clock change", () => {
    // New York's clocks spring forward on Sunday, March 8, 2026.
    const midnights = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) =>
      d < 7 ? Date.UTC(2026, 2, 2 + d, 5) : Date.UTC(2026, 2, 2 + d, 4),
    );
    const placed = placeCalendar(
      Float64Array.from(midnights),
      "weeks",
      "mon",
      "America/New_York",
      "en-US",
    );
    const weeks = placed.weeks!;
    expect(weeks.lattice).toBeUndefined();
    // Monday the 2nd to Monday the 9th is an hour short of a week.
    expect([weeks.lower[0], weeks.upper[0], weeks.upper[1]]).toEqual([
      Date.UTC(2026, 2, 2, 5),
      Date.UTC(2026, 2, 9, 4),
      Date.UTC(2026, 2, 16, 4),
    ]);
    expect(Array.from(placed.rows.across)).toEqual([0, 1, 2, 3, 4, 5, 6, 0, 1, 2]);
    const data = table({ day: time(midnights), n: midnights.map((_, i) => i) });
    const { model } = build({
      timeZone: "America/New_York",
      marks: [heatmap(data, { date: "day", color: "n" })],
    });
    const x = xScale(model)!;
    const y = yScale(model)!;
    for (const [i, t] of midnights.entries())
      expect(valueAt(model, x.map(t + 12 * HOUR), y.map(i % 7))).toBe(i);
  });

  it("end every week at the zone's next week start, the last one too", () => {
    const weeks = (day: number) =>
      placeCalendar(Float64Array.from([day]), "weeks", "mon", "America/New_York", "en-US").weeks!;
    // Monday, March 2, 2026: the week's clocks spring forward on the 8th.
    const spring = weeks(Date.UTC(2026, 2, 2, 17));
    expect([spring.lower[0], spring.upper[0]]).toEqual([
      Date.UTC(2026, 2, 2, 5),
      Date.UTC(2026, 2, 9, 4),
    ]);
    expect(spring.lattice).toBeUndefined();
    // Tuesday, October 27: the week's clocks fall back on November 1.
    const autumn = weeks(Date.UTC(2026, 9, 27, 17));
    expect([autumn.lower[0], autumn.upper[0]]).toEqual([
      Date.UTC(2026, 9, 26, 4),
      Date.UTC(2026, 10, 2, 5),
    ]);
    // A week without a clock change is a lattice of one.
    expect(weeks(Date.UTC(2026, 0, 6, 17)).lattice).toBeDefined();
  });

  it("place a leap day and show the last of the rows sharing a day", () => {
    const leap = Date.UTC(2024, 1, 29);
    const data = table({
      day: time([leap, leap + 3 * HOUR, leap + 6 * HOUR]),
      n: [1, 2, Number.NaN],
    });
    const { model } = build({ marks: [heatmap(data, { date: "day", color: "n" })] });
    // February 29, 2024 was a Thursday.
    const x = xScale(model)!;
    expect(valueAt(model, x.map(leap + 12 * HOUR), yScale(model)!.map(3))).toBe(2);
  });

  it("zoom along the weeks, and step week by week and day by day", () => {
    const { model } = build({
      interaction: { zoom: "x" },
      marks: [heatmap(days(january, 14), { date: "day", color: "n" })],
    });
    setViewport(model, [Date.UTC(2026, 0, 5), Date.UTC(2026, 0, 12)]);
    model.scene(estimateText);
    expect(xScale(model)!.domain).toEqual([Date.UTC(2026, 0, 5), Date.UTC(2026, 0, 12)]);
    const series = panelSeries(model, "")[0]!;
    const value = (position: number | undefined) => series.values[rowOf(series, position!)];
    const step = (position: number, columns: number, rows: number) =>
      cellOf(model, "", series.key, position, columns, rows);
    // The top left cell: Monday of the first week holding a day, the 5th.
    const first = step(-1, 0, 0)!;
    expect(value(first)).toBe(4);
    expect(value(step(first, 1, 0))).toBe(11);
    // Rows of weekdays run down.
    expect(value(step(first, 0, -1))).toBe(5);
  });

  it("refuse time breaks", () => {
    expect(() =>
      build({
        x: { breaks: timeBreaks([{ weekdays: ["sat", "sun"] }]) },
        marks: [heatmap(days(january, 14), { date: "day", color: "n" })],
      }),
    ).toThrow("heatmap date: calendars cannot leave out time breaks");
  });
});

describe("calendar heatmaps by month", () => {
  it("put each month in a row and each day of the month in a column", () => {
    // January 30 to March 2, 2024, without February 10; then June 1.
    const first = Date.UTC(2024, 0, 30);
    const data = days(first, 33, [11]);
    data.append({ day: [Date.UTC(2024, 5, 1)], n: [99] });
    const { model, scene } = build({
      marks: [heatmap(data, { date: "day", color: "n", calendar: "months" })],
    });
    expect(xScale(model)!.categories).toEqual(Array.from({ length: 31 }, (_, d) => String(d + 1)));
    // Every month from the first day's to the last's, in order down the plot.
    expect(categories(model)).toEqual([
      "Jan 2024",
      "Feb 2024",
      "Mar 2024",
      "Apr 2024",
      "May 2024",
      "Jun 2024",
    ]);
    const raster = scene.panels[0]!.marks[0] as RasterGeometry;
    expect([raster.columns, raster.rows]).toEqual([31, 6]);
    const x = xScale(model)!;
    const y = yScale(model)!;
    const at = (day: number, month: number) => valueAt(model, x.map(day - 1), y.map(month));
    expect(at(30, 0)).toBe(0);
    // The leap day, the missing 10th, and dates February does not have.
    expect(at(29, 1)).toBe(30);
    expect(at(10, 1)).toBeUndefined();
    expect(at(30, 1)).toBeUndefined();
    expect(at(1, 5)).toBe(99);
    expect(at(1, 4)).toBeUndefined();
  });

  it("label Gregorian months and days in any locale", () => {
    const placed = placeCalendar(
      Float64Array.from([Date.UTC(2026, 0, 1)]),
      "months",
      "mon",
      "UTC",
      "fa-IR",
    );
    const gregorian = (options: Intl.DateTimeFormatOptions, at: number) =>
      new Intl.DateTimeFormat("fa-IR", { ...options, calendar: "gregory", timeZone: "UTC" }).format(
        at,
      );
    expect(placed.bands.along!.labels).toEqual([
      gregorian({ year: "numeric", month: "short" }, Date.UTC(2026, 0, 1)),
    ]);
    expect(placed.bands.across.labels[11]).toBe(
      gregorian({ day: "numeric" }, Date.UTC(2026, 0, 12)),
    );
  });

  it("place days in the chart's zone", () => {
    // 03:00 UTC on March 1 is still February 28 in New York.
    const data = table({ day: time([Date.UTC(2026, 2, 1, 3)]), n: [5] });
    const { model } = build({
      timeZone: "America/New_York",
      marks: [heatmap(data, { date: "day", color: "n", calendar: "months" })],
    });
    expect(categories(model)).toEqual(["Feb 2026"]);
    expect(valueAt(model, xScale(model)!.map(27), yScale(model)!.map(0))).toBe(5);
  });
});

describe("calendars along either axis", () => {
  const january = Date.UTC(2026, 0, 1);

  it("run weeks down a time axis that keeps its way when zoomed, or as its domain says [contract:heatmap.calendar.orient]", () => {
    const marks = [heatmap(days(january, 28, [6]), { date: "day", color: "n", orient: "y" })];
    const { model } = build({ interaction: { zoom: "y" }, marks });
    expect(xScale(model)!.categories).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    // The first week, from December 29, at the top.
    const weeks = [Date.UTC(2025, 11, 29), Date.UTC(2026, 1, 2)] as const;
    expect(yScale(model)!.domain).toEqual([weeks[1], weeks[0]]);
    const at = (offset: number, weekday: number) =>
      valueAt(
        model,
        xScale(model)!.map(weekday),
        yScale(model)!.map(january + (offset + 0.5) * DAY),
      );
    // January 1 is a Thursday, the 12th a Monday; the 7th has no row.
    expect([at(0, 3), at(11, 0), at(6, 2)]).toEqual([0, 11, undefined]);
    // Down is a week later, and left a day earlier, over the missing one.
    const series = panelSeries(model, "")[0]!;
    const step = (position: number, columns: number, rows: number) =>
      cellOf(model, "", series.key, position, columns, rows)!;
    const eighth = step(step(-1, 0, 0), 0, -1);
    expect(series.values[eighth]).toBe(7);
    expect(series.values[step(eighth, -1, 0)]).toBe(5);
    setViewport(model, { y: [Date.UTC(2026, 0, 5), Date.UTC(2026, 0, 19)] });
    model.scene(estimateText);
    expect(yScale(model)!.domain).toEqual([Date.UTC(2026, 0, 19), Date.UTC(2026, 0, 5)]);
    expect(at(11, 0)).toBe(11);
    const up = build({ y: { domain: [...weeks] }, marks }).model;
    expect(yScale(up)!.domain).toEqual(weeks);
  });

  it("run months across, days down", () => {
    const { model } = build({
      marks: [
        heatmap(days(january, 60), { date: "day", color: "n", calendar: "months", orient: "x" }),
      ],
    });
    expect(xScale(model)!.categories).toEqual(["Jan 2026", "Feb 2026", "Mar 2026"]);
    expect(categories(model)).toHaveLength(31);
    // February 3, in the second column.
    expect(valueAt(model, xScale(model)!.map(1), yScale(model)!.map(2))).toBe(33);
  });
});

describe("calendar borders", () => {
  type Borders = NonNullable<HeatmapCalendarSpec["borders"]>;
  const bordersOf = (scene: Scene) =>
    scene.panels[0]!.marks.filter((mark) => mark.kind === "segments") as SegmentGeometry[];

  // Eight months in New York, over a year's end and both clock changes,
  // without a day at a month's end, a week over one, and two whole months.
  const first = Date.UTC(2025, 8, 17);
  const missing = [13, ...Array.from({ length: 7 }, (_, d) => 72 + d)];
  const zone = "America/New_York";
  const offsets = [...Array(240).keys()].filter(
    (d) => !missing.includes(d) && !(d >= 106 && d < 165),
  );
  const data = table({
    day: time(offsets.map((d) => fromWall(zone, first + d * DAY))),
    n: offsets,
  });

  const MONTHS = { month: 1, quarter: 3, year: 12 };
  const text = (options: Intl.DateTimeFormatOptions, day: number) =>
    new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(day);

  /**
   * Checks the borders of the calendar `from` one day `to` another in a
   * panel: a line between every two of its cells side by side whose days
   * are in different units, and no more. Returns how many it found.
   */
  function expectBorders(
    model: ChartModel,
    scene: Scene,
    [from, to]: [number, number],
    options: { every: keyof typeof MONTHS } & Pick<
      HeatmapCalendarSpec,
      "calendar" | "orient" | "weekStart"
    >,
    panel = 0,
  ): number {
    const { every, calendar = "weeks", weekStart } = options;
    const { orient = calendar === "weeks" ? "x" : "y" } = options;
    const { key } = model.panels()[panel]!;
    const { x, y } = model.inspectorOf(key)!.frame;
    const [along, across] = orient === "x" ? [x, y] : [y, x];
    const at = (scale: typeof x, label: string) => {
      const place = scale.categories!.indexOf(label);
      return place < 0 ? Number.NaN : scale.map(place);
    };
    const cells: { unit: number; along: number; across: number }[] = [];
    for (let day = from; day <= to; day += DAY) {
      const date = new Date(day);
      const weekday = (date.getUTCDay() + (weekStart === "sun" ? 0 : 6)) % 7;
      cells.push({
        unit: Math.floor((date.getUTCFullYear() * 12 + date.getUTCMonth()) / MONTHS[every]),
        ...(calendar === "weeks"
          ? {
              along: along.map(fromWall(zone, day - weekday * DAY + 3.5 * DAY)),
              across: at(across, text({ weekday: "short" }, day)),
            }
          : {
              along: at(along, text({ month: "short", year: "numeric" }, day)),
              across: at(across, text({ day: "numeric" }, day)),
            }),
      });
    }
    const [geometry] = scene.panels[panel]!.marks.filter((g) => g.kind === "segments");
    const { coords, count, strokeWidth } = geometry as SegmentGeometry;
    const lined = (u: number, v: number) => {
      const [px, py] = orient === "x" ? [u, v] : [v, u];
      for (let i = 0; i < count * 4; i += 4)
        if (
          px > coords[i]! - 0.5 &&
          px < coords[i + 2]! + 0.5 &&
          py > coords[i + 1]! - 0.5 &&
          py < coords[i + 3]! + 0.5
        )
          return true;
      return false;
    };
    const long =
      calendar === "months" ? along.bandwidth! : Math.abs(along.map(7 * DAY) - along.map(0));
    const wide = across.bandwidth!;
    const near = (a: number, b: number) => Math.abs(a - b) < 0.3;
    let [found, length] = [0, 0];
    for (const a of cells)
      for (const b of cells) {
        const [u, v] = [Math.abs(b.along - a.along), b.across - a.across];
        // The cell beside it, or the one below; each pair once.
        const beside = near(u, long) && near(v, 0) && cells.indexOf(b) > cells.indexOf(a);
        if (!beside && !(near(u, 0) && near(v, wide))) continue;
        const differs = a.unit !== b.unit;
        const place = lined((a.along + b.along) / 2, (a.across + b.across) / 2);
        if (place !== differs) expect.fail(`${every}: ${JSON.stringify([a, b])} lined: ${place}`);
        if (differs) [found, length] = [found + 1, length + (beside ? wide : long)];
      }
    let drawn = 0;
    for (let i = 0; i < count * 4; i += 4)
      drawn += coords[i + 2]! - coords[i]! + coords[i + 3]! - coords[i + 1]! - strokeWidth;
    expect(Math.abs(drawn - length), `${every}: ${drawn} of ${length} pixels`).toBeLessThan(1);
    return found;
  }

  for (const calendar of ["weeks", "months"] as const)
    for (const orient of ["x", "y"] as const)
      it(`stand between days of different months, and no others: ${calendar} along ${orient}`, () => {
        for (const every of ["month", "quarter", "year"] as const) {
          const options = { calendar, orient, every };
          const { model, scene } = build({
            timeZone: zone,
            marks: [heatmap(data, { date: "day", color: "n", calendar, orient, borders: every })],
          });
          const range: [number, number] = [first, first + 239 * DAY];
          expect(expectBorders(model, scene, range, options)).toBeGreaterThan(5);
        }
      });

  it("follow the weekdays and months a panel shows, and the order it shows them in", () => {
    const options = { date: "day", color: "n", borders: "month" } as const;
    // Mondays in a panel of their own, and in months, February apart from the others.
    const start = Date.UTC(2026, 0, 12);
    const all = [...Array(80).keys()];
    const range: [number, number] = [start, start + 79 * DAY];
    const day = time(all.map((d) => fromWall(zone, start + d * DAY)));
    for (const calendar of ["weeks", "months"] as const) {
      const region = all.map((d) => {
        const date = new Date(start + d * DAY);
        return (calendar === "weeks" ? date.getUTCDay() : date.getUTCMonth()) === 1 ? "b" : "a";
      });
      const { model, scene } = build({
        timeZone: zone,
        facet: facet("region"),
        y: { scope: "panel" },
        marks: [heatmap(table({ day, region, n: all }), { ...options, calendar })],
      });
      const lone = model
        .panels()
        .findIndex(({ key }) => model.inspectorOf(key)!.frame.y.categories!.length === 1);
      const shown = { every: "month", calendar } as const;
      expect(expectBorders(model, scene, range, shown, 1 - lone), calendar).toBeGreaterThan(5);
      if (calendar === "weeks")
        expect(expectBorders(model, scene, range, shown, lone)).toBeGreaterThan(1);
      else expect(scene.panels[lone]!.marks.map(({ kind }) => kind)).toEqual(["raster"]);
    }
    // Weeks from Sunday on the weekdays of a calendar's from Monday.
    const { model, scene } = build({
      timeZone: zone,
      marks: [
        heatmap(table({ day, n: all }), { date: "day", color: "n" }),
        heatmap(table({ day, n: all }), { ...options, weekStart: "sun" }),
      ],
    });
    expectBorders(model, scene, range, { every: "month", weekStart: "sun" });
  });

  it("take the color the chart is drawn on, or the look given [contract:heatmap.calendar.borders]", () => {
    const drawn = (borders: Borders, config: Partial<ChartConfig> = {}, width?: number) =>
      bordersOf(
        build({ marks: [heatmap(data, { date: "day", color: "n", borders })], ...config }, width)
          .scene,
      )[0];
    expect(drawn("month", { theme: "dark" })).toMatchObject({ stroke: DARK.background, dash: [] });
    const apart = [heatmap(data, { date: "day", color: "n", borders: "month", gap: 3 })];
    expect(drawn("month", { marks: apart })!.strokeWidth).toBe(5);
    // Cells under 6 pixels wide, then months under 4 pixels.
    expect(drawn("month", {}, 200)!.strokeWidth).toBe(1);
    const decades = table({ day: time([0, 100 * 365 * DAY]), n: [1, 2] });
    const long = [heatmap(decades, { date: "day", color: "n", borders: "month" })];
    expect(drawn("month", { marks: long })).toBeUndefined();
    // Also between the two, where no week holds a day.
    const between = { show: false, domain: [30 * 365 * DAY, 70 * 365 * DAY] } as const;
    expect(drawn("month", { marks: long, x: between })).toBeUndefined();
    expect(
      drawn({ every: "year", stroke: "#f00", strokeWidth: 3, dash: "--", opacity: 0.5 }),
    ).toMatchObject({ stroke: "#f00", strokeWidth: 3, dash: [3 * 3.7, 3 * 1.6], opacity: 0.5 });
  });
});

describe("calendar heatmap specs", () => {
  const data = {
    t: { columns: { day: { type: "time", values: ["2026-01-01", "2026-01-02"] }, n: [1, 2] } },
  };
  const spec = (mark: object): ChartSpec =>
    ({ data, marks: [{ type: "heatmap", color: "n", ...mark }] }) as unknown as ChartSpec;

  it("refuse looks no line has, where the mark is made", () => {
    const table1 = table({ day: time([0]), n: [1] });
    const made = (look: object) => () =>
      heatmap(table1, { date: "day", color: "n", borders: { every: "month", ...look } });
    expect(made({ strokeWidth: -5 })).toThrow(
      "heatmap borders.strokeWidth: expected a number of at least 0; received -5",
    );
    expect(made({ opacity: 2 })).toThrow(
      "heatmap borders.opacity: expected a number from 0 to 1; received 2",
    );
  });

  it("take a date or x and y, not both", () => {
    expect(() => validateSpec(spec({ date: "day", x: "day" }))).toThrow(
      "heatmap x: a calendar places its date itself; drop x",
    );
    expect(() => validateSpec(spec({ x: "day" }))).toThrow(
      "heatmap: needs x and y (or x1 and x2, y1 and y2), or a date to lay out as a calendar",
    );
    for (const [option, value] of [
      ["calendar", "weeks"],
      ["weekStart", "sun"],
      ["orient", "y"],
      ["borders", "month"],
    ])
      expect(() => validateSpec(spec({ x: "day", y: "n", [option!]: value }))).toThrow(
        `heatmap ${option}: applies to calendars of a date; give date or drop ${option}`,
      );
    expect(() => validateSpec(spec({ date: "day", borders: "week" }))).toThrow(
      'borders: expected "month", "quarter", or "year"; received "week"',
    );
    expect(() => validateSpec(spec({ date: "day", borders: { stroke: "red" } }))).toThrow(
      "borders.every: required",
    );
    expect(() => validateSpec(spec({ date: "day", calendar: "months", weekStart: "sun" }))).toThrow(
      "heatmap weekStart: for calendars of weeks",
    );
    expect(() => validateSpec(spec({ date: "day", calendar: "years" }))).toThrow(/calendar/);
    const numbers = table({ day: [1, 2], n: [1, 2], name: ["a", "b"] });
    expect(() => heatmap(numbers, { date: "day" as never, color: "n" })).toThrow(
      'heatmap date: field "day" holds number values; expected time; give Dates or time() values',
    );
    expect(() => heatmap(numbers, { date: "name" as never, color: "n" })).toThrow(
      'heatmap date: field "name" holds category values; expected time; give Dates or time() values',
    );
  });
});
