import {
  type ChartError,
  col,
  custom,
  facet,
  fromMatrix,
  geometry,
  type Chart as HercegChart,
  line,
  panels,
  RowSet,
  rangeNavigator,
  rowSelection,
  rowView,
  selectionStore,
  selectRows,
  table,
  time,
  timeBreaks,
} from "herceg";
import {
  act,
  Component,
  createContext,
  type ReactNode,
  StrictMode,
  Suspense,
  startTransition,
  use,
  useContext,
  useLayoutEffect,
  useRef,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetChecks } from "../../herceg/src/dom/chart.ts";
import { contractTest } from "../../herceg/test/helpers/contracts.ts";
import {
  Area,
  Bar,
  Boxen,
  Candlestick,
  Chart,
  type ChartProps,
  Contour,
  Custom,
  Dendrogram,
  Funnel,
  Gauge,
  GeoPoint,
  GeoShape,
  Graph,
  Hexbin,
  Histogram,
  Line,
  Line3D,
  Pie,
  Point,
  Point3D,
  Radar,
  Region,
  Rule,
  Sankey,
  Segment,
  Sunburst,
  Surface,
  Text,
  Treemap,
  Violin,
} from "../src/index.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  host.style.width = "600px";
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const metrics = table({ t: [0, 1, 2, 3], a: [1, 2, 3, 4], b: [4, 3, 2, 1] });
const paths = () => host.querySelectorAll("svg path:is([clip-path], [clip-path] *)");

