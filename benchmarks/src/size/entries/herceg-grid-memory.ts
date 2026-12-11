import { table, time } from "herceg";
import { memorySource } from "herceg/grid/memory";
import { createRemoteGrid, createRemoteGridModel } from "herceg/grid/remote";

export function render(element: HTMLElement, x: Float64Array, y: Float64Array) {
  // The remote grid of herceg-grid-remote, its rows served by the reference source.
  const source = memorySource(table({ t: time(x), v: y }));
  const model = createRemoteGridModel({ source, columns: [{ field: "t" }, { field: "v" }] });
  return createRemoteGrid(element, { model, ariaLabel: "Values" });
}
