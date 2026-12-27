// How a remote pivot scrolls across its keys (remote-pivot.ts). Each block
// of keys is another statement over the whole question at the source, so
// blocks that come into view sideways are asked for once the scrolling has
// come to rest, however slow it is; moves of the focus, and columns that
// change under the view, do not wait.

/** Where the view is, as requests are planned. */
export interface AcrossPlace {
  readonly left: number;
  readonly top: number;
  /** The layout of the columns: another object as they change. */
  readonly layout: object;
  /** The focused cell, or null. */
  readonly focus: string | null;
}

/** Follows the view across, and calls `rested` once a scroll sideways has come to rest for `delay` ms. */
export class AcrossScroll {
  readonly #delay: number;
  readonly #rested: () => void;
  #seen: AcrossPlace | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #direction = 0;

  constructor(delay: number, rested: () => void) {
    this.#delay = delay;
    this.#rested = rested;
  }

  /** Whether the view is still scrolling sideways. */
  get moving(): boolean {
    return this.#timer !== null;
  }

  /** Which way the last scroll went across: 1 to the right, -1 to the left, 0 where it went up or down. */
  get direction(): number {
    return this.#direction;
  }

  /** Takes in where the view is now. */
  follow(place: AcrossPlace): void {
    const seen = this.#seen;
    this.#seen = place;
    if (!seen) return;
    const laidOut = seen.layout === place.layout;
    const scrolled = laidOut && place.left !== seen.left;
    if (scrolled) this.#direction = Math.sign(place.left - seen.left);
    else if (place.top !== seen.top) this.#direction = 0;
    const focused = place.focus !== seen.focus;
    if (!laidOut || focused || scrolled) this.#stop();
    if (scrolled && !focused && this.#delay > 0)
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.#rested();
      }, this.#delay);
  }

  /** Forgets where the view was: a new query is asked for at once. */
  reset(): void {
    this.#stop();
    this.#seen = null;
    this.#direction = 0;
  }

  #stop() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }
}
