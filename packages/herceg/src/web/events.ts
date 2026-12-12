// Chart events as JSON, the form they take between runtimes: Python reads
// them (python/src/herceg/_events.py), pages' DOM events carry them
// (mount.ts), and a server can read what a page posts. Axes holding times
// are named, so readers can make dates of epoch milliseconds, and category
// positions are their labels rather than band indices.

import type { BrushSelection } from "../dom/brushed.ts";
import { MountedChart } from "../dom/chart.ts";
import type {
  Box,
  ChangeCause,
  ChartEvents,
  InputEvent,
  PanelViewport,
  Pointer,
  ProvenanceGroup,
  Target,
} from "../dom/events.ts";
import type { Axis, AxisInfo, Chart, ScaleInstance, SelectionOwner } from "../dom/handle.ts";
import type { ContentRun } from "../marks/tooltip-fields.ts";
import { scaleOfAxis } from "../marks/value-axis.ts";
import type { DrawnPanel, Inspection, Viewport, ViewSet } from "../model/model.ts";
import type { RowSelectionChange } from "../model/row-selection.ts";
import { ChartError } from "../spec/errors.ts";
import type { Expression, PartStyle } from "../spec/spec.ts";
import type { ItemReference, Phase, PinTarget, SeriesReference } from "../spec/state.ts";

/** A range's ends: numbers, or on category axes, categories (null: the missing category's band). */
type Ends = [number, number] | [string | null, string | null];
type Range = readonly [number, number];

/**
 * A viewport: each axis' range, or null where it is not zoomed.
 * @experimental
 */
export interface ViewportPayload {
  x: Ends | null;
  y: Ends | null;
  yRight: Ends | null;
  /** The value axes of the chart's `yAxes`, by name: only where there are any. */
  yAxes?: Record<string, [number, number] | null>;
  /** The axes whose values are times, in epoch milliseconds: "x", "y", "yRight", and names of `yAxes`. */
  time?: string[];
}

/**
 * A brush's selection (`BrushSelection`): x and y ranges and a lasso's outline.
 * @experimental
 */
export interface SelectionPayload {
  kind: "brush";
  /** The panels it belongs to (`SelectionOwner.panels`), whose axes read its ranges. */
  panels?: string[];
  x: Ends | null;
  y: Ends | null;
  /** [x, y] pairs: numbers, epoch ms on time axes, and band positions on category axes. */
  lasso: [number, number][] | null;
  /**
   * For a lasso over category axes, their categories, which its band
   * positions refer to: elsewhere they would outline other categories.
   */
  categories?: Categories;
  time?: string[];
  /** The value axis of `yAxes` its y range and lasso are on (`BrushSelection.yScale`). */
  yScale?: string;
}

/** The categories of a selection's x and y axes; null for an axis of other values. */
type Categories = [(string | null)[] | null, (string | null)[] | null];

/**
 * A scale instance (`ScaleInstance`), with whether its values are times rather than its type.
 * @experimental
 */
export interface ScaleInstancePayload {
  /** "x", "y", "yRight", or a value axis of `yAxes` by name. */
  scale: string;
  instance: string;
  /** Whether its values are times, in epoch milliseconds. */
  time: boolean;
  panels: string[];
}

/**
 * A scale instance's view (`ScaleView`), null where it is fitted.
 * @experimental
 */
export interface ScaleViewPayload extends ScaleInstancePayload {
  view: Ends | null;
}

/**
 * A panel's whole view (`PanelViewport`).
 * @experimental
 */
export interface PanelViewportPayload extends ViewportPayload {
  panel: string;
}

/**
 * A change of view (`ViewportEvent`), with the chart's revision once it applied.
 * @experimental
 */
export interface ViewportEventPayload {
  viewRevision: number;
  revision: number;
  cause: ChangeCause;
  panel?: string;
  scales: ScaleViewPayload[];
  views: PanelViewportPayload[];
}

/**
 * A scale instance's view in a chart's state (`viewportStatePayload`).
 * @experimental
 */
export interface ScaleStatePayload extends ScaleViewPayload {
  /**
   * The instance as another mount of the chart finds it again
   * (`restoreViewportState`): of the same scale and type, shared by every
   * panel, or drawn by the same panels. Opaque; kept as given.
   */
  identity: string;
}

/**
 * Every view a chart's axes show now (`viewportStatePayload`): each
 * instance, as a change of view lists them, and each panel with axes.
 * @experimental
 */
export interface ViewportStatePayload {
  viewRevision: number;
  scales: ScaleStatePayload[];
  views: PanelViewportPayload[];
  /**
   * What `getViewport()` returns without a panel: the views of the scales
   * every panel shares. Absent where it needs a panel (maps' and networks'
   * subplots).
   */
  view?: ViewportPayload;
}

/**
 * What a selection belongs to (`SelectionOwner`).
 * @experimental
 */
