# Output from Python

Saving charts as HTML, SVG, images, and PDF; errors; and charts in the web
pages a Python application serves (Flask, Django, FastAPI).

- [Saving and showing](#saving-and-showing)
- [Errors](#errors)
- [Static export](#static-export)
- [Web pages](#web-pages)
- [Flask, Django, and FastAPI](#flask-django-and-fastapi)

## Saving and showing

```python
chart  # displays in Jupyter, JupyterLab, and VS Code
chart.show()  # notebook display, or a browser tab outside notebooks
chart.save("chart.html")  # a self-contained page: the engine and data embedded
chart.save("chart.svg")
chart.save("chart.png")  # the chart's size at 96 dpi
chart.save("figure.jpg", size=(6, 4), unit="in", dpi=300)
chart.save("chart.pdf")
hg.save(chart, "chart.webp", dpi=192)  # the same dispatch as chart.save
chart.to_html(full_page=False)  # a <div> and scripts, the engine in them
hg.save([latency, throughput], "report.html")  # several charts, the engine once
hg.to_html([latency, throughput])  # the same page as text
chart.to_spec()  # (spec dict, list of binary buffers)
hg.spec_schema()  # the spec's JSON Schema, a dict (see Export, editors)
chart.to_snapshot(id_prefix="latency")  # markup a web page hydrates
chart.widget()  # a live notebook chart
```

- HTML and notebook output embed the engine, so they work offline: about
  0.6 MB for a file or a notebook's cell, compressed, with the marks and
  features the chart uses. Columns that shrink by a quarter or more are
  compressed too (a million-point line of times and rounded values is about
  8 MB, not 23). The chart is drawn before the page's `load`
  event, so programs that print or photograph pages catch it.
- Under a Content Security Policy, HTML output needs
  `script-src 'unsafe-inline'`, or `script-src 'nonce-...'` with that nonce
  put on each of its `<script>` tags. Hashes of those scripts are not
  enough, as they add the engine's own, unless the policy has
  `'strict-dynamic'` too. The chart draws at its size under any
  `style-src`. Pages that allow scripts only from their own origin can use
  [`herceg.web`](#web-pages).
  [Street maps](../maps.md#street-maps) need access to their tile service.
- **Several charts in one page.** `hg.to_html(charts)` and
  `hg.save(charts, "report.html")` put a list of charts one below the other
  in one self-contained page with the engine once: 200 small charts are
  about 1.6 MB, where 200 outputs of `to_html(full_page=False)` joined are
  125 MB. The page has the first chart's title and language; a chart in
  another language says so on its element. A printed page keeps each chart
  on one sheet. With `full_page=False`, the charts' elements and scripts
  come without the page, to put in one of your own. For pages an application
  serves, [`herceg.web`](#web-pages) loads the engine from its own files.
- `save` picks the format by extension (`.html`, `.svg`, `.png`, `.jpg`,
  `.jpeg`, `.webp`, `.pdf`).
- `to_spec()` writes `version: 1` and the writer, `generator: {"name":
  "herceg", "version": hg.__version__, "language": "python"}`, which an
  older engine names when it refuses a spec of a later version. Specs load in
  every later release; a snapshot hydrates only in the release that wrote
  it ([Compatibility](../../compatibility.md#mixing-releases)).
- Live notebook charts and Streamlit: see
  [Notebooks and Streamlit](notebooks-and-streamlit.md).

## Errors

What Herceg refuses raises `hg.ChartError`, a `ValueError` with the
engine's fields in Python's spelling.

```python
try:
    chart.to_svg()
except hg.ChartError as error:
    print(error.code, error.path)  # series-varies marks[0].color
```

| Field | Is |
| --- | --- |
| `code` | `"unknown-field"`, `"field-type"`, `"series-varies"`, `"invalid-option"`, `"unsupported"` (a valid option not drawn in that combination, with what to give instead), ... |
| `path` | Where, in Python's names: `marks[1].color`, `theme.tokens.palette`, `charts[1].x.padding.px` |
| `mark`, `panel`, `phase` | Which mark and panel, and when |
| `info()` | All of them as a dict |

**When.** Columns, kinds, and series are checked as each mark is added
(`chart.line(x="t", y="p90")` raises at once, listing the columns the data
has); references as the chart is output; what only the engine can check
(rows `hg.derive` makes) as it draws SVG, PNG, or PDF. A chart that cannot
draw in HTML, a notebook, a widget, or Streamlit shows a box in its place
saying why.

**What.** Values of the wrong type are refused at their place among nested
options; option objects refuse as they are made (`hg.Tokens(palette=5)` at
`palette`); outputs and layouts refuse at their own arguments
(`to_png(dpi=None)` at `dpi`). Lists accept tuples, NumPy arrays, and
pandas or Polars Series (by position); iterators are refused where a list
goes, since checking would use them up. NumPy scalars, fractions, and other
real numbers are taken as Python numbers. An unknown keyword is a
`TypeError` naming what was likely meant, including common matplotlib names.

## Static export

SVG, PNG, JPEG, WebP, and PDF need the `export` extra (`pip install
'herceg[export]'`). The settings are the [Export guide](../export.md)'s, in
Python's spelling:

```python
svg = chart.to_svg(sizing="fluid", preserve_aspect_ratio="none", stroke_scaling="fixed")
jpeg = chart.to_image(format="jpeg", size=(16, 10), unit="in", dpi=150, quality=90)
png = chart.to_png(dpi=192, fonts=fonts)
pdf = hg.to_pdf([latency, throughput], page_size="A4", title="Report", fonts=fonts, fallback=["Symbols"])
hg.save([latency, throughput], "report.pdf", page_size="A4")  # a page per chart
```

| Output | Made by |
| --- | --- |
| SVG | The engine's DOM-free renderer in an embedded V8 (`mini-racer`): the browser's chart, with Helvetica estimates for text unless `fonts` are given. |
| PNG, JPEG, WebP | That SVG rasterized by `resvg` (system fonts by default, only the given faces with `fonts`) and encoded by Pillow. |
| PDF | The engine's `renderToPDF` in the same V8. |

- SVG, the images drawn from it, and HTML omit
  [characters XML 1.0 forbids](../export.md#exporting-a-chart) from
  markup. For example, `"A\x00B"` reads as `"AB"`. In the URLs
  `herceg.web` writes they become U+FFFD instead, so the parts of a path
  stay apart. The spec and data keep the original value. Supplied fonts
  must cover the original text.
- `fonts=` is a mapping of family to a path or bytes, or to `{"normal":
  ..., "bold": ...}` ([Fonts](../export.md#fonts)). `fallback` and
  `missing_glyph` are PDF only; for SVG and PNG, put covering families in
  the theme's font.
- A widget has no `to_png()` of what it shows: Python draws the chart as
  it built it (configured domains, not a zoom made in the browser).
- Express charts export like any other.
- A chart's [street map](../maps.md#street-maps) (`basemap=hg.Basemap(...)`)
  is drawn where the chart runs in a browser (HTML, notebooks, widgets,
  Streamlit, `herceg.web`) and left out of static exports, which fetch
  nothing and report it (`omitted_layers == ("basemap",)`).
- `report=True` on `to_svg`, `to_image`, `to_png`, `to_pdf`, and
  `hg.to_pdf` returns `hg.ReportedOutput`: the output as `.output`, and as
  `.reports` an `hg.OmissionReport` per chart (per page in PDF) of what its
  marks left out ([What charts leave out](../data.md#what-charts-leave-out)).
  `hg.Chart(..., omission_caption=True)` writes the same under the plot.
  `chart.omissions()` returns the same `hg.OmissionReport` without
  drawing an export, as `to_svg(report=True)` reports it at the same size. The
  engine lays the chart out at its size with estimated text, as an export
  does, needing no fonts.

```python
exported = chart.to_svg(report=True)
for mark in exported.reports[0].marks:
    for omission in mark.omissions:
        print(mark.mark, omission.reason, omission.count, omission.field)
```

- `to_svg(report="items")` returns `hg.SvgItemOutput`, adding `.items`:
  each item the SVG draws that a click can name (its
  [`kind`](../export.md#kinds-of-items) says what it is), as an
  `hg.DrawnItem` carrying what a click on it carries in a browser: `key`,
  `series_key` and `series` (an `hg.SeriesReference`, for marks with an
  `id`), `rows` (a tuple of positions in the mark's data a click selects),
  and `box`, in the SVG's viewBox units, and `row_table`, which of the
  mark's tables the rows are of ("nodes" for a network's nodes). `.unlisted` is always a tuple of
  `hg.UnlistedMark(panel, mark, mark_id, type, reason)`, empty for a complete
  account. Crowded bars and candles, pixel-sampled or GPU points,
  histograms drawn as steps or polygons, and marks that do not fit in
  5,000 items or 50,000 row references in all are named there with a
  [reason](../export.md#marks-left-unlisted); the other marks' items are
  returned. Annotations and hidden marks have no entry.

```python
for item in chart.to_svg(report="items").items:
    print(item.kind, item.key, item.series, item.rows, item.box)
```

## Web pages

`herceg.web` puts charts in pages without repeating the engine in each:
the page loads the engine once, and each chart is a fragment holding its
spec and data, or naming a route that returns them.

```python
from herceg import web

head = web.assets(base_url="/static/herceg", nonce=nonce)  # once per page
body = web.fragment(chart, id="latency", nonce=nonce)  # each chart

@app.get("/charts/requests.bin")
def requests_data():
    return Response(web.payload(requests_chart()), mimetype="application/octet-stream")

web.fragment(requests_chart(), id="requests", data_url="/charts/requests.bin")
```

| Function | Does |
| --- | --- |
| `web.assets(base_url, nonce=None)` | Tags loading the engine from where the application serves `web.manifest()`'s files (`web.manifest().directory`; `web.asset_path(name)` finds one). |
| `web.fragment(chart, id=None, nonce=None, data_url=None)` | An element the script mounts, holding the chart's spec and columns (base64), or with `data_url` only its size and title. |
| `web.payload(chart)` | The spec and columns as one [binary payload](../export.md#payloads-and-page-fragments), which the browser views without parsing or copying. |

- **Caching.** Files are named by a hash of their content: serve them with
  `Cache-Control: public, max-age=31536000, immutable`. Ten fragments of a
  200-point line are about 49 KB of HTML; ten `to_html(full_page=False)`
  outputs are 6 MB, and `hg.to_html` of the ten, which needs no files
  served, 0.6 MB.
- **What a page downloads.** The engine once: 227 KiB gzipped in three files,
  with the series and annotation marks. Other marks, and features such as
  facets and row selections, load by family with the first chart that
  needs them, once per page
  ([which marks load together](../export.md#payloads-and-page-fragments)):
  13 KiB for segments, 30 KiB for matrices (heatmaps, contours,
  dendrograms), 44 KiB for distributions, 37 KiB for networks, 35 KiB for
  3D, and 50 KiB for layouts (pie to Sankey), with the code they share. The
  interaction controller follows each page's first frame. Serve every file
  `web.manifest().files` lists: a missing one fails the charts that need
  it, naming their mark.
- **Routes** are the application's: Herceg never adds one, so the
  application decides caching and access. A million-point line's payload
  is 16 MB. Over a slow network, a route may answer with
  `gzip.compress(web.payload(chart), 1)` and the header `Content-Encoding:
  gzip` (5 MB); on a fast one, compressing takes longer than it saves.
- **Mounting.** The script mounts every fragment when it loads and every
  one inserted later (HTMX swaps); removed fragments are destroyed. A
  replaced fragment mounts afresh, without its zoom or selection. Charts of
  separate fragments sync as charts of one page do.
- **Content Security Policy.** Fragments hold no script, and the page's one
  script is a file, so they work under `script-src 'nonce-...'` (with or
  without `'strict-dynamic'`), or `script-src` naming the origin that serves
  the files (`'self'`), without `'unsafe-inline'` or `'unsafe-eval'`. Hashes
  alone refuse it: its tag has no `integrity`. Give the nonce to `web.assets` and
  `web.fragment`, whose style element reserves the chart's size: a policy
  of styles by nonce (`style-src 'self' 'nonce-...'`) needs nothing else,
  even with `style-src-attr 'none'`, since the engine styles what it draws
  through the CSSOM ([Content security policies](../getting-started.md#content-security-policies)).
  `data_url` needs `connect-src`, and a [street map](../maps.md#street-maps)
  its tile server in `img-src`.
- Without JavaScript, a fragment says the chart needs it.

**Events.** Fragments dispatch `herceg:ready`, `herceg:error`,
`herceg:click`, `herceg:select`, `herceg:viewport`, `herceg:edge`,
`herceg:rowselection`, and `herceg:visibility`, with JSON details
([details](../export.md#payloads-and-page-fragments)). Python reads what a
page posts back: `web.selection`, `web.inspection`, and `web.viewport` give
`hg.BrushSelection` (and items and series), `hg.Inspection`, and `hg.Viewport`; `web.input_event`
(a `herceg:click`), `web.select_event`, `web.viewport_event`, `web.edge`,
and `web.visibility` read a whole `detail` as a widget's callbacks hear
it. Each raises `ValueError` for
anything else.

With HTMX, a form posts a chart's selection; a capture-phase listener fills
the field before HTMX sends it:

```html
<form hx-post="/summary" hx-trigger="herceg:select" hx-target="#summary">
  <input type="hidden" name="selection">
  {{ herceg_chart(chart, id="latency") }}
</form>
<script type="module" nonce="{{ nonce }}">
  document.addEventListener("herceg:select", (event) => {
    const field = event.target.closest("form")?.elements.namedItem("selection");
    if (field) field.value = JSON.stringify(event.detail.selection);
  }, { capture: true });
</script>
```

```python
@app.post("/summary")
def summary():
    selection = web.selection(request.form["selection"])
    ...
```

A page's own modules import the engine's script from `base_url` followed
by `web.manifest().entry`, for its JavaScript API (`getChart(element)`).

The server cannot update a chart it sent: send a new fragment.

## Flask, Django, and FastAPI

`herceg.flask.init_app(app, url_prefix="/_herceg")` (`pip install
'herceg[flask]'`) serves the engine's files, compressed and cached for good, and gives
templates `herceg_assets(nonce=None)` and `herceg_chart(chart, id=None,
nonce=None, data_url=None)`:

```python
from flask import Flask, render_template
from herceg.flask import init_app

app = Flask(__name__)
init_app(app)


@app.get("/")
def index():
    return render_template("index.html", chart=hg.line(df, x="time", y="latency"))
```

```jinja
{# templates/index.html #}
<head>{{ herceg_assets() }}</head>
<body>{{ herceg_chart(chart, id="latency") }}</body>
```

Under a Content Security Policy, pass the page's nonce to both,
`herceg_assets(nonce=g.nonce)` where the application keeps it in `g`; a
nonce that is not base64 text is refused.

Fragments and tags are safe for Jinja's and Django's templates (the
`__html__` protocol), so they need no `|safe`.

- **Django.** List `web.manifest().directory` in `STATICFILES_DIRS` (as
  `("herceg", web.manifest().directory)`) and collect the files unchanged:
  a storage must not rewrite their hashed names.
- **Compression.** The files shrink to a third with gzip, which outside
  Flask is the server's to do: nginx's `gzip`, WhiteNoise's
  `CompressedStaticFilesStorage` for Django, or Starlette's
  `GZipMiddleware` for FastAPI.
- Keep a deployment's earlier files until pages opened before it are gone.

Complete apps: [Flask](../../../python/examples/flask_app.py) (a strict
policy, a chart from a route, HTMX posting a selection, charts added
later), [Django](../../../python/examples/django_app.py), and
[FastAPI](../../../python/examples/fastapi_app.py).
