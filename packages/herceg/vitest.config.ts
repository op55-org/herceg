import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { browserServer, browsers, touchBrowsers } from "../../scripts/browser/browsers.ts";
import { commands } from "../../scripts/browser/commands.ts";
import { tileResponse } from "./test/fixtures/tile-server.ts";

/** The test tile service at /tiles/ (test/fixtures/tile-server.ts), for street maps' tests. */
const tiles: Plugin = {
  name: "test-tiles",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const answer = tileResponse(new URL(request.url ?? "/", "http://localhost"));
      if (!answer) return next();
      setTimeout(() => {
        response.writeHead(answer.status, {
          "content-type": answer.type,
          "cache-control": "no-store",
        });
        response.end(answer.body);
      }, answer.delay);
    });
  },
};

// Large software WebGL draws on CI can stall animation frames in other
// Chrome tabs. Run these files alone after the parallel files. The GPU
// fallback contract draws no WebGL; it runs here only because the
// contracts/gpu* pattern keeps the GPU contracts together.
const gpuFiles = [
  "test/browser/network-gpu*.test.ts",
  "test/browser/contracts/gpu*.test.ts",
  "test/browser/{clouds-fallback,clouds-layer,clouds-shapes,hydrate,marks,streaming-clouds,three,three-gpu}.test.ts",
];
// Pages with a finger for a pointer, in browsers of their own, which
// `npm run test:touch` runs apart from the others' (scripts/browser/run.mjs
// says why).
const touchFiles = "test/browser/touch/**/*.test.ts";
// What these check, the engine computes before a browser draws, measures, or
// takes input: every browser gives the same answer, so Chrome alone runs
// them. None proves a contract, which every browser has to.
const chromeFiles = [
  "test/browser/{brush-phases,early-state,empty-value,hover-reading,hydrate-state}.test.ts",
  "test/browser/{inspection-ties,item-geometry,legend-actions,legend-entry-marks}.test.ts",
  "test/browser/{limits,missing-category,provenance-early,radar-color,restore}.test.ts",
  "test/browser/{revision,spec,state-scopes,time-context}.test.ts",
];
const chromium = browsers.filter((engine) => engine.browser === "chromium");
const regular = browsers.map((engine) => ({
  ...engine,
  exclude: [...(engine.browser === "chromium" ? gpuFiles : chromeFiles), touchFiles],
}));

function browserTests(instances: typeof browsers) {
  return {
    setupFiles: ["../../scripts/browser/setup.ts"],
    api: browserServer,
    browser: { enabled: true, headless: true, instances, commands },
  };
}

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["test/**/*.test.ts"],
          exclude: ["test/browser/**"],
          environment: "node",
        },
      },
      {
        plugins: [tiles],
        test: {
          name: "browser",
          include: ["test/browser/**/*.test.ts"],
          exclude: [touchFiles],
          ...browserTests(regular),
        },
      },
      {
        plugins: [tiles],
        test: {
          name: "browser-touch",
          include: [touchFiles],
          fileParallelism: false,
          ...browserTests(touchBrowsers),
        },
      },
      ...chromium.map((engine) => ({
        plugins: [tiles],
        test: {
          name: "browser-gpu",
          include: gpuFiles,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
          ...browserTests([engine]),
        },
      })),
    ],
  },
});
