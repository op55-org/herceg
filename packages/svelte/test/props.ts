// Compile-time checks, run by `npm run typecheck` (svelte-check): each
// component takes what the engine's function for it takes, by TypeScript's
// own identity (packages/herceg/test/helpers/props.ts): a mark component
// its mark function's options and table, over a table of each kind of
// field and the constants' and tables' forms of annotations; layout
// components their helpers' options; <Legend> a legend's; <Chart>
// `ChartUpdate`'s options and each event's listener. The compiler API the
// API audit uses cannot read .svelte files; svelte-check can.
// scripts/check-contracts.mjs requires a check of every component the
// package exports.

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
  RegionDataOptions,
  RegionOptions,
  RuleDataOptions,
  RuleOptions,
  radar,
  rug,
  sankey,
  segment,
  sunburst,
  surface,
  Table,
  TextDataOptions,
  TextOptions,
  tree,
  treemap,
  violin,
  waterfall,
} from "herceg";
import type { GridEvents, GridModel, GridOptions } from "herceg/grid";
import type { PivotGridModel, PivotGridOptions } from "herceg/grid/pivot";
import type { RemoteGridModel, RemoteGridOptions } from "herceg/grid/remote";
import type { GridLayoutSettings, InsetOptions, PanelDefinition, Tracks } from "herceg/layout";
import type { Snippet } from "svelte";
import type { MarkProps, Mixed, Takes } from "../../herceg/test/helpers/props.ts";
import type { HostAttributes } from "../src/chart.js";
import type { PivotGrid } from "../src/grid/pivot.js";
import type { RemoteGrid } from "../src/grid/remote.js";
import type { Grid } from "../src/grid.js";
import type { Legend } from "../src/guides.ts";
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
import type { Cell, Columns, GridLayout, Inset, Panel, Rows } from "../src/layout.ts";

/** A component's props. */
type PropsOf<C> = C extends (internals: never, props: infer P) => unknown ? P : never;
type Children = { children?: Snippet };
type Table_ = Table<Mixed>;

true satisfies Takes<PropsOf<typeof Area<Table_>>, MarkProps<typeof area<Table_>>>;
true satisfies Takes<PropsOf<typeof Bar<Table_>>, MarkProps<typeof bar<Table_>>>;
true satisfies Takes<PropsOf<typeof Boxen<Table_>>, MarkProps<typeof boxen<Table_>>>;
true satisfies Takes<PropsOf<typeof BoxPlot<Table_>>, MarkProps<typeof boxplot<Table_>>>;
true satisfies Takes<PropsOf<typeof Candlestick<Table_>>, MarkProps<typeof candlestick<Table_>>>;
true satisfies Takes<PropsOf<typeof Contour<Table_>>, MarkProps<typeof contour<Table_>>>;
true satisfies Takes<PropsOf<typeof Custom<undefined>>, CustomOptions & { data?: undefined }>;
// Annotations and Custom infer their table from `data`, which their type leaves optional.
true satisfies Takes<
  PropsOf<typeof Custom<Table_>>,
  CustomDataOptions<Mixed> & { data?: Table_ | null | undefined }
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
true satisfies Takes<PropsOf<typeof Region<undefined>>, RegionOptions & { data?: undefined }>;
true satisfies Takes<
  PropsOf<typeof Region<Table_>>,
  RegionDataOptions<Mixed> & { data?: Table_ | null | undefined }
>;
true satisfies Takes<PropsOf<typeof Rug<Table_>>, MarkProps<typeof rug<Table_>>>;
true satisfies Takes<PropsOf<typeof Segment<Table_>>, MarkProps<typeof segment<Table_>>>;
true satisfies Takes<PropsOf<typeof Rule<undefined>>, RuleOptions & { data?: undefined }>;
true satisfies Takes<
  PropsOf<typeof Rule<Table_>>,
  RuleDataOptions<Mixed> & { data?: Table_ | null | undefined }
>;
true satisfies Takes<PropsOf<typeof Sankey<Table_>>, MarkProps<typeof sankey<Table_>>>;
true satisfies Takes<PropsOf<typeof Sunburst<Table_>>, MarkProps<typeof sunburst<Table_>>>;
true satisfies Takes<PropsOf<typeof Surface<Table_>>, MarkProps<typeof surface<Table_>>>;
true satisfies Takes<PropsOf<typeof Text<undefined>>, TextOptions & { data?: undefined }>;
true satisfies Takes<
  PropsOf<typeof Text<Table_>>,
  TextDataOptions<Mixed> & { data?: Table_ | null | undefined }
>;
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

/**
 * <Chart>'s props of its own, which the API audit names (`chart svelte` in
 * test/contracts/api.json), and the attributes of its element.
 */
type Own =
  | "renderTooltip"
  | "marks"
  | "children"
  | "class"
  | "style"
  | "chart"
  | "initial"
  | "hostAttrs"
  | keyof HostAttributes;
type Listeners = {
  [E in Exclude<keyof ChartEvents, "error"> as `on${Lowercase<E>}`]?: ChartListener<E> | undefined;
} & { onerror?: ((error: ChartError) => void) | undefined };
true satisfies Takes<
  Omit<PropsOf<typeof Chart>, Own>,
  Omit<ChartUpdate, "marks" | "renderTooltip" | "onError" | "state"> & Listeners
>;
/** A grid's listeners, `select` typed by its model `M`. */
type GridListeners<M> = {
  [E in keyof GridEvents<M> as `on${Lowercase<E>}`]?:
    | ((event: GridEvents<M>[E]) => void)
    | undefined;
};
/** A grid component's props of its own: its model, element, and bound grid. */
type GridOwn = "model" | "class" | "style" | "grid";
// Svelte's grids take Svelte cells in place of DOM renderers (`cells`); pivot grids take none.
true satisfies Takes<
  Omit<PropsOf<typeof Grid<Mixed>>, GridOwn | "cells">,
  Omit<GridOptions<Mixed>, "model" | "cells"> & GridListeners<GridModel<Mixed>>
>;
true satisfies Takes<
  Omit<PropsOf<typeof RemoteGrid<Mixed>>, GridOwn | "cells">,
  Omit<RemoteGridOptions<Mixed>, "model" | "cells"> & GridListeners<RemoteGridModel<Mixed>>
>;
true satisfies Takes<
  Omit<PropsOf<typeof PivotGrid<Mixed>>, GridOwn>,
  Omit<PivotGridOptions<Mixed>, "model"> & GridListeners<PivotGridModel<Mixed>>
>;
