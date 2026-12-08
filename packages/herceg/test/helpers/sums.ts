import cases from "../fixtures/aggregation-sums.json";

/** Portable cases shared with Python; spell nonfinite numbers out in JSON. */
export const sumCases = cases.map(({ name, values, sum }) => ({
  name,
  values: values.map((value) => (typeof value === "string" ? Number(value) : value)),
  sum: sum ?? Number.NaN,
}));
