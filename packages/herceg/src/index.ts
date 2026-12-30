// Public API of the herceg package.

export {
  count,
  distinct,
  first,
  last,
  max,
  mean,
  median,
  min,
  only,
  q1,
  q3,
  stdev,
  sum,
  variance,
} from "./data/aggregations.ts";
export type {
  CategoryInput,
  ColumnInput,
  FieldKind,
  NumericArray,
  TimeInput,
} from "./data/column.ts";
export { category, encodedCategory, time } from "./data/column.ts";
export { Derivation, derive } from "./data/derive.ts";
export { col, Expr, type Operand, when } from "./data/expr.ts";
export {
  type Feature,
  type FeatureCollection,
  fromGeoJSON,
  type GeoJsonGeometry,
  type GeoJsonOptions,
} from "./data/geojson.ts";
export {
  type GeometryInput,
  type GeometrySet,
  geometry,
} from "./data/geometry.ts";
export {
  type AggregateOf,
  type AggregateResult,
  type GroupAggregate,
  type GroupKey,
  type GroupOp,
  type GroupOptions,
  type GroupSchema,
  groupRows,
  type NamedAggregate,
  type ResultValue,
  RowGroups,
  type ValueOp,
} from "./data/groups.ts";
export { fromMatrix } from "./data/matrix.ts";
export type { SortKey } from "./data/order.ts";
export { OrderedTable, type OrderedTableOptions, orderedTable } from "./data/ordered.ts";
export { type ReadonlyRowSet, RowSet } from "./data/row-set.ts";
export {
  type MarkData,
  type RowQuery,
  type RowSnapshot,
  RowView,
  rowView,
  type SchemaIn,
  type TableData,
  type ViewSelection,
} from "./data/row-view.ts";
export {
  type ConditionSelection,
  type DataSelection,
  type RowsSelection,
  type SelectionChange,
  SelectionStore,
  selectionStore,
  selectRows,
  selectWhere,
} from "./data/selection.ts";
export type {
  AnyReadonlyTable,
  Batch,
  CategoryField,
  FieldName,
  GeometryField,
  NumberField,
  NumericField,
  PositionField,
  ReadonlyTable,
  Row,
  Schema,
  SchemaOf,
  TableChange,
  TableOptions,
} from "./data/table.ts";
export { fromRows, Table, table } from "./data/table.ts";
export { RowTotals, rowTotals } from "./data/totals.ts";
export {
  type Anchor,
  type AnchorAt,
  type AnchorCoordinate,
  type AnchorFit,
  type AnchorOptions,
  anchor,
} from "./dom/anchors.ts";
export { type ChartOptions, type ChartUpdate, createChart } from "./dom/chart.ts";
export { showFailure } from "./dom/errors.ts";
export type {
  AxisLabelTarget,
  Basis,
  Box,
  ChangeCause,
  ChartEvents,
  ChartListener,
  Conditional,
  InputEvent,
  ItemTarget,
  LegendEntryTarget,
  PanelTarget,
  PanelViewport,
  PinEvent,
  PlotTarget,
  Pointer,
  Provenance,
  ProvenanceGroup,
  ScaleView,
  SelectEvent,
  SelectionCondition,
  SourceCondition,
  StateChange,
  Target,
  ViewportEvent,
} from "./dom/events.ts";
export type {
  Axis,
  AxisInfo,
  AxisTarget,
  Chart,
  CursorOptions,
  CursorPosition,
  DrawnItemsInfo,
  InspectOptions,
  ItemPositions,
  LegendEntry,
  PanelInfo,
  ReferenceOf,
  ScaleInstance,
  SelectionOwner,
} from "./dom/handle.ts";
export { type Hydration, hydrateChart, hydration } from "./dom/hydrate.ts";
export { measurer } from "./dom/measurers.ts";
export type { RenderTooltip } from "./dom/tooltip.ts";
export type { SymbolName } from "./draw/symbols.ts";
export type { RowLink } from "./fields/links.ts";
export {
  type AxisGuideOptions,
  type AxisLayerOptions,
  type AxisOptions,
  axis,
  type ChartAxisOptions,
  type ColorbarOptions,
  colorbar,
  type Format,
  type FormatContext,
  type GuideOptions,
  type LegendGuideOptions,
  legend,
  type NamedYAxisOptions,
  type PanelOptions,
  type ScaleOptions,
  type Scales,
  type TickContext,
  type TickGenerator,
  type TickLayerOptions,
  type Ticks,
  type ValueFormatter,
  type XAxisOptions,
  type YAxisOptions,
} from "./guides/options.ts";
export { estimateText, type MeasureText } from "./layout/text.ts";
export type { AtThresholds, TextField } from "./marks/annotation.ts";
export { type AreaOptions, area } from "./marks/area.ts";
export {
  type BarOptions,
  bar,
  type HorizontalBarOptions,
  type VerticalBarOptions,
} from "./marks/bar.ts";
export { type BoxenOptions, boxen } from "./marks/boxen.ts";
export { type BoxPlotOptions, boxplot } from "./marks/boxplot.ts";
export {
  type CandlestickOptions,
  candlestick,
} from "./marks/candlestick.ts";
export { type ContourOptions, contour } from "./marks/contour.ts";
export {
  type CustomDataOptions,
  type CustomMark,
  type CustomOptions,
  type CustomSeries,
  type CustomSpec,
  custom,
  type DataDrawContext,
  type DrawContext,
  type ShapeStyle,
  type TextShapeStyle,
} from "./marks/custom.ts";
export { type DendrogramOptions, dendrogram } from "./marks/dendrogram.ts";
export {
  type ErrorBarOptions,
  errorbar,
  type HorizontalErrorBarOptions,
  type HorizontalSymmetricErrorBarOptions,
  type VerticalErrorBarOptions,
  type VerticalSymmetricErrorBarOptions,
} from "./marks/errorbar.ts";
export { type FunnelOptions, funnel } from "./marks/funnel.ts";
export { type GaugeOptions, gauge } from "./marks/gauge.ts";
export { type GeoPointOptions, geopoint } from "./marks/geopoint.ts";
export { type GeoShapeOptions, geoshape } from "./marks/geoshape.ts";
export { type GraphOptions, graph } from "./marks/graph.ts";
export { type HeatmapOptions, heatmap } from "./marks/heatmap.ts";
export { type HexbinOptions, hexbin } from "./marks/hexbin.ts";
export { type HistogramOptions, histogram } from "./marks/histogram.ts";
export type { ItemInfo } from "./marks/layout-mark.ts";
export { type LineOptions, line } from "./marks/line.ts";
export { type Line3DOptions, line3d } from "./marks/line3d.ts";
export type { NodeTooltip } from "./marks/links.ts";
export {
  type AxisFormat,
  type ChartMark,
  type MarkIdentity,
  referenceOf,
  type TableMark,
} from "./marks/mark.ts";
export { type PieOptions, pie } from "./marks/pie.ts";
export { type PointOptions, point } from "./marks/point.ts";
export { type Point3DOptions, point3d } from "./marks/point3d.ts";
export { type RadarOptions, radar } from "./marks/radar.ts";
export {
  type RegionDataOptions,
  type RegionOptions,
  region,
} from "./marks/region.ts";
export { type RugOptions, rug } from "./marks/rug.ts";
export { type RuleDataOptions, type RuleOptions, rule } from "./marks/rule.ts";
export { type SankeyOptions, sankey } from "./marks/sankey.ts";
export {
  type SegmentCapChannel,
  type SegmentCapOption,
  type SegmentOptions,
  type SegmentWidth,
  segment,
} from "./marks/segment.ts";
export type { SummaryTooltip } from "./marks/summary-tooltip.ts";
export { type SunburstOptions, sunburst } from "./marks/sunburst.ts";
export { type SurfaceOptions, surface } from "./marks/surface.ts";
export { type TextDataOptions, type TextOptions, text } from "./marks/text.ts";
export type {
  InspectedField,
  MarkTooltip,
  SeriesTooltip,
  TooltipTotal,
  TreeTooltip,
} from "./marks/tooltip-fields.ts";
export { type TreeOptions, tree } from "./marks/tree.ts";
export type { DrillRoot, DrillStep } from "./marks/tree-data.ts";
export { type TreemapOptions, treemap } from "./marks/treemap.ts";
export { type ViolinOptions, violin } from "./marks/violin.ts";
export {
  type HorizontalWaterfallOptions,
  type VerticalWaterfallOptions,
  type WaterfallLabels,
  type WaterfallMeasure,
  type WaterfallOptions,
  waterfall,
} from "./marks/waterfall.ts";
export { type Facet, type FacetOptions, facet } from "./model/facet.ts";
export type { SelectionLineage } from "./model/lineage-binding.ts";
export { lineage } from "./model/lineage-kit.ts";
export type {
  AxisInspection,
  ChartConfig,
  ClickablePredicate,
  ClickableRuleConfig,
  InspectedCoverage,
  InspectedPoint,
  InspectedTotal,
  Inspection,
  InteractionConfig,
  ItemInspection,
  Viewport,
  XAxisConfig,
} from "./model/model.ts";
export { type Navigator, rangeNavigator } from "./model/navigator.ts";
export type {
  MarkOmissions,
  Omission,
  OmissionReason,
  OmissionReport,
  OmissionUnit,
  OmittedLayer,
} from "./model/omissions.ts";
export { type Panels, panels } from "./model/panels.ts";
export {
  type RowSelection,
  type RowSelectionChange,
  rowSelection,
  type SelectionBinding,
} from "./model/row-selection.ts";
export type { ReportedOutput } from "./render/export-scene.ts";
export type {
  DrawnItem,
  DrawnItemKind,
  UnlistedMark,
  UnlistedMarkReason,
} from "./render/items.ts";
export { omissions } from "./render/omissions.ts";
export {
  type ChartSnapshot,
  renderToSnapshot,
  type SnapshotOptions,
} from "./render/snapshot.ts";
export {
  renderToSVG,
  type StaticOptions,
  type SvgItemOutput,
  type SvgSettings,
} from "./render/static.ts";
export type { SvgAlign, SvgSizing } from "./render/svg.ts";
export { type TimeBreaks, timeBreaks } from "./scale/breaks.ts";
export * from "./scale/schemes.ts";
export type { PlotRect } from "./scene/scene.ts";
export {
  ChartError,
  type ChartErrorCode,
  type ChartErrorInfo,
  type ChartErrorPhase,
  errorInfo,
} from "./spec/errors.ts";
export type { ExportFormat, ExportSettings, LengthUnit } from "./spec/export.ts";
export type * from "./spec/spec.ts";
export { SPEC_VERSION } from "./spec/spec.ts";
export type * from "./spec/state.ts";
export type { Theme } from "./theme.ts";
export { themePalettes } from "./theme.ts";
export type { Camera } from "./three/camera.ts";
export { VERSION } from "./version.ts";