export interface SelectionOwnerPayload {
  scales: ScaleInstancePayload[];
  panels: string[];
}

/**
 * Items or series selected, by their keys (see `ItemSelection`, `SeriesSelection`).
 * @experimental
 */
export type ChosenPayload =
  | { kind: "items"; items: string[] }
  | { kind: "series"; series: string[] };

/**
 * A `select` event: the selection (a brush's, or items or series), null
 * once cleared, what it belongs to (or, cleared, belonged to), the
 * gesture's phase, what made it, the chart's revision then, and its basis.
 * @experimental
 */
export interface SelectEventPayload {
  owner: SelectionOwnerPayload;
  selection: SelectionPayload | ChosenPayload | null;
  phase: Phase;
  cause: ChangeCause;
  revision: number;
  basis?: string;
}

/**
 * An `edge` event: the scale instance, the end its view came near, and what moved it there.
 * @experimental
 */
export interface EdgePayload extends ScaleInstancePayload {
  side: "start" | "end";
  domain: [number, number];
  bound: number;
  cause: ChangeCause;
}

/**
 * A `rowSelection` event: a channel a chart binds, of a table named by its
 * name in the spec's `data`, and what it holds: a condition, or rows by
 * identity in the table's generation `generation` (`Table.identity`, so
 * they stay the rows' across drops), or null for none.
 * @experimental
 */
export interface RowSelectionPayload {
  data: string;
  channel: string;
  selection:
    | { kind: "predicate"; expression: Expression }
    | { kind: "rows"; rows: number[]; generation: number }
    | null;
}

/**
 * An input event (`hover`, `click`, `contextMenu`): where the pointer is,
 * what it is on, what the inspection read there, what made it, and the
 * revision on screen.
 * @experimental
 */
export interface InputEventPayload {
  pointer: PointerPayload | null;
  target: TargetPayload | null;
  inspection: InspectionPayload | null;
  cause: InputEvent["cause"];
  revision: number;
}

/**
 * The pointer: its values on the panel's axes, times named in `time`.
 * @experimental
 */
export interface PointerPayload {
  x: number;
  y: number;
  panel: string | null;
  inPlot: boolean;
  values: Pointer["values"];
  categories: Pointer["categories"];
  /** The axes whose values are times: "x", "y", "yRight", and names of `yAxes`. */
  time: string[];
}

/**
 * What input is on; an axis label's value is a time where `time` says.
 * @experimental
 */
export type TargetPayload =
  | {
      kind: "item";
      mark: number;
      markId: string | null;
      item: string;
      series: string | null;
      row: number | null;
      panel: string;
      box: Box;
      /** What it stands for, on clicks, secondary presses, and Enter (see `Provenance`). */
      provenance?: ProvenancePayload;
    }
  | {
      kind: "axisLabel";
      panel: string;
      scale: string;
      layer: string;
      value: number;
      time: boolean;
      category: string | null;
      text: string;
      box: Box;
    }
  | {
      kind: "legendEntry";
      key: string;
      label: string;
      panel: string | null;
      /** What the entry acts on: references as the chart takes them. */
      references: (SeriesReference | ItemReference)[];
    }
  | { kind: "plot"; panel: string };

/**
 * An item's provenance as captured: groups on fields holding times say so
 * (`time`), so readers can make dates of their epoch milliseconds;
 * conditions are portable expressions, rows stay local.
 */
export interface ProvenancePayload {
  groups: ProvenanceGroup[];
  condition: Expression | null;
  source: { table: string | null; condition: Expression | null } | null;
}

/**
 * A `visibility` event, which is JSON as it is.
 * @experimental
 */
export type VisibilityPayload = ChartEvents["visibility"];

/** @experimental */
export interface InspectionPayload {
  /** "item" for a pie slice, whose value is the slice's. */
  axis: "x" | "y" | "item";
  value: number | string | null;
  time: boolean;
  label: string;
  /** Along y, the scale `value` and `label` are of where it is not y: "yRight", or a name of `yAxes`. */
  scale?: string;
  panel?: string;
  points: {
    mark: number;
    markId: string | null;
    key: string;
    label: string;
    row: number | null;
    value: number | null;
    text: string;
    /** A layout item's names from the top (pies, funnels, treemaps, sunbursts). */
    names?: (string | null)[];
    /** The fields of the row its mark's tooltip shows (`tooltip.fields`), times in epoch ms. */
    fields?: {
      field: string;
      label: string;
      kind: string;
      value: number | string | null;
      text: string;
      color?: string;
      link?: { url: string; text: string };
    }[];
    /** The row its mark's `tooltip.content` wrote: each part's text, with its style. */
    content?: { text: string; style?: PartStyle }[];
    /** The heading its mark's `tooltip.heading` wrote, as `content`. */
    heading?: { text: string; style?: PartStyle }[];
    /** What a binding through lineage holds of the rows behind it (see `InspectedPoint.coverage`). */
    coverage?: {
      selected: number;
      total: number;
      state: "none" | "partial" | "all";
      measure?: { field: string; selected: number; total: number };
      channel: string;
    };
  }[];
  /** Each mark's total of a reading along an axis (`tooltip.total`), where any mark has one. */
  totals?: {
    mark: number;
    markId: string | null;
    label: string;
    value: number;
    text: string;
    count: number;
  }[];
  /** An item's data by field (a 3D chart's point): numbers, times in epoch ms, and categories. */
  values?: Readonly<Record<string, number | string>>;
}

