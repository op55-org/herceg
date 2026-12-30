// Compile-time checks, run by `npm run typecheck`: each component takes
// what the engine's function for it takes, by TypeScript's own identity
// (packages/herceg/test/helpers/props.ts): a mark component its mark
// function's options and table, over a table of each kind of field and the
// constants' and tables' forms of annotations; layout components their
// helpers' options; <Legend> a legend's; <Chart> `ChartOptions`' options
// as props (each may be left unset) and each event's payload.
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
  ChartOptions,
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
  Hydration,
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
import type { PublicProps } from "vue";
import type { MarkProps, Mixed, Takes, Unset } from "../../herceg/test/helpers/props.ts";
import type { PivotGrid } from "../src/grid/pivot.ts";
import type { RemoteGrid } from "../src/grid/remote.ts";
import type { Grid } from "../src/grid.ts";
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
type PropsOf<C> = C extends (props: infer P) => unknown ? P : never;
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
  GridLayoutSettings & { weights?: Tracks | undefined }
>;
true satisfies Takes<PropsOf<typeof Rows>, GridLayoutSettings & { weights?: Tracks | undefined }>;
true satisfies Takes<
  PropsOf<typeof GridLayout>,
  GridLayoutSettings & { rows?: Tracks | undefined; columns?: Tracks | undefined }
>;
true satisfies Takes<
  PropsOf<typeof Cell>,
  { row: number; column: number; rowSpan?: number | undefined; columnSpan?: number | undefined }
>;
true satisfies Takes<PropsOf<typeof Panel>, PanelDefinition>;
true satisfies Takes<
  PropsOf<typeof Inset>,
  PanelDefinition & Omit<InsetOptions, "panel" | "insets">
>;
true satisfies Takes<PropsOf<typeof Legend>, Omit<LegendGuideOptions, "type">>;
true satisfies Takes<PropsOf<typeof Anchor>, AnchorOptions>;

/**
 * <Chart>'s options as props (the tooltip's content of your own is a slot),
 * each of which may be left unset, its marks and hydration,
 * and its events' listeners. Their names are the API audit's (`chart vue`
 * and `events vue` in test/contracts/api.json).
 */
type Props = InstanceType<typeof Chart>["$props"];
type Options = Omit<ChartOptions, "marks" | "renderTooltip" | "onError" | "state">;
// Vue's emits make listeners returning any; input listeners are props, so
// that the chart knows whether it is listened to.
type Listener<E> = (_: E) => ReturnType<NonNullable<Props["onRender"]>>;
type Input = "hover" | "click" | "contextMenu";
type Listeners = {
  [E in Exclude<keyof ChartEvents, "error" | Input> as `on${Capitalize<E>}`]?: Listener<
    ChartEvents[E]
  >;
} & {
  onError?: Listener<ChartError>;
  onHover?: ChartListener<"hover">;
  onClick?: ChartListener<"click">;
  onContextMenu?: ChartListener<"contextMenu">;
};
/** Options whose props default to undefined, so that a bare `<Chart legend>` is true and an absent one unset. */
type Defaulted = "legend" | "inspection" | "tooltip" | "animation" | "omissionCaption";
// Vue's instances' props are read only, but for those with a default.
true satisfies Takes<
  Pick<Props, keyof Options | "marks" | "initial" | keyof Listeners>,
  Readonly<
    Unset<Omit<Options, Defaulted> & Pick<ChartOptions, "marks"> & { initial: Hydration }> &
      Listeners
  > &
    Unset<Pick<Options, Defaulted>>
>;

/**
 * A grid component's props as templates check them (it is constructed
 * with them), for a model of schema `Mixed`, without Vue's own and the
 * accessible name's two spellings (`ariaLabel`, `aria-label`).
 */
type GridProps<C> = C extends new (
  props: infer P,
) => unknown
  ? Omit<P, keyof PublicProps | "model" | "ariaLabel" | "aria-label" | "aria-description">
  : never;
/** A grid's listeners, `select` typed by its model `M`. */
type GridListeners<M> = {
  [E in keyof GridEvents<M> as `on${Capitalize<E>}`]?:
    | ((event: GridEvents<M>[E]) => void)
    | undefined;
};
type Own = "model" | "ariaLabel";
// Vue's grids take Vue cells in place of DOM renderers (`cells`); pivot grids take none.
true satisfies Takes<
  Omit<GridProps<typeof Grid<Mixed>>, "cells">,
  Omit<GridOptions<Mixed>, Own | "cells"> & GridListeners<GridModel<Mixed>>
>;
true satisfies Takes<
  Omit<GridProps<typeof RemoteGrid<Mixed>>, "cells">,
  Omit<RemoteGridOptions<Mixed>, Own | "cells"> & GridListeners<RemoteGridModel<Mixed>>
>;
true satisfies Takes<
  GridProps<typeof PivotGrid<Mixed>>,
  Omit<PivotGridOptions<Mixed>, Own> & GridListeners<PivotGridModel<Mixed>>
>;
