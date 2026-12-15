import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { browserServer, browsers } from "../../scripts/browser/browsers.ts";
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
  "test/browser/{clouds-fallback,hydrate,marks,streaming-clouds,three,three-gpu}.test.ts",
];
const chromium = browsers.filter((engine) => engine.browser === "chromium");
const regular = browsers.map((engine) =>
  engine.browser === "chromium" ? { ...engine, exclude: gpuFiles } : engine,
);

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
          ...browserTests(regular),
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
