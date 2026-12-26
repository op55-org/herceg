# Maps

Maps draw `geoshape` regions (choropleths) and `geopoint` points or bubbles
on one projection. The two share a chart with each other, not with other
marks.

- [A first map](#a-first-map)
- [Shapes and data](#shapes-and-data)
- [Regions and points](#regions-and-points)
- [Projections](#projections)
- [Street maps](#street-maps)
- [Zooming, panning, and lassos](#zooming-panning-and-lassos)
- [Readings and performance](#readings-and-performance)

## A first map

```ts
import { createChart, fromGeoJSON, geopoint, geoshape, table } from "herceg";

const countries = fromGeoJSON(await (await fetch("countries.geojson")).json());
const cities = table({ city: names, lon: longitudes, lat: latitudes, population });

createChart(element, {
  projection: "equal-earth",
  marks: [
    geoshape(countries, { labelField: "name", color: "gdp" }), // a choropleth
    geopoint(cities, { longitude: "lon", latitude: "lat", size: "population", labelField: "city" }),
  ],
});
```

```python
hg.choropleth(countries_gdf, "gdp", label_field="name", projection="equal-earth")
hg.choropleth(rates, "rate", geojson=counties, locations="fips")  # values joined to shapes
hg.scatter_geo(cities, "lon", "lat", size="population", label_field="city")
hg.Chart(countries, projection="natural-earth").geoshape(color="gdp").geopoint(
    "lon", "lat", data=cities, size="population")
```

## Shapes and data

Regions come from a geometry field: polygons and multipolygons in
longitude and latitude (degrees, WGS 84).

| Source | Reads |
| --- | --- |
| `fromGeoJSON(collection)` | A FeatureCollection: shapes in a `geometry` field (points in `longitude` and `latitude`), feature ids in `id`, each property in a field of its own. |
| `geometry(set, codes?)` | Packed arrays, as GeoArrow nests multipolygons (see [Specs](export.md#charts-from-specs)). |
| Python | GeoPandas GeoDataFrames, GeoJSON dicts, or columns of GeoJSON geometries or `__geo_interface__` objects (Shapely), without importing GeoPandas or Shapely. Shapes travel as packed binary arrays. |

- Rows hold codes into the shapes, so filtered and sorted derived tables
  share them, and appended rows name existing shapes by code.
- Edges are straight in longitude and latitude, as GeoJSON defines them;
  shapes crossing the antimeridian should be cut there (RFC 7946).
- Coordinates out of range are refused (projected data, for instance). In
  Python, a GeoDataFrame in a projected reference system is refused with a
  hint to `to_crs(4326)`.
- **Joining values (Python).** As in Plotly, `geojson=` with `locations=`
  and `feature_id_key=` (`"id"` or `"properties.<name>"`, compared as text,
  so leading zeros count) joins a dataframe's values to the features. Every
  feature is drawn; those no row names have no value.
- A live chart replaces a table of shapes whole rather than appending to
  it.

## Regions and points

| `geoshape` option | Means |
| --- | --- |
| `color` | A number field on a continuous scale (`colors`, `colorDomain`, `colorMidpoint`, `colorType`), or a category field, a palette color per value, whose legend grays regions out without moving the map. |
| `fill` | Regions without a value, or a map without `color` (the theme's grid color by default). |
| `stroke`, `strokeWidth` | Borders, in the background color, 0.75 px by default. |
| `geometry` | The geometry field, when the table has several. |
| `labelField` | A category field naming regions in tooltips and keyboard reading. |

| `geopoint` option | Means |
| --- | --- |
| `longitude`, `latitude` | Number fields. |
| `radius`, `size`, `radiusRange` | One radius (4 px), or area by a field (2 to 16 px by default, with a size key). |
| `series`, `color` | Series colors, a number field on a continuous scale, or a CSS color for every point. Map points refuse colors row by row. |
| `labelField` | Names points in tooltips and keyboard reading. |

Points are drawn at 0.8 opacity, ringed in the background color, largest
first so smaller points stay on top. Points missing an encoded value, or
beyond the projection's latitudes, are left out and counted ([what charts
leave out](data.md#what-charts-leave-out)), as are regions without a shape.

Legends name each layer's keys by its `id` and channel, as they do other
marks' ([Legends](axes-and-legends.md#legends)): a layer's `size` key, its
`color` ramp or categories, or the layer whole. Layers with the same key
share one. To leave the size key out and keep the rest:

```ts
createChart(element, {
  legend: { exclude: [{ mark: "cities", channel: "size" }] },
  marks: [
    geoshape(countries, { color: "gdp", id: "countries" }),
    geopoint(cities, { longitude: "lon", latitude: "lat", size: "population", id: "cities" }),
  ],
});
```

```python
hg.Chart(countries, legend=hg.LegendOptions(exclude=[hg.ScaleRef(mark="cities", channel="size")])) \
    .geoshape(color="gdp", id="countries") \
    .geopoint("lon", "lat", data=cities, size="population", id="cities")
```

## Projections

The chart's `projection` is a name or `{ type, centralMeridian?, parallels?,
fit? }` (Python `hg.Projection(type, central_meridian=, parallels=, fit=)`).

| Projection | |
| --- | --- |
| `"equal-earth"` (default) | Equal-area, for world maps. |
| `"natural-earth"` | A compromise for world maps. |
| `"mercator"` | Conformal; cut at 85.05° latitude. |
| `"equirectangular"` | Longitude and latitude as they are. |
| `"conic-equal-area"` | Albers' equal-area conic, for countries and continents. |

| Setting | Means |
| --- | --- |
| `centralMeridian` | The longitude at the center (0; for the conic, the middle of the data across the widest gap). Shapes are cut at the opposite meridian. |
| `parallels` | The conic's standard parallels (a sixth of the data's latitude span in from each end). |
| `fit` | `"data"` (default), `"world"`, or a box `[[west, south], [east, north]]` (west may lie east of east, crossing the antimeridian). Hiding categories does not change the fit. |

Edges are divided until they are drawn within a quarter pixel of their
projected curves, at any zoom.

## Street maps

The chart's `basemap` draws a street map under its maps: raster XYZ tiles
from a tile server, with the credit their licence asks for. The maps are
then drawn in Web Mercator, the tiles' projection: leave `projection` out
or make it `"mercator"` (another is refused). Mounted charts load the
tiles in the browser; static exports leave them out (below).

```ts
createChart(element, {
  basemap: {
    tiles: "https://tiles.example.com/{z}/{x}/{y}{r}.png",
    attribution: { text: "© Example contributors", url: "https://tiles.example.com/copyright" },
    maxZoom: 19,
  },
  marks: [geopoint(shops, { longitude: "lon", latitude: "lat", labelField: "shop" })],
  interaction: { zoom: true },
});
```

```python
hg.Chart(shops, zoom=True, basemap=hg.Basemap(
    tiles="https://tiles.example.com/{z}/{x}/{y}{r}.png",
    attribution={"text": "© Example contributors", "url": "https://tiles.example.com/copyright"},
    max_zoom=19,
)).geopoint("lon", "lat", label_field="shop")
```

A static export of this chart (an SVG, PNG, or PDF, from TypeScript or
Python) shows the shops without the street map and reports it left out;
the same chart in a page, a notebook, or Streamlit draws the tiles.

| Setting | Means |
| --- | --- |
| `tiles` | The tiles' address: `https://` or `http://`, or a path on the page's own server (`/tiles/{z}/{x}/{y}.png`; pages without one, such as saved files and notebook outputs, need a full address), with `{z}`, `{x}`, and `{y}` in its path or query. `{s}` (a subdomain, from `subdomains`) may start the host; `{r}` becomes `@2x` on high-density screens for servers with such tiles. |
| `darkTiles` | The same for dark themes (`tiles` unless given). |
| `attribution` | Required: `{ text, url? }`, the credit shown with the tiles. |
| `tileSize` | 256 (default) or 512 pixels. |
| `minZoom`, `maxZoom` | The tile levels the server has, 0 and 22 unless given (at most 30). |
| `fitMaxZoom` | Closest opening fit to data or a box, a whole level between `minZoom` and `maxZoom` inclusive. |
| `subdomains` | Names for `{s}`, such as `["a", "b", "c"]`; required with `{s}`. |
| `referrerPolicy` | The referrer policy of tile requests (the browser's unless given). Some tile servers ask for one: [OpenStreetMap's tile policy](https://operations.osmfoundation.org/policies/tiles/), for instance, needs a referrer. |
| `crossOrigin` | `"anonymous"` (default), `"use-credentials"`, or `null`: no CORS request, for tile servers that send no CORS headers (see below). |

Addresses are checked by their form: `http://` or `https://` followed by a
non-empty host part without `@`, or a path starting with exactly one `/`.
Spaces, control characters, and backslashes are refused, as are `#`
fragments in tile addresses (credit links may have them). Hosts, ports,
and `.` or `..` path segments are left to the browser's URL parser;
internationalized `xn--` hosts are accepted. Only `{z}`, `{x}`, `{y}`,
`{s}`, and `{r}` placeholders are accepted, with matching braces and all
of `{z}`, `{x}`, and `{y}` present. `{s}` may occur only once, as the host's
whole first label, and requires `subdomains`; without `{s}`, leave
`subdomains` out. Each subdomain is one ASCII label of letters, digits,
and inner hyphens, including `xn--` labels. Invalid settings are refused
at their path (`basemap.tiles`), and messages never repeat the address.
A chart without `geoshape` or `geopoint` marks refuses a
`basemap`, and a street map given to the projection
(`projection: { type: "mercator", tiles }`) is refused with a pointer to
`basemap`. In a spec the option is the same object, in JSON.

Python takes the same settings in snake_case (`hg.Basemap(tiles=...,
dark_tiles=..., cross_origin=...)`, or a mapping of them) and writes
`crossOrigin: null` as `cross_origin=False`: `None` leaves an option out
everywhere in Herceg's Python API, which here means `"anonymous"`.

For a cluster of shops a few streets apart, set `fitMaxZoom: 12` in `basemap`
(Python `fit_max_zoom=12`) to open no closer than level 12 around the
fitted view's center in Web Mercator. At that level a world spans
`tileSize × 2¹²` CSS pixels, independent of screen density. Wider fits
and `fit: "world"` stay as they are. You can still zoom in. Leave the
setting out for the full data or box fit.

**Drawing.** Each frame, every map panel shows the tiles of the level
its zoom and the screen's density call for (`{r}` tiles at a density of
1.5 or more), between the plot's background and the grid and marks, in
SVG and on Canvas alike; tiles still loading show the plot's background.
Panning and zooming draw the tiles already loaded at once and load the
others, the nearest the middle first, at most 6 at a time; 128 tiles, or
32 MiB of decoded images, stay loaded for panning back. Dark themes draw
`darkTiles`. A view needing more than 512 tiles across the chart's panels
takes a lower level, down to `minZoom`; one needing more even there shows
none and is reported (`layout-failed` at `basemap`). The chart loads the
code drawing tiles (about 5 KB compressed) the first time it draws a map
with a street map; other charts never load it.

**One world.** The map shows each place once. A world fit centers the
world in the plot, with the plot's background on either side when the
plot is wider. You can zoom out from a local fit to the whole world.
Panning stops before the world leaves the plot. With the default central
meridian, a view across the antimeridian shows the two edges of the world
apart. Set `centralMeridian: 180` to put the antimeridian in the middle
and the split at Greenwich.

**The credit** wraps in a strip below each map's plot. Herceg fits the
marks, a box or the world to the space above it. Panels without a street
map have no strip. If there is too little room for the whole credit and
a usable plot, the panel shows its marks without tiles and the chart
reports `layout-failed` at `basemap.attribution` once.

The credit uses the theme's text on its surface (black on white or white
on black where those contrast less than 4.5:1). Tab reaches the link.
It opens the `url` in a new tab without the opener or the referrer.
Presses on it do not pan the map.

**Failures.** The marks draw on the plot's own background whatever the
tiles do. Tiles that do not load (a server down, a CORS refusal, a page
policy) are reported once per source, as a `ChartError` with code
`load-failed` and path `basemap.tiles` (or `basemap.darkTiles`), to
`onError`, to `chart.on("error")` listeners, and as a `herceg:error`
event from pages' fragments; the credit's place shows "Base map did not
load.", and the description says it once. A source none of whose tiles
has loaded stops requesting once every tile of its first view has failed
(a view left before its tiles answered does not count), so a blocked
server is not asked again at every pan; changing the
`basemap` starts afresh. The code drawing tiles failing to load is
reported as `load-failed` at `basemap`.

**Tile servers.** Give the full credit the server asks for in
`attribution`. Follow the server's usage policy and prefer your own server
or a commercial one for heavy use.

Herceg requests tiles only while the chart is in the viewport and the
document is visible. A page can also tell the chart when a dialog or
another element covers it, which the browser's intersection observer
cannot tell. As [outside the viewport](large-data.md), scheduled draws
and new tile requests wait until the chart is visible again. Requests
already sent finish and their tiles stay cached. When the chart returns,
it requests only the tiles of the current view, nearest the middle first.

```ts
chart.setCovered(true);
dialog.showModal();
dialog.addEventListener("close", () => chart.setCovered(false), { once: true });
```

Tiles load as images under the page's policies.

Both `null` and `"use-credentials"` can send cookies to another origin
when cookie policy permits it, even `SameSite=Strict` cookies on another
port of the same host and scheme. `"anonymous"` sends cookies only to
the page's own origin, including for tile paths on that origin. If users
provide tile addresses, keep `"anonymous"` and reject the page's own origin.

- `crossOrigin: "anonymous"` (the default) asks other origins for CORS
  without credentials, which the server must allow
  (`Access-Control-Allow-Origin`); a server sending no CORS headers then
  fails as above. `null` asks without CORS: such tiles draw, in SVG and on
  Canvas, but leave a Canvas chart's canvas unreadable to the page's
  scripts (the chart itself never reads its canvas back).
- `referrerPolicy` is the referrer tiles are requested with. Leave it to
  the browser for [OpenStreetMap's tiles](https://operations.osmfoundation.org/policies/tiles/),
  whose policy requires a valid referrer; `"no-referrer"` suits servers
  that should not learn the page's address. SVG charts show the tiles they
  loaded through SVG images, for which Safari asks a server answering
  `Vary: Referer` again, with the page's referrer policy rather than the
  source's; draw such charts on Canvas (`renderer: "canvas"`) where the
  source's policy must hold.
- A page's Content Security Policy must allow the tile server in
  `img-src` (for example `img-src 'self' https://tile.openstreetmap.org`).
  The tiles need nothing in `connect-src`, and the credit nothing in
  `style-src-attr` (it is styled through the CSSOM, which
  `style-src-attr 'none'` allows); `script-src` must allow the chunk that
  draws the tiles, served beside the chart's other chunks. A policy that
  refuses the server reports its violations once per tile requested
  before the source stops, and the chart reports `load-failed` once.

**Exports.** Static exports (`renderToSVG`, `renderToImage`, `renderToPDF`,
`chart.toSVG()` and `toPNG()`, specs' and Python's) draw the chart without
its tiles and fetch nothing. They keep the credit's strip empty so that
the marks stay in the same places at the same size and text metrics.
Their reports say so once per chart, whatever
its panels or rows: `omittedLayers: ["basemap"]` beside the marks'
omissions (Python `report.omitted_layers == ("basemap",)`); charts without
a base map report no `omittedLayers`. The description adds "Base map
omitted.", and with `omissionCaption: true` the caption under the plot
says it too. A mounted chart's description and caption do not, as it draws
the tiles; when it cannot, the `load-failed` error above is the live
counterpart of `omittedLayers`, and its notice replaces the credit.

## Zooming, panning, and lassos

```ts
const chart = createChart(element, {
  marks: [geoshape(countries, { labelField: "name", color: "gdp" })],
  interaction: { zoom: true, brush: "lasso" },
  rowSelection: rowSelection({ store: selectionStore(countries), channel: "picked" }),
});
chart.on("viewport", ({ views }) => console.log(views[0]?.x, views[0]?.y)); // the plane's ranges, null when fitted
chart.setViewport({ x: [0.1, 0.4], y: [0.6, 0.8] });
chart.setViewport(null); // the fitted map
```

```python
hg.Chart(countries, zoom=True, brush="lasso",
         row_selection=hg.SelectionBinding("picked")).geoshape(color="gdp")
```

- **Gestures.** `interaction.zoom` (`true` or `"xy"`): the wheel with Ctrl
  or ⌘ (trackpad pinch) zooms at the pointer, a pinch between the fingers,
  a drag pans, double-click or 0 shows the whole map, Shift+arrows pan,
  plus and minus zoom, and a toolbar does all of it. `pan: true` pans
  without zooming. Zoom runs from the opening fit (the whole world for the
  lower limit of a street map) to 256 times the opening scale.
- **On phones**, a finger dragged over the map pans it, or draws a lasso
  where the chart has one, as above, and the page stays where it is. To
  scroll the page with one finger, and zoom and pan the map with two, see
  [Swipes over maps and networks](interaction.md#swipes-over-maps-and-networks).
- **The view** is the chart's viewport: x and y ranges of the projection's
  plane (Earth radii, x east, y north). A box shows whole, centered; a
  range along one axis keeps the other's middle; null fits the map.
- **Lassos.** With `brush: "lasso"`, a drag draws a lasso (Shift-drag pans);
  with `rowSelection`, it selects regions whose anchor (a fixed point inside
  each) and points whose center lie inside. A click selects the region or
  point under it. Layers of one table share its binding.
- **Panels.** Facet panels share one view; a map in a subplot has its own
  (`setViewport(view, { panel })`).
- **Changing the projection** keeps the view and lasso, which are in the
  old projection's units: reset them (`setViewport(null)`, `select(null)`)
  with it. The Python widget and Streamlit do so themselves.

## Readings and performance

- Tooltips and the arrow keys report a region's name and value (or
  category) and a point's name and size, regions first in row order, each
  written through the chart's [field displays](fields.md#layout-marks)
  where it has them (the color ramp and the size key take the fields'
  labels and formats too). The
  pointer finds the last-drawn point within 3 px, else the last-drawn region
  containing it (holes excluded).
- **No data.** A region without a value takes the mark's `fill`, and reads
  "no data". The [`missing`](fields.md#how-a-value-is-written) text of its
  color field says it in other words: for one field (`match: "gdp"`), or
  every number field.

  ```ts
  fields: [{ match: { kind: "number" }, missing: "keine Daten" }]
  ```

  ```python
  fields=[hg.FieldDisplay(match=hg.Match(kind="number"), missing="keine Daten")]
  ```
- The description summarizes each layer: the regions' value range with the
  highest and lowest, and the points' count and largest.
- Regions are projected once per projection and fit, so changing values,
  colors, the legend, or the theme draws without projecting again. 200
  regions of 1,000 vertices with 10,000 points take about 20–30 ms to draw
  first and 2 ms to redraw (Node).
- A zoomed map reuses projected shapes at four scale levels per doubling,
  so panning projects nothing for a long way and zooming projects again
  only past a level. Those regions pan in about 0.6 ms a frame and zoom a
  level in 5 ms on Canvas, 10 ms in SVG (Chrome, Apple M6).
- Maps refuse value animation.
