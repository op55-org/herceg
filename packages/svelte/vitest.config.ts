import { svelte } from "@sveltejs/vite-plugin-svelte";
import { createServer, type ViteDevServer } from "vite";
import { defineConfig } from "vitest/config";
import type { BrowserCommand } from "vitest/node";
import { browserServer, browsersOneFileAtATime } from "../../scripts/browser/browsers.ts";
import { commands } from "../../scripts/browser/commands.ts";
import { engineSources } from "../../scripts/browser/engine.ts";

/** What the server rendered of each fixture, once a run: compiling herceg takes seconds. */
const rendered = new Map<string, ReturnType<typeof render>>();

/**
 * Renders a test fixture on a server, as SvelteKit does: in Node, compiled
 * for Svelte's server output. The fixture's module script makes the chart's
 * snapshot, which the browser hydrates with the markup.
 */
const renderOnServer: BrowserCommand<[fixture: string]> = (_context, fixture) => {
  const result = rendered.get(fixture) ?? render(fixture);
  rendered.set(fixture, result);
  return result;
};

async function render(fixture: string) {
  const vite: ViteDevServer = await createServer({
    configFile: false,
    root: new URL(".", import.meta.url).pathname,
    plugins: [svelte({ configFile: false })],
    resolve: { alias: engineSources },
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
    logLevel: "error",
  });
  try {
    const module = (await vite.ssrLoadModule(fixture)) as {
      default: never;
      snapshot(): unknown;
    };
    const server = (await vite.ssrLoadModule("svelte/server")) as typeof import("svelte/server");
    const initial = module.snapshot();
    const { body } = server.render(module.default, { props: { initial } as never });
    return { body, initial };
  } finally {
    await vite.close();
  }
}

export default defineConfig({
  plugins: [svelte({ configFile: false })],
  // Discovering dependencies mid-test can reload the page and lose module mocks.
  // The Svelte plugin also includes the compiler's svelte/* runtime imports.
  optimizeDeps: { include: ["svelte"] },
  resolve: { alias: engineSources },
  test: {
    // Test files use runes, which Svelte compiles only in `.svelte.ts` modules.
    include: ["test/**/*.test.svelte.ts"],
    api: browserServer,
    browser: {
      enabled: true,
      headless: true,
      instances: browsersOneFileAtATime,
      // Garbage collection, for what grids' cells leave behind; server rendering.
      commands: { ...commands, renderOnServer },
    },
  },
});
