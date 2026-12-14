// A chart's street map (`basemap`): the check of its settings, which spec
// validation and maps' charts share, and the source they settle into. Tile
// addresses are checked by their form only: http(s) with a host and no
// credentials, or a path from the page's root. The browser checks whether
// each filled address can be requested. Messages never repeat an address,
// which may hold a key.

import { closest } from "../options/closest.ts";
import type { BasemapReferrerPolicy, BasemapSpec } from "../spec/spec.ts";

/** What a panel whose tiles did not come shows in place of the credit. */
export const DID_NOT_LOAD = "Base map did not load.";

/** A basemap's settings, checked, with their defaults: what maps draw tiles from. */
export interface TileSource {
  readonly tiles: string;
  /** Tiles for dark themes; `tiles` where none are given. */
  readonly darkTiles: string;
  readonly attribution: Readonly<{ text: string; url?: string }>;
  readonly tileSize: 256 | 512;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly fitMaxZoom?: number | undefined;
  readonly subdomains: readonly string[];
  readonly referrerPolicy: BasemapReferrerPolicy | undefined;
  readonly crossOrigin: "anonymous" | "use-credentials" | null;
}

/** What is wrong with a basemap: where (`basemap.tiles`), and what to do. */
export interface BasemapProblem {
  readonly path: string;
  readonly problem: string;
}

const KEYS = [
  "tiles",
  "darkTiles",
  "attribution",
  "tileSize",
  "minZoom",
  "maxZoom",
  "fitMaxZoom",
  "subdomains",
  "referrerPolicy",
  "crossOrigin",
];
const CREDIT = ["text", "url"];
const POLICIES: readonly BasemapReferrerPolicy[] = [
  "no-referrer",
  "no-referrer-when-downgrade",
  "origin",
  "origin-when-cross-origin",
  "same-origin",
  "strict-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
];
/**
 * Settings of a street map that a projection takes none of, and what to
 * do instead: what charts say of them under `projection`.
 */
export const NOT_PROJECTION = ["tiles", "darkTiles", "attribution", "subdomains", "basemap"];
export const IN_BASEMAP =
  "no such option; a street map goes in the chart's basemap: { tiles, attribution }";
/** Why a map with a basemap is refused another projection than Mercator, and what to do. */
export const MERCATOR_ONLY =
  'a basemap\'s tiles are drawn in Web Mercator; set projection to "mercator" (or leave it out), or remove basemap';
/** The highest level tiles are numbered at: 2^30 columns, well within doubles. */
export const MOST_ZOOM = 30;
/** A single DNS label's form: letters, digits, and inner hyphens. */
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const ADDRESS =
  'expected an http:// or https:// address with a host, or a path starting with one /, such as "https://tiles.example/{z}/{x}/{y}.png" or "/tiles/{z}/{x}/{y}.png", without credentials, spaces, control characters, backslashes, or # in tile addresses';

class Refused extends Error {
  readonly path: string;
  readonly problem: string;
  constructor(path: string, problem: string) {
    super(problem);
    this.path = path;
    this.problem = problem;
  }
}

/**
 * Receives a setting `key` at `path` that is not among the settings
 * `known` of the object holding it, for checks that note unknown settings
 * rather than refuse them (spec validation's).
 */
export type UnknownSetting = (path: string, key: string, known: readonly string[]) => void;

/**
 * What is wrong with `value` as a chart's basemap at `path`, the first
 * problem found; undefined for a basemap. Unknown settings, at every
 * depth, are found first, so that nothing is read of a misspelled one:
 * refused, or given to `unknown`, which notes them, and then left out.
 */
export function basemapProblem(
  value: unknown,
  path = "basemap",
  unknown?: UnknownSetting,
): BasemapProblem | undefined {
  try {
    checkBasemap(value, path, unknown);
    return undefined;
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { path: error.path, problem: error.problem };
  }
}

/** The source a checked basemap draws from, its defaults filled in. */
export function tileSource(spec: BasemapSpec): TileSource {
  const { attribution } = spec;
  return Object.freeze({
    tiles: spec.tiles,
    darkTiles: spec.darkTiles ?? spec.tiles,
    attribution: Object.freeze(
      attribution.url === undefined
        ? { text: attribution.text }
        : { text: attribution.text, url: attribution.url },
    ),
    tileSize: spec.tileSize ?? 256,
    minZoom: spec.minZoom ?? 0,
    maxZoom: spec.maxZoom ?? 22,
    fitMaxZoom: spec.fitMaxZoom,
    subdomains: Object.freeze([...(spec.subdomains ?? [])]),
    referrerPolicy: spec.referrerPolicy,
    crossOrigin: spec.crossOrigin === undefined ? "anonymous" : spec.crossOrigin,
  });
}

