# Statistical charts with herceg.express

`herceg.express` makes Seaborn's statistical charts in one call. It
computes their statistics with NumPy and returns an ordinary `hg.Chart` of
Herceg's marks, so the result displays, saves, and runs in notebooks and
Streamlit like any other chart.

- [Functions](#functions)
- [Arguments](#arguments)
- [Estimates and intervals](#estimates-and-intervals)
- [Lines by size and style](#lines-by-size-and-style)
- [Shapes by series](#shapes-by-series)
- [Regression](#regression)
- [What was computed](#what-was-computed)
- [Plots in panels](#plots-in-panels)
- [New data](#new-data)
- [Differences from Seaborn](#differences-from-seaborn)

```python
import numpy as np
import herceg.express as hx

# The data are Seaborn's examples: tips = seaborn.load_dataset("tips"), and so on.
hx.barplot(tips, x="day", y="total_bill", series="sex", estimator=np.median)
hx.lineplot(fmri, x="timepoint", y="signal", series="region", style="event", errorbar=("se", 1))
hx.pointplot(fmri, x="timepoint", y="signal", units="subject")  # repeated measures
hx.regplot(tips, x="total_bill", y="tip", order=2, facet_column="smoker")
hx.regplot(titanic, x="age", y="survived", logistic=True)
hx.histplot(penguins, x="flipper_length_mm", series="species", kde=True)
hx.kdeplot(geyser, x="waiting", y="duration", levels=5, thresh=0.1, filled=True)
hx.jointplot(penguins, x="bill_length_mm", y="bill_depth_mm", kind="hist")
hx.jointplot(penguins, x="bill_length_mm", y="bill_depth_mm", kind="hex")
hx.swarmplot(tips, x="day", y="total_bill", series="sex", dodge=True)
hx.boxenplot(diamonds, x="clarity", y="carat")
hx.pairplot(penguins, series="species", kind="reg")
hx.clustermap(flights_wide, z_score=1)
```

## Functions

| Function | Computes | Draws |
| --- | --- | --- |
| `barplot`, `pointplot` | An `estimator` per category, and an interval | Bars, or points joined by lines, with error bars dodged by `series` |
| `lineplot` | The estimate and interval at each x (or y), or a line per unit | Lines with bands (`error_style="band"`) or error bars, a line per level of `series`, `size`, and `style` |
| `regplot`, `lmplot` | Polynomial, logistic, robust, log-x, or lowess fits with bootstrap bands | Points (or binned estimates), fit lines, bands |
| `residplot` | Residuals of a polynomial or robust fit, optionally a lowess line | Points around a rule at 0, in one `color` |
| `histplot` | Seaborn's bin edges, in the column's units on a log axis too (`hg.histogram` bins by ratios there); KDE overlays scaled to them | The [histogram mark](../statistical-charts.md#histograms) as bars, steps, or polygons; 2D cells for x and y |
| `kdeplot` | Gaussian kernel densities, 1D or 2D; Seaborn's contour levels | Lines or filled areas; contour lines or bands |
| `ecdfplot` | The empirical distribution | Step lines |
| `rugplot`, `stripplot`, `swarmplot` | Swarm packing | Rug ticks; jittered points; packed swarms |
| `boxplot`, `boxenplot`, `violinplot` | Quartiles, letter values, densities | The box plot, boxen, and violin marks |
| `pairplot`, `jointplot` | Bins, densities, fits | Subplots of scatter plots, fits, contours, or 2D histograms (`kind`), with marginals; `jointplot(kind="hex")` counts rows in hexagons |
| `clustermap` | Hierarchical clustering of rows and columns, or linkages given | A reordered heatmap with [dendrograms](../statistical-charts.md#dendrograms), strips of row and column colors, masked cells |

SciPy is optional (`pip install 'herceg[stats]'`): `clustermap` uses its
clustering when installed and the same agglomeration in NumPy otherwise.
Logistic and robust fits run in NumPy; statsmodels is not needed. Results
are checked against Seaborn, SciPy, and statsmodels in the test suite.

## Arguments

Arguments are keyword-only after the data. What express shares with
Herceg takes Herceg's names:

| Argument | Means |
| --- | --- |
| `x`, `y` | Columns. Densities and ECDFs of `y` alone run along y. |
| `series` | A category column splitting the plot's marks into series in one legend group, so a series' bars and error bars share an entry. |
| `order`, `series_order` | Which levels, in which order; other rows are left out. For `regplot` and `residplot`, `order` is a polynomial's degree instead, 1 to 100. |
| `palette` | A list of colors. |
| `facet_row`, `facet_column` | Facet the chart, each panel with statistics of its own. Not for `pairplot`, `jointplot`, `clustermap`, `residplot`. |
| `weight` | A column of weights from 0 up, in histplot, kdeplot, ecdfplot, regplot, barplot, pointplot, and lineplot. |
| `normalize`, `element`, `common_norm` | histplot's, as the histogram mark takes them. |
| `whiskers`, `outliers`, `depth`, `inner`, ... | The box plot, boxen, and violin marks' options. |
| `dodge`, `filled` | barplot's, boxplot's, boxenplot's, and violinplot's: series side by side (`"auto"`, the default, where some category holds two series or more; `False` overlaps them in the middle of the category), and `filled=False` for outlines in the series' colors (histplot's and kdeplot's `filled` too). |
| `jitter` | stripplot's spread as a fraction of the band (`True` is 0.5; `hg.Jitter` brings a seed). |
| `z_index`, `encode`, `labels` | Passed to the mark drawing the plot's result (barplot's bars, lineplot's lines, ...). |
| Chart options | `title`, `width`, `height`, `theme`, `x_axis`, `scales`, `legend`, `guides`, `inspection`, `tooltip`, `fields`, ... as the one-call helpers take them: `guides=[hg.axis("x", labels=hg.TickLabels(ends="hide"))]` leaves out end labels crossing the chart's edge ([Axes and legends](../axes-and-legends.md#labels-at-the-charts-edge)). |

Statistical options keep Seaborn's names: `estimator`, `errorbar`,
`n_boot`, `bw_method`, `bw_adjust`, `cut`, `density_norm`, `ci`,
`multiple`, `shrink`, `thresh`, `pthresh`, `pmax`, `expand_margins`,
`linestyles`, `warn_thresh`, `warn_singular`, and so on.

```python
groups = {"groups": hg.OrdinalScale(map={"control": "#7f7f7f", "treated": "#d62728"})}
hx.lineplot(fmri, x="timepoint", y="signal", series="subject", scales=groups,
            encode=hg.Encodings(color=hg.Channel(field="group", scale="groups")))
hx.barplot(tips, x="day", y="tip", labels=True, z_index=1)
```

- `fields` ([Field displays](../fields.md)) names columns and writes their
  values: with it, express titles its axes and names a single series by
  the column's label (`hg.LabelPart(label=column)`), so a line and its
  error band still share one legend entry when the label changes.
- `encode` reads the data's columns and the plot's x, y, and series as
  drawn, never a value it computes. Where the plot summarizes groups, a
  column it reads must have one value per group; otherwise it is refused
  with what to do instead.
- Rows missing a value the chart uses are left out, and the chart's
  description says how many.
- Value axes beside y are chart options too: `y_right` and `y_axes`
  ([More value axes](../axes-and-legends.md#more-value-axes)), with their
  views, limits, and brushes (`viewport`, `limits={"y_axes": ...}`,
  `selection`). The plot draws on y; marks added to the chart it returns
  name the others:

```python
chart = hx.barplot(months, x="month", y="revenue",
                   y_axes=[hg.NamedYAxis("rate", side="right")], zoom="xy")
chart.line(data=months, x="month", y="rate", axis="rate")
```
- `swarmplot` packs points in the browser at the drawn size, and warns as
  Seaborn does when more than `warn_thresh` (5%) of a category's points
  cannot be placed, from the same layout run at the chart's `width` and
  `height`.

## Estimates and intervals

| Option | Values |
| --- | --- |
| `estimator` | `"mean"`, `"median"`, `"sum"`, `"min"`, `"max"`, or a function of a group's values returning one number |
| `errorbar` | `("ci", 95)` bootstrap percentile interval; `("pi", 50)` percentiles of the values; `("se", 1)`, `("sd", 1)` multiples about the estimate; a function returning `(low, high)`; `None` |
| `n_boot` | Resamples (1,000) |
| `seed` | 0 by default; `None` draws one and records it |
| `units` | Sampling units of repeated measures: `("ci", ...)` resamples units then rows in barplot, pointplot, and regplot; lineplot draws a line per unit |

Each group's resampling draws indices as Seaborn's `bootstrap` does, so a
seed gives Seaborn's intervals exactly. Groups of one value have no
interval. Resampling, densities, and fits work in chunks of about 8 MiB.
In the [benchmarks](../../comparison.md#statistical-charts), 1,000
resamples of 100,000 values peak at 3.1 MiB of Python memory for means
and 4.6 MiB for medians.

## Lines by size and style

`lineplot` draws a line per level of `series`, `size`, and `style`
together, as Seaborn does: `series` sets the lines' colors, `size` their
widths, and `style` their dashes, each with a legend.

```python
hx.lineplot(fmri, x="timepoint", y="signal", series="region", style="event")
hx.lineplot(dots, x="time", y="firing_rate", size="coherence", sizes=(1, 6))
```

| Option | Values |
| --- | --- |
| `sizes` | Widths in pixels: `(smallest, largest)` (half to twice the theme's line width by default), a list per level, or a dict by level |
| `size_norm` | `(low, high)`: the values mapped onto the ends of `sizes`; others are clipped |
| `size_order`, `style_order` | Which levels, in which order |
| `dashes` | `True` (Seaborn's dashes), `False` (solid lines, still apart), or a list or dict of dashes: `""` for solid, lengths on and off in line widths such as `(4, 1.5)`, or `"--"`, `":"`, `"-."` |

A number `size` column takes widths linearly by value; a category column,
widths evenly spaced from the widest. Dashes scale with each line's width,
as Matplotlib's do. `orient="y"` runs the lines along y, estimating x at
each y.

## Shapes by series

`markers` tells series apart by shape as well as by color, for print and
for readers who do not see the colors. `lineplot`, `pointplot`, `regplot`,
`stripplot`, `swarmplot`, `pairplot`, and `jointplot` take it:

```python
hx.lineplot(fmri, x="timepoint", y="signal", series="region", markers=True)
hx.pointplot(tips, x="day", y="tip", series="sex", markers=["circle", "square"])
hx.pairplot(penguins, series="species", markers={"Adelie": "o", "Chinstrap": "s", "Gentoo": "^"})
```

| `markers` | Draws |
| --- | --- |
| `True` | The [point mark's](../marks.md#points) eight shapes in turn, starting again with a ninth level |
| A list | A shape per series level, in their order |
| A dict | A shape by level |
| One shape | Every point in it |

A shape is a name of the point mark's (`"square"`) or Matplotlib's code for
one (`"s"`). The legend's entries show the shapes. Like its color, a level's
shape stays the same when a filter leaves other categories of a pandas
categorical without rows. So a list or a dict gives a shape to each of the
column's categories, those without rows too; drop them with pandas'
`remove_unused_categories()`. `pointplot`'s `linestyles` counts them the
same.

`lineplot` draws no points without `markers`, and with `style` the shapes
follow that column, as the dashes do. Where `style` names the series'
column, one legend shows color, dash, and shape. `kdeplot`, `ecdfplot`, and
`histplot` draw curves without points of their own, so they take no
`markers`.

## Regression

`regplot` fits per series and panel:

| Option | Fit |
| --- | --- |
| `order` | Least-squares polynomial of degree 1 to 100 (weighted by `weight`), refused where floats cannot tell its terms apart, often from 20 to 30 up |
| `logistic=True` | Logistic regression of outcomes from 0 to 1 (as statsmodels' GLM, IRLS) |
| `robust=True` | Huber's T line, the scale re-estimated by the MAD each pass (as statsmodels' RLM) |
| `logx=True` | A line in log x |
| `lowess=True` | Locally weighted line, no band; `delta` speeds it up (10,000 rows: about 0.8 s at `delta=0`, 10 ms at 1% of the x range) |

- `x_estimator` and `x_bins` draw estimates of y at each x or bin instead
  of points, with intervals per `x_ci`; the fit uses every row.
- `x_partial` and `y_partial` remove the linear effect of other columns.
- Read predictions from the `"fit"` table of `hx.statistics(chart)`, the
  curve as drawn. Its `"coefficients"` of powers of x are for reports: those
  of high powers can be too poorly scaled to give the curve back, above all
  where x is far from zero.
- `fit_reg=False`, `scatter=False`, and `truncate=False` (fit over the
  whole x range) as in Seaborn. `x_jitter` and `y_jitter` are refused:
  they would move points off the values tooltips read.

## What was computed

The chart's description ends with what was computed: the estimator and
method, resamples and seed, bandwidth rule, and rows left out.
`hx.statistics(chart)` returns the same, with the computed tables as NumPy
arrays:

```python
chart = hx.barplot(tips, x="day", y="tip", seed=3)
stats = hx.statistics(chart)
stats.seed, stats.tables["estimates"]["low"]
```

## Plots in panels

Functions that draw one plot (all but `pairplot`, `jointplot`, and
`clustermap`) take `panel=`, a panel of another chart's
[layout](../layout.md#subplots), and draw there. A panel holds one express
plot; options of the whole chart are refused there.

```python
dashboard = hg.Chart(tips, height=500)
left, right = dashboard.columns([2, 1])
hx.barplot(tips, x="day", y="tip", seed=3, panel=left.panel("tips"))
hx.histplot(tips, x="total_bill", panel=right.panel("bills"))
hx.statistics(dashboard, panel="tips").seed
```

## New data

An express chart remembers its call. `hx.recompute(chart, data)` makes the
chart again from new rows with the same arguments and seed, and adds again
marks added afterwards (`.rule(y=0)`). Bootstrap work of groups whose
values and options did not change is reused: appending one timepoint to a
lineplot of 1,000 timepoints resamples one group.

```python
chart = hx.lineplot(signals, x="time", y="value", series="sensor")
chart = hx.recompute(chart, signals_now)
```

- **Widgets.** `chart.widget()` of an express chart takes the function's
  data: `live.append(rows, max_rows=...)` and `live.replace(rows)` compute
  the chart again, keeping zoom, selection, legend state, and
  `live.update(...)` changes. Pair, joint, and cluster maps refuse widgets.
  See [Notebooks](notebooks-and-streamlit.md#live-charts).
- **Streamlit.** A rerun with the same data and seed makes the same chart,
  which Streamlit leaves alone; new data remounts it with its zoom and
  brush. Keep the chart in `st.session_state` and refresh it with
  `hx.recompute` to reuse bootstrap results across reruns.

Timings of express charts against Seaborn are in the
[comparison](../../comparison.md#statistical-charts).

## Differences from Seaborn

| Seaborn | herceg.express |
| --- | --- |
| `hue`, `hue_order`, `row`, `col` | `series`, `series_order`, `facet_row`, `facet_column` |
| `stat` (`"proportion"`) | `normalize` (`"probability"`) |
| `weights`, `whis`, `showfliers`, `k_depth`, `outlier_prop`, `fill`, `kde_kws`, `err_style`, `gridsize` | `weight`, `whiskers`, `outliers`, `depth`, `outlier_proportion`, `filled`, `kde_options`, `error_style`, `grid_size` |
| Swarm `size` in points | `radius` in pixels |
| Strip `jitter` as half-width in category spacing | A fraction of the band |
| A new random seed each call | Seed 0 unless given |
| Any pandas aggregation by name | `"mean"`, `"median"`, `"sum"`, `"min"`, `"max"`, or a function (given NumPy arrays) |
| `common_norm` on | Off unless asked for |
| `violinplot` densities drawn exactly | Seaborn's densities in `hx.statistics`; the browser draws them by linear binning, within a percent of the peak while grid points are at most a third of a bandwidth apart. Further apart, each point shows the density's average around it, where Seaborn's value at the point depends on where the grid falls; `grid_size` at most 512 |
| `violinplot(inner="stick")`, `"point"` | `inner="box"`, `"quartiles"`, `"none"`; `split=True` halves share the category's center whatever `dodge` says |
| `kdeplot(multiple="stack")` stacks the last series lowest | Series stack in their order from the baseline up; a series hidden from the legend leaves the stack |
| `rugplot(expand_margins=True)` widens margins by twice the rug's height, a share of the axes | Keeps the rug's `length` in pixels clear at each end of the other axis, as its padding |
| `histplot(common_bins=False)` | Not available: series share their bins |
| `jointplot(kind="hex")` | Hexagons counting rows, with marginal histograms; hexagons across x are the mean of the strips' bin counts, rounded down, from `bins` (`"auto"` by default). Seaborn uses Freedman–Diaconis counts capped at 50 per axis and makes a color map from `color`; Herceg uses the hexbin mark's default color ramp. |
| `x_jitter`, `y_jitter` | Refused |
| Line `sizes` in points | Widths in pixels |
| `pairplot(size=)`, Seaborn's old name for `height` | `height`, the whole chart's in pixels |
| `marker`, `markers` as Matplotlib's codes | `markers`: a shape's name (`"square"`), or the codes `"o"`, `"s"`, `"^"`, `"v"`, `"D"`, `"d"`, `"+"`, `"P"`, `"x"`, `"X"`, `"*"` |
| `lineplot(markers=)` shapes by `style` only | By `style`, or without one by `series` |
| Clustermap colors as any Matplotlib color, missing ones white | Hex, CSS names, or RGB tuples from 0 to 1; missing ones leave their cells empty |

Also: `("se", k)` takes the mean only; weights take the mean and `("ci",
...)` only; weights and units together are refused (Seaborn ignores
units). `pointplot` dodges with grouped bars' arithmetic. Swarms pack about as tightly, not point for point alike.
`histplot` draws densities over layered series only, and its 2D form
takes no `series` or `cbar`; with facets, `pthresh` and `pmax` are
resolved over every panel's cells together. Bivariate `kdeplot`s take no
`series`, and with facets resolve levels over every panel together.
Outlined (`filled=False`) plots keep solid legend swatches. `pairplot`
gives the diagonal its own y scales, and its `"kde"` and `"hist"` kinds
take no `series`; its `"reg"` kind draws regplot's defaults (95% bands of
1,000 resamples, seed 0). `jointplot` takes no `series` with `"kde"`,
`"hist"`, or `"hex"`; its hex kind records both strips' edges and the
hexagon count across in `hx.statistics(chart).tables` (`"x edges"`,
`"y edges"`, and `"hex bins"`, whose `"across"` column holds the count).
`jointplot`'s `space` is a share of the chart's size, where Seaborn's is of
its axes'. `lineplot`'s size and style legends
are legends of their own (`hg.legend`), placed as the chart's `legend`
option says, beside the series' colors; their entries explain the widths
and dashes, and clicking them hides nothing (the series' entries hide
their lines). Boxen levels are shaded by fill opacity.
