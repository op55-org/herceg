// The mounted map's lazy underlay. Keeping the load and its lifetime here
// lets ordinary charts hand off a frame without carrying a loading race.

import type { Panel, Scene } from "../scene/scene.ts";
import type { MountedUnderlay, Underlay, UnderlayHost, UnderlayModule } from "../scene/underlay.ts";

export class LazyUnderlay implements MountedUnderlay {
  readonly #host: UnderlayHost;
  readonly #load: () => Promise<UnderlayModule>;
  #layer: Underlay | undefined;
  #wanted = false;
  #asked = 0;
  #disposed = false;

  constructor(host: UnderlayHost, load: () => Promise<UnderlayModule>) {
    this.#host = host;
    this.#load = load;
  }

  update(scene: Scene): void {
    if (this.#disposed) return;
    const wanted = scene.panels.some((panel) => panel.basemap);
    if (wanted !== this.#wanted) {
      this.#wanted = wanted;
      this.#layer?.dispose();
      this.#layer = undefined;
      this.#host.note({});
      const asked = ++this.#asked;
      if (wanted)
        this.#load().then(
          ({ underlay }) => {
            if (asked !== this.#asked || this.#disposed) return;
            this.#layer = underlay(this.#host);
            this.#host.invalidate();
          },
          (error) => {
            if (asked === this.#asked && !this.#disposed) this.#host.report(error);
          },
        );
    }
  }

  resume(): void {
    this.#layer?.resume();
  }

  frame(scene: Scene, canvas: boolean): void {
    this.#layer?.frame(scene, canvas);
  }

  paint(context: CanvasRenderingContext2D, panel: Panel): void {
    this.#layer?.paint(context, panel);
  }

  group(panel: Panel, clip: string): SVGGElement | undefined {
    return this.#layer?.group(panel, clip);
  }

  dispose(): void {
    this.#disposed = true;
    this.#asked++;
    this.#layer?.dispose();
    this.#layer = undefined;
  }
}
