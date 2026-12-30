# herceg for Python

Interactive charts for pandas, Polars, PyArrow, and NumPy data, rendered by
the [Herceg](https://github.com/op55-org/herceg) engine: zooming,
tooltips, linked selections, and large data in notebooks, HTML, SVG, PNG,
PDF, Streamlit, and web pages.

> Not yet published to PyPI. Build it from a checkout
> ([Install](https://github.com/op55-org/herceg/blob/main/docs/guide/getting-started.md#install)). Python 3.11 or
> newer.

```python
import herceg as hg
import pandas as pd

sales = pd.DataFrame(
    {
        "date": pd.to_datetime(["2026-01-05", "2026-01-19", "2026-02-02"] * 2),
        "region": ["North"] * 3 + ["South"] * 3,
        "revenue": [4200, 4650, 5250, 3150, 3850, 4080],
    }
)
usd = {"style": "currency", "currency": "USD", "maximumFractionDigits": 0}
fields = {"revenue": hg.FieldDisplay(label="Revenue", format=usd)}

chart = hg.line(
    sales,
    x="date",
    y="revenue",
    series="region",
    title="Revenue by region",
    fields=fields,
)
chart.save("revenue.html")  # in a notebook, `chart` alone shows it
```

Marks compose on shared axes, and options are keywords:

```python
chart = (
    hg.Chart(sales, fields=fields, y=hg.AxisOptions(zero=True), zoom="x")
    .line(x="date", y="revenue", series="region", markers=True)
    .rule(y=5000, label="Target", dash="--")
)
chart.save("revenue.svg")  # or .png, .pdf (the export extra)
```

[Getting started](https://github.com/op55-org/herceg/blob/main/docs/guide/getting-started.md)
goes on from here, and the
[recipes](https://github.com/op55-org/herceg/blob/main/docs/guide/recipes.md)
are everyday tasks with their code. Statistical charts in Seaborn's style
are in [`herceg.express`](https://github.com/op55-org/herceg/blob/main/docs/guide/python/express.md):

```python
import herceg.express as hx

hx.boxplot(sales, x="region", y="revenue")
```

A live chart in a notebook takes new rows and reports what is selected:

```python
live = hg.Chart(sales, brush="x").line(x="date", y="revenue", series="region").widget()
live.on_select(lambda event: print(event.selection))
live  # shows it; live.append(new_rows, max_rows=10_000) adds rows
```

In Streamlit:

<!-- fragment -->
```python
import herceg.streamlit as hst

state = hst.chart(chart, key="revenue", on_select="rerun")
```

A legend beside the whole chart can opt out when it takes too much of a small card:
`hg.Chart(df, legend=hg.LegendOptions(max_share=1/3))`, or
`guides=[hg.legend(max_share=1/3)]`. The full legend, gap, and offset must fit
that share of the chart's remaining height (top/bottom) or width (left/right).
Overflow omits the legend and its room, and a resize can restore it. Series
visibility is preserved. `max_share` accepts finite `0 < value <= 1`, and is
refused with `room`, panel scope, panels' and insets' own legends, and inside
placements.

To leave one key out and keep the rest, name it as `include` does:
`legend=hg.LegendOptions(exclude=[hg.ScaleRef(mark="cities", channel="size")])`
drops a map's size key.

## What it does

- **Charts**: line, area, bar, scatter, heatmap, contour, histogram,
  hexagonal bins, box plot, boxen, violin, error bars, rug, segments
  (arrows, dumbbells, tapering comets), candlestick, waterfall, dendrogram,
  pie, treemap, sunburst, tree,
  gauge, funnel, radar, Sankey, network, maps, and 3D
  points, lines, and surfaces; rules, regions, and text annotations, on
  the axes or placed by a pie's or treemap's items; value axes beyond
  y and y_right (`y_axes=[hg.NamedYAxis("rate", side="right")]`); small
  multiples, subplots, and insets; separate charts lining up their plots
  (`align="ops"`). Street maps accept `hg.Basemap(..., fit_max_zoom=12)`
  to limit the opening fit without limiting later zooms.
- **Data** travels as binary columns beside the chart's portable spec, not
  as JSON lists or Python objects per value. `hg.derive` filters and
  aggregates in the browser, `hg.row_view` filters and sorts rows for series
  marks without a copy, and `hg.ordered_table` keeps rows in time order as late
  ones stream in.
- **Output**: notebooks (Jupyter, JupyterLab, VS Code), HTML, SVG, PNG,
  JPEG, WebP, and PDF; live widgets (anywidget); Streamlit; fragments for
  Flask, Django, and FastAPI pages. Exports report what each chart left
  out (`to_svg(report=True)`), `chart.omissions()` reports it before
  anything is drawn, and `omission_caption=True` writes it under the
  plot. `omitted_axes` names value axes left out for width, including
  `"right"` and `"left"`, and `omitted_legend` says that a legend had no
  room. `to_svg(tooltip="title")` gives the items of every mark but
  3D and custom marks (statistical marks, hexbins, contours, trees,
  Sankey diagrams, networks, gauges, and radars too) native tooltips, up
  to 5,000 targets; `to_svg(report="items")` lists each item it drew that
  a click can name (bars, points, segments, violins, candles, cells, nodes,
  ...), with the key, series, rows, and box the click carries.
  Its `.unlisted` tuple of `hg.UnlistedMark` names marks it cannot list in
  each panel, with a reason (such as `"crowded"`); empty means complete.
- **Errors** are `hg.ChartError`, raised as early as Python can check,
  naming the option and what was meant.
- **Specs** are the portable chart format the TypeScript library loads;
  `hg.spec_schema()` gives its JSON Schema, for editors and validation.

## Extras

| Extra | For |
| --- | --- |
| `export` | SVG, PNG, JPEG, WebP, and PDF |
| `notebook` | Live notebook charts |
| `streamlit` | `herceg.streamlit` |
| `flask` | `herceg.flask` |
| `stats` | SciPy clustering in `herceg.express` |
| `pandas`, `polars`, `pyarrow` | Those table libraries |

## Documentation

- [Herceg for Python](https://github.com/op55-org/herceg/blob/main/docs/guide/python/README.md): the API, coming
  from matplotlib, and limits
- [herceg.express](https://github.com/op55-org/herceg/blob/main/docs/guide/python/express.md),
  [Output](https://github.com/op55-org/herceg/blob/main/docs/guide/python/output.md), and
  [Notebooks and Streamlit](https://github.com/op55-org/herceg/blob/main/docs/guide/python/notebooks-and-streamlit.md)
- The [topic guides](https://github.com/op55-org/herceg/blob/main/docs/README.md), each with Python examples

## Development

From the repository root:

```sh
npm run build:python   # bundle the engine into python/src/herceg/static
npm run test:python    # build, then run pytest in a uv environment
npm run lint:python    # ruff and mypy
```

## License

MIT
