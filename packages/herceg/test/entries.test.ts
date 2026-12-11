// What the package's entries export, where it is easy to leak: helpers only
// the adapters and Python's bundles use live in herceg/internal (or are
// imported by path), never in a public entry.

import { describe, expect, it } from "vitest";
import * as spec from "../src/from-spec.ts";
import * as root from "../src/index.ts";
import * as internal from "../src/internal.ts";
import * as layout from "../src/layout.ts";
import * as web from "../src/web.ts";

const INTERNAL = ["chartError", "chartProps", "normalizeLayout", "spelledAs", "tablesOf", "viewOf"];
const SERIALIZERS = [
  "edgePayload",
  "inputEventPayload",
  "inspectionPayload",
  "rowSelectionPayload",
  "selectEventPayload",
  "selectionPayload",
  "viewportEventPayload",
  "viewportPayload",
];

describe("entries", () => {
  it("herceg/internal holds what the adapters share with the engine", () => {
    expect(Object.keys(internal).sort()).toEqual(INTERNAL);
  });

  it.each([
    ["herceg", root, [...INTERNAL, "geometryBytes"]],
    ["herceg/spec", spec, [...INTERNAL, "visibilityState", "restoreVisibility"]],
    ["herceg/layout", layout, INTERNAL],
    ["herceg/web", web, [...INTERNAL, ...SERIALIZERS]],
  ])("%s exports none of the internal helpers", (_, entry, names) => {
    expect(names.filter((name) => name in entry)).toEqual([]);
  });
});
