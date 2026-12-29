import {
  BarController,
  BarElement,
  BubbleController,
  CategoryScale,
  Chart,
  Decimation,
  Filler,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  ScatterController,
  TimeScale,
  Tooltip,
} from "chart.js";
import {
  type BubbleData,
  bubbleColor,
  bubbleRadius,
  type CategoryData,
  type JsonRow,
  MEASURES,
  otherMeasures,
  type PointData,
  type SeriesData,
} from "../datasets.ts";
import type { Adapter, ChartHandle, ChartKind, ChartOptions, Drawn } from "../page/adapter.ts";
import { clientPoint, color } from "../page/adapter.ts";

// The entry imports the date adapter only for pages with a time scale.
if (import.meta.loadChart === "line")
  Chart.register(LineController, LineElement, PointElement, LinearScale, TimeScale, Tooltip);
else if (import.meta.loadChart === "bar")
  Chart.register(BarController, BarElement, LinearScale, CategoryScale, Tooltip);
else if (import.meta.loadChart === "scatter")
  Chart.register(ScatterController, PointElement, LinearScale, Tooltip);
else
  Chart.register(
    LineController,
    BarController,
    BubbleController,
    ScatterController,
    LineElement,
    BarElement,
    PointElement,
    LinearScale,
    CategoryScale,
    TimeScale,
    Tooltip,
    Filler,
    Decimation,
  );

type XY = { x: number; y: number };

/** What a chart drew, as `observe` keeps it. */
interface Observed {
  draws: number;
  drawn: Omit<Drawn, "draws">;
}

/** Series 0's items: the points a draw read (Chart.js keeps them in `_data` when it decimates). */
function itemsOf(chart: Chart): unknown[] {
  const dataset = chart.data.datasets[0] as { data: unknown[]; _data?: unknown[] } | undefined;
  return dataset?._data ?? dataset?.data ?? [];
}

/** An item's x (or undefined for a bar's index) and value; an item of rows holds one for every series. */
type ItemOf = (item: unknown, series?: number) => [number | undefined, number];

function itemOf(item: unknown): [number | undefined, number] {
  return typeof item === "number" ? [undefined, item] : [(item as XY).x, (item as XY).y];
}

/** The tooltip as the draw just made drew it on the canvas (Chart.js draws it when enabled and not faded out), or undefined. */
function tooltipDrawn(chart: Chart): Drawn["readout"] {
  const tooltip = chart.tooltip;
  if (!tooltip || tooltip.opacity === 0 || tooltip.options.enabled === false) return undefined;
  const lines = [
    ...tooltip.title,
    ...tooltip.body.flatMap((part) => [...part.before, ...part.lines, ...part.after]),
    ...tooltip.footer,
  ];
  if (lines.length === 0) return undefined;
  const point = tooltip.dataPoints.find((p) => p.datasetIndex === 0);
  // The item the tooltip reads, where its point is one of the items
  // given. A decimated line's points are a column's first and last items
  // and copies of its lowest and highest at the column's mean x, which
  // name no item: the readout is then held to the items under the pointer
  // by value.
  const index =
    point && itemsOf(chart)[point.dataIndex] === point.raw ? point.dataIndex : undefined;
  return { text: lines.join(" "), ...(index !== undefined && { index }) };
}

/**
 * What `chart` draws, read after each of its draws (Chart.js calls the
 * chart's `draw` for every frame it renders): size, chart area, scales,
 * series 0's items, and the tooltip as drawn on the canvas. The chart's own
 * method is wrapped rather than a plugin registered: with a plugin, every
 * chart resolves options for it, about 3 KB a chart Chart.js would not keep
 * otherwise.
 */
function observe(chart: Chart, read: ItemOf, rows: boolean): Observed {
  const state: Observed = { draws: 0, drawn: { width: 0, height: 0 } };
  const record = () => {
    state.draws++;
    const items = itemsOf(chart);
    const n = items.length;
    const [firstX, first] = read(items[0]);
    const [lastX, last] = read(items[n - 1]);
    const area = chart.chartArea;
    const { x, y } = chart.scales;
    const readout = tooltipDrawn(chart);
    state.drawn = {
      width: chart.width,
      height: chart.height,
      plot: { left: area.left, top: area.top, width: area.width, height: area.height },
      ...(x && { x: [x.min, x.max] as const }),
      ...(y && { y: [y.min, y.max] as const }),
      series: {
        count: n,
        firstX: firstX ?? 0,
        lastX: lastX ?? n - 1,
        first,
        last,
        ...(rows && {
          others: otherMeasures((s) => {
            const { data } = chart.data.datasets[s]!;
            return [read(data[0], s)[1], read(data[data.length - 1], s)[1]];
          }),
        }),
      },
      ...(readout && { readout }),
    };
  };
  const draw = chart.draw.bind(chart);
  chart.draw = () => {
    draw();
    record();
  };
  // With animations off, a chart attached to the page drew once already, in its constructor.
  if (chart.chartArea) record();
  return state;
}

