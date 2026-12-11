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
          setupFiles: ["../../scripts/browser/setup.ts"],
          api: browserServer,
          browser: {
            enabled: true,
            headless: true,
            instances: browsers,
            commands,
          },
        },
      },
    ],
  },
});
