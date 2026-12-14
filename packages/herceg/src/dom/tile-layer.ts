// The street map under a mounted chart's maps (`basemap`). Each frame it
// plans the tiles every map panel shows (geo/tiles.ts), within a budget for
// the whole chart; loads them as the page loads images, a few at a time
// (dom/tile-cache.ts), each through one HTML image, which Canvas draws and
// SVG `<image>` elements show from the browser's loaded images; places the
// credit the tiles' licence asks for below each plot; and tells once of
// each kind of failure, drawing the marks on the plot's own background
// where tiles do not come. The geo family loads this module (marks/geo.ts)
// the first time a mounted chart draws a map with a street map.

import type { TileSource } from "../geo/basemap.ts";
import { type PlacedTile, planTiles, type TilePlan } from "../geo/tiles.ts";
import type { Panel, Rect, Scene } from "../scene/scene.ts";
import type { TileKit, Underlay, UnderlayHost } from "../scene/underlay.ts";
import type { Theme } from "../theme.ts";
import { TILE_LIMITS, TileCache, type TileLimits, type WantedTile } from "./tile-cache.ts";

/** The most tiles drawn across the chart's panels: a large screen's worth. */
export const MOST_PLACED = 512;

const SVG = "http://www.w3.org/2000/svg";

/** What the layer keeps for one map panel. */
interface PanelTiles {
  /** Its tiles this frame; undefined where it shows none (the budget, or no room for its credit). */
  plan: TilePlan | undefined;
  /** Its tiles' rectangles: the plot, or the parts of it no inset covers. */
  cuts: readonly Rect[];
  /** Whether it shows that its tiles did not load. */
  failed: boolean;
  credit: HTMLDivElement;
  /** What the credit was last measured for, and its size then. */
  measured: { key: string; width: number; height: number } | undefined;
  /** What the credit says, as written last. */
  content: string | undefined;
  /** In SVG, its group and an `<image>` per placed tile, by its address and column. */
  group: SVGGElement | undefined;
  images: Map<string, SVGImageElement>;
}

/** A chart's street map under its maps (see `MapBase.underlay`). */
export class TileLayer implements Underlay {
  readonly #host: UnderlayHost;
  readonly #kit: TileKit;
  readonly #document: Document;
  readonly #cache: TileCache<HTMLImageElement>;
  readonly #limits: TileLimits;
  readonly #panels = new Map<string, PanelTiles>();
  /** The source drawn, and its settings as text: a source whose settings differ starts afresh. */
  #source: TileSource | undefined;
  #sourceKey = "";
  /** The kinds of failure told of since the source started (each once). */
  readonly #told = new Set<string>();
  #canvas = false;
  /** The screen's density watched for changes, and what stops watching it. */
  #ratio = 0;
  #unwatchRatio: (() => void) | undefined;
  readonly #unwatchFaces: () => void;
  /** Measurements of credits made before a face loaded are made again. */
  #faces = 0;
  /** Whether the description says the tiles did not load. */
  #noted: boolean | undefined;
  #starting = false;
  #resuming = false;
  #disposed = false;

