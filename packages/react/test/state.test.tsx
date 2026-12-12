// State props: set when their value changes, written back from what the
// chart reports with no loop, and applied alone when only they change.
import {
  type ChartEvents,
  type ChartSelection,
  type Chart as HercegChart,
  table,
  type ViewportState,
} from "herceg";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { clickItem, missingEnds } from "../../herceg/test/browser/helpers.ts";
import { contractTest } from "../../herceg/test/helpers/contracts.ts";
import { brushOf } from "../../herceg/test/helpers/selections.ts";
import { Chart, Line, Sankey } from "../src/index.ts";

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

const metrics = table({ t: [0, 1, 2, 3], a: [1, 2, 3, 4] });
const brush = (x: readonly [number, number]): ChartSelection => ({
  kind: "brush",
  x,
  y: null,
  lasso: null,
});

it("writes the selection and the view it reports back, with no loop", () => {
  let chart: HercegChart | null = null;
  let select: (selection: ChartSelection | null) => void = () => {};
  let renders = 0;
  function App() {
    const [selection, setSelection] = useState<ChartSelection | null>(null);
    const [viewport, setViewport] = useState<ViewportState | undefined>(undefined);
    select = setSelection;
    renders++;
    return (
      <Chart
        ref={(value) => {
          chart = value;
        }}
        interaction={{ brush: "x", zoom: "x" }}
        selection={selection}
        viewport={viewport}
        onSelect={(event) => setSelection(event.selection)}
        onViewport={(event) => setViewport(event.state)}
      >
        <Line data={metrics} x="t" y="a" />
      </Chart>
    );
  }
  act(() => root.render(<App />));
  const events: ChartEvents["select"][] = [];
  const views: ChartEvents["viewport"][] = [];
  chart!.on("select", (event) => events.push(event));
  chart!.on("viewport", (event) => views.push(event));
  const updates: string[][] = [];
  const update = chart!.update.bind(chart!);
  chart!.update = (options) => {
    updates.push(Object.keys(options));
    return update(options);
  };
  const before = renders;
  act(() => chart!.select([1, 2]));
  act(() => chart!.setViewport([0, 3]));
  // Each change reported once, written back, and the chart told only of state.
  expect(events.map(({ cause }) => cause)).toEqual(["api"]);
  expect(views).toHaveLength(1);
  expect(renders - before).toBe(2);
  expect(updates).toEqual([["selection"], ["viewport"]]);
  // The application's own value applies, as an option.
  act(() => select(brush([0, 1])));
  expect(brushOf(chart!.selection)?.x).toEqual([0, 1]);
  expect(events.at(-1)).toMatchObject({ cause: "options", phase: "commit" });
  expect(events).toHaveLength(2);
});

it("writes views of value axes of yAxes and brushes on one back, with no loop", async () => {
  const rates = table({
    t: [0, 1, 2, 3],
    rate: [0.021, 0.024, 0.019, 0.031],
    orders: [38, 41, 36, 52],
  });
  const yAxes = [
    { name: "orders", place: { side: "right" } },
    { name: "rate", place: { side: "right" } },
  ] as const;
  let chart: HercegChart | null = null;
  let setView: (viewport: ViewportState | undefined) => void = () => {};
  let setBrush: (selection: ChartSelection | null) => void = () => {};
  function App() {
    const [viewport, setViewport] = useState<ViewportState | undefined>({
      yAxes: { rate: [0.02, 0.03] },
    });
    const [selection, setSelection] = useState<ChartSelection | null>({
      kind: "brush",
      x: null,
      y: [40, 50],
      lasso: null,
      yScale: "orders",
    });
    setView = setViewport;
    setBrush = setSelection;
    return (
      <Chart
        ref={(value) => {
          chart = value;
        }}
        yAxes={yAxes}
        interaction={{ brush: "xy", zoom: "xy" }}
        viewport={viewport}
        selection={selection}
        onViewport={(event) => setViewport(event.state)}
        onSelect={(event) => setSelection(event.selection)}
      >
        <Line data={rates} x="t" y="orders" axis="orders" />
        <Line data={rates} x="t" y="rate" axis="rate" />
      </Chart>
    );
  }
  act(() => root.render(<App />));
  for (let loading = chart!.loading; loading; loading = chart!.loading) await act(() => loading);
  // The props' view and brush, each on its value axis by name.
  expect(chart!.getViewport().yAxes).toEqual({ orders: null, rate: [0.02, 0.03] });
  expect(brushOf(chart!.selection)).toMatchObject({ y: [40, 50], yScale: "orders" });
  const updates: string[][] = [];
  const update = chart!.update.bind(chart!);
  chart!.update = (options) => {
    updates.push(Object.keys(options));
    return update(options);
  };
  const views: ChartEvents["viewport"][] = [];
  const selections: ChartEvents["select"][] = [];
  chart!.on("viewport", (event) => views.push(event));
  chart!.on("select", (event) => selections.push(event));
  // The chart's changes, written back as the state props, make no more.
  act(() => chart!.setViewport({ yAxes: { orders: [30, 45] } }));
  act(() => chart!.select({ kind: "brush", x: null, y: [36, 41], lasso: null }));
  expect(views).toHaveLength(1);
  expect(views[0]!.state).toEqual({
    x: null,
    y: null,
    yRight: null,
    yAxes: { orders: [30, 45], rate: [0.02, 0.03] },
  });
  expect(selections.map(({ selection }) => brushOf(selection))).toMatchObject([
    { y: [36, 41], yScale: "orders" },
  ]);
  expect(updates).toEqual([["viewport"], ["selection"]]);
  // The application's own, as options.
  act(() => setView({ yAxes: { rate: [0.025, 0.03] } }));
  act(() => setBrush({ kind: "brush", x: null, y: [38, 52], lasso: null, yScale: "orders" }));
  expect(chart!.getViewport().yAxes).toEqual({ orders: null, rate: [0.025, 0.03] });
  expect(brushOf(chart!.selection)).toMatchObject({ y: [38, 52], yScale: "orders" });
  expect(views.at(-1)).toMatchObject({ cause: "options" });
  expect(selections.at(-1)).toMatchObject({ cause: "options" });
});

