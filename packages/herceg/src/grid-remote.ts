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
  type BarCellOptions,
  barCell,
  chipCell,
  type GridCell,
  type SymbolCellOptions,
  symbolCell,
} from "./grid/cells.ts";
export { exportGrid, GridExportError, type GridExportOptions } from "./grid/export.ts";
export {
  type GridAggregate,
  type GridBinGroup,
  type GridCalendar,
  type GridFieldKind,
  type GridGroupBy,
  type GridGrouping,
  type GridQuery,
  type GridQueryOf,
  type GridSchema,
  type GridTimeGroup,
  type GridTimeUnit,
  queryFields,
  type RowKey,
  validateGridQuery,
} from "./grid/query.ts";
export {
  createRemoteGridModel,
  type GridQueryInput,
  type RemoteGridMessage,
  RemoteGridModel,
  type RemoteGridModelOptions,
  type RemoteGridRow,
  type RemoteGridStatus,
  type RemoteTotal,
} from "./grid/remote.ts";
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
  decodeGroupPath,
  encodeGroupPath,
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
