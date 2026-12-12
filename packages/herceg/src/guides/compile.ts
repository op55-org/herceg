// The guide compiler: plans what only charts asking for it need (see
// model/guides.ts). It plans the ticks and formats of axes whose settings
// ask for more than a count and Intl options, the axes `guides` lists, and
// legends and colorbars. A live chart loads it before drawing such a
// configuration; static output imports it.

import { formed, intlOptions } from "../format/patterns.ts";
import type { Mark } from "../marks/mark.ts";
import type { AxisContext } from "../model/axis.ts";
import type { CompiledAxes, CompiledGuides, GuideCompiler, GuideKit } from "../model/guides.ts";
import type { MarkSeries } from "../model/inspect.ts";
import type { ChartConfig } from "../model/model.ts";
import type { ScaleName } from "../model/scales.ts";
import type { AxisTitleSpec } from "../spec/encoding.ts";
import { compiledAxes, listedAxes } from "./axes.ts";
import { rowsOrder } from "./band-order.ts";
import { layCaption } from "./caption.ts";
import type { GuideFields } from "./fields.ts";
import { compiledLegends, plannedLegends } from "./legends.ts";
import { axisNameProblem, CHART_KEYS, chartKeyProblem, undeclaredProblem } from "./named-axes.ts";
import type { AxisOptions, Format } from "./options.ts";
import { axisPadding } from "./padding.ts";
import { type PaintPlan, planPanels } from "./paint.ts";
import { ownScales } from "./positions.ts";
import { countOf, finestOf, type LabelPolicy, stepsFiscal, tickPlanner, writer } from "./ticks.ts";

/**
 * Checks what scales, axes, and guides ask, as the validator checks a
 * spec: malformed settings, names of scales the chart lacks, and grid
 * lines along scales of the chart's own, which it does not draw.
 */
