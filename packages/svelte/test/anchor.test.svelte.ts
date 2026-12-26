import { type Chart as HercegChart, table } from "herceg";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { loaded } from "../../herceg/test/browser/charts.ts";
import Anchors from "./Anchors.svelte";

let host: HTMLDivElement;
let mounted: Record<string, unknown> | undefined;

beforeEach(() => {
  host = document.createElement("div");
  host.style.width = "600px";
  document.body.append(host);
});

afterEach(() => {
  if (mounted) unmount(mounted);
  mounted = undefined;
  flushSync();
  host.remove();
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const metrics = table({ t: [0, 1, 2, 3], a: [1, 4, 2, 3] });

type Props = Parameters<typeof Anchors>[1];

/** <Anchors> with `props` as state the tests change; `chart` is bound. */
async function anchors(initial: Omit<Props, "data">) {
  const props = $state({ data: metrics, chart: null, ...initial }) as Props & {
    chart: HercegChart;
  };
  mounted = mount(Anchors, { target: host, props });
  flushSync();
  await settle(props.chart);
  return props;
}

/** Waits for what the chart loads and the frames after it, an anchor measured on another side than it showed on among them. */
async function settle(chart: HercegChart) {
  await loaded(chart);
  await frame();
  await frame();
  await frame();
}

/** The guide's arrow, turned by the wrapper's side: whether it reaches `.popover` through what the adapter mounts it in. */
function arrowTurned() {
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent =
    '.popover::before { content: "" } [data-side="bottom"] .popover::before { transform: rotate(180deg) }';
  onTestFinished(() => style.remove());
  return () => getComputedStyle(host.querySelector(".popover")!, "::before").transform !== "none";
}

/** The middle of `element`'s bottom edge, from the chart's root. */
function bottomOf(chart: HercegChart, element: Element) {
  const root = chart.root.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  return { x: box.left - root.left + box.width / 2, y: box.bottom - root.top };
}

describe("<Anchor>", () => {
  it("renders its children, with the application's context, where the chart holds them", async () => {
    const props = await anchors({ shape: "point" });
    const { chart } = props;
    const button = () => host.querySelector("button")!;
    expect(button().textContent).toBe("Peak ms 0");
    expect(chart.root.contains(button())).toBe(true);
    const at = (value: number) => {
      const place = bottomOf(chart, button());
      expect(Math.abs(place.x - chart.toPixel(value, { axis: "x" })!)).toBeLessThanOrEqual(1);
      expect(Math.abs(place.y - (chart.toPixel(2, { axis: "y" })! - 8))).toBeLessThanOrEqual(1);
    };
    at(1);
    button().click();
    flushSync();
    expect(button().textContent).toBe("Peak ms 1");
    // New props move it from the next frame.
    props.x = 2;
    flushSync();
    await settle(chart);
    at(2);
    // Unmounted, it is gone; mounted again, it is held again.
    props.shown = false;
    flushSync();
    expect(host.querySelector("button")).toBeNull();
    props.shown = true;
    flushSync();
    await settle(chart);
    expect(chart.root.contains(button())).toBe(true);
  });

  it("passes fit through, its wrapper's data-side telling the side used, to the element's CSS", async () => {
    const turned = arrowTurned();
    // At the peak, the plot's top: no room above it.
    const props = await anchors({ shape: "peak" });
    const { chart } = props;
    // The wrapper the chart places, which holds the element.
    const held = () => host.querySelector("b")!.closest<HTMLElement>("[data-side]")!;
    const side = () => held().dataset.side;
    const top = () => held().getBoundingClientRect().top - chart.root.getBoundingClientRect().top;
    // Flipped below it by default.
    expect(side()).toBe("bottom");
    expect(top()).toBeGreaterThan(chart.toPixel(4, { axis: "y" })!);
    expect(turned()).toBe(true);
    props.fit = "none";
    flushSync();
    await settle(chart);
    expect(side()).toBe("top");
    expect(top()).toBeLessThan(0);
    expect(turned()).toBe(false);
    props.fit = "shift";
    flushSync();
    await settle(chart);
    expect(side()).toBe("top");
    expect(Math.abs(top())).toBeLessThanOrEqual(1);
  });
});
