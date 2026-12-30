// Compile-time checks, run by `npm run typecheck`: each component takes
// what the engine's function for it takes, by TypeScript's own identity
// (packages/herceg/test/helpers/props.ts): a mark element its mark
// function's options and table, over a table of each kind of field and the
// constants' and tables' forms of annotations; layout elements their
// helpers' options; <Legend> a legend's; <Chart> `ChartUpdate`'s options
// and each event's listener. scripts/check-contracts.mjs requires a check
// of every component the package exports.

import type {
  AnchorOptions,
  area,
  bar,
  boxen,
  boxplot,
  ChartError,
  ChartEvents,
  ChartListener,
  ChartUpdate,
  CustomDataOptions,
  CustomOptions,
  candlestick,
  contour,
  dendrogram,
  errorbar,
  funnel,
  gauge,
  geopoint,
  geoshape,
  graph,
  heatmap,
  hexbin,
  histogram,
  LegendGuideOptions,
  line,
  line3d,
  pie,
  point,
  point3d,
  RegionOptions,
  RuleOptions,
  radar,
  region,
  rug,
  rule,
  sankey,
  segment,
  sunburst,
  surface,
  Table,
  TextOptions,
  text,
  tree,
  treemap,
  violin,
  waterfall,
} from "herceg";
import type { GridEvents, GridModel, GridOptions } from "herceg/grid";
import type { PivotGridModel, PivotGridOptions } from "herceg/grid/pivot";
import type { RemoteGridModel, RemoteGridOptions } from "herceg/grid/remote";
import type { GridLayoutSettings, InsetOptions, PanelDefinition, Tracks } from "herceg/layout";
import type { ReactNode } from "react";
import type { MarkProps, Mixed, Takes } from "../../herceg/test/helpers/props.ts";
import type { PivotGrid } from "../src/grid/pivot.tsx";
import type { RemoteGrid } from "../src/grid/remote.tsx";
import type { Grid } from "../src/grid.tsx";
import type { Legend } from "../src/guides.tsx";
import type {
  Anchor,
  Area,
  Bar,
  Boxen,
  BoxPlot,
  Candlestick,
  Chart,
  Contour,
  Custom,
  Dendrogram,
  ErrorBar,
  Funnel,
  Gauge,
  GeoPoint,
  GeoShape,
  Graph,
  Heatmap,
  Hexbin,
  Histogram,
  HostAttributes,
  Line,
  Line3D,
  Pie,
  Point,
  Point3D,
  Radar,
  Region,
  Rug,
  Rule,
  Sankey,
  Segment,
  Sunburst,
  Surface,
  Text,
  Tree,
  Treemap,
  Violin,
  Waterfall,
} from "../src/index.ts";
import type { Cell, Columns, GridLayout, Inset, Panel, Rows } from "../src/layout.tsx";

/** A component's props: those of its last call signature, or with `First`, its first. */
type PropsOf<C> = C extends (props: infer P) => unknown ? P : never;
type First<C> = C extends { (props: infer P): null; (props: never): null } ? P : never;
type Children = { children?: ReactNode };
type Table_ = Table<Mixed>;

true satisfies Takes<PropsOf<typeof Area<Table_>>, MarkProps<typeof area<Table_>>>;
true satisfies Takes<PropsOf<typeof Bar<Table_>>, MarkProps<typeof bar<Table_>>>;
true satisfies Takes<PropsOf<typeof Boxen<Table_>>, MarkProps<typeof boxen<Table_>>>;
true satisfies Takes<PropsOf<typeof BoxPlot<Table_>>, MarkProps<typeof boxplot<Table_>>>;
true satisfies Takes<PropsOf<typeof Candlestick<Table_>>, MarkProps<typeof candlestick<Table_>>>;
true satisfies Takes<PropsOf<typeof Contour<Table_>>, MarkProps<typeof contour<Table_>>>;
true satisfies Takes<PropsOf<typeof Custom<undefined>>, CustomOptions & { data?: undefined }>;
true satisfies Takes<
  PropsOf<typeof Custom<Table_>>,
  CustomDataOptions<Mixed> & { data: Table_ | null | undefined }