/** What a chart drew (`state`), its plot placed in client px before the frame paints. */
function drawnBy(chart: Chart, state: Observed): Drawn {
  const box = chart.canvas.getBoundingClientRect();
  const plot = state.drawn.plot;
  return {
    ...state.drawn,
    draws: state.draws,
    ...(plot && { plot: { ...plot, left: box.left + plot.left, top: box.top + plot.top } }),
  };
}

// Chart.js' internal (pre-parsed) format is one {x, y} object per point.
function seriesPoints(data: SeriesData): XY[][] {
  return data.ys.map((y) => {
    const points: XY[] = new Array(y.length);
    for (let i = 0; i < y.length; i++) points[i] = { x: data.x[i]!, y: y[i]! };
    return points;
  });
}

function canvasIn(container: HTMLElement, options: ChartOptions): HTMLCanvasElement {
  // Chart.js sizes the canvas from a relatively positioned parent.
  const box = document.createElement("div");
  box.style.cssText = `position:relative;width:${options.width}px;height:${options.height}px`;
  const canvas = document.createElement("canvas");
  box.append(canvas);
  container.append(box);
  return canvas;
}

function common(options: ChartOptions) {
  return {
    animation: false as const,
    responsive: true,
    maintainAspectRatio: false,
    events: options.tooltip ? undefined : [],
  };
}

function handle<T>(
  chart: Chart,
  setData: (data: T) => void,
  read: ItemOf = itemOf,
  rows = false,
): ChartHandle<T> {
  const state = observe(chart, read, rows);
  return {
    setData,
    pixelOf(_series, _index, x, y) {
      return clientPoint(
        chart.canvas,
        chart.scales.x!.getPixelForValue(x),
        chart.scales.y!.getPixelForValue(y),
      );
    },
    resize(width, height) {
      const box = chart.canvas.parentElement!;
      box.style.width = `${width}px`;
      box.style.height = `${height}px`;
      chart.resize(width, height);
    },
    drawn: () => drawnBy(chart, state),
    destroy() {
      const box = chart.canvas.parentElement!;
      chart.destroy();
      box.remove();
    },
  };
}

function lineKind(fill: boolean) {
  return {
    prepare: (data: SeriesData) => seriesPoints(data),
    create(
      container: HTMLElement,
      data: SeriesData,
      options: ChartOptions,
    ): ChartHandle<SeriesData> {
      // With decimation on, `dataset.data` holds the decimated points, so the
      // adapter keeps the source arrays and assigns them on every update.
      let sources = seriesPoints(data);
      const chart = new Chart(canvasIn(container, options), {
        type: "line",
        data: {
          datasets: sources.map((points, s) => ({
            label: data.names[s],
            data: points,
            borderColor: color(s),
            backgroundColor: `${color(s)}40`,
            borderWidth: 1.5,
            pointRadius: 0,
            fill: fill ? "origin" : false,
          })),
        },
        options: {
          ...common(options),
          // Documented large-data settings: skip parsing for sorted, unique x
          // values, and min-max decimation (which requires parsing: false).
          parsing: false,
          normalized: true,
          interaction: { mode: "index", intersect: false },
          scales: { x: { type: "time" }, y: { type: "linear" } },
          plugins: {
            tooltip: { enabled: options.tooltip },
            decimation: { enabled: options.large, algorithm: "min-max" },
          },
        },
      });
      const assign = () => {
        sources.forEach((points, s) => {
          chart.data.datasets[s]!.data = points;
        });
        chart.update("none");
      };
      return {
        ...handle<SeriesData>(chart, (next) => {
          sources = seriesPoints(next);
          assign();
        }),
        append(x, ys, keep) {
          ys.forEach((y, s) => {
            const points = sources[s]!;
            for (let i = 0; i < x.length; i++) points.push({ x: x[i]!, y: y[i]! });
            if (points.length > keep) points.splice(0, points.length - keep);
          });
          assign();
        },
        // Axis limits are Chart.js' documented way to set the visible range;
        // decimation then works on the visible points.
        setViewport(x0, x1) {
          const x = chart.options.scales!.x!;
          x.min = x0;
          x.max = x1;
          chart.update("none");
        },
      };
    },
  };
}

/**
 * Each dataset's data: the rows themselves, their keys named by `parsing`;
 * or with `large`, points in Chart.js' internal format, which it draws
 * without parsing. No decimation there: it would take most of the breaks
 * out of the lines, and thin each dataset at places of its own.
 */
function rowDatasets(rows: JsonRow[], options: ChartOptions): object[][] {
  return MEASURES.map((field) =>
    options.large ? rows.map((row) => ({ x: row.time, y: row[field] })) : rows,
  );
}

