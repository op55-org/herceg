// Each drawn contract case (herceg's test/fixtures/contracts.json) written
// with React's mark elements and chart props, spelled as the spec spells
// them, draws what a chart made from its spec draws.

import type { Chart as HercegChart } from "herceg";
import { act, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { describe } from "vitest";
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

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { Chart } = components;

/** The element of a mark type of the spec, as the matrix names it. */
function elementOf(type: string) {
  const name = (marks.rows as Record<string, { inventory: { react: string } }>)[type]!.inventory
    .react;
  return (components as unknown as Record<string, ComponentType<Record<string, unknown>>>)[name]!;
}

describe("React spells the spec's options", () => {
  for (const { contract, name, spec } of drawnCases())
    contractTest(
      `${contract}.react`,
      async () => {
        const data = fixtureTable();
        const ref: { current: HercegChart | null } = { current: null };
        const [mine, theirs] = [host(), host()];
        const root = createRoot(mine);
        act(() =>
          root.render(
            <Chart ref={ref} height={240} {...(chartOptions(spec) as object)}>
              {spec.marks.map(({ type, ...options }, i) => {
                const Mark = elementOf(type);
                // biome-ignore lint/suspicious/noArrayIndexKey: the case's marks are fixed
                return <Mark key={i} data={data} {...options} />;
              })}
            </Chart>,
          ),
        );
        const reference = specChart(theirs, spec, 240);
        try {
          await sameDrawing(ref.current!, reference);
        } finally {
          reference.destroy();
          act(() => root.unmount());
          mine.remove();
          theirs.remove();
        }
      },
      name,
    );
});
