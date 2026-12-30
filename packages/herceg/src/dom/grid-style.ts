// How a grid looks: one stylesheet for its elements, which every grid
// carries in its own root (so grids inside shadow roots are styled too), and
// the theme as custom properties on that root.
//
// Cells' looks (grid/looks.ts) are custom properties of their own:
// `--hg-look-fill` paints the cell's background over the surface (opaque,
// `--hg-under`: a translucent one taken over the page), and `--hg-look-color`
// its text. Without a color, text over a fill is black or
// white, whichever has the higher WCAG contrast with what it lands on: the
// fill composited over the surface, and in selected rows the selection's
// tint over that, against WCAG's crossover of 0.1791 relative luminance.
// The grid works it out for fills it reads (`contrastOf`) and gives both
// inks as `--hg-look-ink` and `--hg-look-ink-selected`; for fills only the
// page reads exactly (its CSS variables, color names, see `colorChannels`),
// they are relative colors the page works out the same way (`PAGE_INKS`),
// slower to style.

import { colorChannels, isLightColor } from "../scale/color.ts";
import type { ResolvedTokens } from "../theme.ts";
import { COARSE, TOUCH_SIZE } from "./control-size.ts";

const G = ".herceg-grid";
/** The cells of `row`: its children, and those of what holds its pinned cells at an edge. */
const cellsOf = (row: string) => `${G} :is(${row},${row}>.hg-held)>`;
/** Elements in a page, or a part of one, written right to left (`dir`), weighing nothing in the cascade. */
const RTL = ":where(:dir(rtl))";

/** `color` over `under` (channels from 0 to 1: the surface's by default), opaque. */
const over = (
  color: string,
  [r, g, b]: readonly (string | number)[] = ["var(--hg-sr)", "var(--hg-sg)", "var(--hg-sb)"],
) =>
  `color(from ${color} srgb calc(r*alpha + ${r}*(1 - alpha)) calc(g*alpha + ${g}*(1 - alpha)) calc(b*alpha + ${b}*(1 - alpha)) / 1)`;
/** A fill over the surface. */
const UNDER = over("var(--hg-look-fill)");
/** That under the selection's tint: the accent's channels at `--hg-tint`, its opacity (see `--hg-selected`). */
const TINTED = `color(from ${UNDER} srgb calc(r*(1 - var(--hg-tint)) + var(--hg-ar)*var(--hg-tint)) calc(g*(1 - var(--hg-tint)) + var(--hg-ag)*var(--hg-tint)) calc(b*(1 - var(--hg-tint)) + var(--hg-ab)*var(--hg-tint)) / 1)`;
/** Black or white text on `under`, by its relative luminance (`--hg-ink`, one channel). */
const ink = (under: string) =>
  `color(from ${under} srgb-linear var(--hg-ink) var(--hg-ink) var(--hg-ink))`;

/** The inks of a fill only the page reads exactly: in plain rows and in selected rows. */
export const PAGE_INKS: readonly [string, string] = [ink(UNDER), ink(TINTED)];

/**
 * The inks of text in a kind's color (a chip's) that only the page reads
 * exactly, over `under`: channels from 0 to 1, plain and under the tint.
 */
const pageInks = (color: string, under: readonly (readonly number[])[]): [string, string] => [
  ink(over(color, under[0])),
  ink(over(color, under[1])),
];

/** The relative luminance at which black and white text have the same WCAG contrast. */
const CROSSOVER = 0.1791;
/** How much of the accent selected rows' tint takes. */
const SELECTED = 0.16;

