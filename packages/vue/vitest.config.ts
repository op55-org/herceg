import { defineConfig } from "vitest/config";
import { browserServer, browsersOneFileAtATime } from "../../scripts/browser/browsers.ts";
import { commands } from "../../scripts/browser/commands.ts";
import { engineSources } from "../../scripts/browser/engine.ts";

export default defineConfig({
  // Discovering dependencies mid-test can reload the page and lose module mocks.
  optimizeDeps: { include: ["vue", "vue/server-renderer"] },
  resolve: {
    alias: [
      ...engineSources,
      // Vue's full build compiles the tests' inline templates at runtime, as
      // an SFC compiler would at build time; its production build, as
      // applications ship it (the development build also keeps components
      // for its devtools for its first seconds on a page, which tests of
      // what is collected would see).
      { find: /^vue$/, replacement: "vue/dist/vue.esm-browser.prod.js" },
      // The server renderer of the SSR tests renders with that same runtime.
      { find: /^@vue\/runtime-dom$/, replacement: "vue/dist/vue.esm-browser.prod.js" },
    ],
  },
  // The flags the server renderer's bundler build reads, as a bundler defines them.
  define: {
    __VUE_OPTIONS_API__: "true",
    __VUE_PROD_DEVTOOLS__: "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "true",
  },
  test: {
    include: ["test/**/*.test.ts"],
    api: browserServer,
    browser: {
      enabled: true,
      headless: true,
      instances: browsersOneFileAtATime,
      // Garbage collection, for what grids' cells leave behind.
      commands,
    },
  },
});
