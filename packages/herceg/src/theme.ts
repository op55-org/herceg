// Themes: tokens (the colors styles are made of) and role styles (how each
// kind of text and line looks), resolved once per configuration into plain
// values the model and renderers read.

import { colorChannels, HEX, isLightColor } from "./scale/color.ts";
import type { ThemeName, ThemeSpec } from "./spec/spec.ts";
import type { PlotStyle, StyleRoles, ThemeTokens } from "./spec/style.ts";
import {
  cascade,
  type StrokePaint,
  strokePaint,
  type TextPaint,
  textPaint,
} from "./style/style.ts";

/** Every role's style, resolved. */
export interface ThemeStyles {
  text: TextPaint;
  title: TextPaint;
  panelTitle: TextPaint;
  axisTitle: TextPaint;
  tickLabel: TextPaint;
  legendLabel: TextPaint;
  legendTitle: TextPaint;
  /** The plot's background and border, as the theme sets them (either may be unset). */
  plot: PlotStyle;
  grid: StrokePaint;
  axisLine: StrokePaint;
  tick: StrokePaint;
  crosshair: StrokePaint;
  inspectionOutline: StrokePaint;
  line: { strokeWidth: number };
  bar: { radius: number };
  tooltip: { fill: string; stroke: string };
}

/** Role styles as a theme resolves them: every role, with what its defaults give. */
export type ThemeRoles = Readonly<Required<StyleRoles>> & {
  readonly line: { strokeWidth: number };
  readonly bar: { radius: number };
  readonly tooltip: { fill: string; stroke: string };
};

/** The roles of lines, which `ROLES` lists together. */
type StrokeRole = "grid" | "axisLine" | "tick" | "crosshair" | "inspectionOutline";

/** The text roles, which start from the theme's base text. */
export type TextRole =
  | "title"
  | "panelTitle"
  | "axisTitle"
  | "tickLabel"
  | "legendLabel"
  | "legendTitle";

export interface Theme extends Required<ThemeTokens> {
  /** The base text's font family and size, as most text is set. */
  font: string;
  fontSize: number;
  /**
   * The theme's role styles, its own defaults with the chart's theme
   * changes, its colors resolved: what guides and panels with styles of
   * their own cascade from.
   */
  roles: ThemeRoles;
  /** Every role's style resolved from `roles`. */
  style: ThemeStyles;
  /** What a transparent background shows, an opaque color, where the page says (see `surface`). */
  behind?: string | undefined;
}

/** A built-in theme: its tokens and the settings its role styles are made from. */
interface Base {
  tokens: Required<ThemeTokens>;
  font: string;
  fontSize: number;
  titleSize: number;
  lineWidth: number;
  barRadius: number;
  tooltip: { fill: string; stroke: string };
  /** Whether brushes draw an outline (in the muted color) by default; dom/brush.ts gives the rest of their look. */
  brushOutline?: boolean;
}

// The platform's interface font: SF Pro on Apple systems, Segoe UI on
// Windows, Roboto on Android; nothing to load. `ui-sans-serif`, Safari's other
// name for it, is left out: Chrome looks for a font of that name, which takes
// about 2 ms of a page's first chart.
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

// Cool slate neutrals keep the chrome (text, grid, axes) quiet so the data
// carries the color. Categorical colors come in a fixed order of hues
// (cobalt, persimmon, viridian, violet, red, sky, saffron, orchid), with
// steps of their own for light and dark surfaces; adjacent series stay
// distinguishable under simulated color-vision deficiencies (OKLab ΔE ≥ 10)
// and every color reaches 3:1 against its surface. Charts with more than
// eight series reuse colors from the start. Continuous color uses one hue,
// from a low end visible against the surface to strong.
const SEQUENTIAL = [
  "#9ab6ef",
  "#7b9fe8",
  "#5b87df",
  "#3f6fd2",
  "#2e59b6",
  "#22468f",
  "#183568",
  "#0f2448",
];
const SEQUENTIAL_DARK = [
  "#2b4f94",
  "#3561ad",
  "#4474c8",
  "#5a8ae0",
  "#7ca3ea",
  "#a1bdf2",
  "#c6d8f8",
  "#e8effd",
];
// Blue below the midpoint, red above, through a neutral gray (ColorBrewer RdBu).
const DIVERGING = [
  "#2166ac",
  "#4393c3",
  "#92c5de",
  "#d1e5f0",
  "#f7f7f7",
  "#fddbc7",
  "#f4a582",
  "#d6604d",
  "#b2182b",
];

