// A chart whose guides need the guide compiler, when the compiler cannot
// load: it draws nothing and exports nothing until the compiler loads, and
// draws again once its configuration no longer needs it, or it loads.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { table } from "../../src/data/table.ts";
import { createChart } from "../../src/dom/chart.ts";
import { line } from "../../src/marks/line.ts";
import { GUIDE_KIT } from "../../src/model/guides.ts";
import type { FormatSpec } from "../../src/spec/guides.ts";

// The compiler's module loads, but making the compiler fails, as a module
// that cannot load would fail the import: at once, or when a test says.
const load = vi.hoisted(() => ({
  failing: (): Promise<never> => Promise.reject(new Error("offline")),
}));
vi.mock("../../src/guides/compile.ts", () => ({ guideCompiler: () => load.failing() }));

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:600px;height:300px";
  document.body.append(host);
});

afterEach(() => {
  host.remove();
});

const data = table({ x: [0, 1, 2], v: [1, 3, 2] });
const texts = () =>
  [...host.querySelectorAll("svg text")].map((text) => text.textContent).filter(Boolean);

it("draws nothing while the compiler cannot load, and draws once nothing needs it", async () => {
  const chart = createChart(host, {
    marks: [line(data, { x: "x", y: "v" })],
    y: { title: "Load", format: { si: "B" } },
  });
  await expect(chart.loading).rejects.toThrow();
  // Still blocked after the failure: no frame, and an export throws what failed.
  chart.render();
  expect(texts()).toEqual([]);
  expect(() => chart.toSVG()).toThrow(
    expect.objectContaining({ phase: "load", message: "offline" }),
  );
  // An update still needing it tries again, and fails again.
  chart.update({ y: { title: "Again", format: { si: "W" } } });
  await expect(chart.loading).rejects.toThrow();
  expect(texts()).toEqual([]);
  // Without what needs the compiler, the chart draws.
  chart.update({ y: { title: "Plain" } });
  await chart.loading;
  chart.render();
  expect(texts()).toContain("Plain");
  chart.destroy();
});

it("keeps what an update drew when a load the update made needless fails", async () => {
  const failing = load.failing;
  let fail: ((error: Error) => void) | undefined;
  load.failing = () => new Promise<never>((_, reject) => (fail = reject));
  const errors: unknown[] = [];
  const chart = createChart(host, {
    marks: [line(data, { x: "x", y: "v" })],
    y: { title: "Load", format: { si: "B" } },
    onError: (error) => errors.push(error),
  });
  const loading = chart.loading;
  await vi.waitFor(() => expect(fail).toBeDefined());
  chart.update({ y: { title: "Plain" } });
  chart.render();
  expect(texts()).toContain("Plain");
  fail!(new Error("offline"));
  await expect(loading).rejects.toThrow("offline");
  chart.render();
  expect(texts()).toContain("Plain");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(errors).toEqual([]);
  expect(chart.toSVG()).toContain("Plain");
  chart.destroy();
  load.failing = failing;
});

// Last: the page has the compiler from here on.
it("asks for the compiler again after a second, and as the page is back online, and draws", async () => {
  const { guideCompiler } = await vi.importActual<typeof import("../../src/guides/compile.ts")>(
    "../../src/guides/compile.ts",
  );
  let asked = 0;
  load.failing = () => {
    asked++;
    return Promise.reject(new Error("offline"));
  };
  const [errors, refusals]: [unknown[], unknown[]] = [[], []];
  const made = (format: FormatSpec, onError: (error: unknown) => void, on: HTMLElement) =>
    createChart(on, {
      marks: [line(data, { x: "x", y: "v" })],
      y: { title: "Load", format },
      onError,
    });
  const chart = made({ si: "B" }, (error) => errors.push(error), host);
  await expect(chart.loading).rejects.toThrow("offline");
  await vi.waitFor(() => expect(asked).toBe(2), { timeout: 3000 });
  await expect(chart.loading).rejects.toThrow("offline");
  // The message stays in the chart's place meanwhile, said once.
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("offline");
  // A chart whose pattern is refused, once the compiler is here.
  const other = document.createElement("div");
  other.style.cssText = host.style.cssText;
  document.body.append(other);
  const refused = made({ number: "bad" }, (error) => refusals.push(error), other);
  await expect(refused.loading).rejects.toThrow("offline");
  load.failing = async () => guideCompiler(GUIDE_KIT) as never;
  window.dispatchEvent(new Event("online"));
  await chart.loading;
  chart.render();
  expect(texts()).toContain("Load");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(errors).toHaveLength(1);
  await refused.loading;
  refused.render();
  expect(refusals).toHaveLength(2);
  expect(other.querySelector('[role="alert"]')?.textContent).toContain("bad");
  chart.destroy();
  refused.destroy();
  other.remove();
});
