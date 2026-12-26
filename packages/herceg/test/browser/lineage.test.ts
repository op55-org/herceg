// A bar of groups bound to its source's store through lineage, in the
// browser: it follows a brush of another chart of the source, its click
// selects the rows behind the bar, and its keyboard text and description
// say how many of them the channel holds.
import "./interactive.ts";
import { describe, expect, it, vi } from "vitest";
import { sum } from "../../src/data/aggregations.ts";
import { col } from "../../src/data/expr.ts";
import { groupRows } from "../../src/data/groups.ts";
import { rowView } from "../../src/data/row-view.ts";
import { type SelectionStore, selectionStore, selectWhere } from "../../src/data/selection.ts";
import { type Schema, type Table, table } from "../../src/data/table.ts";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { point } from "../../src/marks/point.ts";
import { lineage } from "../../src/model/lineage-kit.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import type { ChartError } from "../../src/spec/errors.ts";
import { contractTest } from "../helpers/contracts.ts";
import { collectUntilGone, modelOf, passSecond, whatHolds } from "./helpers.ts";
import { frame, host, key, MOUSE, mount, mountNow } from "./interaction/helpers.ts";

/** Sales of three regions, North's revenue 10 + 20 + 30, South's 5 + 15, East's 40. */
function sales() {
  return table(
    {
      region: ["North", "North", "North", "South", "South", "East"],
      day: [1, 2, 3, 1, 2, 3],
      revenue: [10, 20, 30, 5, 15, 40],
    },
    { name: "sales" },
  );
}

/** Sends pointer event `type` at client pixel (x, y) of `chart`'s root. */
function pointer(chart: Chart, type: string, x: number, y: number) {
  const rect = chart.root.getBoundingClientRect();
  chart.root.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      clientX: rect.left + x,
      clientY: rect.top + y,
      pointerId: MOUSE,
      pointerType: "mouse",
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
    }),
  );
}

/** The parts the bar chart draws its bars in: "on", "off", "lower", "upper", "partial". */
function parts(chart: Chart): string[] {
  const marks = modelOf(chart).scene(estimateText).panels[0]!.marks;
  return marks.filter((g) => g.kind === "rect").map((g) => g.key.split("\u0001")[1] ?? "");
}

/** What a channel holds, as positions. */
function rowsOf<S extends Schema>(store: SelectionStore<S>) {
  const held = store.get("days");
  return held?.kind === "rows" ? Array.from(held.rows.positions()) : held;
}

describe("a bar of groups bound to its source's store", () => {
  contractTest(
    "selection.lineage.engine",
    async () => {
      const source = sales();
      const store = selectionStore(source);
      const byRegion = groupRows(rowView(source), {
        by: ["region"],
        ops: { revenue: sum("revenue") },
      });
      const days = await mount(
        {
          marks: [point(source, { x: "day", y: "revenue" })],
          interaction: { brush: "x" },
          rowSelection: rowSelection({ store, channel: "days" }),
        },
        host(400, 300),
      );
      const regions = await mount(
        {
          marks: [bar(byRegion.table as unknown as Table, { x: "region", y: "revenue" })],
          rowSelection: rowSelection({ store, channel: "days", lineage }),
          renderer: "canvas",
        },
        host(400, 300),
      );
      expect(parts(regions)).toEqual([""]);
      passSecond();
      // A brush over days 1 and 2 of the points selects four rows.
      const { plot } = days.getPanels()[0]!;
      const x = (day: number) => days.toPixel(day, { axis: "x" })!;
      const middle = plot.y + plot.height / 2;
      // From the plot's left edge, where day 1 may be.
      pointer(days, "pointerdown", plot.x + 1, middle);
      pointer(days, "pointermove", x(1.5), middle);
      pointer(days, "pointermove", x(2.2), middle);
      pointer(days, "pointerup", x(2.2), middle);
      expect(store.get("days")?.kind).toBe("predicate");
      await frame();
      // North's 30 of 60 from its base, the rest dimmed; South all of it; East none.
      expect(parts(regions).sort()).toEqual(["lower", "off", "on", "upper"]);
      regions.root.focus();
      key(regions, "ArrowRight");
      await frame();
      const said = regions.root.querySelector("[aria-live]")!.textContent;
      expect(said).toContain("60; 2 of 3 rows selected, revenue 30 of 60");
      // Descriptions are written at most once a second.
      await expect
        .poll(() => regions.root.textContent, { timeout: 3000 })
        .toContain("4 of 6 rows of sales selected.");
      // A click on South's bar selects the rows behind it, as rows of the source.
      const bars = regions.getPanels()[0]!.plot;
      pointer(regions, "pointermove", bars.x + bars.width / 2, bars.y + bars.height - 4);
      pointer(regions, "pointerdown", bars.x + bars.width / 2, bars.y + bars.height - 4);
      pointer(regions, "pointerup", bars.x + bars.width / 2, bars.y + bars.height - 4);
      await frame();
      expect(rowsOf(store)).toEqual([3, 4]);
      expect(parts(regions).sort()).toEqual(["off", "on"]);
    },
    "follows a brush of its source, and a click on it selects the rows behind it",
  );
});

