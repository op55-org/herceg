import { defineConfig } from "vitest/config";
import { browserServer, browsersOneFileAtATime } from "../../scripts/browser/browsers.ts";
import { commands } from "../../scripts/browser/commands.ts";
import { engineSources } from "../../scripts/browser/engine.ts";

export default defineConfig({
  // Prebundle every entry used by the tests, including the JSX transform.
  // Discovering dependencies mid-test can reload the page and lose module mocks.
  optimizeDeps: {
    include: ["react", "react/jsx-runtime", "react-dom", "react-dom/client", "react-dom/server"],
  },
  resolve: { alias: engineSources },
  test: {
    include: ["test/**/*.test.tsx"],
    // The dashboard's tests drag with the mouse, which Firefox captures only once it has been over the page.
    setupFiles: ["../../scripts/browser/setup.ts"],
    api: browserServer,
    browser: {
      enabled: true,
      headless: true,
      instances: browsersOneFileAtATime,
      // Real input, for the dashboard in a scrolling page.
      commands,
    },
  },
});
