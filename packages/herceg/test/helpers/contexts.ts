// Pages that give canvases no 2D context, as browsers do where a page has
// too many of them.

type Canvas = HTMLCanvasElement | OffscreenCanvas;

/** The canvases charts on the page paint on, apart from those they measure and encode with. */
export const onPage = (canvas: Canvas) => "isConnected" in canvas && canvas.isConnected;

/** Refuses 2D contexts to the canvases `which` picks; returns what gives them again. */
export function refuseContexts(which: (canvas: Canvas) => boolean = onPage): () => void {
  const prototypes = [HTMLCanvasElement.prototype, OffscreenCanvas.prototype];
  const restore = prototypes.map((prototype) => {
    const given = prototype.getContext as (...args: unknown[]) => unknown;
    prototype.getContext = function (this: Canvas, ...args: unknown[]) {
      return args[0] === "2d" && which(this) ? null : given.apply(this, args);
    } as never;
    return () => {
      prototype.getContext = given as never;
    };
  });
  return () => {
    for (const give of restore) give();
  };
}
