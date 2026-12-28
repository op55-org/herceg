// What clicked items stand for (`ItemTarget.provenance` and `rows()`): what
// they group by, their condition on their mark's table and through derived
// tables, captured with clicks, Enter, and secondary presses, never with
// hover, and their rows read by identity when asked.
import "./interactive.ts";
import { describe, expect, it } from "vitest";
import { sum } from "../../src/data/aggregations.ts";
import { time } from "../../src/data/column.ts";
import { derive } from "../../src/data/derive.ts";
import { compileExpression, type Expression } from "../../src/data/expression.ts";
import { orderedTable } from "../../src/data/ordered.ts";
import { type Table, table } from "../../src/data/table.ts";
import type { Chart } from "../../src/dom/chart.ts";
import type { ItemTarget } from "../../src/dom/events.ts";
import { chartFromSpec } from "../../src/from-spec.ts";
import { bar } from "../../src/marks/bar.ts";
import { contour } from "../../src/marks/contour.ts";
import { gauge } from "../../src/marks/gauge.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { radar } from "../../src/marks/radar.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { inputEventPayload } from "../../src/web/events.ts";
import fixture from "../fixtures/provenance-events.json";
import { contractTest } from "../helpers/contracts.ts";
import { frame, heard, host, key, mount, pointer } from "./interaction/helpers.ts";

const DAY = 86_400_000;
const month = (m: number) => Date.UTC(2025, m, 1);

/** Daily revenue for two regions over the first quarter of 2025. */
function days() {
  const n = 90;
  return table(
    {
      day: time(Array.from({ length: n * 2 }, (_, i) => month(0) + Math.floor(i / 2) * DAY)),
      region: Array.from({ length: n * 2 }, (_, i) => (i % 2 ? "South" : "North")),
      revenue: Float64Array.from({ length: n * 2 }, (_, i) => 100 + (i % 7) * 10),
    },
    { name: "days" },
  );
}

/** The rows of `t` where `condition` holds. */
function where(t: Table, condition: Expression | null | undefined): number[] {
  const holds = compileExpression(condition as Expression, t);
  return Array.from({ length: t.length }, (_, i) => i).filter((i) => holds.at(i));
}

/** Clicks (x, y) in data, and gives the item target the click reported. */
async function clickAt(chart: Chart, x: number | string, y: number): Promise<ItemTarget> {
  const clicks = heard(chart, "click");
  const px = chart.toPixel(x as number, { axis: "x" })!;
  const py = chart.toPixel(y, { axis: "y" })!;
  pointer(chart, "pointerdown", px, py);
  pointer(chart, "pointerup", px, py);
  await frame();
  const target = clicks.at(-1)?.target;
  expect(target?.kind).toBe("item");
  return target as ItemTarget;
}

describe("the dashboard's monthly bars", () => {
  contractTest(
    "interaction.provenance.chart.engine",
    async () => {
      const source = days();
      const monthly = derive(source)
        .bin("day", { bins: [month(0), month(1), month(2), month(3)], as: "month" })
        .aggregate({ by: ["month", "region"], ops: { revenue: sum("revenue") } })
        .table();
      const chart = await mount({
        marks: [bar(monthly, { id: "periods", x: "month", y: "revenue", series: "region" })],
      });
      const target = await clickAt(chart, month(1) + 2 * DAY, 100);
      const { provenance } = target;
      expect(provenance?.groups).toEqual([
        { field: "month", value: month(1), time: true },
        { field: "region", value: expect.any(String) },
      ]);
      const region = provenance!.groups[1]! as { value: string };
      expect(provenance?.source?.table).toBe("days");
      // Exactly February's days of the bar's region.
      const rows = where(source as unknown as Table, provenance!.source!.condition);
      expect(rows.length).toBe(28);
      expect(
        rows.every((row) => {
          const day = source.value("day", row) as number;
          return day >= month(1) && day < month(2) && source.value("region", row) === region.value;
        }),
      ).toBe(true);
      // Its own rows: the one row of the month and region.
      const own = target.rows!();
      expect(own.table).toBe(monthly);
      expect([...own.positions]).toEqual(where(monthly as unknown as Table, provenance!.condition));
      expect(own.positions).toHaveLength(1);
    },
    "a monthly bar says its month and region, and its days on the day table (b-dash.01, .04, .10)",
  );
});

