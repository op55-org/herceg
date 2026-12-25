# Compatibility

What a Herceg version number promises: which changes a release may make,
which formats every later release keeps reading, and what mixing releases
does. Herceg 0.1 is a preview: its APIs may still change in minor
releases, but the specs and payloads it writes are promised from the first
release on.

- [Versions](#versions)
- [Stability](#stability)
- [Specs](#specs)
- [Other formats](#other-formats)
- [TypeScript, Python, and the adapters](#typescript-python-and-the-adapters)
- [Mixing releases](#mixing-releases)
- [Outside the promise](#outside-the-promise)
- [Supported environments](#supported-environments)
- [How the promise is tested](#how-the-promise-is-tested)

## Versions

Every published package shares one version: `herceg`, `@herceg/react`,
`@herceg/vue`, `@herceg/svelte`, and the Python package `herceg`.
TypeScript reads it as `VERSION` from `herceg`, and Python as
`herceg.__version__`.

| Release | May change |
| --- | --- |
| Patch (0.4.1) | Bugs only. No stable or experimental API breaks working code, and no promised format changes. A patch may fix a refusal or an acceptance that contradicts the schema or the documentation; [CHANGELOG.md](../CHANGELOG.md) lists each one |
| Minor before 1.0 (0.5.0) | **Stable APIs:** each change is listed in [CHANGELOG.md](../CHANGELOG.md) with what to do about it.<br>**Experimental APIs:** may change without a deprecation period.<br>**Supported environments:** may change.<br>**The spec format:** may change only by adding a version, which readers of earlier versions refuse (see [Specs](#specs)) |
| Minor from 1.0 | Additions only |
| Major from 1.0 | Breaking changes to stable APIs and supported environments |

In every release, before and after 1.0, **a covered spec or payload from
any release loads in every later release**.

## Stability

Each export has one of three labels.

| Label | Meaning | Where it is shown |
| --- | --- | --- |
| **Stable** | Follows the table above | The default: anything not labelled otherwise |
| **Experimental** | Never breaks in a patch. May change or go in a minor without a deprecation period | `@experimental` in TypeScript's doc comments (editors show it; a Svelte component's `@component` comment), the first line of a Python docstring ("Experimental: may change in a minor release without a deprecation period."), and the table below |
| **Internal** | For Herceg's own packages, tied to the exact release, with no promise | The `herceg/internal` entry, which applications should not import |

Experimental in 0.1:

| Surface | Experimental |
| --- | --- |
| TypeScript | `custom` and its types (`CustomMark`, `CustomOptions`, `CustomDataOptions`, `CustomSeries`, `CustomSpec`, `DrawContext`, `DataDrawContext`, `ShapeStyle`, `TextShapeStyle`); `lineage`, `SelectionLineage`, and `InspectedCoverage`; `carryNodePositions` (`herceg/spec`); `PIVOT_LIMITS` (`herceg/pivot`); the entries `herceg/grid/remote`, `herceg/grid/memory`, `herceg/grid/conformance`, and `herceg/web` |
| Adapters | `Custom`, and each adapter's `/grid/remote` entry (`RemoteGrid`) |
| Python | `herceg.express`; `herceg.widget` (`Chart.widget()` and `ChartWidget`); `herceg.web`; `herceg.flask` with its template globals (`herceg_assets`, `herceg_chart`); `hg.Coverage`, `hg.CoverageMeasure` |
| Formats | Page fragments' markup and DOM events, with `herceg/web` (see [Other formats](#other-formats)) |

An experimental entry's or module's own names are experimental; a name it
shares with a stable entry keeps that entry's label (the grid cells,
export, and grid events `herceg/grid/remote` exports, as `herceg/grid`
does). `npm run contracts` holds the labels in the code to this list
(`test/contracts/experimental.json`).

### Stability across surfaces in 0.1

| Surface | Label and scope |
| --- | --- |
| [Chart options](guide/getting-started.md#chart-options), marks, [guides](guide/axes-and-legends.md), and [field displays](guide/fields.md) | Stable, including named value axes and their state, week starts and quarters, tick floors, legend limits and exclusions, label priorities, expected missing values, and [street maps](guide/maps.md#street-maps) |
| [Interaction](guide/interaction.md) and [data](guide/data.md) | Stable, including clickable rules, item references to missing categories, calendar bucket expressions, and the axis names in events and selections |
| [Reports and exports](guide/export.md) | Stable, including omission queries, omitted axes and layers, SVG titles, and the items and unlisted marks an SVG export reports |
| [Adapters](guide/frameworks.md) and [Python builders](guide/python/README.md) | Stable for the chart features above, including the adapters' `hostAttrs` and Python's option and state records. Express functions keep their module's experimental label |
| [Grids](guide/grids.md) | Stable in `herceg/grid`, including messages, group checkboxes, expanded keys, and the digits custom cells can read. The [remote entries](guide/grids.md#remote-grids) own the experimental source and query APIs, including remote pivots, named aggregates, grouping, exact digits on the wire, estimates, refusals, and snapshot refresh |
| [Live charts](guide/python/notebooks-and-streamlit.md#live-charts) and [page fragments](guide/export.md#payloads-and-page-fragments) | Experimental for widget and fragment integration, including live option updates, setting named views, and forwarding events. The chart spec and the records those integrations carry keep their own promises. Private messages and state are [outside the promise](#outside-the-promise) |

The spec has no experimental parts: a spec feature is either promised or
not in the spec. Lineage is experimental as TypeScript names, but a spec's
row selection through lineage is not: which rows a selection holds is
promised, while how marks of tables derived from the bound one show it
(selected, partial, and unselected, and which marks show it) is look, and
may change in a minor.

## Specs

A spec is a chart's portable JSON (`ChartSpec`), with the binary buffers
its columns reference. Python's `to_spec()` writes specs, as does
`herceg.express`. Payloads carry them, and people and tools write them by
hand against `herceg/spec.schema.json`.

**What is covered.** A spec is covered when it is valid:

- it passes the JSON Schema of its version;
- it loads with its buffers under the default rules (`unknown:
  "error"`).

**Not covered:**

- specs that load only with `unknown: "warn"` or `"ignore"`;
- the few forms the loader takes and the schema refuses (listed in
  [Export](guide/export.md#schema-and-capabilities-for-editors));
- parts of a spec stored on their own, such as a mark's `spec`, an
  expression's JSON, or a grid cell kind's `spec`. A part is covered
  inside a spec of a known version.

### The promise

A covered spec loads in every later release and means the same chart:

- the same tables, with their values read the same way;
- the same marks and encodings, and the same series in the same order (a
  mark of several value fields split by a series field draws a series per
  pair, field by field, stacked as its `stack.groupBy` says and colored as
  its `encode.color.seriesPart` says);
- the same state and interaction it declares, its references naming the
  same series and items: `{ mark, series }` by a value field, a series
  value, or a pair of both (`{ field, value }`), and `{ mark, item }`.

What a spec leaves out keeps its meaning where that meaning selects,
filters, groups, counts, or identifies rows: a view by channels with no
channels named follows every channel of its store, those made later too,
and groups come in the order their keys first appeared. Options that
default to the reader's environment, `locale` and `timeZone`, follow the
reader. The look may improve in a minor, with a changelog entry: default
palettes, spacing, fonts, tick choices, text measurement, the renderer
`"auto"` picks, and how a row selection shows in marks of tables derived
from the bound one. Pixels are not promised.

### Versions

- **The `version` field** is an integer. Left out, it means 1, always. A
  spec that uses a later version's features must write that version:
  readers that know the version refuse a spec that understates it, naming
  the version to write, and readers that do not refuse the feature as
  unknown.
- **A new version** comes with a minor release that changes the format.
  A change means:
  - a new property;
  - a new form of an object;
  - a new choice of a string;
  - a new operator in expressions;
  - a combination that was refused as invalid and is now valid;
  - a new meaning for an existing form.

  A release introduces at most one new version. Patches never change the
  format. Fixing a refusal or an acceptance that contradicts the schema or
  the documentation is no format change: the format is what they
  describe.
- **Lifting an `unsupported` refusal is not a format change.** That code
  marks a valid spec a release could not draw, so drawing it later
  needs no new version. Older readers keep refusing it with
  `unsupported`.
- **Writers stamp the lowest version** whose readers give what they
  wrote its meaning. Python writes `version: 1`, the only version so far.
  `encodePayload` writes no version of its own: it carries the spec it is
  given.
- **Readers load every version up to their own.** A later version is
  refused, whatever `unknown` says, with code `unsupported` at `version`
  and a message naming the version the spec needs and the release reading
  it:

  > version: the spec is version 2, written by herceg 0.4.0 (python), and herceg 0.1.0 reads version 1; upgrade herceg to a release that reads version 2

- **Every way in applies these rules:** `validateSpec`, `loadSpec`,
  `chartFromSpec`, the static exports (`specToSVG`, `specToPDF`,
  `specToSnapshot`), and `herceg/web`, which reads the version before it
  chooses what code to load.
- **The writer's name.** A spec may say what wrote it (`generator`:
  `{ name, version, language }`, of which only `name` is required).
  Readers use it only in messages; it never changes what loads. Python
  writes `{ "name": "herceg", "version": "<its release>", "language":
  "python" }`. Nothing in TypeScript writes specs; applications that do
  may name themselves.
- **`$schema`.** A spec may name the JSON Schema an editor checks it with
  (`"$schema": "…/spec.schema.json"`): any string, which readers ignore.
- **Options given in code** to `createChart` and the adapters are no
  spec: they carry no `version`, `$schema`, or `generator`, and follow the
  APIs' promise ([below](#typescript-python-and-the-adapters)).

### Unknown properties

Within a version the reader knows, a property it does not know is a
misspelling or a bug, never a newer feature, so it is refused by default
and the likely property named (`marks[0].strokeWidht: ... did you mean
"strokeWidth"?`). With `loadSpec(spec, buffers, { unknown: "warn" })` or
`"ignore"`, the rest loads. Unknown properties never change the chart.

### Changed meanings

A form keeps its meaning forever. Where a later version gives a form a new
meaning, readers read a spec under the version it declares and translate
it before drawing. A property name is never reused for something else.

### No experimental spec features

Every property of a valid spec is promised. Features whose design is not
settled stay out of the spec, as TypeScript options labelled experimental,
until it is.

### Resource limits

Some options bound the memory or work a feature may use:

- `rowSelection.budget` (`budget=` in Python): the bytes a binding's
  indexes may keep to highlight through lineage, and summaries to follow
  its channel's changes;
- the limits of pivots (`pivotRows`' `limits`, by default
  `PIVOT_LIMITS`), which TypeScript alone takes.

Every later release accepts the option. A release may change how it
counts against a limit, its default, and what it stops doing past it,
listed in the changelog. A chart that drew under one release draws under
every later one: past its budget, when made or as its tables grow, a chart
draws without highlighting through lineage and says so once (its
`onError`, or the console where nothing listens), and summaries count the
selected rows by a pass. No chart is refused for its budget.

### The JSON Schema

`herceg/spec.schema.json` describes the newest version its release
writes, and its `$id` names that version (`urn:herceg:spec:1`, a URN
until the project has a domain). Once there is a version 2, the package
also keeps each earlier version's schema. The loader, not the schema,
decides what loads: a valid earlier spec, with the buffers it references,
loads in later releases.

## Other formats

| Format | Promise |
| --- | --- |
| **Payload** (the binary envelope `herceg/web`'s `encodePayload` and Python's `herceg.web.payload` write, `protocol: 1`) | Later releases read every earlier protocol. The envelope's protocol and the spec's version are checked apart: a protocol 1 payload may carry a version 2 spec. A new protocol comes only with a change to the framing. Fields a producer adds to the header for itself (Streamlit's) are ignored by other readers. The functions that read and write it are experimental with `herceg/web`; the format is not |
| **Error codes and phases** (`ChartError.code`, `.phase`, in both languages) | A code keeps its meaning. A minor may add codes, so switch statements need a default, and a release may stop raising a code for a case it now handles. Messages may change in any release |
| **Omission reports** (`OmissionReport` and Python's `hg.OmissionReport`: reasons, units, and the report's shape) | A reason and a unit keep their meaning. A minor may add reasons and units, so readers need a default; a mark reported `unreported` may start counting; and counts follow what a release draws, so a fix or an option that draws more (a band for missing categories) counts less. The sentences the description and caption write are messages, which may change in any release |
| **Item reports** (`report: "items"`: `DrawnItem`, `UnlistedMark`, and Python's `hg.DrawnItem` and `hg.UnlistedMark`: kinds, reasons, and the entries' shape) | A kind and a reason keep their meaning, and an empty `unlisted` means every item drawn is listed. A minor may add kinds and reasons, so readers need a default; a mark reported unlisted may start being listed, and how many items and rows are listed at most may grow |
| **Aggregate result states** (`result()` of row groups, totals, and pivots: `none`, `one`, `several`, and a pivot's `absent`; grid cells' `"several"` and `"absent"` states) | A state keeps its meaning: `one` is one result (a sum of ten rows is one), `none` that there is no value to give (no row holds one, or the first or last row misses it), `several` that rows of `only` hold different values, `absent` that no row has the combination. A table holds none and several as a missing value in every release. A minor may add states, so readers need a default. The texts grids write for them (`several`, `missing`) are field displays' |
| **`herceg/capabilities.json`** | Its structure, as `formatVersion` 1 describes it (`test/contracts/fixtures/capabilities-format.json` lists its fields). Its content changes with every release: rows, capabilities, and cells as tests prove them. The repository's `docs/capabilities.json`, with proofs, is documentation, not a published format |
| **Page fragments' markup and DOM events** (`data-herceg`, `data-herceg-src`, and `<template data-herceg-payload>`, whose JSON holds the payload's envelope with base64 buffers; `herceg:ready`, `herceg:error`, `herceg:click`, `herceg:select`, `herceg:viewport`, `herceg:edge`, `herceg:rowselection`, `herceg:visibility`) | Experimental in 0.1, with `herceg/web`: live sessions, planned on the [roadmap](roadmap.md#python-and-live-integration), extend how fragments take updates. Every mark's fragment is proved in the [capability matrix](capabilities.md#integration) |

## TypeScript, Python, and the adapters

- **What counts as breaking:**
  - removing or renaming a stable export, option, property, event,
    keyword, or a member of an exported class or of an interface a
    function returns;
  - changing what one does in a way that working code notices;
  - requiring something that was optional.
- **What does not count:**
  - adding exports, options, events, error codes, or optional
    parameters;
  - message text and console output;
  - the DOM and SVG a chart builds, its class names, and CSS custom
    properties, except the documented anchor hooks (`data-side`,
    `--hg-anchor-slide-x`, `--hg-anchor-slide-y`);
  - pixels, performance, and how the code is split into chunks.
- **TypeScript types** change with the APIs they describe, as the
  release table says. A patch may narrow a type only so that it refuses
  at compile time what the runtime already refused.
- **Python.**
  - **Keyword names are the API.**
  - **Positional parameters** are those the documentation passes by
    position: a mark method's leading fields, a helper's data and
    fields, an option class's first field (`hg.Pixels(220)`,
    `hg.Weight(2, min=200)`), and the reference records' fields
    (`hg.ItemReference(mark, item)`). The other fields of option classes
    are keyword-only.
  - **Event and state records** (`hg.InputEvent`, `hg.Viewport`, ...) are
    promised as values to read. Their constructors are promised only for
    the records the documentation builds.
- **Deprecations**, for changes after publication. Where keeping the old
  form for a minor is cheap, it stays one minor with a warning, and the
  changelog names the replacement:
  - TypeScript: `@deprecated` in the doc comment;
  - Python: a `DeprecationWarning`, or a `FutureWarning` where the
    output would change.

  Herceg does not log a warning on every call in the browser.
- **The adapters** follow their engine functions: each component takes
  exactly what its function takes (checked at compile time), and has
  that function's label.

## Mixing releases

| Situation | Supported |
| --- | --- |
| A spec from release X (Python's `to_spec()`, or stored), read by release Y ≥ X | Yes |
| A payload from Python X, loaded by npm `herceg` Y ≥ X | Yes |
| A spec or payload loaded by an earlier release Y < X | Yes when Y reads both the payload's protocol and the spec's version, which is the case unless the writer used something newer. Otherwise it is refused, naming what it needs |
| Python's HTML output, notebook widget, Streamlit component, and `herceg.web.assets()` pages | Always matched: each runs the JavaScript its Python package ships |
| A page from release X posting fragment event details to a server running Python Y ≠ X | Experimental in 0.1, as the fragments' DOM events are |
| A server-rendered snapshot (`renderToSnapshot`, `Chart.to_snapshot()`) from release X, hydrated by release Y | Only when X = Y exactly: a snapshot carries the release that wrote it (`release`). Otherwise `hydrateChart` refuses it with a `ChartError` (`load-failed`) before it changes the page, leaving the server's markup. The adapters report it through `onError` (or throw it with `errorMode: "throw"`) and mount the chart afresh in its place |
| A notebook's saved widget state from release X | It draws with the widget script saved beside it, as it was. A kernel running another release draws the chart again when its cell runs |
| Cursors, views, and brushes synced between copies of herceg on one page or across frames (`interaction.sync`) | Copies sync while they share the sync protocol (`herceg.sync/1`). The protocol may change in a minor; copies of different protocols do not sync with each other |
| A remote grid's `GridQuery` (`version: 1`) answered by a server built for another release | Experimental, while remote grids are. Queries carry their version, and servers refuse versions they do not know. A new query version comes in the changelog with its migration |

## Outside the promise

These may change in any release, including patches. Each is matched by
construction, versioned in its own right, or diagnostics:

- **The notebook widget's messages and its synced state** (`_chart`,
  `_listening`). Python and the widget's script come from one package.
- **The Streamlit component's wire format and payload extras.** One
  package again.
- **The live update envelope and the numbering between Python and the
  browser.** They are not exported.
- **The SSR snapshot format.** It belongs to its exact release.
- **`herceg/internal`.** It belongs to its exact release.
- **Undocumented attributes, CSS, and markup:** the other
  `data-herceg-*` attributes, CSS custom properties other than the
  documented anchor hooks, class names, and the structure of a chart's
  DOM and SVG.
- **File names of `herceg.web`'s assets and lazy chunks.** They are
  content-hashed, so serve every file `manifest()` lists.
- **The content of `capabilities.json`, benchmark results, and console
  messages.**

## Supported environments

- **Browsers:** current Chrome, Firefox, and Safari. The tests run in
  Chrome, Firefox, and Playwright's WebKit build, which stands in for
  Safari; the code targets ES2022.
- **Node.js:** 22.12 or newer, for server rendering, export, and
  tooling.
- **Frameworks:**
  - React: 19 or newer (`>=19`);
  - Vue: 3.5 or a later 3.x (`^3.5.0`);
  - Svelte: 5.29 or a later 5.x (`^5.29.0`).
- **Python:** 3.11 or newer, tested on 3.11 and the newest release; NumPy
  1.24 or newer, tested at that version on Python 3.11.

## How the promise is tested

- **Releases.** `npm run test:release` checks that every package and
  `VERSION` carry the release's version and that the adapters depend on
  that exact engine. `npm run test:package` installs the packed tarballs,
  imports every entry, and reads `VERSION`.
- **Names across surfaces.** `npm run contracts` holds every option,
  event, and choice to each surface's spelling (`test/contracts/api.json`),
  and the experimental labels in TypeScript's doc comments, Svelte's
  components, and Python's docstrings to `test/contracts/experimental.json`.
- **The spec.** The JSON Schema's agreement fixtures hold it to the
  validator. A later version is refused with its upgrade message in every
  handling of unknown properties, and `$schema` and `generator` load and
  change nothing drawn.
- **Agreement between the engine and Python.** The spec contracts are
  built and drawn alike by both, and documented defaults are proved in
  both.
- **What 0.1.0 wrote and read.** `test/compat/v0.1.0/` holds version 1's
  corpus, frozen at the release candidate, each item with its expected
  outcome:
  - every capability row's chart (every mark type), with its readings,
    keys, and selected rows;
  - the spec contracts' drawing and refusal cases, and what Python's
    `to_spec()` wrote for those that draw;
  - named value axes and their views, limits and brushes, clickable
    items and network tables, a Sankey flow between two missing categories,
    street layers omitted from exports, week buckets across a clock change,
    quarter ticks and line breaks, legend exclusions and space limits,
    overlapping labels, and expected missing values. The charts needing
    typed data, several tables, helpers, or live selections are paired in
    `scripts/compat-charts.mjs` and `python/tests/compat_charts.py`;
  - views by channels, groups (a level too), and totals, over channels
    made after the specs loaded;
  - omitted options (`omissionCaption`, `includeMissingCategory`, and
    `dodge` among them), each column form with its buffers, and a lineage
    chart near its default budget;
  - the series, panels, and bands specs name: a pair of value field and
    series value, the missing category's series (`series: null`), facet
    panels of the missing category beside a real `"[null]"`, and `null` in
    a category order;
  - the states of `first`, `last`, and `only` in groups and a pivot (one,
    none, several, absent), the slots and stacks of value fields split by
    a series field and of a `dodge` group, and an export's report for each
    reason a spec's marks can leave rows out;
  - a payload from each encoder (TypeScript, Python, and Streamlit's), and
    the default `sortMode` of a grid model.

  Each release replays it. The unit suite loads and draws every spec and
  payload and checks what it means
  (`packages/herceg/test/compat/replay.test.ts`). The browser suite
  reads, keys, and selects the rows' charts in three engines, and resolves
  selection and viewport references, including a named axis'
  viewport and brush and a Sankey flow between missing categories
  (`packages/herceg/test/browser/compat.test.ts`). The Python suite holds
  the specs, and what the builders write for the same charts now, to the
  JSON Schema (`python/tests/test_compat.py`). A refusal stays one, with
  its code, path, and stage, but a valid spec refused as `unsupported`
  may draw.
  The corpus also holds an inline fragment and a detail of each DOM
  event, for reference: they are experimental, and not promised.
  `scripts/freeze-compat.mjs` writes the corpus. It never runs in CI, so
  the corpus changes only on purpose.
- **Formats.** `herceg/capabilities.json` is held to the fields its
  `formatVersion` promises, and a snapshot of another release is refused
  before it changes the page.
- **Resource limits.** Charts past their budget when made, by default or
  by one given, draw without highlighting through lineage and tell it once,
  as do grids, static exports, and charts whose tables grow past it.

The checks the promise needs once 0.1.0 is published (reading with it,
comparing APIs with it) are in the [roadmap](roadmap.md#compatibility).
