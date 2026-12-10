// The aligned dashboard: ten charts in a column with different y labels,
// titles, legends, and outside labels, lined up by one alignment group (or
// not, as the baseline), one of them panned six times, each pan widening an
// end label. The page counts its own work: frames until every plot's left
// and right edges agree, the scenes the charts draw, and the time from each
// pan to the frame showing the column lined up.
import { type Chart, type ChartOptions, createChart, line, table } from "herceg";
import { alignGroup } from "herceg/layout";

export interface Pan {
  /** Frames from the pan until the plots' edges agreed (aligned), or until the panned chart drew (alone). */
  frames: number;
  /** Scenes every chart drew until then. */
  scenes: number;
  /** Milliseconds from the pan to the end of that frame. */
  ms: number;
}

export interface Sample {
  /** Frames from mounting until the edges agreed, after every chart's code loaded (0 alone). */
  mountFrames: number;
  /** Six pans, each widening the panned chart's first x label past the others' left margin. */
  pans: Pan[];
  /** Pans tried that widened nothing past the group's floor, before the six (aligned only). */
  skipped: number;
  /** Scenes the other nine drew over 30 pans that widen nothing. */
  steadyScenes: number;
}

const POINTS = 3_000;
const WIDTH = 1000;
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
// Rows far to the left, which pans show: each end label written in full is wider.
const far = Array.from({ length: 12 }, (_, k) => -(10 ** (k + 9)));
const t = Float64Array.from([...far, ...Array.from({ length: POINTS }, (_, i) => i)]);
const data = table({
  t,
  gate: t.map((v) => 40 + 30 * Math.sin(v / 50)),
  hall: t.map((v) => 4000 + 3000 * Math.cos(v / 70)),
  region: Array.from(t, (_, i) => (i % 2 ? "eu" : "us")),
});

/** Chart `k` of the column: a y title on every third, outside labels on odd ones, a legend on every fourth. */
function options(k: number, aligned: boolean): ChartOptions {
  return {
    ...(aligned && { align: alignGroup("dashboard") }),
    // Three decimals, so that six of the pans widen past the others' left margin.
    x: { format: { number: ",.3f" } },
    viewport: { x: [0, POINTS - 1] },
    ...(k % 3 === 0 && { y: { title: "Requests per second" } }),
    legend: k % 4 === 0,
    marks: [
      line(data, {
        x: "t",
        y: k % 2 ? ["gate", "hall"] : "hall",
        ...(k % 4 === 0 && { color: "region", y: "gate" }),
        ...(k % 2 === 1 && { labels: { at: "last", place: { outside: true, room: 64 } } }),
      }),
    ],
  } as ChartOptions;
}

const edges = (chart: Chart) => {
  const plot = chart.getPanels()[0]?.plot;
  return plot ? `${plot.x},${WIDTH - plot.x - plot.width}` : "none";
};
const linedUp = (charts: readonly Chart[]) => new Set(charts.map(edges)).size === 1;

async function run(aligned: boolean): Promise<Sample> {
  const column = document.getElementById("column")!;
  column.replaceChildren();
  let scenes = 0;
  const charts = Array.from({ length: 10 }, (_, k) => {
    const host = document.createElement("div");
    host.style.cssText = `width:${WIDTH}px;height:180px`;
    column.append(host);
    const chart = createChart(host, options(k, aligned));
    chart.on("render", () => scenes++);
    return chart;
  });
  await Promise.all(charts.map((chart) => chart.ready));
  let mountFrames = 0;
  while (aligned && !linedUp(charts) && mountFrames < 30) {
    await frame();
    mountFrames++;
  }
  if (aligned && !linedUp(charts)) throw new Error("align: the column did not line up on mount");
  await frame();
  // The third chart has no y title: its first x label widens past the
  // others' left margin only from some width on.
  const panned = charts[2]!;
  let drawn = 0;
  panned.on("render", () => drawn++);
  const leftOf = (chart: Chart) => chart.getPanels()[0]!.plot.x;
  const pans: Pan[] = [];
  let skipped = 0;
  for (let digits = 9; digits <= 20 && pans.length < 6; digits++) {
    const floor = Math.max(...charts.map(leftOf));
    const before = scenes;
    const panDrawn = drawn;
    const started = performance.now();
    panned.setViewport({ x: [-(10 ** digits), 0] });
    let frames = 0;
    do {
      await frame();
      frames++;
    } while (frames < 10 && (aligned ? !linedUp(charts) : drawn === panDrawn));
    const ms = performance.now() - started;
    if (aligned && !linedUp(charts)) throw new Error(`align: 1e${digits} did not line up`);
    // Two more frames: nothing else draws once lined up.
    await frame();
    await frame();
    // Alone, the same pans as aligned: those widening the panned chart past the others' left margin.
    if (leftOf(panned) <= floor) {
      skipped++;
      continue;
    }
    pans.push({ frames, scenes: scenes - before, ms });
  }
  if (pans.length < 6) throw new Error(`align: ${pans.length} of six pans widened a floor`);
  // Pans that widen nothing: the others draw nothing.
  let others = 0;
  const count = () => others++;
  for (const chart of charts) if (chart !== panned) chart.on("render", count);
  for (let i = 0; i < 30; i++) {
    panned.setViewport({ x: [i * 10, POINTS - 1 - i * 10] });
    await frame();
  }
  await frame();
  for (const chart of charts) chart.destroy();
  return { mountFrames, pans, skipped: aligned ? skipped : 0, steadyScenes: others };
}

declare global {
  interface Window {
    align: { run(aligned: boolean): Promise<Sample> };
  }
}
window.align = { run };
