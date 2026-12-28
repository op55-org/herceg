// Marks reading rows in order of value: drawn first, and as a row comes to their table.

import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { rug } from "../../src/marks/rug.ts";
import { violin } from "../../src/marks/violin.ts";
import { ChartModel } from "../../src/model/model.ts";
import { measure, seeded } from "./shared.ts";

export async function run(): Promise<void> {
  const random = seeded(11);
  for (const n of [1000, 100_000, 1_000_000]) {
    const rows = n.toLocaleString("en-US");
    const data = table({
      group: category(Array.from({ length: n }, (_, i) => `g${i % 5}`)),
      v: Float64Array.from({ length: n }, () => random() + random()),
    });
    const marks = {
      "box plot": () => boxplot(data, { x: "group", y: "v" }),
      violin: () => violin(data, { x: "group", y: "v" }),
      rug: () => rug(data, { x: "v" }),
    };
    const samples = { warmup: 3, samples: n > 1000 ? 7 : 50 };
    for (const [name, mark] of Object.entries(marks)) {
      const chart = () => {
        const model = new ChartModel({ marks: [mark()] });
        model.setSize(800, 400, 1);
        model.scene(estimateText);
        return model;
      };
      measure(`distributions: ${name} of ${rows} rows, first scene`, chart, samples);
      const model = chart();
      measure(
        `distributions: ${name} of ${rows} rows, a row appended`,
        () => {
          // The least value of the first group, which every row in order makes room for.
          data.append({ group: ["g0"], v: [-1e-6 * data.length] });
          model.scene(estimateText);
        },
        samples,
      );
    }
  }
}
