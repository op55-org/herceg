// Pages under a strict style policy, served over HTTP with the policy in a
// header, in Chrome, Firefox, and WebKit: part of `npm run test:browser`.
// HERCEG_BROWSERS picks some, as for the browser tests.
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: new URL(".", import.meta.url).pathname,
  // The test renders a snapshot on the "server" from source, as the page's bundle reads it.
  resolve: {
    alias: [
      {
        find: /^herceg$/,
        replacement: new URL("../../packages/herceg/src/index.ts", import.meta.url).pathname,
      },
    ],
  },
  test: {
    include: ["*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