/** What reads a chart's axes, as Python sees their values: their types and categories. */
interface Scales {
  x: AxisInfo | undefined;
  y: AxisInfo | undefined;
  yRight?: AxisInfo | undefined;
  yAxes?: { readonly [name: string]: AxisInfo } | undefined;
}

const AXES = ["x", "y", "yRight"] as const;

/**
 * The axes Python reads, as the chart last drew them: of `panel`, or by
 * default of the first panel drawing with the x scale panels share (else
 * the first with axes). A map's or network's subplot has none: its
 * plane's values are plain numbers.
 */
function scalesOf(chart: Chart, panel?: string): Scales {
  const axes = chart.getPanels().filter(({ x }) => x);
  if (panel !== undefined) {
    const found = axes.find(({ key }) => key === panel);
    return { x: found?.x, y: found?.y, yRight: found?.yRight, yAxes: found?.yAxes };
  }
  const found = axes.find(({ x }) => x!.instance === "") ?? axes[0];
  // A view without a panel has each value axis of yAxes some panel draws,
  // not only those of the first: each as the instance panels share, else
  // the first drawn.
  // Without a prototype: a name of yAxes may be any string, "__proto__" too.
  const yAxes: Record<string, AxisInfo> = Object.create(null);
  for (const { yAxes: named } of axes)
    for (const name in named) {
      const had = yAxes[name];
      if (!had || (had.instance !== "" && named[name]!.instance === "")) yAxes[name] = named[name]!;
    }
  return { x: found?.x, y: found?.y, yRight: found?.yRight, yAxes };
}

/** The axes of `axes` holding times, then those of `yAxes`. */
const timeAxes = (scales: Scales, axes: readonly Axis[]): string[] => [
  ...axes.filter((axis) => scales[axis]?.type === "time"),
  ...Object.keys(scales.yAxes ?? {}).filter((name) => scales.yAxes![name]!.type === "time"),
];

/** What `map` holds for `name` of its own: a name of yAxes may be any string, "constructor" too. */
const own = <T>(map: { readonly [name: string]: T } | undefined, name: string): T | undefined =>
  map && Object.hasOwn(map, name) ? map[name] : undefined;

/** Views of the value axes of `yAxes` as JSON, by name, where there are any. */
function namedViews(
  views: Viewport["yAxes"],
): { yAxes: Record<string, [number, number] | null> } | undefined {
  return (
    views && { yAxes: Object.fromEntries(Object.entries(views).map(([n, v]) => [n, view(v)])) }
  );
}

/** A scale instance as JSON: whether its values are times, rather than its type. */
function instancePayload({ scale, instance, type, panels }: ScaleInstance): ScaleInstancePayload {
  return { scale, instance, time: type === "time", panels: [...panels] };
}

/** A view as JSON: ascending ends, null where fitted. Category axes do not zoom. */
const view = (range: Range | null): [number, number] | null => range && [range[0], range[1]];

/** A panel's whole view as JSON, naming its axes of times. */
function panelViewportPayload({ panel, types, ...shown }: PanelViewport): PanelViewportPayload {
  const named = types.yAxes ?? {};
  return {
    panel,
    x: view(shown.x),
    y: view(shown.y),
    yRight: view(shown.yRight),
    ...namedViews(shown.yAxes),
    time: [
      ...AXES.filter((axis) => types[axis] === "time"),
      ...Object.keys(named).filter((name) => named[name] === "time"),
    ],
  };
}

/** A change of view as JSON; it carries the types of its axes, so it needs no chart. */
export function viewportEventPayload(event: ChartEvents["viewport"]): ViewportEventPayload {
  return {
    viewRevision: event.viewRevision,
    revision: event.revision,
    cause: event.cause,
    ...(event.panel !== undefined && { panel: event.panel }),
    scales: event.scales.map((scale) => ({ ...instancePayload(scale), view: view(scale.view) })),
    views: event.views.map(panelViewportPayload),
  };
}

/** What finds an instance again in another mount: its scale, its type, and its name, which its panels' keys make. */
const identityOf = (scale: string, type: AxisInfo["type"], instance: string) =>
  JSON.stringify([scale, type, instance]);

