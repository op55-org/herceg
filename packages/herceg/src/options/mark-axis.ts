/** The value axes marks can name, shared by options and portable-spec validation. */
export const MARK_AXES = ["left", "right"] as const;

/** Why a value cannot name a mark's axis; absent means the default axis. */
export function markAxisProblem(value: unknown): string | undefined {
  if (value === undefined || MARK_AXES.includes(value as (typeof MARK_AXES)[number]))
    return undefined;
  const shown =
    typeof value === "string"
      ? JSON.stringify(value)
      : value !== null && typeof value === "object"
        ? Array.isArray(value)
          ? "an array"
          : "an object"
        : String(value);
  return `unknown value ${shown}; use ${MARK_AXES.map((axis) => JSON.stringify(axis)).join(" or ")}`;
}
