// The examples of the README and docs/guide/frameworks.md, and what elements
// infer from their `data` and refuse, compiled by `npm run typecheck` so the
// docs stay true.
import { table, time, type ViewportState } from "herceg";
import { useEffect, useMemo, useState } from "react";
import { Legend } from "../src/guides.tsx";
import {
  Bar,
  Boxen,
  BoxPlot,
  Chart,
  Custom,
  Dendrogram,
  Histogram,
  Line,
  Pie,
  Point,
  Region,
  Rule,
  Text,
} from "../src/index.ts";
import { Columns, Inset, Panel, Rows } from "../src/layout.tsx";

declare const timestamps: Float64Array;
declare const p50: Float64Array;
declare const p99: Float64Array;
declare function readCpu(): number;

const metrics = table({ time: time(timestamps), p50, p99, service: ["api", "db"] });

export function Latency() {
  return (
    <Chart title="Request latency" y={{ title: "ms" }} interaction={{ zoom: true }}>
      <Line data={metrics} x="time" y={["p50", "p99"]} />
      <Rule y={250} label="SLO" />
    </Chart>
  );
}

export function Live() {
  const data = useMemo(
    () => table({ time: time([]), cpu: [] as number[] }, { maxRows: 3_000 }),
    [],
  );
  useEffect(() => {
    const timer = setInterval(() => data.appendRow({ time: Date.now(), cpu: readCpu() }), 100);
    return () => clearInterval(timer);
  }, [data]);
  return (
    <Chart>
      <Line data={data} x="time" y="cpu" />
    </Chart>
  );
}

export function Checked() {
  return (
    <Chart>
      {/* @ts-expect-error fields are checked against the element's data */}
      <Line data={metrics} x="time" y="missing" />
    </Chart>
  );
}

export function Strip() {
  return (
    <Chart>
      {/* A category field places points in its bands. */}
      <Point data={metrics} x="service" y="p50" />
      {/* @ts-expect-error point sizes are number fields */}
      <Point data={metrics} x="service" y="p50" size="service" />
    </Chart>
  );
}

const deploys = table({ at: time([Date.now()]), version: ["v2"] });

export function Annotated() {
  return (
    <Chart>
      <Region x1={new Date(0)} x2={new Date()} label="window" />
      <Line data={metrics} x="time" y="p50" />
      <Rule data={deploys} x="at" label={{ field: "version" }} />
      <Text x={Date.now()} y={100} label={{ text: "now", style: { align: "end" } }} />
      <Text data={deploys} x="at" y={120} label={{ field: "version" }} />
      <Rule data={deploys} x="version" />
      {/* @ts-expect-error rule positions from data are fields of numbers, times, or categories */}
      <Rule data={deploys} x="nowhere" />
      {/* @ts-expect-error constant text needs a label */}
      <Text x={1} y={2} />
      {/* @ts-expect-error text from data needs a label */}
      <Text data={deploys} x="at" y={1} />
    </Chart>
  );
}

export function Drawn() {
  return (
    <Chart>
      <Custom draw={({ text, x, y }) => text(x(1), y(2), "label")} />
      <Custom data={metrics} x="time" draw={({ table: data }) => void data.numbers("p50")} />
      <Custom
        data={metrics}
        x="time"
        y="p50"
        series="service"
        pointText={(row, format, s) => format.y(s.y[row]!)}
        draw={({ series, circle, x, y }) => {
          for (const s of series) circle(x(s.x[0]!), y(s.y[0]!), 3, { fill: s.color });
        }}
      />
      {/* @ts-expect-error without data, draw gets no table */}
      <Custom draw={({ table: none }) => none} />
      {/* @ts-expect-error a custom mark's series field is a category field */}
      <Custom data={metrics} x="time" y="p50" series="p99" draw={() => {}} />
      {/* @ts-expect-error a draw that reads the table needs the table as data */}
      <Custom<typeof metrics> draw={({ table: data }) => void data.numbers("p50")} />
      <Custom data={metrics} x="time" y={["p50", "p99"]} series={false} draw={() => {}} />
    </Chart>
  );
}

// Optional props may be undefined, which takes the default.
declare const maybeTitle: string | undefined;
export const untitled = <Chart title={maybeTitle} legend={undefined} />;

const boxData = table({
  group: ["a"],
  low: [0],
  q1: [1],
  median: [2],
  q3: [3],
  high: [4],
});
const boxFields = { low: "low", q1: "q1", median: "median", q3: "q3", high: "high" } as const;
const linkage = table({ first: [0], second: [1], height: [2], label: ["a"] });
const tree = { second: "second", height: "height", leaves: ["a", "b"] } as const;
/**
 * An element's fields are those of its own `data`, however its options are
 * made: of forms that exclude each other, or read from the table.
 */
