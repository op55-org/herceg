# Roadmap

Work Herceg intends to do, grouped by area. Nothing here has a date; items
move into the guides when they ship. What works today, and its limits, is
in the [guides](README.md).

- [Data and selections](#data-and-selections)
- [Performance and benchmarks](#performance-and-benchmarks)
- [Charts](#charts)
- [Axes, legends, and layout](#axes-legends-and-layout)
- [Grids](#grids)
- [Python and live integration](#python-and-live-integration)
- [Export and pages](#export-and-pages)
- [Accessibility](#accessibility)
- [Frameworks](#frameworks)
- [Before a first release](#before-a-first-release)
- [Compatibility](#compatibility)
- [Proofs](#proofs)

## Data and selections

- **Lineage for Express charts.** `herceg.express`'s estimates, densities,
  and fits highlighting a selection of the rows they were computed from,
  and a click on one selecting its rows, as charts of groups do.
- **Value transitions on every mark**: box plots, boxen, violins, rugs,
  contours, dendrograms, treemaps, funnels, radars, Sankey diagrams,
  networks, maps, and 3D marks, which refuse `animation.values`.

## Performance and benchmarks

- **Contours of noisy fields at overview zooms**, which draw every traced
  vertex (millions): bands drawn as an image at the device's resolution,
  or simplification computed after the first frame, once the contour zoom
  benchmark has been measured against Plotly.
- **Large networks' layouts** off the main thread, if measurements show the
  need.
- **Renderer thresholds** tuned with benchmarks: SVG against Canvas, and
  point series on the GPU, are fixed estimates (3D charts' and networks'
  GPU thresholds are measured).
- **A full benchmark campaign** on a quiet machine: first interaction as
  well as first render, dashboards, sustained updates, memory, and mobile
  hardware.
- **Process and GPU memory in Firefox and WebKit**, which the harness
  measures in Chrome only, and benchmarks on more machines.

## Charts

The long-term target covers the major chart families. Not yet available:

- **Cartesian:** waterfall charts, and drawing tools for financial charts
  (trend lines and the like).
- **Density:** hexagonal bins; heatmaps, contours, and 2D histograms on
  log axes; labels along contour lines; calendar month labels aligned to
  week columns.
- **Flow and relationships:** chord diagrams; highlighting a node's
  neighbors or links on hover.
- **Specialized:** parallel coordinates and polar charts (radars exist);
  gauges with needles, ticks, and threshold markers; funnels with an
  area-proportional layout; radars with a scale per spoke.
- **Maps:** base maps, globes, great-circle lines and routes, and labels
  on regions.
- **3D:** meshes, parametric surfaces, bars and text in 3D, isosurfaces,
  and volumes; translucent and wireframed surfaces on the GPU.
- **Seaborn parity in `herceg.express`:** the parameters it does not take
  yet: categorical layout (`dodge` and `fill` on bar, box, boxen, and violin
  plots; `width`, `gap`, and `native_scale`), distributions' options
  (violins' `cut`, `gridsize`, `bw_method`, and `bw_adjust`; histograms'
  `common_bins` and `shrink`; `kdeplot`'s `multiple`), and relational,
  matrix, and composite ones (`lineplot`'s `size` and `style`, `pairplot`'s
  `x_vars` and `y_vars`, `clustermap`'s row and column colors and linkages).

## Axes, legends, and layout

- **Alignment groups.** Separate charts lining up their plots on the sides
  named, whatever room their tick labels, titles, and legends take, as the
  panels of one chart line up.
- **Field displays everywhere.** Charts, layout marks, and grids read
  `fields` ([Field displays](guide/fields.md)), marks and grid cells take
  their colors and thresholds, and pinned tooltips and grid cells draw
  their links; next are links of fields holding whole URLs, and axes
  agreeing on their fields per subplot rather than over the chart.
- Animation of categories that come and go.
- More than one axis per side, log color scales, legend scrolling, and
  colorbar handles.
- Grapheme-aware shortening of long labels.

## Grids

- Column groups (headers over several columns) beyond pivots, sizing
  columns to their content, and moving columns by touch.
- Editing cells.
- Pivots and binned times in remote grids, a SQL generator for grid
  queries, and remote grids from Python.

## Python and live integration

- **Page sessions.** Row selections shared by every chart, notebook
  widget, grid, Streamlit chart, and page fragment on a page that shows the
  same data, rows matched by their source identity rather than position,
  without bridging them in Python.
- **Live sessions and server push.** Page fragments kept current from the
  server: notifications over Server-Sent Events, then the changed rows as a
  binary payload applied as one change, with helpers for Flask, Django,
  and FastAPI and no message broker; notebook widgets' updates in the same
  form.
- Live charts tested in Jupyter Notebook 7, VS Code, and Colab, beside
  JupyterLab.

## Export and pages

- Raster images (PNG, JPEG, WebP) from Node without a browser.
- Fonts shipped with the package, for Unicode PDF text without supplying
  font files; CFF fonts, bidirectional ordering, and shaping in PDF.
- Pages under a Content Security Policy that restricts styles by nonce,
  without allowing inline style attributes.

## Accessibility

- Charts and grids tried with screen readers themselves (tests check what
  each browser engine gives them).
- Tagged PDF beyond the chart-level Figure, toward PDF/UA.
- Announcements in languages other than English.

## Frameworks

- Adapters for frameworks beyond React, Vue, and Svelte.

## Before a first release

- What the release candidate writes and reads, frozen as version 1's
  corpus in `test/compat/v0.1.0/`, with each item's expected outcome:
  every capability row's chart with its readings and selected rows, the
  spec contracts' drawing and refusal cases and Python's specs of those
  that draw, views by channels, groups, and totals, omitted options, each
  column form, a lineage chart near its default budget, a payload from
  each encoder, and an inline fragment. Then the first published release
  of the npm and PyPI packages.

## Compatibility

The checks [the compatibility promise](compatibility.md) needs once 0.1.0
is published, each before the first release after it, patches included:

- **Replay.** Each release's CI loads 0.1.0's corpus with the current
  readers: drawing cases draw and give their recorded readings, and
  malformed specs refuse with the same code.
- **The older reader.** CI installs 0.1.0 from a cached tarball, loads
  what the current writers stamp version 1, and refuses a spec of a
  later version.
- **The API comparison.** An inventory of every export, public member,
  and Python signature with its label, compared with 0.1.0's and reviewed
  with the changelog; until it exists, a comparison by hand against the
  `v0.1.0` tag.

With the first new spec version:

- the version rules, generated from the spec's types and read by both
  writers, so that each stamps the lowest version holding what it wrote;
- refusals of specs that understate their version, naming the version to
  write, in every way in;
- a corpus for that version, and the oldest reader of each version kept
  in CI.

Page fragments' markup and DOM events become promised formats once the
fragments' capability cells are proved (see [Proofs](#proofs)).

## Proofs

- Tests proving the capability cells declared to work but not yet proved
  (web fragments'), shown as ○ in the [capability matrix](capabilities.md).