it("takes views equal to the last as no change, whatever their value axes are named", () => {
  // A value axis' name is any text, even one a row view has as a method.
  const yAxes = [{ name: "markRows", place: { side: "right" } }] as const;
  let chart: HercegChart | null = null;
  const view = () => (
    <Chart
      ref={(value) => {
        chart = value;
      }}
      yAxes={yAxes}
      viewport={{ yAxes: { markRows: [1, 2] } }}
    >
      <Line data={metrics} x="t" y="a" axis="markRows" />
    </Chart>
  );
  act(() => root.render(view()));
  expect(chart!.getViewport().yAxes).toEqual({ markRows: [1, 2] });
  let updates = 0;
  const update = chart!.update.bind(chart!);
  chart!.update = (options) => {
    updates++;
    return update(options);
  };
  act(() => root.render(view()));
  expect(updates).toBe(0);
});

it("hears pins, from a click's pin to the application's", async () => {
  let chart: HercegChart | null = null;
  const pins: ChartEvents["pin"][] = [];
  act(() =>
    root.render(
      <Chart
        ref={(value) => {
          chart = value;
        }}
        tooltip={{ pin: "click" }}
        onPin={(event) => pins.push(event)}
      >
        <Line data={metrics} x="t" y="a" />
      </Chart>,
    ),
  );
  for (let loading = chart!.loading; loading; loading = chart!.loading) await loading;
  act(() => chart!.pin({ value: 2, axis: "x" }));
  act(() => chart!.render());
  expect(pins.map(({ at, cause }) => [at, cause])).toEqual([
    [{ value: 2, axis: "x", panel: expect.any(String) }, "api"],
  ]);
  expect(chart!.pinned).toMatchObject({ value: 2 });
});

contractTest(
  "sankey.missing-category.reference.react",
  async () => {
    const { flows, fields } = missingEnds();
    let chart: HercegChart | null = null;
    const selections: (ChartSelection | null)[] = [];
    const view = (selection?: ChartSelection) => (
      <Chart
        ref={(value) => {
          chart = value;
        }}
        fields={fields}
        interaction={{ select: "items" }}
        selection={selection}
        onSelect={(event) => selections.push(event.selection)}
      >
        <Sankey data={flows} id="flows" source="from" target="to" value="count" />
      </Chart>
    );
    act(() => root.render(view()));
    for (let loading = chart!.loading; loading; loading = chart!.loading) await loading;
    const key = '["flows",{"missing":"from"}]';
    act(() => clickItem(chart!, key));
    expect(selections).toEqual([{ kind: "items", items: [key] }]);
    const reference = chart!.referenceOf("item", key)!;
    expect(reference).toEqual({ mark: "flows", item: [{ missing: "from" }] });
    // The target's missing node, given back as the prop by its reference.
    const target = { mark: "flows", item: [{ missing: "to" }] };
    act(() => root.render(view({ kind: "items", items: [target] })));
    expect(chart!.selection).toEqual({ kind: "items", items: ['["flows",{"missing":"to"}]'] });
    expect(selections.at(-1)).toEqual({ kind: "items", items: ['["flows",{"missing":"to"}]'] });
  },
  "a click on a Sankey's missing node, and its reference given back",
);
