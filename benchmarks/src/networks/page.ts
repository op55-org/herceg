// The network benchmark's page (run.ts): one library's chart of a network
// (herceg.ts or echarts.ts, chosen by the bundle's entry), laid out,
// hovered and panned while it lays out, and panned and zoomed once
// settled. Every frame is checked just before it paints against what the
// library last drew (library.ts) by the checks in page/expect.ts: a hover
// shows the node under the pointer at that frame's places, a pan shows the
// view moved by the drag, a zoom keeps the point under the pointer there.
//
// Input is trusted, from the runner. Times start at the event's own time
// stamp, when the browser made it: a move that waits behind layout work
// waits inside the timing (`fromArrival`, from its arrival in the page's
// first listener, is kept too). While a layout runs, the page sends the
// runner where to aim through a binding (`networkAim`), so aiming never
// waits for a busy page.

import type { DrawnView } from "../page/expect.ts";
import { nodeHovered, planeMoved, planeZoomed } from "../page/expect.ts";
import { afterFrame, beforePaint } from "../page/frames.ts";
import { type Arrival, recordArrivals, stopRecording } from "../page/input.ts";
import { decode } from "../page/pixels.ts";
import { type Density, describe, type Network, network } from "./graphs.ts";
import type { NetworkChart, NetworkLibrary, NetworkStyle } from "./library.ts";

export const WIDTH = 1200;
export const HEIGHT = 900;
/** A hover or drag move no frame showed within this long is a timeout (a lower bound). */
const GIVE_UP_MS = 2000;

/**
 * One frame as the page saw it. A frame ends, for these timings, just
 * before it paints, when the pre-paint check runs (frames.ts): a Canvas
 * chart's drawing is done by then, and its paint and commit take well under
 * a millisecond. The after-frame message the other suites end frames with
 * runs late here: while a layout keeps every frame busy, Chrome runs the
 * next frames before that message (`late`, kept as a diagnostic).
 */
export interface FrameRecord {
  /** ms from the trace's start to the frame's start: its time stamp, or the last frame's check when later. */
  start: number;
  /** ms from the trace's start to just before it painted. */
  shown: number;
  /** Main-thread time producing it: from its start to just before it painted. */
  work: number;
  /** ms after `shown` that the after-frame message ran. */
  late: number;
  /** Whether the library drew in it. */
  drew: boolean;
  /** Painting and scene time inside it, where the adapter tells them apart. */
  paint: number;
  scene: number;
  /** With --gpu-wait, waiting for the GPU to finish the frame's WebGL commands. */
  gpu?: number;
  /** Whether the pre-paint observer did not run, so nothing was checked. */
  unobserved?: true;
}

/** What an input came to, in a trace. */
export type Outcome =
  /** A frame showed it: from the event's time stamp, and from its arrival in the page. */
  | {
      kind: "shown";
      latency: number;
      fromArrival: number;
      rejected: number;
      frame: FrameRecord;
      /** Time handling the event before its frame began (a move dispatched between frames). */
      handling: number;
    }
  /** A newer input arrived before a frame showed it. */
  | { kind: "superseded" }
  /**
   * The node aimed at moved away: no node under the pointer at a frame's
   * places, before any frame showed one; `stale` when the readout still
   * named a node, else that frame was right to show none, `after` ms from
   * the event's time stamp.
   */
  | { kind: "lost"; stale: boolean; after: number }
  /** No frame showed it within `GIVE_UP_MS`: a lower bound. */
  | { kind: "timeout"; last: string };

/** An outcome with its input's type and its event's time stamp, ms from the trace's start. */
export type Traced = Outcome & { type: string; at: number };

interface Attempt {
  type: string;
  arrival: Arrival;
  /** What a frame must show, or what is wrong ("no node ..." for a hover target gone). */
  check: () => string | undefined;
  rejected: number;
  handled?: number;
  frameSeen?: boolean;
}

let library: NetworkLibrary;
let chart: NetworkChart | undefined;
let current: Network | undefined;

