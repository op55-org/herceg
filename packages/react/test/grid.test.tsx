import { category, count, groupRows, mean, rowTotals, rowView, sum, table } from "herceg";
import { type CompiledFields, compileFields } from "herceg/fields";
import { createGridModel, type Grid as HercegGrid } from "herceg/grid";
import { act, Profiler, type ReactNode, StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { frames } from "../../herceg/test/browser/frames.ts";
import {
  COLLECTING,
  firstKept,
  KEPT_BY_JIT,
  type OwnData,
} from "../../herceg/test/browser/helpers.ts";
import { Grid } from "../src/grid.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:600px";
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function requests(rows: number) {
  return table({
    id: Float64Array.from({ length: rows }, (_, i) => i),
    ms: Float64Array.from({ length: rows }, (_, i) => (i * 37) % 500),
  });
}

const ids = createGridModel({ data: rowView(requests(3)), columns: [{ field: "id" }] });

/** A grid for each of `own`, which its handlers reach: made as `ownCharts` (chart.test.tsx) makes charts. */
function ownGrids(own: readonly OwnData[]) {
  const elements: ReactNode[] = [];
  for (const [i, { data, format }] of own.entries())
    elements.push(
      <Grid
        key={i}
        model={ids}
        ariaLabel="Requests"
        onSelect={() => format(data.length)}
        onRender={() => format(data.length)}
      />,
    );
  return elements;
}

const grid = () => host.querySelector<HTMLElement>("[role=grid]")!;
const firstCells = () =>
  [...host.querySelectorAll(".hg-body [role=row]")].map(
    (row) => row.querySelector("[role=gridcell]")!.textContent,
  );

describe("<Grid>", () => {
  it("forwards manual sort intent and acknowledges on the mounted grid without a request loop", async () => {
    const model = createGridModel({
      data: rowView(table({ id: [3, 1, 2], ms: [30, 10, 20] })),
      sortMode: "manual",
      columns: [{ field: "id" }, { field: "ms" }],
    });
    let requests = 0;
    act(() =>
      root.render(
        <Grid
          model={model}
          ariaLabel="Requests"
          onSortRequest={(event) => {
            requests++;
            model.setSort(event.sort);
          }}
        />,
      ),
    );
    const element = grid();
    const rows = firstCells();
    await userEvent.click(host.querySelectorAll<HTMLElement>("[role=columnheader]")[1]!);
    await frames();
    expect(requests).toBe(1);
    expect(grid()).toBe(element);
    expect(firstCells()).toEqual(rows);
    expect(host.querySelector('[aria-sort="ascending"]')!.textContent).toContain("ms");
    model.setSort([{ field: "ms", order: "descending" }]);
    await frames();
    expect(requests).toBe(1);
    expect(grid()).toBe(element);
    expect(host.querySelector('[aria-sort="descending"]')).not.toBeNull();
  });

  it("follows its model's totals label without remounting", async () => {
    const view = rowView(requests(2));
    const model = createGridModel({
      data: view,
      totals: rowTotals(view, { ops: { total: sum("ms") } }),
      totalsLabel: { column: "id", text: "Gesamt" },
      columns: [
        { field: "id", noTotalName: "Ids are not totalled" },
        { field: "ms", aggregate: "total" },
      ],
    });
    act(() => root.render(<Grid model={model} ariaLabel="Requests" />));
    const totals = host.querySelector(".hg-totals")!;
    expect(totals.getAttribute("aria-label")).toBe("Gesamt");
    expect(totals.querySelector("[role=gridcell]")!.textContent).toBe("Gesamt");
    const element = grid();
    model.update({ totalsLabel: { column: ["id"], text: "Next" } });
    await frames();
    expect(grid()).toBe(element);
    expect(host.querySelector(".hg-totals")).toBe(totals);
    expect(totals.getAttribute("aria-label")).toBe("Next");
    expect(totals.querySelector("[role=gridcell]")!.textContent).toBe("Next");
    // Without the label, the column's own name names its cell, and follows the column.
    const names = () =>
      [...totals.querySelectorAll("[role=gridcell]")].map((cell) =>
        cell.getAttribute("aria-label"),
      );
    expect(names()).toEqual([null, null]);
    model.update({ totalsLabel: { column: null } });
    model.moveColumn("id", null);
    await frames();
    expect(grid()).toBe(element);
    expect(names()).toEqual([null, "Ids are not totalled"]);
  });

  it("says its model's messages, and messages given anew, without a new grid", async () => {
    const view = rowView(requests(2));
    const model = createGridModel({
      data: view,
      totals: rowTotals(view, { ops: { total: sum("ms") } }),
      messages: { total: "Gesamt", instructions: ({ kind }) => `Pfeiltasten (${kind})` },
      columns: [{ field: "id" }, { field: "ms", aggregate: "total" }],
    });
    act(() => root.render(<Grid model={model} ariaLabel="Requests" />));
    const element = grid();
    const description = () =>
      element
        .getAttribute("aria-describedby")!
        .split(" ")
        .map((id) => document.getElementById(id)!.textContent)
        .join(" ");
    expect(description()).toBe("Pfeiltasten (grid)");
    expect(host.querySelector(".hg-totals")!.getAttribute("aria-label")).toBe("Gesamt");
    model.update({ messages: { total: "Summe" } });
    await frames();
    expect(grid()).toBe(element);
    expect(host.querySelector(".hg-totals")!.getAttribute("aria-label")).toBe("Summe");
    expect(description()).toContain("Arrow keys");
  });

  it("updates and clears its description without replacing the grid, then cleans up", () => {
    const model = createGridModel({ data: rowView(requests(1)), columns: [{ field: "id" }] });
    const draw = (ariaDescription?: string) =>
      act(() =>
        root.render(<Grid model={model} ariaLabel="Results" ariaDescription={ariaDescription} />),
      );
    draw("Some results.");
    const element = grid();
    const id = element.getAttribute("aria-describedby")!.split(" ")[0]!;
    expect(document.getElementById(id)!.textContent).toBe("Some results.");
    draw("All results.");
    expect(grid()).toBe(element);
    expect(document.getElementById(id)!.textContent).toBe("All results.");
    draw();
    expect(document.getElementById(id)).toBeNull();
    expect(grid().getAttribute("aria-describedby")!.split(" ")).not.toContain(id);
    draw("Again.");
    act(() => root.render(null));
    expect(document.getElementById(id)).toBeNull();
    expect(host.querySelector(".herceg-grid")).toBeNull();
  });

  it("hears clicks by row identity and frames drawn, calling the latest handlers", async () => {
    const t = requests(10);
    const model = createGridModel({
      data: rowView(t),
      columns: [{ field: "id" }, { field: "ms" }],
    });
    const heard: string[] = [];
    const revisions: number[] = [];
    const draw = (tag: string) =>
      root.render(
        <Grid
          model={model}
          ariaLabel="Requests"
          style={{ height: 300 }}
          onRowClick={({ ref, column }) => heard.push(`${tag} row ${ref.id} ${column}`)}
          onCellClick={({ rowIndex }) => heard.push(`${tag} cell ${rowIndex}`)}
          onRender={({ revision }) => revisions.push(revision)}
        />,
      );
    act(() => draw("first"));
    // The first frame, drawn as the grid was made, once.
    expect(revisions).toEqual([model.revision]);
    const cell = () => host.querySelector('.hg-body [aria-rowindex="4"] [aria-colindex="2"]')!;
    await userEvent.click(cell());
    act(() => draw("second"));
    await userEvent.click(cell());
    expect(heard).toEqual([
      `first row ${t.identity(2)} ms`,
      "first cell 2",
      `second row ${t.identity(2)} ms`,
      "second cell 2",
    ]);
    expect(revisions.at(-1)).toBe(model.revision);
  });

  it("hears selections with their causes before clicks, through the latest inline handler, until unmounted", async () => {
    const t = requests(10);
    const model = createGridModel({
      data: rowView(t),
      columns: [{ field: "id" }, { field: "ms" }],
    });
    const heard: string[] = [];
    const draw = (tag: string) =>
      root.render(
        <Grid
          model={model}
          ariaLabel="Requests"
          style={{ height: 300 }}
          onSelect={({ selection, cause, revision }) => {
            const rows = selection?.kind === "rows" ? [...selection.rows.positions()] : [];
            heard.push(`${tag} select ${cause} ${rows.join(" ")}`);
            expect(revision).toBe(model.revision);
          }}
          onRowClick={({ rowIndex }) => heard.push(`${tag} row ${rowIndex}`)}
        />,
      );
    act(() => draw("first"));
    await userEvent.click(host.querySelector('.hg-body [aria-rowindex="4"] [aria-colindex="2"]')!);
    act(() => draw("second"));
    act(() => model.select(5, "toggle"));
    act(() => root.render(null));
    // Unmounted: the model goes on without the grid, unheard.
    model.clearSelection();
    expect(heard).toEqual(["first select pointer 2", "first row 2", "second select api 2 5"]);
  });

  it("hears a selection that applying its new props causes through the new handler", () => {
    const model = createGridModel({
      data: rowView(requests(10)),
      columns: [{ field: "id" }, { field: "ms" }],
    });
    const heard: string[] = [];
    const draw = (tag: string, headerHeight: number) =>
      root.render(
        <Grid
          model={model}
          ariaLabel="Requests"
          headerHeight={headerHeight}
          style={{ height: 300 }}
          onSelect={({ cause }) => heard.push(`${tag} ${cause}`)}
        />,
      );
    act(() => draw("first", 32));
    // The header's new height changes the viewport, and this subscriber selects on it.
    let height = model.viewportHeight;
    model.subscribe(() => {
      if (model.viewportHeight === height) return;
      height = model.viewportHeight;
      model.select(3);
    });
    act(() => draw("second", 48));
    expect(heard).toEqual(["second api"]);
  });

  it("lets go of handlers later renders replace", COLLECTING, async () => {
    const { kept, holders } = await firstKept(
      4,
      (own) => {
        const view = ownGrids(own);
        act(() => root.render(view));
      },
      frames,
    );
    expect(kept, holders).toBeLessThanOrEqual(KEPT_BY_JIT);
  });

  it("draws its model, and applies changed props without a new grid", async () => {
    const model = createGridModel({
      data: rowView(requests(100)),
      columns: [{ field: "id" }, { field: "ms" }],
    });
    act(() => root.render(<Grid model={model} ariaLabel="Requests" style={{ height: 300 }} />));
    expect(grid().getAttribute("aria-label")).toBe("Requests");
    expect(grid().getAttribute("aria-rowcount")).toBe("101");
    expect(firstCells().slice(0, 3)).toEqual(["0", "1", "2"]);
    const element = grid();
    act(() =>
      root.render(<Grid model={model} ariaLabel="Latest" theme="dark" style={{ height: 300 }} />),
    );
    expect(grid()).toBe(element);
    expect(grid().getAttribute("aria-label")).toBe("Latest");
    const surface = () =>
      host.querySelector<HTMLElement>(".herceg-grid")!.style.getPropertyValue("--hg-surface");
    expect(surface()).toBe("#12151c");
    // A theme no longer passed is the default again.
    act(() => root.render(<Grid model={model} ariaLabel="Latest" style={{ height: 300 }} />));
    expect(surface()).toBe("#ffffff");
    // Copy is on by default; `copy={false}` leaves Ctrl+C to the page, and its instructions go.
    const keys = () => host.querySelector("[id$=-keys]")!.textContent;
    expect(keys()).toContain("Control C copies");
    act(() =>
      root.render(<Grid model={model} ariaLabel="Latest" copy={false} style={{ height: 300 }} />),
    );
    await frames();
    expect(grid()).toBe(element);
    expect(keys()).not.toContain("Control C copies");
  });

  it("never renders React for data changes, scrolling, focus, selection, or column layout", async () => {
    const data = requests(1000);
    const model = createGridModel({
      data: rowView(data),
      columns: [{ field: "id" }, { field: "ms" }],
    });
    let commits = 0;
    act(() =>
      root.render(
        <Profiler id="grid" onRender={() => commits++}>
          <Grid model={model} ariaLabel="Requests" style={{ height: 300 }} />
        </Profiler>,
      ),
    );
    expect(commits).toBe(1);
    data.append({ id: [1000], ms: [1] });
    grid().scrollTop = 28 * 500;
    await frames();
    expect(grid().getAttribute("aria-rowcount")).toBe("1002");
    expect(firstCells()).toContain("500");
    await userEvent.click(host.querySelector(".hg-body [role=gridcell]")!);
    await userEvent.keyboard("{ArrowDown} ");
    await userEvent.click(host.querySelector("[role=columnheader]")!);
    await frames();
    expect(model.selectedCount).toBe(2);
    expect(model.sort).toEqual([{ field: "id", order: "ascending" }]);
    // Columns resized, moved, and pinned from the header's keys.
    await userEvent.keyboard("{Alt>}{ArrowRight}{/Alt}{Shift>}{ArrowRight}{/Shift}");
    model.pinColumn("ms", "left");
    await frames();
    expect(model.columnLayout.map(({ id, width, pinned }) => [id, width, pinned])).toEqual([
      ["ms", 120, "left"],
      ["id", 136, null],
    ]);
    expect(commits).toBe(1);
  });

  it("draws a column without a field by its text", () => {
    const model = createGridModel({
      data: rowView(requests(100)),
      columns: [{ field: "id" }, { id: "open", text: ["Open ", { field: "id" }] }],
    });
    act(() => root.render(<Grid model={model} ariaLabel="Requests" style={{ height: 300 }} />));
    const row = host.querySelectorAll(".hg-body [role=row]")[2]!;
    expect(row.querySelectorAll("[role=gridcell]")[1]!.textContent).toBe("Open 2");
  });

  it("makes a new grid for a new model and keeps its ref current", () => {
    const first = createGridModel({ data: rowView(requests(10)), columns: [{ field: "id" }] });
    const second = createGridModel({ data: rowView(requests(20)), columns: [{ field: "ms" }] });
    const ref = { current: null as HercegGrid<never> | null };
    const view = (model: typeof first) => (
      <Grid model={model} ariaLabel="Requests" ref={ref as never} />
    );
    act(() => root.render(view(first)));
    expect(ref.current?.model).toBe(first);
    act(() => root.render(view(second)));
    expect(ref.current?.model).toBe(second);
    expect(host.querySelectorAll("[role=grid]")).toHaveLength(1);
    expect(grid().getAttribute("aria-rowcount")).toBe("21");
  });

  it("mounts once under StrictMode's double effects, and leaves nothing on unmount", () => {
    const model = createGridModel({ data: rowView(requests(10)), columns: [{ field: "id" }] });
    act(() =>
      root.render(
        <StrictMode>
          <Grid model={model} ariaLabel="Requests" />
        </StrictMode>,
      ),
    );
    expect(host.querySelectorAll("[role=grid]")).toHaveLength(1);
    // Without a height, 320 pixels.
    expect(host.querySelector(".herceg-grid")!.getBoundingClientRect().height).toBe(320);
    act(() => root.render(null));
    expect(host.querySelector("[role=grid]")).toBeNull();
  });

  it("follows its table with a model made as the README makes it, under StrictMode", async () => {
    const data = requests(3);
    function Requests() {
      const model = useMemo(
        () => createGridModel({ data: rowView(data), columns: [{ field: "id" }, { field: "ms" }] }),
        [],
      );
      return <Grid model={model} ariaLabel="Requests" style={{ height: 300 }} />;
    }
    act(() =>
      root.render(
        <StrictMode>
          <Requests />
        </StrictMode>,
      ),
    );
    expect(grid().getAttribute("aria-rowcount")).toBe("4");
    data.append({ id: [3], ms: [1] });
    await frames();
    expect(grid().getAttribute("aria-rowcount")).toBe("5");
  });

  it("takes new field displays through its model, without a new grid or a render", async () => {
    const data = requests(3);
    let renders = 0;
    function Requests({ fields }: { fields: CompiledFields }) {
      // Made once with the first displays; later ones go through the model.
      const [model] = useState(() =>
        createGridModel({
          data: rowView(data),
          fields,
          columns: [{ field: "id" }, { field: "ms" }],
        }),
      );
      useEffect(() => model.update({ fields }), [model, fields]);
      return (
        <Profiler id="grid" onRender={() => renders++}>
          <Grid model={model} ariaLabel="Requests" style={{ height: 300 }} />
        </Profiler>
      );
    }
    const headers = () =>
      [...host.querySelectorAll("[role=columnheader]")].map((cell) => cell.firstChild?.textContent);
    act(() => root.render(<Requests fields={compileFields({ ms: { label: "Latency" } })} />));
    const made = grid();
    expect(headers()).toEqual(["id", "Latency"]);
    act(() =>
      root.render(
        <Requests
          fields={compileFields({
            ms: { label: "Latency", format: { duration: "millisecond" } },
            id: { label: "Request" },
          })}
        />,
      ),
    );
    await frames();
    expect(grid()).toBe(made);
    expect(headers()).toEqual(["Request", "Latency"]);
    expect(firstCells()).toEqual(["0", "1", "2"]);
    expect(
      host.querySelector('.hg-body [aria-rowindex="3"] [aria-colindex="2"]')!.textContent,
    ).toBe("37ms");
    expect(renders).toBe(2);
  });

  it("draws groups without checkboxes as its model's selection asks", async () => {
    const view = rowView(table({ id: [0, 1, 2], host: category(["web", "api", "web"]) }));
    const model = createGridModel({
      data: view,
      groups: groupRows(view, { by: ["host"], ops: { n: count() } }),
      selection: { groupCheckboxes: false },
      columns: [{ field: "host" }, { field: "id" }],
    });
    act(() => root.render(<Grid model={model} ariaLabel="Requests" style={{ height: 300 }} />));
    await frames();
    expect(host.querySelector(".hg-toggle")).not.toBeNull();
    expect(host.querySelector(".hg-check")).toBeNull();
    expect(
      host.querySelector('.hg-body [aria-rowindex="2"]')!.getAttribute("aria-description"),
    ).toBe("None of its rows selected");
  });

  it("shows groups as a tree grid, expanding and streaming without rendering React", async () => {
    const data = table({
      id: Float64Array.from({ length: 300 }, (_, i) => i),
      host: category(Array.from({ length: 300 }, (_, i) => ["web", "api", "db"][i % 3]!)),
      ms: Float64Array.from({ length: 300 }, (_, i) => i % 7),
    });
    const view = rowView(data);
    const model = createGridModel({
      data: view,
      groups: groupRows(view, { by: ["host"], ops: { n: count(), avg: mean("ms") } }),
      columns: [{ field: "host" }, { field: "ms", aggregate: "avg" }],
    });
    let commits = 0;
    act(() =>
      root.render(
        <Profiler id="grid" onRender={() => commits++}>
          <Grid model={model} ariaLabel="Requests" style={{ height: 300 }} />
        </Profiler>,
      ),
    );
    const tree = () => host.querySelector<HTMLElement>("[role=treegrid]")!;
    expect(tree().getAttribute("aria-rowcount")).toBe("4");
    expect(firstCells()).toEqual(["web (100)", "api (100)", "db (100)"]);
    await userEvent.click(host.querySelector(".hg-toggle")!);
    data.append({ id: [300], host: ["web"], ms: [1] });
    await frames();
    expect(tree().getAttribute("aria-rowcount")).toBe(String(1 + 3 + 101));
    expect(firstCells()[0]).toBe("web (101)");
    expect(commits).toBe(1);
  });
});