// The built-in themes' categorical palettes: series and categories take
// their colors in order. High contrast: each at least 4.5:1 against the
// page (checked with OKLab color-vision simulation for adjacent series).
const LIGHT_PALETTE: readonly string[] = [
  "#3266d6",
  "#ec6a2c",
  "#109e7f",
  "#7651d8",
  "#e0464f",
  "#1f8fc8",
  "#c18300",
  "#c4489b",
];
const DARK_PALETTE: readonly string[] = [
  "#5b8def",
  "#dc6f3a",
  "#20a181",
  "#9478ec",
  "#e0555d",
  "#3497cd",
  "#bf8a12",
  "#cb5da3",
];
const HIGH_CONTRAST_PALETTE: readonly string[] = [
  "#0057b8",
  "#b84a00",
  "#b3176f",
  "#7a5c00",
  "#007c99",
  "#c41e2a",
  "#6a3fc0",
  "#007a4d",
];
const HIGH_CONTRAST_DARK_PALETTE: readonly string[] = [
  "#6cb6ff",
  "#4fd18b",
  "#b49cff",
  "#ff9a4d",
  "#42d6e8",
  "#ff6b6b",
  "#e8c547",
  "#ff7ac6",
];

/**
 * The categorical palettes of the built-in themes, by name: the colors
 * series and categories take in order, for drawing beside a chart in its
 * colors. "auto" takes "light"'s or "dark"'s, as the page is. Read-only:
 * a theme's `tokens.palette` sets a chart's own.
 */
export const themePalettes: Readonly<Record<Exclude<ThemeName, "auto">, readonly string[]>> =
  /* @__PURE__ */ Object.freeze({
    light: /* @__PURE__ */ Object.freeze(LIGHT_PALETTE),
    dark: /* @__PURE__ */ Object.freeze(DARK_PALETTE),
    "high-contrast": /* @__PURE__ */ Object.freeze(HIGH_CONTRAST_PALETTE),
    "high-contrast-dark": /* @__PURE__ */ Object.freeze(HIGH_CONTRAST_DARK_PALETTE),
  });

// Named themes paint a surface of their own, so they read the same on any
// page and in exports; "auto" is transparent, taking the page's.
const LIGHT_BASE: Base = {
  tokens: {
    background: "#ffffff",
    text: "#1c2333",
    muted: "#5d6677",
    grid: "#e8ebf0",
    axis: "#cfd5de",
    palette: LIGHT_PALETTE,
    sequential: SEQUENTIAL,
    diverging: DIVERGING,
    rise: "#109e7f",
    fall: "#e0464f",
  },
  font: FONT,
  fontSize: 12,
  titleSize: 15,
  lineWidth: 2,
  barRadius: 4,
  tooltip: { fill: "#ffffff", stroke: "#dfe3ea" },
};

const DARK_BASE: Base = {
  ...LIGHT_BASE,
  tokens: {
    ...LIGHT_BASE.tokens,
    background: "#12151c",
    text: "#e8ebf1",
    muted: "#9aa3b4",
    grid: "#252a34",
    axis: "#3a4150",
    palette: DARK_PALETTE,
    sequential: SEQUENTIAL_DARK,
    rise: "#20a181",
    fall: "#e0555d",
  },
  tooltip: { fill: "#1b1f28", stroke: "#303643" },
};