describe("a binding past its budget when the chart is made", () => {
  /** A bar of 100 groups of 20,000 rows, bound through lineage with `budget`, the source's channel holding some. */
  const options = (budget?: number, effect: "highlight" | "none" = "highlight"): ChartOptions => {
    const n = 20_000;
    const source = table(
      {
        g: Array.from({ length: n }, (_, i) => `g${i % 100}`),
        v: Float64Array.from({ length: n }, (_, i) => i % 7),
      },
      { name: "sales" },
    );
    const store = selectionStore(source);
    store.set("days", selectWhere(col("v").lt(3)));
    const groups = groupRows(rowView(source), { by: ["g"], ops: { v: sum("v") } });
    return {
      marks: [bar(groups.table as unknown as Table, { x: "g", y: "v" })],
      rowSelection: rowSelection({ store, channel: "days", lineage, budget, effect }),
    };
  };

  it("draws without highlighting through lineage, telling onError once whatever it draws again", async () => {
    const errors: ChartError[] = [];
    // Its tooltips' code loads after the first frame, which configures the chart again.
    const chart = mountNow({ ...options(1000), onError: (error) => errors.push(error) });
    await chart.ready;
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      code: "unsupported",
      path: "rowSelection.budget",
      phase: "render",
    });
    expect(new Set(parts(chart))).toEqual(new Set([""]));
    // Updated, hovered, and clicked, it says no more.
    chart.update({ title: "Sales" });
    chart.render();
    const { plot } = chart.getPanels()[0]!;
    pointer(chart, "pointermove", plot.x + 3, plot.y + plot.height - 2);
    pointer(chart, "pointerdown", plot.x + 3, plot.y + plot.height - 2);
    pointer(chart, "pointerup", plot.x + 3, plot.y + plot.height - 2);
    await frame();
    expect(new Set(parts(chart))).toEqual(new Set([""]));
    expect(errors).toHaveLength(1);
    // The default budget, 16 bytes a row, holds it: its bars draw their selected parts.
    const lit = await mount({ ...options(), onError: (error) => errors.push(error) });
    expect(parts(lit)).toContain("lower");
    expect(errors).toHaveLength(1);
  });

  it.each(["highlight", "none"] as const)(
    "lets go of a chart destroyed while its options are kept (effect %s)",
    async (effect) => {
      // The chart's configuration is these options, whose selection keeps its routes by it.
      const kept: ChartOptions = { ...options(1000, effect), renderer: "svg", onError: () => {} };
      // Made in a function of its own, so that nothing on the stack holds the chart.
      const chart = await (async () => {
        const made = createChart(host(), kept);
        for (let loading = made.loading; loading; loading = made.loading) await loading;
        // A click walks its routes too.
        const { plot } = made.getPanels()[0]!;
        pointer(made, "pointerdown", plot.x + 3, plot.y + plot.height - 2);
        pointer(made, "pointerup", plot.x + 3, plot.y + plot.height - 2);
        await frame();
        made.destroy();
        return new WeakRef(made);
      })();
      await collectUntilGone([chart]);
      const holders = await whatHolds([chart]);
      expect(chart.deref(), holders).toBeUndefined();
      // The options, and the routes their selection keeps, outlive it.
      expect(kept.rowSelection).toBeDefined();
    },
  );

  it("tells the console once where nothing listens", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const chart = await mount(options(1000));
      await chart.ready;
      chart.update({ title: "Sales" });
      chart.render();
      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged.mock.calls[0]![0]).toMatchObject({ code: "unsupported", phase: "render" });
    } finally {
      logged.mockRestore();
    }
  });
});

