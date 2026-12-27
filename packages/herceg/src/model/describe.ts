import type { Formatter } from "../format/format.ts";
import { isLayoutMark } from "../marks/layout-mark.ts";
import type { Mark } from "../marks/mark.ts";
import type { Series } from "../marks/series.ts";
import type { ChartModel } from "./model.ts";
import type { SeriesFacts } from "./omissions.ts";

const MAX_SERIES = 20;

/** A series' points, range, and last value, over its parts in every panel, as its mark represents them. */
function summarize(facts: SeriesFacts | undefined, name: string, f: Formatter): string {
  if (!facts || facts.lastRow < 0) return `${name}: no data`;
  const { count, min, max, last } = facts;
  return `${name}: ${count} ${count === 1 ? "point" : "points"}, from ${f(min)} to ${f(max)}, last ${f(last)}`;
}

/**
 * Text alternative for a chart: what it shows and a short summary of each
 * series. Charts drawn on Canvas have no other text representation of their
 * data, so this is what assistive technology reads.
 */
export function describeChart(model: ChartModel): string {
  const { config } = model;
  // Layout marks say what they drew: in panels, each after its panel's name.
  const items = model.layoutSummary(undefined, MAX_SERIES);
  // The title is the chart's name, which is read before its description.
  const parts = [config.description];
  if (model.layout) parts.push(items, ...model.omissionText());
  else {
    // Marks with a `description` say that alone, or nothing (`annotationSummaries`).
    const series = model.series().filter((s) => model.markOf(s)?.spec.description === undefined);
    // Annotations and layout marks describe themselves; the chart kind names the data marks.
    const kinds = [
      ...new Set(
        config.marks
          .filter(
            (mark) =>
              !isLayoutMark(mark) &&
              !(mark as Mark).describe &&
              mark.spec.description === undefined,
          )
          .map((mark) => mark.spec.type),
      ),
    ].join(" and ");
    parts.push(config.x?.breaks?.description);
    if (kinds) {
      parts.push(`${kinds[0]!.toUpperCase()}${kinds.slice(1)} chart with ${series.length} series.`);
    }
    const panelLayout = config.facet ?? config.panels;
    if (panelLayout) {
      const panels = model.allPanels().map(({ label }) => label);
      parts.push(
        panelLayout.describe(panels, MAX_SERIES, (field) => model.fieldLabel(field)),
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
      const which = axis === "y" ? "left axis" : axis === "yRight" ? "right axis" : `axis ${axis}`;
      return `${s.label} (${which}${unit ? `, ${unit}` : ""})`;
    };
    for (const s of series.slice(0, MAX_SERIES)) {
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
      const sentence =
        mark?.summarize?.(drawn, name(s), {
          format,
          locale: config.locale,
          x: scales?.x,
          y: scales?.y,
          bands: model.bands,
          facts: model.factsOf(s),
        }) ?? summarize(model.factsOf(s), name(s), s.write?.(along) ?? along);
      parts.push(`${sentence}.`);
      // A value field's description follows its first series (parts without text are left out).
      if (!parts.includes(s.about)) parts.push(s.about);
    }
    if (series.length > MAX_SERIES) parts.push(`${series.length - MAX_SERIES} more series.`);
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
  const hint = model.items?.hint;
  const series = model.series().length > 0;
  const keys =
    model.items || series
      ? ` Focus the chart and use the arrow keys to read values${series ? ", and i to read every series" : ""}.`
      : "";
  return `${describeChart(model)}${keys}${hint ? ` ${hint}` : ""}`;
}