function stage(): HTMLElement {
  let host = document.getElementById("chart");
  if (!host) {
    host = document.createElement("div");
    host.id = "chart";
    host.style.cssText = `width:${WIDTH}px;height:${HEIGHT}px;position:absolute;left:0;top:0`;
    document.body.append(host);
  }
  return host;
}

/**
 * What the checks need of inputs, taken by the page's own listeners as each
 * event arrives, before the chart's: the view drawn when a drag pressed or
 * a wheel turned (by the event's time stamp), and when each move's or
 * turn's handling ended (the window's bubbling listener runs after the
 * chart's).
 */
const inputs = {
  views: new Map<number, DrawnView>(),
  /** Per wheel turn, whether it zooms in (turned away from the user). */
  inward: new Map<number, boolean>(),
  handled: new Map<number, number>(),
};
for (const type of ["pointerdown", "wheel"] as const)
  addEventListener(
    type,
    (event) => {
      const view = chart?.view();
      if (!event.isTrusted || !view) return;
      inputs.views.set(event.timeStamp, view);
      if (event instanceof WheelEvent) inputs.inward.set(event.timeStamp, event.deltaY < 0);
    },
    { capture: true, passive: true },
  );
for (const type of ["pointermove", "wheel"] as const)
  addEventListener(type, (event) => inputs.handled.set(event.timeStamp, performance.now()), {
    passive: true,
  });

/**
 * Watches every frame until stopped: its start, and just before it paints,
 * what the library drew and spent in it, then `check`, which reads it.
 */
function everyFrame(origin: number, check: (frame: FrameRecord) => void) {
  const frames: FrameRecord[] = [];
  let running = true;
  let lastShown = origin;
  let draws = chart?.draws() ?? 0;
  let finished = () => {};
  const done = new Promise<void>((resolve) => {
    finished = resolve;
  });
  const step = (t: number) => {
    const start = Math.max(t, lastShown);
    const last = !running;
    const record = (observed: boolean) => {
      const at = performance.now();
      lastShown = at;
      const spent = chart?.spent?.() ?? { paint: 0, scene: 0 };
      const now = chart?.draws() ?? 0;
      const frame: FrameRecord = {
        start: start - origin,
        shown: at - origin,
        work: at - start,
        late: 0,
        drew: now !== draws,
        ...spent,
        ...(!observed && { unobserved: true as const }),
      };
      draws = now;
      frames.push(frame);
      return frame;
    };
    beforePaint(
      () => {
        const frame = record(true);
        check(frame);
        afterFrame(() => {
          frame.late = performance.now() - origin - frame.shown;
          if (last) finished();
        });
      },
      () => {
        record(false);
        if (last) finished();
      },
    );
    if (!last) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return {
    frames,
    async stop() {
      running = false;
      await done;
    },
  };
}

/**
 * Inputs as frames show them: each input that arrives supersedes the one
 * before; each frame checks the newest, which ends shown, lost, or timed
 * out. After a hover was shown, the frames until the next input check the
 * readout still shows the node under the still pointer (`held`), while
 * the layout runs.
 */
class Ledger {
  readonly outcomes: Traced[] = [];
  readonly held = { frames: 0, wrong: 0, wrongAfterDraw: 0 };
  #taken = 0;
  #pending: Attempt | undefined;
  #shownHover: { arrival: Arrival; draws: number } | undefined;
  /** When the first input was shown, ms from the origin. */
  firstShown: number | undefined;
  readonly #arrivals = recordArrivals();
  readonly #origin: number;
  readonly #make: (arrival: Arrival) => Attempt | undefined;

  constructor(origin: number, make: (arrival: Arrival) => Attempt | undefined) {
    this.#origin = origin;
    this.#make = make;
  }

  /** Checks a frame just before it paints; `laying` while the layout runs, for `held`. */
  frame(frame: FrameRecord, laying: boolean): void {
    for (; this.#taken < this.#arrivals.length; this.#taken++) {
      const attempt = this.#make(this.#arrivals[this.#taken]!);
      if (!attempt) continue;
      if (this.#pending) this.#end({ kind: "superseded" });
      this.#pending = attempt;
      this.#shownHover = undefined;
    }
    const held = this.#shownHover;
    if (held && chart && laying) {
      const nodes = chart.nodes();
      const wrong =
        nodes && nodeHovered(nodes, chart.readout(), { x: held.arrival.x, y: held.arrival.y });
      this.held.frames++;
      // A readout naming no node where none is under the pointer is right.
      if (wrong !== undefined && wrong !== "no node is under the pointer") {
        this.held.wrong++;
        if (chart.draws() !== held.draws) this.held.wrongAfterDraw++;
      }
    }
    const attempt = this.#pending;
    if (!attempt || frame.unobserved) return;
    const wrong = attempt.check();
    const at = this.#origin + frame.shown;
    if (wrong === undefined) {
      this.#pending = undefined;
      const { arrival } = attempt;
      if (attempt.type === "hover") this.#shownHover = { arrival, draws: chart?.draws() ?? 0 };
      const handled = inputs.handled.get(arrival.timeStamp) ?? arrival.at;
      const began = this.#origin + frame.start;
      this.firstShown ??= frame.shown;
      this.outcomes.push({
        type: attempt.type,
        at: arrival.timeStamp - this.#origin,
        kind: "shown",
        latency: at - arrival.timeStamp,
        fromArrival: at - arrival.at,
        rejected: attempt.rejected,
        frame,
        handling: Math.max(0, Math.min(handled, began) - arrival.at),
      });
      return;
    }
    if (wrong.startsWith("no node")) {
      this.#end({
        kind: "lost",
        stale: wrong.includes("names"),
        after: at - attempt.arrival.timeStamp,
      });
      return;
    }
    attempt.rejected++;
    if (at - attempt.arrival.timeStamp > GIVE_UP_MS) this.#end({ kind: "timeout", last: wrong });
  }

  #end(outcome: Outcome): void {
    const { type, arrival } = this.#pending!;
    this.outcomes.push({ ...outcome, type, at: arrival.timeStamp - this.#origin });
    this.#pending = undefined;
  }

  /** Whether an input waits for a frame to show it. */
  get waiting(): boolean {
    return this.#pending !== undefined || this.#taken < this.#arrivals.length;
  }

  /** Arrivals of each type. */
  counts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const { type } of this.#arrivals) out[type] = (out[type] ?? 0) + 1;
    return out;
  }

  close(): void {
    stopRecording();
  }
}

