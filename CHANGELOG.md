# Changelog

All published packages share one version: `herceg`, `@herceg/react`,
`@herceg/vue`, `@herceg/svelte`, and the Python package `herceg` (`VERSION`
in TypeScript, `herceg.__version__` in Python). A patch fixes bugs only; a
fix of a refusal or an acceptance that contradicts the schema or the
documentation is listed here. Before 1.0, a minor may change stable APIs,
each change listed here with what to do about it, and experimental ones
without a deprecation period. A spec or payload any release wrote loads in
every later release. [Compatibility](docs/compatibility.md) says what each
release may change.

## Unreleased

- Sums without finite contributors are missing across groups, totals, pivots, derived and rolling data, selections, and remote grids. Recorded and cancelling zeros remain zero; counts are unchanged.
- Grid models take `totalsLabel` to choose a totals label's column and text, or suppress it, including exports.
- Grids and their React, Vue, and Svelte components take `ariaDescription`, with updates and cleanup.

## 0.1.0

The first release, a preview. Herceg is a charting library for analytics
applications: one engine for TypeScript, React, Vue, Svelte, and Python,
built for charts whose data is large or changes often. Charts are marks
composed on shared scales, and a portable JSON spec that both languages
write and read holds every chart but those with custom marks.

### What it includes

- **Packages.** `herceg`, the engine, with optional parts as subpaths
  (`herceg/pdf`, `herceg/grid`, `herceg/web`, ...); `@herceg/react`,
  `@herceg/vue`, and `@herceg/svelte` ([frameworks](docs/guide/frameworks.md));
  and `herceg` for Python. [Getting started](docs/guide/getting-started.md)
- **Charts.** [Lines, areas, bars, points, heatmaps, annotations, and
  custom marks](docs/guide/marks.md);
  [statistical charts](docs/guide/statistical-charts.md); [pies, treemaps,
  Sankey diagrams, and networks](docs/guide/hierarchy-and-flow.md);
  [maps](docs/guide/maps.md); [3D charts](docs/guide/three-dimensional.md);
  [candlesticks](docs/guide/financial-charts.md).
- **Data.** Columnar tables over typed arrays, streaming appends, rolling
  windows, derived tables, row views, row selections that charts and grids
  share, row groups, totals, and pivots. [Data](docs/guide/data.md)
- **Layout and look.** [Small multiples, subplots, and insets](docs/guide/layout.md);
  [axes and legends](docs/guide/axes-and-legends.md); [field
  displays](docs/guide/fields.md); [themes](docs/guide/styling.md).
- **Interaction.** Zoom, pan, brushes, lassos, selections, synced cursors,
  tooltips, events, and animation. [Interaction](docs/guide/interaction.md)
- **Accessibility.** Keyboard reading, a described figure, high-contrast
  themes, reduced motion, described SVG, and tagged PDF.
  [Accessibility](docs/guide/accessibility.md)
- **Large data.** Level of detail, Canvas for dense marks, and WebGL for
  large point clouds, networks, and 3D. [Large data](docs/guide/large-data.md)
- **Export.** SVG, PNG, JPEG, WebP, and PDF; server rendering with
  hydration; specs with their JSON Schema, binary payloads, and page
  fragments. [Export](docs/guide/export.md)
- **Grids.** Virtualized grids with grouped rows, totals, pivots, remote
  data, and CSV export, sharing selections with charts. [Grids](docs/guide/grids.md)
- **Python.** `hg.Chart` over pandas, Polars, PyArrow, and NumPy; notebook
  widgets and Streamlit; `herceg.express`; HTML, SVG, PNG, and PDF files;
  Flask, Django, and FastAPI pages. [Python](docs/guide/python/README.md)

### Experimental

These may change in a minor release without a deprecation period: custom
marks, the lineage names, remote grids, `herceg/web` with its page
fragments and DOM events, and Python's `herceg.express`, `herceg.web`, and
`herceg.flask`. The [Stability table](docs/compatibility.md#stability)
lists every one.

### Known limits

Not every mark takes part in every shared behavior: [What each mark
supports](docs/guide/support.md) marks what is partial or refused with an
error. Grids and pivots are not in Python. The guides to [large
data](docs/guide/large-data.md#limits), [grids](docs/guide/grids.md#limits),
[accessibility](docs/guide/accessibility.md#testing-and-limits), and
[Python](docs/guide/python/README.md#limits) list their limits; the
[roadmap](docs/roadmap.md), what is planned.

### Compatibility

From this release on, a spec that its version's JSON Schema takes and that
loads, and a payload carrying one, load in every later release and mean
the same chart. [Compatibility](docs/compatibility.md)