/**
 * Every view the chart's axes show now, as a change of view lists them:
 * for mounting a chart, and restoring one, whatever happened before. Maps'
 * and networks' planes are read with `getViewport` and their panel.
 * @experimental
 */
export function viewportStatePayload(chart: Chart): ViewportStatePayload {
  // Reading a panel's view draws the changes to the panels pending first.
  // The rest is read from the last scene and the views of its instances,
  // which draws nothing again: all of one scene, though a listener of that
  // frame changed the chart again.
  try {
    chart.getViewport({ panel: chart.getPanels()[0]?.key ?? "" });
  } catch {
    // That panel is gone now.
  }
  const model = MountedChart.modelOf(chart);
  const panels = chart.getPanels();
  const scales = new Map<string, ScaleStatePayload>();
  const views: PanelViewportPayload[] = [];
  // Those of `yAxes` after x, y, and yRight, in its order.
  const order: string[] = [...AXES, ...(model.config.yAxes ?? []).map(({ name }) => name)];
  for (const panel of panels) {
    if (!panel.x) continue;
    const shown = {} as Viewport;
    const note = (axis: string, info: AxisInfo) => {
      const key = JSON.stringify([axis, info.instance]);
      const found = scales.get(key);
      const at = model.viewOf(axis, info.instance);
      if (found) found.panels.push(panel.key);
      else
        scales.set(key, {
          scale: axis,
          instance: info.instance,
          time: info.type === "time",
          panels: [panel.key],
          view: view(at),
          identity: identityOf(axis, info.type, info.instance),
        });
      return at;
    };
    for (const axis of AXES) {
      const info = panel[axis];
      shown[axis] = info ? note(axis, info) : null;
    }
    const named = panel.yAxes;
    if (named)
      shown.yAxes = Object.fromEntries(
        Object.keys(named).map((name) => [name, note(name, named[name]!)]),
      );
    const types: PanelViewport["types"] = {
      ...Object.fromEntries(
        AXES.flatMap((axis) => (panel[axis] ? [[axis, panel[axis].type]] : [])),
      ),
      ...(named && {
        yAxes: Object.fromEntries(Object.keys(named).map((n) => [n, named[n]!.type])),
      }),
    };
    views.push(panelViewportPayload({ panel: panel.key, ...shown, types }));
  }
  // By scale, then by first panel, as a change of view lists them.
  const listed = [...scales.values()].sort(
    (a, b) => order.indexOf(a.scale) - order.indexOf(b.scale),
  );
  let shown: Viewport | undefined;
  if (scales.size) {
    // Without a panel, as `getViewport` reads it: along each scale, the
    // instance every panel shares, else the only one.
    const along = (axis: string) => {
      const of = listed.filter(({ scale }) => scale === axis);
      const one =
        of.find(({ instance }) => instance === "") ?? (of.length === 1 ? of[0] : undefined);
      return one ? model.viewOf(axis, one.instance) : null;
    };
    shown = { x: along("x"), y: along("y"), yRight: along("yRight") };
    const names = order.slice(AXES.length).filter((name) => listed.some((at) => at.scale === name));
    if (names.length) shown.yAxes = Object.fromEntries(names.map((name) => [name, along(name)]));
  } else
    try {
      // A map's or network's plane, without axes beside it.
      shown = chart.getViewport();
    } catch {
      // Subplots of maps or networks: each panel's plane has a view of its own.
    }
  return {
    viewRevision: chart.viewRevision,
    scales: listed,
    views,
    ...(shown && { view: viewportPayload(chart, shown) }),
  };
}

/**
 * Gives `chart`, mounted in place of another (as a Streamlit app remounts
 * its chart on each run), the views of `state` (`viewportStatePayload` of
 * the chart it replaces, or as last confirmed): each instance the chart
 * draws again (by `identity`: the one every panel shares, though panels
 * come and go; another, only with the same panels; neither across a change
 * of type) takes its view, limits applied, and the others are fitted.
 * Waits for what the chart loads to draw its panels; one `viewport` event,
 * of cause "options", reports what changed. A state of another shape, or
 * with two views of one instance, is refused whole; a restore another
 * started while this one waited gives way to it. Resolves to the chart's
 * state then.
 * @experimental
 */
export async function restoreViewportState(
  chart: Chart,
  state: ViewportStatePayload,
): Promise<ViewportStatePayload> {
  const views = stateViews(state);
  const restore = {};
  restores.set(chart, restore);
  for (let loading = chart.loading; loading; loading = chart.loading) await loading;
  // Nothing for a chart destroyed meanwhile.
  if (!MountedChart.restore(chart)) return state;
  // The instances the chart draws, as its last scene drew them.
  if (restores.get(chart) === restore) chart.render();
  // A restore a listener started meanwhile, which won.
  if (restores.get(chart) !== restore) return viewportStatePayload(chart);
  restores.delete(chart);
  const changes: ViewSet[] = [];
  for (const { scale, instance, type } of MountedChart.modelOf(chart).instances.values())
    if (type !== "band")
      changes.push([scale, instance, views.get(identityOf(scale, type, instance)) ?? null]);
  MountedChart.restore(chart, changes);
  return viewportStatePayload(chart);
}

