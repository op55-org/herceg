// How many separate lines a chart strokes in given colors: what a missing
// value should break, counted from the paths a library hands the browser
// (canvas calls, or SVG path data), since a gap narrower than a pixel shows
// in no screenshot. Patching the canvas costs, so it runs apart from
// anything timed.

/** What a path holds: its lines (subpaths with a segment), whether the last can go on, and its rectangles. */
interface Traced {
  lines: number;
  open: boolean;
  rects: number;
}

const hexOf = (color: string) => {
  const context = new OffscreenCanvas(1, 1).getContext("2d")!;
  context.fillStyle = color;
  return context.fillStyle;
};

/** Runs `draw`, and counts the lines it strokes in `colors` on canvases, and those in SVG under `root` after it. */
export async function linesStroked(
  root: Element,
  colors: readonly string[],
  draw: () => Promise<unknown>,
): Promise<number> {
  const wanted = new Set(colors.map(hexOf));
  const traces = new WeakMap<object, Traced>();
  const of = (path: object) => {
    let traced = traces.get(path);
    if (!traced) {
      traced = { lines: 0, open: false, rects: 0 };
      traces.set(path, traced);
    }
    return traced;
  };
  /** Pieces the clip in force cuts lines into (uPlot clips its gaps out), per context, a stack as `save` keeps it. */
  const clips = new WeakMap<object, number[]>();
  const clipsOf = (context: object) => {
    let stack = clips.get(context);
    if (!stack) {
      stack = [1];
      clips.set(context, stack);
    }
    return stack;
  };
  let count = 0;
  /** The last two points traced: a path begun at one goes on with the line, cut only for its length. */
  let trail = ["", ""];
  const restore: (() => void)[] = [];
  /** Has `prototype[name]` tell `note` of each call before making it. */
  const watch = (
    prototype: object,
    name: string,
    note: (target: object, args: unknown[]) => void,
  ) => {
    const methods = prototype as Record<string, (...args: unknown[]) => unknown>;
    const original = methods[name]!;
    methods[name] = function (this: object, ...args) {
      note(this, args);
      return original.apply(this, args);
    };
    restore.push(() => {
      methods[name] = original;
    });
  };
  const contexts = [
    CanvasRenderingContext2D.prototype,
    OffscreenCanvasRenderingContext2D.prototype,
  ];
  for (const prototype of [...contexts, Path2D.prototype]) {
    watch(prototype, "moveTo", (path, point) => {
      of(path).open = trail.includes(String(point));
    });
    watch(prototype, "lineTo", (path, point) => {
      const traced = of(path);
      if (!traced.open) traced.lines++;
      traced.open = true;
      trail = [trail[1]!, String(point)];
    });
    watch(prototype, "rect", (path) => {
      of(path).rects++;
    });
  }
  watch(Path2D.prototype, "addPath", (path, [added]) => {
    of(path).lines += of(added as object).lines;
  });
  for (const prototype of contexts) {
    watch(prototype, "beginPath", (context) => {
      traces.delete(context);
    });
    watch(prototype, "save", (context) => {
      const stack = clipsOf(context);
      stack.push(stack.at(-1)!);
    });
    watch(prototype, "restore", (context) => {
      const stack = clipsOf(context);
      if (stack.length > 1) stack.pop();
    });
    watch(prototype, "clip", (context, [path]) => {
      const stack = clipsOf(context);
      stack[stack.length - 1] = Math.max(
        stack.at(-1)!,
        of(path instanceof Path2D ? path : context).rects,
      );
    });
    watch(prototype, "stroke", (context, [path]) => {
      if (!wanted.has(String((context as CanvasRenderingContext2D).strokeStyle))) return;
      const { lines } = of(path instanceof Path2D ? path : context);
      count += lines > 0 ? Math.max(lines, clipsOf(context).at(-1)!) : 0;
    });
  }
  try {
    await draw();
  } finally {
    for (const undo of restore) undo();
  }
  for (const path of root.querySelectorAll("path")) {
    if (!wanted.has(hexOf(getComputedStyle(path).stroke))) continue;
    // A subpath of one point draws nothing.
    for (const line of (path.getAttribute("d") ?? "").split(/(?=[Mm])/))
      if (/[LlHhVvCc]|^[Mm]\s*(?:[-\d.e]+[\s,]*){3,}/.test(line)) count++;
  }
  return count;
}
