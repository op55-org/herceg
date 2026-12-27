// The words grids write themselves (`messages`, an option of every grid
// model): notices, buttons, announcements, placeholders, and controls'
// accessible names. Each is optional; what is left out reads as its
// English default, which stays where it is written. Errors a program's
// mistakes throw stay English.

/** A column as a template names it: its title, as menus and headers name it. */
type Column = { readonly column: string };

/**
 * The words a grid writes itself, for an application to say in its own
 * voice or language; each optional, its English default otherwise. Words
 * with parts are functions of the parts, numbers as numbers (written in
 * the grid's locale by the defaults), so a translation can order them and
 * choose plurals. A model takes them as `messages` and replaces them
 * whole through `update({ messages })`. Field displays and `totalsLabel`
 * still name what they name.
 */
export interface GridMessages {
  // Every grid

  /**
   * The grid's keyboard instructions, its accessible description: of a
   * local grid (`kind` "grid"), a local pivot ("pivot"), a remote grid
   * ("remote"), or a remote pivot ("remote pivot"), with groups or not,
   * and with copy on or off.
   */
  readonly instructions?: (parts: {
    readonly kind: "grid" | "pivot" | "remote" | "remote pivot";
    readonly grouped: boolean;
    readonly copy: boolean;
  }) => string;
  /** "Total": the totals row's label where `totalsLabel` gives no text, its accessible name, and a pivot's total columns. */
  readonly total?: string;
  /** "(missing)": a group's or pivot's key missing its value, where its field's display gives no missing text. */
  readonly missing?: string;
  /** "Several values": an aggregate `only` of different values, where its field's display gives no `several`. */
  readonly several?: string;
  /**
   * "Week of Dec 30, 2024": a remote grid's or pivot's key of a week, where
   * no format is given for its field and no mapping names it; `start`, its
   * first day as the grid writes it.
   */
  readonly week?: (start: string) => string;
  /** "Select": the accessible name of a row's selection checkbox. */
  readonly select?: string;
  /**
   * "All of its rows selected", "Some of its rows selected", "None of its rows
   * selected": a group's accessible description where it has no checkbox
   * (`selection.groupCheckboxes` false).
   */
  readonly groupSelection?: (state: "all" | "some" | "none") => string;
  /** "West expanded", "West collapsed": a group expanded or collapsed. */
  readonly groupExpanded?: (group: string) => string;
  readonly groupCollapsed?: (group: string) => string;
  /** "Sorted by Region, ascending, then Sales, descending", or with no keys "Not sorted". */
  readonly sorted?: (
    keys: readonly { readonly column: string; readonly order: "ascending" | "descending" }[],
  ) => string;
  /** "12 rows selected", "1 row selected", "No rows selected"; with `count` null (a condition selects rows), "Matching rows selected". */
  readonly selected?: (count: number | null) => string;

  // A column's menu and what changing columns announces

  /** "Region column": the accessible name of a column's menu. */
  readonly columnMenu?: (column: string) => string;
  /** "Move left", "Move right", "Narrower", "Wider", "Pin to the left", "Pin to the right", "Unpin", "Hide column": the menu's actions. */
  readonly moveLeft?: string;
  readonly moveRight?: string;
  readonly narrower?: string;
  readonly wider?: string;
  readonly pinLeft?: string;
  readonly pinRight?: string;
  readonly unpin?: string;
  readonly hideColumn?: string;
  /** "Columns": the heading of the menu's columns to show and hide. */
  readonly columns?: string;
  /** "Shift+←": an action's keys as the menu shows them, from `KeyboardEvent.key` names such as "ArrowLeft". */
  readonly shortcut?: (keys: readonly string[]) => string;
  /** "The grid is too narrow to pin Region" */
  readonly tooNarrowToPin?: (column: string) => string;
  /** "Region pinned to the left", "Region unpinned" (`side` null). */
  readonly columnPinned?: (parts: Column & { readonly side: "left" | "right" | null }) => string;
  /** "Region shown", "Region hidden" */
  readonly columnShown?: (parts: Column & { readonly shown: boolean }) => string;
  /** "Region, column 2 of 5": where a column moved, from 1. */
  readonly columnPlace?: (
    parts: Column & { readonly index: number; readonly count: number },
  ) => string;
  /** "Region, 120 pixels wide" */
  readonly columnWidth?: (parts: Column & { readonly width: number }) => string;

  // Copy