  constructor(host: UnderlayHost, kit: TileKit, limits: TileLimits = TILE_LIMITS) {
    this.#host = host;
    this.#kit = kit;
    this.#document = host.root.ownerDocument;
    this.#limits = limits;
    this.#cache = new TileCache(
      (url, done) => this.#load(url, done),
      {
        visible: () => this.#visible(),
        ready: (url) => this.#ready(url),
        failed: (_, template) => {
          this.#tell(
            template === this.#source?.tiles ? "basemap.tiles" : "basemap.darkTiles",
            "load-failed",
            "street-map tiles could not be loaded; check the tile service, its CORS headers, and the page's img-src policy (the map's marks are drawn without them)",
          );
          // What panels show of the failure is drawn with the next frame.
          this.#host.invalidate();
        },
        stopped: () => this.#host.invalidate(),
      },
      limits,
    );
    this.#unwatchFaces = host.onFacesLoaded(() => this.#faces++);
    this.#document.addEventListener("visibilitychange", this.#visibility);
  }

  #visible(): boolean {
    return !this.#resuming && this.#document.visibilityState !== "hidden" && this.#host.visible();
  }

  #visibility = () => {
    if (this.#document.visibilityState !== "hidden") this.resume();
  };

  resume(): void {
    // A completion before the next frame must not restart the queue
    // of a view the page replaced while the chart was hidden.
    this.#resuming = true;
    this.#host.invalidate();
  }

  frame(scene: Scene, canvas: boolean): void {
    if (this.#disposed) return;
    this.#resuming = false;
    this.#canvas = canvas;
    this.#watchRatio(scene.pixelRatio);
    const maps = scene.panels.filter((panel) => panel.basemap);
    const source = maps[0]?.basemap?.source;
    const key = JSON.stringify(source ?? null);
    if (key !== this.#sourceKey) {
      // Other settings start afresh: tiles, failures known, and what was told.
      this.#cache.clear();
      this.#told.clear();
      for (const state of this.#panels.values()) {
        for (const image of state.images.values()) image.remove();
        state.images.clear();
        state.failed = false;
        state.measured = undefined;
      }
      this.#source = source;
      this.#sourceKey = key;
    }
    // Panels no longer drawn go.
    const keys = new Set(maps.map((panel) => panel.key));
    for (const [key, state] of this.#panels)
      if (!keys.has(key)) {
        state.credit.remove();
        state.group?.remove();
        this.#panels.delete(key);
      }
    // Tiles on a dark surface are the source's dark ones.
    const dark = this.#kit.isLightColor(this.#kit.surface(scene.theme)) === false;
    const reserved: Rect[] = [];
    const placing: Panel[] = [];
    for (const panel of maps) {
      const state = this.#state(panel);
      state.cuts = cutsOf(panel, this.#kit);
      if (panel.basemap!.credit && state.cuts.length) placing.push(panel);
      else {
        state.plan = undefined;
        state.credit.style.visibility = "hidden";
        if (state.cuts.length) this.#tellNoRoom();
      }
    }
    this.#plan(placing, scene.pixelRatio, dark);
    // What failed shows in the credit's place, and the description says it once.
    let failed = false;
    for (const panel of placing) {
      const state = this.#panels.get(panel.key)!;
      state.failed = this.#failedIn(state.plan);
      failed ||= state.failed;
      const { strip, size } = panel.basemap!.credit!;
      const { credit } = state;
      const measured = this.#measure(state, scene.theme, strip.width, size);
      // Check the HTML too: a page's fonts or link styles may need more
      // room. Never show tiles without the whole credit. A failure notice
      // that cannot fit must still let a different source recover.
      const fits = measured.height <= strip.height && measured.width <= Math.ceil(strip.width);
      credit.style.visibility = fits ? "" : "hidden";
      if (fits) {
        credit.style.left = `${strip.x}px`;
        credit.style.top = `${strip.y}px`;
        reserved.push(strip);
      } else if (!state.failed) {
        state.plan = undefined;
        this.#tellNoRoom();
      }
    }
    scene.reserved = reserved;
    if (failed !== this.#noted) {
      this.#noted = failed;
      this.#host.note(failed ? { basemap: this.#kit.DID_NOT_LOAD } : {});
    }
    for (const [key, state] of this.#panels) {
      if (canvas || !state.plan) {
        state.group?.remove();
        state.group = undefined;
        for (const image of state.images.values()) image.remove();
        state.images.clear();
        continue;
      }
      // The group goes in at once, which the SVG layer orders; images join it as tiles come in.
      if (!state.group) {
        state.group = this.#document.createElementNS(SVG, "g");
        state.group.setAttribute("pointer-events", "none");
        state.group.dataset.kind = "basemap";
        state.group.dataset.panel = key;
      }
      if (this.#visible()) this.#placeImages(state);
    }
    // Loads start after the frame: an export that draws a pending frame starts none.
    const wanted = new Map<string, WantedTile>();
    for (const panel of placing) {
      const plan = this.#panels.get(panel.key)!.plan;
      if (!plan) continue;
      const bytes = bytesOf(plan, this.#source!.tileSize);
      for (const tile of plan.tiles)
        if (!wanted.has(tile.url))
          wanted.set(tile.url, { url: tile.url, template: plan.template, bytes });
    }
    this.#cache.demand([...wanted.values()]);
    if (!this.#starting) {
      this.#starting = true;
      queueMicrotask(() => {
        this.#starting = false;
        if (!this.#disposed) this.#cache.start();
      });
    }
  }

  paint(context: CanvasRenderingContext2D, panel: Panel): void {
    const state = this.#panels.get(panel.key);
    const plan = state?.plan;
    if (!plan) return;
    context.save();
    context.beginPath();
    for (const { x, y, width, height } of state.cuts) {
      const left = Math.max(x, plan.west);
      const right = Math.min(x + width, plan.east);
      if (right > left) context.rect(left, y, right - left, height);
    }
    context.clip();
    for (const { url, rect } of plan.tiles) {
      const image = this.#cache.image(url);
      if (image) context.drawImage(image, rect.x, rect.y, rect.width, rect.height);
    }
    context.restore();
  }

  group(panel: Panel, clip: string): SVGGElement | undefined {
    const group = this.#panels.get(panel.key)?.group;
    const cut = `url(#${clip})`;
    if (group && group.getAttribute("clip-path") !== cut) group.setAttribute("clip-path", cut);
    return group;
  }

  dispose(): void {
    this.#disposed = true;
    this.#cache.clear();
    for (const state of this.#panels.values()) {
      state.credit.remove();
      state.group?.remove();
    }
    this.#panels.clear();
    this.#unwatchRatio?.();
    this.#unwatchFaces();
    this.#document.removeEventListener("visibilitychange", this.#visibility);
  }

  /** What the layer keeps for `panel`, made the first time. */
  #state(panel: Panel): PanelTiles {
    let state = this.#panels.get(panel.key);
    if (!state) {
      const credit = this.#document.createElement("div");
      state = {
        plan: undefined,
        cuts: [],
        failed: false,
        credit,
        measured: undefined,
        content: undefined,
        group: undefined,
        images: new Map(),
      };
      this.#panels.set(panel.key, state);
    }
    return state;
  }

  /**
   * The tiles of each of `panels`, within the chart's budget: where their
   * tiles come to more images, decoded bytes, or placements than it holds,
   * the panel whose tiles take the most steps down a level and all are
   * counted again; a panel that cannot step down shows none, which is told.
   */
  #plan(panels: readonly Panel[], pixelRatio: number, dark: boolean): void {
    const states = panels.map((panel) => this.#panels.get(panel.key)!);
    // Count placements and distinct images before placing either. A
    // column split by a change of central meridian shares its images.
    const { images, bytes } = this.#limits;
    const plans: (TilePlan | undefined)[] = panels.map((panel, i) =>
      planTiles(panel.basemap!, states[i]!.cuts, {
        pixelRatio,
        dark,
        limit: MOST_PLACED,
        imageLimit: images,
      }),
    );
    const tileSize = this.#source!.tileSize;
    for (;;) {
      // Tiles several panels show count once, as they load once.
      const held = new Map<string, number>();
      let placed = 0;
      for (const plan of plans) {
        if (!plan) continue;
        placed += plan.tiles.length;
        for (const { url } of plan.tiles) held.set(url, bytesOf(plan, tileSize));
      }
      let total = 0;
      for (const each of held.values()) total += each;
      if (held.size <= images && total <= bytes && placed <= MOST_PLACED) break;
      const costs = plans.map((plan) =>
        plan ? new Set(plan.tiles.map(({ url }) => url)).size * bytesOf(plan, tileSize) : 0,
      );
      const order = plans
        .map((_, i) => i)
        .filter((i) => plans[i]?.tiles.length)
        .sort((a, b) => costs[b]! - costs[a]! || a - b);
      const lower = order.find((i) => plans[i]!.z > panels[i]!.basemap!.source.minZoom);
      if (lower !== undefined) {
        plans[lower] = planTiles(panels[lower]!.basemap!, states[lower]!.cuts, {
          pixelRatio,
          dark,
          limit: MOST_PLACED,
          imageLimit: images,
          z: plans[lower]!.z - 1,
        });
        continue;
      }
      plans[order[0]!] = undefined;
      this.#tellBudget();
    }
    plans.forEach((plan, i) => {
      // A view too large for tiles even at the source's lowest level shows none.
      if (plan?.limited && plan.tiles.length === 0 && states[i]!.cuts.length > 0)
        this.#tellBudget();
      states[i]!.plan = plan && !plan.limited ? plan : undefined;
    });
  }

  #tellNoRoom(): void {
    this.#tell(
      "basemap.attribution",
      "layout-failed",
      "the map and its full credit do not fit together; make the chart larger",
    );
  }

  #tellBudget(): void {
    this.#tell(
      "basemap",
      "layout-failed",
      "a map's view needs more street-map tiles than a chart holds, even at the lowest level its source has; it shows none: zoom in, or lower minZoom",
    );
  }

  /** Whether a panel's tiles did not come: none drawn, and every one failed, or its source stopped. */
  #failedIn(plan: TilePlan | undefined): boolean {
    if (!plan || plan.tiles.length === 0) return false;
    const cache = this.#cache;
    if (plan.tiles.some(({ url }) => cache.image(url))) return false;
    return cache.stopped(plan.template) || plan.tiles.every(({ url }) => cache.failed(url));
  }

  /** The HTML credit's actual size in the strip the layout kept for it. */
  #measure(
    state: PanelTiles,
    theme: Theme,
    width: number,
    size: number,
  ): { width: number; height: number } {
    const source = this.#source!;
    const { text, url } = source.attribution;
    const [color, background] = creditColors(theme, this.#kit);
    const key = JSON.stringify([
      text,
      url,
      state.failed,
      width,
      theme.font,
      size,
      color,
      background,
      this.#faces,
    ]);
    const { credit } = state;
    if (state.measured?.key === key) return state.measured;
    if (!credit.isConnected) this.#host.root.append(credit);
    // Through the CSSOM, which a policy refusing style attributes allows.
    credit.style.cssText = `position:absolute;z-index:1;box-sizing:border-box;width:${width}px;padding:1px 4px;white-space:normal;font:${size}px/1.3 ${theme.font};color:${color};background:${background};overflow-wrap:anywhere;pointer-events:none;text-align:start`;
    // Its words are written again only where they change, so a link the
    // keyboard is on stays as the chart resizes or changes theme.
    const content = JSON.stringify([text, url, state.failed]);
    if (state.content !== content) {
      state.content = content;
      credit.replaceChildren(
        state.failed ? this.#kit.DID_NOT_LOAD : this.#creditContent(text, url),
      );
    }
    const measured = { key, width: credit.scrollWidth, height: credit.offsetHeight };
    state.measured = measured;
    return measured;
  }

  /** The credit's text, linked where it has an address the page can open. */
  #creditContent(text: string, url: string | undefined): Node | string {
    const address = url === undefined ? undefined : this.#resolve(url);
    if (!address) return text;
    // As every link herceg writes: a new tab, without the opener or the referrer.
    const link = this.#document.createElement("a");
    link.href = address;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = text;
    link.style.cssText = "color:inherit;text-decoration:underline;pointer-events:auto";
    // A press, a key, or the wheel on the link is the link's, not the map's.
    const own = (event: Event) => event.stopPropagation();
    for (const type of ["pointerdown", "click", "dblclick", "wheel", "keydown", "contextmenu"])
      link.addEventListener(type, own);
    return link;
  }

  /**
   * `address` (an http(s) address, or a path from the page's root) as the
   * browser reads it: a root path from the page's origin, not its base;
   * none where it is not http(s): a root path in a page without an http(s)
   * origin, or an address the browser refuses.
   */
  #resolve(address: string): string | undefined {
    try {
      // An absolute address needs no origin: a saved file's and a sandboxed
      // frame's are opaque ("null"), which no address resolves against.
      const resolved = address.startsWith("/")
        ? new URL(address, this.#document.defaultView?.origin)
        : new URL(address);
      return /^https?:$/.test(resolved.protocol) ? resolved.href : undefined;
    } catch {
      return undefined;
    }
  }

  /** Shows in SVG the tiles of a panel that are ready, and no others. */
  #placeImages(state: PanelTiles): void {
    const placed = new Set<string>();
    for (const tile of state.plan!.tiles) {
      const image = this.#cache.image(tile.url);
      if (image) placed.add(this.#placeImage(state, tile, image));
    }
    for (const [at, node] of state.images)
      if (!placed.has(at)) {
        node.remove();
        state.images.delete(at);
      }
  }

  /** Shows `tile` in SVG, with its loaded `image`: its node's key. */
  #placeImage(state: PanelTiles, tile: PlacedTile, image: HTMLImageElement): string {
    const at = `${tile.url} ${tile.column}`;
    let node = state.images.get(at);
    if (!node) {
      const { crossOrigin, referrerPolicy } = this.#source!;
      node = this.#document.createElementNS(SVG, "image");
      node.setAttribute("preserveAspectRatio", "none");
      // As the image was loaded, so that the browser shows the one it has.
      if (crossOrigin !== null) node.setAttribute("crossorigin", crossOrigin);
      if (referrerPolicy) node.setAttribute("referrerpolicy", referrerPolicy);
      node.setAttribute("href", image.src);
      state.images.set(at, node);
      state.group!.append(node);
    }
    const { x, y, width, height } = tile.rect;
    // A custom central meridian may cut through an XYZ column. Show
    // complementary parts at opposite edges, keeping the plot's group clip.
    const { west, east } = state.plan!;
    node.style.clipPath =
      x < west || x + width > east
        ? `inset(0 ${Math.max(0, x + width - east)}px 0 ${Math.max(0, west - x)}px) fill-box`
        : "";
    node.setAttribute("x", String(x));
    node.setAttribute("y", String(y));
    node.setAttribute("width", String(width));
    node.setAttribute("height", String(height));
    return at;
  }

  /** A tile came in: drawn where the last frame placed it. */
  #ready(url: string): void {
    // Even an SVG image of a decoded tile can start a browser request.
    if (!this.#visible()) return;
    if (this.#canvas) {
      this.#host.repaint();
      return;
    }
    const image = this.#cache.image(url);
    for (const state of this.#panels.values()) {
      if (!state.plan || !state.group || !image) continue;
      for (const tile of state.plan.tiles)
        if (tile.url === url) this.#placeImage(state, tile, image);
    }
  }

  /**
   * Loads a tile through an image of the chart's page, with the source's
   * CORS and referrer settings, as the page's policy allows images; an
   * address the browser does not read as http(s) is not asked for.
   */
  #load(url: string, done: (image: HTMLImageElement | undefined) => void): () => void {
    const address = this.#resolve(url);
    const image = this.#document.createElement("img");
    let live = true;
    if (!address) {
      queueMicrotask(() => live && done(undefined));
      return () => {
        live = false;
      };
    }
    const { crossOrigin, referrerPolicy } = this.#source!;
    if (crossOrigin !== null) image.crossOrigin = crossOrigin;
    if (referrerPolicy) image.referrerPolicy = referrerPolicy;
    image.src = address;
    // Decoded before it is drawn, so that drawing it takes no decoding.
    image.decode().then(
      () => live && done(image),
      () => live && done(undefined),
    );
    return () => {
      live = false;
      image.removeAttribute("src");
    };
  }

  /** Tells of a failure of `kind` (its path) once while the source stays the same. */
  #tell(path: string, code: "load-failed" | "layout-failed", problem: string): void {
    if (this.#told.has(path)) return;
    this.#told.add(path);
    this.#host.report(
      new this.#kit.ChartError({
        code,
        phase: code === "load-failed" ? "load" : "layout",
        path,
        message: `chart ${path}: ${problem}`,
      }),
    );
  }

  /** Watches the screen's density, which tiles are chosen for: a change draws the chart again. */
  #watchRatio(ratio: number): void {
    if (ratio === this.#ratio) return;
    this.#ratio = ratio;
    this.#unwatchRatio?.();
    const media = this.#document.defaultView?.matchMedia?.(`(resolution: ${ratio}dppx)`);
    const changed = () => this.#host.invalidate();
    media?.addEventListener("change", changed);
    this.#unwatchRatio = () => media?.removeEventListener("change", changed);
  }
}

