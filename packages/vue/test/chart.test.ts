import {
  type AxisFormat,
  type ChartError,
  type ChartEvents,
  type ChartOptions,
  type ChartSelection,
  type CustomSeries,
  col,
  type DataDrawContext,
  type Chart as HercegChart,
  type Inspection,
  line,
  RowSet,
  rowSelection,
  type Schema,
  selectionStore,
  selectRows,
  table,
  type ViewportState,
} from "herceg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type App,
  createApp,
  defineComponent,
  nextTick,
  onMounted,
  onUpdated,
  reactive,
  ref,
  shallowRef,
  toRaw,
} from "vue";
import { EXPORT_SCENE, type ExportsScene } from "../../herceg/src/render/export-scene.ts";
import { loaded, pointAt, pointAtEach, spyUpdates } from "../../herceg/test/browser/charts.ts";
import {
  COLLECTING,
  clickItem,
  firstKept,
  KEPT_BY_JIT,
  missingEnds,
  type OwnData,
} from "../../herceg/test/browser/helpers.ts";
import { refuseContexts } from "../../herceg/test/helpers/contexts.ts";
import { contractTest } from "../../herceg/test/helpers/contracts.ts";
import {
  Area,
  Bar,
  Chart,
  Custom,
  GeoPoint,
  Graph,
  Line,
  Line3D,
  Point3D,
  Region,
  Rule,
  Sankey,
  Surface,
  Treemap,
} from "../src/index.ts";

// Read the chart's applied configuration through the export seam, without
// depending on Browser Mode intercepting the herceg module to record options.
const optionsOf = (chart: HercegChart) =>
  (chart as HercegChart & ExportsScene)[EXPORT_SCENE]((_, model) => model.config);

let host: HTMLDivElement;
let app: App | undefined;

beforeEach(() => {
  host = document.createElement("div");
  host.style.width = "600px";
  document.body.append(host);
});

