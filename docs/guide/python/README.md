# Herceg for Python

The `herceg` Python package builds charts with a Pythonic API and renders
them with the same engine as the TypeScript library: the same marks,
tooltips, zooming, and large-data handling, in notebooks, HTML, static
files, Streamlit, and web pages. Charts travel as the portable spec with
binary columns, never as per-point Python objects.

- [Install](#install)
- [Charts in one call](#charts-in-one-call)
- [Composing charts](#composing-charts)
- [Coming from matplotlib](#coming-from-matplotlib)
- [Where to go next](#where-to-go-next)
- [Limits](#limits)

## Install

Not yet on PyPI: build from a checkout ([Install](../getting-started.md#install)).
Python 3.11 or newer, with NumPy. Extras:

| Extra | For |
| --- | --- |
| `pandas`, `polars`, `pyarrow` | Reading those tables (the package reads them without the extra if they are installed) |
| `export` | SVG, PNG, JPEG, WebP, and PDF (`mini-racer`, `resvg-py`, Pillow) |
| `notebook` | Live notebook charts (`anywidget`) |
| `streamlit` | `herceg.streamlit` (Streamlit 1.51 or newer) |
| `flask` | `herceg.flask` |
| `stats` | SciPy clustering in `herceg.express.clustermap` (NumPy otherwise) |

## Charts in one call

One function makes a chart of one kind, taking a table and column names:

```python
import herceg as hg

hg.line(df, x="time", y=["p50", "p99"], title="Request latency")
hg.area(df, x="time", y=["user", "system"], stack=True)
hg.bar(sales, x="region", y=["q1", "q2"])  # grouped
hg.bar(sales, x="month", y=["revenue", "cost"], series="region")  # a bar per column and region
hg.scatter(cars, x="weight", y="mpg", series="origin")
hg.heatmap(load, x="hour", y="host", color="cpu", colors="viridis")
hg.histogram(requests, x="latency", series="region", bins={"step": 10})
hg.boxplot(requests, x="region", y="latency")
hg.candlestick(prices, x="day", open="open", high="high", low="low", close="close")
hg.pie(sales, "region", "revenue", inner_radius=0.6)
hg.treemap(sales, ["region", "country"], "revenue")
hg.sankey(energy, "source", "target", "twh")
hg.graph(talks, "from", "to", nodes=people, node="name", color="team")
hg.choropleth(countries_gdf, "gdp", projection="equal-earth")
hg.scatter_3d(iris, x="sepal_length", y="sepal_width", z="petal_length", series="species")
```

Helpers take the chart's options too (`title`, `width`, `height`,
`x_axis`, `y_axis`, `zoom`, `brush`, `theme`, `facet`, `navigator`, ...).
Every helper, its options, and its TypeScript counterpart are in the
[topic guides](#where-to-go-next).

## Composing charts

`hg.Chart` composes marks on shared scales; each mark method returns the
chart.

```python
chart = (
    hg.Chart(df, title="Request latency", y=hg.AxisOptions(title="ms"), zoom=True)
    .line(x="time", y=["p50", "p99"])
    .rule(y=250, label="SLO")
)

hg.Chart(sales, facet="region").pie("product", "revenue")  # small multiples

dashboard = hg.Chart(sales, zoom="x")  # subplots
trend, share = dashboard.columns([2, 1])
trend.panel("trend").line(x="week", y="revenue")
share.panel("share").pie("region", "revenue", inner_radius=0.6)
```

- **Data** is pandas, Polars, PyArrow, a mapping of names to arrays or
  lists, or a list of records ([Data in Python](../data.md#data-in-python)).
  `hg.derive` filters, bins, aggregates, and rolls in the browser.
  `hg.row_view(df, selection=hg.Channels(excluding="regions"))` shows the rows
  the channels of the data's row selection hold, and `hg.group_rows(view,
  by="region", revenue=("revenue", "sum"))` and `hg.row_totals(view, ...)`
  keep groups and totals of a view as its rows change: a
  [cross-filtered dashboard](../data.md#cross-filtering)'s panels. Their
  operations are those of [row groups](../data.md#row-groups):
  `owner=("owner", "only")` keeps the owner a team's rows share, a
  category, and `("owner", "first")`, `"last"`, `"min"`, and `"max"` keep
  one of a column's values, of its kind. `hg.FieldDisplay(several=...)`
  gives the text TypeScript grids write where an `"only"`'s rows disagree.
- **Options** are dataclasses (`hg.AxisOptions`, `hg.InspectionOptions`,
  `hg.Tooltip`, `hg.Theme`, ...) or dicts of the same fields. Names have one spelling,
  snake_case where TypeScript has camelCase. Their fields are keywords,
  but for a first one or two the guides pass by position, such as a panel's
  id (`hg.Panel("trend", title=...)`) or a pixel count (`hg.Pixels(220)`).
- **Another language.** `messages={"hide": "{name} ausblenden"}` gives the
  words a chart writes itself, named as in every language
  ([A chart's own words](../messages.md)).
- **Errors** are `hg.ChartError`, raised as early as Python can check
  ([Errors](output.md#errors)).

## Coming from matplotlib

Herceg takes tables and column names. Start with `data = {"x": xs, "y":
ys}`.

| matplotlib | Herceg |
| --- | --- |
| `ax.plot(xs, ys)` | `hg.line(data, x="x", y="y")`, or `chart.line("x", "y")` |
| `ax.scatter(xs, ys)` | `hg.scatter(data, x="x", y="y")`, or `chart.point("x", "y")` |
| `ax.bar(categories, heights)` | `hg.bar(data, x="category", y="height")` |
| `ax.barh(ranks, widths)` | `hg.bar(data, x="width", y="rank", orient="y")` (a category `y` needs no `orient`) |
| `ax.fill_between(xs, low, high)` | `chart.area(x="x", y1="low", y2="high")` |
| `ax.axhline(v)` / `ax.axvline(v)` | `chart.rule(y=v)` / `chart.rule(x=v)` |
| `ax.text(x, y, s)` | `chart.text(x=x, y=y, label=s)` |
| `ax.arrow(...)`, `ax.hlines(y, xmin, xmax)` | `chart.segment(x=("x0", "x1"), y=("y0", "y1"), caps=hg.Caps(end="arrow"), data=moves)`: a row per arrow or bar, from one place to another ([Segments](../marks.md#segments)) |
| `plt.subplots(1, 2, width_ratios=[2, 1])` | `left, right = chart.columns([2, 1])`, then `left.panel("a").line(...)` |
| `plt.subplot_mosaic([["a", "c"], ["b", "c"]])` | `cells = chart.mosaic([["a", "c"], ["b", "c"]])` |
| `ax.inset_axes(...)`, `indicate_inset_zoom` | `panel.inset("detail", width=hg.Fraction(0.35), height=hg.Fraction(0.35), indicator=True)` |
| `ax.twinx()` | `hg.Chart(data, y_right=hg.AxisOptions(...))`, marks with `axis="right"`; a third axis and more: `y_axes=[hg.NamedYAxis("rate", side="right")]`, marks with `axis="rate"` |
| `fig.legend(ncol=3, loc="lower center")` | `legend=hg.LegendOptions(columns=3, place=hg.Place(side="bottom", align="center"))` |
| `fig.colorbar(m, label="°C")` | `guides=[hg.colorbar(title="°C")]` |
| `HourLocator(interval=6)`, `MultipleLocator(10)` | `hg.AxisOptions(ticks=hg.Ticks(every="6 hours"))`, `hg.Ticks(every=10)` |
| `WeekdayLocator(byweekday=SU)` | `hg.Chart(data, week_start="sun", x=hg.AxisOptions(ticks=hg.Ticks(every="week")))`: weeks, their bins, `break_by="week"`, and calendar heatmaps start on Sundays ([Weeks and quarters](../axes-and-legends.md#weeks-and-quarters)) |
| `MaxNLocator(integer=True)` | `hg.AxisOptions(ticks=hg.Ticks(finest=1))`; on time axes `hg.Ticks(finest="month")` keeps automatic ticks on month starts ([How fine automatic ticks go](../axes-and-legends.md#how-fine-automatic-ticks-go)) |
| `DateFormatter("%H:%M")`, `StrMethodFormatter("{x:,.2f}")` | `hg.Format(time="%H:%M")`, `hg.Format(number=",.2f")` |
| `ConciseDateFormatter` (its offset) | Time axes' default labels: the first says its year and day, as "Mar 10, 2024, 09:00 · 10:00 · 11:00" ([Time labels](../axes-and-legends.md#time-labels)); `hg.TickLabels(context=False)` leaves it plain |
| `MaxNLocator(prune="both")` | `guides=[hg.axis("x", labels=hg.TickLabels(ends="hide"))]`: end labels crossing the chart's edge are left out with their tick marks, their grid lines kept |
| `ax.set_xlim(...)` | `hg.Chart(data, x=hg.AxisOptions(domain=(low, high)))`; helpers use `x_axis` |
| Categories in a set order along an axis | `hg.AxisOptions(domain=["North", "South", "East"])`: each listed category keeps its band, the others follow ([How bands are ordered](../axes-and-legends.md#how-bands-are-ordered)) |
| `fig.savefig(path)` | `chart.save(path)` |
| `linewidth`, `linestyle`, `alpha` | `stroke_width`, `dash` (`"-"`, `"--"`, `":"`, `"-."`), `opacity` |
| `marker`, `markersize` | `symbol`, `radius` (CSS pixels); lines take `markers=True` |
| `color`, `edgecolor`, `facecolor` | `color` (a CSS color or a column), `stroke`, `fill` |
| `cmap`, `vmin`/`vmax` | `colors="viridis"`, `color_domain=(low, high)` |
| `zorder` | Marks draw in the order added |

Unknown options that are common matplotlib names suggest the Herceg
option. There is no pyplot state, format strings (`"ro--"`), arrows joining
text to a point, second x scale (`twiny`), formatter callbacks (write an
`hg.Format` pattern), or artist and transform API.

## Where to go next

| Topic | Guide |
| --- | --- |
| Line, area, bar, point, heatmap, annotations | [Marks](../marks.md) |
| Histograms, box plots, violins, contours | [Statistical charts](../statistical-charts.md) |
| Seaborn-style statistics in one call | [herceg.express](express.md) |
| Pies, treemaps, Sankey, networks | [Hierarchy and flow](../hierarchy-and-flow.md) |
| Maps; 3D; candlesticks | [Maps](../maps.md), [3D](../three-dimensional.md), [Financial](../financial-charts.md) |
| Facets, subplots, insets | [Layout](../layout.md) |
| Axes, legends, colorbars | [Axes and legends](../axes-and-legends.md) |
| Columns' labels, formats, mappings, and thresholds | [Field displays](../fields.md) |
| Colors, themes, styles | [Styling](../styling.md) |
| Zoom, brush, sync, tooltips | [Interaction](../interaction.md) |
| HTML, SVG, PNG, PDF, web pages | [Output](output.md), [Export](../export.md) |
| Live notebook charts, Streamlit | [Notebooks and Streamlit](notebooks-and-streamlit.md) |

## Limits

- Static output (a cell's value, HTML files) neither updates nor talks
  back; use `chart.widget()`. Web fragments report to the page, but the
  server cannot update a chart it sent.
- A widget has no `to_png()` of what it shows; `chart.to_png()` draws the
  chart as Python built it.
- Live charts need a running kernel; where widgets are not rendered
  (GitHub, nbviewer) they show nothing. They are tested in JupyterLab 4;
  Notebook 7, VS Code, and Colab support anywidget but are not tested here.
- Separate widgets do not share a row selection channel (each loads its
  own engine); link them from Python:
  `a.on_row_selection(lambda picked: setattr(b, "row_selection", picked))`.
  Live charts refuse to bind row selections of a derived table.
- Python keeps a live chart's data so later browsers can draw it, and
  `append` copies the read columns on each call.
- A point's `row` is its position when the browser reported it; with
  `max_rows`, rows dropped before the callback runs renumber the rest.
- Express plots drawn in a panel of another chart do not compute again in
  a live chart. They take tables, not `hg.ordered_table` or `hg.row_view`, which go
  to `hg.Chart`.
- In Streamlit, a chart that changes between runs is sent whole, engine
  included (about 640 KiB gzipped); unchanged charts are not resent. Hover
  is not reported, nor pan and zoom without `on_viewport`.
- Pivots and grids are TypeScript only. `hg.row_view`, `hg.group_rows`, and
  `hg.row_totals` send a question for the browser to answer; Python does
  not compute their rows. Each chart's views follow the channels of its
  own copy of the data, so separate charts filter each other only where a
  page loads their specs over one table and store.
