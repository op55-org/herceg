// The props of the adapters' <Chart> components that are not chart
// options: one set of attributes they give the chart's element, the same in
// React, Vue, and Svelte. Others are refused as createChart refuses options
// it does not know; `hostAttrs` sets any other attribute.

import type { ChartError } from "../spec/errors.ts";
import { CHART_NAMES } from "./names.ts";
import { refuseUnknown } from "./refuse.ts";

/**
 * Attributes <Chart> gives its element: `class` (React's `className`),
 * `style`, `id`, `role`, `tabindex`, `title` (where it is not the chart's
 * option of that name), `aria-*` and `data-*`, and listeners.
 */
const HOST =
  /^(?:class|className|style|id|role|tabindex|tabIndex|title|(?:aria|data)-.+|on[A-Za-z].*)$/;

/**
 * An adapter's <Chart> props, those it does not take itself, as the
 * chart's options and its element's attributes, and what refuses the rest,
 * as createChart would refuse them, with what else to do. Props given as
 * undefined are props given. What options hold is checked by the chart.
 */
export function chartProps(props: Readonly<Record<string, unknown>>): {
  options: Record<string, unknown>;
  attributes: Record<string, unknown>;
  refused: ChartError | undefined;
} {
  const options: Record<string, unknown> = {};
  const attributes: Record<string, unknown> = {};
  for (const name in props) {
    if (!Object.hasOwn(props, name)) continue;
    if (!CHART_NAMES[0].includes(` ${name} `) && HOST.test(name)) attributes[name] = props[name];
    else options[name] = props[name];
  }
  let refused: ChartError | undefined;
  try {
    refuseUnknown("", options, CHART_NAMES, HOST_HINT);
  } catch (error) {
    refused = error as ChartError;
  }
  return { options, attributes, refused };
}

/** What else to do with a prop that is no chart option. */
const HOST_HINT = "remove it, or set attributes of the chart's element with hostAttrs";
