// The harness's frame watch (page/frames.ts) in every engine the runners
// drive: the pre-paint reading sees what the frame's animation callbacks
// drew and nothing queued after them, the frame's time comes after that
// reading, every consecutive frame is observed, and a watch another one
// replaced in the same frame counts as unobserved. Launches Chrome,
// Firefox, and WebKit itself, or those HERCEG_BROWSERS names.

import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { build } from "esbuild";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchHeadless, testedEngines } from "./engines.ts";

interface Seen {
  value: number | undefined;
  observed: boolean;
  /** The frame's time after the reading. */
  after: boolean;
}

declare global {
  interface Window {
    /** `count` consecutive checked frames, each drawing its index in an animation callback queued after the watch's. */
    consecutive(count: number): Promise<Seen[]>;
    /** A frame whose animation callback draws 1 and queues a task that draws 2. */
    queuedAfter(): Promise<Seen>;
    /** Two watches set in one frame: whether each one's reading ran, and each one's frame end. */
    twice(): Promise<{ first: boolean[]; second: boolean[] }>;
  }
}

const PAGE = `
import { checkedFrame, watchFrame } from "./src/page/frames.ts";
let drawn = 0;
const checked = () => {
  let readAt = 0;
  const frame = checkedFrame(() => {
    readAt = performance.now();
    return drawn;
  });
  return frame.then((f) => ({ value: f.value, observed: f.observed, after: f.time >= readAt }));
};
window.consecutive = async (count) => {
  const seen = [];
  for (let i = 0; i < count; i++) {
    const frame = checked();
    requestAnimationFrame(() => { drawn = i; });
    seen.push(await frame);
  }
  return seen;
};
window.queuedAfter = () => {
  const frame = checked();
  requestAnimationFrame(() => {
    drawn = 1;
    setTimeout(() => { drawn = 2; });
  });
  return frame;
};
window.twice = () =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      const first = [false, false];
      const second = [false, false];
      let ended = 0;
      const end = () => { if (++ended === 2) resolve({ first, second }); };
      watchFrame(() => { first[0] = true; }, (_t, observed) => { first[1] = observed; end(); });
      watchFrame(() => { second[0] = true; }, (_t, observed) => { second[1] = observed; end(); });
    });
  });
`;

let server: Server;
let origin: string;
beforeAll(async () => {
  const bundle = await build({
    stdin: { contents: PAGE, resolveDir: join(import.meta.dirname, "..", ".."), loader: "ts" },
    bundle: true,
    format: "esm",
    write: false,
    logLevel: "warning",
  });
  const script = bundle.outputFiles[0]!.text;
  server = createServer((request, response) => {
    if (request.url === "/page.js") {
      response.writeHead(200, { "content-type": "text/javascript" }).end(script);
      return;
    }
    response
      .writeHead(200, { "content-type": "text/html" })
      .end('<!doctype html><body><script type="module" src="/page.js"></script></body>');
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});
afterAll(() => server?.close());

describe.each(testedEngines())("the frame watch in %s", (engine) => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await launchHeadless[engine]();
    page = await browser.newPage({ viewport: { width: 400, height: 300 } });
    await page.goto(origin);
    await page.waitForFunction(() => window.consecutive !== undefined);
  }, 60_000);
  afterAll(() => browser?.close());

  it("reads each consecutive frame before it paints, after its animation callbacks", async () => {
    const seen = await page.evaluate(() => window.consecutive(30));
    expect(seen.map((frame) => frame.value)).toEqual(Array.from({ length: 30 }, (_, i) => i));
    expect(seen.every((frame) => frame.observed && frame.after)).toBe(true);
  });

  it("does not credit a frame with what a task queued after it drew", async () => {
    const seen = await page.evaluate(() => window.queuedAfter());
    expect(seen).toEqual({ value: 1, observed: true, after: true });
  });

  it("counts a watch another replaced in the same frame as unobserved", async () => {
    const { first, second } = await page.evaluate(() => window.twice());
    expect(first).toEqual([false, false]);
    expect(second).toEqual([true, true]);
  });
});