const rowsChart: ChartKind<JsonRow[]> = {
  prepare: rowDatasets,
  create(container, rows, options) {
    const chart = new Chart<"line", object[]>(canvasIn(container, options), {
      type: "line",
      data: {
        datasets: rowDatasets(rows, options).map((data, s) => ({
          label: MEASURES[s],
          data,
          parsing: options.large ? false : { xAxisKey: "time", yAxisKey: MEASURES[s] },
          borderColor: color(s),
          borderWidth: 1.5,
          pointRadius: 0,
        })),
      },
      options: {
        ...common(options),
        normalized: true,
        interaction: { mode: "index", intersect: false },
        scales: { x: { type: "time" }, y: { type: "linear" } },
        plugins: { tooltip: { enabled: options.tooltip } },
      },
    });
    /** Measure `s` of an item for the checks: every dataset holds one, of the rows or of its own points. */
    const read: ItemOf = options.large
      ? itemOf
      : (item, s = 0) => [(item as JsonRow).time, (item as JsonRow)[MEASURES[s]!]!];
    return handle<JsonRow[]>(
      chart as unknown as Chart,
      (next) => {
        rowDatasets(next, options).forEach((data, s) => {
          chart.data.datasets[s]!.data = data;
        });
        chart.update("none");
      },
      read,
      true,
    );
  },
};

const prepareBar = (data: CategoryData) => data.series.map((s) => Array.from(s.values));

function scatterPoints(data: PointData): XY[] {
  const points: XY[] = new Array(data.x.length);
  for (let i = 0; i < data.x.length; i++) points[i] = { x: data.x[i]!, y: data.y[i]! };
  return points;
}

/** Chart.js bubbles take a radius per point and a color per point. */
function bubblePoints(data: BubbleData): {
  points: { x: number; y: number; r: number }[];
  colors: string[];
} {
  const maxSize = Math.max(...data.size);
  let min = Infinity;
  let max = -Infinity;
  for (const v of data.value) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const points = new Array(data.x.length);
  const colors = new Array<string>(data.x.length);
  for (let i = 0; i < data.x.length; i++) {
    points[i] = { x: data.x[i]!, y: data.y[i]!, r: bubbleRadius(data.size[i]!, maxSize) };
    colors[i] = bubbleColor(data.value[i]!, min, max);
  }
  return { points, colors };
}

export const lineChart = /* @__PURE__ */ lineKind(false);

export const barChart: ChartKind<CategoryData> = {
  prepare: prepareBar,
  create(container, data, options) {
    const chart = new Chart(canvasIn(container, options), {
      type: "bar",
      data: {
        labels: data.categories,
        datasets: prepareBar(data).map((values, s) => ({
          label: data.series[s]!.name,
          data: values,
          backgroundColor: color(s),
        })),
      },
      options: {
        ...common(options),
        interaction: { mode: "index", intersect: false },
        plugins: { tooltip: { enabled: options.tooltip } },
      },
    });
    return handle<CategoryData>(chart, (next) => {
      prepareBar(next).forEach((values, s) => {
        chart.data.datasets[s]!.data = values;
      });
      chart.update("none");
    });
  },
};

export const scatterChart: ChartKind<PointData> = {
  prepare: scatterPoints,
  create(container, data, options) {
    // Scatter x values are unsorted, so `parsing: false` / `normalized`
    // (which assume sorted data) must stay off.
    const chart = new Chart(canvasIn(container, options), {
      type: "scatter",
      data: {
        datasets: [
          {
            data: scatterPoints(data),
            pointRadius: 1.5,
            backgroundColor: color(0),
            borderWidth: 0,
          },
        ],
      },
      options: {
        ...common(options),
        interaction: { mode: "nearest", intersect: false },
        plugins: { tooltip: { enabled: options.tooltip } },
      },
    });
    return {
      ...handle<PointData>(chart, (next) => {
        chart.data.datasets[0]!.data = scatterPoints(next);
        chart.update("none");
      }),
      setViewport(x0, x1) {
        const x = chart.options.scales!.x!;
        x.min = x0;
        x.max = x1;
        chart.update("none");
      },
    };
  },
};

export const adapter: Adapter = {
  id: "chartjs",
  verification:
    "after each of the chart's draws (its draw method, wrapped): size, chart area, scales, series 0's items, and the tooltip's text and series 0's point as drawn on the canvas",
  renderer: { normal: "canvas", large: "canvas (parsing: false, min-max decimation)" },
  line: lineChart,
  rows: rowsChart,
  area: /* @__PURE__ */ lineKind(true),
  bar: barChart,
  scatter: scatterChart,
  bubble: {
    prepare: bubblePoints,
    create(container, data, options) {
      const { points, colors } = bubblePoints(data);
      const chart = new Chart(canvasIn(container, options), {
        type: "bubble",
        data: { datasets: [{ data: points, backgroundColor: colors, borderWidth: 0 }] },
        options: {
          ...common(options),
          interaction: { mode: "nearest", intersect: false },
          plugins: { tooltip: { enabled: options.tooltip } },
        },
      });
      return handle<BubbleData>(chart, (next) => {
        const prepared = bubblePoints(next);
        const dataset = chart.data.datasets[0]!;
        dataset.data = prepared.points;
        dataset.backgroundColor = prepared.colors;
        chart.update("none");
      });
    },
  },
  // Chart.js has no built-in heatmap; chartjs-chart-matrix is a third-party plugin.
};