describe("<Chart>", () => {
  it("takes a new tick format function as a change, and the same one as none", async () => {
    let chart: HercegChart | null = null;
    let updates = 0;
    const draw = (format: (value: number) => string) =>
      root.render(
        <Chart
          ref={(value) => {
            chart = value;
          }}
          y={{ format }}
          onRender={() => updates++}
        >
          <Line data={metrics} x="t" y="a" />
        </Chart>,
      );
    const stars = (value: number) => `${value}*`;
    act(() => draw(stars));
    await act(() => chart!.loading);
    expect(host.textContent).toContain("4*");
    act(() => draw(stars));
    await act(frame);
    const settled = updates;
    act(() => draw(stars));
    await act(frame);
    expect(updates).toBe(settled);
    act(() => draw((value) => `${value}!`));
    await act(frame);
    expect(host.textContent).toContain("4!");
  });

  it("writes values with the axis' tooltipFormat or the field's format, ticks with its format", async () => {
    const sales = table({ g: ["A", "B"], v: [48_210.4567, 1_234.5] });
    const compact = { notation: "compact", maximumFractionDigits: 1 } as const;
    let chart: HercegChart | null = null;
    const draw = (props: Pick<ChartProps, "y" | "fields">) =>
      root.render(
        <Chart
          ref={(value) => {
            chart = value;
          }}
          renderer="svg"
          locale="en-US"
          {...props}
        >
          <Bar data={sales} x="g" y="v" />
        </Chart>,
      );
    const value = () => chart!.formatValue(48_210.4567, { axis: "y" });
    act(() => draw({ y: { format: compact } }));
    await act(() => chart!.loading);
    expect(host.textContent).toContain("40K");
    expect(value()).toBe("48,210.46");
    act(() => draw({ y: { format: compact, tooltipFormat: {} } }));
    await act(frame);
    expect(value()).toBe("48,210.457");
    act(() => draw({ y: { format: compact }, fields: { v: { format: { number: ",.1f" } } } }));
    await act(() => chart!.loading);
    expect(value()).toBe("48,210.5");
    expect(host.textContent).toContain("40K");
  });

  it("takes field displays, comparing the tables their rules match by identity", async () => {
    // Two unnamed tables write the same JSON: only the one the line draws matches.
    const drawn = table({ t: [0, 1], v: [1, 2] });
    const other = table({ t: [0, 1], v: [1, 2] });
    let chart: HercegChart | null = null;
    const draw = (matched: typeof drawn) =>
      root.render(
        <Chart
          ref={(value) => {
            chart = value;
          }}
          renderer="svg"
          fields={[{ match: { table: matched, field: "v" }, label: "Volume" }]}
        >
          <Line data={drawn} x="t" y="v" />
        </Chart>,
      );
    act(() => draw(drawn));
    await act(() => chart!.loading);
    expect(chart!.toSVG()).toContain("Volume: 2 points");
    act(() => draw(other));
    await act(frame);
    expect(chart!.toSVG()).not.toContain("Volume");
  });

  it("places rules at thresholds, comparing the tables they name by identity", async () => {
    // Two unnamed tables write the same JSON; each takes its own steps.
    const first = table({ t: [0, 1], v: [1, 2] });
    const second = table({ t: [0, 1], v: [1, 2] });
    const steps = (color: string) => ({ steps: [{ value: 1.5, color }] });
    let chart: HercegChart | null = null;
    const draw = (named: typeof first) =>
      root.render(
        <Chart
          ref={(value) => {
            chart = value;
          }}
          renderer="svg"
          fields={[
            { match: { table: first }, thresholds: steps("#c62828") },
            { match: { table: second }, thresholds: steps("#1565c0") },
          ]}
        >
          <Line data={first} x="t" y="v" />
          <Line data={second} x="t" y="v" />
          <Rule y={{ thresholds: "v", table: named }} />
        </Chart>,
      );
    act(() => draw(first));
    await act(() => chart!.loading);
    expect(chart!.toSVG()).toContain('stroke="#c62828"');
    act(() => draw(second));
    await act(frame);
    expect(chart!.toSVG()).toContain('stroke="#1565c0"');
  });

  for (const stack of ["fill", "center", "wiggle"] as const) {
    it(`passes ${stack} and inside-out area options through React`, () => {
      let chart: HercegChart | null = null;
      act(() =>
        root.render(
          <Chart
            ref={(value) => {
              chart = value;
            }}
            renderer="svg"
          >
            <Area
              data={metrics}
              x="t"
              y={["a", "b"]}
              stack={{ offset: stack, order: "inside-out" }}
            />
          </Chart>,
        ),
      );
      expect(chart!.toSVG()).toContain('fill-opacity="0.85"');
      const before = chart!.toSVG();
      act(() => {
        chart!.setVisibility(chart!.getLegend()[0]!.key, false);
        chart!.render();
      });
      expect(chart!.toSVG()).not.toBe(before);
    });
  }
  it("passes encodings, styles by series, markers, and conditions through React", async () => {
    let chart: HercegChart | null = null;
    const sites = table({ t: [0, 1, 0, 1], v: [1, 2, -1, 3], site: ["a", "a", "b", "b"] });
    act(() =>
      root.render(
        <Chart
          ref={(value) => {
            chart = value;
          }}
          renderer="svg"
          scales={{ color: { type: "ordinal", map: { b: "#00ab41" } } }}
        >
          <Line
            data={sites}
            x="t"
            y="v"
            series="site"
            color="site"
            markers
            where={col("v").gt(0)}
            style={{ by: { map: { a: { dash: "--" } } } }}
          />
          <Rule y={2} label={{ text: "Goal", place: { attachment: "start", outside: true } }} />
        </Chart>,
      ),
    );
    await act(() => chart!.loading);
    const svg = chart!.toSVG();
    expect(svg).toContain('stroke="#00ab41"');
    expect(svg).toContain(">Goal<");
  });

  it("accepts fill bar options through React", () => {
    act(() =>
      root.render(
        <Chart renderer="svg">
          <Bar
            data={metrics}
            x="t"
            y={["a", "b"]}
            stack="fill"
            labels={{ format: { style: "percent" } }}
          />
        </Chart>,
      ),
    );
    expect(host.textContent).toContain("20%");
  });
  it("stands bar marks on number positions side by side where they ask", () => {
    let chart: HercegChart | null = null;
    act(() =>
      root.render(
        <Chart
          renderer="svg"
          ref={(value) => {
            chart = value;
          }}
        >
          <Bar data={metrics} x="t" y="a" dodge />
          <Bar data={metrics} x="t" y="b" axis="right" dodge={{ group: "b" }} />
        </Chart>,
      ),
    );
    const svg = chart!.toSVG();
    const left = (fill: string) =>
      Number(svg.match(new RegExp(`<path d="M([\\d.]+) [^"]*"[^>]*fill="${fill}"`))?.[1]);
    expect(left("#ec6a2c")).toBeGreaterThan(left("#3266d6"));
  });
  it("draws dendrogram elements with summary-only reading", () => {
    const linkage = table({ first: [0], second: [1], height: [2] });
    act(() =>
      root.render(
        <Chart renderer="svg">
          <Dendrogram
            data={linkage}
            first="first"
            second="second"
            height="height"
            leaves={["a", "b"]}
            stroke="#ff0000"
            label="Clustering"
          />
        </Chart>,
      ),
    );
    expect(host.querySelectorAll('path[stroke="#ff0000"]')).toHaveLength(1);
    expect(host.textContent).toContain("Clustering: 2 leaves, 1 merge. Merge heights 2 to 2.");
  });

  it("draws segment elements as one outline per row, read as ranges", () => {
    const forecasts = table({ id: ["F-1", "F-2"], start: [10, 80], end: [40, 30] });
    act(() =>
      root.render(
        <Chart renderer="svg">
          <Segment
            data={forecasts}
            x={["start", "end"]}
            y="id"
            color="#ff0000"
            width={{ from: 4, to: 1 }}
            caps={{ from: "dot", to: "arrow" }}
          />
        </Chart>,
      ),
    );
    expect(host.querySelectorAll('[data-kind="shapes"] path[fill="#ff0000"]')).toHaveLength(2);
    expect(host.textContent).toContain("start – end: 2 segments in 2 categories, x from 10 to 80");
  });

  it("renders marks from child elements, one path per series", () => {
    act(() =>
      root.render(
        <Chart title="Load">
          <Line data={metrics} x="t" y={["a", "b"]} />
          <Rule y={2} label="limit" />
        </Chart>,
      ),
    );
    expect(paths()).toHaveLength(2);
    expect(host.querySelector('[role="figure"]')!.getAttribute("aria-label")).toBe("Load");
    expect(host.textContent).toContain("limit");
  });

  it("reuses groups of marks from functions, and names the fix for wrapping components", () => {
    const loadMarks = () => (
      <>
        <Line data={metrics} x="t" y="a" />
        <Line data={metrics} x="t" y="b" />
      </>
    );
    act(() => root.render(<Chart>{loadMarks()}</Chart>));
    expect(paths()).toHaveLength(2);
    // A component of the application's: the chart cannot see what it renders.
    const LoadMarks = () => loadMarks();
    const quiet = createRoot(document.createElement("div"));
    expect(() => act(() => quiet.render(<Chart errorMode="throw">{<LoadMarks />}</Chart>))).toThrow(
      /not components wrapping them: call a function/,
    );
    act(() => quiet.unmount());
  });

  it("draws a view's rows, and a new view replaces the mark", () => {
    const slow = rowView(metrics, { filter: col("a").gt(2) });
    const fast = rowView(metrics, { filter: col("a").le(2) });
    // The rows of the table the chart shows: those found where they are drawn.
    const shown = () => {
      const c = chartOf();
      c.render();
      return [0, 1, 2, 3].filter((row) => {
        const x = c.toPixel(metrics.numbers("t")[row]!, { axis: "x" })!;
        const y = c.toPixel(metrics.numbers("a")[row]!, { axis: "y" })!;
        return c.inspect(x, y)?.points[0]?.row === row;
      });
    };
    let chart: HercegChart | null = null;
    const chartOf = () => chart!;
    act(() =>
      root.render(
        <Chart
          renderer="svg"
          ref={(c) => {
            chart = c;
          }}
        >
          <Point data={slow} x="t" y="a" />
        </Chart>,
      ),
    );
    expect(shown()).toEqual([2, 3]);
    act(() =>
      root.render(
        <Chart
          renderer="svg"
          ref={(c) => {
            chart = c;
          }}
        >
          <Point data={fast} x="t" y="a" />
        </Chart>,
      ),
    );
    expect(shown()).toEqual([0, 1]);
  });

  it("renders a pie from its element, a path of arcs per slice", () => {
    const shares = table({ k: ["a", "b", "c"], v: [3, 2, 1] });
    act(() =>
      root.render(
        <Chart title="Shares">
          <Pie data={shares} category="k" value="v" innerRadius={0.5} />
        </Chart>,
      ),
    );
    const slices = [...paths()].filter((path) => /A/.test(path.getAttribute("d") ?? ""));
    expect(slices).toHaveLength(3);
    expect(host.textContent).toContain("Shares");
  });

  it("renders letter-value plots from their element", () => {
    const requests = table({ region: ["n", "n", "n", "s", "s", "s"], ms: [1, 2, 4, 3, 5, 9] });
    act(() =>
      root.render(
        <Chart>
          <Boxen data={requests} x="region" y="ms" depth={1} />
        </Chart>,
      ),
    );
    // One level: each group's quartile box, filled at the default 0.7.
    const fills = [...paths()].filter((path) => path.getAttribute("fill-opacity") === "0.7");
    expect(fills).toHaveLength(1);
    expect(fills[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(2);
  });

  it("renders violins from their element", () => {
    const requests = table({ region: ["n", "n", "n", "s", "s", "s"], ms: [1, 2, 4, 3, 5, 9] });
    act(() =>
      root.render(
        <Chart>
          <Violin data={requests} x="region" y="ms" />
        </Chart>,
      ),
    );
    // Each violin's fill and its outline.
    const fills = [...paths()].filter((path) => path.getAttribute("fill-opacity") === "0.25");
    expect(fills).toHaveLength(1);
    expect(fills[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(2);
  });

  it("renders treemaps and sunbursts from their elements", async () => {
    const sales = table({ region: ["a", "a", "b"], country: ["x", "y", "z"], v: [1, 2, 3] });
    act(() =>
      root.render(
        <Chart>
          <Treemap data={sales} path={["region", "country"]} value="v" />
        </Chart>,
      ),
    );
    expect(host.textContent).toContain("z");
    act(() =>
      root.render(
        <Chart>
          <Sunburst data={sales} path={["region", "country"]} value="v" />
        </Chart>,
      ),
    );
    // A new mark draws on the next frame.
    await frame();
    expect([...paths()].some((path) => /A/.test(path.getAttribute("d") ?? ""))).toBe(true);
  });

  it("renders gauges and funnels from their elements", async () => {
    const timed = table({ at: time([0]), cpu: [1] });
    // @ts-expect-error a gauge shows a number field, not a time field
    expect(<Gauge data={timed} value="at" />).toBeTruthy();
    const readings = table({ cpu: [12, 73] });
    act(() =>
      root.render(
        <Chart locale="en-US">
          <Gauge data={readings} value="cpu" label="CPU" bands={[{ to: 80 }, { to: 100 }]} />
        </Chart>,
      ),
    );
    expect(host.textContent).toContain("73");
    expect(host.textContent).toContain("CPU");
    const stages = table({ stage: ["Visit", "Buy"], users: [2000, 300] });
    act(() =>
      root.render(
        <Chart locale="en-US">
          <Funnel data={stages} category="stage" value="users" />
        </Chart>,
      ),
    );
    // A new mark draws on the next frame.
    await frame();
    expect(host.textContent).toContain("Visit");
    expect(host.textContent).toContain("2,000 · 100%");
  });

  it("renders a Sankey diagram from its element", () => {
    const energy = table({
      from: ["coal", "coal", "power"],
      to: ["power", "steel", "homes"],
      twh: [5, 2, 4],
    });
    act(() =>
      root.render(
        <Chart>
          <Sankey data={energy} source="from" target="to" value="twh" nodeWidth={10} />
        </Chart>,
      ),
    );
    const bands = [...paths()].filter((path) => /C/.test(path.getAttribute("d") ?? ""));
    expect(bands).toHaveLength(3);
    expect(host.textContent).toContain("coal 7");
  });

  it("renders a radar from its element, a filled polygon per series", () => {
    const players = table({ name: ["Ana", "Bo"], speed: [8, 5], power: [6, 9], range: [4, 7] });
    act(() =>
      root.render(
        <Chart>
          <Radar
            data={players}
            fields={["speed", "power", "range"]}
            series="name"
            color="#111111"
          />
        </Chart>,
      ),
    );
    expect(host.textContent).toContain("power");
    const fills = [...paths()].filter((path) => path.getAttribute("fill-opacity") === "0.15");
    expect(fills).toHaveLength(2);
    expect(fills.map((path) => path.getAttribute("fill"))).toEqual(["#111111", "#111111"]);
  });

  it("renders a network from its element, and rebuilds it when its nodes table changes", async () => {
    const talks = table({ from: ["Ana", "Ana", "Bo"], to: ["Bo", "Cy", "Cy"] });
    const ref: { current: HercegChart | null } = { current: null };
    const teams = table({ name: ["Ana", "Bo", "Cy"], team: ["Data", "Data", "Sales"] });
    const alone = (people: typeof teams) => (
      <Chart ref={ref} locale="en-US" title="Talks">
        <Graph data={talks} source="from" target="to" nodes={people} node="name" color="team" />
      </Chart>
    );
    act(() => root.render(alone(teams)));
    expect(host.textContent).toContain("Network of 3 nodes and 3 links");
    expect(host.textContent).toContain("Sales");
    const chart = ref.current!;
    const seen: (readonly unknown[])[] = [];
    const update = chart.update.bind(chart);
    chart.update = (options) => {
      seen.push(options.marks ?? []);
      return update(options);
    };
    // Equal props over the same tables keep the mark, and with it the layout.
    act(() => root.render(alone(teams)));
    expect(seen).toHaveLength(0);
    // Another nodes table, under the same props, is another mark.
    const moved = table({ name: ["Ana", "Bo", "Cy"], team: ["Data", "Ops", "Ops"] });
    act(() => root.render(alone(moved)));
    expect(seen).toHaveLength(1);
    await frame();
    expect(host.textContent).toContain("Ops");
    expect(host.textContent).not.toContain("Sales");
  });

  it("draws a map's regions and points from their elements, with its projection", async () => {
    const square = (x: number) => [x, 0, x + 10, 0, x + 10, 10, x, 10];
    const shapes = geometry({
      coordinates: Float64Array.from([...square(0), ...square(10)]),
      ringOffsets: Int32Array.from([0, 4, 8]),
      polygonOffsets: Int32Array.from([0, 1, 2]),
      geometryOffsets: Int32Array.from([0, 1, 2]),
    });
    const regions = table({ name: ["Ada", "Bel"], gdp: [1, 2], shape: shapes });
    const places = table({ lon: [5], lat: [5] });
    const ref: { current: HercegChart | null } = { current: null };
    const map = (projection: "mercator" | "equirectangular") => (
      <Chart ref={ref} projection={projection} locale="en-US">
        <GeoShape data={regions} labelField="name" color="gdp" />
        <GeoPoint data={places} longitude="lon" latitude="lat" />
      </Chart>
    );
    act(() => root.render(map("mercator")));
    const filled = [...paths()].filter((path) => path.getAttribute("fill-rule") === "evenodd");
    expect(filled).toHaveLength(2);
    expect(host.textContent).toContain("Map of 2 regions colored by gdp");
    const chart = ref.current!;
    const seen: unknown[] = [];
    const update = chart.update.bind(chart);
    chart.update = (options) => {
      seen.push(options);
      return update(options);
    };
    act(() => root.render(map("mercator")));
    expect(seen).toHaveLength(0);
    act(() => root.render(map("equirectangular")));
    expect(seen).toHaveLength(1);
    await frame();
  });

  for (const errorMode of ["inline", "throw"] as const)
    it(`keeps the point when the credit cannot fit in ${errorMode} mode`, async () => {
      const places = table({ lon: [2], lat: [49] });
      const basemap = {
        tiles: "/tiles/{z}/{x}/{y}.png",
        attribution: { text: "Local map credit" },
      };
      const errors: ChartError[] = [];
      const hear = (error: ChartError) => errors.push(error);
      act(() =>
        root.render(
          <Chart
            width={120}
            height={30}
            renderer="svg"
            errorMode={errorMode}
            basemap={basemap}
            onError={hear}
          >
            <GeoPoint data={places} longitude="lon" latitude="lat" />
          </Chart>,
        ),
      );
      await expect.poll(() => errors.length).toBe(1);
      await frame();
      expect(errors[0]).toMatchObject({
        code: "layout-failed",
        path: "basemap.attribution",
        fatal: false,
      });
      expect(host.querySelectorAll("circle")).toHaveLength(1);
      expect(host.querySelector('[role="alert"]')).toBeNull();
    });

  contractTest(
    "basemap.react",
    async () => {
      const places = table({ lon: [15.97], lat: [45.81] });
      // Nothing answers on port 1, so the base's place says so.
      const basemap = {
        tiles: "http://127.0.0.1:1/{z}/{x}/{y}.png",
        attribution: { text: "Test tiles" },
      };
      const errors: string[] = [];
      const map = (base: typeof basemap | undefined) => (
        <Chart
          errorMode="throw"
          {...(base && { basemap: base })}
          onError={(error) => errors.push(error.path!)}
        >
          <GeoPoint data={places} longitude="lon" latitude="lat" />
        </Chart>
      );
      const notice = () =>
        [...host.querySelectorAll("div")].some(
          (div) => div.textContent === "Base map did not load.",
        );
      act(() => root.render(map(basemap)));
      await expect.poll(notice).toBe(true);
      expect(errors).toEqual(["basemap.tiles"]);
      act(() => root.render(map(undefined)));
      await frame();
      expect(notice()).toBe(false);
      expect(errors).toEqual(["basemap.tiles"]);
    },
    "adds a street map under a map, and removes it",
  );

  it("draws contours of a matrix and 2D histograms from their elements", () => {
    const field = fromMatrix(
      { x: [0, 1, 2], y: [0, 1, 2], z: [0, 1, 0, 1, 3, 1, 0, 1, 0] },
      { x: "x", y: "y" },
    );
    const pairs = table({ a: [0, 1, 1, 2], b: [0, 1, 1, 2] });
    act(() =>
      root.render(
        <Chart locale="en-US">
          <Contour data={field} x="x" y="y" color="z" thresholds={[0.5, 2]} variant="bands" />
          <Histogram data={pairs} x="a" y="b" bins={2} />
          <Hexbin data={pairs} x="a" y="b" bins={2} label="Hexagons" />
        </Chart>,
      ),
    );
    expect(host.textContent).toContain("z 0.5 – 2: 1 region");
    expect(host.textContent).toContain("Count: 4 values in 2 cells");
    expect(host.textContent).toContain("Hexagons: 4 rows in 3 hexagons");
  });

  it("draws 3D marks from their elements, keeping a turned view until the camera prop changes", async () => {
    const grid = table({ x: [0, 1, 0, 1], y: [0, 0, 1, 1], z: [1, 2, 3, 4] });
    const points = table({ x: [0.5], y: [0.5], z: [3] });
    const ref: { current: HercegChart | null } = { current: null };
    const cameras: number[] = [];
    const view = (azimuth: number) => (
      <Chart
        ref={ref}
        camera={{ azimuth }}
        locale="en-US"
        onCamera={({ camera }) => cameras.push(camera.azimuth)}
      >
        <Surface data={grid} x="x" y="y" z="z" />
        <Point3D data={points} x="x" y="y" z="z" />
        <Line3D data={grid} x="x" y="y" z="z" />
      </Chart>
    );
    act(() => root.render(view(10)));
    expect(host.textContent).toContain("Surface of z over x and y");
    expect(host.textContent).toContain("3D line through x, y, z: 4 points in 1 run.");
    const chart = ref.current!;
    chart.setCamera({ elevation: 50 });
    await frame();
    expect(cameras).toEqual([10]);
    act(() => root.render(view(10)));
    expect(chart.getCamera()).toMatchObject({ azimuth: 10, elevation: 50 });
    // A changed prop shows its camera; the application set it, so no event says so.
    act(() => root.render(view(30)));
    expect(chart.getCamera()).toMatchObject({ azimuth: 30, elevation: 25 });
    await frame();
    expect(cameras).toEqual([10]);
  });

  it("reports the camera panel from compositional 3D marks", async () => {
    const data = table({ x: [0, 1], y: [1, 0], z: [0, 1] });
    const ref: { current: HercegChart | null } = { current: null };
    const events: (readonly string[] | undefined)[] = [];
    act(() =>
      root.render(
        <Chart
          ref={ref}
          panels={panels([{ id: "a" }, { id: "b" }])}
          onCamera={({ panels }) => events.push(panels)}
        >
          <Point3D data={data} x="x" y="y" z="z" panel="a" />
          <Line3D data={data} x="x" y="y" z="z" panel="b" />
        </Chart>,
      ),
    );
    ref.current!.setCamera({ azimuth: 40 }, { panel: "b" });
    await frame();
    expect(events).toEqual([["b"]]);
    expect(ref.current!.getCamera({ panel: "a" })!.azimuth).toBe(-60);
  });

  it("reports drilling into a tree and moving a network's nodes", () => {
    const sales = table({ region: ["N", "N", "S"], country: ["a", "b", "c"], v: [1, 2, 3] });
    const ref: { current: HercegChart | null } = { current: null };
    const drills: (string | null)[] = [];
    act(() =>
      root.render(
        <Chart ref={ref} interaction={{ zoom: true }} onDrill={({ key }) => drills.push(key)}>
          <Treemap data={sales} path={["region", "country"]} value="v" />
        </Chart>,
      ),
    );
    act(() => ref.current!.setDrillRoot(["N"]));
    expect(drills).toEqual(['[0,"N"]']);
    expect(ref.current!.getDrillRoot()?.path.map(({ label }) => label)).toEqual(["N"]);
    // Each subplot's tree drills alone, its events naming it.
    const scoped: unknown[] = [];
    act(() =>
      root.render(
        <Chart
          ref={ref}
          panels={panels([{ id: "a" }, { id: "b" }])}
          interaction={{ zoom: true }}
          onDrill={({ key, panels }) => scoped.push([key, panels])}
        >
          <Treemap data={sales} path={["region", "country"]} value="v" panel="a" />
          <Treemap data={sales} path={["region", "country"]} value="v" panel="b" />
        </Chart>,
      ),
    );
    act(() => ref.current!.setDrillRoot(["S"], { panel: "b" }));
    expect(scoped).toEqual([['[1,"S"]', ["b"]]]);
    const talks = table({ from: ["a", "b"], to: ["b", "c"] });
    const moves: unknown[] = [];
    act(() =>
      root.render(
        <Chart
          ref={ref}
          interaction={{ drag: true }}
          onItemMove={({ position }) => moves.push(position)}
        >
          <Graph data={talks} source="from" target="to" />
        </Chart>,
      ),
    );
    act(() => ref.current!.setItemPosition('[0,"a"]', { x: 1, y: 2 }));
    expect(moves).toEqual([{ x: 1, y: 2 }]);
  });

  it("builds annotations from constants or from their own data", () => {
    const events = table({ at: [1, 2], name: ["deploy", "rollback"] });
    act(() =>
      root.render(
        <Chart>
          <Region x1={0.5} x2={1.5} />
          <Line data={metrics} x="t" y="a" />
          <Rule data={events} x="at" label={{ field: "name" }} />
          <Text x={3} y={4} label="peak" />
        </Chart>,
      ),
    );
    // The region and the line; rules and text are drawn as guides.
    expect(paths()).toHaveLength(2);
    expect(host.textContent).toContain("deploy");
    expect(host.textContent).toContain("rollback");
    expect(host.textContent).toContain("peak");
  });

  it("calls the latest draw of a custom mark, which sees new props", async () => {
    const labels = () =>
      [...host.querySelectorAll('[data-kind="shapes"] text')].map((t) => t.textContent);
    const view = (label: string) => (
      <Chart>
        <Line data={metrics} x="t" y="a" />
        <Custom draw={({ text, x, y }) => text(x(1), y(2), label)} />
      </Chart>
    );
    act(() => root.render(view("first")));
    expect(labels()).toEqual(["first"]);
    act(() => root.render(view("second")));
    await frame();
    expect(labels()).toEqual(["second"]);
  });

  it("passes series options to custom marks, which then have legend entries and tooltips", () => {
    let chart: HercegChart | null = null;
    const drawn: string[][] = [];
    function App() {
      const ref = useRef<HercegChart | null>(null);
      chart = ref.current ?? chart;
      return (
        <Chart ref={ref}>
          <Custom
            data={metrics}
            x="t"
            y={["a", "b"]}
            pointText={(row, format, s) => `${format.y(s.y[row]!)} req`}
            draw={({ series, circle, x, y }) => {
              drawn.push(series.map((s) => s.label));
              for (const s of series) circle(x(s.x[0]!), y(s.y[0]!), 3, { fill: s.color });
            }}
          />
        </Chart>
      );
    }
    act(() => root.render(<App />));
    act(() => root.render(<App />));
    const buttons = host.querySelectorAll("button");
    expect([...buttons].map((button) => button.textContent)).toEqual(["a", "b"]);
    const mounted = chart as unknown as HercegChart;
    const inspection = mounted.inspect(
      mounted.toPixel(1, { axis: "x" })!,
      mounted.toPixel(2, { axis: "y" })!,
    )!;
    expect(inspection.points.map((p) => p.text)).toEqual(["2 req", "3 req"]);
    act(() => buttons[0]!.click());
    (chart as unknown as HercegChart).render();
    expect(drawn.at(-1)).toEqual(["b"]);
  });

  it("passes channels to custom marks and regions, read through the chart's scales", async () => {
    const spans = table({ a: [0, 2], b: [1, 3], w: [0, 1], kind: ["x", "y"] });
    const widths: (number | undefined)[] = [];
    let chart: HercegChart | null = null;
    act(() =>
      root.render(
        <Chart
          ref={(mounted) => {
            chart = mounted ?? chart;
          }}
          renderer="svg"
          scales={{
            widths: { type: "linear", range: [1, 5] },
            kinds: { type: "ordinal", domain: ["x", "y"], map: { x: "#ff0000", y: "#0000ff" } },
          }}
        >
          <Region data={spans} x1="a" x2="b" encode={{ fill: { field: "kind", scale: "kinds" } }} />
          <Custom
            data={spans}
            x={["a", "b"]}
            y="w"
            encode={{ strokeWidth: { field: "w", scale: "widths" } }}
            draw={({ series, item, path, encoded }) => {
              widths.length = 0;
              for (let row = 0; row < spans.length; row++) {
                widths.push(encoded("strokeWidth", row));
                item(series[0]!, row, () => path("M0 0L10 10", { stroke: "#000000" }));
              }
            }}
          />
        </Chart>,
      ),
    );
    // Channels are read by code the chart loads first.
    await (chart as unknown as HercegChart).loading;
    expect(widths).toEqual([1, 5]);
    const fills = [...host.querySelectorAll('[data-kind="rect"]')].map((shape) =>
      shape.getAttribute("fill"),
    );
    expect(fills).toEqual(["#ff0000", "#0000ff"]);
  });

  it("keeps custom marks given as marks only while they are the same object", async () => {
    // A custom mark's spec does not describe what it draws.
    const badge = (label: string) => custom({ draw: ({ text, x, y }) => text(x(1), y(2), label) });
    const labels = () =>
      [...host.querySelectorAll('[data-kind="shapes"] text')].map((t) => t.textContent);
    const view = (label: string) => (
      <Chart marks={[line(metrics, { x: "t", y: "a" }), badge(label)]} />
    );
    act(() => root.render(view("first")));
    act(() => root.render(view("second")));
    await frame();
    expect(labels()).toEqual(["second"]);
  });

  it("calls the latest event handlers without resubscribing", () => {
    let chart: HercegChart | null = null;
    const seen: string[] = [];
    function App({ name }: { name: string }) {
      const ref = useRef<HercegChart | null>(null);
      chart = ref.current ?? chart;
      return (
        <Chart
          ref={ref}
          onSelect={({ selection }) =>
            seen.push(`${name}:${selection?.kind === "brush" ? selection.x?.join("-") : ""}`)
          }
        >
          <Line data={metrics} x="t" y="a" />
        </Chart>
      );
    }
    act(() => root.render(<App name="one" />));
    act(() => root.render(<App name="two" />));
    act(() => (chart as unknown as HercegChart).select([1, 2]));
    expect(seen).toEqual(["two:1-2"]);
  });

  it("binds a row selection, kept across re-renders while its store and channel are", () => {
    const store = selectionStore(metrics);
    const other = selectionStore(metrics);
    const seen: unknown[] = [];
    const ref: { current: HercegChart | null } = { current: null };
    function App({ tick, bound }: { tick: number; bound: typeof store }) {
      return (
        <Chart
          ref={ref}
          title={`tick ${tick % 1}`}
          rowSelection={rowSelection({ store: bound, channel: "focus" })}
          onRowSelection={({ selection }) => seen.push(selection)}
        >
          <Line data={metrics} x="t" y="a" />
        </Chart>
      );
    }
    act(() => root.render(<App tick={1} bound={store} />));
    const chart = ref.current!;
    let updates = 0;
    const update = chart.update.bind(chart);
    chart.update = (options) => {
      updates++;
      return update(options);
    };
    // A new binding of the same store and channel is the same binding.
    act(() => root.render(<App tick={2} bound={store} />));
    expect(updates).toBe(0);
    const rows = selectRows(new RowSet(metrics).add(1));
    act(() => store.set("focus", rows));
    expect(seen).toEqual([rows]);
    // Another store rebinds the chart.
    act(() => root.render(<App tick={3} bound={other} />));
    expect(updates).toBe(1);
    act(() => store.set("focus", null));
    expect(seen).toEqual([rows]);
    act(() => other.set("focus", rows));
    expect(seen).toEqual([rows, rows]);
  });

  it("draws a selection's part of summaries, and exports it", () => {
    const store = selectionStore(metrics);
    const ref: { current: HercegChart | null } = { current: null };
    act(() =>
      root.render(
        <Chart ref={ref} rowSelection={rowSelection({ store, channel: "focus" })}>
          <Histogram data={metrics} x="a" bins={[0, 2, 4, 6]} />
        </Chart>,
      ),
    );
    expect(ref.current!.toSVG()).not.toContain('fill-opacity="0.25"');
    act(() => store.set("focus", selectRows(new RowSet(metrics).add(1))));
    // The bin of 2 and 3 holds one selected row: half of its bar, the rest dimmed.
    expect(ref.current!.toSVG()).toContain('fill-opacity="0.25"');
    expect(ref.current!.toSVG()).toContain("1 of 4 rows selected.");
  });

  it("refuses props that are no chart options, undefined ones too, naming the option meant", async () => {
    const errors: string[] = [];
    const render = (props: object) =>
      act(() =>
        root.render(
          <Chart onError={(error) => errors.push(error.message)} {...props}>
            <Line data={metrics} x="t" y="a" />
          </Chart>,
        ),
      );
    render({ y2: undefined });
    expect(errors).toEqual(['y2: no such chart option; did you mean "yRight"?']);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    render({ lang: "fr" });
    expect(errors.at(-1)).toBe(
      "lang: no such chart option; remove it, or set attributes of the chart's element with hostAttrs",
    );
    // What options hold the chart refuses, once its full check of options is here.
    render({ padding: { lft: 10 } });
    await expect
      .poll(() => errors.at(-1))
      .toBe('padding.lft: no such option; did you mean "left"?');
    // The chart draws once the props are its own.
    render({});
    await expect.poll(() => host.querySelector('[role="alert"]')).toBeNull();
    expect(paths()).toHaveLength(1);
  });

  it("gives host attributes and hostAttrs to the chart's element", () => {
    const clicks: string[] = [];
    act(() =>
      root.render(
        <Chart
          className="sales"
          id="sales-chart"
          role="figure"
          tabIndex={0}
          aria-label="Sales by day"
          data-kind="line"
          onDoubleClick={() => clicks.push("double")}
          hostAttrs={{ lang: "fr", hidden: false }}
          title="Sales"
        >
          <Line data={metrics} x="t" y="a" />
        </Chart>,
      ),
    );
    const element = host.firstElementChild as HTMLElement;
    expect(element.className).toBe("sales");
    expect(element.id).toBe("sales-chart");
    expect(element.getAttribute("role")).toBe("figure");
    expect(element.tabIndex).toBe(0);
    expect(element.getAttribute("aria-label")).toBe("Sales by day");
    expect(element.dataset.kind).toBe("line");
    expect(element.lang).toBe("fr");
    // `title` is the chart's title, not the element's.
    expect(element.hasAttribute("title")).toBe(false);
    element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(clicks).toEqual(["double"]);
  });

  it("tells onRender of the first frame, with the ref set", () => {
    const panels: number[] = [];
    function App() {
      const ref = useRef<HercegChart | null>(null);
      return (
        <Chart ref={ref} onRender={() => panels.push(ref.current!.getPanels().length)}>
          <Line data={metrics} x="t" y="a" />
        </Chart>
      );
    }
    act(() => root.render(<App />));
    expect(panels).toEqual([1]);
  });

  it("tells onRender of the revision the first frame drew, not of later changes", () => {
    const revisions: number[] = [];
    let drawn: number | undefined;
    let selected = false;
    function App() {
      return (
        <Chart
          ref={(chart) => {
            // A ref selecting before onRender hears of the first frame.
            if (!chart || selected) return;
            selected = true;
            drawn = chart.revision;
            chart.select([1, 2]);
          }}
          interaction={{ brush: "x" }}
          onRender={({ revision }) => revisions.push(revision)}
        >
          <Line data={metrics} x="t" y="a" />
        </Chart>
      );
    }
    act(() => root.render(<App />));
    expect(revisions[0]).toBe(drawn);
  });

  it("tells onRender of no first frame when none drew", () => {
    const revisions: number[] = [];
    act(() =>
      root.render(
        <Chart
          animation={{ duration: -1 }}
          onError={() => {}}
          onRender={({ revision }) => revisions.push(revision)}
        >
          <Line data={metrics} x="t" y="a" />
        </Chart>,
      ),
    );
    expect(revisions).toEqual([]);
  });

  it("reports hiding that an update makes to the handler given with it", () => {
    const ref: { current: HercegChart | null } = { current: null };
    const seen: string[] = [];
    // The second line reads a table of its own: going, it takes what it stands for along.
    const others = table({ t: [0, 1, 2, 3], b: [4, 3, 2, 1] });
    function App({ name, both }: { name: string; both: boolean }) {
      return (
        <Chart ref={ref} onVisibility={({ hidden }) => seen.push(`${name}:${hidden.length}`)}>
          <Line data={metrics} x="t" y="a" />
          {both && <Line data={others} x="t" y="b" />}
        </Chart>
      );
    }
    act(() => root.render(<App name="one" both />));
    act(() => ref.current!.setVisibility(ref.current!.getLegend()[1]!.key, false));
    // The second line goes, and its hidden key with it.
    act(() => root.render(<App name="two" both={false} />));
    expect(seen).toEqual(["one:1", "two:0"]);
  });

  it("passes the whole view to onViewport", () => {
    let chart: HercegChart | null = null;
    const views: unknown[] = [];
    function App() {
      const ref = useRef<HercegChart | null>(null);
      chart = ref.current ?? chart;
      return (
        <Chart ref={ref} onViewport={(view) => views.push(view)}>
          <Line data={metrics} x="t" y="a" />
        </Chart>
      );
    }
    act(() => root.render(<App />));
    act(() => root.render(<App />));
    act(() => (chart as unknown as HercegChart).setViewport({ x: [1, 2], y: [0, 5] }));
    expect(views).toMatchObject([
      {
        cause: "api",
        scales: [
          { scale: "x", view: [1, 2] },
          { scale: "y", view: [0, 5] },
        ],
      },
    ]);
  });

  it("keeps the committed handler while a transition is suspended", async () => {
    let chart: HercegChart | null = null;
    const seen: string[] = [];
    const pending = new Promise<never>(() => {});
    function Waits({ wait }: { wait: boolean }) {
      if (wait) use(pending);
      return null;
    }
    function App({ name, wait }: { name: string; wait: boolean }) {
      const ref = useRef<HercegChart | null>(null);
      chart = ref.current ?? chart;
      return (
        <Suspense fallback={null}>
          <Chart ref={ref} onSelect={() => seen.push(name)}>
            <Line data={metrics} x="t" y="a" />
          </Chart>
          <Waits wait={wait} />
        </Suspense>
      );
    }
    act(() => root.render(<App name="one" wait={false} />));
    // The transition suspends, so React keeps showing render "one".
    act(() => startTransition(() => root.render(<App name="two" wait />)));
    act(() => (chart as unknown as HercegChart).select([1, 2]));
    expect(seen).toEqual(["one"]);
  });

  it("applies prop changes to the same chart", () => {
    let chart: HercegChart | null = null;
    function App({ title }: { title: string }) {
      const ref = useRef<HercegChart | null>(null);
      chart = ref.current ?? chart;
      return (
        <Chart ref={ref} title={title}>
          <Line data={metrics} x="t" y="a" />
        </Chart>
      );
    }
    act(() => root.render(<App title="One" />));
    const figure = host.querySelector('[role="figure"]')!;
    act(() => root.render(<App title="Two" />));
    expect(host.querySelector('[role="figure"]')).toBe(figure);
    expect(figure.getAttribute("aria-label")).toBe("Two");
  });

  it("does not update the chart when a re-render changes nothing", () => {
    const ref: { current: HercegChart | null } = { current: null };
    // The parent re-renders with a new prop; the chart's own props stay equal.
    function App(_: { tick: number }) {
      return (
        <Chart ref={ref} y={{ title: "ms" }}>
          <Line data={metrics} x="t" y="a" />
        </Chart>
      );
    }
    const view = (tick: number) => <App tick={tick} />;
    act(() => root.render(view(1)));
    const chart = ref.current!;
    let updates = 0;
    const update = chart.update.bind(chart);
    chart.update = (options) => {
      updates++;
      return update(options);
    };
    act(() => root.render(view(2)));
    expect(updates).toBe(0);
  });

  it("orders a category axis' bands by its domain, and by a new one", () => {
    const sales = table({ region: ["North", "South", "East"], v: [1, 2, 3] });
    const ref: { current: HercegChart | null } = { current: null };
    function App({ order }: { order: string[] }) {
      return (
        <Chart ref={ref} x={{ domain: order }}>
          <Bar data={sales} x="region" y="v" />
        </Chart>
      );
    }
    act(() => root.render(<App order={["East", "Central"]} />));
    const categories = () => ref.current!.getPanels()[0]!.x!.categories;
    expect(categories()).toEqual(["East", "Central", "North", "South"]);
    act(() => root.render(<App order={["South", "North", "East"]} />));
    ref.current!.render();
    expect(categories()).toEqual(["South", "North", "East"]);
  });

  it("draws a panel per facet value and keeps equal facets without updating", () => {
    const sales = table({ t: [0, 1, 0, 1], v: [1, 2, 3, 4], region: ["N", "N", "S", "S"] });
    const ref: { current: HercegChart | null } = { current: null };
    function App({ field }: { field: string }) {
      return (
        <Chart ref={ref} facet={facet(field)}>
          <Line data={sales} x="t" y="v" />
        </Chart>
      );
    }
    act(() => root.render(<App field="region" />));
    const chart = ref.current!;
    expect(chart.getPanels().map((p) => p.key)).toEqual(["N", "S"]);
    let updates = 0;
    const update = chart.update.bind(chart);
    chart.update = (options) => {
      updates++;
      return update(options);
    };
    // A new facet object for the same field is the same option.
    act(() => root.render(<App field="region" />));
    expect(updates).toBe(0);
  });

  it("moves the x axis on top and holds it in its room as the x prop changes", async () => {
    const ref: { current: HercegChart | null } = { current: null };
    function App({ x }: { x: { place?: { side: "top" | "bottom" }; room?: number } }) {
      return (
        <Chart ref={ref} height={300} x={x}>
          <Line data={metrics} x="t" y="a" />
        </Chart>
      );
    }
    const plot = () => {
      const { y, height } = ref.current!.getPanels()[0]!.plot;
      return { top: y, height };
    };
    act(() => root.render(<App x={{}} />));
    await act(() => ref.current!.loading);
    const plain = plot();
    // Both are the guide compiler's: it loads as the prop first needs it.
    act(() => root.render(<App x={{ room: 30 }} />));
    await act(() => ref.current!.loading);
    await act(frame);
    expect(plot().top).toBe(plain.top);
    // The chart's 2 px of padding below the room.
    expect(plot().top + plot().height).toBe(300 - 2 - 30);
    act(() => root.render(<App x={{ place: { side: "top" }, room: 30 }} />));
    await act(frame);
    expect(plot().top).toBe(plain.top + 30);
  });

  it("draws OHLC bars, and keeps equal breaks without updating", () => {
    const day = 86_400_000;
    const prices = table({
      t: time([0, 1, 4].map((d) => Date.UTC(2025, 9, 9) + d * day)),
      o: [10, 12, 9],
      h: [13, 12.5, 9.5],
      l: [9, 8, 8.5],
      c: [12, 9, 9],
    });
    const ref: { current: HercegChart | null } = { current: null };
    function App({ days }: { days: ("sat" | "sun")[] }) {
      return (
        <Chart ref={ref} timeZone="UTC" x={{ breaks: timeBreaks([{ weekdays: days }]) }}>
          <Candlestick data={prices} x="t" open="o" high="h" low="l" close="c" variant="ohlc" />
        </Chart>
      );
    }
    act(() => root.render(<App days={["sat", "sun"]} />));
    const chart = ref.current!;
    expect(host.querySelector("svg rect:is([clip-path], [clip-path] *)")).toBeNull();
    // Thursday, Friday, and Monday a day apart.
    const [thu, fri, mon] = [0, 1, 4].map(
      (d) => chart.toPixel(Date.UTC(2025, 9, 9) + d * day, { axis: "x" })!,
    );
    expect(mon! - fri!).toBeCloseTo(fri! - thu!, 6);
    let updates = 0;
    const update = chart.update.bind(chart);
    chart.update = (options) => {
      updates++;
      return update(options);
    };
    // New breaks with the same rules are the same option; other rules are not.
    act(() => root.render(<App days={["sat", "sun"]} />));
    expect(updates).toBe(0);
    act(() => root.render(<App days={["sun"]} />));
    expect(updates).toBe(1);
  });

  it("draws a navigator, keeps an equal one without updating, and removes it", async () => {
    const ref: { current: HercegChart | null } = { current: null };
    function App({ height }: { height?: number }) {
      return (
        <Chart ref={ref} {...(height !== undefined && { navigator: rangeNavigator({ height }) })}>
          <Line data={metrics} x="t" y="a" />
        </Chart>
      );
    }
    act(() => root.render(<App height={40} />));
    const chart = ref.current!;
    await chart.loading;
    expect(host.querySelectorAll('[aria-label="Range navigator"] [role="slider"]')).toHaveLength(3);
    let updates = 0;
    const update = chart.update.bind(chart);
    chart.update = (options) => {
      updates++;
      return update(options);
    };
    act(() => root.render(<App height={40} />));
    expect(updates).toBe(0);
    act(() => root.render(<App />));
    expect(updates).toBe(1);
    expect(host.querySelector('[aria-label="Range navigator"]')).toBeNull();
  });

  it("keeps unchanged marks when a sibling mark changes", () => {
    const ref: { current: HercegChart | null } = { current: null };
    const view = (limit: number) => (
      <Chart ref={ref}>
        <Line data={metrics} x="t" y="a" />
        <Rule y={limit} />
      </Chart>
    );
    act(() => root.render(view(2)));
    const chart = ref.current!;
    const seen: (readonly unknown[])[] = [];
    const update = chart.update.bind(chart);
    chart.update = (options) => {
      seen.push(options.marks ?? []);
      return update(options);
    };
    act(() => root.render(view(3)));
    act(() => root.render(view(4)));
    expect(seen).toHaveLength(2);
    // The line mark is the same object in both updates; only the rule changed.
    expect(seen[1]![0]).toBe(seen[0]![0]);
    expect(seen[1]![1]).not.toBe(seen[0]![1]);
  });

  it("sizes its container from width and height", () => {
    act(() =>
      root.render(
        <Chart width={300} height={150}>
          <Line data={metrics} x="t" y="a" />
        </Chart>,
      ),
    );
    const box = (host.firstElementChild as HTMLElement).getBoundingClientRect();
    expect([box.width, box.height]).toEqual([300, 150]);
  });

  it("resets options that are no longer passed", () => {
    const ref: { current: HercegChart | null } = { current: null };
    const line = <Line data={metrics} x="t" y="a" />;
    act(() =>
      root.render(
        <Chart ref={ref} title="Old" width={300} theme="dark">
          {line}
        </Chart>,
      ),
    );
    act(() => root.render(<Chart ref={ref}>{line}</Chart>));
    const svg = ref.current!.toSVG();
    expect(svg).not.toContain("Old");
    // Back to the light theme's text color and the container's full width.
    expect(svg).toMatch(/width="600"/);
    expect((host.firstElementChild as HTMLElement).getBoundingClientRect().width).toBe(600);
  });

  it("applies new props before parent layout effects run", () => {
    const seen: string[] = [];
    function App({ title }: { title: string }) {
      const ref = useRef<HercegChart | null>(null);
      useLayoutEffect(() => {
        seen.push(ref.current!.toSVG().includes(title) ? title : "stale");
      });
      return (
        <Chart ref={ref} title={title}>
          <Line data={metrics} x="t" y="a" />
        </Chart>
      );
    }
    act(() => root.render(<App title="First" />));
    act(() => root.render(<App title="Second" />));
    expect(seen).toEqual(["First", "Second"]);
  });

  it("treats options written in another key order as unchanged", () => {
    const ref: { current: HercegChart | null } = { current: null };
    const view = (x: { title: string; grid: boolean }) => (
      <Chart ref={ref} x={x}>
        <Line data={metrics} x="t" y="a" />
      </Chart>
    );
    act(() => root.render(view({ title: "X", grid: true })));
    let updates = 0;
    const update = ref.current!.update.bind(ref.current);
    ref.current!.update = (options) => {
      updates++;
      return update(options);
    };
    act(() => root.render(view({ grid: true, title: "X" })));
    expect(updates).toBe(0);
  });

  it("streams table changes without re-rendering React", async () => {
    const live = table({ t: [0, 1], v: [1, 2] }, { maxRows: 100 });
    let renders = 0;
    function App() {
      renders++;
      return (
        <Chart>
          <Line data={live} x="t" y="v" />
        </Chart>
      );
    }
    act(() => root.render(<App />));
    const before = paths()[0]!.getAttribute("d");
    for (let i = 2; i < 50; i++) live.appendRow({ t: i, v: i % 7 });
    await frame();
    expect(paths()[0]!.getAttribute("d")).not.toBe(before);
    expect(renders).toBe(1);
  });

  it("exposes the chart through a ref and destroys it on unmount", () => {
    const ref: { current: HercegChart | null } = { current: null };
    act(() =>
      root.render(
        <Chart ref={ref}>
          <Bar data={table({ k: ["x", "y"], v: [1, 2] })} x="k" y="v" />
        </Chart>,
      ),
    );
    expect(ref.current?.toSVG()).toContain("<svg");
    act(() => root.render(<div />));
    expect(host.querySelector('[role="figure"]')).toBeNull();
    expect(ref.current).toBeNull();
  });

  it("survives StrictMode's double mount, aborting discarded readiness and resolving kept readiness", async () => {
    let release = () => {};
    const checking = new Promise<typeof import("../../herceg/src/options/check.ts")>((resolve) => {
      release = () => resolve(import("../../herceg/src/options/check.ts"));
    });
    forgetChecks(() => checking);
    const charts: HercegChart[] = [];
    const ready: Promise<unknown>[] = [];
    const errors: unknown[] = [];
    try {
      act(() =>
        root.render(
          <StrictMode>
            <Chart
              onError={(error) => errors.push(error)}
              ref={(chart) => {
                if (!chart) return;
                charts.push(chart);
                chart.on("error", ({ error }) => errors.push(error));
                ready.push(
                  chart.ready.then(
                    () => chart.toSVG(),
                    (error: unknown) => error,
                  ),
                );
              }}
            >
              <Line data={metrics} x="t" y="a" />
            </Chart>
          </StrictMode>,
        ),
      );
      expect(charts).toHaveLength(2);
      expect(await ready[0]).toBeInstanceOf(DOMException);
      expect(await ready[0]).toMatchObject({ name: "AbortError" });
      release();
      expect(await ready[1]).toContain("<svg");
      expect(errors).toEqual([]);
      expect(host.querySelectorAll('[role="figure"]')).toHaveLength(1);
    } finally {
      release();
      await Promise.all(charts.map((chart) => chart.loading));
      forgetChecks();
    }
  });

  it("renders tooltip content in the chart's box, with the application's context", async () => {
    const Unit = createContext("");
    let renders = 0;
    function Content({ text }: { text: string }) {
      renders++;
      return <b>{`${text} ${useContext(Unit)}`}</b>;
    }
    const ref: { current: HercegChart | null } = { current: null };
    const show = (
      renderTooltip?: (i: { value: number; points: { text: string }[] }) => React.ReactNode,
    ) =>
      act(() =>
        root.render(
          <Unit value="ms">
            <Chart ref={ref} locale="en-US" renderTooltip={renderTooltip}>
              <Line data={metrics} x="t" y="a" tooltip={{ fields: ["b"] }} />
            </Chart>
          </Unit>,
        ),
      );
    show((inspection) =>
      inspection.value === 0 ? null : <Content text={inspection.points[0]!.text} />,
    );
    await ref.current!.loading;
    const hover = async (x: number) => {
      const chart = ref.current!;
      const rect = chart.root.getBoundingClientRect();
      const { plot } = chart.getPanels()[0]!;
      await act(async () => {
        chart.root.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: rect.left + chart.toPixel(x, { axis: "x" })!,
            clientY: rect.top + plot.y + plot.height / 2,
          }),
        );
        chart.render();
      });
    };
    const box = () =>
      [...host.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
        (div) => div.style.display === "block",
      );
    await hover(1);
    expect(box()!.textContent).toBe("2 ms");
    expect(box()!.querySelector("b")).not.toBeNull();
    // Moving within what the tooltip is at renders nothing again.
    const before = renders;
    await hover(1);
    expect(renders).toBe(before);
    await hover(2);
    expect(box()!.textContent).toBe("3 ms");
    // Null shows the built-in content.
    await hover(0);
    expect([...box()!.children].map((row) => row.textContent)).toEqual(["0", "a1", "b4"]);
    // A new prop that gives content where the last gave none shows it, without a move.
    show((inspection) => <Content text={`at ${inspection.value}`} />);
    await act(async () => ref.current!.render());
    expect(box()!.textContent).toBe("at 0 ms");
    // And one that gives none shows the built-in content.
    show((inspection) => (inspection.value === 0 ? null : <Content text="other" />));
    await act(async () => ref.current!.render());
    expect([...box()!.children].map((row) => row.textContent)).toEqual(["0", "a1", "b4"]);
    // Without renderTooltip, the built-in content shows the fields.
    show(undefined);
    await hover(3);
    expect([...box()!.children].map((row) => row.textContent)).toEqual(["3", "a4", "b1"]);
  });

  it("never renders tooltip content of an inspection of data that changed since", async () => {
    const long = table({
      t: Array.from({ length: 100 }, (_, i) => i),
      v: Array.from({ length: 100 }, (_, i) => i % 7),
    });
    const short = table({
      t: Array.from({ length: 20 }, (_, i) => i),
      v: Array.from({ length: 20 }, (_, i) => i % 5),
    });
    const ref: { current: HercegChart | null } = { current: null };
    // Content reading the table rendered now, as an application filtering its data does.
    const show = (data: typeof long) =>
      act(() =>
        root.render(
          <Chart
            ref={ref}
            locale="en-US"
            renderTooltip={(inspection) => (
              <b>{`row ${data.value("t", inspection.points[0]!.row!)}`}</b>
            )}
          >
            <Line data={data} x="t" y="v" />
          </Chart>,
        ),
      );
    show(long);
    await ref.current!.loading;
    const chart = ref.current!;
    const rect = chart.root.getBoundingClientRect();
    const { plot } = chart.getPanels()[0]!;
    await act(async () => {
      chart.root.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: rect.left + chart.toPixel(90, { axis: "x" })!,
          clientY: rect.top + plot.y + plot.height / 2,
        }),
      );
      chart.render();
    });
    const box = () =>
      [...host.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
        (div) => div.style.display === "block",
      );
    expect(box()!.textContent).toBe("row 90");
    // A filter replaces the table with a shorter one: row 90 is no row of it.
    show(short);
    await act(async () => chart.render());
    expect(box()!.textContent).toMatch(/^row 1\d$/);
    // Rows dropped in place, then a render of the parent before the chart's next frame.
    const at = Number(box()!.textContent!.slice(4));
    short.dropFirst(at);
    show(short);
    await act(async () => chart.render());
    expect(box()!.textContent).toMatch(/^row \d+$/);
  });

  it("draws what onHover changes in the chart's data in the frame of the move", async () => {
    const data = table({ t: [0, 1, 2, 3], v: [1, 3, 2, 4] });
    const ref: { current: HercegChart | null } = { current: null };
    let changed: number | undefined;
    act(() =>
      root.render(
        <Chart
          ref={ref}
          onHover={() => {
            if (changed !== undefined) return;
            data.setColumn("v", Float64Array.of(2, 4, 3, 5));
            changed = ref.current!.revision;
          }}
        >
          <Line data={data} x="t" y="v" />
        </Chart>,
      ),
    );
    const chart = ref.current!;
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    const rect = chart.root.getBoundingClientRect();
    const { plot } = chart.getPanels()[0]!;
    chart.root.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: rect.left + plot.x + plot.width / 2,
        clientY: rect.top + plot.y + plot.height / 2,
      }),
    );
    await frame();
    expect(changed).toBeDefined();
    expect(chart.drawnRevision).toBe(changed);
  });

  it("never renders tooltip content of an inspection of marks replaced since", async () => {
    const data = table({ t: [0, 1, 2, 3], v: [1, 3, 2, 4] });
    const ref: { current: HercegChart | null } = { current: null };
    const named: (string | undefined)[] = [];
    const show = (id: string) =>
      act(() =>
        root.render(
          <Chart
            ref={ref}
            locale="en-US"
            renderTooltip={(inspection) => {
              named.push(inspection.points[0]?.markId);
              return <b>{inspection.points[0]?.markId}</b>;
            }}
          >
            <Line id={id} data={data} x="t" y="v" />
          </Chart>,
        ),
      );
    show("a");
    await ref.current!.loading;
    const chart = ref.current!;
    const rect = chart.root.getBoundingClientRect();
    const { plot } = chart.getPanels()[0]!;
    await act(async () => {
      chart.root.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: rect.left + chart.toPixel(2, { axis: "x" })!,
          clientY: rect.top + plot.y + plot.height / 2,
        }),
      );
      chart.render();
    });
    const box = () =>
      [...host.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
        (div) => div.style.display === "block",
      );
    expect(box()!.textContent).toBe("a");
    // Another mark over the same table: the inspection names mark a, which is gone.
    named.length = 0;
    show("b");
    await act(async () => chart.render());
    expect(named).not.toContain("a");
    expect(box()!.textContent).toBe("b");
  });

  it("rejects children that are not marks, in its place or thrown", () => {
    act(() =>
      root.render(
        <Chart>
          <span />
        </Chart>,
      ),
    );
    expect(host.querySelector('[role="alert"]')!.textContent).toMatch(/mark elements/);
    expect(() =>
      act(() =>
        root.render(
          <Chart errorMode="throw">
            <span />
          </Chart>,
        ),
      ),
    ).toThrow(/mark elements/);
  });
});

