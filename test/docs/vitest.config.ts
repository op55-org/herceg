// The examples of the first pages a newcomer reads, drawn in Chrome: part of
// `npm run test:browser`. Their types are checked by `npm run typecheck`.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { type Plugin, transformWithOxc } from "vite";
import { defineConfig } from "vitest/config";
import { compileScript, parse } from "vue/compiler-sfc";
import { browserServer, browsers } from "../../scripts/browser/browsers.ts";
import { engineSources } from "../../scripts/browser/engine.ts";
import { writeExamples } from "./examples.ts";

writeExamples();

const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Vue's components, compiled as its own Vite plugin would. */
const vue: Plugin = {
  name: "vue-examples",
  enforce: "pre",
  load(id) {
    if (!id.endsWith(".vue")) return;
    const { descriptor } = parse(readFileSync(id, "utf8"), { filename: id });
    const { content } = compileScript(descriptor, { id, inlineTemplate: true });
    return transformWithOxc(content, id, { lang: "ts" });
  },
};

export default defineConfig({
  root: source("."),
  plugins: [svelte({ configFile: false }), vue],
  optimizeDeps: { include: ["react", "react/jsx-runtime", "react-dom/client", "svelte", "vue"] },
  resolve: {
    alias: [
      // The engine as itself, but for the charts it makes, which the test looks at.
      { find: /^herceg$/, replacement: source("./herceg.ts") },
      { find: /^herceg\/pdf$/, replacement: source("../../packages/herceg/src/pdf.ts") },
      ...engineSources.filter(({ find }) => !find.test("herceg")),
      { find: /^@herceg\/react$/, replacement: source("../../packages/react/src/index.ts") },
      { find: /^@herceg\/svelte$/, replacement: source("../../packages/svelte/src/index.ts") },
      { find: /^@herceg\/vue$/, replacement: source("../../packages/vue/src/index.ts") },
    ],
  },
  // The flags Vue reads, as a bundler defines them.
  define: {
    __VUE_OPTIONS_API__: "true",
    __VUE_PROD_DEVTOOLS__: "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
  },
  test: {
    include: ["*.test.ts"],
    api: browserServer,
    browser: {
      enabled: true,
      headless: true,
      instances: browsers.filter(({ browser }) => browser === "chromium"),
    },
  },
});
