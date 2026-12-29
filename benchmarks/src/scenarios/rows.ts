// Charts of rows of JSON: the same array of objects, given to each library
// in the way its documentation takes rows, conversion counted in; mounted,
// then replaced whole by another response, as a page polling an API does.

import type { Scenario } from "./types.ts";

const SIZES = [
  { name: "1k", rows: 1_000, samples: 20, warmup: 5 },
  { name: "10k", rows: 10_000, samples: 10, warmup: 3 },
  { name: "100k", rows: 100_000, samples: 5, warmup: 2 },
];

export const ROWS_SCENARIOS: Scenario[] = (["init", "update"] as const).flatMap((operation) =>
  SIZES.map(({ name, rows, samples, warmup }) => ({
    id: `rows-${name}-${operation}`,
    chart: "rows" as const,
    operation,
    series: 3,
    points: rows,
    large: rows >= 100_000,
    tooltip: true,
    samples,
    warmup,
    timeout: 120,
    description: `${operation === "init" ? "" : "replace "}${rows.toLocaleString("en-US")} rows of JSON, 3 lines`,
  })),
);
