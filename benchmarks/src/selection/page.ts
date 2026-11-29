// A dashboard's linked selection: a scatter of a million rows, and a
// histogram, a box plot, and a violin of the same rows following its brush
// through one selection store. The runner (run.ts) times brush steps and
// then checks frames: each summary's pixels against a new chart's of the
// same selection, which counts the selected rows once (the pass).
import {
  boxplot,
  type Chart,
  type ChartMark,
  category,
  col,
  createChart,
  histogram,
  point,
  rowSelection,
  selectionStore,
  selectWhere,
  table,
  violin,
} from "herceg";
import { nextFrame } from "../page/frames.ts";
import { Incorrect, verifiedOperation } from "../page/verify.ts";
import { followWork } from "./work.ts";

const SIZE = { width: 520, height: 340 };

type Rows = ReturnType<typeof rowsOf>;

function rowsOf(count: number) {
  // A seeded generator, so every page draws the same rows.
  let state = 7;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return table({
    x: Float64Array.from({ length: count }, () => random() * 100),
    y: Float64Array.from({ length: count }, () => random() * 100),
    g: category(Array.from({ length: count }, (_, i) => `g${i % 5}`)),
  });
}

/** The summaries following the brush, checked against the pass. */
const SUMMARIES: ((rows: Rows) => ChartMark)[] = [
  (rows) => histogram(rows, { x: "y" }),
  (rows) => boxplot(rows, { x: "g", y: "y" }),
  (rows) => violin(rows, { x: "g", y: "y" }),
];

let rows: Rows | undefined;
let store: ReturnType<typeof selectionStore> | undefined;
let charts: Chart[] = [];
let place = 0;

/** A host of the dashboard's size, in its grid or off the page (the pass's). */
function hostOf(parent: HTMLElement): HTMLElement {
  const host = document.createElement("div");
  host.style.cssText = `width:${SIZE.width}px;height:${SIZE.height}px;display:inline-block`;
  parent.append(host);
  return host;
}

function chartOf(host: HTMLElement, mark: ChartMark): Chart {
  return createChart(host, {
    marks: [mark],
    locale: "en-US",
    renderer: "canvas",
    rowSelection: rowSelection({ store: store as never, channel: "brush" }),
  });
}

/**
 * Mounts the scatter and the summaries over `count` rows with the brush
 * held, and draws them once: a first frame, which counts the selected rows
 * by a pass and loads nothing more.
 */
async function mount(count: number): Promise<void> {
  rows = rowsOf(count);
  store = selectionStore(rows as never);
  brush();
  const stage = document.querySelector<HTMLElement>("#stage")!;
  charts = [
    chartOf(hostOf(stage), point(rows, { x: "x", y: "y" })),
    ...SUMMARIES.map((make) => chartOf(hostOf(stage), make(rows!))),
  ];
  for (const chart of charts) await chart.loading;
  await nextFrame();
}

/** Moves the brush a step: a band of x 30 wide, its start cycling through 20 places, over y 20 to 60. */
function brush(): void {
  const a = 10 + (place++ % 20);
  store!.set(
    "brush",
    selectWhere(
      col("x")
        .ge(a)
        .and(col("x").le(a + 30))
        .and(col("y").ge(20).and(col("y").le(60))),
    ) as never,
  );
}

interface Step {
  /** The brush's write, then the charts' part of the next frame, ms. */
  ms: number;
  /** The brush jumped back to the start of its cycle, changing more than an eighth of the rows. */
  jump: boolean;
  /** Rows summaries moved by changes, and counts they made again (null where the tree has no counters). */
  moved: number | null;
  rebuilds: number | null;
}

/** Brush steps, each timed from its write to the end of the charts' drawing in the next frame. */
async function work(steps: number): Promise<Step[]> {
  const out: Step[] = [];
  for (let i = 0; i < steps; i++) {
    await nextFrame();
    const counted = followWork();
    const before = counted && { ...counted };
    const jump = place % 20 === 0;
    const start = performance.now();
    brush();
    const written = performance.now();
    // Requested after the charts' frames, which the write asked for: it runs once they drew.
    const drawn = await new Promise<number>((resolve) =>
      requestAnimationFrame((at) => resolve(performance.now() - Math.max(at, written))),
    );
    const after = followWork();
    out.push({
      ms: written - start + drawn,
      jump,
      moved: after && before ? after.moved - before.moved : null,
      rebuilds: after && before ? after.rebuilds - before.rebuilds : null,
    });
  }
  return out;
}

/** Each canvas of a chart as pixels, in order. */
function pixelsOf(chart: Chart): Uint8ClampedArray[] {
  return [...chart.root.querySelectorAll("canvas")].map((canvas) => {
    const copy = document.createElement("canvas");
    [copy.width, copy.height] = [canvas.width, canvas.height];
    const context = copy.getContext("2d")!;
    context.drawImage(canvas, 0, 0);
    return context.getImageData(0, 0, copy.width, copy.height).data;
  });
}

/** Where two charts' pixels differ: the canvas and pixel, if anywhere. */
function differ(a: Uint8ClampedArray[], b: Uint8ClampedArray[]): string | undefined {
  if (a.length !== b.length) return `${a.length} canvases against ${b.length}`;
  for (const [k, pixels] of a.entries()) {
    const other = b[k]!;
    if (pixels.length !== other.length) return `canvas ${k}: sizes differ`;
    for (let i = 0; i < pixels.length; i++)
      if (pixels[i] !== other[i]) return `canvas ${k}, pixel ${i >> 2}`;
  }
  return undefined;
}

/** The summaries' pixels drawn by new charts of the selection the store holds: what a pass draws. */
function passPixels(): Uint8ClampedArray[][] {
  const off = document.createElement("div");
  off.style.cssText = "position:absolute;left:-4000px;top:0";
  document.body.append(off);
  const made = SUMMARIES.map((make) => chartOf(hostOf(off), make(rows!)));
  for (const chart of made) chart.render();
  const pixels = made.map(pixelsOf);
  for (const chart of made) chart.destroy();
  off.remove();
  return pixels;
}

interface Shown {
  /** ms from the brush's write to the end of the first frame whose summaries drew what the pass draws. */
  ms: number;
  /** ms its checks spent reading frames before they painted, inside it. */
  checks: number;
  rejected: number;
}

/** Brush steps, each to the first frame whose summaries' pixels are the pass's. */
async function verify(steps: number): Promise<Shown[] | { error: string }> {
  const out: Shown[] = [];
  for (let i = 0; i < steps; i++) {
    await nextFrame();
    let pass: Uint8ClampedArray[][] | undefined;
    // Read: the summaries' pixels before the frame paints; judged against
    // charts made anew, which count by a pass, outside the frame's time.
    const check = {
      read: () => charts.slice(1).map(pixelsOf),
      judge: (shown: Uint8ClampedArray[][]) => {
        pass ??= passPixels();
        for (const [k, pixels] of shown.entries()) {
          const wrong = differ(pixels, pass[k]!);
          if (wrong) return `summary ${k} differs from the pass at ${wrong}`;
        }
        return undefined;
      },
    };
    try {
      const verified = await verifiedOperation(brush, check);
      out.push({ ms: verified.time, checks: verified.checkTime, rejected: verified.rejected });
    } catch (error) {
      if (error instanceof Incorrect) return { error: `step ${i + 1}: ${error.message}` };
      throw error;
    }
  }
  return out;
}

function unmount(): void {
  for (const chart of charts) chart.destroy();
  charts = [];
}

const api = { mount, work, verify, unmount };
declare global {
  interface Window {
    linked: typeof api;
  }
}
window.linked = api;
