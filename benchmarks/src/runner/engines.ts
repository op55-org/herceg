// The engines the harness's own browser tests launch from Node (the driver
// and the frame watch), as the runners launch them, headless: those
// HERCEG_BROWSERS names, as every browser suite reads it ("chromium" for
// Chrome), or all three when it is unset.

import { type Browser, chromium, firefox, webkit } from "playwright";
import { createFirefoxAppData } from "../../../scripts/browser/firefox.ts";
import type { Engine } from "./input.ts";

const NAMES: Record<string, Engine> = { chromium: "chrome", firefox: "firefox", webkit: "webkit" };

export function testedEngines(): Engine[] {
  const chosen = process.env.HERCEG_BROWSERS?.split(",").map((name) => name.trim());
  return Object.keys(NAMES)
    .filter((name) => !chosen || chosen.includes(name))
    .map((name) => NAMES[name]!);
}

export const launchHeadless: Record<Engine, () => Promise<Browser>> = {
  chrome: () => chromium.launch({ channel: "chrome", headless: true }),
  firefox: () => firefox.launch({ headless: true, env: createFirefoxAppData().env }),
  webkit: () => webkit.launch({ headless: true }),
};
