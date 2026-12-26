/// <reference types="node" />
// The engines every browser test suite runs in: the installed Google Chrome,
// and Playwright's Firefox and WebKit builds (`npx playwright install firefox
// webkit`). `HERCEG_BROWSERS=chromium` (or a list, `firefox,webkit`) runs
// only those.

import { join } from "node:path";
import { playwright } from "@vitest/browser-playwright";
import type { BrowserInstanceOption } from "vitest/node";
import { createFirefoxAppData } from "./firefox.ts";

const firefoxData = createFirefoxAppData();

/** Where Firefox's remote debugging protocol listens, for what Juggler does not offer. */
export const firefoxDevTools = join(firefoxData.directory, "devtools.sock");

const engines: BrowserInstanceOption[] = [
  { browser: "chromium", provider: playwright({ launchOptions: { channel: "chrome" } }) },
  {
    browser: "firefox",
    // Its pages share one mouse: real input in test files running at once
    // lands in each other's drags.
    fileParallelism: false,
    provider: playwright({
      launchOptions: {
        env: firefoxData.env,
        args: ["-start-debugger-server", firefoxDevTools],
        firefoxUserPrefs: {
          // Firefox has refused WebGL2 for whole runs on some Linux runners,
          // where it draws with Mesa's software renderer; whether the GPU
          // tests run is not left to its graphics blocklist.
          "webgl.force-enabled": true,
          "devtools.debugger.remote-enabled": true,
          "devtools.chrome.enabled": true,
          "devtools.debugger.prompt-connection": false,
        },
      },
    }),
  },
  {
    browser: "webkit",
    // On Linux CI, WebKit has hung in a file, or closed its page mid-file,
    // while files ran at once; there its files run one at a time.
    fileParallelism: !process.env.CI,
    provider: playwright(),
  },
];

/** A context whose primary pointer is a finger: `(pointer: coarse)` in every engine. */
const contextOptions = { hasTouch: true };
const touchEngines: BrowserInstanceOption[] = [
  {
    browser: "chromium",
    provider: playwright({ launchOptions: { channel: "chrome" }, contextOptions }),
  },
  {
    browser: "firefox",
    provider: playwright({ launchOptions: { env: firefoxData.env }, contextOptions }),
  },
  { browser: "webkit", provider: playwright({ contextOptions }) },
];

const chosen = process.env.HERCEG_BROWSERS?.split(",").map((name) => name.trim());
for (const name of chosen ?? [])
  if (!engines.some(({ browser }) => browser === name))
    throw new Error(
      `HERCEG_BROWSERS: no browser "${name}"; name chromium, firefox, or webkit, comma-separated`,
    );

/**
 * The test server's address, for every config's browser project (`api`).
 * Bound to "localhost", Vite takes ::1 alone when another program holds
 * 127.0.0.1 on its port (Android's adb can take Vitest's default, 63315),
 * and Firefox, which reaches localhost over IPv4, then connects to that
 * program and never starts. Bound to IPv4, Vite sees the clash and moves on.
 */
export const browserServer = { host: "127.0.0.1" };

const named = ({ browser }: BrowserInstanceOption) => !chosen || chosen.includes(browser);

export const browsers = engines.filter(named);

/** `browsers` with pages touched by a finger, and no finer pointer. */
export const touchBrowsers = touchEngines.filter(named);

/**
 * `browsers` with WebKit running one file at a time everywhere, for the
 * adapters' suites. Their collection tests (a chart or grid let go after
 * unmount) failed about one run in five while WebKit ran their files at
 * once on a loaded machine, and passed every run one file at a time, which
 * costs their small suites seconds. The engine's suite keeps WebKit's files
 * at once locally: one at a time takes it from about 30 s to 180 s.
 */
export const browsersOneFileAtATime = browsers.map((engine) =>
  engine.browser === "webkit" ? { ...engine, fileParallelism: false } : engine,
);