export function Inferred() {
  return (
    <Chart>
      <Histogram data={metrics} x="time" bins={20} series="service" stack />
      <Histogram data={metrics} x="time" y="p50" bins={{ x: 20, y: 10 }} />
      {/* @ts-expect-error binned fields are fields of the data */}
      <Histogram data={metrics} x="missing" />
      {/* @ts-expect-error dodge and stack exclude each other */}
      <Histogram data={metrics} x="time" dodge stack />
      {/* @ts-expect-error data is required */}
      <Histogram x="time" />
      <Dendrogram data={linkage} first="first" {...tree} />
      {/* @ts-expect-error child ids are fields of the data */}
      <Dendrogram data={linkage} first="missing" {...tree} />
      {/* @ts-expect-error child ids are number fields */}
      <Dendrogram data={linkage} first="label" {...tree} />
      {/* @ts-expect-error data is required */}
      <Dendrogram first="first" {...tree} />
    </Chart>
  );
}

/** Forms of options that exclude each other do as props too, with `data` among them. */
export function Boxes() {
  return (
    <Chart>
      <BoxPlot data={boxData} x="group" {...boxFields} />
      {/* @ts-expect-error raw and precomputed forms exclude each other */}
      <BoxPlot data={boxData} x="group" y="median" {...boxFields} />
    </Chart>
  );
}

export function BoxenOptions() {
  return (
    <Chart>
      <Boxen data={metrics} x="service" y="p50" series="service" depth="trustworthy" />
      <Boxen data={metrics} x="p50" y="service" depth={4} widthMethod="area" outliers={false} />
      {/* @ts-expect-error widthMethod takes the supported rules */}
      <Boxen data={metrics} x="service" y="p50" widthMethod="square" />
      {/* @ts-expect-error depth is a rule or a number of levels */}
      <Boxen data={metrics} x="service" y="p50" depth="quartiles" />
      {/* @ts-expect-error boxen takes no whiskers */}
      <Boxen data={metrics} x="service" y="p50" whiskers="tukey" />
    </Chart>
  );
}

function LatencyTip({ point }: { point: { text: string } | undefined }) {
  return <b>{point?.text} ms</b>;
}

export function Tooltips() {
  return (
    <Chart renderTooltip={(inspection) => <LatencyTip point={inspection.points[0]} />}>
      <Line data={metrics} x="time" y="p99" tooltip={{ fields: ["service"] }} />
      {/* @ts-expect-error tooltip fields are fields of the mark's data */}
      <Line data={metrics} x="time" y="p99" tooltip={{ fields: ["services"] }} />
    </Chart>
  );
}

export function TooltipHeadings() {
  return (
    <Chart
      tooltip={{ heading: false }}
      inspection={{ mode: "nearest" }}
      renderTooltip={({ points: [point] }) => point?.heading?.map((run) => run.text).join("")}
      onHover={({ inspection }) => inspection?.points[0]?.heading}
    >
      <Line data={metrics} x="time" y="p99" tooltip={{ heading: [{ field: "service" }] }} />
    </Chart>
  );
}

// Layouts.
const regions = table({
  time: time(timestamps),
  p99,
  errors: p50,
  requests: p50,
  region: ["eu", "us"],
});
declare const start: number;
declare const end: number;

export function Dashboard() {
  return (
    <Chart height={600}>
      <Columns weights={[2, 1]}>
        <Rows weights={[2, 1]}>
          <Panel id="latency" title="p99">
            <Line data={regions} x="time" y="p99" color="region" />
            <Legend place={{ inside: "top-left" }} />
            <Inset id="detail" x={{ domain: [start, end] }} indicator>
              <Line data={regions} x="time" y="p99" color="region" />
            </Inset>
          </Panel>
          <Panel id="errors" title="Errors">
            <Bar data={regions} x="time" y="errors" color="region" />
          </Panel>
        </Rows>
        <Panel id="share" title="By region">
          <Pie data={regions} category="region" value="requests" />
        </Panel>
      </Columns>
    </Chart>
  );
}

// A rule the user drags: its value set on commit, previews in a readout.
export function Threshold() {
  const [threshold, setThreshold] = useState(250);
  const [dragged, setDragged] = useState<number | null>(null); // while the rule moves
  return (
    <>
      <output>{Math.round(dragged ?? threshold)} ms</output>
      <Chart
        onItemMove={({ markId, phase, position }) => {
          if (markId !== "threshold") return;
          setDragged(phase === "preview" ? (position?.y ?? null) : null);
          if (phase === "commit" && position?.y !== undefined) setThreshold(Math.round(position.y));
        }}
      >
        <Line data={metrics} x="time" y="p99" />
        <Rule id="threshold" y={threshold} drag />
      </Chart>
    </>
  );
}

const months = table({
  month: ["Jan", "Feb", "Mar", "Apr"],
  revenue: [48_200, 51_900, 47_300, 60_100],
  orders: [38, 41, 36, 52],
  rate: [0.021, 0.024, 0.019, 0.031],
});
const axes = [{ name: "rate", place: { side: "right" }, format: { number: ".0%" } }] as const;

export function Measures() {
  const [viewport, setViewport] = useState<ViewportState>();
  return (
    <Chart
      yAxes={axes}
      interaction={{ zoom: "xy", brush: "xy" }}
      viewport={viewport}
      onViewport={(event) => setViewport(event.state)}
    >
      <Bar data={months} x="month" y="revenue" />
      <Line data={months} x="month" y="orders" axis="right" />
      <Line data={months} x="month" y="rate" axis="rate" />
    </Chart>
  );
}