/** Each chart's latest restore of its views, which restores before it give way to. */
const restores = new WeakMap<Chart, object>();

/** The views `state` holds by instance identity, checked whole: a state of another shape is refused. */
function stateViews(state: ViewportStatePayload): Map<string, Range | null> {
  const refuse = (at: string, problem: string): never => {
    throw new ChartError({
      code: "invalid-option",
      path: at,
      message: `restoreViewportState ${at}: ${problem}`,
    });
  };
  const scales = (state as Partial<ViewportStatePayload> | null)?.scales;
  if (!Array.isArray(scales))
    refuse("scales", "expected a list of instances' views; give a state viewportStatePayload made");
  const views = new Map<string, Range | null>();
  for (const [i, entry] of scales!.entries()) {
    const at = `scales[${i}]`;
    const { scale, identity, view: range } = (entry ?? {}) as Partial<ScaleStatePayload>;
    if (
      typeof scale !== "string" ||
      !scale ||
      typeof identity !== "string" ||
      !identifies(identity, scale)
    )
      refuse(
        at,
        'expected a scale ("x", "y", "yRight", or a value axis of yAxes) and its identity; give an entry viewportStatePayload made',
      );
    const ascending =
      range === null ||
      (Array.isArray(range) &&
        range.length === 2 &&
        range.every((end) => typeof end === "number" && Number.isFinite(end)) &&
        (range[0] as number) <= (range[1] as number));
    if (!ascending)
      refuse(
        `${at}.view`,
        "expected null or two ascending finite numbers; give the view as viewportStatePayload wrote it",
      );
    const known = views.get(identity!);
    const next = range as Range | null;
    if (known !== undefined && (known?.[0] !== next?.[0] || known?.[1] !== next?.[1]))
      refuse(at, "holds another view of an instance listed before; give each instance once");
    views.set(identity!, next);
  }
  return views;
}

/** Whether `identity` is one `identityOf` made of an instance of `scale`. */
function identifies(identity: string, scale: string): boolean {
  try {
    const [of, type, instance, ...rest] = JSON.parse(identity) as unknown[];
    return of === scale && typeof type === "string" && typeof instance === "string" && !rest.length;
  } catch {
    return false;
  }
}

/**
 * Where the tooltip is pinned (`PinTarget`) as JSON: an item by its key,
 * or a value on an axis, which `time` says is a time in epoch milliseconds.
 * Reports name the axis and say `time`; Python may leave them out.
 */
export type PinPayload =
  | { item: string; panel?: string }
  | { value: number | string; axis?: "x" | "y"; time?: boolean; panel?: string };

export function pinPayload(chart: Chart, at: PinTarget | null | undefined): PinPayload | null {
  if (!at) return null;
  // A chart of one panel pins there: its key says nothing.
  const panels = chart.getPanels();
  const panel = at.panel !== undefined && panels.length > 1 ? { panel: at.panel } : {};
  // The chart names pinned items by their keys.
  if ("item" in at) return { item: at.item as string, ...panel };
  const axis = at.axis ?? "x";
  // Along y in a panel without y, the value is on its first value axis.
  const named = panels.find(({ key }) => key === (at.panel ?? "")) ?? panels[0];
  const type =
    axisOf(panels, at.panel, axis) ??
    (axis === "y"
      ? (axisOf(panels, at.panel, "yRight") ?? Object.values(named?.yAxes ?? {})[0]?.type)
      : undefined);
  return { value: at.value, axis, time: type === "time", ...panel };
}

/** A pin from JSON, as `chart.pin` takes it. */
export function pinTarget(payload: PinPayload | null): PinTarget | null {
  if (!payload || "item" in payload) return payload;
  const { time: _, ...at } = payload;
  return at;
}

/**
 * A move of an item (`itemMove`) as JSON: a network node's place in layout
 * units, or a dragged rule's value on its one axis, a time where `time`
 * names it.
 */
export interface ItemMovePayload {
  key: string;
  markId: string | null;
  position: { x?: number; y?: number } | null;
  phase: Phase;
  cause: ChangeCause;
  revision: number;
  time: Axis[];
  panel?: string;
  /** A dragged rule's `axis` where it is on another value axis than y: "right", or a name of `yAxes`. */
  axis?: string;
}