// Cells and headers start at their start, spaced and cased as written, whatever the page gives text.
// What holds a row's pinned cells (`hg-held`) lays nothing out in Firefox, whose cells stick one by
// one: it gives screen readers every sticky element, between the row and its cells, whatever its role.
// Columns run left to right in every page, as the charts' axes do: "left" is the left for pins, keys,
// and offsets alike. In a page written right to left text starts at the right, each cell's in the
// direction of its own first letters (`plaintext`: numbers have none, and read left to right). Cells
// aligned to the end stay at the right, where digits line up. The first cells of grouped rows read as
// the page does: WebKit puts a `plaintext` line's indent on the side its own direction starts at.
export const GRID_CSS = `
${G}{position:relative;text-align:start;letter-spacing:normal;word-spacing:normal;text-transform:none;font-family:var(--hg-font);font-size:var(--hg-size);color:var(--hg-text);background:var(--hg-background)}
${G} .hg-scroller{direction:ltr;position:absolute;inset:0;overflow:auto;overflow-anchor:none;scroll-behavior:auto;outline-offset:-2px}
${G} .hg-scroller:focus-visible{outline:2px solid var(--hg-accent)}
${G} .hg-header{position:sticky;top:0;z-index:2;width:max-content;min-width:100%;background:var(--hg-surface)}
${G} .hg-header [role=row]{position:relative;display:flex;height:var(--hg-header-height);box-sizing:border-box;border-bottom:1px solid var(--hg-rule)}
${G} .hg-band [role=columnheader]{border-left:1px solid var(--hg-line)}
${G} .hg-body{position:relative;isolation:isolate;overflow:clip}
${G} .hg-footer{position:sticky;bottom:0;z-index:2;width:max-content;min-width:100%;background:var(--hg-surface)}
${G} .hg-totals{position:relative;display:flex;height:var(--hg-row-height);box-sizing:border-box;border-top:1px solid var(--hg-rule);font-weight:600}
${G} .hg-body [role=row]{position:absolute;display:flex;left:0;top:0;height:var(--hg-row-height);box-sizing:border-box;border-bottom:1px solid var(--hg-line)}
${G} [role=gridcell],${G} [role=columnheader]{position:absolute;top:0;height:100%;box-sizing:border-box;padding:0 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${G} [role=gridcell]{line-height:calc(var(--hg-row-height) - 1px)}
${G} [role=columnheader]{line-height:calc(var(--hg-header-height) - 1px);color:var(--hg-muted);font-weight:600;user-select:none;cursor:default}
${G} :is([role=gridcell],[role=columnheader])${RTL}{direction:rtl;unicode-bidi:plaintext;text-align:right}
${G} :is(.hg-title,.hg-keys)${RTL}{unicode-bidi:plaintext}
${G} [data-align=end]{text-align:end;font-variant-numeric:tabular-nums}
${G} [data-align=end]:dir(rtl){direction:ltr;text-align:right}
${G} [data-align=center]{text-align:center}
${G} .hg-head{display:flex}
${G} .hg-title{min-width:0;overflow:clip;text-overflow:ellipsis}
${G} .hg-sort{flex:none;margin-inline-start:4px;font-size:0.85em}
${G} .hg-sort:empty{margin:0}
${G} [data-selection=all]{background:var(--hg-selected);box-shadow:inset 3px 0 var(--hg-accent)}
${G} [role=gridcell]:focus,${G} [role=columnheader]:focus{outline:2px solid var(--hg-accent);outline-offset:-2px}
${G} [data-pin]{position:sticky;top:auto;flex:none;z-index:1;background:var(--hg-surface)}
${G} .hg-held{display:contents}
@supports not (-moz-appearance:none){
${G} .hg-held:not([data-loose]){position:sticky;display:flex;flex:none;z-index:1;height:100%}
${G} .hg-held[data-side=left]{left:0}
${G} .hg-held[data-side=right]{right:0;margin-left:auto}
${G} .hg-held:not([data-loose])>[data-pin]{position:relative;left:0!important;right:0!important}
}
${G} [data-edge=left]{border-right:1px solid var(--hg-rule)}
${G} [data-edge=right]{border-left:1px solid var(--hg-rule)}
${cellsOf("[data-selection=all]")}[data-pin]{background:linear-gradient(var(--hg-selected),var(--hg-selected)) var(--hg-surface)}
${cellsOf("[data-selection=all]")}[data-pin][aria-colindex="1"]{box-shadow:inset 3px 0 var(--hg-accent)}
${G}{--hg-ink:clamp(0,(${CROSSOVER} - 0.2126*r - 0.7152*g - 0.0722*b)*1e6,1)}
${G} [data-look~=color]{color:var(--hg-look-color)}
${G} [data-look~=fill]{background:linear-gradient(var(--hg-look-fill),var(--hg-look-fill)) var(--hg-under);color:var(--hg-look-color,var(--hg-look-ink))}
${cellsOf("[data-selection=all]")}[data-look~=fill]{background:linear-gradient(var(--hg-selected),var(--hg-selected)),linear-gradient(var(--hg-look-fill),var(--hg-look-fill)) var(--hg-under);color:var(--hg-look-color,var(--hg-look-ink-selected))}
${cellsOf("[data-selection=all]")}[data-look~=fill][aria-colindex="1"]{box-shadow:inset 3px 0 var(--hg-accent)}
${G} .hg-menu-button{display:none;flex:none;width:18px;margin-inline-start:auto;text-align:center;cursor:pointer;color:var(--hg-muted)}
${G} .hg-menu-button::before{content:"\\22EE"}
${G} .hg-head:hover>.hg-menu-button,${G} .hg-head:focus>.hg-menu-button{display:block}
${G} .hg-head[data-align=end]>.hg-title,${G} .hg-head[data-align=center]>.hg-title{margin-inline-start:auto}
${G} .hg-head[data-align=center]>.hg-sort{margin-inline-end:auto}
${G} .hg-head[data-align=center]>.hg-menu-button{margin-inline-start:0}
${G} .hg-head[data-align=end]{justify-content:flex-end}
${G} .hg-head[data-align=end]>.hg-menu-button{order:-1;margin-inline-start:0}
${G} .hg-resize{position:absolute;top:0;right:0;width:6px;height:100%;cursor:col-resize;touch-action:none}
${G} [role=columnheader]:hover>.hg-resize{background:linear-gradient(var(--hg-rule),var(--hg-rule)) right/2px 50% no-repeat}
${G} [data-pin=right]>.hg-resize{right:auto;left:0}
${G} [role=columnheader][data-pin=right]:hover>.hg-resize{background-position:left}
${G}[data-dragging=resize] .hg-scroller{cursor:col-resize}
${G}[data-dragging=move] .hg-scroller{cursor:grabbing}
${G} [data-moving]{opacity:0.5}
${G} .hg-drop{position:absolute;top:0;z-index:3;width:2px;height:calc(var(--hg-header-height)*var(--hg-header-rows,1));background:var(--hg-accent);pointer-events:none}
${G} .hg-menu{position:absolute;z-index:3;box-sizing:border-box;min-width:200px;overflow:auto;padding:4px 0;font-weight:400;color:var(--hg-text);background:var(--hg-surface);border:1px solid var(--hg-rule);border-radius:4px;box-shadow:0 4px 16px rgb(0 0 0 / 0.2)}
${G} .hg-menu [role^=menuitem]{position:relative;display:flex;gap:24px;padding:4px 12px;padding-inline-start:28px;line-height:20px;white-space:nowrap;cursor:pointer}
${G} .hg-menu [role^=menuitem]:focus{outline:2px solid var(--hg-accent);outline-offset:-2px;background:var(--hg-selected)}
${G} .hg-menu [aria-checked=true]::before{content:"\\2713" / "";position:absolute;inset-inline-start:10px}
${G} .hg-menu [aria-disabled=true]{color:var(--hg-muted);cursor:default}
${G} .hg-keys{margin-inline-start:auto;color:var(--hg-muted)}
${G} .hg-menu [role=separator]{height:1px;margin:4px 0;background:var(--hg-rule)}
${G} .hg-menu-title{padding:4px 12px;color:var(--hg-muted);font-size:0.85em}
${G} .hg-body [aria-expanded]{font-weight:600}
${cellsOf(".hg-body [aria-expanded]")}[aria-colindex="1"]{text-align:start;padding-inline-start:calc(8px + var(--hg-indent) * (1em + 6px))}
${cellsOf(".hg-body [aria-level]:not([aria-expanded])")}[aria-colindex="1"]{padding-inline-start:calc(34px + 1em + var(--hg-indent) * (1em + 6px))}
${cellsOf(".hg-body [aria-level]")}[aria-colindex="1"]${RTL}{unicode-bidi:normal}
${cellsOf(".hg-body [aria-expanded]")}[aria-colindex="1"]${RTL}{direction:rtl}
${G} .hg-controls{display:inline-flex;align-items:center;gap:6px;height:100%;margin-inline-end:6px;vertical-align:top}
${G} .hg-toggle{width:1em;text-align:center;cursor:pointer;color:var(--hg-muted)}
${G} .hg-toggle::before{content:"\\25B8"}
${G} [aria-expanded=true] .hg-toggle::before{content:"\\25BE"}
${G} .hg-toggle${RTL}{scale:-1 1}
${G} .hg-check{width:12px;height:12px;box-sizing:border-box;border:1px solid var(--hg-muted);border-radius:2px;cursor:pointer}
${G} .hg-check[aria-checked=true]{background:var(--hg-accent);border-color:var(--hg-accent)}
${G} .hg-check[aria-checked=mixed]{background:linear-gradient(var(--hg-accent),var(--hg-accent)) center/6px 2px no-repeat}
@media ${COARSE}{
${G} .hg-menu [role^=menuitem]{box-sizing:border-box;min-height:${TOUCH_SIZE}px;align-items:center}
}
@media (forced-colors:active){
${G} [data-selection=all]{forced-color-adjust:none;background:Highlight;color:HighlightText;box-shadow:none}
${G} [role=gridcell]:focus,${G} [role=columnheader]:focus,${G} .hg-scroller:focus-visible,${G} .hg-menu [role^=menuitem]:focus{outline-color:CanvasText}
${cellsOf("[data-selection=all]")}[data-pin]{background:Highlight}
${G} .hg-drop{forced-color-adjust:none;background:Highlight}
${G} .hg-check{forced-color-adjust:none;border-color:currentColor}
${G} .hg-check[aria-checked=true]{background:currentColor}
${G} .hg-check[aria-checked=mixed]{background:linear-gradient(currentColor,currentColor) center/6px 2px no-repeat}
${cellsOf("[role=row]")}[data-look]{background:none;color:inherit}
${cellsOf("[role=row]")}[data-pin][data-look]{background:Canvas}
${cellsOf("[data-selection=all]")}[data-pin][data-look]{background:Highlight}
}`;

