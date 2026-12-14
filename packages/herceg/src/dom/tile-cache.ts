// A mounted chart's street-map tiles as they load: which are asked for,
// which are loading (a few at a time), which are ready to draw, and which
// failed. One cache serves every panel of a chart, so tiles several panels
// show load once. What a frame shows is its demand; ready tiles it no
// longer shows stay, least recently shown first out, within the ceilings.
// Nothing here touches the page: the loader given does (dom/tile-layer.ts).

/** A tile a frame shows: its address, the template it fills, and what its image takes in memory. */
export interface WantedTile {
  readonly url: string;
  readonly template: string;
  /** Its decoded size, nominally: 4 bytes a pixel of its declared dimensions. */
  readonly bytes: number;
}

/**
 * Starts loading `url`, calling `done` once with its image, or with
 * nothing where it failed; returns what stops it (and its call).
 */
export type TileLoader<T> = (url: string, done: (image: T | undefined) => void) => () => void;

/** What the cache tells its owner, as it happens. */
export interface TileEvents {
  /** Check again when a load finishes: the view may have gone since the frame. */
  visible(): boolean;
  /** A tile is ready to draw. */
  ready(url: string): void;
  /** A tile failed. */
  failed(url: string, template: string): void;
  /**
   * No tile of `template` ever loaded, and every one its first view asked
   * for failed: it is asked for nothing more (`stopped`).
   */
  stopped(template: string): void;
}

/** How much the cache holds at most. */
export interface TileLimits {
  /** Images loading at once. */
  readonly loading: number;
  /** Images held, loading or ready. */
  readonly images: number;
  /** Their nominal bytes, loading or ready. */
  readonly bytes: number;
}

/** The design's ceilings: six requests at once, 128 images, 32 MiB of decoded pixels. */
export const TILE_LIMITS: TileLimits = { loading: 6, images: 128, bytes: 32 * 1024 * 1024 };

interface Entry<T> extends WantedTile {
  /** The template that asked for it last, whose fate it settles. */
  template: string;
  state: "queued" | "loading" | "ready" | "failed";
  image?: T | undefined;
  stop?: (() => void) | undefined;
  /** The demand it was last in (`#demands`), and its place there. */
  shown: number;
  order: number;
}

/** What the cache knows of a template: whether any tile of it loaded, and its first view's fate. */
interface TemplateState {
  loaded: boolean;
  /** The tiles its first view asked for, until they settle: each failed, or not yet. */
  first: Map<string, boolean> | undefined;
  stopped: boolean;
}

export class TileCache<T> {
  readonly #load: TileLoader<T>;
  readonly #events: TileEvents;
  readonly #limits: TileLimits;
  readonly #entries = new Map<string, Entry<T>>();
  readonly #templates = new Map<string, TemplateState>();
  /** Demands made so far: the current one's number. */
  #demands = 0;

  constructor(load: TileLoader<T>, events: TileEvents, limits: TileLimits = TILE_LIMITS) {
    this.#load = load;
    this.#events = events;
    this.#limits = limits;
  }

  /**
   * What a frame shows, nearest the middle first. Tiles no longer shown
   * stop loading, or wait no more; a failed one is forgotten, so it is
   * asked for again when shown again. Ready ones stay until room is needed.
   * Nothing new starts loading until `start`.
   */
  demand(wanted: readonly WantedTile[]): void {
    const shown = ++this.#demands;
    const urls = new Set(wanted.map(({ url }) => url));
    for (const [url, entry] of this.#entries) {
      if (urls.has(url) || entry.state === "ready") continue;
      entry.stop?.();
      this.#entries.delete(url);
      // A first view moved off before its tiles settled proves nothing of
      // its host, whatever of it failed: the next view is the first.
      const state = this.#templates.get(entry.template);
      if (entry.state !== "failed" && state?.first?.has(url)) state.first = undefined;
    }
    // A template's first view is the first that asks for its tiles, and
    // asks for all of them until they settle.
    for (const template of new Set(wanted.map((tile) => tile.template))) {
      let state = this.#templates.get(template);
      if (!state) {
        state = { loaded: false, first: undefined, stopped: false };
        this.#templates.set(template, state);
      }
      if (state.loaded || state.stopped || state.first) continue;
      state.first = new Map();
      for (const tile of wanted)
        if (tile.template === template) state.first.set(tile.url, this.failed(tile.url));
      this.#settle(template);
    }
    wanted.forEach((tile, order) => {
      const state = this.#templates.get(tile.template)!;
      let entry = this.#entries.get(tile.url);
      if (entry && entry.template !== tile.template) {
        // One address under two templates (light and dark alike) is the
        // one asking now's: its first view counts it, and the other's, left
        // before it settled, proves nothing.
        const was = this.#templates.get(entry.template);
        if (entry.state !== "failed" && was?.first?.has(tile.url)) was.first = undefined;
        if (entry.state === "ready") {
          state.loaded = true;
          state.first = undefined;
        }
        entry.template = tile.template;
      }
      if (!entry) {
        if (state.stopped) return;
        entry = { ...tile, state: "queued", shown, order };
        this.#entries.set(tile.url, entry);
      }
      entry.shown = shown;
      entry.order = order;
    });
  }

