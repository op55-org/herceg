import { defineConfig } from "vitest/config";
import { browserServer, browsers } from "../../scripts/browser/browsers.ts";
import { commands } from "../../scripts/browser/commands.ts";

const engine = (file: string) =>
  new URL(`../../packages/herceg/src/${file}`, import.meta.url).pathname;

export default defineConfig({
  root: new URL(".", import.meta.url).pathname,
  resolve: {
    // Exact matches, so "herceg" does not also rewrite "herceg/spec".
    alias: [
      { find: /^herceg$/, replacement: engine("index.ts") },
      { find: /^herceg\/spec$/, replacement: engine("from-spec.ts") },
      { find: /^herceg\/web$/, replacement: engine("web.ts") },
      { find: /^herceg\/internal$/, replacement: engine("internal.ts") },
    ],
  },
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["../../scripts/browser/setup.ts"],
    api: browserServer,
    browser: {
      enabled: true,
      headless: true,
      instances: browsers,
      commands,
    },
  },
});