function checkSettings(kit: GuideKit, config: ChartConfig): void {
  // 3D boxes refuse their own axes' settings for good (marks/plot3d.ts): a
  // chart's when its marks are 3D, a panel's when its marks are.
  const boxes = config.marks.flatMap((mark) =>
    (mark as { dimensions?: number }).dimensions === 3 ? [mark.spec.panel] : [],
  );
  const gridZ = (grid: unknown) => (grid as { zIndex?: number } | undefined)?.zIndex;
  // A chart without panels whose marks are 3D: its x and y are its box's.
  const box = (name: string) =>
    !config.panels && boxes.length > 0 && (name === "x" || name === "y");
  // Scales first: the short forms hold their settings too, merged.
  const axes: [string, object | undefined][] = [
    ...Object.entries(config.scales ?? {}).flatMap(
      ([name, scale]): [string, object | undefined][] =>
        box(name) ? [] : [[scalePath(name), scale]],
    ),
    ...SCALES.flatMap((name): [string, object | undefined][] =>
      box(name) ? [] : [[name, config[name]]],
    ),
    ...(config.panels?.declared ?? []).flatMap((panel, i) =>
      boxes.includes(panel.id)
        ? []
        : SCALES.map((name): [string, object | undefined] => [`panels[${i}].${name}`, panel[name]]),
    ),
    ...(config.yAxes ?? []).map((axis, k): [string, object | undefined] => [`yAxes[${k}]`, axis]),
    ...(config.panels?.declared ?? []).flatMap((panel) =>
      Object.entries(panel.yAxes ?? {}).map(([name, axis]): [string, object | undefined] => [
        config.panels!.axisAt(panel, name),
        axis,
      ]),
    ),
  ];
  // Well formed first, as the validator checks a spec before what it
  // draws: what is malformed is refused for good.
  const malformed = (path: string, expected: string, value: unknown): never => {
    throw new kit.ChartError({
      code: "invalid-option",
      path,
      message: `chart ${path}: expected ${expected}; received ${typeof value === "number" ? value : JSON.stringify(value)}`,
    });
  };
  const pixels = (value: unknown) =>
    typeof value === "number" && value >= 0 && Number.isFinite(value);
  const checkGrid = (grid: unknown, path: string) => {
    const z = gridZ(grid);
    if (z !== undefined && !Number.isFinite(z))
      malformed(`${path}.grid.zIndex`, "a finite number", z);
  };
  for (const [path, settings] of axes) {
    const { grid, padding, order, domain, type } = (settings ?? {}) as Record<string, unknown>;
    checkGrid(grid, path);
    // The band order is a list or the rows', of categories.
    if (order !== undefined) {
      if (order !== "rows") malformed(`${path}.order`, '"rows"', order);
      const problem =
        domain !== undefined
          ? '"rows" orders bands by the rows, and domain lists them; give one'
          : type !== undefined &&
            `orders bands of categories, and a ${JSON.stringify(type)} axis has none; drop order`;
      if (problem)
        throw new kit.ChartError({
          code: "invalid-option",
          path: `${path}.order`,
          message: `chart ${path}.order: ${problem}`,
        });
    }
    if (typeof padding === "number") {
      if (!(padding >= 0 && padding < 0.5))
        malformed(`${path}.padding`, "a share of the domain from 0 up to 0.5, not 0.5", padding);
    } else if (padding && typeof padding === "object") {
      const { px } = padding as { px?: unknown };
      if (!pixels(px)) malformed(`${path}.padding.px`, "a number of at least 0", px);
    } else if (padding !== undefined && padding !== "auto")
      malformed(
        `${path}.padding`,
        '"auto", a share of the domain from 0 up to 0.5, or { px }',
        padding,
      );
  }
  // Waterfalls walk before panel bands are placed (facet.ts), so their
  // balances cannot follow an order a panel chooses for itself.
  const layout = config.facet ?? config.panels;
  if (layout)
    for (const mark of config.marks) {
      if (mark.spec.type !== "waterfall") continue;
      const axis = (mark as Mark).tooltip;
      if (axis !== "x" && axis !== "y") continue;
      if (
        (mark as Mark).channelKind(axis) !== "category" ||
        layout.scopes(config)[axis] === "chart"
      )
        continue;
      const chart = config[axis];
      const scale = config.scales?.[axis] as { order?: unknown } | undefined;
      const path = scale?.order !== undefined ? `scales.${axis}` : axis;
      const check = (order: unknown, at: string) => {
        if (order === "rows")
          throw new kit.ChartError({
            code: "unsupported",
            path: `${at}.order`,
            message: `chart ${at}.order: a waterfall's balances run in the chart's band order; use scope: "chart" or no order`,
          });
      };
      if (!config.panels) check(chart?.order, path);
      else
        config.panels.declared.forEach((panel, i) => {
          if (mark.spec.panel !== panel.id && mark.spec.panel !== "*") return;
          const own = panel[axis];
          if (own?.order !== undefined || own?.domain !== undefined)
            check(own.order, `panels[${i}].${axis}`);
          else check(chart?.order, path);
        });
    }
  config.guides?.forEach((guide, i) => {
    if (guide.type === "legend") return;
    if (guide.type === "axis") {
      if (typeof guide.scale !== "string")
        malformed(`guides[${i}].scale`, "a scale's name", guide.scale);
      checkGrid(guide.grid, `guides[${i}]`);
    }
    for (const [path, labels] of tickLabels(guide, `guides[${i}]`)) {
      const { gap, inside } = (labels || {}) as { gap?: unknown; inside?: unknown };
      if (gap !== undefined && !pixels(gap))
        malformed(`${path}.gap`, "a number of at least 0", gap);
      if (inside !== undefined && typeof inside !== "boolean")
        malformed(`${path}.inside`, "true or false", inside);
    }
  });
  config.guides?.forEach((guide, i) => {
    if (guide.type === "legend") return;
    const at = `guides[${i}]`;
    if (
      guide.type === "axis" &&
      !SCALES.includes(guide.scale as ScaleName) &&
      !config.yAxes?.some(({ name }) => name === guide.scale)
    ) {
      const named = config.scales?.[guide.scale];
      if (!["linear", "log", "time"].includes(named?.type as string) || "range" in named!)
        throw new kit.ChartError({
          code: "unknown-reference",
          path: `${at}.scale`,
          message: `chart ${at}.scale: the chart has no position scale "${guide.scale}"; name x, y, yRight, a value axis of its yAxes, or one of its scales of type "linear", "log", or "time"`,
        });
      // Grid lines follow x and y.
      if (guide.grid !== undefined && guide.grid !== false)
        throw new kit.ChartError({
          code: "unsupported",
          path: `${at}.grid`,
          message: `chart ${at}.grid: an axis of a scale of the chart's own draws no grid lines; drop grid`,
        });
    }
  });
}

