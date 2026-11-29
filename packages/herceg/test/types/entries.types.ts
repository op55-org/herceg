// Type-only names the entries must not export: helpers of the state types,
// and a second VisibilityState in herceg/spec (the root's is the one). Values
// are checked in test/entries.test.ts.

import type * as spec from "../../src/from-spec.ts";
import type * as root from "../../src/index.ts";

// @ts-expect-error eachPanel is the chart's helper, not a spec type
export type EachPanel = typeof root.eachPanel;
// @ts-expect-error STATE_OPTIONS is the chart's helper, not a spec type
export type StateOptions = typeof root.STATE_OPTIONS;
// @ts-expect-error herceg/spec has no VisibilityState of its own
export type SpecVisibility = spec.VisibilityState;