describe("input", () => {
  it("carries provenance and rows on clicks, secondary presses, and Enter, never on hover", async () => {
    const data = table({ id: ["a", "b", "c"], x: [0, 5, 10], y: [0, 5, 10] });
    const chart = await mount({ marks: [point(data, { x: "x", y: "y", itemKey: "id" })] });
    const [hovers, clicks, menus] = [
      heard(chart, "hover"),
      heard(chart, "click"),
      heard(chart, "contextMenu"),
    ];
    const [x, y] = [chart.toPixel(5, { axis: "x" })!, chart.toPixel(5, { axis: "y" })!];
    pointer(chart, "pointermove", x, y);
    await frame();
    const hovered = hovers.at(-1)?.target as ItemTarget;
    expect(hovered).toMatchObject({ kind: "item", row: 1 });
    expect("provenance" in hovered || "rows" in hovered).toBe(false);
    pointer(chart, "pointerdown", x, y);
    pointer(chart, "pointerup", x, y);
    pointer(chart, "pointerdown", x, y, { button: 2 });
    chart.root.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: chart.root.getBoundingClientRect().left + x,
        clientY: chart.root.getBoundingClientRect().top + y,
      }),
    );
    await frame();
    const condition = ["==", ["field", "id"], "b"];
    for (const event of [clicks.at(-1), menus.at(-1)]) {
      const target = event?.target as ItemTarget;
      expect(target.provenance).toEqual({
        groups: [{ field: "id", value: "b" }],
        condition,
        source: undefined,
      });
      expect([...target.rows!().positions]).toEqual([1]);
    }
    // Enter on the keyboard's cursor: a click on what it is on.
    chart.root.focus();
    key(chart, "ArrowRight");
    key(chart, "Enter");
    await frame();
    const entered = clicks.at(-1)!;
    expect(entered.cause).toBe("keyboard");
    expect((entered.target as ItemTarget).provenance?.condition).toEqual(expect.any(Array));
  });

  it("names the row of a layout's item that stands for one, and the rows of one of several", async () => {
    const data = table({ skill: ["a", "b", "c", "a"], score: [5, 9, 7, 2] });
    /** The row and rows of the items clicked across a chart of `mark`, by key. */
    const clicked = async (mark: ChartMark) => {
      const chart = await mount({ marks: [mark] }, host(300, 300));
      const found = new Map<string, [number | undefined, number[]]>();
      chart.on("click", ({ target }) => {
        if (target?.kind === "item")
          found.set(target.item, [target.row, [...target.rows!().positions]]);
      });
      for (let x = 10; x < 300; x += 20)
        for (let y = 10; y < 300; y += 20) {
          pointer(chart, "pointerdown", x, y);
          pointer(chart, "pointerup", x, y);
        }
      await frame();
      return Object.fromEntries([...found].sort());
    };
    const one = [undefined, [0, 3]];
    expect(await clicked(radar(data, { category: "skill", value: "score" }))).toEqual({
      '[0,"score","a"]': one,
      '[0,"score","b"]': [1, [1]],
      '[0,"score","c"]': [2, [2]],
    });
    expect(await clicked(pie(data, { category: "skill", value: "score" }))).toEqual({
      '[0,"a"]': one,
      '[0,"b"]': [1, [1]],
      '[0,"c"]': [2, [2]],
    });
    // A gauge's is the row whose value it shows: the last with one.
    expect(await clicked(gauge(data, { value: "score" }))).toEqual({ '[0,"score"]': [3, [3]] });
    // Pages and Python hear of it too.
    const chart = await mount({ marks: [gauge(data, { value: "score" })] });
    const clicks = heard(chart, "click");
    const { width, height } = chart.root.getBoundingClientRect();
    pointer(chart, "pointerdown", width / 2, height / 2);
    pointer(chart, "pointerup", width / 2, height / 2);
    await frame();
    expect(inputEventPayload(chart, clicks[0]!).target).toMatchObject({ kind: "item", row: 3 });
  });

  it("keeps a hovered layout item's row its own once a listener changes the table", async () => {
    const data = table({ skill: ["a", "b", "c", "d"], score: [5, 9, 7, 2] });
    const chart = await mount({ marks: [gauge(data, { value: "score" })] });
    const hovers = heard(chart, "hover");
    const { width, height } = chart.root.getBoundingClientRect();
    pointer(chart, "pointermove", width / 2, height / 2);
    await frame();
    const target = hovers.at(-1)?.target as ItemTarget;
    expect(target.row).toBe(3);
    data.dropFirst(1);
    expect(target.row).toBe(2);
  });

  it("gives a contour's band no condition and no rows, since it interpolates a grid", async () => {
    const x: number[] = [];
    const y: number[] = [];
    const v: number[] = [];
    for (let j = 0; j < 20; j++)
      for (let i = 0; i < 20; i++) {
        x.push(i);
        y.push(j);
        v.push(Math.sin(i / 3) + Math.cos(j / 3));
      }
    const chart = await mount({
      marks: [contour(table({ x, y, v }), { x: "x", y: "y", color: "v", variant: "bands" })],
    });
    const target = await clickAt(chart, 5, 5);
    expect(target.provenance?.condition).toBeNull();
    expect([...target.rows!().positions]).toEqual([]);
  });

  it("keep rows by identity: appended rows join none, dropped ones leave, and none survive a reset", async () => {
    const data = table({ id: ["a", "b", "a"], x: [0, 5, 10], y: [0, 5, 10] });
    const chart = await mount({ marks: [point(data, { x: "x", y: "y", itemKey: "id" })] });
    const target = await clickAt(chart, 10, 10);
    const rows = () => [...target.rows!().positions];
    expect(rows()).toEqual([0, 2]);
    data.append({ id: ["a"], x: [7], y: [7] });
    expect(rows()).toEqual([0, 2]);
    data.dropFirst(1);
    expect(rows()).toEqual([1]);
    data.reset({ id: ["a"], x: [10], y: [10] });
    expect(rows()).toEqual([]);
  });

  it("keep an ordered table's rows through rows inserted before them", async () => {
    const data = orderedTable({ t: [0, 5, 10], v: [0, 5, 10] }, { orderBy: "t" });
    const chart = await mount({ marks: [point(data, { x: "t", y: "v" })] });
    const target = await clickAt(chart, 5, 5);
    expect(target.provenance).toMatchObject({ groups: [], condition: null });
    expect([...target.rows!().positions]).toEqual([1]);
    data.append({ t: [2, 3], v: [1, 1] });
    expect([...target.rows!().positions]).toEqual([3]);
  });
});

describe("JSON", () => {
  let spec: unknown;
  for (const { contract, name, spec: given, click, provenance } of fixture.cases)
    contractTest(
      `${contract}.engine`,
      async () => {
        if (given !== "same") spec = given;
        const chart = chartFromSpec(host(), spec as ChartSpec);
        for (let loading = chart.loading; loading; loading = chart.loading) await loading;
        chart.render();
        const clicks = heard(chart, "click");
        await clickAt(chart, click.x, click.y);
        const payload = inputEventPayload(chart, clicks.at(-1)!);
        expect(payload.target).toMatchObject({ kind: "item", provenance });
        chart.destroy();
      },
      `writes ${name}`,
    );
});
