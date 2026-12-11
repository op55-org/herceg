// Herceg in pages whose Content Security Policy admits styles only from the
// page's origin and by nonce, and no style attributes (server.ts): the
// policy reports nothing it refused, and what herceg draws still lays out
// as it should once used with the mouse and the keyboard, in the page, in
// a shadow root, and in a frame. A control page checks that the policy is
// in force and its refusals are reported.

import { renderToSnapshot } from "herceg";
import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFirefoxAppData } from "../../scripts/browser/firefox.ts";
import { options, SIZE } from "./hydrated.ts";
import { type StylePolicyServer, serve } from "./server.ts";

declare global {
  interface Window {
    violations: string[];
  }
}

const ENGINES: Record<string, () => Promise<Browser>> = {
  chromium: () => chromium.launch({ channel: "chrome" }),
  firefox: () => firefox.launch({ env: createFirefoxAppData().env }),
  webkit: () => webkit.launch(),
};
const chosen = process.env.HERCEG_BROWSERS?.split(",").map((name) => name.trim());
const engines = Object.keys(ENGINES).filter((name) => !chosen || chosen.includes(name));

let server: StylePolicyServer;

/** The server's markup of the hydrated chart, and how many style attributes it writes. */
const snapshot = renderToSnapshot(options, SIZE);
const styled = snapshot.html.match(/ style="/g)?.length ?? 0;

beforeAll(async () => {
  // The snapshot as a page holds it: in a data block, which no policy runs.
  const data = JSON.stringify(snapshot).replace(/</g, "\\u003c");
  server = await serve(
    { engine: "./engine.ts", adapters: "./adapters.tsx", hydrated: "./hydrated.ts" },
    {
      hydrated: `<div id="host">${snapshot.html}</div><script type="application/json" id="snapshot">${data}</script>`,
    },
  );
});

afterAll(async () => {
  await server?.close();
});

const VIEWPORT = { width: 1000, height: 900 };

/** A page whose every document, frames' too, records the policy's reports from its start. */
async function open(browser: Browser, path: string): Promise<Page> {
  const context = await browser.newContext({ viewport: VIEWPORT });
  await context.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (event) =>
      window.violations.push(
        `${event.effectiveDirective} ${event.blockedURI} ${event.sample} (${event.sourceFile}:${event.lineNumber})`,
      ),
    );
  });
  const page = await context.newPage();
  await page.goto(`${server.origin}${path}`);
  return page;
}

/** What the policy refused in the page and in each of its frames. */
async function violations(page: Page): Promise<string[]> {
  const found: string[] = [];
  for (const frame of page.frames())
    found.push(...(await frame.evaluate(() => window.violations ?? [])));
  return found;
}

