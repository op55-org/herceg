// One animation-frame loop for every chart on the page. Updates requested
// during a frame (data appends, resizes, pointer moves) are coalesced into a
// single render per chart on the next frame, and charts outside the viewport
// wait until they scroll into view. Each frame reads input first, every
// chart's before any listener hears it, then reports it, then draws: what
// listeners of the input change draws in the input's frame.

export interface Scheduled {
  /**
   * Reads input against the frame on screen, before any chart draws or
   * reports it: what reports it, called once every chart due has read.
   * Charts its listeners change draw in the same frame.
   */
  read?(): (() => void) | undefined;
  /** Renders pending changes. Called at most once per frame. */
  flush(): void;
  /** False while the chart is outside the viewport. */
  readonly visible: boolean;
  /**
   * True until the chart has drawn: its first frame's one-time work
   * (measuring, compiling) is left out of the frame's time.
   */
  readonly cold?: boolean;
}

const pending = new Set<Scheduled>();
let frame = 0;
let frames = 0;
let lastFrame = 0;
/** When the last frame ended. */
let ended = 0;
/**
 * When the running frame began: every chart in it sees the gap before it,
 * however long the charts drawn before it took.
 */
let runningSince: number | undefined;
/**
 * Milliseconds without a frame after which the last frame's time no longer
 * judges a change: about two frames at 60 Hz, four at 120 Hz.
 */
const IDLE = 34;
/** Milliseconds of one-off work `leaveOut` was told of since the running frame began. */
let left = 0;
/** What the last frame left out of its time. */
let spared = 0;

function run() {
  frames++;
  // A frame after one that left work out counts all of its own. What came
  // between frames was in neither.
  const leaving = !spared;
  left = 0;
  // Input: every chart reads before any listener hears of it, and charts
  // listeners change join the frame (see `Scheduled.read`): until the
  // frame draws, `schedule` asks for no other.
  let took = performance.now();
  runningSince = took;
  const reports = [...pending].map((item) => item.visible && attempt(() => item.read?.()));
  for (const tell of reports) if (tell) attempt(tell);
  // Before a print this runs outside the frame asked for, which has nothing left to do.
  cancelAnimationFrame(frame);
  frame = 0;
  took = performance.now() - took;
  const due = [...pending];
  pending.clear();
  for (const item of due) {
    // Invisible charts stay dirty and render when they become visible.
    if (!item.visible) continue;
    const { cold } = item;
    const kept = left;
    const started = performance.now();
    attempt(() => item.flush());
    // A first frame is left out whole, with what it left out.
    if (cold) left = kept;
    else took += performance.now() - started;
  }
  spared = leaving ? left : 0;
  lastFrame = took - spared;
  ended = performance.now();
  runningSince = undefined;
}

/** What `work` returns, or undefined if it throws: one failing chart must not stop the others. */
function attempt<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch (error) {
    report(error);
  }
}

/** How many frames have run: work asked for between two frames shares the count. */
export function frameCount(): number {
  return frames;
}

/**
 * How long every chart's input and rendering took in the last frame, in
 * milliseconds, first frames and the one-off work of transitions starting
 * left out (see `leaveOut`); 0 once the page has drawn nothing for `IDLE`
 * milliseconds, as a past frame no longer predicts the cost of a change.
 */
export function lastFrameTime(): number {
  return (runningSince ?? performance.now()) - ended > IDLE ? 0 : lastFrame;
}

/**
 * Leaves `ms` of a transition's one-off work (building or planning where it
 * goes) out of the running frame's time, which transitions after it judge
 * by their own frames. Work outside a frame is not in its time, and in a
 * frame after one that left work out it counts: a page building every
 * frame is judged by its builds.
 */
export function leaveOut(ms: number): void {
  left += ms;
}

/** Reports an error without stopping the code that ran into it. */
export function report(error: unknown): void {
  if (typeof reportError === "function") reportError(error);
  else console.error(error);
}

export function schedule(item: Scheduled): void {
  pending.add(item);
  if (frame === 0) frame = requestAnimationFrame(run);
}

export function unschedule(item: Scheduled): void {
  pending.delete(item);
}

/** Told whether its element is in view, or as `print` says, taken to be as the page prints. */
type VisibilityListener = (visible: boolean, print?: boolean) => void;
let observer: IntersectionObserver | undefined;
const listeners = new Map<Element, VisibilityListener>();

/**
 * The observer's callback, made outside `observeVisibility`: made in it, it
 * would keep the first element and listener observed alive with the page.
 */
function intersected(entries: IntersectionObserverEntry[]) {
  for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
}

/**
 * Draws what charts out of view hold back, and ends what plays, as the page
 * prints them all as they are drawn; each is then observed anew. Only those
 * of the window printing: browsers tell each frame of a page they print.
 */
function beforePrint({ currentTarget }: Event): void {
  const printed = () =>
    [...listeners].filter(([element]) => element.ownerDocument.defaultView === currentTarget);
  const tell = (visible: boolean) => {
    for (const [, listener] of printed()) listener(visible, visible);
  };
  tell(true);
  run();
  // A chart leaving the viewport ends its transitions, which that frame may have started.
  tell(false);
  tell(true);
  run();
  for (const [element] of printed()) {
    observer!.unobserve(element);
    observer!.observe(element);
  }
}

/** Reports when `element` enters or leaves the viewport. Returns a stop function. */
export function observeVisibility(element: Element, listener: VisibilityListener): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {};
  observer ??= new IntersectionObserver(intersected);
  // Of the element's own window, which may be a frame of the page; adding it again does nothing.
  element.ownerDocument.defaultView?.addEventListener("beforeprint", beforePrint);
  listeners.set(element, listener);
  observer.observe(element);
  return () => {
    listeners.delete(element);
    observer?.unobserve(element);
  };
}