/** A guide's tick labels and its layers', by their paths. */
function tickLabels(
  guide: { labels?: unknown; layers?: readonly { labels?: unknown }[] },
  at: string,
): [string, unknown][] {
  return [
    [`${at}.labels`, guide.labels],
    ...(guide.layers ?? []).map((layer, k): [string, unknown] => [
      `${at}.layers[${k}].labels`,
      layer.labels,
    ]),
  ];
}

/** The compiler, with the chart's code it uses (see `GuideKit`). */
export function guideCompiler(kit: GuideKit): GuideCompiler {
  return { compile: (config) => compile(kit, config) };
}

const SCALES: readonly ScaleName[] = ["x", "y", "yRight"];

function compile(kit: GuideKit, config: ChartConfig): CompiledGuides {
  // Where each setting that may need planning is, for messages: the same
  // value shows through a panel's axis, merged over the chart's.
  const paths = new WeakMap<object, string>();
  const note = (axis: object | undefined, path: string) => {
    for (const key of ["ticks", "format", "tooltipFormat"] as const) {
      const value = (axis as Record<string, unknown> | undefined)?.[key];
      if (typeof value === "object" || typeof value === "function")
        paths.set(value as object, `${path}.${key}`);
    }
  };
  for (const scale of SCALES) note(config[scale], scale);
  checkDeclarations(kit, config);
  config.yAxes?.forEach((axis, k) => {
    note(axis, `yAxes[${k}]`);
  });
  config.panels?.declared.forEach((panel) => {
    const names = [...SCALES, ...(config.yAxes?.map(({ name }) => name) ?? [])];
    for (const scale of names) {
      const own = config.panels!.ownAxis(panel, scale);
      const at = config.panels!.axisAt(panel, scale);
      note(own, at);
      if (typeof own?.title === "object")
        throw new Error(
          `chart ${at}.title: a subplot's own axis title is text; give text, or the title of parts on the chart's ${scale === "x" || scale === "y" || scale === "yRight" ? scale : `value axis ${JSON.stringify(scale)}`}`,
        );
    }
  });
  // The model merged `scales` into the short forms; their settings are named where they are set.
  const { scales } = config;
  // Other scales are the feature compiler's, which loads for them and
  // refuses those round 2 does not draw yet; channel scales have a range.
  for (const [name, scale] of Object.entries(scales ?? {}))
    if (
      !SCALES.includes(name as ScaleName) &&
      !["ordinal", "identity", "linear", "log", "time"].includes(scale?.type as string) &&
      !(scale && "range" in scale)
    )
      throw new Error(
        `chart scales.${name}: marks place values on x, y, and yRight; name one of those, or give type: "ordinal" for a scale of categories`,
      );
  for (const [name, scale] of Object.entries(scales ?? {})) note(scale, scalePath(name));
  checkSettings(kit, config);
  const displays = kit.loaded[2];
  const shown =
    config.fields &&
    displays?.chartFieldsOf(config.fields, kit, config.locale, config.timeZone ?? "local");
  const fields = shown && displays!.guideFields(config, shown, kit.scaleOfAxis);
  let read = titled(config, fields);
  // Listed axes: each scale's on its default side read as its short form.
  config.guides?.forEach((guide, i) => {
    note(guide, `guides[${i}]`);
  });
  // The titles the value axes of `yAxes` take where they give none: their
  // one data series' label, else their name (see `identify`).
  const defaults = new Map<string, string>();
  const listed = listedAxes(read, kit.alignsTickLabels(read), defaults);
  read = { ...read, ...listed.read };
  // One value axis of a panel draws its grid lines, as the guides leave
  // the settings, and a subplot's own settings choose.
  const named = read.yAxes;
  if (named?.length) {
    const names = ["y", "yRight", ...named.map(({ name }) => name)];
    const chart = (axis: string): readonly [AxisOptions | undefined, string] => {
      const k = named.findIndex(({ name }) => name === axis);
      const at = listed.grids.get(axis)?.slice("chart ".length);
      return k < 0 ? [read[axis as "y" | "yRight"], at ?? axis] : [named[k], at ?? `yAxes[${k}]`];
    };
    const refuse = (second: readonly [string, string] | undefined) => {
      if (second)
        throw new kit.ChartError({
          code: "invalid-option",
          path: second[0],
          message: `chart ${second[1]}`,
        });
    };
    const marks = config.marks as readonly Mark[];
    const panels = config.panels;
    if (!panels) refuse(secondGrid(kit, marks, names, chart));
    else
      panels.list.forEach((panel, i) => {
        const inPanel = marks.filter(({ spec }) => spec.panel === panel.id || spec.panel === "*");
        const settings = (axis: string) => {
          const [spec, at] = chart(axis);
          const own = panels.ownAxis(panel, axis)?.grid !== undefined;
          return [panels.panelAxis(axis, i, spec), own ? panels.axisAt(panel, axis) : at] as const;
        };
        refuse(secondGrid(kit, inPanel, names, settings, ` of panel ${JSON.stringify(panel.id)}`));
      });
  }
  // The scales whose tick labels have been written in lines, which plain axes lay out as listed ones.
  const lined = new Set<string>();
  let axes: CompiledAxes | undefined;
  // The label policy of the axis whose ticks the model plans for the
  // scale, where it has one of its own: an axis moved off the default side
  // leaves out repeats, as its other layers do, unless it says otherwise.
  const policyOf = (scale: string): LabelPolicy | undefined => {
    const axis = listed.axes.find((one) => one.scale === scale && one.layers[0]!.planned);
    const labels = axis?.layers[0]?.labels;
    if (!labels) return undefined;
    const duplicates = labels.duplicates ?? (axis.home ? undefined : "hide");
    return duplicates !== undefined || labels.context === false
      ? { duplicates, context: labels.context }
      : undefined;
  };
  const legends = plannedLegends(kit, read);
  const sourceOf = (scale: string, panel: number | undefined): AxisSource | undefined => {
    const panels = config.panels;
    return panels && panel !== undefined
      ? {
          path: panels.axisAt(panels.list[panel]!, scale),
          spec: panels.ownAxis(panels.list[panel]!, scale),
        }
      : undefined;
  };
  const context = (asked: AxisContext, scale: string, panel?: number): AxisContext => {
    const context = fields ? fields.axis(asked, scale, paths) : asked;
    const spec = context.spec;
    if (!spec) return context;
    if (spec.order !== undefined && context.type !== "band") {
      const where = settingPath(config, scale, "order", sourceOf(scale, panel));
      throw new kit.ChartError({
        code: "invalid-option",
        path: where,
        message: `chart ${where}: the axis shows numbers or times; drop order`,
      });
    }
    const { ticks, format, tooltipFormat } = spec;
    const plannedFormat = planned(format);
    // The axis' format writes its tick labels alone; values take its tooltipFormat.
    const plannedValue = planned(tooltipFormat);
    // With field displays, distinguish an explicit format from a field's
    // default, which cannot write a mark's values in computed units.
    const displayed = fields !== undefined && tooltipFormat !== undefined;
    const owned = asked.spec?.tooltipFormat !== undefined;
    // A label policy of its own has the compiler write the axis' labels too.
    const policy = context.type === "band" ? undefined : policyOf(scale);
    // Padding given replaces the room marks ask for.
    const given = spec.padding === "auto" ? undefined : spec.padding;
    const where =
      given === undefined ? "" : settingPath(config, scale, "padding", sourceOf(scale, panel));
    if (given !== undefined && context.type === "band")
      throw new kit.ChartError({
        code: "invalid-option",
        path: where,
        message: `chart ${where}: a category axis places its categories in bands, with room of their own; drop padding`,
      });
    const padding = given !== undefined ? axisPadding(kit, context, given, where) : undefined;
    const at = (value: unknown, fallback: string) =>
      `chart ${paths.get(value as object) ?? `${scale}.${fallback}`}`;
    // A count and Intl options, which the model plans and writes, have no fiscal year either.
    stepsFiscal(ticks, at(ticks, "ticks"));
    // The model reads a count of ticks and how fine they go; the compiler plans the other forms.
    const count = countOf(ticks);
    const finest = finestOf(ticks, context.type, at(ticks, "ticks"));
    const plannedTicks = ticks !== undefined && count === undefined && finest === undefined;
    for (const [shown, name] of [
      [format, "format"],
      [tooltipFormat, "tooltipFormat"],
    ] as const)
      if (shown && !planned(shown)) intlOptions(shown as object, at(shown, name));
    if (
      !plannedTicks &&
      !plannedFormat &&
      !plannedValue &&
      !displayed &&
      !policy &&
      ticks === count
    )
      return padding ? { ...context, padding } : context;
    // Category axes label every category that fits, and write them as they are.
    if (context.type === "band" && (plannedTicks || plannedFormat))
      throw new Error(
        plannedTicks
          ? `${at(ticks, "ticks")}: a category axis labels the categories that fit; drop ticks, or give a count`
          : `${at(format, "format")}: a category axis writes its categories as they are; drop format`,
      );
    // Automatic ticks no finer than quarters are written here as quarters.
    const planner =
      plannedTicks || plannedFormat || policy || finest === "quarter"
        ? tickPlanner(
            kit,
            ticks,
            format,
            context,
            scale,
            { ticks: at(ticks, "ticks"), format: at(format, "format") },
            policy,
            finest,
          )
        : undefined;
    const plan: AxisContext["plan"] =
      planner &&
      ((ticker, count) => {
        const planned = planner(ticker, count);
        if (planned.labels.some((label) => label.includes("\n"))) lined.add(scale);
        return planned;
      });
    const written =
      plannedValue || displayed
        ? writer(kit, tooltipFormat, context, scale, at(tooltipFormat, "tooltipFormat"))?.value
        : undefined;
    const formatValue =
      displayed && written
        ? Object.assign((value: number) => written(value), { own: owned })
        : written;
    const { ticks: _, ...rest } = spec;
    return {
      ...context,
      spec: count === undefined ? rest : { ...rest, ticks: count },
      plan,
      formatValue,
      padding,
      finest,
      chosen: plannedTicks,
    };
  };
  const plans = new Map<string, PaintPlan>();
  return {
    paint: (panels) => planPanels(panels, plans),
    // Before any are listed or written in lines, the model's axes are all there are.
    get axes() {
      if (listed.listed || lined.size > 0 || read.yAxes)
        axes ??= compiledAxes(kit, listed.axes, lined);
      return axes;
    },
    identify: (base, styles) => {
      // A contrast theme's axis text, and a theme coloring it, keep their colors.
      const { theme } = read;
      const style = typeof theme === "object" ? theme.style : undefined;
      const found = identities(
        kit,
        base,
        !(typeof theme === "string" ? theme : theme?.extends)?.startsWith("high-contrast") &&
          style?.tickLabel?.color === undefined &&
          style?.axisTitle?.color === undefined,
      );
      defaults.clear();
      for (const { name } of read.yAxes ?? []) defaults.set(name, found.get(name)?.label ?? name);
      // y and yRight moved off their sides take their series' labels as the model's axes do.
      for (const scale of ["y", "yRight"]) {
        const label = found.get(scale)?.label;
        if (label !== undefined) defaults.set(scale, label);
      }
      const inks = new Map<string, string>();
      for (const [scale, { ink }] of found) if (ink) inks.set(scale, ink);
      styles.ink(inks);
      return (options, scale) => {
        const label = found.get(scale)?.label;
        return label === undefined || options?.title !== undefined
          ? options
          : { ...options, title: label };
      };
    },
    legends: legends && compiledLegends(kit, legends),
    caption: config.omissionCaption
      ? (sentences, marks, layers, width, height, theme, measure) =>
          layCaption(kit, sentences, marks, layers, width, height, theme, measure)
      : undefined,
    scales: ownScales(kit, read, context, scalePath),
    config: read,
    context,
    categories: (axis, keys, labels) => fields?.categories(axis, keys, labels),
    values: (field, values) => fields?.values(field, values),
    rowsOrder,
  };
}

