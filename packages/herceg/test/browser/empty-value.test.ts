import "./interactive.ts";
import { describe, expect, it } from "vitest";
import type { Chart } from "../../src/dom/chart.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { mapData } from "../helpers/empty-values.ts";
import { modelOf } from "./helpers.ts";
import { host, key, mount, pointer } from "./interaction/helpers.ts";

const box = (chart: Chart) =>
  [...chart.root.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
    (div) => div.style.display === "block",
  );
const rows = (chart: Chart) =>
  [...(box(chart)?.children ?? [])].filter((row) => !(row as HTMLElement).hidden);
const said = (chart: Chart) => chart.root.querySelector("[aria-live]")!.textContent;

/** Wait for the input to show a new tooltip, without adding a hover listener. */
function tooltipAfter(chart: Chart, input: () => void) {
  const before = box(chart)?.textContent;
  return new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      const tooltip = box(chart);
      if (!tooltip || tooltip.textContent === before) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(chart.root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    input();
  });
}

describe("rows without value text", () => {
  it.each([false, true])(
    "reads map names in hover and keyboard tooltips (rich: %s)",
    async (rich) => {
      const { ground, cities } = mapData();
      const chart = await mount(
        {
          ...(rich && { renderTooltip: () => null }),
          marks: [
            geoshape(ground, { labelField: "name" }),
            geopoint(cities, {
              longitude: "lon",
              latitude: "lat",
              size: "customers",
              labelField: "city",
            }),
          ],
        },
        host(480, 320),
      );
      const item = modelOf(chart).items!.result()!.item(1);
      await tooltipAfter(chart, () => pointer(chart, "pointermove", item.px, item.py));
      expect(rows(chart).map((row) => row.textContent)).toEqual(["Region", "Serbia"]);
      expect((rows(chart)[1]!.lastElementChild as HTMLElement).hidden).toBe(true);

      chart.root.focus();
      await tooltipAfter(chart, () => key(chart, "Home"));
      expect(rows(chart).map((row) => row.textContent)).toEqual(["Region", "Croatia"]);
      expect(said(chart)).toBe("Region. Croatia");
      key(chart, "ArrowRight");
      expect(said(chart)).toBe("Region. Serbia");
      key(chart, "i");
      expect(said(chart)?.trim()).toBe("Region. Serbia");
      await tooltipAfter(chart, () => key(chart, "ArrowRight"));
      expect(rows(chart).map((row) => row.textContent)).toEqual(["customers", "Zagreb340"]);
      expect(said(chart)).toBe("customers. Zagreb: 340");
      expect((rows(chart)[1]!.lastElementChild as HTMLElement).hidden).toBe(false);
    },
  );
});
