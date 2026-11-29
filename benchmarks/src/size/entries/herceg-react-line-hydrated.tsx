import { Chart, Line } from "@herceg/react";
import { type ChartSnapshot, hydration, table, time } from "herceg";
import { hydrateRoot } from "react-dom/client";

// The React line entry hydrating the chart its server rendered
// (`renderToSnapshot`, `snapshot`), whose markup is already in `element`.
// React and React DOM are excluded, as in herceg-react-line.
export function render(
  element: HTMLElement,
  x: Float64Array,
  y: Float64Array,
  snapshot: ChartSnapshot,
) {
  const data = table({ t: time(x), v: y });
  hydrateRoot(
    element,
    <Chart initial={hydration(snapshot)}>
      <Line data={data} x="t" y="v" />
    </Chart>,
  );
}
