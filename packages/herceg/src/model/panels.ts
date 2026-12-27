// Subplots: a chart drawn in several panels, each with the marks that name it
// in their `panel` option, placed by a layout of grids (layout/compile.ts,
// layout/grid.ts) and insets (layout/insets.ts). A chart's `panels` option
// holds a Panels; charts without one never load this module. Marks keep
// their place in the chart's one list of marks, so their identity, colors,
// and legend state do not depend on the panel they draw in.

import type { AxisOptions, PanelOptions } from "../guides/options.ts";
import { type CompiledLayout, compileLayout, scopeGroups } from "../layout/compile.ts";
import { type LayoutOptions, normalizeLayout } from "../layout/options.ts";
import { aligned } from "../layout/place.ts";
import type { MeasureText } from "../layout/text.ts";
import type { LayoutMark } from "../marks/layout-mark.ts";
import type { BandContext, ChartBands, Mark } from "../marks/mark.ts";
import type { HeaderGuide, Rect } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { LayoutSpec, ScaleScope, ViewLimitsSpec } from "../spec/spec.ts";
import type { TextPaint } from "../style/style.ts";
import type { AxisType } from "./axis.ts";
import { Cells } from "./cells.ts";
import type { MarkSeries } from "./inspect.ts";
import { HiddenKeys, type PanelVisibility } from "./legend.ts";
import type { Say } from "./messages.ts";
import type { InteractionConfig } from "./model.ts";
import { panelInteraction } from "./panel-interaction.ts";
import {
  type AnnotatedPanel,
  across,
  annotations,
  axisAt,
  chartAxis,
  checkLayouts,
  type DescribeAnnotation,
  groups,
  hasValueAxis,
  headerGuides,
  instanceIn,
  type LayoutConfig,
  lowestWithAxes,
  namedList,
  onAxis,
  ownAxis,
  type PanelAxis,
  PanelBands,
  type PanelChart,
  type PanelGrid,
  type PanelLayout,
  type PanelPlacement,
  type PanelSplit,
  type PanelSplitter,
  type ScaleGroups,
  typedGroups,
} from "./panel-layout.ts";
import { PanelLegends, panelVisibility } from "./panel-legends.ts";
import {
  listedCategories,
  mixedPanels,
  type ScaledConfig,
  type Scopes,
  scopesOf,
} from "./scales.ts";
import { STATE_SCOPES } from "./state-scopes.ts";
import { titleText } from "./titles.ts";

/** The `panel` that draws a mark in every panel. */
export const EVERY_PANEL = "*";

/** Ids of functions in settings, so that settings compare them by identity. */
const functionIds = new WeakMap<object, number>();
let lastFunctionId = 0;
function functionId(value: object): number {
  let id = functionIds.get(value);
  if (id === undefined) {
    id = ++lastFunctionId;
    functionIds.set(value, id);
  }
  return id;
}

/**
 * Subplots for a chart's `panels` option: panels placed by a layout (one
 * column of them, in order, by default), each drawing the marks whose
 * `panel` names it, and marks with `panel: "*"` in all of them. Each panel
 * has scales of its own unless a scale's `scope` shares them. A panel may
 * change the chart's `x` and `y` settings for its own axes. A layout mark (a
 * pie) has the panel it names to itself, without axes.
 *
 * Give the panels as a list, with a layout naming them by id, or as a
 * layout giving each panel's settings where it goes (see herceg/layout):
 *
 * ```ts
 * createChart(element, {
 *   marks: [
 *     line(metrics, { x: "time", y: "latency", panel: "latency" }),
 *     bar(metrics, { x: "time", y: "requests", panel: "traffic" }),
 *     rule({ x: deployedAt, panel: "*" }),
 *   ],
 *   panels: panels([
 *     { id: "latency", title: "Latency", y: { title: "ms" } },
 *     { id: "traffic", title: "Requests" },
 *   ]),
 * });
 * ```
 */
export function panels(list: readonly PanelOptions[], layout?: LayoutOptions): Panels;
export function panels(layout: LayoutOptions): Panels;
export function panels(
  first: readonly PanelOptions[] | LayoutOptions,
  layout?: LayoutOptions,
): Panels {
  return Array.isArray(first)
    ? new Panels(first as readonly PanelOptions[], layout)
    : new Panels([], first as LayoutOptions);
}