  /** "Copied 12 rows", "Copied 1 row" */
  readonly copiedRows?: (count: number) => string;
  /** "Copied cell" */
  readonly copiedCell?: string;
  /** "Copied column heading" */
  readonly copiedHeading?: string;
  /** "Nothing to copy": no row selected and no cell focused. */
  readonly copyNothing?: string;
  /** "No selected rows in this view" */
  readonly copyNoRows?: string;
  /** "Too many cells to copy; export the grid instead" */
  readonly copyTooMany?: string;
  /** "The cell has no text to copy" */
  readonly copyNoText?: string;
  /** "The cell is still loading" */
  readonly copyLoading?: string;
  /** "The cell could not load" */
  readonly copyFailed?: string;
  /** "The cell is not loaded": its window was refused. */
  readonly copyNotLoaded?: string;
  /** "A pivot's selected rows stand for its records, which it shows only as aggregates; copy a cell, or export the grid" */
  readonly copyPivotRows?: string;
  /** "The selection holds rows that are not loaded; select fewer rows to copy them" */
  readonly copyUnloaded?: string;

  // Sparkline cells' accessible names

  /** "40 values, 3.1 to 9.4, last 7.2"; "40 values, all 3.1" where they are one; "1 value, 3.1". Values as the sparkline writes them. */
  readonly sparkline?: (parts: {
    readonly count: number;
    readonly low: string;
    readonly high: string;
    readonly last: string;
  }) => string;
  /** "No values", "No values in this range" */
  readonly noValues?: string;
  readonly noValuesInRange?: string;
  /** "No values in this range; interpolated line from 3.1 to 4.2" */
  readonly interpolated?: (parts: { readonly from: string; readonly to: string }) => string;

  // Local pivots

  /**
   * "Not updating: …": a pivot stopped at one of its limits (`limit`,
   * past `budget` with `observed`), and `reason`, the error's English
   * sentence.
   */
  readonly notUpdating?: (parts: {
    readonly limit: "generatedColumns" | "observedCombinations" | "ownedBytes";
    readonly observed: number;
    readonly budget: number;
    readonly reason: string;
  }) => string;

  // Remote grids and remote pivots

  /**
   * "Loading…", "Couldn't load rows", "Not loaded": a row's placeholder
   * while it loads, once it failed, and where its window was refused. In a
   * remote pivot's loaded row, `loading` names a cell still loading, which
   * shows "…", and `notLoaded` is the text of one that failed or was refused.
   */
  readonly loading?: string;
  readonly rowsFailed?: string;
  readonly notLoaded?: string;
  /** "Try again", "Refresh": the notice's button, after failures and once the rows changed where they live. */
  readonly tryAgain?: string;
  readonly refresh?: string;
  /**
   * "Some rows could not load: …", "The totals could not load: …", "The
   * source refused the query: …", with the source's sentence: the notice
   * after a failure, and what the grid announces of it.
   */
  readonly someRowsFailed?: (reason: string) => string;
  /** "Some cells could not load: …": as `someRowsFailed`, in a remote pivot, whose rows may have other cells. */
  readonly someCellsFailed?: (reason: string) => string;
  readonly totalsFailed?: (reason: string) => string;
  readonly queryRefused?: (reason: string) => string;
  /** "The rows changed where they live.": the notice and announcement once the source's snapshot expired. */
  readonly rowsChanged?: string;
  /**
   * "About 300,000 rows" (or "groups", of a grouped query's first level):
   * the accessible description of a list the source knows only roughly; of
   * the grid's rows where an expanded group's list is estimated.
   */
  readonly estimate?: (parts: { readonly count: number; readonly of: "rows" | "groups" }) => string;
  /** "The source decides whether this row is selected": a row's accessible description while a condition selects rows. */
  readonly sourceSelects?: string;
  /** "At most 100 groups can be expanded at once" */
  readonly tooManyExpanded?: (most: number) => string;
  /** "Rows still loading cannot be selected" */
  readonly selectLoading?: string;
  /** "Rows of "orders" have no key and cannot be selected one by one", by the source's name. */
  readonly selectUnkeyed?: (source: string) => string;
  /** "Ranges select rows of one group; select a group by itself" */
  readonly selectGroupAlone?: string;
  /** "A range selects rows of one group" */
  readonly rangeOneGroup?: string;
  /** "A range selects only rows loaded; scroll through it first" */
  readonly rangeLoaded?: string;
  /** "A pivot's rows select their records one row at a time; select a row by itself" */
  readonly selectPivotRow?: string;
  /**
   * "Showing 64 of 365 month keys.", or "Showing the first 64 month keys."
   * where the source did not count them (`count` null): the notice of a
   * remote pivot whose source left keys across out. `unit` names them:
   * a bucket's unit, "bin", or the field's label.
   */
  readonly showingKeys?: (parts: {
    readonly shown: number;
    readonly count: number | null;
    readonly unit: string;
  }) => string;
  /** "Totals include all months.": after `showingKeys`, where the pivot has row totals. */
  readonly totalsIncludeAll?: (unit: string) => string;
}