export function itemMovePayload(chart: Chart, event: ChartEvents["itemMove"]): ItemMovePayload {
  const { key, position, phase, cause, revision } = event;
  const panel = event.panels?.[0];
  // A rule moves along one axis, which may hold times; a node moves in its plane.
  const along = position && (["x", "y"] as const).filter((axis) => position[axis] !== undefined);
  // A rule on another value axis than y says which: "right", or one of `yAxes`.
  const scale = along?.[0] === "y" && event.axis ? scaleOfAxis(event.axis) : along?.[0];
  const time =
    along?.length === 1 && axisOf(chart.getPanels(), panel, scale!) === "time" ? along : [];
  return {
    key,
    markId: event.markId ?? null,
    position: position && { ...position },
    phase,
    cause,
    revision,
    time,
    ...(panel !== undefined && { panel }),
    ...(event.axis !== undefined && { axis: event.axis }),
  };
}

/** An edge event as JSON. */
export function edgePayload({
  side,
  domain,
  bound,
  cause,
  ...instance
}: ChartEvents["edge"]): EdgePayload {
  return { ...instancePayload(instance), side, domain: [domain[0], domain[1]], bound, cause };
}

/** What a selection belongs to, as JSON. */
function ownerPayload({ scales, panels }: SelectionOwner): SelectionOwnerPayload {
  return { scales: scales.map(instancePayload), panels: [...panels] };
}

/**
 * A select event as JSON: the selection on the instances it belongs to,
 * which carry their categories as the event was made, and what it belongs to.
 */
export function selectEventPayload(event: ChartEvents["select"]): SelectEventPayload {
  const chosen = event.selection;
  return {
    owner: ownerPayload(event.owner),
    selection:
      chosen?.kind === "items"
        ? { kind: "items", items: chosen.items as string[] }
        : chosen?.kind === "series"
          ? { kind: "series", series: chosen.series as string[] }
          : selectionPayload(chosen, event.owner),
    phase: event.phase,
    cause: event.cause,
    revision: event.revision,
    ...(event.basis !== undefined && { basis: event.basis }),
  };
}

/**
 * A change of a channel `rowSelection` binds, as JSON, its table named
 * `name` (its name in the spec's data): a condition, or rows by identity,
 * as `Table.identity` gives them.
 * `numbering` counts, for a reader numbering rows from an earlier
 * snapshot, the rows dropped before it and its generation.
 */
export function rowSelectionPayload(
  { table, channel, selection }: RowSelectionChange,
  name: string,
  numbering: readonly [dropped: number, generation: number] = [0, 0],
): RowSelectionPayload {
  if (selection?.kind !== "rows")
    return {
      data: name,
      channel,
      selection: selection && { kind: "predicate", expression: selection.expression },
    };
  const [dropped, generation] = numbering;
  // A reset numbers rows afresh, from the table's first.
  const base = table.generation === 0 ? dropped : 0;
  return {
    data: name,
    channel,
    selection: {
      kind: "rows",
      rows: Array.from(selection.rows.positions(), (position) => base + table.identity(position)),
      generation: generation + table.generation,
    },
  };
}

/**
 * A viewport as Python reads it, of `panel`'s axes (or the first panel's);
 * a plane's (a map's or network's subplot's) has no times.
 */
export function viewportPayload(
  chart: Chart,
  view: Viewport,
  plane = false,
  panel?: string,
): ViewportPayload {
  const scales = plane ? { x: undefined, y: undefined } : scalesOf(chart, panel);
  return {
    x: ends(view.x, scales.x),
    y: ends(view.y, scales.y),
    yRight: ends(view.yRight, scales.yRight),
    ...namedViews(view.yAxes),
    time: timeAxes(scales, ["x", "y", "yRight"]),
  };
}

/**
 * A viewport from Python as the chart takes it, on `panel`'s axes (or the
 * first panel's): category labels become band indices.
 */
export function chartViewport(
  chart: Chart,
  payload: ViewportPayload | null,
  panel?: string,
): Viewport {
  const scales = scalesOf(chart, panel);
  const named = payload?.yAxes;
  return {
    x: chartRange(payload?.x ?? null, scales.x),
    y: chartRange(payload?.y ?? null, scales.y),
    yRight: chartRange(payload?.yRight ?? null, scales.yRight),
    // The value axes of `yAxes` hold numbers and times alone.
    ...(named && { yAxes: { ...named } }),
  };
}

/**
 * A selection as JSON, read on the instances it belongs to (`owner`, as
 * `select` events and `chart.selectionOwner` give it), or null for none.
 */
export function selectionPayload(
  selection: BrushSelection | null,
  owner: SelectionOwner | null,
): SelectionPayload | null {
  if (!selection || !(selection.x || selection.y || selection.lasso)) return null;
  const x = owner?.scales.find(({ scale }) => scale === "x");
  // A y range is of the right y in a panel without a left one.
  const y = owner?.scales.find(({ scale }) => scale !== "x");
  // A lasso's band positions refer to the categories of its axes.
  const categories = selection.lasso &&
    (x?.categories || y?.categories) && [
      x?.categories ? [...x.categories] : null,
      y?.categories ? [...y.categories] : null,
    ];
  return {
    kind: "brush",
    ...(owner && { panels: [...owner.panels] }),
    x: ends(selection.x, x),
    y: ends(selection.y, y),
    lasso: selection.lasso?.map(([x, y]) => [x, y]) ?? null,
    ...(categories && { categories: categories as Categories }),
    time: (["x", "y"] as const).filter((axis) => (axis === "x" ? x : y)?.type === "time"),
    ...(selection.yScale !== undefined && { yScale: selection.yScale }),
  };
}