describe.each(engines)("a strict style policy in %s", (engine) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await ENGINES[engine]!();
  });
  afterAll(async () => {
    await browser?.close();
  });

  it("is in force, and reports what it refuses", async () => {
    const page = await open(browser, "/control");
    await expect.poll(() => violations(page)).toHaveLength(2);
    // Neither the style element nor the attribute applied: both are as wide as the body.
    const widths = await page.evaluate(() =>
      ["refused", "attribute"].map((id) => document.getElementById(id)!.offsetWidth),
    );
    const body = await page.evaluate(() => document.body.clientWidth);
    expect(widths).toEqual([body, body]);
    await page.context().close();
  });

  it("refuses nothing herceg draws, which lays out as it should once used", async () => {
    const page = await open(browser, "/engine");
    await page.evaluate(() => window.page.ready);
    // The pointer over the line chart, in the page and in the shadow root.
    const tooltips: { left: number; top: number; width: number; position: string }[] = [];
    for (const scope of ["page", "shadow"] as const) {
      const chart = page.locator(`#${scope}-line`);
      await chart.scrollIntoViewIfNeeded();
      const box = (await chart.boundingBox())!;
      // Moves until the tooltip shows: the interaction controller loads with the first.
      let step = 0;
      await expect
        .poll(async () => {
          await page.mouse.move(box.x + box.width / 2 + (step++ % 2), box.y + box.height / 2);
          return (await page.evaluate((scope) => window.page.measure(scope), scope)).tooltip;
        })
        .not.toBeNull();
      tooltips.push((await page.evaluate((scope) => window.page.measure(scope), scope)).tooltip!);
    }
    // Beside the pointer, at the middle of the chart, inside it.
    for (const tooltip of tooltips) {
      expect.soft(tooltip.position).toBe("absolute");
      expect.soft(tooltip.left).toBeGreaterThan(320);
      expect.soft(tooltip.left + tooltip.width).toBeLessThan(640);
    }
    const scopes = ["page", "shadow"] as const;
    for (const scope of scopes) {
      const read = await page.evaluate((scope) => window.page.measure(scope), scope);
      expect.soft(read.columns, scope).toEqual(read.layout);
      expect.soft(read.headerTop, scope).toBe(0);
      expect.soft(read.footerPosition, scope).toBe("sticky");
      expect.soft(read.description, scope).toMatchObject({ position: "absolute", width: "1px" });
      expect.soft(read.kinds, scope).toEqual({
        bar: "absolute",
        chip: "8px",
        symbol: "middle",
        spark: "absolute",
        link: "underline",
        // A row's height, less its border.
        host: "27px",
      });
      expect.soft(read.sheetKept, scope).toBe(true);
    }
    // The keyboard in the grid: the focused cell shows its ring.
    const cell = page.locator("#page-services [role=gridcell]").first();
    await cell.scrollIntoViewIfNeeded();
    await cell.click();
    await page.keyboard.press("ArrowDown");
    const focused = await page.evaluate(() => window.page.measure("page").focus);
    expect.soft(focused).toEqual({ role: "gridcell", outline: "solid 2px" });
    // Scrolled, the header stays at the top and the totals at the bottom.
    await page.evaluate(() => window.page.scroll("page", 2000));
    const scrolled = await page.evaluate(() => window.page.measure("page"));
    expect.soft(scrolled.scrollTop).toBeGreaterThan(1000);
    expect.soft(scrolled.headerTop).toBe(0);
    expect.soft(scrolled.footerBottom).toBeGreaterThanOrEqual(0);
    expect.soft(scrolled.footerBottom).toBeLessThan(20);
    // The frame's grid and chart.
    const framed = await page.evaluate(() => window.page.measure("frame"));
    expect.soft(framed.columns).toEqual(framed.layout);
    expect.soft(framed.kinds.chip).toBe("8px");
    expect.soft(framed.sheetKept).toBe(true);
    // The pivot's notice and the remote grid's status sit over the bottom of their grids.
    expect.soft(await page.evaluate(() => window.page.notices())).toEqual({
      pivot: "absolute",
      remote: "absolute",
    });
    // The failure view, styled once its module loads.
    expect.soft(await page.evaluate(() => window.page.failure())).toEqual({
      background: "rgb(255, 248, 247)",
      position: "absolute",
    });
    // Static SVG inlined into the page keeps its strokes' width.
    expect.soft(await page.evaluate(() => window.page.inlineSvg())).toEqual({
      strokes: ["non-scaling-stroke"],
    });
    // A PNG of the chart drawn in prepared fonts, its text in their glyphs as without the policy.
    const png = await page.evaluate(() => window.page.png());
    await page.evaluate(() => window.page.frame());
    expect(await violations(page)).toEqual([]);
    await page.context().close();
    const unrestricted = await open(browser, "/engine?policy=none");
    await unrestricted.evaluate(() => window.page.ready);
    expect(await unrestricted.evaluate(() => window.page.png())).toEqual(png);
    await unrestricted.context().close();
  });

  it("refuses nothing the adapters draw, sized as their props say", async () => {
    const page = await open(browser, "/adapters");
    const laid = { chart: [true, 240], grid: 200, columns: [0, 120] };
    await expect
      .poll(() => page.evaluate(() => window.adapters.sizes()))
      .toEqual({ react: laid, vue: laid, svelte: laid });
    expect(await violations(page)).toEqual([]);
    await page.context().close();
  });

  it("hydrates a server's chart as without the policy, refusing only the markup's style attributes", async () => {
    // What first paint is not yet: the server's markup writes style attributes, which the policy refuses.
    expect(styled).toBeGreaterThan(0);
    const read = async (path: string) => {
      const page = await open(browser, path);
      await page.waitForFunction(() => window.hydrated);
      const served = await page.evaluate(() => window.hydrated.served);
      const refusedServed = await violations(page);
      const hydrated = await page.evaluate(() => window.hydrated.hydrate());
      const tree = await page.locator("#host").ariaSnapshot();
      const png = await page.evaluate(() => window.hydrated.png());
      const failure = await page.evaluate(() => window.hydrated.fail());
      const refused = await violations(page);
      await page.context().close();
      return { served, refusedServed, hydrated, tree, png, failure, refused };
    };
    const strict = await read("/hydrated");
    const unrestricted = await read("/hydrated?policy=none");
    expect(unrestricted.refused).toEqual([]);
    // Refused as parsed, and nothing after: every report is of a style attribute of the markup.
    expect(strict.refusedServed.length).toBeGreaterThan(0);
    expect(strict.refused).toEqual(strict.refusedServed);
    expect(strict.refused.every((report) => report.startsWith("style-src-attr"))).toBe(true);
    // Before the script: unsized, its legend in the flow under it.
    expect(strict.served).not.toEqual(unrestricted.served);
    // Taken over, it is as without the policy: at once, and once drawn.
    expect(strict.hydrated).toEqual(unrestricted.hydrated);
    expect(strict.hydrated.taken).toEqual(unrestricted.served);
    // The server's height, and the width of the page it fills.
    expect(strict.hydrated.drawn.root).toEqual([VIEWPORT.width, SIZE.height, "relative"]);
    expect(strict.hydrated.drawn.swatch).toBe("2px");
    expect(strict.tree).toBe(unrestricted.tree);
    expect(strict.png).toBe(unrestricted.png);
    expect(strict.failure).toEqual({ background: "rgb(255, 248, 247)", position: "absolute" });
  });
});