/**
 * The drag under way, as arrivals are taken in order: where it pressed,
 * the view drawn then, and whether the layout ran then (its refits may
 * change one axis's scale).
 */
let drag: { x: number; y: number; view: DrawnView; refits: boolean } | undefined;

/** What an input that arrived must show: the node under a move, the view a drag or a wheel turn asks. */
function attemptOf(arrival: Arrival): Attempt | undefined {
  if (!chart) return undefined;
  const c = chart;
  const point = { x: arrival.x, y: arrival.y };
  switch (arrival.type) {
    case "pointerdown": {
      const view = inputs.views.get(arrival.timeStamp);
      drag = view && { x: arrival.x, y: arrival.y, view, refits: c.laying() };
      return undefined;
    }
    case "pointerup":
      drag = undefined;
      return undefined;
    case "pointermove": {
      if (!drag) {
        return {
          type: "hover",
          arrival,
          rejected: 0,
          check: () => {
            const nodes = c.nodes();
            return nodes ? nodeHovered(nodes, c.readout(), point) : "nothing drawn yet";
          },
        };
      }
      if (!(arrival.buttons & 1)) return undefined;
      const { view: before } = drag;
      const refits = drag.refits || c.laying();
      const [dx, dy] = [arrival.x - drag.x, arrival.y - drag.y];
      return {
        type: "pan",
        arrival,
        rejected: 0,
        check: () => {
          const view = c.view();
          return view ? planeMoved(view, before, dx, dy, refits) : "no view drawn";
        },
      };
    }
    case "wheel": {
      const before = inputs.views.get(arrival.timeStamp);
      if (!before) return undefined;
      const inward = inputs.inward.get(arrival.timeStamp) === true;
      return {
        type: "zoom",
        arrival,
        rejected: 0,
        check: () => {
          const view = c.view();
          return view ? planeZoomed(view, before, point, inward) : "no view drawn";
        },
      };
    }
  }
  return undefined;
}

