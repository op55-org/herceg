// What the full check of options (check.ts) says beyond what refuse.ts can
// at once: what to write for names other libraries give an axis' settings,
// and for values of the wrong kind whose meaning is plain.

import { formatHere } from "./format-here.ts";

/**
 * What to write for `name`, another library's, at `path` among the settings
 * `known`; undefined for others. `axisOf` writes an axis guide of settings.
 */
export function writtenHere(
  name: string,
  path: readonly (string | number)[],
  known: readonly string[],
  axisOf = (settings: string) => `axis({ ${settings} })`,
): string | undefined {
  if (name === "position" && known.includes("place")) return 'write place: { side: "bottom" }';
  // An axis' short form: the chart's x, y, yRight, or z, one of yAxes (by name), or a panel's.
  if (!known.includes("domain") || !known.includes("ticks")) return undefined;
  const scale = String(path.at(-2));
  // A 3D chart's z has no guide.
  if (scale === "z" && /^(labels|rotation|overlap)$/.test(name)) return undefined;
  // A spec's path has one of yAxes by its index alone.
  const named = scale.endsWith("]") ? "its name" : JSON.stringify(scale);
  const labels = (setting: string) =>
    `guides: [${axisOf(`scale: ${named}, labels: { ${setting} }`)}]`;
  const written: Readonly<Record<string, string>> = {
    label: 'write title: "Text"',
    min: "write both ends, domain: [0, 100], or zero: true to start at 0",
    max: "write both ends, domain: [0, 100]",
    beginAtZero: "write zero: true",
    tickFormat: 'write format: { number: ",.0f" }',
    labels: `write ${labels("rotation: -45")}`,
    rotation: `write ${labels("rotation: -45")}`,
    overlap: `write ${labels('overlap: "hide"')}`,
    reverse: "write domain with its ends the other way round, [100, 0]",
  };
  return Object.hasOwn(written, name) ? written[name] : undefined;
}

/**
 * What to write for `value`, of none of the `kinds` the option at `path`,
 * `name`, takes; undefined where that is not plain.
 */
export function valueHere(
  path: readonly (string | number)[],
  name: string,
  value: unknown,
  kinds: string,
): string | undefined {
  // Lists of what a function takes, and makes the option of.
  if (Array.isArray(value)) {
    if (name === "panels") return "panels([...])";
    return name === "fonts" ? "prepareFonts(...), from herceg/fonts" : undefined;
  }
  // One of what goes in a list, of objects.
  if (typeof value !== "string")
    return kinds.startsWith("lo") && typeof value === "object" && value
      ? "it in a list, [...]"
      : undefined;
  const text = JSON.stringify(value);
  if (/format$/i.test(name)) return formatHere(value);
  // A channel's field, given as its name alone.
  if (path[0] === "encode") return `{ field: ${text} }`;
  if (path.at(-2) === "fields") return `{ label: ${text} }`;
  if (/^(x|y|yRight|z)$/.test(name)) return `{ title: ${text} }`;
  if (name === "legend" && SIDES.test(value)) return `{ place: { side: ${text} } }`;
  return undefined;
}

const SIDES = /^(top|right|bottom|left)$/;