function checkBasemap(value: unknown, path: string, unknown: UnknownSetting | undefined): void {
  const spec = record(value, path, "{ tiles, attribution }");
  known(spec, path, KEYS, unknown);
  const { attribution } = spec;
  if (attribution !== undefined)
    known(
      record(attribution, `${path}.attribution`, "{ text, url }"),
      `${path}.attribution`,
      CREDIT,
      unknown,
    );
  if (spec.tiles === undefined)
    throw new Refused(
      `${path}.tiles`,
      "required: give the tile service's address, with {z}, {x}, and {y}",
    );
  const templates: [string, unknown][] = [["tiles", spec.tiles]];
  if (spec.darkTiles !== undefined) templates.push(["darkTiles", spec.darkTiles]);
  let subdomained = false;
  for (const [key, template] of templates)
    subdomained = checkTemplate(template, `${path}.${key}`) || subdomained;
  const { subdomains } = spec;
  if (subdomains !== undefined) {
    const at = `${path}.subdomains`;
    if (!subdomained)
      throw new Refused(
        at,
        "no tile address has {s}; remove subdomains, or start the host with {s}.",
      );
    if (!Array.isArray(subdomains) || subdomains.length === 0)
      throw new Refused(
        at,
        `expected a list of subdomains, such as ["a", "b", "c"]; received ${describe(subdomains)}`,
      );
    for (const [i, label] of subdomains.entries())
      if (typeof label !== "string" || !LABEL.test(label))
        throw new Refused(
          `${at}[${i}]`,
          `expected a single ASCII DNS label (letters, digits, and inner hyphens); received ${describe(label, true)}`,
        );
  } else if (subdomained)
    throw new Refused(
      `${path}.subdomains`,
      'required with {s}: list the subdomains it takes, such as ["a", "b", "c"]',
    );
  if (attribution === undefined)
    throw new Refused(
      `${path}.attribution`,
      "required: give the credit the tiles' licence asks for, as { text }",
    );
  const credit = attribution as Record<string, unknown>;
  if (typeof credit.text !== "string" || credit.text.trim() === "")
    throw new Refused(
      `${path}.attribution.text`,
      `expected the credit's text, such as "© OpenStreetMap contributors"; received ${describe(credit.text, true)}`,
    );
  if (credit.url !== undefined) checkAddress(credit.url, `${path}.attribution.url`, true);
  const { tileSize, minZoom, maxZoom, fitMaxZoom, referrerPolicy, crossOrigin } = spec;
  if (tileSize !== undefined && tileSize !== 256 && tileSize !== 512)
    throw new Refused(
      `${path}.tileSize`,
      `expected 256 or 512; received ${describe(tileSize, true)}`,
    );
  for (const [key, level] of [
    ["minZoom", minZoom],
    ["maxZoom", maxZoom],
    ["fitMaxZoom", fitMaxZoom],
  ] as const)
    if (
      level !== undefined &&
      !(Number.isInteger(level) && (level as number) >= 0 && (level as number) <= MOST_ZOOM)
    )
      throw new Refused(
        `${path}.${key}`,
        `expected a whole level from 0 to ${MOST_ZOOM}; received ${describe(level, true)}`,
      );
  const low = (minZoom as number | undefined) ?? 0;
  const high = (maxZoom as number | undefined) ?? 22;
  if (low > high)
    throw new Refused(
      `${path}.${maxZoom === undefined ? "minZoom" : "maxZoom"}`,
      maxZoom === undefined
        ? `${minZoom} is above the default maxZoom, 22; give maxZoom too`
        : `expected minZoom (${minZoom ?? 0}) or more; received ${maxZoom}`,
    );
  if (typeof fitMaxZoom === "number" && (fitMaxZoom < low || fitMaxZoom > high))
    throw new Refused(
      `${path}.fitMaxZoom`,
      `${fitMaxZoom} is outside the tile range; use a level from minZoom (${low}) to maxZoom (${high})`,
    );
  if (referrerPolicy !== undefined && !POLICIES.includes(referrerPolicy as BasemapReferrerPolicy))
    throw new Refused(
      `${path}.referrerPolicy`,
      `expected a referrer policy, such as "strict-origin-when-cross-origin"; received ${describe(referrerPolicy, true)}`,
    );
  if (
    crossOrigin !== undefined &&
    crossOrigin !== null &&
    crossOrigin !== "anonymous" &&
    crossOrigin !== "use-credentials"
  )
    throw new Refused(
      `${path}.crossOrigin`,
      `expected "anonymous", "use-credentials", or null; received ${describe(crossOrigin, true)}`,
    );
}