/**
 * `config` with its axes' titles of parts as text: the short forms' and the
 * guides' axes', their `{ label }` parts the fields' labels
 * (`GuideFields.title`), or without displays their names.
 */
function titled(config: ChartConfig, fields: GuideFields | undefined): ChartConfig {
  const text = <A extends { title?: AxisTitleSpec | undefined }>(axis: A): A =>
    typeof axis.title === "object"
      ? {
          ...axis,
          title: fields
            ? fields.title(axis.title)
            : axis.title.map((part) => (typeof part === "string" ? part : part.label)).join(""),
        }
      : axis;
  const read = { ...config };
  for (const scale of SCALES) if (config[scale]) read[scale] = text(config[scale]) as never;
  read.yAxes &&= read.yAxes.map(text);
  read.guides &&= read.guides.map((guide) => (guide.type === "axis" ? text(guide) : guide));
  return read;
}

/**
 * Checks the chart's value axes of `yAxes`, which only a whole chart can:
 * a list of `{ name, place: { side } }`, each name its own (not a scale's
 * of `scales`, nor one x, y, and yRight answer to), measuring numbers or
 * times; and subplots' settings of them, which name declared ones and
 * leave their place and scope to the chart's.
 */
function checkDeclarations(kit: GuideKit, config: ChartConfig): void {
  const { yAxes } = config;
  const refuse = (
    path: string,
    problem: string,
    code: "invalid-option" | "unknown-reference" = "invalid-option",
  ): never => {
    throw new kit.ChartError({ code, path, message: `chart ${path}: ${problem}` });
  };
  const received = (value: unknown) =>
    typeof value === "string"
      ? JSON.stringify(value)
      : Array.isArray(value)
        ? "a list"
        : String(value);
  if (yAxes !== undefined && !Array.isArray(yAxes))
    refuse(
      "yAxes",
      `expected a list of value axes, such as [{ name: "rate", place: { side: "right" } }]; received ${received(yAxes)}`,
    );
  const before = new Map<string, [at: number, side: string]>();
  yAxes?.forEach((axis, k) => {
    const at = `yAxes[${k}]`;
    if (typeof axis !== "object" || axis === null || Array.isArray(axis))
      refuse(
        at,
        `expected a value axis, such as { name: "rate", place: { side: "right" } }; received ${received(axis)}`,
      );
    const { name, place, type } = axis;
    if (typeof name !== "string" || name === "")
      refuse(`${at}.name`, `expected a name of text, such as "rate"; received ${received(name)}`);
    const problem = axisNameProblem(name, before, config.scales);
    if (problem) refuse(`${at}.name`, problem);
    if (typeof place !== "object" || place === null)
      refuse(
        `${at}.place`,
        `expected { side: "left" } or { side: "right" }; received ${received(place)}`,
      );
    const { side } = place as { side?: unknown };
    if (side !== "left" && side !== "right")
      refuse(
        `${at}.place.side`,
        `a value axis goes on the left or the right; received ${received(side)}`,
      );
    if (type !== undefined && type !== "linear" && type !== "log" && type !== "time")
      refuse(`${at}.type`, `expected "linear", "log", or "time"; received ${received(type)}`);
    before.set(name, [k, side as string]);
  });
  // Only charts whose marks may place values along y have value axes.
  if (yAxes?.length && config.marks.length > 0 && config.marks.every(kit.isLayoutMark))
    refuse("yAxes", `a chart of ${config.marks[0]!.spec.type} marks has no value axes; drop yAxes`);
  const declared = [...before.keys()];
  config.panels?.declared.forEach((panel) => {
    for (const [name, axis] of Object.entries(panel.yAxes ?? {})) {
      const at = config.panels!.axisAt(panel, name);
      const k = before.get(name)?.[0];
      if (k === undefined) refuse(at, undeclaredProblem(name, declared), "unknown-reference");
      for (const key of CHART_KEYS)
        if ((axis as Record<string, unknown> | undefined)?.[key] !== undefined)
          refuse(`${at}.${key}`, chartKeyProblem(key, k!));
    }
  });
}