/** A long task: when it began, ms from the trace's start, and how long it ran. */
export interface LongTask {
  at: number;
  duration: number;
}

/** Long tasks (over 50 ms) while observed: timers' work between frames shows here. */
function longTasks(origin: number) {
  const entries: LongTask[] = [];
  const take = (list: PerformanceEntryList) => {
    for (const entry of list)
      entries.push({ at: entry.startTime - origin, duration: entry.duration });
  };
  const observer = new PerformanceObserver((list) => take(list.getEntries()));
  observer.observe({ type: "longtask" });
  return {
    entries,
    stop() {
      take(observer.takeRecords());
      observer.disconnect();
    },
  };
}

/**
 * Where the runner aims next: the next node of a seeded walk drawn well
 * inside the room, sent through the `networkAim` binding whenever a move
 * arrived or the chart drew since the last, so the runner aims at places
 * drawn now.
 */
function aimer(seed: number) {
  let k = seed >>> 0;
  let seq = 0;
  let draws = -1;
  let moves = -1;
  return () => {
    const nodes = chart?.nodes();
    if (!chart || !nodes) return;
    const moved = window.benchInput?.count("pointermove") ?? 0;
    if (chart.draws() === draws && moved === moves) return;
    const room = chart.room();
    for (let tries = 0; tries < 50; tries++) {
      k = (Math.imul(k, 1103515245) + 12345) >>> 0;
      const node = k % nodes.count;
      const [x, y] = [Math.round(nodes.x(node)), Math.round(nodes.y(node))];
      if (x < room.x + 20 || x > room.x + room.width - 20) continue;
      if (y < room.y + 20 || y > room.y + room.height - 20) continue;
      [draws, moves] = [chart.draws(), moved];
      window.networkAim?.({ seq: seq++, x, y, node });
      return;
    }
  };
}

/** A point clear of nodes, and how far it is from the nearest node's circle, px. */
interface EmptyPoint {
  x: number;
  y: number;
  clearance: number;
}

/**
 * A point for a press that pans, or a pick off nodes: the first of a
 * spread of points in the room's middle half (with `anywhere`, then in the
 * whole room, 20 px in) whose nearest node's circle is `clear` px away or
 * more, else the clearest of them (crowded networks have none clear;
 * neither library drags nodes here).
 */
function emptyPoint(clear: number, anywhere: boolean): EmptyPoint | undefined {
  const nodes = chart?.nodes();
  if (!chart || !nodes) return undefined;
  const room = chart.room();
  const areas = [
    {
      x: room.x + room.width * 0.25,
      y: room.y + room.height * 0.25,
      w: room.width / 2,
      h: room.height / 2,
    },
    ...(anywhere
      ? [{ x: room.x + 20, y: room.y + 20, w: room.width - 40, h: room.height - 40 }]
      : []),
  ];
  let best: EmptyPoint | undefined;
  for (const area of areas)
    for (let k = 1; k < 200; k++) {
      const x = Math.round(area.x + area.w * ((k * 0.618034) % 1));
      const y = Math.round(area.y + area.h * ((k * 0.414214) % 1));
      // The nearest circle's distance, stopping once this point cannot beat the best.
      let clearance = Number.POSITIVE_INFINITY;
      for (let node = 0; node < nodes.count && clearance > (best?.clearance ?? -Infinity); node++)
        clearance = Math.min(
          clearance,
          Math.hypot(nodes.x(node) - x, nodes.y(node) - y) - nodes.radius(node),
        );
      if (best && clearance <= best.clearance) continue;
      best = { x, y, clearance };
      if (clearance >= clear) return best;
    }
  return best;
}