/** What cells are drawn over: the theme's background, or the page's where that is transparent. */
function surfaceOf({ tokens, roles, behind }: ResolvedTokens): string {
  return tokens.background === "transparent" ? (behind ?? roles.tooltip.fill) : tokens.background;
}

/**
 * The surface's channels (opaque, over the page) and the accent's from 0 to
 * 255, and the opacity of the selection's tint (16% of the accent's), which
 * cells' contrast reads.
 */
function contrastChannels(theme: ResolvedTokens): {
  surface: readonly [number, number, number];
  accent: readonly [number, number, number];
  tint: number;
} {
  const [r, g, b, alpha] = colorChannels(surfaceOf(theme)) ?? [255, 255, 255, 1];
  // A translucent surface shows the page through, which the grid cannot
  // read: taken as white under dark text, and black under light text.
  const page = isLightColor(theme.tokens.text) ? 0 : 255;
  const over = (channel: number) => channel * alpha + page * (1 - alpha);
  const accent = colorChannels(theme.tokens.palette[0]!) ?? [0, 0, 0, 1];
  return {
    surface: [over(r), over(g), over(b)],
    accent: [accent[0], accent[1], accent[2]],
    tint: SELECTED * accent[3],
  };
}

/**
 * The inks of text over a fill in `theme`, in plain rows and in selected
 * rows (see above): over a cell's fill (or the surface, without one), or
 * of a kind's color (`top`, a chip's) over that, worked out by the page
 * where the grid does not read the color (`pageInks`); undefined for a
 * fill the grid does not read exactly (a CSS variable, a name), whose inks
 * are `PAGE_INKS`.
 */