/**
 * The second of value axes `axes` asking for grid lines (`grid` true or an
 * object) among those `marks` place values on (y where none places values
 * along y), as `settings` gives each one's settings and where they are set:
 * where it asks, and a message naming the first, which draws them.
 */
function secondGrid(
  kit: GuideKit,
  marks: readonly Mark[],
  axes: readonly string[],
  settings: (axis: string) => readonly [AxisOptions | undefined, string],
  panel = "",
): readonly [at: string, message: string] | undefined {
  const on = new Set(marks.filter(kit.usesY).map((mark) => kit.scaleOfAxis(mark.spec.axis)));
  if (on.size === 0) on.add("y");
  let first: string | undefined;
  for (const axis of axes) {
    if (!on.has(axis)) continue;
    const [spec, at] = settings(axis);
    if (spec?.grid !== true && typeof spec?.grid !== "object") continue;
    if (first)
      return [
        `${at}.grid`,
        `${at}.grid: ${first === "y" ? "y" : `value axis ${JSON.stringify(first)}`} draws the grid lines${panel} already; set grid on one value axis`,
      ];
    first = axis;
  }
  return undefined;
}

/** Marks whose series only annotate a value axis: they leave its data series to identify it. */
const ANNOTATIONS = new Set(["rule", "text", "region", "rug"]);

