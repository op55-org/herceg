/** Probe the browser directly: a Herceg painter failure must still fail the tests. */
export function hasWebGL2(): boolean {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = document.createElement("canvas").getContext("webgl2", { antialias: false });
  } catch {
    // Some browsers throw instead of returning null when context creation fails.
  }
  if (!gl) {
    console.warn("no WebGL2 in this browser");
    return false;
  }
  // Do not leave the probe counting toward the browser's context limit.
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return true;
}

/**
 * Counts each canvas's 2D strokes until `stop`: a network drawn on the CPU
 * strokes its links and node rings.
 */
export function watchStrokes() {
  const counts = new Map<HTMLCanvasElement, number>();
  const stroke = CanvasRenderingContext2D.prototype.stroke;
  CanvasRenderingContext2D.prototype.stroke = function (...args: [] | [Path2D]) {
    counts.set(this.canvas, (counts.get(this.canvas) ?? 0) + 1);
    Reflect.apply(stroke, this, args);
  };
  return {
    on: (canvas: HTMLCanvasElement) => counts.get(canvas) ?? 0,
    stop: () => (CanvasRenderingContext2D.prototype.stroke = stroke),
  };
}
