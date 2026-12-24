// Remote grids, imported as `herceg/grid/remote`: a grid over rows that
// live elsewhere (a database behind an API, a worker), its DOM-free model,
// the portable query it sends, the source interface it reads, and
// selections by key or condition. Kept apart from `herceg/grid`, so grids
// over local tables load none of it.

export type {
  GridEvents,
  GridInputEvent,
  GridSelectEvent,
  GridSelection,
  GridSortEvent,
} from "./dom/grid.ts";
export type {
  FrameworkCell,
  FrameworkCells,
  GridCellContext,
  GridCellRenderer,
  GridCellRenderers,
  GridCellView,
  GridFrameworkRenderer,
} from "./dom/grid-cells.ts";
export type { GridCopyOptions } from "./dom/grid-copy.ts";
export { createRemoteGrid, type RemoteGrid, type RemoteGridOptions } from "./dom/grid-remote.ts";
export {
  createRemotePivotGrid,
  type RemotePivotGrid,
  type RemotePivotGridOptions,
} from "./dom/grid-remote-pivot.ts";
export {
  type BarCellOptions,
  barCell,
  chipCell,
  type GridCell,
  type SymbolCellOptions,
  symbolCell,
} from "./grid/cells.ts";
export type { PivotColumnDescription, PivotGridColumn } from "./grid/column-order.ts";
export { exportGrid, GridExportError, type GridExportOptions } from "./grid/export.ts";
export type { GridMessages } from "./grid/messages.ts";
export { validateGridQuery } from "./grid/pivot-query.ts";
export type {
  PivotDigits,
  PivotNumber,
  PivotRequest,
  PivotRow,
  PivotWindow,
  PivotWindowValue,
} from "./grid/pivot-source.ts";
export {
  type GridAggregate,
  type GridBinGroup,
  type GridCalendar,
  type GridFieldKind,
  type GridGroupBy,
  type GridGrouping,
  type GridNamedAggregate,
  type GridPivot,
  type GridPivotQuery,
  type GridPivotQueryOf,
  type GridPivotSort,
  type GridPivotTotals,
  type GridQuery,
  type GridQueryOf,
  type GridRecordQuery,
  type GridRecordQueryOf,
  type GridSchema,
  type GridTimeGroup,
  type GridTimeUnit,
  queryFields,
  type RowKey,
} from "./grid/query.ts";
export {
  createRemoteGridModel,
  type GridPivotQueryInput,
  type GridQueryInput,
  type RemoteGridMessage,
  RemoteGridModel,
  type RemoteGridModelOptions,
  type RemoteGridRow,
  type RemoteGridStatus,
  type RemoteTotal,
} from "./grid/remote.ts";
export {
  createRemotePivotModel,
  RemotePivotModel,
  type RemotePivotModelOptions,
  type RemotePivotRow,
  type RemotePivotStatus,
} from "./grid/remote-pivot.ts";
export {
  type RemoteSelection,
  type RemoteSelectionChange,
  RemoteSelectionStore,
  remoteSelectionStore,
  selectionCondition,
  selectKeys,
  selectMatching,
} from "./grid/remote-selection.ts";
export {
  type ColumnDigits,
  type ColumnStates,
  decodeGroupPath,
  encodeGroupPath,
  type GridSeveral,
  type GridSource,
  GridSourceError,
  type GridSourceErrorCode,
  type GroupPath,
  type GroupValue,
  groupCondition,
  type LocateRequest,
  type LocateResult,
  type RowAddress,
  type RowsRequest,
  type RowsWindow,
  type TotalsAnswer,
  type TotalsRequest,
  type WindowColumn,
} from "./grid/source.ts";