/**
 * What identifies each value axis with one data series, by scale name,
 * where its marks (annotations aside) draw one identity, whatever their
 * series' visibility: its label, and, where `inked`, its color where its
 * marks paint every row alike and agree on it.
 */
function identities(
  kit: GuideKit,
  base: readonly MarkSeries[],
  inked: boolean,
): Map<string, { label: string; ink?: string }> {
  const seen = new Map<string, { key: string; label: string; ink: string | undefined } | null>();
  for (const { mark, series } of base) {
    if (ANNOTATIONS.has(mark.spec.type) || mark.tooltip === "y" || !kit.usesY(mark)) continue;
    const scale = kit.scaleOfAxis(mark.spec.axis);
    const { encode, colors, colorDomain, color } = mark.spec as {
      encode?: unknown;
      colors?: unknown;
      colorDomain?: unknown;
      color?: unknown;
    };
    // Paint alike in every row: no encoding, ramp, channel, or color field.
    const uniform =
      inked &&
      encode === undefined &&
      colors === undefined &&
      colorDomain === undefined &&
      (color === undefined || (typeof color === "string" && !mark.table?.has(color)));
    for (const s of series) {
      const key = s.entry ?? s.key;
      const ink = uniform && typeof s.color === "string" ? s.color : undefined;
      const one = seen.get(scale);
      if (one === undefined) seen.set(scale, { key, label: s.label, ink });
      else if (one && one.key !== key) seen.set(scale, null);
      else if (one && one.ink !== ink) one.ink = undefined;
    }
  }
  const found = new Map<string, { label: string; ink?: string }>();
  for (const [scale, one] of seen)
    if (one)
      found.set(
        scale,
        one.ink === undefined ? { label: one.label } : { label: one.label, ink: one.ink },
      );
  return found;
}