>;
true satisfies Takes<PropsOf<typeof Dendrogram<Table_>>, MarkProps<typeof dendrogram<Table_>>>;
true satisfies Takes<PropsOf<typeof ErrorBar<Table_>>, MarkProps<typeof errorbar<Table_>>>;
true satisfies Takes<PropsOf<typeof Funnel<Table_>>, MarkProps<typeof funnel<Table_>>>;
true satisfies Takes<PropsOf<typeof Gauge<Table_>>, MarkProps<typeof gauge<Table_>>>;
true satisfies Takes<PropsOf<typeof GeoPoint<Table_>>, MarkProps<typeof geopoint<Table_>>>;
true satisfies Takes<PropsOf<typeof GeoShape<Table_>>, MarkProps<typeof geoshape<Table_>>>;
true satisfies Takes<
  PropsOf<typeof Graph<Table_, Table_>>,
  MarkProps<typeof graph<Table_, Table_>>
>;
true satisfies Takes<PropsOf<typeof Heatmap<Table_>>, MarkProps<typeof heatmap<Table_>>>;
true satisfies Takes<PropsOf<typeof Hexbin<Table_>>, MarkProps<typeof hexbin<Table_>>>;
true satisfies Takes<PropsOf<typeof Histogram<Table_>>, MarkProps<typeof histogram<Table_>>>;
true satisfies Takes<PropsOf<typeof Line<Table_>>, MarkProps<typeof line<Table_>>>;
true satisfies Takes<PropsOf<typeof Line3D<Table_>>, MarkProps<typeof line3d<Table_>>>;
true satisfies Takes<PropsOf<typeof Pie<Table_>>, MarkProps<typeof pie<Table_>>>;
true satisfies Takes<PropsOf<typeof Point<Table_>>, MarkProps<typeof point<Table_>>>;
true satisfies Takes<PropsOf<typeof Point3D<Table_>>, MarkProps<typeof point3d<Table_>>>;
true satisfies Takes<PropsOf<typeof Radar<Table_>>, MarkProps<typeof radar<Table_>>>;
true satisfies Takes<First<typeof Region>, RegionOptions>;
true satisfies Takes<PropsOf<typeof Region<Table_>>, MarkProps<typeof region<Table_>>>;
true satisfies Takes<PropsOf<typeof Rug<Table_>>, MarkProps<typeof rug<Table_>>>;
true satisfies Takes<PropsOf<typeof Segment<Table_>>, MarkProps<typeof segment<Table_>>>;
true satisfies Takes<First<typeof Rule>, RuleOptions>;
true satisfies Takes<PropsOf<typeof Rule<Table_>>, MarkProps<typeof rule<Table_>>>;
true satisfies Takes<PropsOf<typeof Sankey<Table_>>, MarkProps<typeof sankey<Table_>>>;
true satisfies Takes<PropsOf<typeof Sunburst<Table_>>, MarkProps<typeof sunburst<Table_>>>;
true satisfies Takes<PropsOf<typeof Surface<Table_>>, MarkProps<typeof surface<Table_>>>;
true satisfies Takes<First<typeof Text>, TextOptions>;
true satisfies Takes<PropsOf<typeof Text<Table_>>, MarkProps<typeof text<Table_>>>;
true satisfies Takes<PropsOf<typeof Treemap<Table_>>, MarkProps<typeof treemap<Table_>>>;
true satisfies Takes<PropsOf<typeof Tree<Table_>>, MarkProps<typeof tree<Table_>>>;
true satisfies Takes<PropsOf<typeof Violin<Table_>>, MarkProps<typeof violin<Table_>>>;
true satisfies Takes<PropsOf<typeof Waterfall<Table_>>, MarkProps<typeof waterfall<Table_>>>;

true satisfies Takes<
  PropsOf<typeof Columns>,
  GridLayoutSettings & { weights?: Tracks | undefined } & Children
>;
true satisfies Takes<
  PropsOf<typeof Rows>,
  GridLayoutSettings & { weights?: Tracks | undefined } & Children
>;
true satisfies Takes<
  PropsOf<typeof GridLayout>,
  GridLayoutSettings & { rows?: Tracks | undefined; columns?: Tracks | undefined } & Children