/** `value` as settings, refused unless an object (`form` says what it holds). */
function record(value: unknown, path: string, form: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Refused(path, `expected ${form}; received ${describe(value)}`);
  return value as Record<string, unknown>;
}

/**
 * Refuses a setting of `spec` not among `keys`, naming the one it likely
 * means; or gives it to `unknown`.
 */
function known(
  spec: Record<string, unknown>,
  path: string,
  keys: readonly string[],
  unknown: UnknownSetting | undefined,
): void {
  for (const key of Object.keys(spec)) {
    if (keys.includes(key)) continue;
    if (unknown) {
      unknown(`${path}.${key}`, key, keys);
      continue;
    }
    const meant = closest(key, keys);
    throw new Refused(
      `${path}.${key}`,
      `no such option; ${meant === undefined ? "remove it" : `did you mean "${meant}"?`}`,
    );
  }
}

/**
 * Checks a tile address template; whether it has `{s}`. Placeholders are
 * `{z}`, `{x}`, `{y}` (all three required, in the path or query), `{r}`
 * (there too), and `{s}` (as the host's whole first label).
 */
function checkTemplate(template: unknown, path: string): boolean {
  checkAddress(template, path, false);
  const placeholders = "write placeholders as {z}, {x}, {y}, {s}, or {r}, with matching braces";
  const tokens = new Set<string>();
  for (const [, name] of template.matchAll(/\{([^{}]*)\}/g)) {
    if (!["z", "x", "y", "s", "r"].includes(name!)) throw new Refused(path, placeholders);
    tokens.add(name!);
  }
  if (/[{}]/.test(template.replace(/\{[zxysr]\}/g, ""))) throw new Refused(path, placeholders);
  const host = /^https?:\/\/([^/?#]*)/i.exec(template)?.[1] ?? "";
  if (
    /[{}]/.test(host.replace(/^\{s\}\./, "")) ||
    (tokens.has("s") && !(host.startsWith("{s}.") && !template.replace("{s}.", "").includes("{s}")))
  )
    throw new Refused(
      path,
      "put {s} only as the host's first label ({s}.tiles.example), and other placeholders in the path or query",
    );
  for (const name of ["z", "x", "y"])
    if (!tokens.has(name))
      throw new Refused(path, `lacks {${name}}; tile addresses hold {z}, {x}, and {y}`);
  // A tile's numbers in place of the placeholders (as geo/tiles.ts fills
  // them) make an address of the form, whatever `{r}` becomes.
  for (const density of ["", "@2x"])
    checkAddress(
      template.replace(/\{([zxysr])\}/g, (_, name: string) =>
        name === "s" ? "a" : name === "r" ? density : "0",
      ),
      path,
      false,
    );
  return tokens.has("s");
}

/**
 * Checks an address: an absolute http(s) URL without credentials, or a
 * path from the page's root; with `fragment`, it may end with one (a
 * credit's link may, a tile's not).
 */
function checkAddress(
  address: unknown,
  path: string,
  fragment: boolean,
): asserts address is string {
  if (
    typeof address !== "string" ||
    !/^(?:https?:\/\/[^/?#@]+(?:[/?#]|$)|\/(?!\/))/i.test(address) ||
    hasControl(address) ||
    /[\s\\]/u.test(address) ||
    (!fragment && address.includes("#"))
  )
    throw new Refused(path, ADDRESS);
}

/**
 * A value as messages describe it: a string only with `quoted` (a choice's
 * name, short), never where it may be an address, which may hold a key.
 */
function describe(value: unknown, quoted = false): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "a list";
  if (typeof value === "string")
    return value.trim() === ""
      ? "a blank string"
      : quoted && value.length <= 24
        ? JSON.stringify(value)
        : "a string";
  if (typeof value === "object") return "an object";
  return String(value);
}

/** Whether `text` has a space, or a C0 or C1 control character (or DEL). */
function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}