describe("charts sharing one binding through lineage", () => {
  /** Options of a bar of regions bound to `store` through lineage, its errors pushed to `errors`. */
  const regionsOf = (store: SelectionStore, errors: ChartError[]): ChartOptions => {
    const byRegion = groupRows(rowView(store.source), {
      by: ["region"],
      ops: { revenue: sum("revenue") },
    });
    return {
      marks: [bar(byRegion.table as unknown as Table, { x: "region", y: "revenue" })],
      rowSelection: rowSelection({ store, channel: "days", lineage }),
      renderer: "canvas",
      onError: (error) => errors.push(error),
    };
  };

  /** Checks that `chart` highlights `store`'s rows and that a click on South's bar selects the rows behind it. */
  async function expectWorking(chart: Chart, store: SelectionStore) {
    // Days 1 and 2: North's 30 of 60 from its base, South all of it, East none.
    store.set("days", selectWhere(col("day").lt(2.5)));
    await frame();
    expect(parts(chart).sort()).toEqual(["lower", "off", "on", "upper"]);
    chart.root.focus();
    key(chart, "ArrowRight");
    await frame();
    expect(chart.root.querySelector("[aria-live]")!.textContent).toContain(
      "2 of 3 rows selected, revenue 30 of 60",
    );
    const bars = chart.getPanels()[0]!.plot;
    const [x, y] = [bars.x + bars.width / 2, bars.y + bars.height - 4];
    pointer(chart, "pointermove", x, y);
    pointer(chart, "pointerdown", x, y);
    pointer(chart, "pointerup", x, y);
    await frame();
    expect(rowsOf(store)).toEqual([3, 4]);
    expect(parts(chart).sort()).toEqual(["off", "on"]);
    store.set("days", null);
    await frame();
  }

  it.each(["one options object", "one row selection"] as const)(
    "keep highlighting and selecting when another is destroyed (%s)",
    async (shared) => {
      const store = selectionStore(sales()) as unknown as SelectionStore;
      const errors: ChartError[] = [];
      const options = regionsOf(store, errors);
      // Its own marks and configuration, the same row selection.
      const other =
        shared === "one options object"
          ? options
          : { ...regionsOf(store, errors), rowSelection: options.rowSelection };
      const kept = await mount(options, host(400, 300));
      const destroyed = await mount(other, host(400, 300));
      // Both have walked and drawn their routes.
      await expectWorking(destroyed, store);
      await expectWorking(kept, store);
      destroyed.destroy();
      await expectWorking(kept, store);
      // Grown, the bound table changes what the survivor draws: day 1 is part of every region.
      (store.source as Table).append({ region: ["East"], day: [1], revenue: [60] });
      store.set("days", selectWhere(col("day").lt(1.5)));
      await frame();
      expect(parts(kept).sort()).toEqual(["lower", "upper"]);
      expect(errors).toEqual([]);
    },
  );
});
