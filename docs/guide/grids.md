# Grids

`herceg/grid` shows the rows of a table in a virtualized grid: a million
rows mount only what is in view. Grids share tables, views, and selections
with charts, so a grid and a chart can link both ways without copying
data. Grids are TypeScript, with components for React, Vue, and Svelte;
Python has none.

- [A grid](#a-grid)
- [Sorting and selecting](#sorting-and-selecting)
- [Events](#events)
- [Columns](#columns)
- [Headings](#headings)
- [Formats](#formats)
- [Field displays](#field-displays)
- [Looks](#looks)
- [Cells](#cells)
- [Linking a grid and a chart](#linking-a-grid-and-a-chart)
- [Grouped rows](#grouped-rows)
- [Totals row](#totals-row)
- [Pivots](#pivots)
- [Remote grids](#remote-grids)
- [Remote pivots](#remote-pivots)
- [Export and copy](#export-and-copy)
- [Accessibility](#accessibility)
- [In React, Vue, and Svelte](#in-react-vue-and-svelte)
- [Limits](#limits)

## A grid

```ts
import { rowView } from "herceg";
import { createGrid, createGridModel } from "herceg/grid";

const model = createGridModel({
  data: rowView(requests),
  columns: [
    { field: "time", format: { timeStyle: "medium" } },
    { field: "service", title: "Service" },
    { field: "latency", title: "Latency (ms)", format: { maximumFractionDigits: 1 } },
  ],
  timeZone: "UTC",
});
const grid = createGrid(document.querySelector("#requests")!, { model, ariaLabel: "Requests" });
```

The **model** (also its own DOM-free entry, `herceg/grid/model`) holds
what the grid shows apart from the rows, which the [row
view](data.md#row-views) chooses and orders: the columns, the scroll
position, the focused cell, and the selection. One model serves one grid;
grids of the same rows share the view and the selection store.

| Column option | Means |
| --- | --- |
| `field`, `title` | The field shown, and its header (its [display's](#field-displays) label, else the field's name, by default). |
| `format` | How values are written, in any form axes take (see [Formats](#formats)); none for categories. Numbers align to the end. |
| `width` | Pixels: 120 by default, at least 32. |
| `aggregate` | In a [grouped grid](#grouped-rows), the group's value to show. |

| Model option | Means |
| --- | --- |
| `data` | A row view, a table, or an array of [row objects](data.md#rows). Of the last two the model makes a view of its own, `model.data`. Of no rows it shows the columns' headers. |
| `columns` | The columns, as above. |
| `timeZone`, `locale` | How times and numbers are written. By default the runtime's locale, and each column's times on their own clock: [those without a zone](data.md#times-with-and-without-a-zone) as written, instants on the reader's. An unknown zone is refused as the model is made. |
| `rowHeight` | Pixels per row; 28 by default. |
| `fields` | [Field displays](#field-displays): rules as charts take them, or `compileFields(rules)` shared with other grids and charts; without them, missing values are empty. |
| `selectionStore`, `channel` | Where selected rows go (`"grid-rows"` by default). |
| `selection` | `{ click: "toggle" }`: a plain click on the one row selected clears it (`"only"`, the default, keeps it). |
| `groups` | Row groups to show (see [below](#grouped-rows)). |

The grid follows its table and view as they change:

- Rows appended below those in view cost nothing to draw.
- At the first row, rows arriving above it show at the top: sorted rows
  streaming in, or groups a cleared filter brings back.
- Scrolled down, the rows in view stay where they are as rows drop out of
  a rolling window or sorted rows arrive above the top row. A new query
  of the view keeps the scroll offset instead, as does a reset of its
  table (a groups' table has one when a group leaves, or comes back
  before others). `model.scrollTo({ top: 0 })` goes back to the first
  row.
- The focused cell keeps to its row through sorting and streaming, or goes
  to the row taking its place. At the first row, rows arriving above can
  push the focused row below the view, which stays at the top.

The model, view, and table belong to the application. `grid.destroy()`
leaves them; `model.dispose()` stops the model following the view, as it
does on its own once nothing keeps the model. Without a height of its own,
a grid's container gets 320 pixels. Grids take the charts'
[themes](styling.md#themes) (`theme`).

## Sorting and selecting

- **Sorting.** Clicking a header sorts by its field: ascending, descending,
  then not at all. Shift adds the field to the other keys.
  `model.setSort(keys)` does the same. A sorted header shows ▲ or ▼, and
  its key's place among the keys (▲2) while two or more keys' fields
  have shown columns. Sorting goes through the view, keeping its filter.
  A header shows its menu button (⋮) while hovered or focused, after the
  mark, or before the title in columns aligned to the end, whose titles
  stay over their digits. A narrow header shortens its title first: the
  mark stays whole beside the button.
- **Selecting.** Clicking a row selects it; Ctrl or Cmd toggles it; Shift
  selects the range from the last one clicked, in the grid's order.
- **The selection** is a row set in the model's
  [selection store](data.md#row-sets-and-selection-stores) under its
  channel, where an application or a chart can read it. A condition put in
  that channel shows as selected rows too. The store freezes what it
  holds: a click publishes a copy of the set with the row toggled (its
  words, not its rows), so a selection read once never changes.
- **From code.** `model.select(i, mode)`, `selectAll()`,
  `clearSelection()`, and `click(i)` select as the pointer does.
- **Toggling.** With `selection: { click: "toggle" }`, a plain click on
  the row that is all the selection (or a group's header whose rows are)
  clears it, as dashboards' tables do; otherwise a plain click selects
  only its row.
- **Groups' checkboxes.** A group's header has a checkbox selecting its
  rows. With `selection: { groupCheckboxes: false }` it has none: a click
  on the header still selects the group's rows, and the header's
  accessible description says how many are selected ("All of its rows
  selected", "Some of its rows selected", or "None of its rows selected";
  `messages.groupSelection`).

With `sortMode: "manual"` on a local, grouped, pivot, or remote model,
header clicks and Enter or Space emit `sortRequest` once instead. The
frozen event holds `column` (the column id), `sort` (ordered `SortKey[]`),
`groupSort` where the model groups rows, `additive` (Shift), and the
current model `revision`. Generated pivot columns use their generated
ids. Fieldless columns, resizing, moving, and opening a menu make no
request. The gesture keeps the last committed sort and sends no remote
query; a declined or delayed proposal never changes the arrows.

```ts
const model = createGridModel({ data: view, columns, sortMode: "manual" });
const grid = createGrid(element, { model, ariaLabel: "Results" });
grid.on("sortRequest", ({ sort, groupSort }) => {
  // After the application supplies rows in the accepted order:
  if (groupSort) model.setGroupSort(groupSort);
  model.setSort(sort);
});
```

On a local manual model, `setSort(keys)` acknowledges the supplied order:
it snapshots the keys, updates arrows, `aria-sort` on the primary key, and
the model revision, and announces the committed order. It leaves the
`RowView` query and incoming row order alone. Grouped and pivot grids
preserve their incoming group order too; `setGroupSort` acknowledges group
keys in manual mode. Pivot keys are validated against current generated
column ids. Programmatic acknowledgements emit no `sortRequest`, so a
handler may acknowledge synchronously without a loop.

Remote models already delegate ordering to their source. Accept both
proposed sorts together with one query:

```ts
remoteGrid.on("sortRequest", ({ sort, groupSort }) => {
  const query = remoteModel.query;
  remoteModel.setQuery({
    ...query,
    sort,
    ...(query.group && groupSort && {
      group: { ...query.group, sort: groupSort },
    }),
  });
});
```

For a simple remote leaf sort, `remoteModel.setSort(sort)` is enough.
Acceptance resets the snapshot, cancels outstanding requests, and ignores
stale answers through the usual query lifecycle. Until acceptance, headers
show the last committed order.

`model.proposeSort(column, { additive })` computes the same frozen request
snapshot, including its revision, without committing it. `cycleSort` remains
an explicit commit command: it applies the proposal through the model's
sorting semantics, including
in manual mode (local models acknowledge headers, remote models commit a
query). Programmatic sorts are announced in either mode. The default
`sortMode: "auto"` sorts through the local view or remote query on every
header gesture as before.

## Events

`grid.on(event, listener)` returns what stops it.

| Event | Reports |
| --- | --- |
| `sortRequest` | A manual header gesture: `column`, proposed `sort` and optional `groupSort`, `additive`, and current `revision`, all frozen. On pivots, `pivot` describes the column. Acknowledgements never echo it. |
| `select` | The selection changed, by any writer of the model's channel: `selection` (what the channel holds, frozen; null for none), `cause`, and the model's `revision` once it applied. One event per command, in the order of the changes; a change replaced before the grid heard it is left out, so the last event holds what the channel holds. |
| `rowClick` | A body row clicked (a press released in place, after the click selected), or Enter on one of its cells: `ref`, the row as the model names it (`GridRef`: a table row by its identity, a group by its key), its `rowIndex` now, the `column` id, and `cause` (`"pointer"` or `"keyboard"`). On pivots, `pivot` describes the column. A group's expand toggle and checkbox act alone and report nothing. |
| `cellClick` | After `rowClick`, the same details for the cell, including `pivot` on pivots. |
| `render` | A frame drawn, with the model's `revision` it drew (`grid.drawnRevision` is the last; the first frame draws as the grid is made). |

`select` says what is selected and why; `rowClick` says a row was
activated. A click that selects reports `select`, then `rowClick`, then
`cellClick`. Space selects and reports `select` alone. Enter activates
and reports `rowClick` followed by `cellClick`.

| `cause` | Changed by |
| --- | --- |
| `"pointer"` | The grid's click, Ctrl or Cmd click, Shift click, or a group's checkbox. |
| `"keyboard"` | Space, Shift with arrows, Ctrl+A, or Escape in the grid. |
| `"api"` | The model's `select`, `selectAll`, `clearSelection`, or `click`, called by the application (in a listener too). |
| `"sync"` | Another writer of the channel: the application's `store.set`, a chart bound to it (its brush's previews, commits, and cancels too), or another grid, over the store or over the same model. |

```ts
grid.on("select", ({ selection, cause }) => {
  if (cause === "sync") return; // other writers: routed where they are made
  const rows = selection?.kind === "rows" ? selection.rows.positions() : new Uint32Array(0);
  if (rows.length !== 1) return clearFilter();
  filterTo(months.value("month", rows[0]!)!, months.value("region", rows[0]!)!);
});
```

A selection reported never changes: its rows are read-only
(`ReadonlyRowSet`), and changing a set or condition a store holds throws.
To change one, copy it and select the copy:
`store.set(channel, selectRows(selection.rows.copy().add(row)))`. A row
set's positions still follow its table's insertions, drops, and resets.

```ts
const grid = createGrid(element, { model, ariaLabel: "Orders" });
grid.on("rowClick", ({ rowIndex, ref }) => {
  openOrder(orders.value("id", model.rowAt(rowIndex)));
  lastOpened = ref; // names the row however it is sorted later: model.indexOf(lastOpened)
});
grid.on("render", ({ revision }) => revision >= waitingFor && markReady());
```

`ref` follows its row through sorting, filtering, and scrolling
(`model.indexOf(ref)` finds it); `rowIndex` is where it is as listeners
hear of the click, -1 if the click's selection took it out of the rows
(a `select` listener filtering the view by the selection, or clearing it). `model.revision` counts the changes
the grid shows (rows, columns, sort, selection, scroll, focus). Enter on
a cell reports a click without selecting; Space selects.

## Columns

Columns are resized, moved, pinned, and hidden by model commands naming
them by id, or from the headers.

```ts
model.resizeColumn("latency", 160); // at least MIN_COLUMN_WIDTH, 32 pixels
model.moveColumn("service", "time"); // before "time"; null puts it last
model.pinColumn("time", "left"); // or "right"; null unpins
model.setColumnVisible("service", false);

localStorage.layout = JSON.stringify(model.columns); // keep the user's layout
model.setColumns(JSON.parse(localStorage.layout));
```

- **Pointer.** Drag a header's edge to resize; drag the header to move it
  among columns pinned to the same side. Escape puts it back; a drag never
  sorts.
- **Keys on a focused header.** Shift+Left/Right moves the column;
  Alt+Left/Right resizes it by 16 pixels; Alt+Down, Shift+F10, or a right
  click opens its menu (move, resize, pin, unpin, hide, and show any
  column but those of an aggregate a pivot
  [hides](#aggregates-asked-for-and-not-shown)). Its entries are 44 px tall
  where the primary pointer is a finger.
- **Pinned columns** show first (left) or last (right) and stay in place
  as the others scroll. They must leave the others 120 pixels
  (`MIN_SCROLLING_WIDTH`): `pinColumn` refuses a column without room
  (`model.canPin(id)` asks first). `setColumns` takes pins as given; in a
  grid too narrow for them, pinned columns scroll with the others until it
  widens.

### Right-to-left pages

In a page, or a part of one, with `dir="rtl"`, a grid's columns still run
left to right, as a chart's axis does: the first column is the leftmost,
`"left"` and `"right"` are the left and the right for pins, menus, and
keys, and the grid opens at its left end. To have the first column at the
right, give the columns in the opposite order. The text follows the page:

- Text and headers start at the right. Each cell reads in the direction of
  its first letters, as HTML's `dir="auto"` does, so Arabic, Hebrew, and
  English each keep their punctuation in place. A cell without letters
  reads left to right: a minus sign stays before its number.
- Columns aligned to the end, as numbers are, stay at the right too, where
  their digits line up.
- The first column of a [grouped grid](#grouped-rows) reads as the page
  does, its toggles and indents from the right.

The grid follows the `dir` attribute, not a `direction` set by CSS alone,
which leaves its text left to right.

## Headings

A column's `heading` puts headers over it, from the top: adjacent shown
columns whose headings agree, at a level and every level above it, share
one header spanning them.

```ts
createGridModel({
  data: view,
  columns: [
    { field: "service", pin: "left" },
    { field: "latency", heading: "Latency", title: "Mean" },
    { field: "p99", heading: "Latency" },
    { field: "bytesIn", heading: ["Traffic", { id: "in", title: "In" }] },
    { field: "bytesOut", heading: ["Traffic", { id: "out", title: "Out" }] },
  ],
});
```

- A heading is a title, or `{ id, title }` where titles repeat
  ("Revenue" under "Actual" and under "Budget"): headings are told apart
  by id, and one id has one title at a level.
- Runs are of whole paths: a column moved away, or pinned apart from its
  neighbors, gets a header of its own; hidden columns leave their
  neighbors adjacent. A grid has as many header rows as its longest path.
- Headers over headings are not focusable and do nothing when clicked; a
  column's own header still sorts, moves, and opens its menu. A column's
  accessible name, and its name in menus and announcements
  (`model.columnTitle(id)`), carry its headings: "Latency, p99".
- `model.columnLayout[i].headings` gives a shown column's headings.

## Formats

A column's `format` takes every form axes take, by its field's kind, so a
column writes durations, bytes, and patterns as an axis does:

```ts
createGridModel({
  data: rowView(requests),
  columns: [
    { field: "time", format: { time: "%Y-%m-%d %H:%M" } },
    { field: "latency", format: { duration: "millisecond" } }, // "1m 6s"
    { field: "bytes", format: { binary: "B" } }, // "1.5 MiB"
    { field: "requests", format: { number: ".3~s", suffix: " req" } }, // "1.23k req"
  ],
});
```

| Field kind | `format` |
| --- | --- |
| Numbers | Intl options; `{ number }`, a d3-like pattern, with `prefix` and `suffix`; `{ duration }`; `{ si }` and `{ binary }` prefixes (see [Formats](axes-and-legends.md#formats)) |
| Times | Intl date options; `{ time }`, a strftime pattern, with a `fiscal` year |
| Categories | none: written as they are, or as their field's display maps them |

Without a format, numbers have up to two decimals (three significant
digits below 1), and times are written to the second. A format the field's
kind does not take is refused, in TypeScript and when the column is
described (`grid columns[1].format: "service" holds categories; formats are
for numbers and times; drop format`).

## Field displays

A grid given `fields`, [field displays](fields.md) by field name or as
rules, as charts take them, writes its fields as charts given the same
rules do. The model compiles them when it is given them;
`compileFields(rules)` from `herceg/fields` compiles them once for several
grids and charts to share.

```ts
import { compileFields } from "herceg/fields";

const fields = compileFields([
  { match: { kind: "number" }, missing: "—" },
  { match: "latency", label: "Latency", description: "Time to the last byte.", format: { duration: "millisecond" } },
  { match: "status", mappings: [{ value: "200", text: "OK" }, { regex: "^5", text: "Server error" }] },
]);
const model = createGridModel({ data: rowView(requests), columns: [{ field: "time" }, { field: "status" }, { field: "latency" }], fields });
createChart(element, { fields, marks: [line(requests, { x: "time", y: "latency" })] });
model.update({ fields: { latency: { format: { duration: "second" } } } }); // new text; layout, sort, groups, selection, and scroll stay
```

- **Headers** read the column's `title`, else the field's label. The
  field's description is the header's `title`: its tooltip and accessible
  description. Sorting and column changes are announced by these titles.
- **Cells** write a value as the display does: its missing text, then its
  mappings, then its format. A column's own `format` replaces the field's,
  while the mappings and missing text stay. Times without a format are
  written to the second, as grids write them without displays. A category
  value's text is written once, the first time a cell shows it.
- **Group rows** write keys through their fields' displays ("(missing)"
  where a display gives no missing text). Groups and pivots keep a missing
  key as null whatever the displays say, so a group of rows missing the
  field and a group of a real category written alike stay apart, as
  charts given `includeMissingCategory` keep them
  ([Missing categories](fields.md#missing-categories)). A column's `aggregate` by
  its operation and kind: the field's own `min`, `max`, `mean`, and `sum`
  in its format, without its mappings, which name single values; counts,
  and aggregates that change the kind (a sum of times), as plain numbers.
- **Remote grids** match rules naming a table (`{ match: { table:
  "requests" } }`) by the source's `schema.source` name.
- **`model.update({ fields })`** gives new displays, or none with
  `undefined`; what it leaves out stays. The whole update is checked and
  compiled before any of it applies, so one that is refused (a malformed
  rule, a format a field's kind cannot take) changes nothing, and
  listeners hear of one that applies once.
- Rules are checked as the grid is made and as `update` takes them
  (`grid fields[1].match.regex: ...`), as charts check theirs.

## Looks

Cells take looks from their rows' values: a background (`fill`) and a
text color (`color`), each a channel as [marks' colors](marks.md#encodings)
take them. A column's `encode` colors its cells, a grid's `encode` its
whole rows where a column's own channel gives a cell none, and a column's
`aggregateEncode` its cells on group rows.

```ts
import { col } from "herceg";
import { compileFields } from "herceg/fields";
import type { GridScales } from "herceg/grid";

const scales = {
  heat: { type: "linear", range: ["#ffffff", "#c62828"] },
  services: { domain: ["api", "web", "db"], map: { db: "#6a1b9a" } },
} satisfies GridScales;

const model = createGridModel({
  data: rowView(requests),
  fields: compileFields({ latency: { thresholds: { base: "#e8f5e9", steps: [{ value: 200, color: "#fff3cd" }, { value: 500, color: "#f8d7da" }] } } }),
  scales,
  columns: [
    { field: "time" },
    { field: "service", encode: { color: { field: "service", scale: "services" } } },
    { field: "latency", encode: { fill: { field: "latency" } } }, // the field's threshold colors
    { field: "bytes", encode: { fill: { field: "bytes", scale: "heat" } } }, // a gradient
    { field: "errors", encode: { fill: { condition: { when: { top: 10, field: "errors" }, then: "#ffd54f" } } } },
  ],
  encode: { fill: { condition: { when: col("status").ge(500), then: "#fdecea" } } }, // whole rows
});
// `scales` replaces them all, so keep the ones still named.
model.update({ scales: { ...scales, heat: { type: "linear", range: ["#ffffff", "#1565c0"] } } });
```

- **Channels** take the forms marks' colors take: a constant (`{ value }`);
  a field's [display colors](styling.md#display-colors) without a `scale`
  (a number field's thresholds, a category field's mapping colors, or the
  grid's `"color"` scale where it declares one); a field through a scale of
  the grid's; a field of colors as they are (`scale: { type: "identity" }`;
  values that are not colors draw nothing); a condition (an expression, or
  a rank test of the rows the grid shows, `{ top: n, field }`); or a list
  of these, the first giving a row an output winning. A row a channel
  gives no output has no look. Cells have no series, so `{ series: true }`
  is refused, and take only `fill` and `color`.
- **Scales** (`scales`) are the grid's, shared by every channel naming one,
  in columns and rows alike, as a chart's are by its marks: a channel
  scale is a gradient through colors (hex, `rgb()`, or `"transparent"`)
  along a number or time field, whose domain, unless given, spans every
  field read through it over the rows the grid shows (the records and their
  groups' aggregates together) and grows as rows stream in; a scale of categories colors values by its
  `map`, else by the theme's palette at the value's place in its domain,
  kept as values come and go. Without a `domain`, such a scale keeps a
  place for every value it has ever seen, so give streams of new
  categories one.
- **Text** over a fill without a `color` is black or white, whichever has
  the higher WCAG contrast with what it lands on: the fill over the grid's
  surface, and in selected rows the selection's tint over that (a
  translucent theme background is taken over a white page under dark
  text, and a black one under light text). The grid
  works it out for the colors it reads; for fills given as the page's CSS
  variables or color names, CSS works it out from what the page gives
  them, so they follow the page (and style more slowly). A fill of
  `currentColor` is the grid's text color; a page variable holding
  `currentColor` would follow the ink over it, so give fills colors.
- **Group rows** read their level's table: a column's `aggregateEncode`
  names the groups' aggregates (`{ field: "latency" }` for `latency:
  mean("latency")`). A mean, minimum, or maximum takes its field's display
  colors; sums and counts, which are not in their field's units, need a
  scale. Levels above the last give no look from the grouping fields
  below them, and rank tests are refused. `setGroups` refuses groups
  lacking an aggregate a look reads, changing nothing.
- **Pivots** take looks by aggregate (`aggregates.latency.encode`), read
  from each combination's row: the rows and pivot fields and every
  aggregate. A rank test ranks a pivot value's column; totals columns read
  their row's totals.
- **Remote grids** ask the source for the fields looks read, and color
  rows as their blocks arrive. Their scales need domains (gradients and
  scales of categories alike: rows arrive in blocks, so neither the extent
  nor first appearance is known), and rank tests are refused. Group rows
  give no look from aggregates the query lacks.
- **`model.update({ scales, encode })`** compiles the new looks before
  anything changes, as with `fields`; a refused update changes nothing.
  `model.cellAt(row, column)` reads a cell's state, value, text, and look;
  `model.lookAt` its look alone.
- Forced-colors mode drops looks for the system's colors.

## Cells

A cell writes its value's text. A column draws more with a link from its
field's display, a cell kind, or a custom renderer; a column without a
field draws a [sparkline](#sparklines) or what a renderer draws.

```ts
import { barCell, chipCell, symbolCell } from "herceg/grid";

createGridModel({
  data: rowView(requests),
  fields: {
    trace: { link: { url: ["/traces/", { value: true }] } },
    status: { mappings: [{ value: "error", color: "#c62828" }] },
  },
  columns: [
    { field: "trace" }, // a link in each cell
    { field: "latency", cell: barCell() }, // from 0, within the rows' extent
    { field: "cpu", cell: barCell({ domain: [0, 1], track: true }) },
    { field: "status", cell: chipCell(), encode: { color: { field: "status" } } },
    { field: "region", cell: symbolCell(), encode: { symbol: { field: "region" } } },
  ],
});
```

**Links.** A text cell of a field whose display has a
[`link`](fields.md#links) holds an anchor with the link's text, opening in
a new browsing context (`target="_blank" rel="noopener noreferrer"`). A
row missing a value its URL reads, or whose values make a URL of a scheme
links do not take, writes its text. The anchor takes the cell's focus:
Enter and a press follow it (a modified press as the browser does), Space
still selects the row, and arrows move on. A link is the theme's accent,
or the column's `color` look.

**Cell kinds** draw behind or beside the text, which stays:

| Kind | Fields | Draws |
| --- | --- | --- |
| `barCell({ domain, base, track, text })` | numbers | A bar from `base` (0) to the value, within `domain`; else each end from the field's display (`min`, `max`), else the rows' extent with the base in it, found again as rows change. Values below the base draw toward the start. `track: true` draws the bar's full extent behind it. `encode.color` colors the bar. `text: false` draws the bar alone, its text naming the cell for screen readers. |
| `chipCell()` | numbers, categories | The text in a chip filled by `encode.color` (the theme's muted color, faint, by default; `currentColor` is the grid's text color), its text black or white, whichever contrasts more over the cell's fill, in selected rows too. |
| `symbolCell({ size, text })` | any | A symbol of `size` square pixels (64) before the text, shaped by `encode.symbol` (a circle by default) and filled by `encode.color`. `text: false` draws the symbol alone, its text naming the cell for screen readers. |

- Missing values and group rows write their text alone. A kind a field's
  kind does not take is refused, in TypeScript and when the column is
  described (`grid columns[1].cell: bar cells draw numbers; "service"
  holds categories; give a number field, or chipCell()`).
- **`encode.symbol`** takes symbol cells' shapes in the forms colors take:
  a symbol's name (`{ value: "triangle" }`), a category field (symbols in
  turn by first appearance, as charts' points take them), a field through
  a scale of categories (`map` names symbols), a condition, or a list.
  Columns of other cells refuse it.
- A kind's `spec` is its portable form (`barCell({ domain: [0, 1] }).spec`
  is `{ kind: "bar", domain: [0, 1] }`); what draws it in the page comes
  with the grid.
- **Remote grids** hold no records, so bars need both ends (`domain`, or
  the display's `min` and `max`), and symbols in turn are refused (name a
  scale of categories).

**Custom renderers** draw columns' cells in code, by column id:

```ts
createGrid(element, {
  model,
  ariaLabel: "Requests",
  cells: {
    status: {
      fields: ["error"], // fields `read` gives, besides the column's own
      create(host) {
        const badge = host.ownerDocument.createElement("span");
        host.append(badge);
        return {
          update(cell) {
            badge.textContent = cell.text;
            badge.className = cell.read("error") ? "badge failed" : "badge";
          },
          destroy() {},
        };
      },
    },
  },
});
```

- **Lifecycle.** A view is created once for each cell element given the
  column, and updated as the element shows another row, or as something it
  is given changes: its value, text, look, link, selection, or index, a
  field it `read`, a sparkline's data, the theme. It is destroyed once: when
  the element leaves the column or shows a group's row, when the renderer
  is replaced (`grid.update({ cells })`; `cells: undefined` gives columns
  their own cells back), and with the grid.
- **Name what a view reads.** A renderer draws from its cell and the
  `fields` it names and reads. One drawing from anything else (another
  table, a variable of the page, the row's other fields read around the
  cell) is not told when that changes: name the field, or call
  `grid.update({ cells })` with a new renderer. In React, Vue, and Svelte,
  state the cell's component reads itself renders it as usual. Nor does
  writing a value again that a row already holds draw its cell: an editor
  puts back a refused draft itself.
- **Another record.** A view may be given another record through `update`,
  after a sort for example, its host and controls the same: it writes
  everything that is the record's there.
- **Edits.** Before a frame takes away the cell of an editor holding the
  focus (`input`, `textarea`, `select`, or editable content), or gives it
  another record, the grid takes the focus back: the browser's `change` and
  `blur` fire on the editor while its view still shows its record, for the
  listeners attached then, which cannot keep the focus there. That does not cover a grid
  destroyed or unmounted during an edit: a listener destroying the grid
  removes the others, and React calls no `onBlur` of a root it unmounts.
  Where that may happen, or an editor saves on Enter alone, keep the draft
  by the record's key on each `input` (React's `onChange`).
- **The cell** (`GridCellContext`) is the model's read of it (`state`,
  `value`, `text`, `look`, `link`, `bar`, `sparkline`), its `row`, `rowIndex`,
  `column`, and `selected`, and `read(field)` of the fields the renderer
  names, and `readDigits(field)` of their [exact digits](#exact-digits)
  where a remote source sends them. Rows are the same row when their
  refs' `scope` and `id` agree. A `signal` aborts when the next update
  supersedes this one and on destroy: asynchronous work checks it before
  drawing, and `read` and `readDigits` refuse after it.
- **Keys.** `interaction` is `"text"` by default: what the renderer draws
  is presentation (its host is `inert`: hidden from screen readers, never
  focused, and its presses the cell's), and the cell's text names the
  cell. With `"control"`, one button or link takes the cell's focus,
  its Enter and Space its own. With `"composite"`, Enter or F2 moves the
  focus to the cell's first control, keys are the controls' until Escape
  goes back to the cell, and Tab leaves the grid. Presses on controls are
  theirs: the grid neither selects nor reports a click. A disabled or
  hidden control is passed over; with none left, the cell takes the focus.
  A grid in a composite cell is one of its controls: Enter moves into it,
  and it keeps no tab stop of its own while inside another grid.
- **Errors.** A view that throws is reported once (`reportError`), and its
  cell writes its text until it leaves the column; the rest of the grid
  draws on.
- **Frameworks.** A renderer with `framework` instead of `create` is a
  framework adapter's: in each draw the grid hands it the cells to draw
  (each with the renderer it was drawn for, whose `fields` its context
  reads) and the hosts to let go of, and shows each cell's text until it
  says the cell's content is drawn (the host waiting meanwhile is laid
  out unseen, so content measuring itself as it mounts finds the cell's
  size). The React, Vue, and Svelte `<Grid>` and `<RemoteGrid>` take
  cells as render functions, slots, or snippets
  ([In React, Vue, and Svelte](#in-react-vue-and-svelte)).
- Pivot grids take no renderers: their rows are combinations, not
  records.

**Columns without fields** have an id and write their `text`: literal
text and fields written through their displays (`["Open ", { field:
"trace" }]`). A renderer draws more where `cells` gives one, and the text
then names its cells for screen readers and is the renderer's
`cell.text`. They take looks and `sparklineCell`, but no sort, format,
aggregate, or other kind; remote grids ask the source for the fields
their text reads.

```ts
const model = createGridModel({
  data: rowView(requests),
  columns: [{ field: "trace" }, { id: "open", title: "", text: ["Open ", { field: "trace" }] }],
});
createGrid(element, {
  model,
  ariaLabel: "Requests",
  cells: {
    open: {
      interaction: "control",
      fields: ["trace"],
      create(host) {
        const button = host.ownerDocument.createElement("button");
        button.textContent = "Open";
        host.append(button);
        let trace: string | null = null;
        button.addEventListener("click", () => openTrace(trace));
        return {
          update(cell) {
            trace = cell.read("trace");
          },
        };
      },
    },
  },
});
```

### Sparklines

A sparkline column draws a line (or an area) in each row from another
table: the rows of `data` whose key matches the grid row's.

```ts
import { sparklineCell } from "herceg/grid";

const services = table({ service: category(["web", "api", "db"]), owner: ["ana", "li", "sam"] });
const requests = table({ service: category([]), time: time([]), latency: [] }); // appended to as it streams

createGridModel({
  data: rowView(services),
  columns: [
    { field: "service" },
    {
      id: "latency",
      title: "Latency",
      width: 160,
      cell: sparklineCell({ data: requests, key: "service", x: "time", y: "latency" }),
    },
  ],
});
```

- **Keys.** `key: "service"` matches a field of that name in both tables;
  `key: { row: "serviceId", data: "service" }` names each, of one kind.
  Values match raw (labels, numbers, times), so tables with dictionaries
  of their own match by label. Rows without a key draw nothing.
- **Data.** A table or a view of one (`rowView`, its filter and order
  included). `x` is a number or time field; rows without a finite x are
  left out, and rows without a value of `y` break the line (below).
- **The window.** Every row shares x: `xDomain`, else the extent of every
  data row's x, so lines line up in time. A line crossing an end reaches
  it, from the nearest rows past it, and is clipped there.
- **Values** run from the cell's bottom to its top over `domain`, else
  each end from the y field's display (`min`, `max`), else the extent of
  what the row draws. `mark: "area"` fills down to the low end; a series of
  one value is a dot.
- **Drawing.** Each device pixel column keeps its first, lowest, highest,
  and last values, so a path holds at most four points a pixel whatever
  the series holds. A missing value between two pixel columns breaks the
  line there; one within a pixel column is narrower than a pixel and is
  not drawn. The line is the theme's accent, or the column's
  `encode.color` (a constant, a condition on the grid row, or its display
  colors); in forced colors, the system's text color.
- **Text.** A sparkline's text is its summary, which screen readers,
  `textAt`, and the cell's renderer read: "12 values, 3ms to 900ms, last
  45ms", "4 values, all 45ms", "1 value, 5ms", "No values in this range",
  "No values". Counts use
  the grid's locale and values the y field's display. `cellAt(row,
  column).sparkline` reads it as numbers (`key`, `count`, `low`, `high`,
  `last`, `domain`, `xDomain`), and a custom renderer for the column draws
  instead of the line, given the same read. Columns with a sparkline take
  no `text`, and group rows draw none.
- **Changes.** The grid indexes the data by key as it first draws, takes
  appends into the index as they happen (about the rows appended, each
  key's rows given room to grow), builds it again after other changes and
  changes of a view's query, and redraws the column's cells alone, their
  paths made before the frame. The index takes about 4 bytes a data row
  and 40 a key (up to ~5.6 bytes a row and 76 a key once appended to),
  and 4–8 a label of a category key's dictionary, and goes with the
  column or the model (`dispose`).
- **Remote grids** take sparklines over a local table: the source is asked
  for the key field.
- `sparklineCell(...).spec` is its portable form (`{ kind: "sparkline",
  key, x, y, ... }`, with `data` where the table has a name).

## Linking a grid and a chart

A grid and a chart over one table, each with a view of its own: the grid's
selected rows restrict the chart, and the chart's brush filters the grid.

```ts
import { col, createChart, point, rowView, selectionStore } from "herceg";
import { createGrid, createGridModel } from "herceg/grid";

const store = selectionStore(requests);
const gridRows = rowView(requests);
const chartRows = rowView(requests);
createGrid(gridElement, { model: createGridModel({ data: gridRows, columns, selectionStore: store }), ariaLabel: "Requests" });
const chart = createChart(chartElement, {
  marks: [point(chartRows, { x: "time", y: "latency" })],
  interaction: { brush: "x" },
});

store.subscribe(() => {
  const picked = store.get("grid-rows");
  chartRows.restrict(picked?.kind === "rows" ? picked.rows : null); // none selected: all rows
});
chart.on("select", ({ selection, phase }) => {
  if (phase !== "commit") return;
  const x = selection?.kind === "brush" ? selection.x : null;
  gridRows.setQuery({ ...gridRows.query, filter: x ? col("time").ge(x[0]).and(col("time").le(x[1])) : true });
});
```

How they link is the application's choice; nothing filters automatically.
To highlight rather than filter, bind charts and the grid to one channel
instead ([Selected rows](interaction.md#selected-rows)). For several
panels that filter each other, a grid among them, see
[Cross-filtering](data.md#cross-filtering).

## Grouped rows

Given [row groups](data.md#row-groups) as `groups`, the grid shows a
header row per group, followed when expanded by the groups of the level
below or, on the last level, by its rows.

```ts
import { bar, count, groupRows, mean, rowView } from "herceg";

const view = rowView(requests);
const traffic = groupRows(view, { by: ["region", "service"], ops: { n: count(), latency: mean("latency") } });
const model = createGridModel({
  data: view,
  groups: traffic,
  columns: [
    { field: "service" },
    { field: "region" },
    { field: "time" },
    { field: "latency", aggregate: "latency", format: { maximumFractionDigits: 1 } },
  ],
});
bar(traffic.tableOf("region"), { x: "region", y: "latency" }); // the same groups, charted
```

- A header names its group and counts its rows ("api (1,204)"), indented
  by level. A grouping field's column shows the key; a column with an
  `aggregate` shows the group's value: its field's missing text where the
  rows hold none, and for an `only` whose rows hold different values its
  display's `several` text ("Several values" by default), with `cellAt`'s
  state `"several"`.
- Groups start collapsed. `model.setExpanded(["eu", "api"], true)`,
  `expandAll()`, and `collapseAll()`; expansion is kept by key as rows
  stream and through resets.
- `model.expandedKeys()` lists the keys of the groups expanded (those
  `isExpanded` answers true for, a group under a collapsed one too), each
  a fresh array, in the order to expand them again in another grid: the
  order they were expanded, a group expanded again last. After
  `expandAll()`, it lists every group in the list's order (a group before
  its groups below) but those collapsed since, then those expanded again
  since. It reads the groups, never the rows.
- Clicking a header sorts each group's rows by its field, and groups among
  their siblings by the column's aggregate (or key, for grouping fields).
  `model.setGroupSort` orders groups by any field of the groups' tables.
  Aggregate results sort by their raw number, time, or category value in
  the requested direction, followed by several values, then missing values
  in either direction. Ties keep the order groups appeared in.
- Selecting a header selects every row of the group the view shows; its
  checkbox is mixed when some are (`model.selectionState(i)`). Rows
  appended to a group later are not selected.
- `model.row(i)` tells a group header (`kind: "group"`) from a table row
  (`kind: "row"`); each has a `version` and a `ref` that
  `model.indexOf(ref)` finds again.

## Totals row

Given [totals](data.md#totals) of the grid's view as `totals`, the grid
shows a totals row under its rows, sticky at the bottom: each column with
an `aggregate` shows that aggregate of every row the view shows, and the
first shown column without one says "Total" by default.

Set `totalsLabel` when creating the model or through `model.update()` to
choose the label's column and text:

```ts
model.update({ totalsLabel: { column: ["region", "team"], text: "Grand total" } });
```

`column` names column **ids**, not necessarily field names. Omit it for the
first shown column with neither a declared `aggregate` nor a totals writer.
A list chooses the first eligible member in current displayed order, so the
label follows hiding, moving, and pinning without reordering the list.
Hidden, absent, and aggregate columns are skipped, including aggregates used
only by groups. An empty list or `column: null` suppresses the visible label.
A single id chooses exactly that column; an ineligible target suppresses the
label without fallback. Exports resolve against their requested column order,
including explicitly requested hidden columns, using settings captured when
the export starts.

`text` defaults to `"Total"`; `text: ""` leaves the label cell blank. The
row's accessible name uses this text, falling back to `"Total"` when empty,
even if no label cell is shown. CSV, TSV, and focused-cell copy use the same
label text. `model.totalsRow.label` is the shown column's index, or -1 without
a label; `name` is the row's accessible name.

A column's `noTotalName` names its totals cell for assistive technology
where that cell shows no total and no label, so a screen reader reads
"Total", "Average is not totalled", "7" rather than skipping a cell:

```ts
columns: [
  { field: "team" }, // "Total"
  { field: "average", noTotalName: "Average is not totalled" },
  { field: "count", aggregate: "count" },
],
```

The name is the cell's `aria-label`: never shown, copied, or exported.
`model.totalsRow.cellAt(i).name` reads it, undefined where the cell's text
names it. It stays with its column as the column moves, hides, or pins,
and `setColumns` changes it. A column showing a total is named by its
total, even while a remote total loads or where it is missing, and the
label's column by the label, unless its text is empty. Every column takes
it, with a field or without, and a pivot's rows column as
`rowColumn.noTotalName`, read where the label is suppressed or placed
elsewhere.

Local, pivot, and remote models all take this option, including models passed
to React, Vue, and Svelte components. The mounted views follow model updates.
Omitting `totalsLabel` from an update keeps it; `totalsLabel: undefined`
restores defaults; an object replaces the previous setting whole. The model
copies the object and its list. The update is synchronous and atomic with
other presentation options, notifies once, and preserves sort, selection,
and scroll. A label-only remote update makes no requests. Label settings
persist while totals are off and do not enable totals.

In pivot grids, `totalsLabel.text` also names total columns: the title
where one aggregate shows, or the parent heading over the titles of
several. Full titles in menus, announcements, and CSV/TSV headers use the
same word.
`column` affects only the footer label, so `column: null` keeps the total
column headings. Omitted or empty text names these headings `"Total"`;
empty text still leaves the footer cell blank. Updating the text keeps
generated column and heading ids, widths, focus, sort, and selection.

```ts
import { count, groupRows, mean, rowTotals, rowView, sum } from "herceg";

const view = rowView(requests);
const ops = { n: count(), latency: mean("latency"), bytes: sum("bytes") };
const model = createGridModel({
  data: view,
  groups: groupRows(view, { by: ["region"], ops }), // subtotals, as group rows
  totals: rowTotals(view, { ops }), // the grand total
  columns: [
    { field: "region" }, // "Total"
    { field: "service", aggregate: "n" },
    { field: "latency", aggregate: "latency", aggregateEncode: { fill: { field: "latency", scale: "heat" } } },
    { field: "bytes", aggregate: "bytes", format: { binary: "B" } },
  ],
});
model.totalsRow?.cellAt(2).text; // the mean latency, in the column's format
model.update({ totals: null }); // and back with update({ totals })
```

- Totals are of the rows the view shows: filters change them, the
  selection does not. They follow appends and rolling windows as row
  groups do.
- Aggregates are written as group rows write them: in the column's format
  where it is an aggregate of the column's own field that keeps its kind
  (a sum, mean, minimum, or maximum of numbers or times), as its cells
  write values where it is one of them (`first`, `last`, `only`, and a
  category's `min` and `max`, mappings included), plainly otherwise
  (counts); several values of an `only` as its `several` text. Where
  every shown column shows a total, no cell says "Total" and the row is
  named with its label text for assistive technology.
- With groups, group rows are the subtotals and the totals row the grand
  total; a name both give is one operation of one field, or the model
  refuses them. A column's `aggregate` names an aggregate of either.
- `aggregateEncode` gives the totals row its [looks](#looks), read from the
  totals' table (a field it lacks, such as a grouping field, gives no look);
  the row takes no custom renderers.
- The totals row is no row of the table: `rowCount` does not count it, it
  selects nothing, and clicking it only focuses it. Down from the last row
  and Ctrl+End reach it; its focus is `rowIndex: model.rowCount` and stays
  on the row as rows come and go.

## Pivots

A [row pivot](data.md#row-pivots) shows in a grid from `herceg/grid/pivot`,
which grids without one never load. A pivot of records that live
elsewhere, which a server computes, is a [remote pivot](#remote-pivots).

```ts
import { createPivotGrid, createPivotGridModel } from "herceg/grid/pivot";

const model = createPivotGridModel({
  data: traffic, // pivotRows(view, { rows: "region", pivot: "status", ops: { n: count(), latency: mean("latency") } })
  fields: { latency: { format: { duration: "millisecond" } }, status: { mappings: [{ value: "503", text: "Unavailable" }] } },
  rowColumn: { title: "Region", width: 100 },
  aggregates: { latency: { title: "Latency" }, n: { title: "Requests" } },
});
createPivotGrid(element, { model, ariaLabel: "Requests by region and status" });
model.pinColumn("region", "left");
```

- A row per pivot row; columns for the rows field, each value and
  aggregate, and the totals. With several aggregates shown, a header row
  of values spans their aggregates' columns; with one, its columns are
  headed by the values alone. An aggregate can be
  [asked for and not shown](#aggregates-asked-for-and-not-shown).
- **Field displays** (`fields`, as other grids take them) title the rows
  column by its field's label and write its keys, and head each pivot
  value's columns by its text ("Unavailable"; the columns' ids keep the
  raw value). An aggregate is written through the display of its name
  (`fields: { owner: { several: "Several owners" } }` for `ops: { owner:
  only("owner") }`), which takes each setting its rules leave out from the
  field it reads where it keeps that field's kind (its own `false` resets
  one): one of the field's
  values (`first`, `last`, `only`, a category's `min` or `max`) as its
  cells write it, mappings included, and a `min`, `max`, `mean`, or `sum`
  of numbers or times in its format, without mappings. Counts and
  aggregates that change the kind take the display of their name alone.
  Aggregates' titles stay their `title`, else their name.
  `model.update({ fields })` takes new ones.
- **Formats**: `rowColumn.format` and each aggregate's `format` take every
  form for their kind, over the field's display; `valueFormat` writes the
  pivot field's values (numbers or times) over their columns, over its
  display's format.
- **A cell writes what its combination holds** (`PivotSnapshot.result`):
  a value; where its rows hold none, the display's missing text (empty by
  default); where an `only`'s rows hold different values, its `several`
  text ("Several values" by default); and nothing where no row has the
  combination. Accessible cells, copy, and text exports write the same.
  `cellAt` gives the state (`"value"`, `"missing"`, `"several"`,
  `"absent"`); raw exports write several, like none, as an empty cell, a
  missing value rather than recorded text. A missing key reads
  "(missing)", or its field's missing text.
- [Generated columns](#reading-pivot-columns) describe their keys and
  aggregates in `column.pivot`, as remote pivots do. They take the usual
  commands by id, with full titles
  ("api, Latency") as their accessible names. A value streaming in later
  gets columns of its own without moving the columns in view, and
  [layouts](#layouts-of-pivot-columns) hold as values come and go.
- Clicking a header sorts the rows by its column: values in the order
  asked for (numbers and times by value, labels by their text as views
  sort them), then, in either order, several values, missing ones, and
  absent combinations, ties in the rows' order. The view's order stays.
- Selecting a row selects its rows of the view, so a chart restricted to
  them shows them; `select` reports those rows, and `selectedCount`
  counts them, not the pivot's rows.
- With `totals: true` (or `{ row: true }`), the pivot has a totals row:
  each value's aggregates over every row with that value, and the
  totals' over every row, computed from the rows (never a mean of means).
  Its cells take their aggregates' `encode`, read from each value's
  totals (with the value, but not the rows field), and ranks among the
  values. Total columns (`{ columns: true }`) are each row's totals.
- A pivot that stopped at its limit says so in a notice under the grid,
  under its totals row.

## Remote grids

`herceg/grid/remote` shows rows that live elsewhere: a database behind an
API, or a table served from a worker. The page holds the rows in view and
a few around them; filters, sorts, and groups run where the data is.

```ts
import { createRemoteGrid, createRemoteGridModel } from "herceg/grid/remote";

const model = createRemoteGridModel({
  source,
  query: {
    filter: ["==", ["field", "status"], "error"],
    sort: [{ field: "time", order: "descending" }],
  },
  columns: [{ field: "time", format: { timeStyle: "medium" } }, { field: "service" }, { field: "latency" }],
});
createRemoteGrid(element, { model, ariaLabel: "Failed requests" });
```

Columns take the same [formats](#formats), and the model the same
[`fields`](#field-displays) and `update`, as local grids: rules naming a
table match the source's name.

**The query** (`GridQuery`) is plain JSON a server can run: a version (1),
the source's name, a filter (a portable expression, as `col(...)`
builds), sort keys, and optional groups with aggregates (`count`, `sum`,
`mean`, `min`, `max`, or [one the source names](#named-aggregates)); or,
in place of sort keys and groups, a [pivot](#remote-pivots). Layout and
user state stay in the model. `validateGridQuery(query, schema)` checks
one and refuses unknown properties. Its semantics are the local grid's:
missing values sort last both ways, labels by UTF-16 code units (unless
the source [declares an order of its own](#times-text-order-equality-and-infinities)),
ties by the source's key; times are epoch ms. Groups may be of a field's
values, of a time's calendar buckets, or of a number's bins (below).

**The source** (`GridSource`) has a `schema` (field kinds and a unique,
unchanging key field) and answers `rows(request, signal)`: `limit` rows or
groups from `offset` under a parent group's key path, as typed columns
(`Float64Array` numbers and times with NaN missing; categories as codes
into a window dictionary), with the total.

- **Answer properties.** A rows window supplies the fields in `request.fields`.
  A groups window supplies the grouping fields through its level and the
  requested aggregates by `as`. In either window, `columns` and `digits` may
  include other schema fields. The grid drops those entries. Totals accept
  only the requested aggregates. In all three answers, [pivot windows](#remote-pivots)
  and `locate` answers, the grid checks for unknown properties, including
  those on rows, addresses, column maps, dictionaries and markers. A
  property set to `undefined` counts as omitted. An `"invalid-response"`
  error names the property and its location, suggests a close spelling
  where there is one, or explains what to remove.
- **Snapshots.** A query's first request has `snapshot: null`; the answer
  names a snapshot later requests ask for, so rows do not shift between
  windows while data changes. The grid calls `release` for each snapshot
  it stops reading. A source that cannot keep one rejects with
  `GridSourceError("snapshot-expired")`.
- **Stale answers** (old revisions, windows, or groups no longer shown) are
  dropped and their requests aborted through `signal`.
- **`locate`**, if the source has it, lets the focus follow its record to a
  new query. It echoes `revision` and `snapshot` and gives `address`
  (`null` if the record is absent) and `ancestors`, one address per group
  from the first level down. Each address gives `parent` and `offset`.
  A malformed answer leaves the focus in place and sets `model.status.error`.

In this HTTP source the server sends columns as JSON arrays. The request
determines which columns to decode. Named aggregates take their kinds
from the schema, and `states` carries their [several markers](#named-aggregates).

```ts
import { type GridSource, GridSourceError, type WindowColumn } from "herceg/grid/remote";

type Values = readonly (number | string | null)[];
const numbers = (values: Values) => Float64Array.from(values, (v) => (v === null ? Number.NaN : +v));
function labels(values: Values): WindowColumn {
  const dictionary = [...new Set(values.filter((v) => v !== null).map(String))];
  return { codes: Int32Array.from(values, (v) => (v === null ? -1 : dictionary.indexOf(String(v)))), dictionary };
}

const source: GridSource = {
  schema: {
    source: "requests",
    version: "3",
    fields: { id: "number", time: "time", service: "category", latency: "number" },
    key: "id",
    aggregates: [{ name: "colour", kind: "category" }],
  },
  async rows(request, signal) {
    const response = await fetch("/api/rows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
      signal,
    });
    const body = await response.json();
    if (!response.ok) throw new GridSourceError(body.code ?? "unavailable", body.message);
    const { kind, revision, snapshot, parent, offset, length, total, estimate, digits } = body;
    const fields = this.schema.fields;
    const columns: Record<string, WindowColumn> = Object.create(null);
    function read(name: string, category: boolean) {
      const values = body.columns[name];
      columns[name] = category ? labels(values) : numbers(values);
    }
    const base = { revision, snapshot, parent, offset, length, total, estimate, columns, digits };
    if (kind === "rows") {
      for (const name of request.fields) read(name, fields[name] === "category");
      return { ...base, kind };
    }
    const group = request.query.group;
    if (kind !== "groups" || !group)
      throw new GridSourceError("invalid-response", "Expected a rows or groups window");
    for (const level of group.by.slice(0, request.parent.length + 1)) {
      const name = typeof level === "string" ? level : level.field;
      read(name, fields[name] === "category");
    }
    for (const result of group.aggregate) {
      if (result.op !== undefined) read(result.as, false);
      else {
        const declared = this.schema.aggregates!.find((a) => a.name === result.aggregate)!;
        read(result.as ?? declared.name, declared.kind === "category");
      }
    }
    return {
      ...base, kind, states: body.states,
      rowCounts: numbers(body.rowCounts), childCounts: numbers(body.childCounts),
    };
  },
};
```

| Entry | Gives |
| --- | --- |
| `herceg/grid/memory` | `memorySource(table, { key: "id", latency: 20 })`: a source over a Herceg table that answers as a server would, pivots and [named aggregates](#named-aggregates) included, for tests, trials, and workers. |
| `herceg/grid/conformance` | Fixtures a server must answer alike (missing values, string order, times and calendar buckets, group sorts and bins, pagination within a snapshot, totals, pivots), and `checkGridSource(driver)` to run them. |

**Loading.** Rows not loaded are placeholders ("Loading…", `aria-busy`);
a window the source [refuses on its own](#windows-a-source-refuses) reads
"Not loaded". `model.status` says what is loading, what failed, and what
is cached.

<a id="while-a-new-sort-loads"></a>**While a new sort or filter loads** (a search is a filter), the rows drawn
before stay in their places, dimmed after a tenth of a second, until the
new query's first rows come. Another grouping, a pivot's new query, and
`refresh()` show placeholders at once, as rows not drawn before do when
they are scrolled to.

- **They are a picture of the last query, out of reach** (`inert`, and
  hidden from screen readers). Presses on them do nothing: no selection,
  no `rowClick`, no link or button in a cell. The model already holds the
  new query: `row(rowIndex)` gives placeholders, `keyAt` null, and
  `status.starting` is true until its first answer. Headers show the sort
  asked for, the grid is `aria-busy`, and only a sort is announced.
- **The length, the scrollbar, and the offset** stay as they were (as
  `rowCount` does) until a filter's rows show, and change with them: a view
  past its last row goes to its end. That takes a second request, as the
  first tells only how many there are. `status.total` is null until the
  source says, as `aria-rowcount` is unknown and the totals are loading:
  none gives the last query's count. A filter no row meets clears the grid.
- **The focus,** where it is in the rows, goes to its column's header, as
  on any new query; a filter's box beside the grid keeps it. Moved
  back into the rows by keys, it goes by the new query's places: the row
  it is on reads "Loading…" and cannot be selected yet. Ctrl+A, Escape,
  and selections a page makes work, and show once the rows come. A copy of
  selected rows says they are not loaded.
- **An edit** in a cell ends, its `change` and `blur` firing while the view
  still shows its record, as whenever its row goes
  ([Edits](#cells)).
- **Another sort or filter meanwhile** replaces the first, whose answer is
  dropped; the same rows stay, dimmed since the first, however many letters
  are typed. Going back to the query shown asks again too.
- **A query that fails** shows its rows as failed, under the notice below,
  and the old ones go. One never answered leaves them dimmed.
- **Groups' headers** stay while all are collapsed, unless columns are
  moved or resized meanwhile. With groups expanded, placeholders show at
  once: the grid is as long as its groups alone until they come and open
  again, so a view past that length goes toward the top.
- `.herceg-grid [data-outdated]` selects these rows, for a page to dim
  otherwise.

**Failures** show in a notice under the rows, in one sentence the grid
also announces, the source's message after the colon:

| Failure | Sentence | `messages` |
| --- | --- | --- |
| Rows (some or all) | "Some rows could not load: …" | `someRowsFailed(reason)` |
| Cells of a [remote pivot](#remote-pivots) (some or all) | "Some cells could not load: …" | `someCellsFailed(reason)` |
| The totals, and no rows | "The totals could not load: …" | `totalsFailed(reason)` |
| An expired snapshot | "The rows changed where they live." | `rowsChanged` |
| The query refused (`"invalid-query"`, `"unsupported-query"`, `"schema-changed"`) | "The source refused the query: …" | `queryRefused(reason)` |

Its button tries again (`model.retry()`), or past an expired snapshot
refreshes; a refused query has none. `status.error` is the failure the
notice says: the rows' while rows show failed. The notice (`.hg-status`)
holds its sentences in a `.hg-status-text` element, then the button, then
the grid's own note (a pivot's keys left out) in `.hg-status-note`, each
hidden while empty, for a page to style.

What failed for want of an answer (`"unavailable"`, which any other error a
source throws counts as) the grid also asks for again by itself: all of it
as the page comes back online (the window's `online` event), and a window
of rows each time they come back into view after leaving. It asks once
each time, so a server that is down is not asked over and over; rows in
view meanwhile wait for the button.

**Refresh.** `model.refresh()` reads the query again from a new snapshot,
and the view stays where it is. Until the new snapshot's windows come, the
list is as long as it was, and each expanded group (and each expanded in
it) keeps its place and length: its rows are asked for once a window of
its parent places it, where the view is. The row at the top stays at the
top: its record, by key, where the source's `locate` says it went, or a
window read for the view holds it; a group, by its key, where a window of
its list holds it; else the row now at its place. Scrolling to another
row, focusing a cell, or opening or closing a group before then leaves
the view where it is; another refresh first keeps the same row. A group
the new snapshot no longer has shows no rows, and the list shrinks by
them; it stays asked open, and opens again where a later snapshot has it.

| Model option | Default | Means |
| --- | --- | --- |
| `blockSize` | 128 | Rows per request. |
| `maxRequests` | 2, up to 4 in a fast scroll | Requests at a time. By default a third and fourth go out only while the grid scrolls faster than two bring rows, and only to a source that answers them as quickly as two. A number given is the most at any time. |
| `ahead` | `true` | Reads the next block before it comes into view, the way the grid last scrolled, in a remote pivot across too. While the grid scrolls, reads as many blocks ahead as it will pass before an answer comes, by its speed and the time answers have been taking, as far as the cache holds them; scrolling faster than that, the rows that will be in view by then. With `false`, blocks are asked for once they are in view or hold the focused row: for a source where each is a costly query. Exports read as they always do. [Changes](#reading-ahead) through `model.update({ ahead })`. |
| `cachedBlocks`, `cacheBytes` | 16, 8 MiB | Blocks kept besides those in view, collapsed groups' among them. |
| `settleDelay` | 50 ms | Wait while a scrollbar is dragged far (asking at least every 150 ms), and in a remote pivot while it scrolls sideways at all (until it rests). |
| `maxExpanded` | 256 | Groups expanded at once. |

<a id="reading-ahead"></a>**Reading ahead where it is cheap.** `model.update({ ahead })` changes
`ahead` while the grid shows: no block is asked for ahead from then on, or
they are again; blocks asked for already are kept, and `undefined`
restores the default. A listener of the model hears of a sort before its
rows are asked for, so a pivot can read ahead only while it is sorted by
its keys:

```ts
model.subscribe(() => {
  // A total orders the rows only once the source has worked out every one of them.
  model.update({ ahead: !model.query.pivot.sort?.some((key) => "total" in key) });
});
```

**Selections** are keys or conditions, never positions, in a
`RemoteSelectionStore` (`remoteSelectionStore(schema)`): clicks select by
key; Shift ranges need every row between loaded; Ctrl+A selects the
query's filter as a condition; a group header selects rows matching the
group. `selectionCondition(selection, key)` turns a selection into a filter
a server can run; `model.selectedCount` is null for conditions. The store
keeps a frozen copy of each selection it is given (keys once each,
exceptions winning over additions), and its listeners, and `select`, get
that copy.

**Groups** are asked for as they expand (`setExpanded(key, true)`); headers
read row counts and aggregates from the source (a column's `aggregate`
naming the query's `as`). A group collapsed keeps the rows it loaded, in
the cache with the other blocks out of view: expanded again in the same
snapshot, it shows them at once. There is no `expandAll`. `model.expandedKeys()`
lists the groups expanded, in the order they were (a group expanded again
last), as `isExpanded` answers: those not loaded yet, and those a
refresh's snapshot lacks, too. It reads no rows. `collapseAll()` and
another grouping clear it. A page that opens a second grid of the same
query expands the same keys there, in that order:

```ts
for (const key of model.expandedKeys()) large.setExpanded(key, true);
```

**Calendar buckets and bins.** An entry of `group.by` is a field's name, a
time field with a calendar `unit` (`"year"`, `"quarter"`, `"month"`,
`"week"`, `"day"`, `"hour"`, `"minute"`), or a number field with a `bin`
(`step`, and `origin`, 0 unless given). A group's key is its bucket's or
bin's start, a number, and the group sorts by it:

```ts
model.setQuery({
  timeZone: "America/New_York", // "UTC" unless given
  weekStart: "sun", // "mon" unless given
  group: {
    by: [{ field: "placed", unit: "month" }, { field: "amount", bin: { step: 25 } }],
    aggregate: [{ op: "sum", field: "amount", as: "sales" }],
  },
});
```

- **Buckets are the zone's clock's.** `timeZone` (an IANA zone or
  `"UTC"`; a server has no `"local"`) and `weekStart` are the query's, for
  every unit in it. A bucket holds every instant whose reading on that
  clock falls in the unit: the night clocks fall back, New York's repeated
  01:00 hour is one bucket of two hours, and the hour clocks skip has
  none. Its key is the first instant whose reading is the bucket's first
  or later (01:00 on a day whose midnight the zone skips). Instants that
  are missing or past the ends of dates are in the missing group.
- **Bins** hold `[start, start + step)`, their edges the numbers nearest
  `origin + i × step` worked in decimal digits, so 0.3 starts a bin 0.1
  wide. Missing values and both infinities are in the missing bin. A
  query whose step is too fine for a value it keeps is refused
  (`"unsupported-query"`).
- **Labels.** A bucket's header writes its key in the query's zone
  through the field's display (its `missing` text and mappings, as local
  grids' group keys do), in the column's `format`, else the display's,
  else its unit's: "Jan 2025", "Q1 2025", "Week of Jan 6, 2025" (its
  words [`messages.week`](#messages)), "Jan 6, 2025", or "Jan 6, 2025,
  13:00", Gregorian whatever the locale, without UTC offsets. A bin's reads `[0, 25)`, its edges in the same
  formats, by default with as many decimals as they have (in scientific
  notation past 20). A column of the grouped field writes the same label.
  Exports write the labels.
- **Selections.** A bucket's header selects rows by a condition naming the
  bucket, `["==", ["bucket", ["field", "placed"], "month", zone, weekStart],
  key]` (`col("placed").bucket("month", { timeZone })` builds the
  operand), and a bin's by its range; the missing groups' conditions say
  missing. A new `timeZone` or `weekStart` regroups: groups collapse and
  a group selected no longer stands for its rows.
- **Servers.** Compile `bucket` with the same truncation the keys come
  from: read the time on the zone's clock, truncate it to the unit, and
  take the first instant reading that or later; `next` is the next
  bucket's key by the same rule. A source may add `[key, next)` as an
  index hint only where the bucket is one span (not around a repeated or
  skipped hour). A parent key that starts no bucket or bin is refused
  (`"invalid-query"`), as the grid refuses an answer's. The conformance
  fixtures include the zone transitions above.

**Totals.** `totals: [{ op: "mean", field: "latency", as: "latency" }]`
(aggregates as the query's groups take them, [named ones](#named-aggregates) too)
gives a [totals row](#totals-row) whose values the source computes over
every row the query keeps, from the snapshot its windows come from:

```ts
const source: GridSource = {
  // ...
  async totals(request, signal) {
    // request: the query, revision, schemaVersion, snapshot, and aggregate list
    const body = await post("/api/totals", request, signal);
    return {
      revision: request.revision,
      snapshot: request.snapshot,
      columns: { n: Float64Array.of(body.n), latency: Float64Array.of(body.latency ?? NaN) },
    };
  },
};
createRemoteGridModel({ source, totals: [{ op: "count", as: "n" }, { op: "mean", field: "latency", as: "latency" }], columns });
```

- The grid asks once per snapshot and set of totals, once the first window
  names the snapshot; the row says "loading" (`aria-busy`) until the answer
  comes. Answers for a query or totals since replaced are dropped, and
  their requests aborted. `model.update({ totals })` asks again where the
  totals asked for changed; `totals: null` drops the row.
- A failure shows as windows' do (`model.status.totals` is `"failed"`, the
  notice says the totals could not load, and `retry()` asks again); it
  goes with the totals replaced or dropped. A snapshot the source says
  expired, for rows or totals, is the grid's error until `refresh()` (or
  the notice's Refresh), whatever fails after it.
- A source without `totals`, and an empty list, are refused when the model
  is given them; a total named as one of the query's group aggregates is
  one operation of one field. `TotalsRequest` and `TotalsAnswer` type a
  source's `totals`. `memorySource` answers totals, and the conformance
  fixtures check them.
- A sum with no finite contributors is missing (`NaN` in the answer's
  `Float64Array`), including over no rows. Counts remain 0. Missing totals
  use the field's missing text, or stay blank when none is set.

### Named aggregates

A source may compute aggregates no operation of one field gives: a
distinct count, a ratio, a weighted mean. Its schema declares them by
name, with a [display](#field-displays) that writes their results, and
queries ask for them as `{ aggregate: name }` (with `as` to name the
result otherwise) beside `{ op, field, as }`, in groups, totals, and
pivots alike. The source computes them over whatever rows are asked: a
group's, a pivot's cell, row, or column, every row's.

```ts
const source: GridSource = {
  schema: {
    source: "orders",
    version: "7",
    fields: { id: "number", placed: "time", region: "category", customer: "category", amount: "number" },
    key: "id",
    aggregates: [{ name: "customers", kind: "number", display: { label: "Customers" } }],
  },
  // rows, totals, pivot ...
};
model.setQuery({ group: { by: ["region"], aggregate: [{ aggregate: "customers" }] } });
```

- Declare `kind: "number"`, `"time"` (epoch milliseconds), or `"category"`
  (a label). Give a yes-or-no result as a category with labels such as
  `"yes"` and `"no"` and use the display's `mappings` to write them. Grid
  schemas have no boolean kind. Columns take the display's label as their
  title, falling back to the aggregate's `as` (its name unless given).
  For result values, missing text and several text, the model's `fields`
  rules for `as` override the declaration's `display` setting by setting.
  A pivot's own aggregate `format` takes precedence over both.
- Any named aggregate may give `{ several: true }` where the rows hold
  different values. `cellAt` reads state `"several"` and value `null`.
  The cell, accessible text, copy and text exports write the display's
  `several` text ("Several values" by default). Raw exports leave the cell
  empty. A missing result has state `"missing"` and uses the missing text.
  The built-in operations never accept a several marker.
- When sorting groups or pivot rows by a result, order the values in the
  requested direction. In either direction, put several values next,
  then missing results, then absent cells. Times outside the range of a
  JavaScript `Date` (±8.64 × 10¹⁵ milliseconds), including infinities,
  count as missing. Number results can still hold infinities.
- `memorySource(table, { aggregates })` calls each declaration's
  `reduce(rows, table)` with the rows' positions and the typed table.
  Return a value of the declared kind, `null` for missing (`NaN` also for
  numbers and times), or `{ several: true }`. Declarations accept only
  `name`, `kind`, `display` and `reduce`.
- The conformance fixtures ask for each of a source's named aggregates in
  place of their own, and check that every group, cell, and total gets a
  result of its kind, the same when asked again.

**Groups and totals on the wire.** Each aggregate's `as` names a column.
Numbers and times use a `Float64Array` with `NaN` for missing. Categories
use the same dictionary and codes as row fields, with `-1` for missing.
For an aggregate with several values, give its missing code and a marker
in `states` (`ColumnStates`), one entry per row and `null` elsewhere.
Omit `states` when no result needs a marker. A totals answer has one row.

```ts
// Three groups. The first has one colour, the second several, the third none.
const columns = {
  region: { codes: Int32Array.of(0, 1, 2), dictionary: ["N", "S", "E"] },
  colour: { codes: Int32Array.of(0, -1, -1), dictionary: ["red"] },
};
const states = { colour: [null, { several: true }, null] } as const;
```

[Pivot windows](#remote-pivots) put labels, markers and `null` directly in
each vector of results.

### Times, text order, equality, and infinities

Times a source answers are instants, but for those of the fields its
schema names as `naive: ["day"]`: [times without a zone](data.md#times-with-and-without-a-zone),
epoch milliseconds of their parts in UTC, which grids show and export as
written. `memorySource` names its table's.

By default a source orders labels as the grid does, by UTF-16 code units,
takes two labels as equal only when they are identical, and holds both
infinities, in order. A database often does otherwise, and its schema
says so:

| Schema | Default | Otherwise |
| --- | --- | --- |
| `textOrder` | `"utf16"` | `"source"`: an order of its own (a collation), total and the same in every window. |
| `textEquality` | `"identical"` | `"source"`: labels its equality finds equal are one label (a case-insensitive collation), and a group's key is unique under it. |
| `infinities` | `true` | `false`: it holds none; a value that is not finite reads as missing. |

A schema also declares the source's [named aggregates](#named-aggregates)
and how many keys across it answers at once
([`acrossBlockSize`](#blocks-of-keys-across)).

- The grid takes orders as the source gives them: rows, groups, and a
  pivot's keys across. It checks that a pivot's keys across are unique
  and the same in every window, and in UTF-16 order only where the source
  keeps the default.
- Conditions name keys as the source wrote them, so a group's selection
  (`==` on its key) selects what the source finds equal to it.
- A selection made elsewhere (by another grid, or the app) is a
  condition the grid reads on the records loaded. Where it compares
  labels the source compares its own way, the grid knows only what
  identical labels settle: they are equal, and neither less nor greater.
  A record it cannot settle shows as partly selected, as a row partly
  selected through lineage does: not highlighted, with a description
  saying the source decides. A click selects it by its key. A key given
  to a selection is compared as written: spell it as the source writes
  the record's key.
- Within a snapshot, a source writes each group's key one way: the grid
  matches expanded groups, the focus, and a pivot row's selection by the
  key as written. A key written otherwise in a new snapshot is another
  group, collapsed and not selected.
- The conformance fixtures check what the source declares, from reads a
  grid makes: rows sorted by a labels field, its groups with their counts,
  and a group's rows. Order must be total and consistent between windows,
  descending the reverse of ascending (ties by key both ways), missing
  last both ways; under the default, UTF-16 order. The groups are the runs
  of labels the source finds equal, in order, as many rows each, paged
  as the whole, each holding its run's rows (the missing group, last, the
  rows without a label). Under the default equality, a run is one label,
  its group's key; under its own, a group's key may be spelled its own
  way. A read the check needs and the source
  refuses fails the step, naming the read. Without infinities, values that
  are not finite read as missing. Steps that take another declaration for
  granted count as not applying.

### Exact digits

A double holds whole numbers exactly up to 2^53, and about 17 significant
digits in all. A source whose numbers hold more (a 64-bit key, a
`DECIMAL(38, 20)`) sends a value's exact digits beside its double, and the
grid writes the digits:

```ts
return {
  kind: "rows",
  // ...
  columns: { id: Float64Array.of(9007199254740992), amount: Float64Array.of(12345678901234567000) },
  digits: { id: ["9007199254740993"], amount: ["12345678901234567890.12345678901234567891"] },
};
```

With `format: { maximumFractionDigits: 20 }` on the amount, the row reads
"9,007,199,254,740,993" and "12,345,678,901,234,567,890.12345678901234567891";
a sum the source totals as `"18014398509481989"` reads
"18,014,398,509,481,989".

- **Where.** `digits` (`ColumnDigits`) maps a number column's field (or an
  aggregate's `as`) to a string or `null` for each value. Rows windows
  take it for their fields, groups windows for their aggregates and the
  number fields they group by (not bins, keyed by their starts), and
  totals answers for their totals. A [pivot window](#remote-pivots) gives
  `cellDigits` and `rowTotalsDigits` on each row, and `columnTotalsDigits`
  and `grandTotalDigits` beside its totals: a vector (`PivotDigits`)
  beside each vector of results. The columns stay `Float64Array`s, and the
  digits plain JSON beside them, so a source adds them where it has them
  and every reader of doubles reads on.
- **Rules.** Each value stands on its own: its digits are a plain decimal
  (an optional `-`, digits, and optionally `.` and digits, without
  exponent or grouping) whose nearest double is the value
  (`Number(digits) === value`, with `"0"` for `-0` too), or `null` where
  the source has none for it and the double stands. A column, a pivot's
  aggregate, or a row may have digits for some values and not for others.
  They are `null` beside a missing or several value, a label, and a time,
  and beside an infinity unless it stands for a decimal past the doubles.
  An answer breaking a rule is malformed (`"invalid-response"`), its
  message naming the value: `The pivot's result "sales" in row 0.cells[1]:
  digits "0.2" for 0.1, whose nearest double it is not; send the value's
  own, or null`.
- **What the grid cannot tell.** Without digits it shows the double, as it
  is, and does not know whether the source's number was another. A source
  gives digits wherever the original number matters, and decides alike each
  time it answers for a snapshot: the totals that a pivot's windows repeat
  must have the same digits, or none, in each.
- **Writing.** Cells, group rows' keys and aggregates, the totals row, and
  each place of a pivot write the digits through the column's format exactly
  (`Intl.NumberFormat` takes them as a decimal): Intl options, number
  patterns (`{ number: ",.2f" }`), and, without a format, the default (two
  decimals; three significant digits below 1). The forms that write a
  value in units, `si`, `binary`, and `duration`, write the double,
  "12.3 EB", so that a column reads in units whichever of its values have
  digits; `cellAt` and a raw export still give the digits. A
  [link](fields.md#links) writes the digits as the source gives them, in
  its text and its URL: give a linked number digits for every value, or
  link a label, for a column that reads alike. Mappings are decided on the
  double, as they compare values.
- **A number in every other way.** The column aligns as a number, takes
  totals, and sorts as the source sorts it; where the grid compares values
  itself (a selection's condition on the rows loaded) it compares the
  doubles. Copy writes the digits as cells do, and exports write them
  formatted as cells do or, with `values: "raw"`, as given.
- **Reading.** `model.rowDigits(row)(field)` gives a loaded row's (or a
  group header's) digits beside `rowValues`: the string, null where the
  source has none for this value, undefined where it sent none of the
  field. `cellAt` gives them as `digits`, a custom cell's context as
  `cell.readDigits(field)`, and a pivot's cells as `digits` too: a page
  acting on a row (a link, a filter by its id) takes the value from
  `cell.digits ?? cell.value`, the best the source gave: null and
  undefined both leave the double to stand. `state` says whether a value
  is missing.
- **Group keys** stay doubles: the grid opens, matches, and selects groups
  by them, and parent paths and conditions carry them. The header (and a
  column of the field) writes the key's digits. Two groups of one parent
  whose digits differ but share a double are refused
  (`"invalid-response"`, naming the field and both numbers), in one window
  or across windows, as any two groups keyed alike are; a pivot's rows or
  keys across keyed alike are refused naming their fields. **Identifiers
  past 2^53 belong in a category field**: labels are exact in keys, paths,
  selections, and conditions.
- **Local grids** hold doubles. A local column whose values need more
  digits than a double holds writes them through its field display's
  value mappings, or holds them as a category field.
- `memorySource` gives no digits; the conformance checks hold a source's
  digits to the rules above.

### Estimated lengths

A source that cannot count a query's rows cheaply answers `total: null`
with an `estimate`, about how many rows (or groups) the list has:

```ts
return { kind: "rows", /* ... */ total: null, estimate: 300_000, columns };
```

- The list is as long as the latest estimate, or as the rows read and a
  block more where those are more. A new estimate resizes it without
  moving the rows in view, and blocks are asked for where the view is:
  dragging the scrollbar to the middle asks for the middle.
- `model.status.total` stays null and `status.estimate` holds the
  estimate. The grid's `aria-rowcount` stays -1 (not known), and its
  accessible description says the estimate ("About 300,000 rows", the
  number in the grid's locale; `messages.estimate`). No notice shows it: a
  page that wants one reads `status`.
- The true length comes with a window that gives `total`: the last, or
  one asked past the end, which answers no rows and the total. Rows past
  it go with the estimate, and a view past the end comes to rest at the
  end. A window answered after it, asked before, keeps to it: one holding
  rows past the total is malformed, and a late estimate is ignored.
- An estimate is a whole number, 0 or more, and may change from window to
  window; beside a number `total` it is refused (`"invalid-response"`).
  Pivot windows always give their total.
- A jump asks for a window far from anything read. A source answers it
  by reading from the nearest place it holds (a cursor, a page of keys),
  or, past the distance it will read, refuses the window (below).

**A group's list** (its rows, or its groups below) is sized the same way.
It starts as long as its group's `childCounts`, which stays required and
true. A window of the list that answers `total: null` with an `estimate`
makes its length that estimate, until a window of it gives the total:

- The list is never shorter than the rows read (or located), and never
  longer than `childCounts`; read up to `childCounts`, that is its
  length. The group's row still counts its rows (`rowCounts`, "a
  (200,123)").
- A window's `total` must be `childCounts`, and a window may hold no rows
  past it; either is malformed (`"invalid-response"`), estimated or not.
  A `total: null` without an estimate leaves `childCounts` as the length.
- While any expanded group's list is estimated, `aria-rowcount` is -1,
  the list's rows have `aria-setsize` -1, and the description says the
  grid's rows ("About 101,025 rows", `messages.estimate` with `of:
  "rows"`), unless the query's own list is estimated, whose estimate it
  says. `model.exactRowCount` is null, and `model.estimatedRowCount`
  holds the grid's rows, as it does while the query's list is estimated
  (null while no list is).
- `refresh()` keeps an estimated group's length until windows of the new
  snapshot of its own answer, as it keeps other expanded groups' lengths.

A source that reads on from the rows it has read, and refuses a window
too far past them, keeps a large group's rows within reach this way, as
it keeps an ungrouped list's: each rows window of the group estimates no
further than a jump reaches, the list grows as the person reads, and the
scrollbar's end is always a row the source can serve.

```ts
// A group of 200,123 rows; windows past 100,000 rows beyond the last read are refused.
return {
  kind: "rows",
  /* ... */
  total: last ? 200_123 : null,
  ...(!last && { estimate: Math.min(200_123, readSoFar + 100_000) }),
  columns,
};
```

### Windows a source refuses

A source may refuse one window of a query it answers, rows too far past
what it has read, say, by rejecting with
`GridSourceError("window-refused", sentence)`:

```ts
throw new GridSourceError("window-refused", "Scroll down to rows past 2,000 to read them.");
```

- The window's rows read "Not loaded"; the rest of the list reads and
  scrolls on. The notice shows the source's sentence alone, without "Try
  again", and the grid announces it. `model.status.refused` holds the
  latest refusal among the rows the grid renders (in view, or the ten
  mounted on each side), and is null once none is: back among rows read,
  the notice goes.
- The grid does not ask again while the window's rows are rendered (in
  view, or among the ten rows mounted on each side). It asks again once
  they come back after leaving, and for a new query or `refresh()`;
  `retry()` leaves them. A source that refuses by distance serves the
  window once the rows before it are read, so its sentence can say to
  scroll down to them.
- Windows that failed otherwise keep their retry ("Try again" asks for
  them again), and the notice says both.

## Remote pivots

`createRemotePivotModel` and `createRemotePivotGrid`, from
`herceg/grid/remote`, show a pivot a source computes: a row per
combination of keys down (`by`), and for each key across (`across`) a
column per aggregate. The page holds the cells in view and some around
them, read in blocks of rows and of keys across; the source computes every
cell and total.

```ts
import { createRemotePivotGrid, createRemotePivotModel } from "herceg/grid/remote";

const model = createRemotePivotModel({
  source, // with pivot(request, signal)
  query: {
    timeZone: "America/New_York",
    filter: ["==", ["field", "status"], "paid"],
    pivot: {
      by: ["region"],
      across: { field: "placed", unit: "month" },
      aggregate: [{ op: "sum", field: "amount", as: "sales" }, { aggregate: "customers" }],
      totals: true,
    },
  },
  rowColumns: { region: { title: "Region" } },
  aggregates: { sales: { title: "Sales", format: { maximumFractionDigits: 0 } } },
});
createRemotePivotGrid(element, { model, ariaLabel: "Monthly sales by region" });
```

**The query** has `pivot` in place of `sort` and `group`:

| `pivot` | Default | Means |
| --- | --- | --- |
| `by` | | The keys down, one or more: fields, calendar buckets, or bins, as `group.by` takes them. |
| `across` | | The key across, of the same kinds. |
| `aggregate` | | Each cell's aggregates, as groups take them, [named ones](#named-aggregates) too. |
| `totals` | none | `true`, or `{ row, columns }`: a totals row (each column's totals), total columns (each row's), and with both the grand total. Totals cover every row and key across, those left out too. |
| `acrossOrder` | `"ascending"` | Or `"descending"`: the order of the keys across, missing last either way. |
| `maxKeys` | 64 | The keys across kept: the first in `acrossOrder`. Their cells load as they come into view, so a year of days is `maxKeys: 366` ([keys across](#in-the-grid)). |
| `sort` | the keys down | Use `{ field }` for a field of `by`, `{ across, aggregate }` for an aggregate under a key across (kept or not), or `{ total }` for a row's total of an aggregate. In either direction, values come first, followed by several, missing and absent. Break ties by the keys down, ascending, missing last. |

**Local and remote.** The same pivot, of a view in the page and of a
source:

```ts
// herceg/pivot and herceg/grid/pivot: a function over a view.
const traffic = pivotRows(rowView(requests), {
  rows: "region",
  pivot: "status",
  ops: { n: count(), latency: mean("latency") },
  totals: true,
});
createPivotGridModel({ data: traffic, rowColumn: { title: "Region" } });

// herceg/grid/remote: a query the source runs.
createRemotePivotModel({
  source,
  query: {
    pivot: {
      by: ["region"],
      across: "status",
      aggregate: [{ op: "count", as: "n" }, { op: "mean", field: "latency", as: "latency" }],
      totals: true,
    },
  },
  rowColumns: { region: { title: "Region" } },
});
```

Their words differ because they are different things. `pivotRows` is a
function over a view, written as Herceg's data functions are (`ops` of
`count()` and `mean(...)`). A remote pivot is part of the grid query, JSON
a server runs, in the words the rest of that query uses (`by` and
`aggregate` as in `group`), so a server compiles a pivot's levels and
aggregates as it compiles groups'. Totals are written alike.

| | Local pivot | Remote pivot |
| --- | --- | --- |
| Rows | A field's values | Combinations of one or more keys (fields, buckets, bins) |
| Keys across | Every value, within the pivot's limits | The first `maxKeys`, with a notice when keys are left out |
| Cells | All in the page | Read in blocks of rows and keys as they come into view |
| Aggregates | Any `herceg` aggregate, `only` too | `count`, `sum`, `mean`, `min`, `max`, and named ones |
| Labels and several values | Category aggregates and `only` | Named aggregates with a declared kind and display |
| [Records behind a result](#records-behind-a-result) | Always known | Where the query counts them: `{ op: "count", as }` |
| Column descriptions | `column.pivot` and `event.pivot` | The same |
| Row order | Values' first appearance; header clicks sort in the page | `pivot.sort`, which the source runs |
| Selecting a row | Its rows of the view | Its records, as a condition |
| New data | Follows the view's changes | A snapshot; `refresh()` reads again |

**The source** answers `pivot(request, signal)`. The request
(`PivotRequest`) is the query, `revision`, `schemaVersion`, `snapshot`
(null to start one, released as rows' snapshots are), and a window: rows
(`offset`, `limit`) by [a block of the keys across](#blocks-of-keys-across)
(`acrossOffset`, `acrossLimit`, `acrossKeys`). The answer (`PivotWindow`)
is plain JSON a server can send as it is. Two regions' sales across two
months:

```json
{
  "kind": "pivot", "revision": 1, "snapshot": "s1", "offset": 0, "length": 2, "total": 2,
  "across": [1735707600000, 1738386000000], "acrossCount": 2, "truncated": false,
  "acrossOffset": 0,
  "rows": [
    { "key": ["N"], "cells": [[40], null], "rowTotals": [40] },
    { "key": ["S"], "cells": [[12], [8]], "rowTotals": [20] }
  ],
  "columnTotals": [[52], [8]],
  "grandTotal": [60]
}
```

One with a result past 2^53 gives [its digits](#exact-digits) beside it
and `null` elsewhere, or leaves them out where a row has none:

```json
{ "key": ["N"], "cells": [[9007199254740992], [12]], "cellDigits": [["9007199254740993"], null],
  "rowTotals": [9007199254741004], "rowTotalsDigits": ["9007199254741005"] }
```

- `total` (the pivot's rows), `across` (every key kept, in their order),
  `acrossCount` (how many keys there are, where the source knows),
  `truncated`, and `grandTotal` are the same in every window of a snapshot.
- A row's `key` holds a value for each level of `by`, as group paths do (a
  bucket's or bin's start). Its `cells` hold, for each key across asked
  for, the query's aggregates in order, or `null` where no record has the
  combination. Within a vector (`PivotWindowValue[]`), numbers are JSON's
  (times as epoch ms), infinities are `{ "number": "+infinity" }` or
  `{ "number": "-infinity" }`, and `null` means missing. A named category
  gives its label as a string. A named aggregate of any kind may give
  `{ "several": true }`. The same rules hold for every total. A count
  without a field counts records, so it is 0 only in the grand total of a
  pivot without rows: a combination no record has is `null`, not `[0]`.
- A numeric key down or across has the identity of its double. Where two
  identifiers can round to the same double, send them as distinct category
  labels. That changes the field's kind for every query against the schema.
  Labels sort as text (`"10"` before `"9"` by default), filters compare them
  as text, and they take no number format. [Exact digits](#exact-digits)
  apply to a pivot's results only.
- `rowTotals` come with `totals.columns` and cover every key across.
  `columnTotals` (of each key asked for, over every row) come with
  `totals.row`, and `grandTotal` with both.
- Digits go where the results do: `cellDigits` and `columnTotalsDigits`
  have an entry for each key across asked for, a vector or `null`; `rowTotalsDigits`
  and `grandTotalDigits` are a vector or `null`; and a vector has a string
  or `null` for each aggregate. `null` for a vector says that none of its
  results has any, and it stands beside a `null` cell. Leave a property
  out where nothing it is beside has digits, and where the query did not
  ask for its totals; a list that is given has every entry.
- The grid checks each answer against its request and the snapshot's
  other windows (`"invalid-response"` where they disagree). Keys across
  must be unique, and in UTF-16 order unless the source
  [declares its own](#times-text-order-equality-and-infinities).

#### Blocks of keys across

A pivot's cells are read in blocks of its keys across, of a size the
source declares in its schema: `acrossBlockSize`, 64 by default. A server
that computes 64 columns a statement at most can so serve a pivot of 1,000
keys.

| In the request | |
| --- | --- |
| `acrossOffset` | The block's first place in `across`: a multiple of `acrossBlockSize`. |
| `acrossLimit` | The block's size, `acrossBlockSize`; the last block of a pivot may have fewer keys. |
| `acrossKeys` | The block's keys, as the snapshot's answers list them in `across`. `null` in the request that starts a snapshot, which always asks for the first block: the grid does not know the keys yet. |

The answer echoes `acrossOffset`. Its `cells` and `columnTotals` are those
of the block, and the rest is the whole pivot's: the second block of 100
days, asked with `"acrossOffset": 64, "acrossLimit": 64` and the last 36
days as `acrossKeys`, is answered with all 100 in `across`, 36 cells in
each row, and 36 `columnTotals`.

- Every answer lists every key kept, so the grid has all its columns from
  the first one. Someone has to keep that list: the server, under the
  snapshot's name, or the source object in the page, as [On a
  server](#on-a-server) shows.
- `acrossKeys` names the block's keys for a server that keeps no list: it
  can bind them to a statement as they come (and check them, by a digest of
  each block given out with the list, say).
- The same rows come with every block, in the same order: a window lists a
  row that has no cell in its block (`null` for each key), and rows that
  tie are ordered by their keys down. Two blocks are read apart and shown
  side by side, so the grid refuses one whose rows, or row totals, differ
  from another's.
- A sort by `{ across, aggregate }` names its key by value, which may be in
  another block than the one asked for, or left out.

#### In the grid

- **Keys across load as they are scrolled to.** The first answer lists
  every key kept, so all the columns, their headers, the scroll width, and
  the column count are there from the start, and a pin, a sort, or a
  hidden column can be of any key. Cells are read in
  [blocks](#blocks-of-keys-across) of rows by keys: those in view, and one
  block ahead the way the grid last scrolled, a block of keys once the view
  comes within its own width of it (none with [`ahead: false`](#remote-grids)). Scrolling sideways asks for nothing
  until it has rested for `settleDelay` (50 ms by default), since each
  block is another query of the whole question at the source: crossing 512
  keys, resting on every view, asks 8 times at 64 keys a block (16 where
  the view's rows lie in two blocks), and dragged straight across, once.
  Moving the focus does not wait. A new query asks for the first block,
  then for those in view.
- **A cell not read yet shows "…"**, named "Loading…" (`aria-busy`), in a
  row whose keys and totals show; one that could not load shows "Not
  loaded". An empty cell always means that no record has the combination.
  In code, `cellAt(row, column).state` is `"loading"`, `"failed"`, or
  `"refused"`, with `value` undefined, on the totals row
  (`totalsRow.cellAt`) too, whose totals of a key load with its cells.
- Columns are the fields down, then each key's aggregates (headed by the
  key as group headers write it: "Jan 2025"; with several aggregates
  shown, a heading of the key spans them), then the totals. The columns
  that the latest `setColumns` names keep its order among themselves, as
  the user has moved them since, whichever of their keys an answer has;
  the next `setColumns` replaces it. One can be restored before the first
  answer. See [layouts of pivot columns](#layouts-of-pivot-columns).
- **Until a new query's first answer**, the grid keeps the columns of the
  keys it has, if the query groups them alike and asks for the same
  aggregates in the same order (another sort, filter, `maxKeys`, or fields
  down). Otherwise it shows the fields down and the totals alone.
- `rowColumns` (by field) and `aggregates` (by `as`) take titles, widths,
  alignment, and [formats](#formats); `fields` displays write keys and
  values as in remote grids.
- **Keys left out.** Past `maxKeys`, a notice under the rows says so:
  "Showing 64 of 365 day keys." (with the source's `acrossCount`), or
  "Showing the first 64 day keys.", adding "Totals include all days." with
  total columns. `model.notice` holds it and `model.status.truncated` says
  whether keys were left out.
- **The column bound.** A query whose `maxKeys` times its aggregates
  passes `limits.generatedColumns` (1,024 by default, as the local
  pivot's) is refused when the model is made or the query set, before
  anything is asked. An aggregate that is not shown counts as the others:
  1,024 keys of a sum and a hidden count need `limits: { generatedColumns:
  2048 }`. A column costs the page under 1 KB, whatever its rows.
- **The cache** (`cachedBlocks` and `cacheBytes`, as [remote
  grids'](#remote-grids)) counts blocks of rows by keys, and 8 bytes for
  each aggregate of each cell and row total of one, shown or not: a count
  of records takes as much as a sum, 64 KB of a block of 128 rows by 64
  keys. Labels and exact digits add their own, and the rows' keys count
  once, however many blocks of those rows are kept. The totals of the keys
  across and the grand total are the whole pivot's: the grid keeps them
  once read, beside the cache.
- **Sorting.** Clicking a header sorts by its column (a field down, a
  key's aggregate, or a total; Shift adds a key) and asks the source
  again; `aria-sort` marks the column. A sort on a key left out or a
  hidden column stays in the query. `model.sort` names columns by id, and
  `model.columnTitle(model.sort[0].field)` gives the title to show a
  person ("Feb 2025", or "Feb 2025, Orders"), before the first answer and
  for a key `maxKeys` leaves out too. An id it does not know comes back
  as it is.
- **Selecting.** A loaded row selects its records as a condition, the
  query's filter and the row's keys (`["and", filter, ["==", ["field",
  "region"], "N"]]`), so a chart restricted to the selection shows them.
  Rows select one at a time: ranges are refused, as are rows still
  loading. Ctrl+A selects every record the filter keeps. `selectedCount`
  is null, as for conditions.
- **Copy** writes the focused cell. With rows selected it copies nothing
  and says why: a row stands for records the pivot shows only as
  aggregates.
- Loading and failures show as remote grids' do (placeholders, a notice,
  `retry()`, `refresh()`), and `dispose()` releases the snapshot.
- There is no `columns` option (columns are generated), and no `cells`,
  `encode`, or `scales`.

#### On a server

In SQL, a pivot is one statement for the keys across, once a snapshot, and
for each window one for its rows and one for their cells, all on one
snapshot (a transaction, or a result stored under the snapshot's name).
With `totals`, two more:

```sql
-- The keys across: the first maxKeys in acrossOrder, missing last, and how many there are.
SELECT status, count(*) OVER () AS across_count
FROM (SELECT DISTINCT status FROM requests WHERE (<filter>)) AS keys
ORDER BY status NULLS LAST LIMIT <maxKeys>;

-- A window's rows, in the sort's order, with their totals over every key across.
SELECT region, count(*) AS n, avg(latency) AS latency, count(*) OVER () AS total
FROM requests WHERE (<filter>)
GROUP BY region ORDER BY region NULLS LAST LIMIT <limit> OFFSET <offset>;

-- Their cells under the block's keys. Skipped where there are no rows or no keys.
SELECT region, status, count(*) AS n, avg(latency) AS latency
FROM requests
WHERE (<filter>) AND (<region is one of those rows' keys>) AND (<status is one of the block's>)
GROUP BY region, status;

-- The block's column totals: over every row, by the key across alone. Skipped where there are no keys.
SELECT status, count(*) AS n, avg(latency) AS latency
FROM requests WHERE (<filter>) AND (<status is one of the block's>)
GROUP BY status;

-- The grand total: over every row and every key, those past maxKeys too.
SELECT count(*) AS n, avg(latency) AS latency FROM requests WHERE (<filter>);
```

- **The list of keys** is the first statement's: `across`, `acrossCount`
  (its `across_count`, which counts a missing key; 0 where no row comes
  back), and `truncated` (`acrossCount` is more than the keys listed). Its
  limit is the query's `maxKeys`, not the block's size.
- **The block's keys** are the request's `acrossKeys`, or the first
  `acrossLimit` of the list in the request that starts a snapshot.
- **One of a list of keys**, down or across, is `status IN ('a', 'b')`;
  with the missing key too, `status IN ('a', 'b') OR status IS NULL`; and
  for the missing key alone, `status IS NULL`. The parentheses around each
  condition keep an `OR` inside it.
- **Empty lists.** No list is written `IN ()`, which is an error in most
  engines. Where the filter keeps nothing there are no keys and no rows:
  `across`, `rows`, and `columnTotals` are `[]`, and `total` is 0. A window
  past the last row, as after a refresh that finds fewer, has keys but no
  rows: `rows` is `[]`, and the column totals are still those of the
  block's keys. The grand total is asked for in both.
- **Who keeps the list.** A server that keeps nothing between requests
  runs the first statement only for the request that starts a snapshot,
  and answers the others without the list. The source object in the page
  then keeps `across`, `acrossCount`, and `truncated` of that first answer
  by its `snapshot`, puts them into every later answer of the snapshot,
  and drops them in `release(snapshot)`. An export opens a snapshot of its
  own where the grid has none yet, so there can be more than one at a time.
- **The cells** go into their row's `cells` at their key's place in the
  block, with `null` where the row has none under a key; a column total
  goes to its key's place in `columnTotals`.
- **The rows** are the same for every block across, and so is their
  statement; a sort by a cell or a total makes it the dearest. A server
  that keeps the rows' keys under the snapshot, by `offset` and `limit`,
  orders them once. Rows past the last give no `total`: count them
  apart there.

Aggregates read finite values only, where SQL's skip only nulls, so a
column holding infinities leaves them out of its aggregates. A collation
orders text its own way: declare `textOrder: "source"` unless it orders
text by UTF-16 code units. The conformance fixtures check a server's
answers against these rules.

### Reading pivot columns

Both pivot models expose every generated column in `model.columns`,
including hidden columns. The `pivot` property of a `PivotGridColumn` and
the `pivot` property on a pivot's `cellClick`, `rowClick` and manual
`sortRequest` events share one type, `PivotColumnDescription`. Both grid
entry points export it.

| `part` | Other properties |
| --- | --- |
| `"down"` | `field`, the grouping field down |
| `"cell"` | `aggregate`, the aggregate's `as`, and `across` with the raw key `value` (a number, string or `null`) and the displayed `label` |
| `"total"` | `aggregate`, the `as` of the row total |

Treat column ids as opaque strings. Compare and store them. A generated
column's `field` equals its `id` for grid layout and sorting. To find the
source field of a column down, read `column.pivot.field`.

A numeric index into `cellAt` counts shown columns only. Use the id to read
a hidden column. Every key's columns are in `model.columns` from the first
answer, whether or not their cells are read: `cellAt(row, id).state` says.
A hidden aggregate is read with its key's others, and a hidden key's cells
are not asked for on its account.

To sort by the clicked column, pass its id to the model. The model
translates the id into the corresponding sort key, including keys across
that are infinities.

```ts
grid.on("cellClick", ({ column }) => model.setSort([{ field: column }]));
```

When building a separate portable query from a cell's description,
use `encodeGroupPath([pivot.across.value])[0]!` from `herceg/grid/remote`
for the sort's `across` key. Serializing `Infinity` or `-Infinity` directly
would turn it into the missing key `null`.

### Layouts of pivot columns

Generated columns come and go with their keys. Local and remote pivots keep
their layout by id:

- **A layout given** (`setColumns`: order, widths, pins, hidden columns) is
  never forgotten. A column it names that is not generated yet takes its
  place, width, and pin once its key comes. The columns named keep their
  order among themselves, as the user has moved them since. Only the
  latest layout counts: the next one replaces its order and its names.
- **Changes the user makes without one** (a width, a pin, a column hidden
  or moved) also come back with their columns, but only for a while. The
  grid remembers at least the last 64 columns that went, changed or not,
  and forgets the oldest first. A moved column goes back after the column
  it followed, so its place is lost once that one is unknown too.
- **To hold them for good,** give the grid its own columns after such a
  change: `model.setColumns(model.columns)`, or a saved copy
  [as in any grid](#columns). That names the columns there are now, in
  place of those named before: do it while every key that matters is
  there.
- **Columns nobody has ordered** follow the query: when it lists its
  aggregates or its keys in another order, so do they. Once the user or a
  layout has ordered them, a new aggregate's column goes beside those of
  its key, and a new key before the key, or the totals, that comes after
  it.

### Records behind a result

`cellAt(row, column).records` says how many records a result is of, so that
a click can open one record or list several:

```ts
grid.on("cellClick", ({ rowIndex, column, pivot }) => {
  if (rowIndex < 0 || pivot?.part !== "cell") return;
  const { records } = model.cellAt(rowIndex, column);
  if (!records) return; // absent, still loading, or failed
  if (records === 1) openRecord(rowIndex, pivot);
  else openRecords(rowIndex, pivot);
});
```

| Cell | `records` |
| --- | --- |
| A key's result, whatever it holds: a value, missing, or several | The records of its combination |
| A combination no record has (`"absent"`) | 0 |
| A total column's | The row's records |
| The totals row's (`totalsRow.cellAt`) | The key's; every record in the total columns |
| A field down's; a row or cell loading, failed, or refused | `undefined` |

- They are the same whichever aggregate the column shows. "Several values"
  says that the values differ; `records` says how many records there are.
  Two records of one value read as that value, with `records: 2`.
- A local pivot always knows them. A remote one reads them from the first
  count without a field in its query (`{ op: "count", as: "records" }`,
  under any name), shown or not, and without one gives `undefined` but
  for absent combinations. A count of a field counts its finite values
  instead, so it never stands in: 1 amount may be of five records.
- They are as of what the grid shows: a pivot that stopped at a limit and
  a remote snapshot say what they counted then.

### Aggregates asked for and not shown

`hidden` in either model's `aggregates` asks for an aggregate without
showing it, such as a count that is there for `records` alone:

```ts
const model = createRemotePivotModel({
  source,
  query: {
    pivot: {
      by: ["region"],
      across: "side",
      aggregate: [
        { op: "sum", field: "amount", as: "sales" },
        { op: "count", as: "records" },
      ],
      totals: true,
    },
  },
  aggregates: { records: { hidden: true } },
});
```

- **The grid is that of the aggregates shown.** With one shown, the header
  is one row of the keys ("East", "West", "Total"); the hidden one's
  columns, those of totals and of keys that arrive later too, are in
  neither the headings nor the column menu. A column the user hides stays
  in the menu, to be brought back.
- **It is asked for as any other.** The source finds it in the query's
  `aggregate` and answers it in each vector. `hidden` is the grid's: a
  query does not take it.
- **Its columns are in `model.columns`**, named with their key ("East,
  records"), and read by id: `cellAt(row, id)`. `exportGrid` writes one
  named in `columns`, and leaves them out otherwise.
- **A layout by id wins.** `setColumnVisible(id, true)`, or a `setColumns`
  that names the column without `hidden`, shows it under its full name,
  and in the menu while it shows.

## Export and copy

`exportGrid(model, options)` writes what a grid shows as CSV or TSV, a
UTF-8 `Blob`: local, grouped, pivot, and remote models, remote pivots
too, mounted or not. Exports are the application's to start: no grid has
a control of its own that starts one, so a page offers them where it
chooses (a button, a menu) and decides what a user may download.

```ts
import { exportGrid } from "herceg/grid";

const blob = await exportGrid(model); // the rows shown, their text, titles as the header
const link = Object.assign(document.createElement("a"), {
  href: URL.createObjectURL(blob),
  download: "requests.csv",
});
link.click();
URL.revokeObjectURL(link.href);

await exportGrid(model, { values: "raw", headers: "ids", bom: true });
await exportGrid(model, { format: "tsv", rows: "selected", columns: ["service", "latency"] });
```

| Option | Default | Means |
| --- | --- | --- |
| `format` | `"csv"` | Or `"tsv"`. |
| `values` | `"text"` | The text cells show (formats, mappings, missing text, a link's text). `"raw"`: each value by its kind, numbers as JavaScript writes them (a remote source's [digits](#exact-digits) as given), times in ISO 8601, instants in UTC with a `Z` and times without a zone without one, categories' labels, missing values empty; a count is a number, in a time column too. |
| `rows` | `"shown"` | Every row the grid lists, in order: group rows as written and the rows of expanded groups. `"records"`: the view's rows without group rows, those of collapsed groups too. `"selected"`: the selected records, in the view's order. Pivot and remote grids export `"shown"`. |
| `columns` | `"shown"` | The shown columns in their order, without columns that have no text; or column ids, hidden columns too. |
| `headers` | `true` | `true` or `"titles"`: titles after their [headings](#headings) ("Latency, p99"); `"ids"`; `false` for none. |
| `totals` | where the grid shows a [totals row](#totals-row) and `rows` is `"shown"` | The totals row, last; never with `"selected"`. |
| `escapeFormulas` | `true` | Text a spreadsheet would run is written after a `'` (below). |
| `bom` | `false` | A byte order mark first, which Excel needs to read UTF-8. |
| `signal`, `onProgress` | | Stops the export, which rejects with the signal's reason; hears the rows written after each chunk, and of how many (null while unknown). |

- **One state of the rows.** An export writes the rows, columns, formats,
  and totals as they were when it started, in chunks of about 8 ms that
  yield to the page. It fails with a `GridExportError` (`code:
  "view-changed"`) where what it writes changed meanwhile: values written
  in place, the table reset or rows dropped, the view's query, the groups,
  a pivot's rows, or the data a [sparkline](#sparklines) column summarizes.
  Appends leave an export of records (`"records"`, `"selected"`, and an
  ungrouped grid's `"shown"`) going, without the rows appended. Export
  again after such a change. Inside a transaction that has written to the
  grid's table an export is refused, as its groups and totals follow the
  rows only once the transaction ends.
- **Remote grids** read the rows they list from the source, block by
  block, two requests at a time: group rows and the rows of the groups
  expanded when the export started, from the snapshot the grid's rows come
  from, which the export keeps through a new query until it ends. A
  snapshot the source no longer has fails it (`code: "snapshot-expired"`);
  a grid that has no rows yet starts one of its own.
- **Remote pivots** export the whole pivot the same way: every row and
  key, not only those loaded, under the columns the snapshot's keys across
  make (hidden ones left out unless named), and its totals row once, last.
  It asks for each block of rows by each [block of
  keys](#blocks-of-keys-across) the columns written are of: 10,000 rows by
  512 keys are 632 requests, two at a time, at 128 rows by 64 keys.
- **Formulas.** Text starting with a tab or a line break, or with `=`,
  `+`, `-`, or `@` (or their full-width forms) after any controls and
  spaces an importer drops or trims, is written after a `'`, so a
  spreadsheet opening the file shows it rather than running it, unless the
  text is wholly a number as the grid's locale writes one ("-1,204",
  "+3.5%", "-%12,5", "1.2e-7"). Raw numbers and times are never escaped;
  `escapeFormulas: false` writes text as it is, for files no spreadsheet
  opens.
- CSV is RFC 4180: CRLF between rows; fields with a separator, quote, or
  line break in quotes, their quotes doubled. TSV quotes the same way.

**Copy.** Ctrl+C (Cmd+C) in a grid holding the focus copies the selected
rows (the shown columns' text, as TSV, without a header), or with no rows
selected the focused cell's text (a header's title), as spreadsheets paste
it, with formulas escaped as exports escape them. It writes the clipboard
in the `copy` event, so the page asks no permission, and the grid says
what it copied ("Copied 3 rows") or why it copied nothing. Text selected
on the page, and the controls of control and composite cells, copy as the
browser copies them.

```ts
createGrid(element, { model, ariaLabel: "Requests", copy: { maxCells: 20_000 } });
grid.update({ copy: false }); // leaves Ctrl+C to the page
```

- Past its limits, `maxCells` (100,000 by default) and `maxBytes` (10 MiB
  of UTF-8), copy writes nothing and says "Too many cells to copy; export
  the grid instead": it runs in the key's event, all at once (see
  [Limits](#limits)).
- A remote grid copies a selection of keys whose rows are all loaded; a
  selection of every row matching a condition, or with rows it has not
  loaded, copies nothing and says why.
- A pivot, local or remote, copies cells, not selected rows: they stand
  for records it shows only as aggregates. Cells loading, failed, or
  without text copy nothing.
- `copy: { escapeFormulas: false }` copies text as it is.

## Accessibility

`ariaLabel` names a grid. Set `ariaDescription` to explain its contents,
for example `createGrid(element, { model, ariaLabel: "Orders",
ariaDescription: "Showing the latest 100 orders." })`. Local, pivot, and
remote grids and their React, Vue (`aria-description`), and Svelte
components all take it. The grid references visually hidden description
text inside its root with `aria-describedby`, alongside its keyboard
help. Updating the option changes the text; an empty string or
`undefined` removes the description and its reference. Destroying the
grid removes both.

- A grid is one tab stop (`role="grid"`; `role="treegrid"` when grouped).
  Arrows, Page Up/Down, Home/End, and Ctrl+Home/End move the focus,
  scrolling the cell into view.
- Space toggles the focused row's selection, Shift+arrows extend it,
  Ctrl+A (Cmd+A) selects every row, Escape clears; Enter or Space on a
  header sorts by it.
- Ctrl+C (Cmd+C) copies the selected rows or the focused cell
  ([Copy](#export-and-copy)); the grid's instructions say so, and it
  announces what it copied or why it copied nothing.
- In grouped grids, a row's first cell stands for the row: Right expands,
  Left collapses or goes to the parent group; Enter on any header cell
  toggles it.
- Sorting, selecting, and column changes are announced. Rows say their
  index and selection; grouped rows their level and place.
- Linked cells' anchors and control cells' controls take the cell's
  focus; a composite cell's controls are entered with Enter or F2 and left
  with Escape ([Cells](#cells)). A cell holding the focus in its content
  is outlined as a focused cell is.
- Kinds' drawing is hidden from screen readers: bars, chips, and symbols
  read as their text.
- Headings are column headers in header rows of their own, spanning their
  columns (`aria-colspan`); columns' own headers are named with them. The
  totals row is a row of its own rowgroup after the rows, counted in the
  grid's rows and numbered after the last (while a remote grid's count is
  unknown, it has no number). Its cells without a total are named by
  their columns' `noTotalName` ([Totals row](#totals-row)).
- Forced-colors mode uses system colors; cells drop their looks, and
  chips their fills, their text the row's.

## Messages

A grid writes some words itself: its keyboard instructions, notices and
their buttons, announcements, placeholders of rows loading, the column
menu, and controls' accessible names. `messages` gives them in the
application's voice or language. Every grid model takes it, local,
pivot, remote, and remote pivot, and the DOM grids and the React, Vue,
and Svelte components say what their model's say. Charts take theirs as
[texts with places](messages.md). One type,
`GridMessages` (from `herceg/grid`, `herceg/grid/pivot`, or
`herceg/grid/remote`), lists them all, each optional: a word left out
reads as its English default.

```ts
import { createRemoteGridModel, type GridMessages } from "herceg/grid/remote";

const number = new Intl.NumberFormat("de-DE");
const german: GridMessages = {
  total: "Summe",
  loading: "Wird geladen …",
  notLoaded: "Nicht geladen",
  tryAgain: "Erneut versuchen",
  refresh: "Aktualisieren",
  someRowsFailed: (reason) => `Einige Zeilen konnten nicht geladen werden: ${reason}`,
  estimate: ({ count, of }) => `Etwa ${number.format(count)} ${of === "rows" ? "Zeilen" : "Gruppen"}`,
  selected: (count) =>
    count === null ? "Passende Zeilen ausgewählt" : count === 1 ? "1 Zeile ausgewählt" : `${number.format(count)} Zeilen ausgewählt`,
  sorted: (keys) =>
    keys.length === 0
      ? "Nicht sortiert"
      : `Sortiert nach ${keys.map(({ column, order }) => `${column}, ${order === "ascending" ? "aufsteigend" : "absteigend"}`).join(", dann ")}`,
};
const model = createRemoteGridModel({ source, columns, locale: "de-DE", messages: german });
model.update({ messages: { ...german, total: "Gesamt" } }); // replaces them whole; undefined restores English
```

- **Templates** are functions of their parts, numbers as numbers, so a
  translation orders them and chooses its plurals: `copiedRows(count)`,
  `columnPlace({ column, index, count })`, `someRowsFailed(reason)`,
  `showingKeys({ shown, count, unit })`, `instructions({ kind, grouped,
  copy })`.
- **What they cover**: every grid (`instructions`, `total`, `missing`,
  `several`, `select`, `groupSelection`, `groupExpanded`, `groupCollapsed`, `sorted`,
  `selected`); the column menu and what changing columns announces
  (`columnMenu`, `moveLeft` to `hideColumn`, `columns`, `shortcut`,
  `tooNarrowToPin`, `columnPinned`, `columnShown`, `columnPlace`,
  `columnWidth`); copy (`copiedRows` to `copyUnloaded`); sparkline cells'
  names (`sparkline`, `noValues`, `noValuesInRange`, `interpolated`); a
  local pivot's notice (`notUpdating`); remote grids and pivots (`week`,
  and `loading` to `totalsIncludeAll`). Each key's English default is in its
  documentation.
- A field display's `label`, `missing`, and `several`, and the model's
  `totalsLabel`, still name what they name; `missing`, `several`, and
  `total` are the grid's words where those give none. A source's
  sentences are shown as the source writes them: a refused window's
  alone, others inside `someRowsFailed`, `someCellsFailed`,
  `totalsFailed`, and `queryRefused`, each the notice's sentence and the announcement alike.
  Errors thrown for a program's mistakes stay English.

## In React, Vue, and Svelte

`<Grid>` from `@herceg/react/grid`, `@herceg/vue/grid`, or
`@herceg/svelte/grid` shows a model the application makes and owns; data,
scrolling, focus, selection, sorting, and column layout go through the
model, never through the framework.

```tsx
import { rowView } from "herceg";
import { createGridModel } from "herceg/grid";
import { Grid } from "@herceg/react/grid";

function Requests({ data }: { data: typeof requests }) {
  const model = useMemo(
    () => createGridModel({ data: rowView(data), columns: [{ field: "time" }, { field: "latency" }] }),
    [data],
  );
  return <Grid model={model} ariaLabel="Requests" style={{ height: 400 }} />;
}
```

All three grid components forward [manual sorting](#sorting-and-selecting)
for local, remote, and pivot models: React takes
`onSortRequest={(event) => model.setSort(event.sort)}`, Vue emits
`sortRequest` (`@sort-request="accept"`), and Svelte takes
`onsortrequest={(event) => model.setSort(event.sort)}`. Set
`sortMode: "manual"` when making the model. Acknowledging through the
model updates the mounted grid; grouped remote proposals use `setQuery`
with both sorts as above.

A new `model` makes a new grid; `ariaLabel`, `theme`, `headerHeight`,
`copy`, and `cells` change in place. `onSortRequest`, `onSelect`, `onRowClick`,
`onCellClick`, and `onRender` hear the grid's [events](#events), the
latest handler each time; `onSelect`'s selection is typed by the model
(a local or pivot model's rows, a remote model's keys or condition). `exportGrid(model)` exports it as any grid's. The `ref` is
the grid (`grid.current.model` keeps the model's type). A model no one
keeps stops following its view, so one made with `useMemo` needs no
cleanup. Cell kinds, links, headings, and a totals row come with the
model's columns and options (`useMemo(() => rowTotals(view, { ops }), [view])`).

**React cells.** `cells` draws columns' cells with React, by column id: a
render function of the cell (`GridCellContext`: its `text`, `value`,
`look`, `row`, `selected`, and `read` of the fields it names), or `{
render, fields, interaction }` as [custom renderers](#cells) take them.

```tsx
<Grid
  model={model}
  ariaLabel="Services"
  cells={{
    status: (cell) => <StatusBadge status={cell.value} />,
    open: {
      fields: ["service"],
      interaction: "control",
      render: (cell) => (
        <button type="button" onClick={() => openService(cell.read("service"))}>Open</button>
      ),
    },
  }}
/>
```

Cells render in the component's tree, keeping its providers and context.
A cell's state is its row's: a cell element showing another row mounts its
component again. Each cell is in a boundary of its own: one that throws
or suspends draws its text (an error is reported once, `reportError`)
while the rest of the grid draws. Data changes and scrolling still bypass
React for built-in cells; React renders only the custom cells that
changed, committed in the grid's frame before it paints, so no frame
shows a row's text under another row's content. See
[React, Vue, and Svelte](frameworks.md#grids) for when cells commit and
what they cost.

**In Vue**, the same props are written as a template's (`aria-label`,
`:header-height`), events as `@sort-request` (`sortRequest`), `@select`, `@row-click`,
`@cell-click`, and `@render`,
and a template ref's `grid` is the grid. Keep the model in a plain
`const`, `shallowRef`, or `markRaw`: deep proxies (`ref()`, `reactive()`)
cannot reach its private fields (the grid itself takes a proxy's
original). A column's cells are a render function in `cells`, or a scoped
slot:

```vue
<script setup lang="ts">
import { Grid } from "@herceg/vue/grid";

const model = createGridModel({ data: rowView(services), columns });
</script>

<template>
  <Grid :model="model" aria-label="Services" style="height: 400px"
    :cells="{ open: { fields: ['service'], interaction: 'control' } }">
    <template #cell-status="{ cell }"><StatusBadge :status="cell.value" /></template>
    <template #cell-open="{ cell }">
      <button type="button" @click="openService(cell.read('service'))">Open</button>
    </template>
  </Grid>
</template>
```

Cells render in the component's tree (`provide` and `inject` reach them),
through teleports into their elements, and commit in the microtask after
the grid's frame, before it paints. A slot for no column, or a column
drawn by both a slot and a render function, is an error naming them.

**In Svelte**, events are `onsortrequest`, `onselect`, `onrowclick`,
`oncellclick`, and `onrender`,
and `bind:grid` is the grid. A column's cells are a snippet:

```svelte
<script lang="ts">
  import { Grid } from "@herceg/svelte/grid";
  import type { GridCellContext, GridModel } from "herceg/grid";

  // The model's schema, for the snippets' parameters.
  type Services = { service: "category"; status: "category"; latency: "number" };
  const model: GridModel<Services> = createGridModel({ data: rowView(services), columns });
</script>

{#snippet status(cell: GridCellContext<Services>)}<StatusBadge status={cell.value} />{/snippet}
{#snippet open(cell: GridCellContext<Services>)}
  <button type="button" onclick={() => openService(cell.read("service"))}>Open</button>
{/snippet}

<Grid {model} ariaLabel="Services" style="height: 400px"
  cells={{ status, open: { fields: ["service"], interaction: "control", render: open } }} />
```

Each cell is mounted into its element with the component's contexts
(`getContext` reaches them) and committed in the grid's frame before it
paints (`flushSync`).

`<RemoteGrid>` (`/grid/remote`) shows a [remote grid](#remote-grids)'s
model and takes `cells` too, asking the source for the fields they read;
`<PivotGrid>` (`/grid/pivot`) shows a [pivot](#pivots)'s, without
cells.

## Limits

- Rows have one height (`rowHeight`, 28 pixels by default); columns have
  explicit widths. Rows taller together than 8 million pixels scroll
  scaled (a pixel scrolled moves more than one).
- Not available: sizing columns to content, moving columns by touch (the
  menu moves them), sorting or moving columns by their headings, editing,
  pasting, copying ranges of cells, Excel files, custom renderers in
  pivot grids and on the totals row, and a totals row at the top.
  Remote grids export only the rows they show (`rows: "shown"`), and copy
  only rows loaded. React, Vue, and Svelte have no component for remote
  pivots yet: mount `createRemotePivotGrid` from the component's own
  lifecycle.
- Exports and copies write text and values, not looks, links' targets, or
  what custom renderers draw (a column's `text` is what they know of it).
  An export holds its whole output in its `Blob`. A million rows of 20
  columns export in ~3.7 s as text (~1.7 s raw), in tasks of at most
  ~9 ms; AG Grid Community's CSV export takes ~5.3 s (~3.0 s) in one
  task, and its renderer's peak memory is 6 to 18 times Herceg's (see the
  [comparison](../comparison.md#export-and-copy)).
- Copy runs in the key's event, all at once: 5,000 rows of 20 columns
  (100,000 cells, the default limit) take ~17 ms, and 100,000 rows ~350 ms
  with the limits raised.
- A totals row follows appends in O(batch), and rolling windows' drops and
  rows changed in place by taking the rows away as they were (from values it
  keeps, 8 bytes a row per field, and a byte a row for a filtered view);
  other changes compute it again from the rows, O(rows): ~10 ms over a
  million. A minimum or maximum leaving a rolling window is found
  again from the rows, so a window of rising values costs O(window) per
  append for its minimum (see [Totals](data.md#totals)).
- A sparkline column over a million data rows mounts in ~19–20 ms, a
  median ~5–9 ms after TanStack Table with the same sparklines in custom
  cells (most of it indexing the rows by key), and shows ten appends a
  second ~2–3 ms after it (see the
  [comparison](../comparison.md#sparklines)). Appends to a
  view, and drops (rolling windows), build the index again, O(rows) with
  a larger factor. A window moved to a display of another pixel ratio
  draws sparklines to it in the grid's next frame (`render()`), as
  charts do.
- A grid notices it was moved into or out of another grid's cell as it
  next draws; a move that changes neither its size nor its visibility
  takes effect at `render()`.
- Only mounted rows are in the DOM, so text selection, the browser's find,
  and screen readers reach only those. Grids have not been tried with
  screen readers themselves.
- In [right-to-left pages](#right-to-left-pages), left-to-right text too
  long for its cell is cut without an ellipsis in Firefox, and in Safari
  loses its first letters.
- Firefox drops the levels of grouped rows (it ignores `aria-level` in
  grids that number their rows).
- Grids are not part of the portable spec, so Python and payloads do not
  carry them.

Benchmarks against TanStack Table, AG Grid, and Glide Data Grid are in the
[comparison](../comparison.md#grids).