interface AxisSource {
  readonly path: string;
  readonly spec: AxisOptions | undefined;
}

/**
 * Where setting `key` of scale `scale` is set, for messages: a
 * subplot's settings, the scale's in `scales`, or the short form's, which
 * the model merges `scales` into. The active subplot's unmerged settings
 * distinguish its own settings from those inherited from the chart.
 */
function settingPath(
  config: ChartConfig,
  scale: string,
  key: "padding" | "order",
  source?: AxisSource,
): string {
  const of = (settings: unknown) => (settings as Record<string, unknown> | undefined)?.[key];
  if (source && of(source.spec) !== undefined) return `${source.path}.${key}`;
  const at = config.yAxes?.findIndex(({ name }) => name === scale) ?? -1;
  if (at >= 0) return `yAxes[${at}].${key}`;
  return of(config.scales?.[scale]) !== undefined || !SCALES.includes(scale as ScaleName)
    ? `${scalePath(scale)}.${key}`
    : `${scale}.${key}`;
}

/** Where scale `name` is set: `scales.name`, or of an odd name `scales["p.99"]`. */
function scalePath(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? `scales.${name}` : `scales[${JSON.stringify(name)}]`;
}

/** A format only the compiler writes: a function, a pattern, a duration, or a unit with prefixes. */
function planned(format: Format | undefined): boolean {
  return typeof format === "function" || formed(format);
}
