import type { Drawing, NetworkGeometry } from "../scene/scene.ts";

/**
 * A large network: drawn by the GPU painter where it can, else as the
 * Canvas path draws it, its geometry painted in order as the renderer
 * paints geometry, each from the state before it. Scenes for SVG never
 * contain it (they are built without clouds); `svg` writes what it places.
 */
export const networkDrawing: Drawing<NetworkGeometry> = {
  size: (mark) => mark.count,
  svg: (mark, context) =>
    mark
      .placed()
      .map((g) => g.draw.svg(g, context))
      .join(""),
  canvas(context, mark, options) {
    const { painter, owner } = options.clouds;
    const { plot, pixelRatio } = options;
    if (painter?.paintNetwork(context, mark, plot, pixelRatio, owner ?? context.canvas)) return;
    // Placed geometry is points', segments', and shapes', which all paint on a canvas.
    for (const g of mark.placed()) {
      const paint = g.draw.canvas;
      if (!paint) continue;
      context.save();
      paint(context, g, options);
      context.restore();
    }
  },
};
