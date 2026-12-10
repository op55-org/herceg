import { type Chart as HercegChart, table } from "herceg";
import { alignGroup } from "herceg/layout";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Chart, Line } from "../src/index.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  host.style.width = "600px";
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const data = table({ t: [0, 1, 2], gate: [40, 55, 48], hall: [400, 620, 510] });
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const outside = { at: "last", place: { outside: true, room: 64 } } as const;

describe("align", () => {
  it("lines up the plots of charts naming one group, and lets go when unmounted", async () => {
    const charts: (HercegChart | null)[] = [null, null];
    const render = (both: boolean) =>
      act(() =>
        root.render(
          <>
            {both && (
              <Chart
                ref={(chart) => {
                  charts[0] = chart;
                }}
                align={alignGroup("react-ops")}
                height={200}
              >
                <Line data={data} x="t" y={["gate", "hall"]} labels={outside} />
              </Chart>
            )}
            {/* A new value each render, equal by its group and sides: the chart keeps its place. */}
            <Chart
              ref={(chart) => {
                charts[1] = chart;
              }}
              align={alignGroup("react-ops")}
              height={200}
            >
              <Line data={data} x="t" y="gate" />
            </Chart>
          </>,
        ),
      );
    render(true);
    await charts[0]!.ready;
    await frame();
    await frame();
    const [upper, lower] = charts.map((chart) => chart!.getPanels()[0]!.plot);
    expect(lower!.x).toBe(upper!.x);
    expect(lower!.width).toBe(upper!.width);
    render(false);
    await frame();
    await frame();
    expect(charts[1]!.getPanels()[0]!.plot.width).toBeGreaterThan(upper!.width + 20);
  });
});
