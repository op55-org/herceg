/// <reference types="node" />
// Commands browser tests run in Node, through each engine's own protocol
// where Playwright has nothing for all three. Tests call them as
// `commands.name(...)` from "vitest/browser"; their types are in
// packages/herceg/test/browser/helpers.ts.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserCommand, BrowserCommandContext } from "vitest/node";
import { accessibilityTree } from "./accessibility.ts";
import { firefoxDevTools } from "./browsers.ts";
import { DevTools } from "./firefox-devtools.ts";
import { type HeapPage, retainers as readRetainers } from "./heap-retainers.ts";
import { inspectorSession } from "./webkit-inspector.ts";

/** A real mouse event at a point of the page (not of the test's frame), as a person makes it. */
export interface MouseInput {
  type: "move" | "press" | "release" | "wheel";
  x: number;
  y: number;
  /** For presses and releases: 2 for the second of a double click. */
  clickCount?: number;
  /** For the wheel: sideways, then down, in pixels. */
  deltaX?: number;
  deltaY?: number;
  shift?: boolean;
  /** Control held, as the wheel zooms with it. */
  ctrl?: boolean;
}

/** The event each input makes, which Firefox's input waits for. */
const EVENTS = { move: "pointermove", press: "pointerdown", release: "pointerup", wheel: "wheel" };

/** How many events of `type` the test's frame has seen, counting from the first ask. */
function seen(type: string): number {
  const counts = window as unknown as { hercegEvents?: Record<string, number> };
  counts.hercegEvents ??= {};
  const events = counts.hercegEvents;
  if (events[type] === undefined) {
    events[type] = 0;
    addEventListener(type, () => events[type]!++, { capture: true });
  }
  return events[type];
}

const mouse: BrowserCommand<[MouseInput]> = async (context, input) => {
  const { page } = context;
  // Firefox's protocol answers before the page has the event, and the page
  // gets one move a frame, the last, as a person's; WebKit's, on Linux, may
  // answer before the page has the event too. Each input waits until its
  // event has come, so that it lands before the next and before what the
  // test does after it, as Chrome's does. It asks again and again: a page
  // waiting on the protocol gets no input.
  const frame = context.project.config.browser.name !== "chromium" && (await context.frame());
  const type = EVENTS[input.type];
  const before = frame ? await frame.evaluate(seen, type) : 0;
  if (input.shift) await page.keyboard.down("Shift");
  if (input.ctrl) await page.keyboard.down("Control");
  try {
    await page.mouse.move(input.x, input.y);
    const clickCount = input.clickCount ?? 1;
    if (input.type === "press") await page.mouse.down({ clickCount });
    else if (input.type === "release") await page.mouse.up({ clickCount });
    else if (input.type === "wheel") await page.mouse.wheel(input.deltaX ?? 0, input.deltaY ?? 0);
    for (const start = Date.now(); frame && (await frame.evaluate(seen, type)) === before; )
      if (Date.now() - start > 2000)
        throw new Error(`mouse: no ${type} reached the test's frame at (${input.x}, ${input.y})`);
  } finally {
    if (input.shift) await page.keyboard.up("Shift");
    if (input.ctrl) await page.keyboard.up("Control");
  }
};

/** A real touch at a point of the page, as a finger taps it: for pages whose context has touch. */
const tap: BrowserCommand<[x: number, y: number]> = ({ page }, x, y) => page.touchscreen.tap(x, y);

/**
 * Writes over the stack of the test's page in WebKit: JavaScriptCore scans
 * it conservatively, and a pointer earlier calls left there keeps its
 * object. Deep calls write over them first.
 */
async function overwriteStack(context: BrowserCommandContext): Promise<void> {
  await (await context.frame()).evaluate(() => {
    const deep = (n: number): number => (n === 0 ? 0 : deep(n - 1) + 1);
    return deep(2000);
  });
}

/** Collects the garbage of the test's page, cycles between the DOM and JavaScript too. */
const collectGarbage: BrowserCommand<[]> = async (context) => {
  const engine = context.project.config.browser.name;
  if (engine === "chromium") {
    const session = await context.page.context().newCDPSession(context.page);
    await session.send("HeapProfiler.collectGarbage");
    await session.detach();
  } else if (engine === "webkit") {
    await overwriteStack(context);
    await inspectorSession(context.page).send("Heap.gc");
  } else {
    const devtools = await DevTools.connect(firefoxDevTools);
    try {
      const { processID } = await devtools.target(context.page.url());
      // Shrinking, which drops compiled code: Firefox's compilers write
      // objects they saw into the code they make, a destroyed chart among
      // them, and other collections keep the code of a page that drew a
      // frame in the last second.
      await devtools.runPrivileged(processID, "Cu.forceShrinkingGC(); Cu.forceCC(); Cu.forceGC();");
    } finally {
      devtools.close();
    }
  }
};

/**
 * What holds the objects in the array the page's global `name` holds, as
 * WebKit's heap snapshot traces them from its roots (scripts/browser/
 * heap-retainers.ts); null in the other engines. With HERCEG_HEAP_SNAPSHOTS
 * naming a directory, the snapshot is kept there, which Safari's Web
 * Inspector opens (Timelines, JavaScript Allocations, Import).
 */