export function contrastOf(
  theme: ResolvedTokens,
): (fill: string | undefined, top?: string) => [string, string] | undefined {
  const { surface, accent, tint } = contrastChannels(theme);
  const ink = (rgb: readonly number[]) => {
    const linear = (c: number) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const l = 0.2126 * linear(rgb[0]!) + 0.7152 * linear(rgb[1]!) + 0.0722 * linear(rgb[2]!);
    return l < CROSSOVER ? "#ffffff" : "#000000";
  };
  const blend = (above: readonly number[], under: readonly number[]) =>
    [0, 1, 2].map((i) => above[i]! * above[3]! + under[i]! * (1 - above[3]!));
  return (fill, top) => {
    const channels = fill === undefined ? undefined : colorChannels(fill);
    if (fill !== undefined && !channels) return undefined;
    const under = channels ? blend(channels, surface) : surface;
    const unders = [under, under.map((c, i) => c * (1 - tint) + accent[i]! * tint)];
    if (top === undefined) return [ink(unders[0]!), ink(unders[1]!)];
    const above = colorChannels(top);
    if (!above)
      return pageInks(
        top,
        unders.map((one) => one.map((c) => c / 255)),
      );
    return [ink(blend(above, unders[0]!)), ink(blend(above, unders[1]!))];
  };
}