describe("<Chart> with value axes of yAxes", () => {
  const months = table({
    month: ["Jan", "Feb", "Mar", "Apr"],
    revenue: [48_200, 51_900, 47_300, 60_100],
    orders: [38, 41, 36, 52],
    rate: [0.021, 0.024, 0.019, 0.031],
  });
  const orders = {
    name: "orders",
    place: { side: "right" },
    title: "Orders",
    tooltipFormat: { number: ",.0f" },
  } as const;
  const rate = {
    name: "rate",
    place: { side: "right" },
    title: "Conversion rate",
    format: { number: ".0%" },
    tooltipFormat: { number: ".1%" },
  } as const;
  /** Where the axis title `text` starts, from the chart's left. */
  const titleAt = (text: string) =>
    [...host.querySelectorAll("svg text")]
      .find((node) => node.textContent === text)!
      .getBoundingClientRect().left;

  it("draws Novi's chart of three measures, its axes reordered, and one taken away with its mark", async () => {
    let chart: HercegChart | null = null;
    // Each update's value axes and number of marks.
    const calls: [string[] | undefined, number | undefined][] = [];
    const view = (axes: readonly (typeof orders | typeof rate)[], withOrders = true) => (
      <Chart
        ref={(value) => {
          chart = value;
        }}
        animation={false}
        y={{ title: "Revenue (USD)", tooltipFormat: { number: ",.0f", prefix: "$" } }}
        yAxes={axes}
      >
        <Bar data={months} x="month" y="revenue" />
        {withOrders && <Line data={months} x="month" y="orders" axis="orders" />}
        <Line data={months} x="month" y="rate" axis="rate" />
      </Chart>
    );
    act(() => root.render(view([orders, rate])));
    const made = chart!;
    // Charts with yAxes draw their axes with the guide compiler, loaded first.
    for (let loading = made.loading; loading; loading = made.loading) await act(() => loading);
    const update = made.update.bind(made);
    made.update = (options) => {
      calls.push([options.yAxes?.map(({ name }) => name), options.marks?.length]);
      return update(options);
    };
    // Both on the right, outward in the order declared; the rate's domain its own.
    expect(titleAt("Orders")).toBeLessThan(titleAt("Conversion rate"));
    expect(Object.keys(made.getPanels()[0]!.yAxes!)).toEqual(["orders", "rate"]);
    const [low, high] = made.getPanels()[0]!.yAxes!.rate!.domain;
    expect(low).toBeLessThanOrEqual(0.019);
    expect(high).toBeGreaterThanOrEqual(0.031);
    expect(high).toBeLessThan(0.05);
    // Declared the other way round, the rate stands next to the plot.
    act(() => root.render(view([rate, orders])));
    act(() => made.render());
    expect(chart).toBe(made);
    expect(titleAt("Conversion rate")).toBeLessThan(titleAt("Orders"));
    expect(calls).toEqual([[["rate", "orders"], 3]]);
    // The orders axis and its line go in one update, which the chart takes.
    act(() => root.render(view([rate], false)));
    act(() => made.render());
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual([["rate"], 2]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(Object.keys(made.getPanels()[0]!.yAxes!)).toEqual(["rate"]);
    expect(made.getPanels()[0]!.yAxes!.rate!.domain).toEqual([low, high]);
    const titles = [...host.querySelectorAll("svg text")].map((text) => text.textContent);
    expect(titles).toContain("Conversion rate");
    expect(titles).not.toContain("Orders");
  });
});

describe("<Chart> with clickable items", () => {
  it("shows the pointer over them while onClick listens, as handlers and options change", async () => {
    let chart: HercegChart | null = null;
    const draw = (
      onClick: ChartProps["onClick"],
      clickable: NonNullable<ChartProps["interaction"]>["clickable"] = true,
    ) =>
      root.render(
        <Chart
          ref={(value) => {
            chart = value;
          }}
          interaction={{ clickable }}
          onClick={onClick}
        >
          <Line data={metrics} x="t" y="a" />
        </Chart>,
      );
    /** The cursor over the line's observation at t = 2, the pointer resting there. */
    const cursor = async () => {
      const rect = chart!.root.getBoundingClientRect();
      chart!.root.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: rect.left + chart!.toPixel(2, { axis: "x" })!,
          clientY: rect.top + chart!.toPixel(3, { axis: "y" })!,
        }),
      );
      for (let loading = chart!.loading; loading; loading = chart!.loading) await loading;
      await frame();
      await frame();
      return chart!.root.style.cursor;
    };
    act(() => draw(undefined));
    await act(() => chart!.loading);
    expect(await cursor()).toBe("");
    act(() => draw(() => {}));
    expect(await cursor()).toBe("pointer");
    // Another handler: still listened to.
    act(() => draw(() => {}));
    expect(await cursor()).toBe("pointer");
    act(() => draw(undefined));
    expect(await cursor()).toBe("");
    act(() =>
      draw(
        () => {},
        () => false,
      ),
    );
    expect(await cursor()).toBe("");
    act(() =>
      draw(
        () => {},
        (target) => target.markId === undefined,
      ),
    );
    expect(await cursor()).toBe("pointer");
  });
});

