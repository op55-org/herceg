// Money draws from the first load: a chart whose fields give labels and Intl
// formats, on a page where no code loaded later arrives.
import { afterEach, expect, it, vi } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { createChart } from "../../src/dom/chart.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";

const offline = () => Promise.reject(new Error("offline"));
vi.mock("../../src/guides/compile.ts", () => ({ guideCompiler: offline }));
vi.mock("../../src/marks/features/compile.ts", () => ({ featureCompiler: offline }));

const host = document.createElement("div");
host.style.cssText = "width:600px;height:300px";
document.body.append(host);
afterEach(() => host.replaceChildren());

it("draws a currency, its labels, and a named color with neither compiler", async () => {
  const sales = table({ region: category(["EU", "US"]), day: [1, 2], revenue: [1200, 3400] });
  const chart = createChart(host, {
    locale: "en-US",
    fields: { revenue: { label: "Revenue", format: { style: "currency", currency: "USD" } } },
    y: { title: [{ label: "revenue" }], ticks: { count: 4 } },
    marks: [
      bar(sales, { x: "day", y: "revenue", labels: true }),
      // The browser reads the name as a color; the mark draws it itself.
      line(sales, { x: "day", y: "revenue", color: "tomato" }),
    ],
  });
  await chart.loading;
  chart.render();
  const texts = [...host.querySelectorAll("svg text")].map((text) => text.textContent);
  expect(texts).toEqual(expect.arrayContaining(["Revenue", "$1,000.00", "$3,400.00"]));
  expect(chart.toSVG()).toContain("#ff6347");
  chart.destroy();
});