function settleWatch() {
  let firstNodes: number | undefined;
  let settledAt: number | undefined;
  let done = false;
  chart!.settled().then(() => {
    done = true;
  });
  let resolve = () => {};
  const finished = new Promise<void>((r) => {
    resolve = r;
  });
  return {
    finished,
    /** Checks a frame just before it paints: the first with nodes, and the first after the layout ended. */
    check(frame: FrameRecord): void {
      if (frame.unobserved) return;
      const nodes = chart!.nodes();
      if (firstNodes === undefined && nodes !== undefined) firstNodes = frame.shown;
      if (settledAt === undefined && done && !chart!.laying() && nodes !== undefined) {
        settledAt = frame.shown;
        resolve();
      }
    },
    get firstNodes() {
      return firstNodes;
    },
    get settledAt() {
      return settledAt;
    },
  };
}

/** A trace under way: frames, inputs, and the layout's end. */
let trace:
  | {
      origin: number;
      frames: ReturnType<typeof everyFrame>;
      ledger: Ledger;
      settle: ReturnType<typeof settleWatch> | undefined;
      tasks: ReturnType<typeof longTasks>;
      aim: (() => void) | undefined;
    }
  | undefined;

const api = {
  /** The network of `density` and size, made here as every page makes it: its description. */
  make(density: Density, nodes: number, seed: number) {
    current = network(density, nodes, seed);
    return describe(current);
  },

  /** The source data's bytes: link ends as typed arrays, names as UTF-16. */
  dataBytes() {
    const g = current!;
    let bytes = g.source.byteLength + g.target.byteLength;
    for (const name of g.names) bytes += name.length * 2;
    return bytes;
  },

  /**
   * Mounts a chart of the network made last, watching every frame from
   * before the call (and, with `inputs`, every input); the layout's end
   * reports through the `networkSettled` binding. Returns createChart's
   * own time.
   */
  start(options: {
    seed: number;
    inputs?: boolean;
    aim?: boolean;
    fixed?: { x: ArrayLike<number>; y: ArrayLike<number> };
    style?: NetworkStyle;
  }) {
    const origin = performance.now();
    // Kept as a flag, so the frame callback holds no reference to `options.fixed`'s arrays.
    const watchInputs = options.inputs === true;
    const ledger = new Ledger(origin, watchInputs ? attemptOf : () => undefined);
    const tasks = longTasks(origin);
    drag = undefined;
    inputs.views.clear();
    inputs.inward.clear();
    inputs.handled.clear();
    let settle: ReturnType<typeof settleWatch> | undefined;
    const aim = options.aim ? aimer(options.seed) : undefined;
    const frames = everyFrame(origin, (frame) => {
      aim?.();
      settle?.check(frame);
      if (watchInputs)
        ledger.frame(frame, settle?.settledAt === undefined || frame.shown <= settle.settledAt);
    });
    const before = performance.now();
    chart = library.mount(stage(), current!, {
      width: WIDTH,
      height: HEIGHT,
      seed: options.seed,
      fixed: options.fixed && {
        x: Float64Array.from(options.fixed.x),
        y: Float64Array.from(options.fixed.y),
      },
      style: options.style,
    });
    const mounted = performance.now() - before;
    settle = settleWatch();
    settle.finished.then(() => window.networkSettled?.(settle!.settledAt!));
    trace = { origin, frames, ledger, settle, tasks, aim };
    return { mounted };
  },

  /** Waits for the layout's end, verified by a frame. */
  async settled() {
    await trace!.settle!.finished;
    return trace!.settle!.settledAt!;
  },

  /** A point clear of nodes for a press or a pick, where the last frame drew them. */
  emptyPoint: (clear = 6, anywhere = false) => emptyPoint(clear, anywhere),

  /** Where the chart's room is, client px. */
  room: () => chart!.room(),

  /** Where node `node` is drawn, client px, rounded. */
  nodeCenter(node: number) {
    const nodes = chart!.nodes()!;
    return { x: Math.round(nodes.x(node)), y: Math.round(nodes.y(node)) };
  },

  /** The wheel modifiers that zoom. */
  zoomModifiers: () => chart!.zoomModifiers,

  /** ms since the trace started, the clock its frames' times are on. */
  clock: () => performance.now() - trace!.origin,

  /** Waits until no input waits for a frame (each gives up after 2 s). */
  async drain() {
    const start = performance.now();
    while (trace!.ledger.waiting && performance.now() - start < GIVE_UP_MS + 1000)
      await new Promise((resolve) => requestAnimationFrame(resolve));
  },

  /** The outcome of the latest input, once it has one. */
  async outcome() {
    const ledger = trace!.ledger;
    const start = performance.now();
    while (ledger.waiting && performance.now() - start < GIVE_UP_MS + 1000)
      await new Promise((resolve) => requestAnimationFrame(resolve));
    return ledger.outcomes.at(-1);
  },

  /** Stops the trace: its frames, inputs, layout times, and long tasks. */
  async stop() {
    const t = trace!;
    await t.frames.stop();
    t.tasks.stop();
    t.ledger.close();
    trace = undefined;
    return {
      frames: t.frames.frames,
      outcomes: t.ledger.outcomes,
      held: t.ledger.held,
      arrived: t.ledger.counts(),
      firstShown: t.ledger.firstShown,
      firstNodes: t.settle?.firstNodes,
      settledAt: t.settle?.settledAt,
      longTasks: t.tasks.entries,
      renderer: chart?.renderer?.(),
    };
  },

  /** Where the nodes were drawn and how, chart px. */
  placed() {
    const placed = chart!.placed!();
    return { x: Array.from(placed.x), y: Array.from(placed.y), style: placed.style };
  },

  /** How far, at most, nodes are drawn from `places` (chart px), in CSS px. */
  offFrom(places: { x: ArrayLike<number>; y: ArrayLike<number> }) {
    const nodes = chart!.nodes()!;
    const host = stage().getBoundingClientRect();
    let most = 0;
    for (let node = 0; node < nodes.count; node++)
      most = Math.max(
        most,
        Math.hypot(
          nodes.x(node) - host.left - places.x[node]!,
          nodes.y(node) - host.top - places.y[node]!,
        ),
      );
    return most;
  },

  /** The adapter's own check of what it reads, before timing. */
  check: () => chart?.check?.(),

  /** What the library holds on the GPU, where it says (uploads and its scratch surfaces). */
  gpuBytes: () => chart?.gpuBytes?.(),

  /**
   * Of up to `count` nodes with no other node within three radii, where
   * they are drawn and whether a screenshot (base64 PNG of the viewport)
   * shows the node's fill there.
   */
  async pixels(screenshot: string, fill: string, count = 60) {
    const nodes = chart!.nodes()!;
    const { pixel } = await decode(screenshot);
    const target = parseColor(fill);
    const room = chart!.room();
    let tested = 0;
    let filled = 0;
    for (let node = 0; node < nodes.count && tested < count; node += 1 + (node % 7)) {
      const [x, y] = [nodes.x(node), nodes.y(node)];
      if (x < room.x || x > room.x + room.width || y < room.y || y > room.y + room.height) continue;
      let alone = true;
      for (let other = 0; other < nodes.count && alone; other++)
        alone =
          other === node ||
          Math.hypot(nodes.x(other) - x, nodes.y(other) - y) > 3 * nodes.radius(node);
      if (!alone) continue;
      tested++;
      const [r, g, b] = pixel(x, y);
      if (Math.abs(r - target[0]) + Math.abs(g - target[1]) + Math.abs(b - target[2]) < 60)
        filled++;
    }
    return { tested, filled };
  },

  destroy() {
    chart?.destroy();
    chart = undefined;
    stage().replaceChildren();
  },
};

function parseColor(color: string): [number, number, number] {
  const context = new OffscreenCanvas(1, 1).getContext("2d")!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!];
}

declare global {
  interface Window {
    networks: typeof api;
    /** The runner's bindings: where to aim next, and the layout's end. */
    networkAim?: (target: { seq: number; x: number; y: number; node: number }) => void;
    networkSettled?: (at: number) => void;
    /** Set by run.ts --gpu-wait: frames drawing on the GPU wait for it to finish (library.ts `Spent.gpu`). */
    networksGpuWait?: boolean;
  }
}

/** Installs the page for `chosen`, the bundle's library. */
export function installNetworkPage(chosen: NetworkLibrary): void {
  library = chosen;
  window.networks = api;
}