  /** Starts loading what the last demand asks for, in its order, as the limits allow. */
  start(): void {
    if (!this.#events.visible()) return;
    const queued = [...this.#entries.values()]
      .filter((entry) => entry.state === "queued")
      .sort((a, b) => a.order - b.order);
    for (const entry of queued) {
      if (this.#count("loading") >= this.#limits.loading) return;
      if (!this.#room(entry.bytes)) return;
      entry.state = "loading";
      entry.stop = this.#load(entry.url, (image) => this.#done(entry, image));
    }
  }

  /** The image of `url` where it is ready to draw. */
  image(url: string): T | undefined {
    return this.#entries.get(url)?.image;
  }

  /** Whether `url` failed (and is not to be asked for again while shown). */
  failed(url: string): boolean {
    return this.#entries.get(url)?.state === "failed";
  }

  /** Whether tiles of `template` are asked for no more (see `TileEvents.stopped`). */
  stopped(template: string): boolean {
    return !!this.#templates.get(template)?.stopped;
  }

  /** Whether any tile of `template` has loaded. */
  loaded(template: string): boolean {
    return !!this.#templates.get(template)?.loaded;
  }

  /** Lets go of every tile and what is known of every template: loads stop, and their calls are ignored. */
  clear(): void {
    for (const entry of this.#entries.values()) entry.stop?.();
    this.#entries.clear();
    this.#templates.clear();
  }

  #done(entry: Entry<T>, image: T | undefined): void {
    // A tile let go of since (or a call after it stopped) changes nothing.
    if (this.#entries.get(entry.url) !== entry || entry.state !== "loading") return;
    entry.stop = undefined;
    const state = this.#templates.get(entry.template)!;
    if (image === undefined) {
      entry.state = "failed";
      state.first?.set(entry.url, true);
      this.#events.failed(entry.url, entry.template);
      this.#settle(entry.template);
    } else {
      entry.state = "ready";
      entry.image = image;
      state.loaded = true;
      state.first = undefined;
      this.#events.ready(entry.url);
    }
    this.start();
  }

  /**
   * Stops asking for tiles of `template` where none ever loaded and every
   * tile its first view asked for failed.
   */
  #settle(template: string): void {
    const state = this.#templates.get(template);
    const first = state?.first;
    if (!state || state.loaded || !first || first.size === 0) return;
    for (const failed of first.values()) if (!failed) return;
    state.first = undefined;
    state.stopped = true;
    for (const [url, entry] of this.#entries)
      if (entry.template === template && entry.state !== "failed") {
        entry.stop?.();
        this.#entries.delete(url);
      }
    this.#events.stopped(template);
  }

  #count(state: Entry<T>["state"]): number {
    let count = 0;
    for (const entry of this.#entries.values()) if (entry.state === state) count++;
    return count;
  }

  /**
   * Whether an image of `bytes` fits beside those held (loading or ready),
   * letting go of ready ones the last demand did not show, least recently
   * shown first.
   */
  #room(bytes: number): boolean {
    const { images, bytes: most } = this.#limits;
    let held = 0;
    let count = 0;
    for (const entry of this.#entries.values())
      if (entry.state === "loading" || entry.state === "ready") {
        held += entry.bytes;
        count++;
      }
    if (count + 1 <= images && held + bytes <= most) return true;
    const unused = [...this.#entries.values()]
      .filter((entry) => entry.state === "ready" && entry.shown < this.#demands)
      .sort((a, b) => a.shown - b.shown);
    for (const entry of unused) {
      this.#entries.delete(entry.url);
      held -= entry.bytes;
      count--;
      if (count + 1 <= images && held + bytes <= most) return true;
    }
    return false;
  }
}