// High contrast: text and axes in black or white, grid lines at 4.5:1, wider
// lines, larger text, and categorical colors each at least 4.5:1 against the
// page.
const HIGH_CONTRAST_BASE: Base = {
  ...LIGHT_BASE,
  tokens: {
    ...LIGHT_BASE.tokens,
    background: "#ffffff",
    text: "#000000",
    muted: "#1f1f1f",
    grid: "#767676",
    axis: "#000000",
    palette: HIGH_CONTRAST_PALETTE,
    sequential: ["#7d9ee6", "#4a76d6", "#2d58b6", "#20438d", "#152f66", "#0b1c40"],
    rise: "#007a4d",
    fall: "#c41e2a",
  },
  fontSize: 13,
  titleSize: 16,
  lineWidth: 2.5,
  tooltip: { fill: "#ffffff", stroke: "#000000" },
  // A brush's fill alone is faint: its outline marks its edges at 3:1 or more.
  brushOutline: true,
};

const HIGH_CONTRAST_DARK_BASE: Base = {
  ...HIGH_CONTRAST_BASE,
  tokens: {
    ...HIGH_CONTRAST_BASE.tokens,
    background: "#000000",
    text: "#ffffff",
    muted: "#e6e6e6",
    grid: "#8c8c8c",
    axis: "#ffffff",
    palette: HIGH_CONTRAST_DARK_PALETTE,
    sequential: ["#3561ad", "#4f82d9", "#7ca3ea", "#a1bdf2", "#c6d8f8", "#f2f6fe"],
    rise: "#4fd18b",
    fall: "#ff6b6b",
  },
  tooltip: { fill: "#000000", stroke: "#ffffff" },
};

const BASES: Record<Exclude<ThemeName, "auto">, Base> = {
  light: LIGHT_BASE,
  dark: DARK_BASE,
  "high-contrast": HIGH_CONTRAST_BASE,
  "high-contrast-dark": HIGH_CONTRAST_DARK_BASE,
};

/** A built-in theme's role styles, made from its settings and the chart's tokens. */
function baseRoles(base: Base, { text, muted, grid, axis }: Required<ThemeTokens>): StyleRoles {
  const line = (stroke: string) => ({ stroke, strokeWidth: 1, dash: [], opacity: 1 });
  // Text roles take the base text's color unless they say.
  return {
    text: {
      font: base.font,
      fontSize: base.fontSize,
      fontWeight: 400,
      fontStyle: "normal",
      color: text,
      opacity: 1,
      lineHeight: 1.25,
    },
    title: { fontSize: base.titleSize, fontWeight: 600 },
    panelTitle: { fontWeight: 600 },
    tickLabel: { color: muted },
    grid: line(grid),
    axisLine: line(axis),
    tick: line(axis),
    crosshair: line(axis),
    inspectionOutline: { ...line(text), strokeWidth: 2 },
    brush: base.brushOutline ? { stroke: muted } : {},
    line: { strokeWidth: base.lineWidth },
    bar: { radius: base.barRadius },
    tooltip: { ...base.tooltip },
  };
}

/**
 * Where a theme is shown: the color of the page there, and how to read CSS
 * colors and fonts such as `var(--accent)`. The DOM runtime supplies one;
 * without it, the default theme is "light" and a CSS variable takes its
 * fallback (`var(--accent, #2a78d6)`).
 */
export interface ThemeEnvironment {
  /** The opaque color the chart sits on, which "auto" follows; given, "auto" is the default theme. */
  readonly surface?: string;
  /** A CSS color value, from the token or style property `key`, as a color the renderers read. */
  color?(value: string, key: string): string;
  /** A CSS font-family value as a font list. */
  font?(value: string): string;
}

