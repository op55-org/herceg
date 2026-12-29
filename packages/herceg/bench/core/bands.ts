// Bands in rows' order: 2,000 ranked bars over a view sorted by value, with
// their bands in the rows' order and in the dictionary's, as a value changes
// (the view sorts again and the bands are found again) and in a scene with
// nothing changed (what an unchanged chart pays), alone and in facets whose
// panels each order their own; and a category appended to 100,000, whose
// labels tell how many the axis has room for.

import { category } from "../../src/data/column.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { facet } from "../../src/model/facet.ts";
import { ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { measure } from "./shared.ts";

const COUNT = 2000;

export async function run(): Promise<void> {
  for (const faceted of [false, true])
    for (const order of [undefined, "rows"] as const) {
      const brands = brandsTable();
      const byValue = rowView(brands, { sort: [{ field: "value", order: "descending" }] });
      const model = new ChartModel(
        {
          x: { ...(order && { order }), ...(faceted && { scope: "panel" as const }) },
          ...(faceted && { facet: facet("region") }),
          marks: [bar(byValue, { x: "brand", y: "value" })],
        },
        undefined,
        // Rows' order comes with the guide compiler; both orders take it.
        staticCompilers(),
      );
      model.setSize(1600, 800, 1);
      model.scene(estimateText);
      checkFirstBands(model, brands, order === "rows");
      const what = `${faceted ? "4 facets of 500 bars" : "2,000 bars"}, ${order ? "rows' order" : "dictionary order"}`;
      let k = 0;
      measure(
        `${what}: a value changes`,
        () => {
          brands.set("value", (k * 7919) % COUNT, 1 + ((k * 31) % 997));
          k++;
          model.scene(estimateText);
        },
        { warmup: 10, samples: 40 },
      );
      measure(`${what}: unchanged`, () => model.scene(estimateText), { warmup: 10, samples: 40 });
    }

  const items = table({
    name: Array.from({ length: 100_000 }, (_, i) => `item ${i}`),
    value: Float64Array.from({ length: 100_000 }, (_, i) => i % 97),
  });
  const model = new ChartModel({ marks: [bar(items, { x: "name", y: "value" })] });
  model.setSize(800, 400, 1);
  model.scene(estimateText);
  let next = items.length;
  measure(
    "100,000 bars of a category each: one appended",
    () => {
      items.append({ name: [`item ${next++}`], value: [1] });
      model.scene(estimateText);
    },
    { warmup: 5, samples: 20 },
  );
}

function brandsTable() {
  return table({
    brand: category(Array.from({ length: COUNT }, (_, i) => `brand ${i % (COUNT / 4)}`)),
    region: category(Array.from({ length: COUNT }, (_, i) => `region ${i % 4}`)),
    value: Float64Array.from({ length: COUNT }, (_, i) => 1 + ((i * 13) % 997)),
  });
}

/** Fail unless each panel's first band is its largest value's brand (rows' order) or its first row's (the dictionary's). */
function checkFirstBands(
  model: ChartModel,
  brands: ReturnType<typeof brandsTable>,
  rows: boolean,
): void {
  const panels = model.panels();
  for (const panel of panels) {
    let [first, top] = [-1, -1];
    for (let i = 0; i < brands.length; i++) {
      if (panels.length > 1 && brands.value("region", i) !== panel.key) continue;
      if (first < 0) first = i;
      if (top < 0 || Number(brands.value("value", i)) > Number(brands.value("value", top))) top = i;
    }
    const expected = brands.value("brand", rows ? top : first);
    const band = panel.x.categories?.[0];
    if (band !== expected)
      throw new Error(`bench:core bands: the first band is ${band}, not ${expected}`);
  }
}
