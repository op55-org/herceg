import type { Formatter } from "../format/format.ts";
import { isLayoutMark } from "../marks/layout-mark.ts";
import type { Mark, SummaryFacts } from "../marks/mark.ts";
import type { Series } from "../marks/series.ts";
import type { Say } from "./messages.ts";
import type { ChartModel } from "./model.ts";

const MAX_SERIES = 20;

/** A series' points, range, and last value (none for no facts), over its parts in every panel, as its mark represents them. */
function summarize(facts: SummaryFacts | undefined, name: string, f: Formatter, say: Say): string {
  if (!facts) return say("seriesEmpty", "{name}: no data", { name });
  const { count, min, max, last } = facts;
  return say(
    "seriesSummary",
    [
      "{name}: {count} point, from {min} to {max}, last {last}",
      "{name}: {count} points, from {min} to {max}, last {last}",
    ],
    { name, count, min: f(min), max: f(max), last: f(last) },
  );
}

/**
 * Text alternative for a chart: what it shows and a short summary of each
 * series. Charts drawn on Canvas have no other text representation of their
 * data, so this is what assistive technology reads.
 */
export function describeChart(model: ChartModel): string {
  const { config, say } = model;
  // Layout marks say what they drew: in panels, each after its panel's name.
  const items = model.layoutSummary(undefined, MAX_SERIES);
  // The title is the chart's name, which is read before its description.
  const parts = [config.description];
  // What the plot says in place of data, unless told to say nothing.
  const empty = model.empty && say("empty", "No data");
  // Layout marks' summaries say so themselves, but for the application's own words.
  const own = empty && config.messages?.empty ? `${empty}.` : undefined;
  if (model.layout) parts.push(items, own, ...model.omissionText());
  else {
    // Marks with a `description` say that alone, or nothing (`annotationSummaries`).
    const series = model.series().filter((s) => model.markOf(s)?.spec.description === undefined);
    // Annotations and layout marks describe themselves; the chart kind names the data marks.
    const types = [
      ...new Set(
        config.marks
          .filter(
            (mark) =>
              !isLayoutMark(mark) &&
              !(mark as Mark).describe &&
              mark.spec.description === undefined,
          )
          .map((mark) => mark.spec.type as "line"),
      ),
    ];
    const names = types.map((type, i) =>
      say(type, `${i ? type : type[0]!.toUpperCase() + type.slice(1)} chart`),
    );
    const second = names.pop();
    const first = names.join(", ");
    if (config.x?.breaks) parts.push(say("timeBreaks", "The time axis leaves out breaks in time."));
    if (second) {
      const kinds = first ? say("and", "{first} and {second}", { first, second }) : second;
      parts.push(
        say("chartSummary", "{kinds} with {count} series.", { kinds, count: series.length }),
      );
    }
    const panelLayout = config.facet ?? config.panels;
    if (panelLayout) {
      const panels = model.allPanels().map(({ label }) => label);
      parts.push(
        panelLayout.describe(panels, MAX_SERIES, say, (field) => model.fieldLabel(field)),
        items,
      );
    }
    // With series on several value axes, each one's name says which it is on.
    const sides = new Set(series.map((s) => model.yScaleOf(s))).size > 1;
    const name = (s: Series) => {
      if (!sides) return s.label;
      const axis = model.yScaleOf(s);
      // Titles of parts are text by now: the guide compiler writes them.
      const unit = (
        axis === "y"
          ? config.y
          : axis === "yRight"
            ? config.yRight
            : config.yAxes?.find(({ name }) => name === axis)
      )?.title as string | undefined;
      const which =
        axis === "y"
          ? say("leftAxis", "left axis")
          : axis === "yRight"
            ? say("rightAxis", "right axis")
            : say("namedAxis", "axis {name}", { name: axis });
      return `${s.label} (${which}${unit ? `, ${unit}` : ""})`;
    };
    if (empty) parts.push(`${empty}.`);
    for (const s of empty ? [] : series.slice(0, MAX_SERIES)) {
      // Rows continuity and `where` leave out are not read either.
      const drawn = model.parts(s).map((part) => part.features?.shown?.(part) ?? part);
      const mark = model.markOf(s);
      const scales = mark && model.scalesOf(mark);
      const format = model.formatsOf(mark);
      // Computed units' inspectors write shares; descriptions read raw data.
      const along = mark?.formatInspection
        ? format.value
        : mark?.tooltip === "y"
          ? format.x
          : format.y;
      const facts = model.factsOf(s);
      const write = (facts: SummaryFacts | undefined, f: Formatter) =>
        summarize(facts, name(s), f, say);
      const sentence =
        mark?.summarize?.(drawn, name(s), {
          sentence: write,
          format,
          locale: config.locale,
          x: scales?.x,
          y: scales?.y,
          bands: model.bands,
          facts,
        }) ?? write(facts && facts.lastRow >= 0 ? facts : undefined, s.write?.(along) ?? along);
      parts.push(`${sentence}.`);
      // A value field's description follows its first series (parts without text are left out).
      if (!parts.includes(s.about)) parts.push(s.about);
    }
    const count = series.length - MAX_SERIES;
    if (count > 0 && !empty) parts.push(say("moreSeries", "{count} more series.", { count }));
    parts.push(...model.omissionText());
  }
  // Charts of layout marks have no annotations or navigator.
  parts.push(
    ...model.legendSummaries(),
    ...model.annotationSummaries(),
    config.navigator?.describe(model),
    config.rowSelection?.describe(model),
  );
  return parts.filter(Boolean).join(" ");
}

/**
 * A mounted chart's description: what it shows, and how keys read it,
 * where they read anything (annotations and dendrograms alone they do not),
 * and `i` where it has series.
 */
export function chartDescription(model: ChartModel): string {
  const { say, items } = model;
  const series = model.series().length > 0;
  return [
    describeChart(model),
    (items || series) && say("readKeys", "Focus the chart and use the arrow keys to read values."),
    series && say("readAllKeys", "Press i to read every series."),
    items?.hint,
  ]
    .filter(Boolean)
    .join(" ");
}
