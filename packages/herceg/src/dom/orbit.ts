// Turning 3D charts: dragging orbits the camera, the wheel magnifies it,
// Shift with the arrow keys turns it and plus and minus zoom, double-click
// goes back to the configured camera, and buttons do all of it for people
// who cannot drag. A chart loads this module the first time it draws a 3D
// mark (see controls.ts), so other charts never download it; it listens on
// the chart's root itself, its keys ahead of the chart's own.

import type { ChangeCause } from "../model/model.ts";
import type { Scene } from "../scene/scene.ts";
import type { CameraSpec } from "../spec/spec.ts";
import { type Camera, MAX_ZOOM, MIN_ZOOM } from "../three/camera.ts";
import {
  type Controls as ChartControls,
  type ControlsHost,
  DRAG_THRESHOLD,
  listens,
  wheelPixels,
} from "./controls.ts";
import { RESET_GLYPH, Toolbar, toolbars } from "./toolbar.ts";

/** Degrees the camera turns per pixel dragged. */
const DRAGGED = 0.4;
/** Degrees per key press or button click. */
const STEP = 15;
/** Magnification per key press or button click. */
const ZOOM = 1.25;

/** The buttons, each a change of the camera from the current one; null resets it. */
const BUTTONS: readonly (readonly [
  key: "turnLeft" | "turnRight" | "tiltUp" | "tiltDown" | "zoomIn" | "zoomOut" | "resetView",
  english: string,
  glyph: string,
  act: (camera: Camera) => CameraSpec | null,
])[] = [
  ["turnLeft", "Turn left", "M10 4 5 8l5 4", (c) => ({ azimuth: c.azimuth - STEP })],
  ["turnRight", "Turn right", "M6 4l5 4-5 4", (c) => ({ azimuth: c.azimuth + STEP })],
  ["tiltUp", "Tilt up", "M4 10l4-5 4 5", (c) => ({ elevation: tilt(c, STEP) })],
  ["tiltDown", "Tilt down", "M4 6l4 5 4-5", (c) => ({ elevation: tilt(c, -STEP) })],
  ["zoomIn", "Zoom in", "M8 4v8M4 8h8", (c) => ({ zoom: magnify(c, ZOOM) })],
  ["zoomOut", "Zoom out", "M4 8h8", (c) => ({ zoom: magnify(c, 1 / ZOOM) })],
  ["resetView", "Reset view", RESET_GLYPH, () => null],
];

/** An elevation `by` degrees higher, within its range. */
function tilt(camera: Camera, by: number): number {
  return Math.min(90, Math.max(-90, camera.elevation + by));
}

/** A zoom `by` times the camera's, within its range. */
function magnify(camera: Camera, by: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom * by));
}

