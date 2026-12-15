// Crosshair labels (`tooltip.axisLabels`): the values under the crosshair,
// each in a filled box on its axis, and a dashed line across the plot at
// the pointer. The boxes are HTML the browser sizes to their text, placed
// by CSS inside the chart, so the cursor never measures text. Charts load
// this module only when they ask for the labels; it imports no code of its
// own, so loading it splits nothing else off the chart's bundle.

import type { Formatter } from "../format/format.ts";
import type { ChartModel, DrawnPanel, Inspection } from "../model/model.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { AxisGuide, Rect, Scene } from "../scene/scene.ts";

/** A value on an axis. */
interface AxisLabel {
  /** The axis the label sits on. */
  side: "bottom" | "left" | "right";
  /** Where along the axis: an x for the bottom axis, a y for the others. */
  at: number;
  /** Where the axis is: the y of the bottom axis, the x of a side axis. */
  edge: number;
  /** How far the axis' labels stand from it. */
  gap: number;
  /** The widest a side axis' label may be: its axis' room, up to the next axis out or the chart's edge. */
  room?: number;
  text: string;
}

/** What labels read from the chart: its model and last scene. */
export interface CrosshairContext {
  model: ChartModel;
  /** The scene drawn: labels go only on the axes it draws. */
  scene: Scene;
  /** How far below the x axis its tick labels hang. */
  labelGap: number;
  /** The text color in boxes: the surface behind the chart, opaque. */
  surface: string;
}

const NS = "http://www.w3.org/2000/svg";

function element<K extends keyof SVGElementTagNameMap>(
  document: Document,
  name: K,
  attributes: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

/** Room between a box's text and its sides. */
const PAD = 5;

export class CrosshairLabels {
  /** The line across the plot at the pointer, drawn below the points it marks. */
  readonly line: SVGLineElement;
  /** The boxes, over the chart. */
  readonly labels: HTMLDivElement;
  readonly #boxes: HTMLDivElement[] = [];

  constructor(document: Document) {
    this.line = element(document, "line", {
      "stroke-width": "1",
      "stroke-dasharray": "3 3",
      visibility: "hidden",
    });
    this.labels = document.createElement("div");
    this.labels.setAttribute("aria-hidden", "true");
    this.labels.style.cssText = "position:absolute;left:0;top:0;pointer-events:none";
  }

  /**
   * Labels the inspections shown: each one's value on the axis it follows,
   * and for `active`, the one under `pointer`, the pointer's place on the
   * other axis: along y, on every value axis drawn beside its panel, each
   * in its own scale, across a dashed line.
   */
  draw(
    shown: readonly Inspection[],
    active: Inspection | undefined,
    pointer: { x: number; y: number } | null,
    context: CrosshairContext,
  ): void {
    const labels: AxisLabel[] = [];
    this.line.setAttribute("visibility", "hidden");
    const { model, scene } = context;
    const panels = model.panels();
    for (const inspection of shown) {
      // Items (pie slices) have no axes.
      if (inspection.axis === "item") continue;
      const key = inspection.panel ?? "";
      const panel = panels.find((p) => p.key === key) ?? panels[0];
      const drawn = scene.panels.find((p) => p.key === key) ?? scene.panels[0];
      if (!panel || !drawn) continue;
      const { plot } = panel;
      // Labels go on the axes the scene draws: x's under the panel or, when
      // panels share x, under the lowest panel of its column that has an x
      // axis; values beside it.
      // Panels of the column sharing the inspected panel's x scale.
      const sameX = new Set(
        panels.filter((p) => p.xGroup === panel.xGroup && p.plot.x === plot.x).map((p) => p.key),
      );
      let bottom = drawn.axes.find((axis) => axis.side === "bottom");
      if (!bottom)
        for (const p of scene.panels) {
          if (!sameX.has(p.key)) continue;
          const axis = p.axes.find(({ side }) => side === "bottom");
          if (axis && !(bottom && bottom.edge > axis.edge)) bottom = axis;
        }
      const along = inspection.axis;
      const format = model.formatsOf(undefined, panel.key);
      if (along === "x") {
        if (bottom) labels.push(xLabel(bottom, inspection.position, inspection.label));
      }
      // Along y, the value read on the value axis it was read on, and what its pixel is on the others.
      else
        sideLabels(
          labels,
          model,
          scene,
          panel,
          inspection.position,
          inspection.label,
          inspection.scale,
        );
      if (inspection !== active || !pointer) continue;
      this.#cross(pointer, plot, along, scene.theme.axis);
      if (along === "y") {
        if (bottom) labels.push(xLabel(bottom, pointer.x, format.x(panel.x.invert(pointer.x))));
      } else sideLabels(labels, model, scene, panel, pointer.y);
    }
    this.#place(labels, context);
  }

  hide(): void {
    this.line.setAttribute("visibility", "hidden");
    for (const box of this.#boxes) box.style.display = "none";
  }

  /** The line across a plot at the pointer, crossing the crosshair along `axis`. */
  #cross(pointer: { x: number; y: number }, plot: Rect, axis: "x" | "y", stroke: string): void {
    const { line } = this;
    const horizontal = axis === "x";
    const at = String(Math.round(horizontal ? pointer.y : pointer.x) + 0.5);
    line.setAttribute("x1", horizontal ? String(plot.x) : at);
    line.setAttribute("x2", horizontal ? String(plot.x + plot.width) : at);
    line.setAttribute("y1", horizontal ? at : String(plot.y));
    line.setAttribute("y2", horizontal ? at : String(plot.y + plot.height));
    line.setAttribute("stroke", stroke);
    line.setAttribute("visibility", "visible");
  }

  /**
   * Places the boxes as tick labels are placed, inside the chart: centered
   * on the x axis' labels, over the y axes' labels beside the axis, and
   * moved in where they would reach past the chart's edges. The browser
   * sizes each to its text; CSS places it by its own size (percentages in
   * a translation are of the box), so the cursor measures no text.
   */
  #place(labels: readonly AxisLabel[], context: CrosshairContext): void {
    const { labelGap, surface } = context;
    const { theme, width, height } = context.scene;
    const document = this.labels.ownerDocument;
    while (this.#boxes.length < labels.length) {
      const box = document.createElement("div");
      this.labels.append(box);
      this.#boxes.push(box);
    }
    const boxHeight = Math.round(theme.fontSize * 1.25) + 4;
    const look = `position:absolute;left:0;top:0;box-sizing:border-box;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:${boxHeight}px;line-height:${boxHeight}px;padding:0 ${PAD}px;border-radius:3px;font:${theme.fontSize}px ${theme.font};background:${theme.text};color:${surface}`;
    const inside = (y: number) => Math.max(0, Math.min(y, height - boxHeight));
    this.#boxes.forEach((box, i) => {
      const label = labels[i];
      if (!label) {
        box.style.display = "none";
        return;
      }
      let x: string;
      let y: number;
      if (label.side === "bottom") {
        // Centered on the line of the tick labels, which hang below the axis.
        x = `clamp(0px, calc(${label.at}px - 50%), calc(${width}px - 100%))`;
        y = inside(Math.round(label.edge) + labelGap + theme.fontSize / 2 - boxHeight / 2);
      } else {
        // Over the tick labels, its text ending where theirs do, their gap from the axis.
        const inset = label.gap - PAD;
        x =
          label.side === "left"
            ? `max(0px, calc(${label.edge - inset}px - 100%))`
            : `min(${label.edge + inset}px, calc(${width}px - 100%))`;
        y = inside(label.at - boxHeight / 2);
      }
      // A long value ends in an ellipsis inside its axis' room; the box keeps all of its text.
      const most = label.room === undefined ? width : Math.max(label.room, boxHeight);
      box.style.cssText = `${look};max-width:${Math.round(most)}px;transform:translate(${x}, ${y}px)`;
      box.textContent = label.text;
    });
  }
}