/**
 * A selection from Python as the chart takes it, or null for none: with
 * category labels, where the categories are now, and null when a range's
 * categories are gone, since part of a selection is another selection.
 */
export function chartSelection(
  chart: Chart,
  payload: SelectionPayload | null,
): BrushSelection | null {
  if (!payload) return null;
  // A lasso whose categories moved would outline others.
  if (payload.lasso && payload.categories) {
    if (JSON.stringify(categoriesOf(chart)) !== JSON.stringify(payload.categories)) return null;
  }
  const scales = scalesOf(chart, payload.panels?.[0]);
  const { yScale } = payload;
  const x = chartRange(payload.x, scales.x);
  const y = chartRange(payload.y, yScale === undefined ? scales.y : own(scales.yAxes, yScale));
  if ((payload.x && !x) || (payload.y && !y)) return null;
  const lasso = payload.lasso?.map(([px, py]) => [px, py] as const) ?? null;
  return x || y || lasso
    ? { kind: "brush", x, y, lasso, ...(yScale !== undefined && { yScale }) }
    : null;
}

/**
 * Whether a selection depends on the categories, which change with the
 * data: its ranges name them, or its lasso outlines them.
 */
export function namesCategories(payload: SelectionPayload | null): boolean {
  // Ends of categories are names, or null for the missing category's band.
  const named = (ends: Ends | null | undefined) => !!ends && typeof ends[0] !== "number";
  return named(payload?.x) || named(payload?.y) || payload?.categories !== undefined;
}

/** The categories of the axes a selection is on; undefined when neither is a category axis. */
function categoriesOf(chart: Chart): Categories | undefined {
  const { x, y } = scalesOf(chart, chart.selectionOwner?.panels[0]);
  if (!x?.categories && !y?.categories) return undefined;
  return [x?.categories ? [...x.categories] : null, y?.categories ? [...y.categories] : null];
}

/** What writing events reads of a panel: the types and categories of its axes. */
type PanelAxes = { readonly key: string } & {
  readonly [axis in Axis]?: Pick<AxisInfo, "type" | "categories"> | undefined;
} & {
  readonly yAxes?: { readonly [name: string]: Pick<AxisInfo, "type"> } | undefined;
};

export function inspectionPayload(
  chart: Chart,
  inspection: Inspection | undefined,
  panels: readonly PanelAxes[] = chart.getPanels(),
): InspectionPayload | null {
  if (!inspection) return null;
  // The panel's axes, which may differ from other panels'.
  const panel = panels.find(({ key }) => key === inspection.panel) ?? panels[0];
  // A reading along y is of its own value axis: y's, the right y's, or one of yAxes.
  const read = inspection.axis === "item" ? undefined : inspection.scale;
  const scale: Pick<AxisInfo, "type" | "categories"> | undefined =
    inspection.axis === "item"
      ? undefined
      : read === undefined || read === "yRight"
        ? panel?.[read ?? inspection.axis]
        : own(panel?.yAxes, read);
  const categories = scale?.type === "band" ? scale.categories : undefined;
  return {
    axis: inspection.axis,
    value: categories ? label(categories, inspection.value) : finite(inspection.value),
    time: scale?.type === "time",
    label: inspection.label,
    ...(read !== undefined && { scale: read }),
    ...(inspection.panel !== undefined && { panel: inspection.panel }),
    points: inspection.points.map((point) => ({
      mark: point.mark,
      markId: point.markId ?? null,
      key: point.key,
      label: point.label,
      row: point.row ?? null,
      value: finite(point.value),
      text: point.text,
      ...(point.names && { names: [...point.names] }),
      ...(point.fields && { fields: point.fields.map((field) => ({ ...field })) }),
      ...(point.content && { content: runs(point.content) }),
      ...(point.heading && { heading: runs(point.heading) }),
      ...(point.coverage && {
        coverage: {
          ...point.coverage,
          ...(point.coverage.measure && { measure: { ...point.coverage.measure } }),
        },
      }),
    })),
    ...(inspection.axis !== "item" &&
      inspection.totals && {
        totals: inspection.totals.map((total) => ({ ...total, markId: total.markId ?? null })),
      }),
    ...(inspection.axis === "item" && inspection.values && { values: inspection.values }),
  };
}

/** Runs of a point's content or heading as JSON: each part's text, with a copy of its style. */
const runs = (given: readonly ContentRun[]) =>
  given.map(({ text, style }) => (style ? { text, style: { ...style } } : { text }));