>;
true satisfies Takes<
  PropsOf<typeof Cell>,
  {
    row: number;
    column: number;
    rowSpan?: number | undefined;
    columnSpan?: number | undefined;
  } & Children
>;
true satisfies Takes<PropsOf<typeof Panel>, PanelDefinition & Children>;
true satisfies Takes<
  PropsOf<typeof Inset>,
  PanelDefinition & Omit<InsetOptions, "panel" | "insets"> & Children
>;
true satisfies Takes<PropsOf<typeof Legend>, Omit<LegendGuideOptions, "type">>;
true satisfies Takes<PropsOf<typeof Anchor>, AnchorOptions & Children>;

// Bars' labels stand their offset from their bar's edge, centered ones taking
// none; legends take a room on their side, as axes do.
type BarLabelsProp = Exclude<PropsOf<typeof Bar<Table_>>["labels"], boolean | undefined>;
({ place: { outside: false, offset: 6 } }) satisfies BarLabelsProp;
// @ts-expect-error a centered label stands at its bar's middle
({ place: { attachment: "center", offset: 6 } }) satisfies BarLabelsProp;
({ place: { side: "top" }, room: { min: 40 } }) satisfies Exclude<
  PropsOf<typeof Chart>["legend"],
  boolean | undefined
>;
// Names outside the plot take a room of their own; inside ones take none.
type LineLabelsProp = Exclude<PropsOf<typeof Line<Table_>>["labels"], boolean | undefined>;
({ at: "last", place: { outside: true, offset: 8, room: 64 } }) satisfies LineLabelsProp;
// @ts-expect-error labels inside the plot take no room
({ at: "last", place: { offset: 8, room: 64 } }) satisfies LineLabelsProp;
// A mark's label is placed by its baseline; bars' labels, which fit their bars, are not.
({ at: "last", style: { verticalAlign: "baseline" } }) satisfies LineLabelsProp;
({ text: "now", style: { verticalAlign: "baseline", lineHeight: 1.2 } }) satisfies Exclude<
  PropsOf<typeof Text<Table_>>["label"],
  string | undefined
>;
// @ts-expect-error bars' labels fit their bars, placed by no point
({ style: { verticalAlign: "baseline" } }) satisfies BarLabelsProp;

/**
 * <Chart>'s props of its own, which the API audit names (`chart react` in
 * test/contracts/api.json), and the attributes of its element.
 */
type Own =
  | "renderTooltip"
  | "marks"
  | "children"
  | "className"
  | "style"
  | "ref"
  | "initial"
  | "hostAttrs"
  | keyof HostAttributes;
type Listeners = {
  [E in Exclude<keyof ChartEvents, "error"> as `on${Capitalize<E>}`]?: ChartListener<E> | undefined;
} & { onError?: ((error: ChartError) => void) | undefined };
true satisfies Takes<
  Omit<PropsOf<typeof Chart>, Own>,
  Omit<ChartUpdate, "marks" | "renderTooltip" | "onError" | "state"> & Listeners
>;
/** A grid's listeners, `select` typed by its model `M`. */
type GridListeners<M> = {
  [E in keyof GridEvents<M> as `on${Capitalize<E>}`]?:
    | ((event: GridEvents<M>[E]) => void)
    | undefined;
};
// React's grids take React cells in place of DOM renderers (`cells`); pivot grids take none.
true satisfies Takes<
  Omit<PropsOf<typeof Grid<Mixed>>, "model" | "className" | "style" | "ref" | "cells">,
  Omit<GridOptions<Mixed>, "model" | "cells"> & GridListeners<GridModel<Mixed>>
>;
true satisfies Takes<
  Omit<PropsOf<typeof RemoteGrid<Mixed>>, "model" | "className" | "style" | "ref" | "cells">,
  Omit<RemoteGridOptions<Mixed>, "model" | "cells"> & GridListeners<RemoteGridModel<Mixed>>
>;
true satisfies Takes<
  Omit<PropsOf<typeof PivotGrid<Mixed>>, "model" | "className" | "style" | "ref">,
  Omit<PivotGridOptions<Mixed>, "model"> & GridListeners<PivotGridModel<Mixed>>
>;
