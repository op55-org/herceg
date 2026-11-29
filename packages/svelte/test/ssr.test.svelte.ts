// Server rendering: Svelte's server output, made in Node as SvelteKit makes
// it, hydrated in the browser without a mismatch, the chart adopting its nodes.

import { ChartError, type ChartSnapshot, type Chart as HercegChart } from "herceg";
import { flushSync, hydrate, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";
import Hydrated from "./Hydrated.svelte";

declare module "vitest/browser" {
  interface BrowserCommands {
    renderOnServer(fixture: string): Promise<{ body: string; initial: ChartSnapshot }>;
  }
}

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  host.style.width = "600px";
  document.body.append(host);
});

afterEach(() => {
  host.remove();
});

describe("server rendering", () => {
  it("hydrates without a mismatch, and the chart takes the server's nodes over", async () => {
    const { body, initial } = await commands.renderOnServer("/test/Hydrated.svelte");
    host.innerHTML = body;
    const figure = host.querySelector("[role=figure]")!;
    const nodes = [...host.querySelectorAll("svg [data-kind]")];
    expect(nodes.length).toBeGreaterThan(0);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const props = $state<{ initial: ChartSnapshot; chart: HercegChart | null }>({
      initial,
      chart: null,
    });
    const app = hydrate(Hydrated, { target: host, props, recover: false });
    flushSync();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    expect(props.chart!.root).toBe(figure);
    // The mark component was there when the chart took the markup over.
    expect([...host.querySelectorAll("svg [data-kind]")]).toEqual(nodes);
    expect(props.chart!.getLegend()).toHaveLength(1);
    unmount(app);
  });

  it("reports another release's snapshot as its chart's errors, and mounts afresh", async () => {
    const { body, initial } = await commands.renderOnServer("/test/Hydrated.svelte");
    host.innerHTML = body;
    const errors: ChartError[] = [];
    const props = $state<{ initial: ChartSnapshot; chart: HercegChart | null }>({
      initial: { ...initial, release: "0.0.1" },
      chart: null,
    });
    const app = hydrate(Hydrated, {
      target: host,
      props: Object.assign(props, { onerror: (error: ChartError) => errors.push(error) }),
      recover: false,
    });
    flushSync();
    expect(errors.map((error) => [error instanceof ChartError, error.code, error.path])).toEqual([
      [true, "load-failed", "initial"],
    ]);
    // The server's markup went; the chart drew in its place.
    expect(host.querySelectorAll("[role=figure]")).toHaveLength(1);
    expect(props.chart!.root.isConnected).toBe(true);
    unmount(app);
  });

  it("throws another release's snapshot to a boundary with errorMode throw", async () => {
    const { body, initial } = await commands.renderOnServer("/test/Hydrated.svelte");
    host.innerHTML = body;
    const caught: unknown[] = [];
    const app = hydrate(Hydrated, {
      target: host,
      props: {
        initial: { ...initial, release: "0.0.1" },
        errorMode: "throw",
        caught: (error: unknown) => caught.push(error),
      },
      recover: false,
    });
    flushSync();
    await expect.poll(() => caught.length).toBe(1);
    expect(caught[0]).toBeInstanceOf(ChartError);
    expect((caught[0] as ChartError).code).toBe("load-failed");
    expect(host.querySelector("p")?.textContent).toBe("failed");
    unmount(app);
  });
});
