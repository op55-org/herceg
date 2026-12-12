// Charts outside the shared contracts' table and static surface tests.
// Their Python builders are in python/tests/compat_charts.py. The freeze
// checks their options against these specs before keeping both forms.
const dates = {
  data: {
    columns: {
      at: { type: "time", values: ["2025-01-04", "2025-01-05", "2025-03-31", "2025-04-01"] },
      v: [1, 2, 3, 4],
    },
  },
};
const rows = {
  data: { columns: { x: [0, 1], y: [2, 3], low: [1, 1], high: [4, 5], c: ["A", "B"] } },
};
const yAxes = [{ name: "rate", place: { side: "right" } }];
const ends = { mark: "flows", item: [{ missing: "source" }, { missing: "target" }] };

export const examples = {
  "calendar.quarters": {
    name: "quarter ticks and a tick floor, with lines breaking by quarter and areas by week",
    spec: {
      data: dates,
      timeZone: "UTC",
      weekStart: "sun",
      x: { ticks: { every: { unit: "quarter", step: 2 } }, format: { time: "Q%q" } },
      guides: [
        { type: "axis", scale: "x", layers: [{ id: "minor", ticks: { finest: "quarter" } }] },
      ],
      marks: [
        { type: "line", data: "data", x: "at", y: "v", continuity: { breakBy: "quarter" } },
        { type: "area", data: "data", x: "at", y: "v", continuity: { breakBy: "week" } },
      ],
    },
  },
  "calendar.weeks": {
    name: "a calendar heatmap inheriting the chart's first weekday",
    spec: {
      data: dates,
      timeZone: "UTC",
      weekStart: "sun",
      marks: [{ type: "heatmap", data: "data", date: "at", color: "v" }],
    },
  },
  "calendar.bucket": {
    name: "Sunday weeks in London across the spring clock change",
    spec: {
      data: {
        ...dates,
        data2: {
          source: "data",
          transform: [
            { calculate: ["bucket", ["field", "at"], "week", "Europe/London", "sun"], as: "week" },
          ],
        },
      },
      marks: [{ type: "bar", data: "data2", x: "week", y: "v" }],
    },
    // Sunday midnight precedes the change to summer time on 30 March.
    expect: {
      weeks: [
        Date.UTC(2024, 11, 29),
        Date.UTC(2025, 0, 5),
        Date.UTC(2025, 2, 30),
        Date.UTC(2025, 2, 30),
      ],
    },
  },
  "map.streets": {
    name: "a street map with two layers excluded from inspection",
    spec: {
      data: {
        data: {
          columns: {
            x: [1],
            y: [1],
            border: {
              type: "geometry",
              coordinates: [0, 0, 4, 0, 0, 4, 0, 0],
              ringOffsets: [0, 4],
              polygonOffsets: [0, 1],
              geometryOffsets: [0, 1],
            },
          },
        },
      },
      basemap: {
        tiles: "https://{s}.tiles.example/{z}/{x}/{y}{r}.png",
        darkTiles: "/dark/{z}/{x}/{y}.png",
        attribution: { text: "Atlas", url: "/credit" },
        tileSize: 512,
        minZoom: 1,
        maxZoom: 18,
        subdomains: ["a", "b"],
        referrerPolicy: "no-referrer",
        crossOrigin: null,
      },
      marks: [
        { type: "geoshape", data: "data", geometry: "border", inspect: false },
        { type: "geopoint", data: "data", longitude: "x", latitude: "y", inspect: false },
      ],
    },
    expect: { omittedLayers: ["basemap"] },
  },
  "sankey.ends": {
    name: "a selected and clickable flow between two different missing categories",
    spec: {
      data: {
        data: { columns: { source: ["A", null, null], target: [null, "B", null], v: [1, 2, 3] } },
      },
      fields: ["source", "target"].map((match) => ({ match, includeMissingCategory: true })),
      interaction: { select: "items", clickable: [ends] },
      selection: { kind: "items", items: [ends] },
      marks: [
        {
          type: "sankey",
          data: "data",
          id: "flows",
          source: "source",
          target: "target",
          value: "v",
        },
      ],
    },
    expect: {
      itemRows: [
        ['["flows",{"missing":"source"}]', [1, 2]],
        ['["flows",{"missing":"target"}]', [0, 2]],
        ['["flows",{"missing":"source"},{"missing":"target"}]', [2]],
      ],
    },
  },
  "interaction.network": {
    name: "a network with clickable nodes and links reading their own tables",
    spec: {
      data: {
        data: { columns: { source: ["A"], target: ["B"], weight: [2] } },
        data2: { columns: { city: ["A", "B"] } },
      },
      interaction: {
        clickable: [
          { mark: "net", table: "nodes", where: ["==", ["field", "city"], "A"] },
          { mark: "net", table: "links", where: [">", ["field", "weight"], 1] },
        ],
      },
      marks: [
        {
          type: "graph",
          data: "data",
          id: "net",
          source: "source",
          target: "target",
          nodes: "data2",
          node: "city",
        },
      ],
    },
  },
  "axis.prices": {
    name: "price marks, annotations, and a brush on the same named value axis",
    spec: {
      data: rows,
      yAxes,
      selection: { kind: "brush", x: null, y: [2, 3], lasso: null, yScale: "rate" },
      marks: [
        { type: "area", data: "data", axis: "rate", x: "x", y: "y" },
        { type: "point", data: "data", axis: "rate", x: "x", y: "y" },
        { type: "segment", data: "data", axis: "rate", x: "x", y: ["low", "high"] },
        { type: "errorbar", data: "data", axis: "rate", x: "x", y1: "low", y2: "high" },
        { type: "rug", data: "data", axis: "rate", x: "x" },
        {
          type: "candlestick",
          data: "data",
          axis: "rate",
          x: "x",
          open: "low",
          high: "high",
          low: "low",
          close: "y",
        },
        { type: "rule", axis: "rate", y: 2 },
        { type: "region", axis: "rate", y1: 1, y2: 2 },
        { type: "text", axis: "rate", x: 1, y: 2, label: "Note" },
      ],
    },
  },
  "axis.groups": {
    name: "categorical bars, distributions and waterfall on a named value axis",
    spec: {
      data: rows,
      yAxes,
      marks: ["bar", "boxplot", "boxen", "violin", "waterfall"].map((type) => ({
        type,
        data: "data",
        axis: "rate",
        x: "c",
        y: "y",
      })),
    },
  },
};
