// Each drawn contract case (herceg's test/fixtures/contracts.json) written
// with Vue's mark components and chart props, spelled as the spec spells
// them, draws what a chart made from its spec draws.

import { describe } from "vitest";
import { type Component, createApp, h, shallowRef } from "vue";
import marks from "../../../test/contracts/marks.json";
import { host } from "../../herceg/test/browser/contracts/integration.ts";
import { contractTest } from "../../herceg/test/helpers/contracts.ts";
import {
  chartOptions,
  drawnCases,
  fixtureTable,
  sameDrawing,
  specChart,
} from "../../herceg/test/helpers/surfaces.ts";
import * as components from "../src/index.ts";

const { Chart } = components;

/** The component of a mark type of the spec, as the matrix names it. */
function componentOf(type: string) {
  const name = (marks.rows as Record<string, { inventory: { vue: string } }>)[type]!.inventory.vue;
  return (components as unknown as Record<string, Component>)[name]!;
}

describe("Vue spells the spec's options", () => {
  for (const { contract, name, spec } of drawnCases())
    contractTest(
      `${contract}.vue`,
      async () => {
        const data = fixtureTable();
        const view = shallowRef<InstanceType<typeof Chart> | null>(null);
        const [mine, theirs] = [host(), host()];
        const app = createApp({
          render: () =>
            h(Chart, { ref: view, height: 240, ...chartOptions(spec) }, () =>
              spec.marks.map(({ type, ...options }) => h(componentOf(type), { data, ...options })),
            ),
        });
        app.mount(mine);
        const reference = specChart(theirs, spec, 240);
        try {
          await sameDrawing(view.value!.chart!, reference);
        } finally {
          reference.destroy();
          app.unmount();
          mine.remove();
          theirs.remove();
        }
      },
      name,
    );
});
