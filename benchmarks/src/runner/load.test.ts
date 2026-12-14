// Production load bundles, including the registrations an ordinary adapter
// imports for more than one chart, and cache reuse in each measured engine.
import { gunzipSync } from "node:zlib";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type ChartType, SCENARIOS, scenario } from "../scenarios/index.ts";
import { serve } from "./build.ts";
import { launchHeadless, testedEngines } from "./engines.ts";
import { buildLoadPage, type LoadPage, visitLoad } from "./load.ts";

const gzip = new Map<string, Buffer>();
const pages = await serve({ gzip });
// The same compressed, paced responses as the Slow 4G case, on a fast
// link so the tests check the path without benchmarking the machine.
const paced = await serve({ gzip, throttle: { latencyMs: 1, bitsPerSecond: 100_000_000 } });
afterAll(() => {
  pages.close();
  paced.close();
});

const libraries: Partial<Record<ChartType, string[]>> = {
  line: [
    "herceg",
    "echarts",
    "chartjs",
    "tanstack",
    "plotly",
    "uplot",
    "herceg-react",
    "herceg-cpu",
  ],
  bar: ["herceg", "echarts", "chartjs", "tanstack", "plotly"],
  scatter: ["herceg", "echarts", "chartjs", "tanstack", "plotly"],
  heatmap: ["herceg", "echarts", "tanstack", "plotly"],
};
const builds = new Map<string, LoadPage>();

for (const engine of testedEngines())
  describe(`load pages in ${engine}`, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await launchHeadless[engine]();
    });
    afterAll(async () => {
      await browser?.close();
    });

    for (const s of SCENARIOS.filter((s) => s.load)) {
      const supported = libraries[s.chart];
      if (!supported) throw new Error(`Missing load coverage for ${s.chart}`);
      for (const library of supported) {
        it(`verifies the compressed ${library} ${s.id} bundle and reuses its static assets`, async () => {
          const key = `${library}-${s.chart}`;
          const build = builds.get(key) ?? (await buildLoadPage(library, s, gzip));
          builds.set(key, build);
          const html = gunzipSync(gzip.get(build.html)!).toString();
          if (library === "herceg") expect(html).toContain('rel="modulepreload"');
          if (library === "uplot") expect(html).toContain('rel="stylesheet"');
          for (const visit of ["check", "warmAsset"] as const) {
            const context = await browser.newContext();
            try {
              const server = visit === "check" ? paced : pages;
              const load = await visitLoad(context, server, build, { ...s, timeout: 15 }, visit);
              if ("incorrect" in load) throw new Error(load.incorrect);
              const paths = visit === "warmAsset" ? [build.html] : [build.html, ...build.assets];
              const initial = paths.reduce((sum, path) => sum + gzip.get(path)!.length, 0);
              expect(load.transferBytes).toBeGreaterThanOrEqual(initial);
              if (library === "uplot") expect(load.transferBytes).toBe(initial);
            } finally {
              await context.close();
            }
          }
        });
      }
    }
  });

if (testedEngines().includes("chrome")) {
  it("shows a complete chart with the validation and interaction requests held back", async () => {
    const browser = await launchHeadless.chrome();
    try {
      for (const id of [
        "line-small-init",
        "bar-small-init",
        "scatter-medium-init",
        "heatmap-medium-init",
      ]) {
        const s = { ...scenario(id), timeout: 10 };
        const build = await buildLoadPage("herceg", s, gzip);
        const context = await browser.newContext();
        try {
          // Only respond to scripts in the static graph. The context closes
          // with any later imports still pending.
          await context.route("**/*.js", (route) => {
            if (build.assets.includes(new URL(route.request().url()).pathname))
              return route.continue();
          });
          const load = await visitLoad(context, pages, build, s, "check");
          expect(load, id).toMatchObject({
            transferBytes: [build.html, ...build.assets].reduce(
              (n, path) => n + gzip.get(path)!.length,
              0,
            ),
          });
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  });

  it("refuses a warm-asset sample when the browser refetched the script", async () => {
    const browser = await launchHeadless.chrome();
    try {
      const s = scenario("line-small-init");
      const build = await buildLoadPage("uplot", s, gzip);
      const context = await browser.newContext();
      // Playwright turns off its HTTP cache when routing is on.
      await context.route("**/*", (route) => route.continue());
      await expect(visitLoad(context, pages, build, s, "warmAsset")).rejects.toThrow(
        "fetched again",
      );
    } finally {
      await browser.close();
    }
  });
}