const VARIABLE = /\bvar\(/;

/**
 * Colors that depend on the page: variables, the current color, colors that
 * follow the color scheme, and the system colors.
 */
const PAGE_COLOR =
  /\bvar\(|\bcurrentcolor\b|\blight-dark\(|\b(?:canvas|canvastext|linktext|visitedtext|activetext|buttonface|buttontext|buttonborder|field|fieldtext|highlight|highlighttext|selecteditem|selecteditemtext|mark|marktext|graytext|accentcolor|accentcolortext)\b/i;

/** Theme tokens that are single colors. */
const COLORS = ["background", "text", "muted", "grid", "axis", "rise", "fall"] as const;
/** Theme tokens that are lists of colors. */
const LISTS = ["palette", "sequential", "diverging"] as const;
/** The roles of styles, in the order they resolve. */
const ROLES = [
  "text",
  "title",
  "panelTitle",
  "axisTitle",
  "tickLabel",
  "legendLabel",
  "legendTitle",
  "plot",
  "grid",
  "axisLine",
  "tick",
  "crosshair",
  "inspectionOutline",
  "line",
  "bar",
  "tooltip",
  "brush",
] as const;

/**
 * Whether a theme reads the page: "auto" (the default), a transparent
 * background, or CSS variables and colors that depend on the page anywhere
 * in its tokens and styles (a font family named like a system color counts
 * too, which costs only a read of the page).
 */
export function themeReadsPage(theme: ThemeName | ThemeSpec = "auto"): boolean {
  if (typeof theme === "string") return theme === "auto";
  return (
    (theme.extends ?? "auto") === "auto" ||
    theme.tokens?.background === "transparent" ||
    PAGE_COLOR.test(JSON.stringify(theme))
  );
}

/** How an environment reads colors: CSS values in any syntax as renderers read them. */
function colorsOf(environment: ThemeEnvironment): (value: string, key: string) => string {
  return (value, key) =>
    HEX.test(value) || SAME.has(value) || !environment.color
      ? value
      : environment.color(value, key);
}

/** Paints every renderer reads as they are: no color at all, which a page would read as inherited. */
const SAME = new Set(["transparent", "none", ""]);

/**
 * A copy of a style with its colors (color, fill, stroke, and those of its
 * background box and halo) and font read as `environment` reads them,
 * `pathOf` naming a property in messages.
 */
export function readStyle<T extends object>(
  style: T,
  pathOf: (key: string) => string,
  environment: ThemeEnvironment,
): T {
  const color = colorsOf(environment);
  const out = { ...style } as Record<string, unknown>;
  for (const [key, value] of Object.entries(style))
    if (typeof value === "string" && /^(color|fill|stroke)$/.test(key))
      out[key] = color(value, pathOf(key));
    else if (value && typeof value === "object" && !Array.isArray(value))
      out[key] = readStyle(value, (inner) => `${pathOf(key)}.${inner}`, environment);
  if (environment.font && typeof out.font === "string" && VARIABLE.test(out.font))
    out.font = environment.font(out.font);
  return out as T;
}

/**
 * Reads a color a chart's options give (a mark's paint, a scale's output, a
 * style's color) as renderers read it: as the page computes it, for a chart
 * in one, and otherwise with its variables' fallbacks. `path` names the
 * option in messages. Hex colors and SVG's "none" come back as they are.
 */
export type PaintReader = (value: string, path: string) => string;

/**
 * The colors and fonts a chart's options read where it is shown (its
 * `ThemeEnvironment`): read the first time a scene asks for each, in the
 * environment the scene is built in (`in`), and kept. A page's reader lasts
 * only while it is lent, so values first asked for outside a scene come
 * back as they are; a page that may have changed is read again (`again`).
 */
export class Readings {
  /** Each value read, by what it is read as ("c:" for a color, "f:" for a font) and the value. */
  readonly #kept = new Map<string, string>();
  #environment: ThemeEnvironment | undefined;

  /** Whether a value read depends on the page, which the chart then watches. */
  get readsPage(): boolean {
    for (const key of this.#kept.keys()) if (PAGE_COLOR.test(key)) return true;
    return false;
  }

  readonly color: PaintReader = (value, path) =>
    HEX.test(value) || SAME.has(value)
      ? value
      : this.#read(`c:${value}`, (page) => page.color?.(value, path));

  readonly font = (value: string): string =>
    VARIABLE.test(value) ? this.#read(`f:${value}`, (page) => page.font?.(value)) : value;

  #read(key: string, read: (environment: ThemeEnvironment) => string | undefined): string {
    let reading = this.#kept.get(key);
    if (reading === undefined) {
      reading = this.#environment && read(this.#environment);
      if (reading === undefined) return key.slice(2);
      // Readings of the page stay, as what `again` reads again.
      if (this.#kept.size >= 1024)
        for (const kept of this.#kept.keys()) if (!PAGE_COLOR.test(kept)) this.#kept.delete(kept);
      this.#kept.set(key, reading);
    }
    return reading;
  }

  /** What `use` returns, reading in `environment` what is not read yet while it runs. */
  in<T>(environment: ThemeEnvironment | undefined, use: () => T): T {
    const before = this.#environment;
    this.#environment = environment;
    try {
      return use();
    } finally {
      this.#environment = before;
    }
  }

  /**
   * These readings made again in `page`: new readings when any value reads
   * differently now (so caches of what was read from them let go), else these.
   */
  again(page: ThemeEnvironment): Readings {
    const fresh = new Readings();
    const changed = fresh.in(page, () =>
      [...this.#kept].some(([key, was]) => {
        const value = key.slice(2);
        return (key[0] === "c" ? fresh.color(value, value) : fresh.font(value)) !== was;
      }),
    );
    return changed ? fresh : this;
  }
}

/** Built-in themes, resolved once: those that read no page keep their identity across updates. */
const builtIn = new Map<string, Theme>();

/**
 * A chart's theme as the model and renderers read it: its tokens, role
 * styles, and paints. Named themes are resolved once ("auto", for light
 * pages and dark ones).
 */
export function resolveTheme(
  theme: ThemeName | ThemeSpec | undefined,
  environment: ThemeEnvironment = {},
): Theme {
  const name = theme ?? defaultIn(environment);
  if (typeof name !== "string") return paints(resolveTokens(name, environment));
  const { surface: behind } = name === "auto" ? environment : {};
  const key = behind && isLightColor(behind) === false ? "auto dark" : name;
  const last = builtIn.get(key);
  if (last && last.behind === behind) return last;
  const resolved = last ? { ...last, behind } : paints(resolveTokens(name, environment));
  builtIn.set(key, resolved);
  return resolved;
}

/** The theme of a chart given none: the page's, and without a page, light on white. */
function defaultIn(environment: ThemeEnvironment): ThemeName {
  return "surface" in environment ? "auto" : "light";
}

/** A theme's tokens and role styles, resolved without the paints charts draw with. */
export interface ResolvedTokens {
  tokens: Required<ThemeTokens>;
  roles: ThemeRoles;
  behind?: string | undefined;
}

/** A theme's tokens and role styles, as `resolveTheme` resolves them: what grids read. */
export function resolveTokens(
  theme: ThemeName | ThemeSpec | undefined,
  environment: ThemeEnvironment = {},
): ResolvedTokens {
  const spec: ThemeSpec = theme === undefined || typeof theme === "string" ? {} : theme;
  // In a page, colors in any CSS syntax become hex (or rgba()), which ramps,
  // contrast checks, and PDF output read. Without an environment, values
  // are used as given.
  const color = colorsOf(environment);
  const name = typeof theme === "string" ? theme : spec.extends;
  let base: Base;
  if (name === undefined || name === "auto") {
    // An opaque background of the chart's own is what it sits on.
    const own = color(spec.tokens?.background ?? "transparent", "theme.tokens.background");
    const on = colorChannels(own)?.[3] === 1 ? own : environment.surface;
    base = on && isLightColor(on) === false ? DARK_BASE : LIGHT_BASE;
    if ((name ?? defaultIn(environment)) === "auto")
      base = { ...base, tokens: { ...base.tokens, background: "transparent" } };
  } else {
    if (!Object.hasOwn(BASES, name))
      throw new Error(
        `${typeof theme === "string" ? "theme" : "theme.extends"}: no theme "${name}"; use "${[...Object.keys(BASES), "auto"].join('", "')}"`,
      );
    base = BASES[name];
  }
  const tokens = { ...base.tokens } as Required<ThemeTokens>;
  const given = spec.tokens ?? {};
  for (const key of COLORS) {
    const value = given[key] ?? tokens[key];
    (tokens as unknown as Record<string, string>)[key] = color(value, `theme.tokens.${key}`);
  }
  for (const key of LISTS)
    (tokens as unknown as Record<string, readonly string[]>)[key] = (given[key] ?? tokens[key]).map(
      (value, i) => color(value, `theme.tokens.${key}[${i}]`),
    );
  // Series take the palette's colors in turn; an empty palette has none to give.
  if (!tokens.palette.length)
    throw new RangeError("theme.tokens.palette: expected at least one color");
  // What ramps' colors may be is checked as a mark reads one (`markRamp`).
  for (const key of ["sequential", "diverging"] as const)
    if (tokens[key].length < 2)
      throw new RangeError(`theme.tokens.${key}: expected at least two colors`);

  // Role styles: the base theme's, made from the tokens, with the chart's
  // changes property by property, their colors and fonts read as tokens are.
  const defaults = baseRoles(base, tokens);
  const roles = {} as Record<(typeof ROLES)[number], object>;
  for (const name of ROLES)
    roles[name] = readStyle(
      cascade<object>([defaults[name], spec.style?.[name]]),
      (key) => `theme.style.${name}.${key}`,
      environment,
    );
  // Text turned light on a light base (or dark on a dark one) without a
  // tooltip of its own gets the tooltip of the other kind of theme.
  const light = isLightColor(tokens.text);
  const own = spec.style?.tooltip ?? {};
  if (own.fill === undefined && light !== undefined && light !== isLightColor(base.tokens.text)) {
    const other = light ? DARK_BASE : LIGHT_BASE;
    const tooltip = roles.tooltip as { fill: string; stroke: string };
    tooltip.fill = other.tooltip.fill;
    if (own.stroke === undefined) tooltip.stroke = other.tooltip.stroke;
  }
  // A page its text could not be read on is not the one it was made for.
  const seen = tokens.background === "transparent" ? environment.surface : undefined;
  return {
    tokens,
    roles: roles as unknown as ThemeRoles,
    behind: seen && isLightColor(seen) !== light ? seen : undefined,
  };
}

/** A theme with every role's paint. */
function paints({ tokens, roles: resolved, behind }: ResolvedTokens): Theme {
  const style = {
    plot: resolved.plot,
    line: resolved.line,
    bar: resolved.bar,
    tooltip: resolved.tooltip,
  } as ThemeStyles;
  // The base text, then the text roles over it.
  for (const role of ROLES.slice(0, 7) as ("text" | TextRole)[])
    style[role] = textPaint([resolved.text, resolved[role]]);
  // The lines: grid lines, axis lines, ticks, the crosshair, and the inspected item's outline.
  for (const role of ROLES.slice(8, 13) as StrokeRole[])
    style[role] = strokePaint([resolved[role]]);
  return {
    ...tokens,
    font: style.text.font,
    fontSize: style.text.size,
    roles: resolved,
    style,
    behind,
  };
}

/** The built-in themes, resolved. */
export const LIGHT: Theme = /* @__PURE__ */ resolveTheme("light");
export const DARK: Theme = /* @__PURE__ */ resolveTheme("dark");

/**
 * What text in a plot filled with `fill` is drawn on, where that is not the
 * chart's surface: the fill, unless there is none or it is transparent.
 */
export function plotSurface(fill: string | undefined): string | undefined {
  return fill === "transparent" ? undefined : fill;
}

/**
 * The color a chart is drawn on: its background, or under a transparent
 * one, the page's, and where that is not known, black for light text and
 * white for dark, as the page likely is.
 */
export function surface(theme: Pick<Theme, "background" | "text" | "behind">): string {
  if (theme.background !== "transparent") return theme.background;
  if (theme.behind) return theme.behind;
  return isLightColor(theme.text) ? "#000000" : "#ffffff";
}
