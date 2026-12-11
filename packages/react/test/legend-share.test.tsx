import type { Chart as HercegChart } from "herceg";
import { table } from "herceg";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { Legend } from "../src/guides.tsx";
import { Chart, Line, Point } from "../src/index.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it("passes maxShare through the chart object and the Legend guide", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const ref: { current: HercegChart | null } = { current: null };
  const data = table({ x: [0, 1], North: [1, 2], South: [2, 1] });
  try {
    for (const asGuide of [false, true]) {
      for (const height of [400, 80, 400]) {
        await act(async () => {
          root.render(
            <Chart
              ref={ref}
              width={300}
              height={height}
              animation={false}
              renderer="svg"
              legend={asGuide ? false : { columns: 1, maxShare: 0.2 }}
            >
              <Line data={data} x="x" y={["North", "South"]} />
              {asGuide && <Legend columns={1} maxShare={0.2} />}
            </Chart>,
          );
        });
        for (let loading = ref.current!.loading; loading; loading = ref.current!.loading)
          await loading;
        ref.current!.render();
        await expect
          .poll(
            () =>
              [...host.querySelectorAll("button")].filter((b) =>
                ["North", "South"].includes(b.textContent ?? ""),
              ).length,
          )
          .toBe(height === 80 ? 0 : 2);
      }
    }
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it("passes exclude through the chart object and the Legend guide", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const ref: { current: HercegChart | null } = { current: null };
  const data = table({
    x: [0, 1, 0, 1],
    y: [1, 2, 3, 4],
    n: [10, 20, 30, 40],
    s: ["A", "A", "B", "B"],
  });
  const size = { mark: "dots", channel: "size" } as const;
  try {
    for (const asGuide of [false, true]) {
      await act(async () => {
        root.render(
          <Chart
            ref={ref}
            width={400}
            height={300}
            animation={false}
            renderer="svg"
            legend={asGuide ? false : { exclude: [size] }}
          >
            <Point data={data} x="x" y="y" size="n" series="s" id="dots" />
            {asGuide && <Legend exclude={[size]} />}
          </Chart>,
        );
      });
      for (let loading = ref.current!.loading; loading; loading = ref.current!.loading)
        await loading;
      ref.current!.render();
      await expect
        .poll(() => [...host.querySelectorAll("button")].map((b) => b.textContent))
        .toEqual(["A", "B"]);
      expect([...host.querySelectorAll("svg text")].map((t) => t.textContent)).not.toContain("n");
    }
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
