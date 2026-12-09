import { describe, expect, it } from "vitest";
import { namesCategories, selectionPayload } from "../../src/web/events.ts";

describe("selection payloads", () => {
  it("mark a y range of a right axis of times as times", () => {
    const owner = {
      scales: [{ scale: "yRight" as const, instance: "", type: "time" as const, panels: ["b"] }],
      panels: ["b"],
    };
    const payload = selectionPayload(
      { kind: "brush", x: null, y: [0, 86_400_000], lasso: null },
      owner,
    );
    expect(payload).toMatchObject({ kind: "brush", y: [0, 86_400_000], time: ["y"] });
  });
});

describe("selections naming categories", () => {
  it("count a range ending at the missing category's band, null, as naming categories", () => {
    const brush = (x: [string | null, string | null] | [number, number]) =>
      ({ kind: "brush", x, y: null, lasso: null }) as const;
    expect(namesCategories(brush([null, null]))).toBe(true);
    expect(namesCategories(brush([null, "a"]))).toBe(true);
    expect(namesCategories(brush(["a", "b"]))).toBe(true);
    expect(namesCategories(brush([0, 1]))).toBe(false);
    expect(namesCategories(null)).toBe(false);
  });
});
