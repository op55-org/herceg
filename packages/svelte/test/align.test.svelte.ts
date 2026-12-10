import { type Chart as HercegChart, table } from "herceg";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Aligned from "./Aligned.svelte";

let host: HTMLDivElement;
let mounted: ReturnType<typeof mount> | undefined;

beforeEach(() => {
  host = document.createElement("div");
  host.style.width = "600px";
  document.body.append(host);
});

afterEach(() => {
  if (mounted) unmount(mounted);
  mounted = undefined;
  host.remove();
});

const data = table({ t: [0, 1, 2], gate: [40, 55, 48], hall: [400, 620, 510] });
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

describe("align", () => {
  it("lines up the plots of charts naming one group, and lets go when unmounted", async () => {
    const props = $state({
      data,
      both: true,
      upper: null as HercegChart | null,
      lower: null as HercegChart | null,
    });
    mounted = mount(Aligned, { target: host, props });
    flushSync();
    await props.upper!.ready;
    await frame();
    await frame();
    const plot = (chart: HercegChart | null) => chart!.getPanels()[0]!.plot;
    const aligned = plot(props.upper);
    expect(plot(props.lower).x).toBe(aligned.x);
    expect(plot(props.lower).width).toBe(aligned.width);
    props.both = false;
    flushSync();
    await frame();
    await frame();
    await frame();
    expect(plot(props.lower).width).toBeGreaterThan(aligned.width + 20);
  });
});