/** A label on the x axis `axis`. */
function xLabel(axis: AxisGuide, at: number, text: string): AxisLabel {
  return { side: "bottom", at, edge: axis.edge, gap: axis.gap, text };
}

/**
 * Labels pixel `y` of `panel` on each value axis drawn beside it: in its
 * own scale and format, or as `text` on value axis `read` (by default the
 * panel's first), the value an inspection along y read there. An axis a
 * panel shares with others of its row and draws only beside one of them
 * is labeled there.
 */
function sideLabels(
  labels: AxisLabel[],
  model: ChartModel,
  scene: Scene,
  panel: DrawnPanel,
  y: number,
  text?: string,
  read?: string,
): void {
  const first =
    read ?? (panel.drawsY ? "y" : panel.yRight ? "yRight" : panel.yAxes?.keys().next().value);
  const format = model.formatsOf(undefined, panel.key);
  const scales: [string, PositionScale | undefined, string | undefined, Formatter | undefined][] = [
    ["y", panel.drawsY ? panel.y : undefined, panel.yGroup, format.y],
    ["yRight", panel.yRight, panel.yRightGroup, model.yRightFormat(panel.key)],
    ...[...(panel.yAxes ?? [])].map(
      ([name, axis]) =>
        [name, axis.scale, axis.group, axis.format] as [string, PositionScale, string, Formatter],
    ),
  ];
  const panels = model.panels();
  for (const [name, scale, group, write] of scales) {
    if (!scale || !write) continue;
    // Its guides beside the panel, or beside a panel of its row drawing the same instance.
    let guides = guidesOf(scene, panel.key, name);
    if (guides.length === 0) {
      const row = panels.find(
        (p) =>
          p.key !== panel.key &&
          p.plot.y === panel.plot.y &&
          p.plot.height === panel.plot.height &&
          (name === "y"
            ? p.drawsY && p.yGroup
            : name === "yRight"
              ? p.yRight && p.yRightGroup
              : p.yAxes?.get(name)?.group) === group &&
          guidesOf(scene, p.key, name).length > 0,
      );
      guides = row ? guidesOf(scene, row.key, name) : [];
    }
    const label = text !== undefined && name === first ? text : write(scale.invert(y));
    for (const guide of guides)
      labels.push({
        side: guide.side as "left" | "right",
        at: y,
        edge: guide.edge,
        gap: guide.gap,
        room: roomOf(scene, guide),
        text: label,
      });
  }
}

/** The guides of scale `scale` drawn beside panel `key`. */
function guidesOf(scene: Scene, key: string, scale: string): AxisGuide[] {
  const drawn = scene.panels.find((p) => p.key === key);
  return (drawn?.axes ?? []).filter(
    (axis) => axis.scale === scale && (axis.side === "left" || axis.side === "right"),
  );
}

/** How wide a label beside `guide` may be: to the next axis out on its side, else the chart's edge. */
function roomOf(scene: Scene, guide: AxisGuide): number {
  const left = guide.side === "left";
  let end = left ? 0 : scene.width;
  for (const drawn of scene.panels)
    for (const axis of drawn.axes) {
      if (axis === guide || axis.side !== guide.side || axis.start !== guide.start) continue;
      if (
        left ? axis.edge < guide.edge && axis.edge > end : axis.edge > guide.edge && axis.edge < end
      )
        end = axis.edge;
    }
  return Math.abs(end - guide.edge) - (guide.gap - PAD);
}