export class Panels implements PanelLayout {
  /** Subplots' own axes come and go with them. */
  readonly stateScopes = STATE_SCOPES;
  readonly instanceOf = instanceIn;
  readonly across = across;
  /** The panels, in the order the layout draws and reads them. */
  readonly list: readonly PanelOptions[];
  /** The panels in the order the configuration lists them, which paths name (`panels[1]`). */
  readonly declared: readonly PanelOptions[];
  /** The layout as the spec writes it, with every panel's id. */
  readonly layout: LayoutSpec | undefined;
  readonly #compiled: CompiledLayout;
  /** `listed`'s last order of each axis, with the chart settings and marks it was merged for. */
  #listed: Partial<
    Record<
      "x" | "y",
      [AxisOptions | undefined, readonly Mark[], readonly (string | null)[] | undefined]
    >
  > = {};
  /** Where its panels go, scene after scene, in the one chart drawing them (see `forChart`). */
  readonly #cells: Cells;

  /** The panels of `list` placed by `layout`; or `from`'s, for one chart of its own. */
  constructor(list: readonly PanelOptions[], layout?: LayoutOptions, from?: Panels) {
    if (from) {
      this.list = from.list;
      this.declared = from.declared;
      this.layout = from.layout;
      this.#compiled = from.#compiled;
      this.#cells = from.#newCells();
      return;
    }
    const normal = normalizeLayout(list, layout);
    if (normal.list.length === 0)
      throw new RangeError("panels: expected at least one panel; give a list or a layout of them");
    const ids = new Set<string>();
    for (const [i, { id }] of normal.list.entries()) {
      if (typeof id !== "string" || id === "" || id === EVERY_PANEL)
        throw new TypeError(
          `panels[${i}].id: expected a name other than "" and "*"; received ${JSON.stringify(id)}`,
        );
      if (ids.has(id)) throw new TypeError(`panels[${i}].id: "${id}" names two panels`);
      ids.add(id);
    }
    this.#compiled = compileLayout(
      normal.layout,
      normal.list.map(({ id }) => id),
    );
    const byId = new Map(normal.list.map((panel) => [panel.id, panel]));
    this.list = this.#compiled.order.map((id) => byId.get(id)!);
    this.declared = normal.list;
    this.layout = normal.layout;
    this.#cells = this.#newCells();
  }

  #newCells(): Cells {
    return new Cells(
      this.#compiled,
      this.list.map(({ title }) => title !== undefined),
    );
  }

  /**
   * The panels as one chart draws them: the compiled layout shared, and
   * where its panels went (the margins it keeps) that chart's alone, so a
   * configuration given to several charts lays each out as if alone.
   */
  forChart(): Panels {
    return new Panels([], undefined, this);
  }

  /** @internal */
  saveMargins(): () => void {
    return this.#cells.saveMargins();
  }

  placement(_split: PanelSplit, grid: PanelGrid): PanelPlacement {
    return this.#cells.placement(grid);
  }

  /** What lists subplots in panels' legends, for the guide compiler. */
  get panelLegends(): typeof PanelLegends {
    return PanelLegends;
  }

  coveredAt(key: string, x: number, y: number): boolean {
    return this.#cells.coveredAt(key, x, y);
  }

  /**
   * What hiding (or showing, `visible`) series and items `keys` makes of
   * what panels' legends set (`panelVisibility`), in panel `panel` or in
   * every panel.
   */
  visibility(
    hidden: HiddenKeys,
    keys: readonly string[],
    visible: boolean,
    panel: string | undefined,
  ): Map<string, Map<string, boolean>> {
    if (panel !== undefined && !this.list.some(({ id }) => id === panel))
      throw new RangeError(`setVisibility panel: no panel "${panel}"`);
    return panelVisibility(hidden, keys, visible, panel);
  }

  /**
   * What is hidden in panel `panel` (the chart's own and what its legend
   * changed there); undefined without a panel, for the chart's.
   */
  hiddenKeys(hidden: HiddenKeys, panel: string | undefined): string[] | undefined {
    if (panel === undefined) return undefined;
    if (!this.list.some(({ id }) => id === panel))
      throw new RangeError(`getHiddenKeys panel: no panel "${panel}"`);
    const keys = new Set([...hidden, ...(hidden.panels.get(panel)?.keys() ?? [])]);
    // What series stand for is hidden there when all of them are: whether
    // all are, by identity, in one pass over the series.
    const all = new Map<string, boolean>();
    for (const [s, identity] of hidden.groups)
      if (keys.has(identity))
        all.set(identity, (all.get(identity) ?? true) && hidden.hiddenIn(s, panel));
    return [...keys].filter((key) => all.get(key) ?? hidden.hiddenIn(key, panel));
  }

  /**
   * What a scene draws as hidden in panel `panel` (see `HiddenKeys.snapshot`),
   * where its legend showed or hid series or what they stand for unlike the
   * chart; undefined where it did not.
   */
  snapshot(hidden: HiddenKeys, panel: string): ReadonlySet<string> | undefined {
    return hidden.panels.has(panel) ? new PanelKeys(hidden, panel) : undefined;
  }

  /**
   * What panels' legends set (`panels`), of panels the chart still has and
   * of keys `keeps` keeps (those of marks it still draws); undefined when
   * that is all of it.
   */
  prune(
    panels: ReadonlyMap<string, ReadonlyMap<string, boolean>>,
    keeps: (key: string) => boolean,
  ): Map<string, Map<string, boolean>> | undefined {
    let changed = false;
    const out = new Map<string, Map<string, boolean>>();
    for (const [panel, own] of panels) {
      const kept = this.list.some(({ id }) => id === panel)
        ? new Map([...own].filter(([key]) => keeps(key)))
        : new Map<string, boolean>();
      if (kept.size !== own.size) changed = true;
      if (kept.size > 0) out.set(panel, kept);
    }
    return changed ? out : undefined;
  }

  /**
   * The interaction settings of panel `key`: its own (`PanelSpec.interaction`)
   * over the chart's, `chart` (see `panelInteraction`); the chart's for a
   * panel without its own.
   */
  interactionOf(chart: InteractionConfig | undefined, key: string): InteractionConfig | undefined {
    return panelInteraction(chart, this.list.find(({ id }) => id === key)?.interaction);
  }

  /**
   * What `panels` (as a visibility event gives them) says panels' legends
   * hid and showed, as `setHiddenKeys` sets it: `was`, what they hide now,
   * when it says the same. Throws for a panel the chart has not.
   */
  own(
    panels: PanelVisibility,
    was: Map<string, Map<string, boolean>>,
  ): Map<string, Map<string, boolean>> {
    const own = new Map<string, Map<string, boolean>>();
    for (const [panel, { hidden, shown }] of Object.entries(panels)) {
      if (!this.list.some(({ id }) => id === panel))
        throw new ChartError({
          code: "unknown-reference",
          path: "panels",
          panel,
          message: `setHiddenKeys panels: no panel ${JSON.stringify(panel)}; name one of ${this.list.map(({ id }) => JSON.stringify(id)).join(", ")}`,
        });
      const set = new Map<string, boolean>();
      for (const key of hidden) set.set(key, true);
      for (const key of shown) set.set(key, false);
      if (set.size) own.set(panel, set);
    }
    const same =
      own.size === was.size &&
      [...own].every(([panel, set]) => {
        const before = was.get(panel);
        return (
          before?.size === set.size && [...set].every(([key, hide]) => before.get(key) === hide)
        );
      });
    return same ? was : own;
  }

  /** The type subplot `key`'s own settings give its `axis`, if any. */
  typeOf(key: string | undefined, axis: PanelAxis): AxisType | undefined {
    return ownAxis(
      this.list.find(({ id }) => id === key),
      axis,
    )?.type;
  }

  /** The `panels` of a visibility event: by panel, the keys its legend hid and showed there. */
  overrides(panels: ReadonlyMap<string, ReadonlyMap<string, boolean>>): {
    panels?: Record<string, { hidden: string[]; shown: string[] }>;
  } {
    if (panels.size === 0) return {};
    const own = (map: ReadonlyMap<string, boolean>, hide: boolean) =>
      [...map].flatMap(([key, hidden]) => (hidden === hide ? [key] : []));
    return {
      panels: Object.fromEntries(
        [...panels].map(([key, map]) => [key, { hidden: own(map, true), shown: own(map, false) }]),
      ),
    };
  }

  /** Whether panels are drawn over others: insets, whose scales are their own unless a scope names them. */
  get insets(): boolean {
    return this.#compiled.places.some(({ inset }) => inset);
  }

  /** The id of the panel inset `id` is drawn over; undefined for panels in cells. */
  parentKey(id: string): string | undefined {
    const parent = this.#compiled.places[this.#compiled.order.indexOf(id)]?.parent;
    return parent === undefined ? undefined : this.#compiled.order[parent];
  }

  /** The panel inset `i` is drawn over; undefined for panels in cells. */
  parentOf(i: number): number | undefined {
    return this.#compiled.places[i]!.parent;
  }

  scopes(config: ScaledConfig): Scopes {
    return scopesOf(config, "panel");
  }

  /** Every panel's instance of a scale under `scope`, numbered in order (see `scopeGroups`). */
  groupsOf(scope: ScaleScope, axis: PanelAxis): number[] {
    return scopeGroups(this.#compiled, scope, `chart ${axis}.scope`);
  }

  instances(scope: ScaleScope | undefined, _split: PanelSplit, _columns: number, path: string) {
    return scopeGroups(this.#compiled, scope ?? "panel", path);
  }

  mixed(numbers: Mark, categories: Mark, scale: string): Error {
    return mixedPanels(numbers, categories, scale, panelOf);
  }

  /**
   * Rejects marks that name no panel or an unknown one, marks sharing a
   * panel with a layout mark, which has it to itself (a map's layers are
   * one mark), and panels sharing a scale but setting it up, or limiting
   * its views, otherwise. Returns the layout marks drawn.
   */
  check(marks: readonly Mark[], options: LayoutConfig, given: readonly LayoutMark[]): LayoutMark[] {
    const ids = new Set(this.list.map(({ id }) => id));
    const unknown = (mark: Mark | LayoutMark, panel: string) => {
      const index = (options.marks as readonly unknown[]).indexOf(mark);
      return new ChartError({
        code: "unknown-reference",
        path: `marks[${index}].panel`,
        mark: mark.spec.id ?? index,
        message: `${mark.spec.type} panel: no panel "${panel}"; name one of ${[...ids].map((id) => `"${id}"`).join(", ")}`,
      });
    };
    checkLayouts(given, true);
    for (const mark of given) {
      const { panel } = mark.spec;
      if (panel !== undefined && panel !== EVERY_PANEL && !ids.has(panel))
        throw unknown(mark, panel);
    }
    const layouts = given[0] ? given[0].views.inPanels(given, options, true) : [];
    // The panels layout marks have to themselves.
    const held = new Map<string, string>();
    for (const mark of layouts) {
      const { type, panel } = mark.spec;
      if (panel === undefined || panel === EVERY_PANEL)
        throw new Error(
          `${type} panel: expected the id of the panel it draws in; received ${JSON.stringify(panel) ?? "none"}`,
        );
      if (!ids.has(panel)) throw unknown(mark, panel);
      const other = held.get(panel);
      if (other)
        throw new Error(
          `${type} panel: a ${other} mark has panel "${panel}" too; give each a panel of its own`,
        );
      held.set(panel, type);
    }
    if (layouts[0])
      layouts[0].views.interactions(
        layouts,
        options,
        held.size < this.list.length,
        given[0]!.spec.type,
      );
    // A subplot's own settings, by what it draws.
    for (const [i, { id, interaction }] of this.list.entries()) {
      const mark = layouts.find(({ spec }) => spec.panel === id);
      if (mark && interaction)
        mark.views.interactions(
          [mark],
          { interaction },
          false,
          mark.spec.type,
          `${this.path(i)}.interaction`,
        );
    }
    for (const [i, { id, x, y, yRight }] of this.list.entries())
      if (held.has(id) && (x || y || yRight))
        throw new Error(
          `${this.path(i)}: the ${held.get(id)} mark it draws has no axes; drop its x, y, and yRight`,
        );
    for (const [i, panel] of this.list.entries())
      if (panel.camera && !layouts.some((mark) => mark.spec.panel === panel.id && mark.camera))
        throw new Error(
          `${this.path(i)}.camera: panel "${panel.id}" has no 3D marks; drop camera or add a 3D mark`,
        );
    const [first] = held;
    for (const mark of marks) {
      const { type, panel } = mark.spec;
      if (panel === undefined)
        throw new Error(`${type} panel: missing; give the id of a panel, or "*" for every panel`);
      if (panel !== EVERY_PANEL && !ids.has(panel)) throw unknown(mark, panel);
      if (panel === EVERY_PANEL && first)
        throw new Error(
          `${type} panel: "*" would draw in panel "${first[0]}", which a ${first[1]} mark has to itself; give the id of a panel with axes`,
        );
    }
    // Beside a layout mark in its panel, marks placed by its items or in pixels;
    // in panels with axes, none by items.
    for (const mark of marks) {
      const followed = held.has(mark.spec.panel!) ? undefined : mark.follows?.[0];
      const owner = followed && layouts.find(({ spec }) => spec.id === followed);
      if (owner)
        throw new Error(
          `${mark.spec.type} item mark: "${followed}" is drawn in panel "${owner.spec.panel}"; draw the ${mark.spec.type} there`,
        );
    }
    for (const layout of layouts) {
      const beside = marks.filter((mark) => mark.spec.panel === layout.spec.panel);
      if (beside.length > 0)
        layout.views.decorations(beside, [layout], options.marks, layout.spec.panel);
    }
    const scopes = this.scopes(options);
    this.#agree("x", marks, scopes.x, options, held);
    this.#agree("y", marks, scopes.y, options, held);
    this.#agree("yRight", marks, scopes.yRight, options, held);
    for (const { name, scope } of options.yAxes ?? [])
      this.#agree(name, marks, scope ?? scopes.y, options, held);
    for (const mark of marks)
      if (mark.spec.panel === EVERY_PANEL)
        for (const axis of mark.readsLog ?? []) {
          const [log, other] = [true, false].map((log) =>
            this.list.find(
              ({ id }) => ((this.typeOf(id, axis) ?? options[axis]?.type) === "log") === log,
            ),
          );
          if (log && other)
            throw new Error(
              `${mark.spec.type} panel: "*" places its rows once for every panel, but the ${axis} axis is log in panel "${log.id}" and not in "${other.id}"; give each panel a mark of its own, or the same ${axis} type to both`,
            );
        }
    return layouts;
  }

  /**
   * Subplot `panel`'s own settings of axis `axis`, and where messages say
   * they are ("panels[0].yAxes["rate"]"): the guide compiler's, which
   * imports no layout code.
   */
  ownAxis(panel: PanelOptions, axis: PanelAxis): AxisOptions | undefined {
    return ownAxis(panel, axis);
  }

  axisAt(panel: PanelOptions, axis: PanelAxis): string {
    return axisAt(`panels[${this.declared.indexOf(panel)}]`, axis);
  }

  /** How messages name panel `i` of `list`: by where the configuration lists it. */
  path(i: number): string {
    return `panels[${this.declared.indexOf(this.list[i]!)}]`;
  }

  /** Panels draw their marks whole. */
  splits(): boolean {
    return false;
  }

  /**
   * See `PanelLayout.syncedY`: nowhere without a key, as which instance a
   * channel naming no panel lands on (insets', panels of layout marks
   * aside) only a scene resolves.
   */
  syncedY(key: string | undefined, marks: readonly Mark[]): "y" | "yRight" | undefined {
    return key === undefined ? undefined : this.#draws("y", key, marks) ? "y" : "yRight";
  }

  /**
   * Panels sharing a scale must agree on how it is set up: as the chart's
   * settings with their own, and for y with the type their marks on that
   * side give. An x scale takes the chart's type unless they set one. They
   * share its views, and so must agree on its limits too. Titles, `show`,
   * and grid lines are each panel's own. Panels a layout mark has (`held`)
   * have no axes, and panels without marks on the right axis none there,
   * and so nothing to agree on.
   */
  #agree(
    axis: PanelAxis,
    marks: readonly Mark[],
    scope: ScaleScope,
    options: LayoutConfig,
    held: ReadonlyMap<string, string>,
  ): void {
    if (scope === "panel") return;
    const chart = chartAxis(options, axis);
    const groupOf = this.groupsOf(scope, axis);
    const first = new Map<number, string>();
    const bounds = new Map<number, [limits: string, at: number]>();
    const x = axis === "x";
    const name = x
      ? "an x"
      : axis === "y"
        ? "a y"
        : axis === "yRight"
          ? "a right y"
          : "the value axis's";
    this.list.forEach(({ id, interaction }, i) => {
      if (held.has(id)) return;
      const spec = this.panelAxis(axis, i, chart);
      const inPanel = marks.filter(({ spec }) => spec.panel === id || spec.panel === EVERY_PANEL);
      // Panels without the axis (as the chart draws them) have nothing to agree on.
      if (!x && !hasValueAxis(inPanel, axis)) return;
      const drawn = inPanel.filter((mark) => onAxis(mark, axis));
      const type = spec?.type ?? (x ? undefined : typeOf(drawn, "y"));
      const { domain, order, zero, nice, ticks, format, tooltipFormat } = spec ?? {};
      const policy = JSON.stringify(
        [type, domain, order, zero, nice, ticks, format, tooltipFormat],
        // Tick generators and formatters agree when they are the same function.
        (_, value) => (typeof value === "function" ? `function ${functionId(value)}` : value),
      );
      const seen = first.get(groupOf[i]!);
      if (seen === undefined) first.set(groupOf[i]!, policy);
      else if (seen !== policy)
        throw new Error(
          `${axisAt(this.path(i), axis)}: shares ${name} scale with others but differs in type, domain, order, zero, nice, ticks, format, or tooltipFormat; match them`,
        );
      const builtin = x || axis === "y" || axis === "yRight";
      const own = (limits: ViewLimitsSpec | undefined) =>
        builtin
          ? limits?.[axis]
          : limits?.yAxes && Object.hasOwn(limits.yAxes, axis)
            ? limits.yAxes[axis]
            : undefined;
      const limits = JSON.stringify(
        own(panelInteraction(options.interaction, interaction)?.limits) ?? null,
      );
      const bounded = bounds.get(groupOf[i]!);
      if (!bounded) bounds.set(groupOf[i]!, [limits, i]);
      else if (bounded[0] !== limits) {
        // Named at the panel that limits it otherwise: this one, or the first.
        const at = own(interaction?.limits) !== undefined ? i : bounded[1];
        throw new Error(
          `${this.path(at)}.interaction.limits.${builtin ? axis : `yAxes[${JSON.stringify(axis)}]`}: shares ${name} scale with others but limits its views otherwise; give the panels sharing it the same limits`,
        );
      }
    });
  }

  /** A chart's splitter, which keeps its panels' categories (see PanelBands). */
  splitter(): PanelSplitter {
    const placed = new PanelBands();
    return {
      split: (base, chart, bands, context) => this.#split(base, chart, bands, context, placed),
    };
  }

  /** Every mark in the panels it names, with all of its series there; layout marks alone. */
  #split(
    base: readonly MarkSeries[],
    chart: PanelChart,
    bands: ChartBands,
    context: BandContext,
    placed: PanelBands,
  ): PanelSplit {
    const members = this.list.map(({ id }) =>
      base.map(({ mark }) => mark.spec.panel === id || mark.spec.panel === EVERY_PANEL),
    );
    // What names a panel for people (its title, or its id): an inset's says which panel it is over.
    const labels = this.list.map(({ id, title }) => titleText(title) ?? id);
    const split: PanelSplit = {
      keys: this.list.map(({ id }) => id),
      values: labels.map((label, i) => {
        const parent = this.parentOf(i);
        return [
          parent === undefined
            ? label
            : chart.say("insetOf", "{name}, inset of {panel}", {
                name: label,
                panel: labels[parent]!,
              }),
        ];
      }),
      dimensions: [],
      panels: members.map((drawn, p) =>
        base.map(({ mark, series, inPanel }, m) => ({
          mark,
          series: drawn[m] ? (inPanel?.(this.list[p]!.id) ?? series) : [],
        })),
      ),
      members,
      all: [...base],
    };
    const { marks } = chart.config;
    const items = this.list.map(({ id }) => {
      const mark = chart.layouts.find(({ spec }) => spec.panel === id);
      return mark && { mark, index: mark.indices?.[0] ?? marks.indexOf(mark), rows: undefined };
    });
    if (items.some(Boolean)) split.items = items;
    const drawing = base.map(({ mark }) => mark);
    placed.place(
      split,
      (scope, axis) => this.groupsOf(scope, axis),
      bands,
      this.scopes(chart.config),
      context,
      (axis, p) => {
        if (!this.#draws(axis, this.list[p]!.id, drawing)) return undefined;
        const spec = this.panelAxis(axis, p, chart.config[axis]);
        const categories = listedCategories(spec?.domain);
        const rows = spec?.order === "rows";
        const own = this.list[p]?.[axis];
        const path =
          own?.domain !== undefined || own?.order !== undefined
            ? `${this.path(p)}.${axis}`
            : `chart ${axis}`;
        return categories || rows ? { categories, rows, path } : undefined;
      },
    );
    return split;
  }

  grid(split: PanelSplit, lineHeight: number): PanelGrid {
    // Titles' lines are in `lineHeight`: the model measures them.
    const titled = this.list.some(({ title }) => title);
    return {
      ...lowestWithAxes(split, 1),
      columns: 1,
      rows: 1,
      header: titled ? lineHeight + 4 : 0,
      columnHeader: 0,
      rowHeader: 0,
    };
  }

  /** A panel's title above it (and its legends there), at the start of its plot's width unless its paint's `align` says. */
  headers(
    index: number,
    _values: readonly (string | null)[],
    _row: number,
    _column: number,
    plot: Rect,
    grid: PanelGrid,
    paint: TextPaint,
    _aside: number,
    surface: string,
    measure: MeasureText,
    key: string,
  ): HeaderGuide[] {
    const title = titleText(this.list[index]?.title);
    if (!grid.header || !title) return [];
    return headerGuides(key, paint, surface, measure, (fit) => {
      const { at, anchor } = aligned(paint.align ?? "start", plot.x, plot.width);
      const y = plot.y - this.#cells.lift(index) - grid.header / 2;
      return [{ text: fit(title, plot.width), x: at, y, anchor, angle: 0 }];
    });
  }

  /**
   * Whether the scale of `axis` that marks of subplot `panel` draw on lists
   * null, reserving the missing category's band there (see
   * `BandContext.reserves`): the list of any subplot sharing that instance
   * of it under `scope`, as each subplot sets it over the chart's (`chart`);
   * for the union of a repeated mark's series, any subplot's. Panel copies
   * resolve their own eligibility before their bands are collected.
   */
  reserves(
    axis: "x" | "y",
    panel: string | undefined,
    scope: ScaleScope,
    chart: AxisOptions | undefined,
  ): boolean {
    const groups = this.groupsOf(scope, axis);
    const at = this.list.findIndex(({ id }) => id === panel);
    return this.list.some(
      (_, i) =>
        (at < 0 || groups[i] === groups[at]) &&
        !!listedCategories(this.panelAxis(axis, i, chart)?.domain)?.includes(null),
    );
  }

  /**
   * The categories the `domain`s of `axis` list, in one order: the chart's
   * (`chart`), unless every panel drawing `axis` sets a band order of its
   * own, then those the own axes of panels drawing `axis` add (of `marks`).
   * The order keeps each list's, taking the category listed first where
   * the lists leave a choice; lists that order two categories both ways
   * are refused. Merged once for each `chart` and `marks` given.
   */
  listed(
    axis: "x" | "y",
    chart: AxisOptions | undefined,
    marks: readonly Mark[],
  ): readonly (string | null)[] | undefined {
    const kept = this.#listed[axis];
    if (kept && kept[0] === chart && kept[1] === marks) return kept[2];
    const own = this.declared.map((panel) =>
      this.#draws(axis, panel.id, marks) ? panel[axis] : undefined,
    );
    const inherited = this.declared.some(
      (panel, i) =>
        this.#draws(axis, panel.id, marks) &&
        own[i]?.domain === undefined &&
        own[i]?.order === undefined,
    );
    const lists = [inherited ? chart : undefined, ...own]
      .map((spec) => listedCategories(spec?.domain))
      .filter((list) => list !== undefined);
    let order: readonly (string | null)[] | undefined = lists[0];
    if (lists.length > 1) {
      // Each category, in order of first appearance, with those listed right
      // after it and how many distinct ones are listed right before it.
      const next = new Map<string | null, Set<string | null>>();
      const before = new Map<string | null, number>();
      for (const list of lists) {
        let last: string | null | undefined;
        for (const category of new Set(list)) {
          if (!next.has(category)) {
            next.set(category, new Set());
            before.set(category, 0);
          }
          const after = last === undefined ? undefined : next.get(last)!;
          if (after && !after.has(category)) {
            after.add(category);
            before.set(category, before.get(category)! + 1);
          }
          last = category;
        }
      }
      const merged: (string | null)[] = [];
      const pending = [...next.keys()];
      while (pending.length > 0) {
        const at = pending.findIndex((category) => before.get(category) === 0);
        if (at < 0) {
          const [first, second] = conflict(pending, next);
          throw new Error(
            `panels: the ${axis} domains list ${JSON.stringify(first)} before ${JSON.stringify(second)} and after it; list the categories in one order`,
          );
        }
        const [category] = pending.splice(at, 1) as [string | null];
        merged.push(category);
        for (const after of next.get(category)!) before.set(after, before.get(after)! - 1);
      }
      order = merged;
    }
    this.#listed[axis] = [chart, marks, order];
    return order;
  }

  /**
   * Whether panel `id` draws `axis` with `marks`: every panel draws x, and
   * those with marks on the left y (categories are on the left only), as
   * `#agree` reads them.
   */
  #draws(axis: "x" | "y", id: string, marks: readonly Mark[]): boolean {
    if (axis === "x") return true;
    return hasValueAxis(
      marks.filter(({ spec }) => spec.panel === id || spec.panel === EVERY_PANEL),
      "y",
    );
  }

  firstOn(axis: PanelAxis, split: PanelSplit): number {
    return groups(new Array<number>(split.panels.length).fill(0), split, axis).first[0]!;
  }

  /**
   * The chart's `x`, `y`, or `yRight`, with the panel's own settings in
   * place of its; a panel's `domain` or `order`, the band order, in place of both.
   */
  panelAxis(
    axis: PanelAxis,
    index: number,
    chart: AxisOptions | undefined,
  ): AxisOptions | undefined {
    const own = ownAxis(this.list[index], axis);
    if (!own) return chart;
    if (own.domain === undefined && own.order === undefined) return { ...chart, ...own };
    const { domain: _, order: __, ...rest } = chart ?? {};
    return { ...rest, ...own };
  }

  /**
   * Whether every subplot drawing `axis` with `marks` orders its bands by
   * rows, as it sets them over the chart's (`chart`): then the chart's
   * bands are in rows' order too (see `PanelBands` for each subplot's own).
   */
  ordersRows(axis: "x" | "y", chart: AxisOptions | undefined, marks: readonly Mark[]): boolean {
    const drawing = this.list.flatMap((panel, i) =>
      this.#draws(axis, panel.id, marks) ? [i] : [],
    );
    return (
      drawing.length > 0 && drawing.every((i) => this.panelAxis(axis, i, chart)?.order === "rows")
    );
  }

  /**
   * A group's axis is its first panel's, which the others agree with (see
   * `check`), of the type the marks its panels draw give unless that panel
   * sets one: categories in one subplot leave another's scale alone.
   */
  groups(
    scope: ScaleScope,
    split: PanelSplit,
    _columns: number,
    axis: PanelAxis,
    chart: AxisOptions | undefined,
  ): ScaleGroups {
    const found = groups(this.groupsOf(scope, axis), split, axis);
    return typedGroups(found, axis, (g) => this.panelAxis(axis, found.first[g]!, chart), panelOf);
  }

  annotations(
    _views: readonly AnnotatedPanel[],
    all: readonly AnnotatedPanel[],
    marks: readonly Mark[],
    describe: DescribeAnnotation,
    panel?: string,
  ): string[] {
    return annotations(all, marks, describe, true, panel);
  }

  describe(labels: readonly string[], max: number, say: Say): string {
    return say("panels", "Panels: {list}.", { list: namedList(labels, max, ", ", say) });
  }
}

