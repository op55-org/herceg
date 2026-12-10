import { table } from "herceg";
import { alignGroup } from "herceg/layout";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type App, createApp, defineComponent, ref, shallowRef } from "vue";
import { Chart, Line } from "../src/index.ts";

let host: HTMLDivElement;
let app: App | undefined;

beforeEach(() => {
  host = document.createElement("div");
  host.style.width = "600px";
  document.body.append(host);
});

afterEach(() => {
  app?.unmount();
  app = undefined;
  host.remove();
});

const data = table({ t: [0, 1, 2], gate: [40, 55, 48], hall: [400, 620, 510] });
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

describe("align", () => {
  it("lines up the plots of charts naming one group, and lets go when unmounted", async () => {
    const upper = shallowRef<InstanceType<typeof Chart> | null>(null);
    const lower = shallowRef<InstanceType<typeof Chart> | null>(null);
    const both = ref(true);
    app = createApp(
      defineComponent({
        components: { Chart, Line },
        setup: () => ({
          upper,
          lower,
          both,
          data,
          ops: alignGroup("vue-ops"),
          labels: { at: "last", place: { outside: true, room: 64 } },
        }),
        template: `
          <Chart v-if="both" ref="upper" :align="ops" :height="200">
            <Line :data="data" x="t" :y="['gate', 'hall']" :labels="labels" />
          </Chart>
          <Chart ref="lower" :align="ops" :height="200"><Line :data="data" x="t" y="gate" /></Chart>`,
      }),
    );
    app.mount(host);
    await upper.value!.chart!.ready;
    await frame();
    await frame();
    const plot = (chart: typeof upper) => chart.value!.chart!.getPanels()[0]!.plot;
    const aligned = plot(upper);
    expect(plot(lower).x).toBe(aligned.x);
    expect(plot(lower).width).toBe(aligned.width);
    both.value = false;
    await frame();
    await frame();
    await frame();
    expect(plot(lower).width).toBeGreaterThan(aligned.width + 20);
  });
});
