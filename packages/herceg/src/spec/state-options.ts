// The state options' names, and a state's value for each panel: what the
// chart and static output read of the state types (state.ts, which holds
// types only).

/** The state options (see `StateSpec`). */
export const STATE_OPTIONS = ["selection", "viewport", "visibility", "drillRoot"] as const;

/** A state's value for the chart, or for each panel where they have their own (see `Scoped`). */
export function eachPanel(state: unknown): [string | undefined, unknown][] {
  if (state === undefined) return [];
  return state && typeof state === "object" && "panels" in state
    ? Object.entries(state.panels as Record<string, unknown>)
    : [[undefined, state]];
}
