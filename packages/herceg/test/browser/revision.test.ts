// The chart's revision and the causes its events carry: every change of
// options, data, or state applies, counts, and reports itself with the
// count; frames say which revision they drew, and input events the
// revision of the frame they acted on.

import "./interactive.ts";
import { describe, expect, it } from "vitest";
import { RowSet } from "../../src/data/row-set.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectRows } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { grid } from "../../src/layout.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { panels } from "../../src/model/panels.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { frame, heard, key, mount, mountNow, pointer, within } from "./interaction/helpers.ts";

function data() {
  return table({
    t: Float64Array.from({ length: 10 }, (_, i) => i),
    a: Float64Array.from({ length: 10 }, (_, i) => i * 2),
    b: Float64Array.from({ length: 10 }, (_, i) => 20 - i),
  });
}

describe("chart revision", () => {
  it("counts changes of options, data, and state, each reported with the count", async () => {
    const rows = data();
    const marks = [line(rows, { x: "t", y: ["a", "b"] })];
    const chart = await mount({ marks, interaction: { brush: "x" } });
    const renders = heard(chart, "render");
    const selects = heard(chart, "select");
    const views = heard(chart, "viewport");
    const shown = heard(chart, "visibility");
    let at = chart.revision;

    chart.select([2, 4]);
    expect(chart.revision).toBe(++at);
    expect(selects.at(-1)).toMatchObject({ cause: "api", revision: at });

    chart.setViewport({ x: [1, 6] });
    expect(chart.revision).toBe(++at);
    expect(views.at(-1)).toMatchObject({ cause: "api", revision: at });

    const [series] = chart.getLegend();
    chart.setVisibility(series!.key, false);
    expect(chart.revision).toBe(++at);
    expect(shown.at(-1)).toMatchObject({ cause: "api", revision: at });
    // The same state again changes nothing, and counts nothing.
    chart.setVisibility(series!.key, false);
    expect(chart.revision).toBe(at);

    rows.append({ t: [10], a: [1], b: [2] });
    expect(chart.revision).toBe(++at);
    chart.update({ marks, title: "Rows" });
    expect(chart.revision).toBe(++at);

    // The frame draws everything so far, and says so.
    chart.render();
    expect(renders.at(-1)).toEqual({ revision: at });
  });

  it("says which revision is on screen: none until a frame draws, then what render reported", async () => {
    const refused = mountNow({
      marks: [line(data(), { x: "t", y: "a" })],
      animation: { duration: -1 },
      onError: () => {},
    });
    expect(refused.drawnRevision).toBeUndefined();
    const chart = mountNow({
      marks: [line(data(), { x: "t", y: "a" })],
      interaction: { brush: "x" },
    });
    expect(chart.drawnRevision).toBe(chart.revision);
    const renders = heard(chart, "render");
    chart.select([2, 4]);
    // Selected, not yet drawn.
    expect(chart.drawnRevision).toBe(chart.revision - 1);
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    await frame();
    await frame();
    expect(chart.drawnRevision).toBe(chart.revision);
    expect(renders.at(-1)).toEqual({ revision: chart.drawnRevision });
  });

  it("counts another writer's row selection once, and the chart's own with its selection", async () => {
    const rows = data();
    const store = selectionStore(rows);
    const chart = await mount({
      marks: [line(rows, { x: "t", y: "a" })],
      interaction: { brush: "x" },
      rowSelection: rowSelection({ store, channel: "focus" }),
    });
    const changes = heard(chart, "rowSelection");
    const selects = heard(chart, "select");
    const renders = heard(chart, "render");
    let at = chart.revision;
    store.set("focus", selectRows(new RowSet(rows).add(1)));
    expect(chart.revision).toBe(++at);
    expect(changes.at(-1)).toMatchObject({ cause: "sync", revision: at });
    await frame();
    await frame();
    expect(renders.at(-1)).toEqual({ revision: at });
    // The chart's selection writes the rows it covers: one count for both.
    chart.select([2, 4]);
    expect(chart.revision).toBe(++at);
    expect(changes.at(-1)).toMatchObject({ cause: "api", revision: at });
    expect(selects.at(-1)).toMatchObject({ cause: "api", revision: at });
    // Another writer's rows in place of the brush's: the brush goes as that change.
    store.set("focus", selectRows(new RowSet(rows).add(1)));
    expect(changes.at(-1)).toMatchObject({ cause: "sync", revision: ++at });
    await Promise.resolve();
    expect(chart.selection).toBeNull();
    expect(selects.at(-1)).toMatchObject({ selection: null, cause: "sync", revision: ++at });
  });

  it("counts options it applies, not options it refuses", async () => {
    const chart = await mount({ marks: [line(data(), { x: "t", y: "a" })], errorMode: "inline" });
    const at = chart.revision;
    chart.update({ animation: { duration: -1 } });
    expect(chart.revision).toBe(at);
    chart.update({ title: "Applied" });
    expect(chart.revision).toBe(at + 1);
  });

  it("reports what a gesture changed with its cause, and frames before and after", async () => {
    const chart = await mount({
      marks: [line(data(), { x: "t", y: ["a", "b"] })],
      interaction: { brush: "x" },
    });
    const selects = heard(chart, "select");
    const shown = heard(chart, "visibility");
    const [x0, y] = within(chart, "", 0.2, 0.5);
    const [x1] = within(chart, "", 0.6, 0.5);
    pointer(chart, "pointerdown", x0, y);
    pointer(chart, "pointermove", x1, y);
    pointer(chart, "pointerup", x1, y);
    expect(selects.at(-1)).toMatchObject({ cause: "pointer", revision: chart.revision });
    key(chart, "Escape");
    expect(selects.at(-1)).toMatchObject({ selection: null, cause: "keyboard" });
    const button = chart.root.querySelector<HTMLButtonElement>("[aria-label=Legend] button");
    // A button pressed from the keyboard clicks with no count; the mouse's counts one.
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    expect(shown.at(-1)).toMatchObject({ cause: "keyboard" });
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(shown.at(-1)).toMatchObject({ cause: "pointer" });
  });

  it("gives input events the revision of the frame they acted on", async () => {
    const rows = data();
    const chart = await mount({ marks: [line(rows, { x: "t", y: "a" })] });
    const hovers = heard(chart, "hover");
    const clicks = heard(chart, "click");
    const drawn = chart.revision;
    const [x, y] = within(chart, "", 0.5, 0.5);
    pointer(chart, "pointermove", x, y);
    await frame();
    expect(hovers.at(-1)).toMatchObject({ cause: "pointer", revision: drawn });
    expect(hovers.at(-1)?.inspection).toBeDefined();
    // Data changed since the frame: a click draws the change first, and acts on that frame.
    rows.append({ t: [10], a: [3], b: [0] });
    expect(chart.revision).toBe(drawn + 1);
    pointer(chart, "pointerdown", x, y);
    pointer(chart, "pointerup", x, y);
    expect(clicks.at(-1)).toMatchObject({ cause: "pointer", revision: drawn + 1 });
    pointer(chart, "pointerleave", x, y);
    chart.showCursor({ x: 3 });
    await frame();
    expect(hovers.at(-1)).toMatchObject({ cause: "api" });
  });

  it("reports drills with their cause: a click's, a key's, a method's", async () => {
    const tree = table({
      region: ["Europe", "Europe", "Asia"],
      country: ["France", "Spain", "Japan"],
      sales: [3, 2, 4],
    });
    const chart = await mount({
      marks: [treemap(tree, { path: ["region", "country"], value: "sales" })],
      interaction: { zoom: true },
    });
    const drills = heard(chart, "drill");
    chart.setDrillRoot(["Europe"]);
    expect(drills.at(-1)).toMatchObject({ cause: "api", revision: chart.revision });
    key(chart, "0");
    expect(drills.at(-1)).toMatchObject({ key: null, cause: "keyboard" });
    expect(drills.at(-1)?.revision).toBe(chart.revision);
  });

  it("reports roots a frame takes back with the change it drew, whatever listeners drill", async () => {
    const tree = () =>
      table({
        region: ["Europe", "Europe", "Asia"],
        country: ["France", "Spain", "Japan"],
        sales: [3, 2, 4],
      });
    const data = tree();
    const chart = await mount({
      width: 800,
      legend: false,
      panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
      marks: ["a", "b"].map((panel) =>
        treemap(data, { path: ["region", "country"], value: "sales", panel }),
      ),
    });
    const drills: {
      panel: string | undefined;
      key: string | null;
      cause: string;
      revision: number;
    }[] = [];
    let drilled = false;
    chart.on("drill", ({ panels: named, key, cause, revision }) => {
      drills.push({ panel: named?.[0], key, cause, revision });
      // A's listener drills A again, before B's root is reported.
      if (named?.[0] === "a" && cause === "data" && !drilled) {
        drilled = true;
        chart.setDrillRoot(["Asia"], { panel: "a" });
      }
    });
    chart.setDrillRoot(["Europe", "Spain"], { panel: "a" });
    chart.setDrillRoot(["Europe", "Spain"], { panel: "b" });
    chart.render();
    drills.length = 0;
    // Spain goes: both trees show Europe again, as the data's change.
    data.reset({ region: ["Europe", "Asia"], country: ["France", "Japan"], sales: [3, 4] });
    const reset = chart.revision;
    chart.render();
    expect(drills).toEqual([
      { panel: "a", key: '[0,"Europe"]', cause: "data", revision: reset },
      { panel: "a", key: '[0,"Asia"]', cause: "api", revision: reset + 1 },
      { panel: "b", key: '[1,"Europe"]', cause: "data", revision: reset },
    ]);
    // Options replacing the tree's table without the node: as the options, counted once.
    chart.setDrillRoot(["Europe", "France"], { panel: "b" });
    chart.render();
    chart.update({
      marks: ["a", "b"].map((panel) =>
        treemap(table({ region: ["Asia"], country: ["Japan"], sales: [4] }), {
          path: ["region", "country"],
          value: "sales",
          panel,
        }),
      ),
    });
    const options = chart.revision;
    chart.render();
    expect(drills.at(-1)).toMatchObject({
      panel: "b",
      key: null,
      cause: "options",
      revision: options,
    });
    expect(chart.revision).toBe(options);
  });

  it("gives presses of controls' buttons the cause that pressed them", async () => {
    const tree = table({
      region: ["Europe", "Europe", "Asia"],
      country: ["France", "Spain", "Japan"],
      sales: [3, 2, 4],
    });
    const chart = await mount({
      marks: [treemap(tree, { path: ["region", "country"], value: "sales" })],
      interaction: { zoom: true },
    });
    const drills = heard(chart, "drill");
    const press = async (selector: string, detail: number) => {
      chart.setDrillRoot(["Europe"]);
      chart.render();
      await frame();
      chart.root
        .querySelector(selector)!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
      return drills.at(-1);
    };
    // A key clicks with no count; the mouse with one.
    expect(await press('[aria-label="Up one level"]', 0)).toMatchObject({ cause: "keyboard" });
    expect(await press('[aria-label="Show the whole tree"]', 1)).toMatchObject({
      cause: "pointer",
    });
    expect(await press("nav[aria-label=Path] button", 0)).toMatchObject({
      key: null,
      cause: "keyboard",
    });
  });

  it("counts a write once, however many of its views show it, and a view's own change", async () => {
    const rows = data();
    const low = rowView(rows, { filter: ["<", ["field", "a"], 10] });
    const high = rowView(rows, { filter: [">=", ["field", "a"], 10] });
    const chart = await mount({
      marks: [point(low, { x: "t", y: "a" }), point(high, { x: "t", y: "b" })],
    });
    const at = chart.revision;
    rows.append({ t: [10], a: [1], b: [2] });
    expect(chart.revision).toBe(at + 1);
    low.setQuery({ filter: ["<", ["field", "a"], 5] });
    expect(chart.revision).toBe(at + 2);
  });
});