const retainers: BrowserCommand<[name: string]> = async (context, name) => {
  if (context.project.config.browser.name !== "webkit") return null;
  const session = inspectorSession(context.page);
  await overwriteStack(context);
  const { snapshotData } = await session.send("Heap.snapshot");
  const directory = process.env.HERCEG_HEAP_SNAPSHOTS;
  let kept = "";
  if (directory) {
    mkdirSync(directory, { recursive: true });
    kept = join(directory, `heap-${Date.now()}.json`);
    writeFileSync(kept, String(snapshotData));
  }
  const remote = async (heapObjectId: number) => {
    const { result } = (await session.send("Heap.getRemoteObject", {
      heapObjectId,
      objectGroup: "retainers",
    })) as { result: { objectId: string } };
    return result.objectId;
  };
  const call = async (objectId: string, functionDeclaration: string, args: object[] = []) => {
    const { result, wasThrown } = (await session.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration,
      arguments: args,
      returnByValue: true,
    })) as { result: { value: unknown }; wasThrown?: boolean };
    return wasThrown ? undefined : result.value;
  };
  let collections: [id: number, objectId: string][] | undefined;
  const page: HeapPage = {
    // A function is named by the start of its source, which tells closures apart.
    describe: async (id) => {
      const source = await remote(id)
        .then((fn) =>
          call(fn, "function () { return String(this).replace(/\\s+/g, ' ').slice(0, 80); }"),
        )
        .catch(() => undefined);
      return source === undefined ? undefined : `{ ${source} }`;
    },
    containing: async (id, containers) => {
      const object = await remote(id).catch(() => undefined);
      if (!object) return [];
      // Only the maps and sets of the test's frame and world (whose global
      // has the array): objects of another world cannot be passed to them.
      if (!collections) {
        collections = [];
        for (const container of containers) {
          const objectId = await remote(container).catch(() => undefined);
          const ours =
            objectId &&
            (await call(objectId, "function (name) { return name in globalThis; }", [
              { value: name },
            ]).catch(() => false));
          if (ours === true) collections.push([container, objectId]);
        }
      }
      // Each map or set alone, as a prototype is named like its instances.
      const holding = await call(
        object,
        "function (...collections) { return collections.flatMap((c, i) => { try { for (const [k, v] of c.entries()) if (k === this || v === this) return [i]; } catch {} return []; }); }",
        collections.map(([, objectId]) => ({ objectId })),
      ).catch(() => undefined);
      return Array.isArray(holding) ? holding.map((i: number) => collections![i]![0]) : [];
    },
  };
  try {
    const read = await readRetainers(String(snapshotData), name, page);
    return kept ? `${read}\nsnapshot: ${kept}` : read;
  } finally {
    await session.send("Runtime.releaseObjectGroup", { objectGroup: "retainers" });
  }
};

/**
 * The page's heaps in bytes once garbage is collected, in Chrome: V8's (`js`)
 * and Blink's (`blink`, where a 2D context keeps what it shaped of the text it
 * measured); null in the other engines, which report no heap sizes.
 */
const heapUsage: BrowserCommand<[]> = async (context) => {
  if (context.project.config.browser.name !== "chromium") return null;
  const session = await context.page.context().newCDPSession(context.page);
  try {
    await session.send("HeapProfiler.collectGarbage");
    const usage = await session.send("Runtime.getHeapUsage");
    return { js: usage.usedSize, blink: usage.embedderHeapUsedSize };
  } finally {
    await session.detach();
  }
};

/**
 * herceg's engine bundled into one file, as notebooks and pages that load
 * it from a script embed it: an ES module, or a script setting the global
 * `herceg` ("iife"), its lazily loaded modules inlined; its main entry, or
 * another (`herceg/layout`'s, "layout").
 */
const bundleHerceg: BrowserCommand<["esm" | "iife", ("index" | "layout")?]> = async (
  _context,
  format,
  entry = "index",
) => {
  const { build } = await import("esbuild");
  const result = await build({
    entryPoints: [fileURLToPath(new URL(`../../packages/herceg/src/${entry}.ts`, import.meta.url))],
    bundle: true,
    write: false,
    format,
    ...(format === "iife" && { globalName: "herceg" }),
    target: "es2022",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "error",
  });
  return result.outputFiles[0]!.text;
};

/** Emulates forced colors (a high-contrast theme) on the test's page, or stops; whether the page now matches. */
const forcedColors: BrowserCommand<[boolean]> = async (context, active) => {
  await context.page.emulateMedia({ forcedColors: active ? "active" : "none" });
  const frame = await context.frame();
  return frame.evaluate(() => matchMedia("(forced-colors: active)").matches);
};

/**
 * The text on the clipboard, after writing `text` there when given: in
 * Chrome, whose pages Playwright lets read the clipboard; null elsewhere.
 */
const clipboard: BrowserCommand<[text?: string]> = async (context, text) => {
  if (context.project.config.browser.name !== "chromium") return null;
  await context.page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const frame = await context.frame();
  return frame.evaluate(async (write) => {
    if (write !== undefined) await navigator.clipboard.writeText(write);
    return navigator.clipboard.readText();
  }, text);
};

export const commands = {
  accessibilityTree: accessibilityTree as BrowserCommand<[string, readonly string[]]>,
  bundleHerceg,
  clipboard,
  collectGarbage,
  forcedColors,
  heapUsage,
  mouse,
  retainers,
  tap,
};
