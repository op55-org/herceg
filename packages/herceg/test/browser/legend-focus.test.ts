// The keyboard on the legend: one tab stop whose entries the arrow keys go
// between, the focus through legends that change, and back to the chart.
// It does not import interactive.ts, as one test needs the interaction
// controller not yet loaded.
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { table } from "../../src/data/table.ts";
import { type Chart, forgetInteraction } from "../../src/dom/chart.ts";
import { legend } from "../../src/guides/options.ts";
import { columns, panel } from "../../src/layout.ts";
import { line } from "../../src/marks/line.ts";
import { panels } from "../../src/model/panels.ts";
import { frame, mount, mountNow } from "./interaction/helpers.ts";

const data = () => table({ t: [0, 1], a: [1, 2], b: [2, 3], c: [3, 4], d: [4, 5] });
const lines = (...y: ("a" | "b" | "c" | "d")[]) => [line(data(), { x: "t", y, id: "m" })];
const entries = (chart: Chart) => [
  ...chart.root.querySelectorAll<HTMLButtonElement>('[aria-label="Legend"] button'),
];
const stops = (chart: Chart) =>
  entries(chart)
    .filter((button) => button.tabIndex === 0)
    .map((button) => button.textContent);
/** Presses a key where the focus is. */
const press = (key: string, init: KeyboardEventInit = {}) =>
  document.activeElement!.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
  );
/** Holds back the interaction code for the next chart; what it returns lets it load, and waits for it. */
function holdInteraction(): (chart: Chart) => Promise<void> {
  let arrive = () => {};
  const waiting = new Promise<void>((resolve) => (arrive = resolve));
  forgetInteraction(() => waiting.then(() => import("../../src/dom/interaction.ts")));
  return async (chart) => {
    arrive();
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    await frame();
  };
}
const focused = () => document.activeElement?.textContent;
const said = (chart: Chart) => chart.root.querySelector("[aria-live]")!.textContent;

describe("the legend's keyboard", () => {
  it("is one tab stop, with arrow keys, Home, and End between entries", async () => {
    const chart = await mount({ marks: lines("a", "b", "c", "d") });
    expect(stops(chart)).toEqual(["a"]);
    entries(chart)[0]!.focus();
    for (const [key, at] of [
      ["ArrowRight", "b"],
      ["ArrowDown", "c"],
      ["End", "d"],
      ["ArrowRight", "d"],
      ["ArrowLeft", "c"],
      ["Home", "a"],
      ["ArrowUp", "a"],
      ["ArrowRight", "b"],
    ] as const) {
      press(key);
      expect(focused(), key).toBe(at);
      expect(stops(chart), key).toEqual([at]);
    }
    entries(chart)[1]!.click();
    chart.render();
    expect(said(chart)).toBe("b hidden.");
    expect(chart.getHiddenKeys()).toHaveLength(1);
    // Hidden, drawn again, and left, it is where the Tab key comes back to.
    expect([focused(), stops(chart)]).toEqual(["b", ["b"]]);
    entries(chart)[1]!.blur();
    chart.update({ title: "Four" });
    chart.render();
    expect(stops(chart)).toEqual(["b"]);
  });

  it("moves at once before the interaction code loads, so that the key after an arrow is on the next entry", async () => {
    for (const key of ["{Enter}", " "]) {
      const arrive = holdInteraction();
      const chart = mountNow({ marks: lines("a", "b", "c") });
      // Until then every entry is a tab stop.
      expect(stops(chart)).toEqual(["a", "b", "c"]);
      entries(chart)[0]!.focus();
      await userEvent.keyboard(`{ArrowRight}${key}`);
      chart.render();
      const names = () => entries(chart).map((button) => button.title);
      expect([focused(), names()], key).toEqual(["b", ["Hide a", "Show b", "Hide c"]]);
      await arrive(chart);
      expect([focused(), stops(chart)], key).toEqual(["b", ["b"]]);
      expect(names(), key).toEqual(["Hide a", "Show b", "Hide c"]);
      expect(said(chart), key).toBe("b hidden.");
    }
  });

  it("says once what presses held while the interaction code loads did to each entry", async () => {
    const arrive = holdInteraction();
    const chart = mountNow({ marks: lines("a", "b", "c") });
    for (const at of [0, 1, 0]) entries(chart)[at]!.click();
    await arrive(chart);
    expect(said(chart)).toBe("a shown. b hidden.");
  });

  it("leaves modified keys to the page, and all of them where one entry is alone", async () => {
    const chart = await mount({ marks: lines("a", "b") });
    entries(chart)[0]!.focus();
    for (const modifier of ["altKey", "shiftKey"])
      expect(press("ArrowRight", { [modifier]: true })).toBe(true);
    expect(focused()).toBe("a");
    expect(press("ArrowRight")).toBe(false);
    const alone = await mount({ marks: lines("a"), legend: true });
    entries(alone)[0]!.focus();
    expect(press("End")).toBe(true);
    const roles = [chart, alone].map((one) => entries(one)[0]!.parentElement!.role);
    expect(roles).toEqual(["toolbar", "group"]);
  });
});