/**
 * Where the chart's controller keeps the panels drawn as it captured an
 * input event (interaction.ts): a listener of an event before it may have
 * changed them since.
 */
const FRAME = Symbol.for("herceg.inputFrame");

/**
 * An input event as JSON (see `InputEventPayload`), its axes as they were
 * as it was captured; its item's row is read now.
 */
export function inputEventPayload(chart: Chart, event: InputEvent): InputEventPayload {
  const { pointer, target } = event;
  const drawn = (event as { [FRAME]?: readonly DrawnPanel[] })[FRAME];
  const panels: readonly PanelAxes[] = drawn
    ? drawn.map(({ key, x, y, yRight, drawsY, yAxes }) => ({
        key,
        x,
        y: drawsY ? y : undefined,
        yRight,
        yAxes: yAxes && Object.fromEntries([...yAxes].map(([name, { scale }]) => [name, scale])),
      }))
    : chart.getPanels();
  return {
    pointer: pointer
      ? {
          x: pointer.x,
          y: pointer.y,
          panel: pointer.panel ?? null,
          inPlot: pointer.inPlot,
          values: {
            ...pointer.values,
            ...(pointer.values.yAxes && { yAxes: { ...pointer.values.yAxes } }),
          },
          categories: { ...pointer.categories },
          time: ["x", "y", "yRight", ...Object.keys(pointer.values.yAxes ?? {})].filter(
            (axis) =>
              (pointer.values[axis as Axis] ?? pointer.values.yAxes?.[axis]) !== undefined &&
              axisOf(panels, pointer.panel, axis) === "time",
          ),
        }
      : null,
    target: target ? targetPayload(target, panels) : null,
    inspection: inspectionPayload(chart, event.inspection, panels),
    cause: event.cause,
    revision: event.revision,
  };
}

function targetPayload(target: Target, panels: readonly PanelAxes[]): TargetPayload {
  switch (target.kind) {
    case "item": {
      const { provenance } = target;
      return {
        kind: "item",
        mark: target.mark,
        markId: target.markId ?? null,
        item: target.item,
        series: target.series ?? null,
        row: target.row ?? null,
        panel: target.panel,
        box: { ...target.box },
        ...(provenance && {
          provenance: {
            groups: provenance.groups.map((group) => ({ ...group })),
            condition: provenance.condition,
            source: provenance.source
              ? { table: provenance.source.table ?? null, condition: provenance.source.condition }
              : null,
          },
        }),
      };
    }
    case "axisLabel":
      return {
        kind: "axisLabel",
        panel: target.panel,
        scale: target.scale,
        layer: target.layer,
        value: target.value,
        time: axisOf(panels, target.panel, target.scale) === "time",
        category: target.category ?? null,
        text: target.text,
        box: { ...target.box },
      };
    case "legendEntry":
      return {
        kind: "legendEntry",
        key: target.key,
        label: target.label,
        panel: target.panel ?? null,
        references: target.references.map((reference) =>
          "series" in reference ? { ...reference } : { ...reference, item: [...reference.item] },
        ),
      };
    case "plot":
      return { kind: "plot", panel: target.panel };
  }
}

/** The type of a panel's axis (`undefined` for none). */
function axisOf(
  panels: readonly PanelAxes[],
  panel: string | undefined,
  axis: string,
): AxisInfo["type"] | undefined {
  const at = panels.find(({ key }) => key === (panel ?? "")) ?? panels[0];
  return axis === "x" || axis === "y" || axis === "yRight"
    ? at?.[axis]?.type
    : at?.yAxes?.[axis]?.type;
}

/** A range's ends as Python reads them: on category axes, labels. */
function ends(
  range: Range | null,
  scale: Pick<AxisInfo, "type" | "categories"> | undefined,
): Ends | null {
  if (!range) return null;
  const categories = scale?.type === "band" ? scale.categories : undefined;
  if (categories) return [label(categories, range[0]), label(categories, range[1])];
  return [range[0], range[1]];
}

/** A range from Python as the chart takes it: category labels become band indices, or null when gone. */
function chartRange(range: Ends | null, scale: AxisInfo | undefined): Range | null {
  if (!range) return null;
  const [start, end] = range;
  if (typeof start === "number" && typeof end === "number") return [start, end];
  const categories = scale?.categories ?? [];
  const at = (end: string | number | null) => categories.indexOf(end === null ? null : String(end));
  const from = at(start);
  const to = at(end);
  return from >= 0 && to >= 0 ? [from, to] : null;
}

/** The category at a band index (null: the missing category's band); the index as text past the bands. */
function label(categories: readonly (string | null)[], index: number): string | null {
  const at = Math.round(index);
  return at >= 0 && at < categories.length ? categories[at]! : String(index);
}

/** JSON has no NaN or infinities; missing values travel as null. */
function finite(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}