export class Controls implements ChartControls {
  readonly #root: HTMLElement;
  readonly #host: ControlsHost;
  readonly #toolbars = new Map<string, Toolbar>();
  readonly #stop: (() => void)[] = [];
  /** A press that may become a drag: its pointer, where it started, and the camera then. */
  #press: {
    pointer: number;
    x: number;
    y: number;
    from: Camera;
    panel: string;
    moved: boolean;
  } | null = null;

  constructor(host: ControlsHost) {
    const root = host.chart.root;
    this.#root = root;
    this.#host = host;
    this.#listen();
  }

  /** Whether a drag is turning the chart, which shows no tooltip meanwhile. */
  get busy(): boolean {
    return this.#press?.moved ?? false;
  }

  endDrag(): void {
    this.#press = null;
  }

  /** Follows the chart's options: whether dragging turns a panel's camera, and the wheel zooms it. */
  update(): void {
    const press = this.#press;
    if (!press) return;
    const rotates = this.#host.model.interactionOf(press.panel)?.rotate !== false;
    if (!rotates || !this.#panels().some(({ key }) => key === press.panel)) this.#press = null;
  }

  #panels() {
    return this.#host.model.items?.panels.filter((panel) => panel.camera) ?? [];
  }

  #at(event: MouseEvent): string | undefined {
    if (!this.#host.onPlot(event.target)) return undefined;
    const rect = this.#root.getBoundingClientRect();
    const x = ((event.clientX - rect.left) * this.#host.model.width) / rect.width;
    const y = ((event.clientY - rect.top) * this.#host.model.height) / rect.height;
    const { model } = this.#host;
    const panels = this.#panels();
    return (model.items?.alone ? panels[0] : model.panelAt(panels, x, y))?.key;
  }

  /**
   * The toolbar for state `state`, made the first time to turn panel `key`:
   * apart from where that is drawn, as its buttons outlive the panel, which
   * holds the chart's data and options, and Firefox would keep it for them.
   */
  #toolbar(state: string, key: string): Toolbar {
    const { model } = this.#host;
    let toolbar = this.#toolbars.get(state);
    if (toolbar) return toolbar;
    toolbar = new Toolbar(
      this.#root,
      () => model.say,
      () => {
        const name = model.say("view", "View");
        const panel = this.#panels().find((panel) => panel.key === key);
        return state === "" ? name : `${name}, ${panel?.label || key}`;
      },
      BUTTONS.map(([message, english, glyph, act]) => ({
        label: () => model.say(message, english),
        glyph,
        act: (cause) => {
          if (!this.#panels().some((panel) => panel.key === key)) return;
          const camera = this.#host.chart.getCamera({ panel: key });
          if (camera) this.#turn(act(camera), true, key, cause);
        },
      })),
    );
    this.#toolbars.set(state, toolbar);
    return toolbar;
  }

  draw(scene: Scene): void {
    const panels = this.#panels();
    if (this.#press && !panels.some(({ key }) => key === this.#press!.panel)) this.#press = null;
    for (const [state, toolbar] of this.#toolbars)
      if (!panels.some((panel) => panel.state === state)) {
        toolbar.dispose();
        this.#toolbars.delete(state);
      }
    for (const panel of panels) {
      const toolbar = this.#toolbar(panel.state, panel.key);
      toolbar.shown = toolbars(this.#host);
      toolbar.place(scene, panel);
      toolbar.style(scene.theme);
    }
  }

  /** Stops listening and removes the buttons, for a chart no longer 3D or destroyed. */
  dispose(): void {
    for (const stop of this.#stop.splice(0)) stop();
    for (const toolbar of this.#toolbars.values()) toolbar.dispose();
    this.#toolbars.clear();
    this.#press = null;
  }

  /** Moves the camera (null: back to the configured one); `announce` reads the new view aloud. */
  #turn(
    camera: CameraSpec | null,
    announce: boolean,
    panel: string,
    cause: ChangeCause = "pointer",
  ): void {
    const chart = this.#host.chart;
    const before = chart.getCamera({ panel });
    const items = this.#host.model.items;
    if (items) items.by(cause, () => chart.setCamera(camera, { panel }));
    else chart.setCamera(camera, { panel });
    const after = chart.getCamera({ panel });
    if (announce && after && JSON.stringify(after) !== JSON.stringify(before))
      this.#host.announce(
        `${panel ? `${this.#panels().find((p) => p.key === panel)?.label || panel}. ` : ""}${this.#describe(after)}`,
      );
  }

  /** A sentence saying where `camera` looks from, for the live region. */
  #describe(camera: Camera): string {
    return this.#host.model.say(
      "camera",
      "Seen from azimuth {azimuth}°, elevation {elevation}°, zoom {zoom}.",
      {
        azimuth: Math.round(camera.azimuth),
        elevation: Math.round(camera.elevation),
        zoom: Math.round(camera.zoom * 100) / 100,
      },
    );
  }

  #listen(): void {
    const root = this.#root;
    const on = listens(root, this.#stop);
    on("pointerdown", (event) => {
      const panel = this.#at(event);
      const from = panel === undefined ? undefined : this.#host.chart.getCamera({ panel });
      // A second finger neither turns nor takes over the first one's drag.
      if (this.#press || !from) return;
      const action = this.#host
        .bindings(panel)
        .match("drag", event, ({ type }) => type === "orbit" || type === "pageScroll")?.action;
      if (action?.type !== "orbit" || this.#host.model.items?.pinching) return;
      event.preventDefault();
      root.focus({ preventScroll: true });
      this.#press = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        from,
        panel: panel!,
        moved: false,
      };
      root.setPointerCapture?.(event.pointerId);
    });
    on("pointermove", (event) => {
      const press = this.#press;
      if (!press || event.pointerId !== press.pointer) return;
      const dx = event.clientX - press.x;
      const dy = event.clientY - press.y;
      press.moved ||= Math.hypot(dx, dy) >= DRAG_THRESHOLD;
      if (!press.moved) return;
      this.#turn(
        { azimuth: press.from.azimuth - dx * DRAGGED, elevation: tilt(press.from, dy * DRAGGED) },
        false,
        press.panel,
      );
    });
    const end = (event: PointerEvent) => {
      if (event.pointerId === this.#press?.pointer) this.#press = null;
    };
    on("pointerup", end);
    on("pointercancel", end);
    on("lostpointercapture", end);
    on(
      "wheel",
      (event) => {
        const panel = this.#at(event);
        const camera = panel === undefined ? undefined : this.#host.chart.getCamera({ panel });
        const action =
          camera &&
          this.#host
            .bindings(panel)
            .match(
              "wheel",
              event,
              ({ type }) => type === "zoom" || type === "pageScroll",
              this.#host.focused(),
            )?.action;
        if (action?.type !== "zoom") return;
        event.preventDefault();
        const zoom = magnify(camera!, Math.exp(-wheelPixels(event).along * 0.002));
        this.#turn({ zoom }, false, panel!, "wheel");
      },
      { passive: false },
    );
    // Double click goes back to the configured camera, unless a binding zooms with it.
    on("dblclick", (event) => {
      const panel = this.#at(event);
      const camera = panel === undefined ? undefined : this.#host.chart.getCamera({ panel });
      if (!camera) return;
      const action = this.#host.bindings(panel).match("doubleClick", event)?.action;
      if (action?.type === "zoom")
        this.#turn({ zoom: magnify(camera, action.factor ?? 2) }, false, panel!);
      else this.#turn(null, false, panel!);
    });
    // Ahead of the chart's keys, which step through points with the arrows.
    on("keydown", (event) => this.#key(event), { capture: true });
  }

  /** Shift with an arrow key turns the camera, plus and minus zoom. */
  #key(event: KeyboardEvent): void {
    const panel = this.#host.cursor()?.panel ?? (this.#host.model.items?.alone ? "" : undefined);
    const camera =
      panel === undefined || !this.#panels().some((p) => p.key === panel)
        ? undefined
        : this.#host.chart.getCamera({ panel });
    if (!camera || event.target !== this.#root) return;
    const shift = event.shiftKey;
    const action = this.#host.bindings(panel).match("key", event)?.action;
    let next: CameraSpec | null | undefined;
    if (action?.type === "zoom") next = { zoom: magnify(camera, action.factor ?? ZOOM) };
    else if (action?.type === "reset") next = null;
    // The keys of its own go without Ctrl, ⌘, or Alt, which are the page's (Ctrl and minus zoom it).
    else if (event.ctrlKey || event.metaKey || event.altKey) next = undefined;
    else if (shift && event.key === "ArrowLeft") next = { azimuth: camera.azimuth - STEP };
    else if (shift && event.key === "ArrowRight") next = { azimuth: camera.azimuth + STEP };
    else if (shift && event.key === "ArrowUp") next = { elevation: tilt(camera, STEP) };
    else if (shift && event.key === "ArrowDown") next = { elevation: tilt(camera, -STEP) };
    else if (event.key === "+" || event.key === "=") next = { zoom: magnify(camera, ZOOM) };
    else if (event.key === "-") next = { zoom: magnify(camera, 1 / ZOOM) };
    if (next === undefined) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.#turn(next, true, panel!, "keyboard");
  }
}
