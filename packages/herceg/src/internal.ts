// herceg/internal: what the React, Vue, and Svelte adapters and the Python
// package's bundles share with the engine. It is outside Herceg's public API:
// any release may change it, and the adapters depend on the exact herceg
// release they were built with.

export { awaitsData } from "./data/table.ts";
export { normalizeLayout } from "./layout/options.ts";
export { tablesOf, viewOf } from "./marks/layout-mark.ts";
export { chartProps } from "./options/host.ts";
export { spelledAs } from "./options/refuse.ts";
export { chartError } from "./spec/errors.ts";
