// A chart's visibility carried across a remount (as a Streamlit app or a
// notebook widget remounts its chart): what a chart hides, and hiding it in
// the chart made in its place. The Python package's bundles use it; it is
// not part of a public entry.

import { keepsKey, keyOwner } from "../marks/mark.ts";
import { keyPlace } from "../model/identity.ts";
import type { VisibilityState } from "../spec/state.ts";
import { type Chart, MountedChart } from "./chart.ts";
import type { PanelVisibility } from "./events.ts";

/** The states `restoreVisibility` waits to restore, by chart: what those charts hide meanwhile. */
const restoring = new WeakMap<Chart, VisibilityState>();

/**
 * What `chart` hides now, as its `visibility` events report it; while
 * `restoreVisibility` waits to restore a state, or given `state` (one an
 * application holds to show in it), that state, of the subplots the chart
 * has (which it knows without loading): a chart made in its place in turn
 * does not take back what this one let go of.
 */
export function visibilityState(chart: Chart, state = restoring.get(chart)): VisibilityState {
  const model = MountedChart.modelOf(chart);
  if (state) {
    const has = ([panel]: [string, unknown]) =>
      model.config.panels?.list.some(({ id }) => id === panel) ?? false;
    const given = Object.entries(state.panels ?? {});
    if (given.every(has)) return state;
    const { panels: _, ...rest } = state;
    const own = given.filter(has);
    return own.length > 0 ? { ...rest, panels: Object.fromEntries(own) } : rest;
  }
  const { hidden } = model;
  return { hidden: [...hidden], ...model.config.panels?.overrides(hidden.panels) };
}

/**
 * Hides in `chart`, mounted in place of another (as a Streamlit app
 * remounts its chart on each run), what `state` (`visibilityState` of the
 * chart it replaces, or as last confirmed) hid, as one change, in every
 * panel and in each subplot the chart still has: what marks it still has
 * with that `id` hid, and what series stand for where some mark's series
 * still stand for values of its kind. Keys of marks known by their index,
 * and of tables named by one, go, as another mark may take the place.
 * Waits for what the chart loads to know what its series stand for (and
 * restores at once when it loads nothing). Resolves to what it hides then.
 */
export async function restoreVisibility(
  chart: Chart,
  state: VisibilityState,
): Promise<VisibilityState> {
  restoring.set(chart, state);
  try {
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
  } finally {
    if (restoring.get(chart) === state) restoring.delete(chart);
  }
  if (!MountedChart.restore(chart)) return state;
  const model = MountedChart.modelOf(chart);
  const { marks, panels } = model.config;
  const owners = new Set(marks.map(({ spec }, i) => spec.id ?? i));
  const scopes = model.scopes();
  // Keys of marks known by their index, or of tables named by one, go.
  const keeps = (key: string) =>
    typeof (keyOwner(key) ?? keyPlace(key)) !== "number" && keepsKey(key, owners, scopes);
  const own: Record<string, PanelVisibility[string]> = {};
  for (const [panel, { hidden, shown }] of Object.entries(state.panels ?? {})) {
    if (!panels?.list.some(({ id }) => id === panel)) continue;
    const kept = { hidden: hidden.filter(keeps), shown: shown.filter(keeps) };
    if (kept.hidden.length || kept.shown.length) own[panel] = kept;
  }
  chart.setHiddenKeys(state.hidden.filter(keeps), { panels: own });
  return visibilityState(chart);
}
