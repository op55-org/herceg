// The room an element gives the chart or grid in it.

/** The room a container gives, and the sizes this was found at: its content box's, and the height of the root in it. */
export interface Room {
  readonly width: number;
  readonly height: number;
  readonly found: string;
}

/**
 * The size of `container`'s content box in whole CSS pixels, for `root`, a
 * chart or grid in it, to fill; no height where the container has none of
 * its own. With other content in it (or before, after, or around `root`),
 * such a container is always taller than `root`, which would grow with it
 * without end. `last` is the room it gave before.
 */
export function roomIn(container: HTMLElement, root: HTMLElement, last?: Room): Room {
  const style = getComputedStyle(container);
  // As laid out, unscaled and unrounded; where it has no box, only lengths given in pixels.
  const px = (length: string) => (length.endsWith("px") ? Number.parseFloat(length) : 0);
  const edged = style.boxSizing === "border-box";
  const inner = (size: string, padding: number, border: number, outer: number, client: number) => {
    // What a scroll bar takes: more than the page's rounding of the others.
    const bar = outer - client - border;
    return Math.max(0, Math.round(px(size) - (edged ? padding + border + (bar > 2 ? bar : 0) : 0)));
  };
  const width = inner(
    style.width,
    px(style.paddingLeft) + px(style.paddingRight),
    px(style.borderLeftWidth) + px(style.borderRightWidth),
    container.offsetWidth,
    container.clientWidth,
  );
  // Read anew each time: `style` is live.
  const contentHeight = () =>
    inner(
      style.height,
      px(style.paddingTop) + px(style.paddingBottom),
      px(style.borderTopWidth) + px(style.borderBottomWidth),
      container.offsetHeight,
      container.clientHeight,
    );
  const height = contentHeight();
  const own = root.offsetHeight;
  const found = `${width} ${height} ${own}`;
  if (last?.found === found) return last;
  // A height that is the root's is stable. One before the root has its own
  // is the container's where nothing else is in it.
  const { style: rooted } = root;
  const alone = () =>
    !rooted.height &&
    [...container.childNodes].every((node) => node === root || node.nodeValue?.trim() === "");
  if (!height || height === own || alone()) return { width, height, found };
  // Else whether the root at that height makes the container taller tells.
  const kept = rooted.height;
  rooted.height = `${height}px`;
  const taller = contentHeight() > height;
  rooted.height = kept;
  return { width, height: taller ? 0 : height, found };
}
