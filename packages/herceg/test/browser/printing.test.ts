import { expect, it, onTestFinished } from "vitest";
import { table } from "../../src/data/table.ts";
import { createChart } from "../../src/dom/chart.ts";
import { bar } from "../../src/marks/bar.ts";
import { frames } from "./frames.ts";

/** A chart of three bars, `below` pixels down the page. */
function mount(values: number[], below: number) {
  const host = document.createElement("div");
  host.style.cssText = `width:400px;height:200px;margin-top:${below}px`;
  document.body.append(host);
  const data = table({ x: [1, 2, 3], y: values });
  const chart = createChart(host, { marks: [bar(data, { x: "x", y: "y" })], renderer: "svg" });
  onTestFinished(() => {
    chart.destroy();
    host.remove();
  });
  const drawn = () => Array.from(host.querySelectorAll("path"), (path) => path.getAttribute("d"));
  return { chart, data, drawn };
}

it("prints a chart out of view as its data is, not as it was last drawn", async () => {
  const wanted = mount([9, 5, 1], 0);
  const { chart, data, drawn } = mount([1, 5, 9], 5000);
  await Promise.all([wanted.chart.ready, chart.ready]);
  const before = drawn();
  expect(before).not.toEqual(wanted.drawn());
  await frames(3);
  data.replace(0, { y: [9, 5, 1] });
  await frames(3);
  // Out of view, it waits.
  expect(drawn()).toEqual(before);
  window.dispatchEvent(new Event("beforeprint"));
  expect(drawn()).toEqual(wanted.drawn());
  // And waits again after.
  await frames(3);
  data.replace(0, { y: [1, 5, 9] });
  await frames(3);
  expect(drawn()).toEqual(wanted.drawn());
});

it("asks for one frame at a time after printing", async () => {
  const { chart, data } = mount([1, 5, 9], 0);
  await chart.ready;
  let drawn = 0;
  chart.on("render", () => {
    drawn++;
    data.replace(0, { y: [drawn, 5, 9] });
  });
  data.replace(0, { y: [2, 5, 9] });
  window.dispatchEvent(new Event("beforeprint"));
  await frames(1);
  drawn = 0;
  await frames(5);
  expect(drawn).toBeLessThanOrEqual(6);
});
