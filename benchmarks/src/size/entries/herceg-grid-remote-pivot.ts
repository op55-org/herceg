import {
  createRemotePivotGrid,
  createRemotePivotModel,
  type GridSource,
  type PivotWindow,
} from "herceg/grid/remote";

export function render(element: HTMLElement, _x: Float64Array, _y: Float64Array) {
  // A server's source, as the pivot's records live where they are summed:
  // requests and windows go over HTTP as JSON, the wire's own shape.
  const ask = async <T>(path: string, request: unknown, signal: AbortSignal): Promise<T> => {
    const response = await fetch(path, { method: "POST", body: JSON.stringify(request), signal });
    return response.json();
  };
  const source: GridSource = {
    schema: { source: "values", version: "1", fields: { t: "time", v: "number" }, key: null },
    rows: (request, signal) => ask("/rows", request, signal),
    pivot: (request, signal) => ask<PivotWindow>("/pivot", request, signal),
  };
  const model = createRemotePivotModel({
    source,
    query: {
      pivot: {
        by: [{ field: "t", unit: "day" }],
        across: { field: "t", unit: "hour" },
        aggregate: [{ op: "mean", field: "v", as: "mean" }],
        totals: true,
      },
    },
  });
  return createRemotePivotGrid(element, { model, ariaLabel: "Values by day and hour" });
}
