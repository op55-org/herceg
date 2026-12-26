/// <reference types="node" />
// The engine's sources under its package's names, which the adapters' suites
// test against: the names in the `paths` of the adapters' tsconfig.json
// files, and no others, so that a test cannot import what the package keeps.

import { fileURLToPath } from "node:url";

const SOURCES = {
  herceg: "index.ts",
  "herceg/spec": "from-spec.ts",
  "herceg/fields": "fields.ts",
  "herceg/layout": "layout.ts",
  "herceg/pivot": "pivot.ts",
  "herceg/grid": "grid.ts",
  "herceg/grid/model": "grid/model.ts",
  "herceg/grid/remote": "grid-remote.ts",
  "herceg/grid/pivot": "grid-pivot.ts",
  "herceg/grid/memory": "grid-memory.ts",
  "herceg/internal": "internal.ts",
};

/** Aliases for Vite's `resolve`: whole names, so "herceg" does not also rewrite "herceg/grid". */
export const engineSources = Object.entries(SOURCES).map(([name, file]) => ({
  find: new RegExp(`^${name}$`),
  replacement: fileURLToPath(new URL(`../../packages/herceg/src/${file}`, import.meta.url)),
}));
