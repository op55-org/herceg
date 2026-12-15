import { expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { createChart } from "../../src/dom/chart.ts";
import { hydrateChart } from "../../src/dom/hydrate.ts";
import { bar } from "../../src/marks/bar.ts";
import { renderToSnapshot } from "../../src/render/snapshot.ts";
import { renderToSVG } from "../../src/render/static.ts";

const data = table({ pet: ["Ca\0t 🐈", "Dog"], total: [3, 5], name: ["La\ud800bel", "Two"] });
const series = "Se\udc00ries";
const options = {
  title: 'T&<\0"itle 🐈',
  description: "De\bsc\uffferip\ufffftion",
  x: { title: "Ty\vpe" },
  y: { title: "Co\funt" },
  legend: true,
  marks: [bar(data, { x: "pet", y: "total", label: series, labels: { field: "name" } })],
};
const size = { width: 640, height: 320 };

function parse(svg: string) {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  expect(doc.documentElement.localName).toBe("svg");
  expect(doc.querySelector("title")?.textContent).toBe('T&<"itle 🐈');
  expect(doc.querySelector("desc")?.textContent).toContain(
    "Description Bar chart with 1 series. Series:",
  );
  const labels = [...doc.querySelectorAll("text")].map((node) => node.textContent);
  expect(labels).toEqual(expect.arrayContaining(["Cat 🐈", "Type", "Count", "Series", "Label"]));
  return doc;
}

it("writes XML a viewer can parse from options and a live chart, including native titles", async () => {
  const doc = parse(renderToSVG({ ...options, ...size }, { tooltip: "title", idPrefix: 'a\0&"b' }));
  expect(doc.getElementById('a&"b-title')).toBe(doc.querySelector("title"));
  expect(doc.querySelector("path title")?.textContent).toBe("Cat 🐈\nSeries: 3");
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "width:640px;height:320px";
  const chart = createChart(host, options);
  try {
    await chart.loading;
    parse(chart.toSVG());
    parse(renderToSVG(chart, { tooltip: "title" }));
    expect((await chart.toPNG()).type).toBe("image/png");
    chart.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await expect
      .poll(() => chart.root.querySelector("[aria-live]")?.textContent)
      .toContain("Series: 3 at Cat 🐈");
  } finally {
    chart.destroy();
    host.remove();
  }
});

it("keeps the snapshot's accessible text and legend clean through hydration without changing the series", async () => {
  const initial = renderToSnapshot(options, { ...size, idPrefix: "pets" });
  expect(initial.state.legend[0]?.label).toBe(series);
  expect(initial.html).not.toMatch(/[\0\b\v\f\ufffe\uffff\ud800-\udfff]/u);
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "width:640px;height:320px";
  host.innerHTML = initial.html;
  const root = host.firstElementChild!;
  function check() {
    expect(root.getAttribute("aria-label")).toBe('T&<"itle 🐈');
    expect(root.querySelector("#pets-description")?.textContent).toContain(
      "Description Bar chart with 1 series. Series:",
    );
    const button = root.querySelector("button")!;
    expect(button.title).toBe("Hide Series");
    expect(button.textContent).toBe("Series");
    expect(root.querySelector("svg")?.textContent).toContain("Cat 🐈");
  }
  check();
  const chart = hydrateChart(host, options, initial);
  try {
    await chart.loading;
    expect(chart.root).toBe(root);
    check();
    root.querySelector("button")!.click();
    expect(chart.getHiddenKeys()).toEqual([initial.state.legend[0]!.key]);
  } finally {
    chart.destroy();
    host.remove();
  }
});