describe("the focus on a legend's entry", () => {
  afterEach(() => document.querySelector("input")?.remove());

  it("stays where a listener takes it as its entry goes", async () => {
    const chart = await mount({ marks: lines("a", "b", "c") });
    const input = document.body.appendChild(document.createElement("input"));
    entries(chart)[1]!.addEventListener("blur", () => input.focus(), { once: true });
    entries(chart)[1]!.focus();
    chart.update({ marks: lines("b", "a", "c") });
    chart.render();
    // Only Chrome says that an element moved has lost the focus.
    if (document.activeElement === input) entries(chart)[0]!.focus();
    else expect(focused()).toBe("b");
    chart.root.addEventListener("focus", () => input.focus());
    chart.update({ marks: lines("a", "c") });
    chart.render();
    expect(document.activeElement).toBe(input);
  });

  it("stays on its series, or goes to the entry beside it, as the legend changes", async () => {
    const chart = await mount({ marks: lines("a", "b", "c"), legend: true });
    const [a, b] = entries(chart);
    b!.focus();
    for (const [change, options, at] of [
      ["another order", { marks: lines("b", "a", "c") }, "b"],
      ["a legend of its own", { legend: false, guides: [legend({})] }, "b"],
      ["another, its series gone", { guides: [legend({ id: "x" })], marks: lines("a", "c") }, "a"],
      ["that one gone too", { marks: lines("b", "c") }, "c"],
      ["the last one gone", { marks: lines("b") }, "b"],
      ["no legend", { guides: [] }, chart.root.textContent],
    ] as const) {
      chart.update(options as never);
      for (let loading = chart.loading; loading; loading = chart.loading) await loading;
      chart.render();
      if (change === "no legend") expect(document.activeElement).toBe(chart.root);
      else {
        expect(focused(), change).toBe(at);
        expect(stops(chart), change).toEqual([at]);
      }
    }
    expect([a, b].some((button) => button!.isConnected)).toBe(false);
  });

  it("stays on an entry that moves, and where it goes before the interaction code loads", async () => {
    const arrive = holdInteraction();
    const chart = mountNow({ marks: lines("a", "b", "c") });
    entries(chart)[1]!.focus();
    chart.update({ marks: lines("b", "a", "c") });
    chart.render();
    expect(focused()).toBe("b");
    chart.root.focus();
    await arrive(chart);
    chart.render();
    expect(document.activeElement).toBe(chart.root);
  });

  it("goes on in its own legend, not in one beside it that does something else", async () => {
    const guides = [legend({ id: "x" }), legend({ id: "y", action: "select" })];
    const chart = await mount({ marks: lines("a", "b", "c"), legend: false, guides });
    entries(chart)[5]!.focus();
    chart.update({ marks: lines("a", "b") });
    chart.render();
    expect((document.activeElement as HTMLElement).title).toBe("Select b");
    // Left, the entry is where the Tab key comes back to, also once drawn again.
    entries(chart)[3]!.blur();
    chart.update({ title: "Two" });
    chart.render();
    expect(entries(chart).map((button) => button.tabIndex)).toEqual([-1, -1, -1, 0]);
  });

  it("stays in its panel as every panel's legend is made anew without its series", async () => {
    const options = (id: string, ...y: ("a" | "b" | "c")[]) => ({
      marks: ["left", "right"].map((key) => line(data(), { id: key, x: "t", y, panel: key })),
      panels: panels(columns([1, 1], [panel("left"), panel("right")])),
      legend: false,
      guides: ["left", "right"].map((key) => legend({ panel: key, id: key + id })),
    });
    const chart = await mount(options("1", "a", "b", "c"));
    entries(chart)[2]!.focus();
    chart.update(options("2", "a", "b"));
    chart.render();
    expect(entries(chart).indexOf(document.activeElement as HTMLButtonElement)).toBe(1);
    // Without ids, guides are told apart by their place among them.
    const guides = [legend({ panel: "right" }), legend({ panel: "left" })];
    chart.update({ guides: guides.toReversed() });
    chart.render();
    entries(chart)[1]!.focus();
    chart.update({ marks: options("", "a").marks, guides });
    chart.render();
    expect(entries(chart).indexOf(document.activeElement as HTMLButtonElement)).toBe(1);
  });
});

it("says the chart's name where Shift+Tab goes back to it, unless something else comes first", async () => {
  const chart = await mount({ title: "Latency", marks: lines("a", "b") });
  const back = () => {
    entries(chart)[0]!.focus();
    press("Tab", { shiftKey: true });
    chart.root.focus();
  };
  back();
  await expect.poll(() => said(chart)).toBe("Latency");
  const live = chart.root.querySelector("[aria-live]")!;
  /** What is announced once `next` followed Shift+Tab, waiting past a chart left alone. */
  const after = async (next: () => void) => {
    live.textContent = "";
    back();
    next();
    const other = await mount({ title: "Other", marks: lines("a", "b") });
    entries(other)[0]!.focus();
    press("Tab", { shiftKey: true });
    other.root.focus();
    await expect.poll(() => said(other)).toBe("Other");
    return live.textContent;
  };
  const down = new PointerEvent("pointerdown", { bubbles: true });
  expect(await after(() => chart.root.dispatchEvent(down))).toBe("");
  expect(await after(() => chart.root.blur())).toBe("");
  expect(await after(() => (live.textContent = "a selected."))).toBe("a selected.");
});