describe("<Chart> that cannot draw", () => {
  const alert = () => host.querySelector<HTMLElement>('[role="alert"]');
  const sites = table({ t: [0, 1, 2], v: [1, 2, 3], kind: ["a", "a", "a"], g: ["p", "p", "p"] });

  it("shows marks it refuses in its place, then draws once they are fixed", () => {
    const errors: string[] = [];
    const draw = (y: string) =>
      act(() =>
        root.render(
          <Chart height={200} onError={(error) => errors.push(error.code)}>
            <Line data={sites} x="t" y={y as "v"} />
          </Chart>,
        ),
      );
    draw("w");
    expect(alert()!.textContent).toMatch(/^Chart could not be rendered\n.*no field "w"/);
    expect(errors).toEqual(["unknown-field"]);
    draw("v");
    expect(alert()).toBeNull();
    expect(paths()).toHaveLength(1);
    // Refused again, the last frame stays, under a banner.
    draw("w");
    expect(alert()!.textContent).toMatch(/^Chart update failed; showing previous data/);
    expect(paths()).toHaveLength(1);
    expect(errors).toEqual(["unknown-field", "unknown-field"]);
  });

  it("hands a chart made once its marks are fixed to its ref, parents, and handlers", () => {
    const ref: { current: HercegChart | null } = { current: null };
    let rendered = 0;
    const seen: boolean[] = [];
    const heard: string[][] = [];
    function Parent({ y }: { y: string }) {
      // A parent's layout effect sees the chart its child made in the same
      // commit, and its handlers hear what it does with it.
      // biome-ignore lint/correctness/useExhaustiveDependencies: once per change of y
      useLayoutEffect(() => {
        seen.push(ref.current !== null);
        const [entry] = ref.current?.getLegend() ?? [];
        if (entry) ref.current!.setVisibility(entry.key, false);
      }, [y]);
      return (
        <Chart
          ref={ref}
          height={200}
          legend
          onError={() => {}}
          onRender={() => rendered++}
          onVisibility={({ hidden }) => heard.push([...hidden])}
        >
          <Line data={sites} x="t" y={y as "v"} />
        </Chart>
      );
    }
    act(() => root.render(<Parent y="w" />));
    act(() => root.render(<Parent y="v" />));
    expect(seen).toEqual([false, true]);
    expect(heard).toHaveLength(1);
    expect(rendered).toBeGreaterThan(0);
  });

  it("reports options and frames the chart refuses to onError, shown in its place", () => {
    const errors: string[] = [];
    const rows = table({ t: [0, 1], v: [1, 2], kind: ["a", "a"], g: ["p", "p"] });
    act(() =>
      root.render(
        <Chart height={200} onError={(error) => errors.push(error.code)}>
          <Line data={rows} x="t" y="v" series="g" style={{ by: { field: "kind", map: {} } }} />
        </Chart>,
      ),
    );
    act(() => rows.append({ t: [2], v: [3], kind: ["b"], g: ["p"] }));
    return expect
      .poll(() => alert()?.textContent)
      .toMatch(/^Chart could not be rendered\n.*changes within series "p"/)
      .then(() => expect(errors).toEqual(["series-varies"]));
  });

  it("throws, with errorMode throw, for an error boundary, also what comes later", async () => {
    const caught: string[] = [];
    class Boundary extends Component<{ children: ReactNode }, { error: string | null }> {
      override state = { error: null as string | null };
      static getDerivedStateFromError(error: Error) {
        return { error: error.message };
      }
      override componentDidCatch(error: Error) {
        caught.push(error.message);
      }
      override render() {
        return this.state.error ? <p>{this.state.error}</p> : this.props.children;
      }
    }
    const rows = table({ t: [0, 1], v: [1, 2], kind: ["a", "a"], g: ["p", "p"] });
    act(() =>
      root.render(
        <Boundary>
          <Chart height={200} errorMode="throw">
            <Line data={rows} x="t" y="v" series="g" style={{ by: { field: "kind", map: {} } }} />
          </Chart>
        </Boundary>,
      ),
    );
    await act(async () => {
      rows.append({ t: [2], v: [3], kind: ["b"], g: ["p"] });
      await frame();
      await frame();
    });
    expect(caught).toHaveLength(1);
    expect(caught[0]).toMatch(/changes within series "p"/);
    expect(host.querySelector("p")!.textContent).toMatch(/changes within series/);
    expect(alert()).toBeNull();
  });
});

it.each([
  ["-", ""],
  ["--", "7.4 3.2"],
  [":", "2 3.3"],
  ["-.", "12.8 3.2 2 3.2"],
] as const)("passes dash %s through React marks", (dash, expected) => {
  act(() =>
    root.render(
      <Chart renderer="svg">
        <Line data={metrics} x="t" y="a" strokeWidth={2} dash={dash} />
        <Rule y={2} strokeWidth={2} dash={dash} />
        <Custom draw={({ path }) => path("M0 0L10 10", { stroke: "red", strokeWidth: 2, dash })} />
      </Chart>,
    ),
  );
  const strokes = host.querySelectorAll('[stroke-dasharray]:not([stroke-dasharray=""])');
  expect(strokes).toHaveLength(expected ? 3 : 0);
  for (const stroke of strokes) expect(stroke.getAttribute("stroke-dasharray")).toBe(expected);
});