afterEach(() => {
  app?.unmount();
  app = undefined;
  host.remove();
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const metrics = table({ t: [0, 1, 2, 3], a: [1, 2, 3, 4], b: [4, 3, 2, 1] });
const paths = () => host.querySelectorAll("svg path:is([clip-path], [clip-path] *)");

/** Points at `x` on the x axis, at the plot's middle, and draws. */
async function hover(chart: HercegChart, x: number): Promise<void> {
  const { plot } = chart.getPanels()[0]!;
  pointAt(chart, chart.toPixel(x, { axis: "x" })!, plot.y + plot.height / 2);
  chart.render();
  await nextTick();
}

/** The tooltip box shown. */
const box = () =>
  [...host.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
    (div) => div.style.display === "block",
  );
const components = {
  Area,
  Bar,
  Chart,
  Custom,
  GeoPoint,
  Graph,
  Line,
  Line3D,
  Point3D,
  Region,
  Rule,
  Sankey,
  Surface,
  Treemap,
};

/** Mounts a template; `setup` returns what it reads. */
function mount(template: string, setup: () => object = () => ({})): App {
  app = createApp(defineComponent({ components, setup, template }));
  app.mount(host);
  return app;
}

/** A template ref to <Chart>, and the herceg chart behind it. */
function chartRef() {
  const view = shallowRef<InstanceType<typeof Chart> | null>(null);
  return { view, chart: () => view.value!.chart! };
}

describe("<Chart>", () => {
  it("leaves marks out until their rows are here, and reads an array of them once", async () => {
    const { view, chart } = chartRef();
    const data = ref<object[] | null>();
    const width = ref(400);
    mount(
      `<Chart ref="view" :width="width">
        <Line :data="data" x="t" y="v" />
        <Rule :data="data" x="t" />
      </Chart>`,
      () => ({ view, data, width }),
    );
    const marks = () => optionsOf(chart()).marks;
    const show = async (rows: object[] | null | undefined) => {
      data.value = rows;
      await nextTick();
      return marks();
    };
    for (const none of [undefined, null]) expect(await show(none)).toEqual([]);
    // A query of no rows answers: its chart is empty.
    expect((await show([])).map(({ spec }) => spec.type)).toEqual(["line", "rule"]);
    const rows = [
      { t: 0, v: 1 },
      { t: 1, v: 3 },
    ];
    const [lines, rules] = await show(rows);
    expect(lines!.table!.length).toBe(2);
    expect(rules!.table).toBe(lines!.table);
    // The table of the array itself, not of a proxy or a copy.
    expect(line(rows, { x: "t", y: "v" }).table).toBe(lines!.table);
    width.value = 500;
    await nextTick();
    expect(marks()[0]).toBe(lines);
    expect((await show([...rows, { t: 2, v: 2 }]))[0]!.table!.length).toBe(3);
    // Rows added to a reactive array are drawn.
    data.value!.push({ t: 3, v: 5 });
    await nextTick();
    expect(marks().map(({ table }) => table!.length)).toEqual([4, 4]);
  });

  it("places rules at thresholds, comparing the tables they name by identity", async () => {
    // Two unnamed tables write the same JSON; each takes its own steps.
    const { view, chart } = chartRef();
    const first = table({ t: [0, 1], v: [1, 2] });
    const second = table({ t: [0, 1], v: [1, 2] });
    const steps = (color: string) => ({ steps: [{ value: 1.5, color }] });
    const fields = [
      { match: { table: first }, thresholds: steps("#c62828") },
      { match: { table: second }, thresholds: steps("#1565c0") },
    ];
    const place = shallowRef({ thresholds: "v", table: first });
    mount(
      `<Chart ref="view" renderer="svg" :fields="fields"><Line :data="first" x="t" y="v" /><Line :data="second" x="t" y="v" /><Rule :y="place" /></Chart>`,
      () => ({ first, second, view, fields, place }),
    );
    await chart().loading;
    expect(chart().toSVG()).toContain('stroke="#c62828"');
    place.value = { thresholds: "v", table: second };
    await nextTick();
    await frame();
    expect(chart().toSVG()).toContain('stroke="#1565c0"');
  });

  it("passes encodings, markers, conditions, and label objects through Vue", async () => {
    const { view, chart } = chartRef();
    const sites = table({ t: [0, 1, 0, 1], v: [1, 2, -1, 3], site: ["a", "a", "b", "b"] });
    const where = col("v").gt(0);
    const scales = { color: { type: "ordinal", map: { b: "#00ab41" } } };
    const label = { text: "Goal", place: { attachment: "start", outside: true } };
    mount(
      `<Chart ref="view" renderer="svg" :scales="scales">
        <Line :data="sites" x="t" y="v" series="site" color="site" markers :where="where" />
        <Rule :y="2" :label="label" />
      </Chart>`,
      () => ({ view, sites, where, scales, label }),
    );
    await chart().loading;
    const svg = chart().toSVG();
    expect(svg).toContain('stroke="#00ab41"');
    expect(svg).toContain(">Goal<");
  });

  it("refuses attributes that are no chart options, named as written", async () => {
    const errors: string[] = [];
    const extra = ref<Record<string, unknown>>({ y2: undefined });
    mount(
      `<Chart v-bind="extra" @error="heard"><Line :data="metrics" x="t" y="a" /></Chart>`,
      () => ({ metrics, extra, heard: (error: Error) => errors.push(error.message) }),
    );
    expect(errors).toEqual(['y2: no such chart option; did you mean "yRight"?']);
    extra.value = { lang: "fr" };
    await nextTick();
    expect(errors.at(-1)).toBe(
      "lang: no such chart option; remove it, or set attributes of the chart's element with hostAttrs",
    );
    // Not the chart's error listener, which is @error.
    extra.value = { "on-error": () => {} };
    await nextTick();
    expect(errors.at(-1)).toBe(
      "on-error: no such chart option; remove it, or set attributes of the chart's element with hostAttrs",
    );
    extra.value = {};
    await nextTick();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(paths()).toHaveLength(1);
  });

  it("reports what a mark's attributes hold that the chart does not take, named as written", async () => {
    const errors: string[] = [];
    const names = [{ field: "a", value: "x", name: "A", nmae: "B" }];
    mount(
      `<Chart @error="heard"><Line :data="metrics" x="t" y="a" :pair-names="names" /></Chart>`,
      () => ({ metrics, names, heard: (error: Error) => errors.push(error.message) }),
    );
    await expect
      .poll(() => errors.at(-1))
      .toBe('line pair-names[0].nmae: no such option; did you mean "name"?');
  });

  it("gives host attributes and hostAttrs to the chart's element", () => {
    const clicks: string[] = [];
    mount(
      `<Chart class="sales" style="border: 1px solid" id="sales-chart" tabindex="0"
        aria-label="Sales by day" data-kind="line" title="Sales" :host-attrs="{ lang: 'fr' }"
        @dblclick="clicked"><Line :data="metrics" x="t" y="a" /></Chart>`,
      () => ({ metrics, clicked: () => clicks.push("double") }),
    );
    const element = host.firstElementChild as HTMLElement;
    expect(element.classList.contains("sales")).toBe(true);
    expect(element.style.border).toBe("1px solid");
    // Its own style stays beside the one given.
    expect(element.style.height).toBe("320px");
    expect(element.id).toBe("sales-chart");
    expect(element.tabIndex).toBe(0);
    expect(element.getAttribute("aria-label")).toBe("Sales by day");
    expect(element.dataset.kind).toBe("line");
    expect(element.lang).toBe("fr");
    // `title` is the chart's title, not the element's.
    expect(element.hasAttribute("title")).toBe(false);
    element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(clicks).toEqual(["double"]);
  });

  it("takes groups of marks as marks, and names the fix for wrapping components", () => {
    const loadMarks = () => [line(metrics, { x: "t", y: "a" }), line(metrics, { x: "t", y: "b" })];
    mount(`<Chart :marks="loadMarks()" />`, () => ({ loadMarks }));
    expect(paths()).toHaveLength(2);
    app?.unmount();
    // A component of the application's: the chart cannot see what it renders.
    const LoadMarks = defineComponent({
      components,
      template: `<Line :data="metrics" x="t" y="a" />`,
      setup: () => ({ metrics }),
    });
    const errors: unknown[] = [];
    app = createApp(
      defineComponent({
        components: { ...components, LoadMarks },
        template: `<Chart error-mode="throw"><LoadMarks /></Chart>`,
      }),
    );
    app.config.errorHandler = (error) => errors.push(error);
    app.mount(host);
    expect(String(errors[0])).toMatch(/not components wrapping them: pass marks/);
  });

  contractTest(
    "basemap.vue",
    async () => {
      const places = table({ lon: [15.97], lat: [45.81] });
      // Nothing answers on port 1, so the base's place says so.
      const basemap = ref<ChartOptions["basemap"]>({
        tiles: "http://127.0.0.1:1/{z}/{x}/{y}.png",
        attribution: { text: "Test tiles" },
      });
      const errors: string[] = [];
      const failed = (error: ChartError) => errors.push(error.path!);
      mount(
        `<Chart error-mode="throw" :basemap="basemap" @error="failed">
          <GeoPoint :data="places" longitude="lon" latitude="lat" />
        </Chart>`,
        () => ({ places, basemap, failed }),
      );
      const notice = () =>
        [...host.querySelectorAll("div")].some(
          (div) => div.textContent === "Base map did not load.",
        );
      await expect.poll(notice).toBe(true);
      expect(errors).toEqual(["basemap.tiles"]);
      basemap.value = undefined;
      await nextTick();
      await frame();
      expect(notice()).toBe(false);
      expect(errors).toEqual(["basemap.tiles"]);
    },
    "adds a street map under a map, and removes it",
  );

  it("draws 3D marks from their components, with camera props and events", async () => {
    const grid = table({ x: [0, 1, 0, 1], y: [0, 0, 1, 1], z: [1, 2, 3, 4] });
    const points = table({ x: [0.5], y: [0.5], z: [3] });
    const camera = ref({ azimuth: 10 });
    const cameras: number[] = [];
    const onCamera = ({ camera }: { camera: { azimuth: number } }) => cameras.push(camera.azimuth);
    const { view, chart } = chartRef();
    mount(
      `<Chart ref="view" :camera="camera" :box-aspect="[2, 1, 1]" locale="en-US" @camera="onCamera">
        <Surface :data="grid" x="x" y="y" z="z" />
        <Point3D :data="points" x="x" y="y" z="z" />
        <Line3D :data="grid" x="x" y="y" z="z" />
      </Chart>`,
      () => ({ grid, points, camera, view, onCamera }),
    );
    expect(host.textContent).toContain("Surface of z over x and y");
    expect(host.textContent).toContain("3D line through x, y, z: 4 points in 1 run.");
    expect(optionsOf(chart()).boxAspect).toEqual([2, 1, 1]);
    chart().setCamera({ elevation: 50 });
    await frame();
    expect(cameras).toEqual([10]);
    camera.value = { azimuth: 40 };
    await nextTick();
    expect(chart().getCamera()).toMatchObject({ azimuth: 40, elevation: 25 });
  });

  it("emits pins, a click's and the application's", async () => {
    const data = table({ t: [0, 1, 2], a: [1, 3, 2] });
    const pins: unknown[] = [];
    const onPin = ({ at }: { at: unknown }) => pins.push(at);
    const { view, chart } = chartRef();
    mount(
      `<Chart ref="view" :tooltip="{ pin: 'click' }" @pin="onPin">
        <Line :data="data" x="t" y="a" />
      </Chart>`,
      () => ({ data, view, onPin }),
    );
    await loaded(chart());
    chart().pin({ value: 1, axis: "x" });
    chart().render();
    expect(pins).toMatchObject([{ value: 1, axis: "x" }]);
  });

  it("emits drilling into a tree and moving a network's nodes", () => {
    const sales = table({ region: ["N", "N", "S"], country: ["a", "b", "c"], v: [1, 2, 3] });
    const talks = table({ from: ["a", "b"], to: ["b", "c"] });
    const drills: (string | null)[] = [];
    const moves: unknown[] = [];
    const onDrill = ({ key }: { key: string | null }) => drills.push(key);
    const onMove = ({ position }: { position: unknown }) => moves.push(position);
    const tree = chartRef();
    mount(
      `<Chart ref="view" :interaction="{ zoom: true }" @drill="onDrill">
        <Treemap :data="sales" :path="['region', 'country']" value="v" />
      </Chart>`,
      () => ({ sales, view: tree.view, onDrill }),
    );
    tree.chart().setDrillRoot(["N"]);
    expect(drills).toEqual(['[0,"N"]']);
    app?.unmount();
    const network = chartRef();
    mount(
      `<Chart ref="view" :interaction="{ drag: true }" @item-move="onMove">
        <Graph :data="talks" source="from" target="to" />
      </Chart>`,
      () => ({ talks, view: network.view, onMove }),
    );
    network.chart().setItemPosition('[0,"a"]', { x: 1, y: 2 });
    expect(moves).toEqual([{ x: 1, y: 2 }]);
  });

  it("reads kebab-case names and bare boolean attributes as a template writes them", () => {
    // Which options are flags, scripts/contracts/api.mjs checks against each component's props.
    const { view, chart } = chartRef();
    mount(
      `<Chart ref="view" legend>
        <Area :data="metrics" x="t" :y="['a', 'b']" stack :markers="false" :fill-opacity="0.5" />
        <Bar :data="metrics" x="t" y="a" />
        <Rule :y="2" label="limit" contribute-domain />
      </Chart>`,
      () => ({ metrics, view }),
    );
    const [area, bar, rule] = optionsOf(chart()).marks;
    expect(area!.spec).toMatchObject({ stack: true, fillOpacity: 0.5 });
    expect(area!.spec).not.toMatchObject({ markers: true });
    expect(bar!.spec).not.toHaveProperty("stack");
    expect(rule!.spec).toMatchObject({ contributeDomain: true });
    expect(optionsOf(chart()).legend).toBe(true);
  });

  it("keeps marks from v-for and v-if in template order", async () => {
    const { view, chart } = chartRef();
    const band = ref(false);
    const fields = ref(["a", "b"]);
    mount(
      `<Chart ref="view">
        <Region v-if="band" :y1="1" :y2="2" />
        <Line v-for="field in fields" :key="field" :data="metrics" x="t" :y="field" />
        <Rule :y="3" />
      </Chart>`,
      () => ({ metrics, view, band, fields }),
    );
    const order = () =>
      optionsOf(chart()).marks.map((mark) => {
        const spec = mark.spec as { type: string; y?: unknown };
        return spec.type === "line" ? `line:${spec.y}` : spec.type;
      });
    expect(order()).toEqual(["line:a", "line:b", "rule"]);
    band.value = true;
    fields.value = ["b", "a"];
    await nextTick();
    expect(order()).toEqual(["region", "line:b", "line:a", "rule"]);
  });

  it("works through tables and options held in deep reactive state", async () => {
    // ref() wraps the table in a proxy, which cannot reach its private fields.
    const data = ref(metrics);
    const fields = reactive(["a"]);
    mount(`<Chart><Line :data="data" x="t" :y="fields" /></Chart>`, () => ({ data, fields }));
    expect(paths()).toHaveLength(1);
    // An in-place change reaches the chart, not only a replaced array.
    fields.push("b");
    await nextTick();
    await frame();
    expect(paths()).toHaveLength(2);
  });

  it("passes series options to custom marks, which then have legend entries and tooltips", async () => {
    const { view, chart } = chartRef();
    const drawn: string[][] = [];
    const draw = ({ series, circle, x, y }: DataDrawContext<Schema>) => {
      drawn.push(series.map((s) => s.label));
      for (const s of series) circle(x(s.x[0]!), y(s.y[0]!), 3, { fill: s.color });
    };
    const text = (row: number, format: AxisFormat, s: CustomSeries) => `${format.y(s.y[row]!)} req`;
    mount(
      `<Chart ref="view">
        <Custom :data="metrics" x="t" :y="['a', 'b']" :point-text="text" :draw="draw" />
      </Chart>`,
      () => ({ metrics, view, draw, text }),
    );
    const buttons = host.querySelectorAll("button");
    expect([...buttons].map((button) => button.textContent)).toEqual(["a", "b"]);
    const mounted = chart();
    const inspection = mounted.inspect(
      mounted.toPixel(1, { axis: "x" })!,
      mounted.toPixel(2, { axis: "y" })!,
    )!;
    expect(inspection.points.map((p) => p.text)).toEqual(["2 req", "3 req"]);
    buttons[0]!.click();
    chart().render();
    expect(drawn.at(-1)).toEqual(["b"]);
  });

  it("emits chart events to the listener of the latest render", async () => {
    const { view, chart } = chartRef();
    const seen: string[] = [];
    const brushed = ({ selection }: ChartEvents["select"]) =>
      selection?.kind === "brush" ? selection.x?.join("-") : undefined;
    const handler = shallowRef((event: ChartEvents["select"]) =>
      seen.push(`one:${brushed(event)}`),
    );
    mount(
      `<Chart ref="view" @select="handler"><Line :data="metrics" x="t" y="a" /></Chart>`,
      () => ({ metrics, view, handler }),
    );
    handler.value = (event) => seen.push(`two:${brushed(event)}`);
    await nextTick();
    chart().select([1, 2]);
    expect(seen).toEqual(["two:1-2"]);
  });

  it("emits render for the first frame, drawn as the chart mounts, with the ref set", async () => {
    const { view, chart } = chartRef();
    const panels: number[] = [];
    mount(`<Chart ref="view" @render="count"><Line :data="metrics" x="t" y="a" /></Chart>`, () => ({
      metrics,
      view,
      count: () => panels.push(chart().getPanels().length),
    }));
    await nextTick();
    expect(panels).toEqual([1]);
  });

  it("supports event modifiers and keeps native events off chart listeners", () => {
    const { view, chart } = chartRef();
    const seen: unknown[] = [];
    mount(
      `<Chart ref="view" @select.once="record" @click="record">
        <Line :data="metrics" x="t" y="a" />
      </Chart>`,
      () => ({ metrics, view, record: (event: unknown) => seen.push(event) }),
    );
    chart().select([0, 1]);
    chart().select([1, 2]);
    // `click` is the chart's event, not the element's.
    host.firstElementChild!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(seen).toMatchObject([{ selection: { kind: "brush", x: [0, 1], y: null, lasso: null } }]);
    expect(seen).toHaveLength(1);
  });

  it("reports a canvas that lost its context, thrown only when the chart never drew", async () => {
    const rows = table({ t: [0, 1], v: [1, 2] });
    const thrown: unknown[] = [];
    const errors: ChartError[] = [];
    const mountChart = () => {
      app = createApp(
        defineComponent({
          components,
          setup: () => ({ rows, hear: (error: ChartError) => errors.push(error) }),
          template: `<Chart renderer="canvas" error-mode="throw" @error="hear">
            <Line :data="rows" x="t" y="v" />
          </Chart>`,
        }),
      );
      app.config.errorHandler = (error) => thrown.push(error);
      app.mount(host);
    };
    let give = refuseContexts();
    try {
      mountChart();
      expect(thrown).toEqual([expect.objectContaining({ code: "render-failed", fatal: true })]);
      give();
      app!.unmount();
      mountChart();
      give = refuseContexts();
      rows.append({ t: [2], v: [3] });
      await frame();
      await frame();
      expect(errors).toEqual([
        expect.objectContaining({ code: "render-failed", phase: "render", fatal: false }),
      ]);
      expect(thrown).toHaveLength(1);
      expect(host.querySelector("canvas")).not.toBeNull();
    } finally {
      give();
    }
  });

  it("binds a row selection from reactive state, kept while its store and channel are", async () => {
    const { view, chart } = chartRef();
    const store = selectionStore(metrics);
    const tick = ref(1);
    const seen: unknown[] = [];
    // The binding lives in reactive state, which wraps it in a proxy.
    const state = reactive({ bound: rowSelection({ store, channel: "focus" }) });
    mount(
      `<p>{{ tick }}</p>
      <Chart ref="view" :row-selection="state.bound" @row-selection="seen.push($event.selection)">
        <Line :data="metrics" x="t" y="a" />
      </Chart>`,
      () => ({ metrics, view, tick, state, seen }),
    );
    const updates = spyUpdates(chart());
    state.bound = rowSelection({ store, channel: "focus" });
    tick.value = 2;
    await nextTick();
    expect(updates).toHaveLength(0);
    const rows = selectRows(new RowSet(metrics).add(1));
    store.set("focus", rows);
    expect(seen).toEqual([rows]);
  });

  it("resets options that are no longer passed", async () => {
    const { view, chart } = chartRef();
    const options = shallowRef<object>({ title: "Old", width: 300, theme: "dark" });
    mount(
      `<Chart ref="view" v-bind="options"><Line :data="metrics" x="t" y="a" /></Chart>`,
      () => ({ metrics, view, options }),
    );
    options.value = {};
    await nextTick();
    const svg = chart().toSVG();
    expect(svg).not.toContain("Old");
    expect(svg).toMatch(/width="600"/);
    expect((host.firstElementChild as HTMLElement).getBoundingClientRect().width).toBe(600);
  });

  it("applies new props before the parent's mounted and updated hooks run", async () => {
    const { view, chart } = chartRef();
    const title = ref("First");
    const seen: string[] = [];
    const record = () => seen.push(chart().toSVG().includes(title.value) ? title.value : "stale");
    mount(`<Chart ref="view" :title="title"><Line :data="metrics" x="t" y="a" /></Chart>`, () => {
      onMounted(record);
      onUpdated(record);
      return { metrics, view, title };
    });
    title.value = "Second";
    await nextTick();
    expect(seen).toEqual(["First", "Second"]);
  });

  it("streams table changes without re-rendering Vue", async () => {
    const live = table({ t: [0, 1], v: [1, 2] }, { maxRows: 100 });
    const { view, chart } = chartRef();
    let renders = 0;
    mount(
      `<Chart ref="view" @vue:updated="rendered"><Line :data="live" x="t" y="v" /></Chart>`,
      () => {
        onUpdated(() => renders++);
        return { live, view, rendered: () => renders++ };
      },
    );
    const updates = spyUpdates(chart());
    const before = paths()[0]!.getAttribute("d");
    for (let i = 2; i < 50; i++) live.appendRow({ t: i, v: i % 7 });
    await nextTick();
    await frame();
    expect(paths()[0]!.getAttribute("d")).not.toBe(before);
    expect(renders).toBe(0);
    expect(updates).toHaveLength(0);
  });

  it("exposes the chart through a template ref and destroys it on unmount", async () => {
    const { view } = chartRef();
    const shown = ref(true);
    const title = ref("First");
    const sales = table({ k: ["x", "y"], v: [1, 2] });
    mount(
      `<Chart v-if="shown" ref="view" :title="title"><Bar :data="sales" x="k" y="v" /></Chart><div v-else />`,
      () => ({ sales, view, shown, title }),
    );
    const chart = view.value!.chart!;
    expect(chart).toBe(toRaw(chart));
    expect(chart.toSVG()).toContain("<svg");
    title.value = "Second";
    await nextTick();
    expect(view.value!.chart).toBe(chart);
    expect(chart.root.getAttribute("aria-label")).toBe("Second");
    // Only the chart is exposed.
    expect(Object.keys(view.value!)).toEqual(["chart"]);
    shown.value = false;
    await nextTick();
    expect(host.querySelector('[role="figure"]')).toBeNull();
    expect(chart.root.isConnected).toBe(false);
    expect(view.value).toBeNull();
  });

  it("renders the renderTooltip slot in the chart's tooltip box", async () => {
    const { view } = chartRef();
    const shows = ref(true);
    mount(
      `<Chart ref="view" locale="en-US">
        <Line :data="metrics" x="t" y="a" :tooltip="{ fields: ['b'] }" />
        <template v-if="shows" #renderTooltip="{ inspection }">
          <b>{{ inspection.points[0].text }} {{ unit }}</b>
        </template>
      </Chart>`,
      () => ({ metrics, view, unit: "ms", shows }),
    );
    const chart = view.value!.chart!;
    await chart.loading;
    await hover(chart, 1);
    expect(box()!.textContent!.trim()).toBe("2 ms");
    expect(box()!.querySelector("b")).not.toBeNull();
    await hover(chart, 2);
    expect(box()!.textContent!.trim()).toBe("3 ms");
    // Without the slot, the built-in content shows the fields.
    shows.value = false;
    await nextTick();
    await hover(chart, 3);
    expect([...box()!.children].map((row) => row.textContent)).toEqual(["3", "a4", "b1"]);
  });

  it("never renders the renderTooltip slot of an inspection of data that changed since", async () => {
    const rows = (n: number, k: number) =>
      table({
        t: Array.from({ length: n }, (_, i) => i),
        v: Array.from({ length: n }, (_, i) => i % k),
      });
    const long = rows(100, 7);
    const short = rows(20, 5);
    const { view } = chartRef();
    // The slot reads the table rendered now, as an application filtering its data does.
    const data = shallowRef(long);
    const tick = ref(0);
    mount(
      `<Chart ref="view" locale="en-US">
        <Line :data="data" x="t" y="v" />
        <template #renderTooltip="{ inspection }">
          <b>row {{ data.value("t", inspection.points[0].row) }}{{ tick ? "" : "" }}</b>
        </template>
      </Chart>`,
      () => ({ data, view, tick }),
    );
    const chart = view.value!.chart!;
    await chart.loading;
    await hover(chart, 90);
    expect(box()!.textContent!.trim()).toBe("row 90");
    // A filter replaces the table with a shorter one: row 90 is no row of it.
    data.value = short;
    await nextTick();
    chart.render();
    await nextTick();
    expect(box()!.textContent!.trim()).toMatch(/^row 1\d$/);
    // Rows dropped in place, then a render of the slot before the chart's next frame.
    short.dropFirst(Number(box()!.textContent!.trim().slice(4)));
    tick.value++;
    await nextTick();
    chart.render();
    await nextTick();
    expect(box()!.textContent!.trim()).toMatch(/^row \d+$/);
  });

  it("never renders the renderTooltip slot of an inspection of marks replaced since", async () => {
    const data = table({ t: [0, 1, 2, 3], v: [1, 3, 2, 4] });
    const { view } = chartRef();
    const id = ref("a");
    const named: (string | undefined)[] = [];
    const name = (inspection: Inspection) => {
      named.push(inspection.points[0]?.markId);
      return inspection.points[0]?.markId;
    };
    mount(
      `<Chart ref="view" locale="en-US">
        <Line :id="id" :data="data" x="t" y="v" />
        <template #renderTooltip="{ inspection }"><b>{{ name(inspection) }}</b></template>
      </Chart>`,
      () => ({ data, view, id, name }),
    );
    const chart = view.value!.chart!;
    await chart.loading;
    await hover(chart, 2);
    expect(box()!.textContent!.trim()).toBe("a");
    // Another mark over the same table: the inspection names mark a, which is gone.
    named.length = 0;
    id.value = "b";
    await nextTick();
    chart.render();
    await nextTick();
    expect(named).not.toContain("a");
    expect(box()!.textContent!.trim()).toBe("b");
  });

  it.each([
    { with: "built-in tooltips", slot: "" },
    {
      with: "tooltips of the renderTooltip slot",
      slot: `<template #renderTooltip="{ inspection }"><b>{{ given.format(inspection.value) }}</b></template>`,
    },
  ])(
    "lets go of data and options later renders replace, with $with",
    COLLECTING,
    async ({ slot }) => {
      const views = shallowRef<InstanceType<typeof Chart>[]>([]);
      const own = shallowRef<readonly OwnData[]>([]);
      let shown = "";
      const { kept, holders } = await firstKept(
        4,
        (next) => {
          own.value = next;
          if (app) return nextTick();
          mount(
            `<Chart v-for="(given, i) in own" :key="i" ref="views" :height="150" :y="{ format: given.format }" @error="() => given.format(0)">
            <Line :data="given.data" x="t" y="a" />${slot}
          </Chart>`,
            () => ({ own, views }),
          );
        },
        () =>
          pointAtEach(
            views.value.map((view) => view.chart!),
            async () => {
              await frame();
              await nextTick();
              shown += box()?.textContent ?? "";
            },
          ),
        // WebKit's page crashes as it takes a heap snapshot of a leak here (`whatHolds`).
        async () => "of what they were first given",
      );
      expect(shown).not.toBe("");
      expect(kept, holders).toBeLessThanOrEqual(KEPT_BY_JIT);
    },
  );

  it("rejects children that are not marks", () => {
    const errors: unknown[] = [];
    app = createApp(
      defineComponent({ components, template: '<Chart error-mode="throw"><span /></Chart>' }),
    );
    app.config.errorHandler = (error) => errors.push(error);
    app.config.warnHandler = () => {};
    app.mount(host);
    expect(String(errors[0])).toMatch(/mark components/);
  });
});

describe("<Chart> with clickable items", () => {
  it("shows the pointer over them while @click listens, as handlers and options change", async () => {
    const { view, chart } = chartRef();
    const handler = shallowRef<((event: unknown) => void) | undefined>();
    const interaction = shallowRef<{ clickable: boolean | (() => boolean) }>({ clickable: true });
    mount(
      `<Chart ref="view" :interaction="interaction" @click="handler"><Line :data="metrics" x="t" y="a" /></Chart>`,
      () => ({ metrics, view, handler, interaction }),
    );
    /** The cursor over the line's observation at t = 2, the pointer resting there. */
    const cursor = async () => {
      await nextTick();
      pointAt(chart(), chart().toPixel(2, { axis: "x" })!, chart().toPixel(3, { axis: "y" })!);
      await loaded(chart());
      await frame();
      await frame();
      return chart().root.style.cursor;
    };
    expect(await cursor()).toBe("");
    handler.value = () => {};
    expect(await cursor()).toBe("pointer");
    // Another handler: still listened to.
    handler.value = () => {};
    expect(await cursor()).toBe("pointer");
    handler.value = undefined;
    expect(await cursor()).toBe("");
    handler.value = () => {};
    interaction.value = { clickable: () => false };
    expect(await cursor()).toBe("");
    interaction.value = { clickable: true };
    expect(await cursor()).toBe("pointer");
  });
});

describe("<Chart> that cannot draw", () => {
  const alert = () => host.querySelector<HTMLElement>('[role="alert"]');

  it("shows mark components it refuses in its place, emits error, and draws once they are fixed", async () => {
    const codes: string[] = [];
    const field = ref("missing");
    app = createApp(
      defineComponent({
        components,
        setup: () => ({
          metrics,
          field,
          heard: (error: { code: string }) => codes.push(error.code),
        }),
        template: `<Chart :height="200" @error="heard"><Line :data="metrics" x="t" :y="field" /></Chart>`,
      }),
    );
    app.mount(host);
    expect(alert()!.textContent).toMatch(/^Chart could not be rendered\n.*no field "missing"/);
    expect(codes).toEqual(["unknown-field"]);
    field.value = "a";
    await nextTick();
    expect(alert()).toBeNull();
    expect(paths()).toHaveLength(1);
    field.value = "missing";
    await nextTick();
    expect(alert()!.textContent).toMatch(/^Chart update failed; showing previous data/);
    expect(paths()).toHaveLength(1);
  });

  it("throws what comes later with error-mode throw, for onErrorCaptured", async () => {
    const rows = table({ t: [0, 1], v: [1, 2], kind: ["a", "a"], g: ["p", "p"] });
    const errors: unknown[] = [];
    app = createApp(
      defineComponent({
        components,
        setup: () => ({ rows }),
        template: `<Chart error-mode="throw" :height="200"><Line :data="rows" x="t" y="v" series="g" :style="{ by: { field: 'kind', map: {} } }" /></Chart>`,
      }),
    );
    app.config.errorHandler = (error) => errors.push(error);
    app.config.warnHandler = () => {};
    app.mount(host);
    rows.append({ t: [2], v: [3], kind: ["b"], g: ["p"] });
    await expect
      .poll(() => errors.map(String))
      .toEqual([expect.stringMatching(/changes within series "p"/)]);
    expect(alert()).toBeNull();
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
    const { view, chart } = chartRef();
    const axes = shallowRef<readonly (typeof orders | typeof rate)[]>([orders, rate]);
    const withOrders = ref(true);
    mount(
      `<Chart ref="view" :animation="false" :y="y" :y-axes="axes">
        <Bar :data="months" x="month" y="revenue" />
        <Line v-if="withOrders" :data="months" x="month" y="orders" axis="orders" />
        <Line :data="months" x="month" y="rate" axis="rate" />
      </Chart>`,
      () => ({
        view,
        months,
        axes,
        withOrders,
        y: { title: "Revenue (USD)", tooltipFormat: { number: ",.0f", prefix: "$" } },
      }),
    );
    await nextTick();
    const made = chart();
    // Charts with yAxes draw their axes with the guide compiler, loaded first.
    await loaded(made);
    const updates = spyUpdates(made);
    /** Each update's value axes and number of marks. */
    const applied = () =>
      updates.map(({ yAxes, marks }) => [yAxes?.map(({ name }) => name), marks?.length]);
    // Both on the right, outward in the order declared; the rate's domain its own.
    expect(titleAt("Orders")).toBeLessThan(titleAt("Conversion rate"));
    expect(Object.keys(made.getPanels()[0]!.yAxes!)).toEqual(["orders", "rate"]);
    const [low, high] = made.getPanels()[0]!.yAxes!.rate!.domain;
    expect(low).toBeLessThanOrEqual(0.019);
    expect(high).toBeGreaterThanOrEqual(0.031);
    expect(high).toBeLessThan(0.05);
    // Declared the other way round, the rate stands next to the plot.
    axes.value = [rate, orders];
    await nextTick();
    made.render();
    expect(chart()).toBe(made);
    expect(titleAt("Conversion rate")).toBeLessThan(titleAt("Orders"));
    expect(applied()).toEqual([[["rate", "orders"], 3]]);
    // The orders axis and its line go in one update, which the chart takes.
    axes.value = [rate];
    withOrders.value = false;
    await nextTick();
    made.render();
    expect(applied().slice(1)).toEqual([[["rate"], 2]]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(Object.keys(made.getPanels()[0]!.yAxes!)).toEqual(["rate"]);
    expect(made.getPanels()[0]!.yAxes!.rate!.domain).toEqual([low, high]);
    const titles = [...host.querySelectorAll("svg text")].map((text) => text.textContent);
    expect(titles).toContain("Conversion rate");
    expect(titles).not.toContain("Orders");
  });
});

describe("v-model state", () => {
  it("follows the selection and the view as they commit, and sets them, with no loop", async () => {
    const { view, chart } = chartRef();
    const selection = shallowRef<ChartSelection | null>(null);
    const viewport = shallowRef<ViewportState | undefined>(undefined);
    mount(
      `<Chart ref="view" v-model:selection="selection" v-model:viewport="viewport"
        :interaction="{ brush: 'x', zoom: 'x' }">
        <Line :data="metrics" x="t" y="a" />
      </Chart>`,
      () => ({ metrics, view, selection, viewport }),
    );
    await nextTick();
    const events: ChartEvents["select"][] = [];
    chart().on("select", (event) => events.push(event));
    chart().select([1, 2]);
    chart().setViewport([0, 3]);
    await nextTick();
    expect(selection.value).toEqual({ kind: "brush", x: [1, 2], y: null, lasso: null });
    expect(viewport.value).toEqual({ x: [0, 3], y: null, yRight: null });
    await nextTick();
    expect(events.map(({ cause }) => cause)).toEqual(["api"]);
    // The application's value applies, as an option.
    selection.value = { kind: "brush", x: [0, 1], y: null, lasso: null };
    await nextTick();
    expect(chart().selection).toEqual(selection.value);
    expect(events.map(({ cause }) => cause)).toEqual(["api", "options"]);
  });

  it("follows views of value axes of yAxes and brushes on one, and sets them, with no loop", async () => {
    const { view, chart } = chartRef();
    const rates = table({
      t: [0, 1, 2, 3],
      rate: [0.021, 0.024, 0.019, 0.031],
      orders: [38, 41, 36, 52],
    });
    const viewport = shallowRef<ViewportState | undefined>({ yAxes: { rate: [0.02, 0.03] } });
    const selection = shallowRef<ChartSelection | null>({
      kind: "brush",
      x: null,
      y: [40, 50],
      lasso: null,
      yScale: "orders",
    });
    mount(
      `<Chart ref="view" v-model:selection="selection" v-model:viewport="viewport"
        :y-axes="yAxes" :interaction="{ brush: 'xy', zoom: 'xy' }">
        <Line :data="rates" x="t" y="orders" axis="orders" />
        <Line :data="rates" x="t" y="rate" axis="rate" />
      </Chart>`,
      () => ({
        rates,
        view,
        selection,
        viewport,
        yAxes: [
          { name: "orders", place: { side: "right" } },
          { name: "rate", place: { side: "right" } },
        ],
      }),
    );
    await nextTick();
    await loaded(chart());
    // The models' view and brush, each on its value axis by name.
    expect(chart().getViewport().yAxes).toEqual({ orders: null, rate: [0.02, 0.03] });
    expect(chart().selection).toMatchObject({ y: [40, 50], yScale: "orders" });
    const views: ChartEvents["viewport"][] = [];
    const selections: ChartEvents["select"][] = [];
    chart().on("viewport", (event) => views.push(event));
    chart().on("select", (event) => selections.push(event));
    chart().setViewport({ yAxes: { orders: [30, 45] } });
    chart().select({ kind: "brush", x: null, y: [36, 41], lasso: null });
    await nextTick();
    expect(viewport.value).toEqual({
      x: null,
      y: null,
      yRight: null,
      yAxes: { orders: [30, 45], rate: [0.02, 0.03] },
    });
    expect(selection.value).toMatchObject({ y: [36, 41], yScale: "orders" });
    await nextTick();
    expect(views).toHaveLength(1);
    expect(selections.map(({ cause }) => cause)).toEqual(["api"]);
    // The application's own, as options.
    viewport.value = { yAxes: { rate: [0.025, 0.03] } };
    selection.value = { kind: "brush", x: null, y: [38, 52], lasso: null, yScale: "orders" };
    await nextTick();
    expect(chart().getViewport().yAxes).toEqual({ orders: null, rate: [0.025, 0.03] });
    expect(chart().selection).toMatchObject({ y: [38, 52], yScale: "orders" });
    expect(views.at(-1)).toMatchObject({ cause: "options" });
    expect(selections.at(-1)).toMatchObject({ cause: "options" });
  });

  contractTest(
    "sankey.missing-category.reference.vue",
    async () => {
      const { view, chart } = chartRef();
      const selection = shallowRef<ChartSelection | null>(null);
      mount(
        `<Chart ref="view" v-model:selection="selection" :fields="fields"
          :interaction="{ select: 'items' }">
          <Sankey :data="flows" id="flows" source="from" target="to" value="count" />
        </Chart>`,
        () => ({ ...missingEnds(), view, selection }),
      );
      await nextTick();
      await loaded(chart());
      const key = '["flows",{"missing":"from"}]';
      clickItem(chart(), key);
      await nextTick();
      expect(selection.value).toEqual({ kind: "items", items: [key] });
      expect(chart().referenceOf("item", key)).toEqual({
        mark: "flows",
        item: [{ missing: "from" }],
      });
      // The target's missing node, given back by its reference.
      selection.value = { kind: "items", items: [{ mark: "flows", item: [{ missing: "to" }] }] };
      await nextTick();
      expect(chart().selection).toEqual({ kind: "items", items: ['["flows",{"missing":"to"}]'] });
    },
    "a click on a Sankey's missing node, and its reference given back",
  );
});