/** A panel's rectangles tiles are drawn in: what it cuts its marks to, within its plot. */
function cutsOf(panel: Panel, { plotCuts }: TileKit): Rect[] {
  const { plot } = panel;
  return plotCuts(panel).flatMap(({ x, y, width, height }) => {
    const left = Math.max(x, plot.x);
    const top = Math.max(y, plot.y);
    const right = Math.min(x + width, plot.x + plot.width);
    const bottom = Math.min(y + height, plot.y + plot.height);
    return right > left && bottom > top
      ? [{ x: left, y: top, width: right - left, height: bottom - top }]
      : [];
  });
}

/** The nominal decoded bytes of a tile of `plan`: 4 a pixel, at its density. */
function bytesOf(plan: TilePlan, tileSize: number): number {
  return 4 * (tileSize * (plan.density ? 2 : 1)) ** 2;
}

/**
 * The credit's text and backing colors: the theme's text on the chart's
 * surface, made opaque; black on white, or white on black, where those
 * contrast less than 4.5:1 or cannot be read.
 */
function creditColors(
  theme: Theme,
  { colorChannels, isLightColor, luminance, surface }: TileKit,
): [string, string] {
  const text = colorChannels(theme.text);
  const back = colorChannels(surface(theme));
  const light = isLightColor(theme.text) === true;
  const plain: [string, string] = light ? ["#ffffff", "#000000"] : ["#000000", "#ffffff"];
  if (!text || !back || text[3] < 1) return plain;
  // A translucent surface is seen over the page, light or dark as the text is not.
  const under = light ? 0 : 255;
  const opaque = [0, 1, 2].map((i) => back[i]! * back[3] + under * (1 - back[3])) as [
    number,
    number,
    number,
  ];
  const [a, b] = [luminance([text[0], text[1], text[2]]), luminance(opaque)];
  const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return contrast >= 4.5 ? [theme.text, `rgb(${opaque.map(Math.round).join(", ")})`] : plain;
}
