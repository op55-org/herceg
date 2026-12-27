// The types axes and position scales take. The full check of options and
// portable-spec validation refuse others here, so that they agree: other
// libraries' `type: "category"` would else be passed over over numbers.

const TYPES: readonly unknown[] = ["linear", "log", "time"];

/**
 * Why `type` cannot be an axis' or a position scale's, naming how the
 * caller gives a column of categories (`column`); undefined where it can,
 * or is absent.
 */
export function axisTypeProblem(type: unknown, column: string): string | undefined {
  if (type === undefined || TYPES.includes(type)) return undefined;
  return `expected "linear", "log", or "time"; received ${JSON.stringify(type)}; for categories, leave type out and give the column as ${column} (domain orders them)`;
}