/** A time axis when marks place times along `axis`; else a linear one. */
function typeOf(marks: readonly Mark[], axis: "x" | "y"): AxisType {
  return marks.some((mark) => mark.channelKind(axis) === "time") ? "time" : "linear";
}

/** The one panel a mark draws in, for errors; undefined for marks drawn in every panel. */
function panelOf({ spec }: Mark): string | undefined {
  return spec.panel === EVERY_PANEL ? undefined : spec.panel;
}

/**
 * What is hidden in a panel whose legend showed or hid things unlike the
 * chart, as `HiddenKeys.hiddenIn` says (a series' own setting there, then
 * what it stands for, then its mark's, then the chart's), of a copy taken
 * when the scene is made, so that what its frames find is what it drew;
 * as a set, the keys hidden there, row predicates among them.
 */
class PanelKeys extends Set<string> {
  readonly #in: (key: string) => boolean;

  constructor(hidden: HiddenKeys, panel: string) {
    super();
    const copy = new HiddenKeys();
    for (const key of hidden) copy.add(key);
    for (const [key, identity] of hidden.groups) copy.groups.set(key, identity);
    const own = new Map(hidden.panels.get(panel));
    copy.panels = new Map([[panel, own]]);
    this.#in = (key) => copy.hiddenIn(key, panel);
    for (const key of [...copy, ...copy.groups.keys(), ...own.keys()])
      if (this.#in(key)) super.add(key);
  }

  override has(key: string): boolean {
    return this.#in(key);
  }
}

/**
 * Two categories of a cycle among `pending`, the categories every one of
 * which has one of them listed right before it (see `Panels.listed`): the
 * first is listed right before the second, which the cycle lists before it.
 */
function conflict(
  pending: readonly (string | null)[],
  next: Map<string | null, Set<string | null>>,
): [string | null, string | null] {
  const before = new Map<string | null, string | null>();
  let at = pending[0]!;
  while (!before.has(at)) {
    const previous = pending.find((category) => next.get(category)!.has(at))!;
    before.set(at, previous);
    at = previous;
  }
  return [before.get(at)!, at];
}
