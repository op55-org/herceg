// The scopes of a chart's state that come and go with what draws them:
// facets' and subplots' own axes, and layout marks' planes, trees,
// networks, and cameras (the chart's state, dom/chart-state.ts, keeps a
// record of each while the chart draws it). Charts reach this module
// through their facets, subplots, or layout marks (their `stateScopes`);
// a chart of one panel, whose scopes are all its own for its life,
// carries none of it.

import type { ItemChanges } from "./item-views.ts";
import type { ChartModel, ViewReport } from "./model.ts";
import { viewReport } from "./view-report.ts";

/**
 * A lifetime of a scope of the chart's state: the revision it began at,
 * that of its newest change since, and the last report of one (its event's
 * name and the event), which a refused conditional write reports again.
 */
export interface Life {
  readonly born: number;
  mutated: number;
  report?: readonly [type: string, event: { readonly revision: number }];
}

/** What a chart's state lends what makes its scopes (see `StateHost`, dom/chart-state.ts). */
export interface ScopesHost {
  readonly model: ChartModel;
  /** The view revision reported last. */
  viewRevision(): number;
}

/** What a chart's state does with the scopes that come and go. */
export interface StateScopes {
  /**
   * Takes the scopes of the scene just built as the chart's, in `lives`,
   * which keeps their records: `fixed` ones stay, those the scene no
   * longer has go, and those it has for the first time are born at the
   * revision it draws (creation counts as a change), or for the `first`
   * scene, with the chart.
   */
  reconcile(
    model: ChartModel,
    lives: Map<string, Life>,
    fixed: readonly string[],
    first: boolean,
  ): void;
  /**
   * The state of scopes `scopes` of a write of `type` to `target`'s panel
   * (and node `what`, a move's) as it is, as their report gives it but for its
   * cause and revision: what a write refused for a basis older than them
   * reports, views at the view revision reported last.
   */
  current(
    host: ScopesHost,
    type: string,
    target: { readonly panel?: string | undefined },
    scopes: readonly string[],
    what: unknown,
  ): Omit<ViewReport, "cause"> | ItemChanges[keyof ItemChanges];
}

export const STATE_SCOPES: StateScopes = {
  reconcile(model, lives, fixed, first) {
    const born = first ? 0 : model.revision;
    const live = new Set([...fixed, ...model.instances.keys(), ...(model.items?.owners() ?? [])]);
    for (const scope of lives.keys()) if (!live.has(scope)) lives.delete(scope);
    for (const scope of live) if (!lives.has(scope)) lives.set(scope, { born, mutated: born });
  },

  current(host, type, { panel }, scopes, what) {
    const { model } = host;
    const { items } = model;
    if (type !== "viewport") return items!.now(type as keyof ItemChanges, panel, what as string);
    // Axes' instances, and planes' axes, which a reset of every view writes together.
    const axes = scopes.filter((scope) => model.instances.has(scope));
    return {
      viewRevision: host.viewRevision(),
      ...(panel !== undefined && { panel }),
      ...viewReport(model, axes, [], items?.planesNow(scopes)),
    };
  },
};