/**
 * A chip's fill without a color of its own, the theme's muted color at 22%
 * (as `chipCell`'s stylesheet draws it): read exactly where the grid can,
 * so its inks are worked out here.
 */
export function faintOf({ tokens: { muted } }: ResolvedTokens): string {
  const c = colorChannels(muted);
  return c
    ? `rgba(${c[0]},${c[1]},${c[2]},${c[3] * 0.22})`
    : `color-mix(in srgb,${muted} 22%,transparent)`;
}

/** The theme as the custom properties the stylesheet reads. */
export function themeProperties(
  theme: ResolvedTokens,
  rowHeight: number,
  headerHeight: number,
): Record<string, string> {
  const { tokens, roles } = theme;
  const accent = tokens.palette[0]!;
  const surface = surfaceOf(theme);
  // Channels from 0 to 1, which the page's contrast with fills it reads takes (see above).
  const channels = contrastChannels(theme);
  const [sr, sg, sb] = channels.surface;
  const [ar, ag, ab] = channels.accent;
  const unit = (channel: number) => String(channel / 255);
  return {
    "--hg-font": roles.text.font!,
    "--hg-size": `${roles.text.fontSize}px`,
    "--hg-text": tokens.text,
    "--hg-muted": tokens.muted,
    "--hg-line": tokens.grid,
    "--hg-rule": tokens.axis,
    "--hg-accent": accent,
    "--hg-selected": `color-mix(in srgb, ${accent} ${SELECTED * 100}%, transparent)`,
    // The sticky header covers rows scrolling under it, so it needs a color of its own.
    "--hg-surface": surface,
    // What fills are painted over: the surface the inks are worked out against, opaque.
    "--hg-under": colorChannels(surface) ? `rgb(${sr} ${sg} ${sb})` : surface,
    "--hg-sr": unit(sr),
    "--hg-sg": unit(sg),
    "--hg-sb": unit(sb),
    "--hg-ar": unit(ar),
    "--hg-ag": unit(ag),
    "--hg-ab": unit(ab),
    "--hg-tint": String(channels.tint),
    "--hg-background": tokens.background,
    "--hg-row-height": `${rowHeight}px`,
    "--hg-header-height": `${headerHeight}px`,
  };
}
