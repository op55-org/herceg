// The words grids write themselves, given as `messages`: with every key a
// marker, a local grid, a local pivot, a remote grid, and a remote pivot,
// rendered in their loading, empty, failed, and truncated states and
// driven through what they announce, show markers and no English default;
// every key is reached; and words given anew reach what is already shown.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { count, only, sum } from "../../src/data/aggregations.ts";
import { category, time } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { RowSet } from "../../src/data/row-set.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectRows } from "../../src/data/selection.ts";
import { type Table, table } from "../../src/data/table.ts";
import { rowTotals } from "../../src/data/totals.ts";
import { createGrid } from "../../src/dom/grid.ts";
import { copied, copySettings } from "../../src/dom/grid-copy.ts";
import { createPivotGrid } from "../../src/dom/grid-pivot.ts";
import { createRemoteGrid } from "../../src/dom/grid-remote.ts";
import { createRemotePivotGrid } from "../../src/dom/grid-remote-pivot.ts";
import type { BaseGridModel } from "../../src/grid/base.ts";
import { memorySource } from "../../src/grid/memory.ts";
import type { GridMessages } from "../../src/grid/messages.ts";
import { createGridModel, type GridModel, sparklineCell } from "../../src/grid/model.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";
import type { PivotRequest } from "../../src/grid/pivot-source.ts";
import { createRemoteGridModel, type RemoteGridModel } from "../../src/grid/remote.ts";
import { createRemotePivotModel, type RemotePivotModel } from "../../src/grid/remote-pivot.ts";
import { remoteSelectionStore, selectMatching } from "../../src/grid/remote-selection.ts";
import {
  type GridSource,
  GridSourceError,
  type RowsRequest,
  type RowsWindow,
} from "../../src/grid/source.ts";

/** Words given as text. */
const TEXTS = [
  "total",
  "missing",
  "several",
  "select",
  "moveLeft",
  "moveRight",
  "narrower",
  "wider",
  "pinLeft",
  "pinRight",
  "unpin",
  "hideColumn",
  "columns",
  "copiedCell",
  "copiedHeading",
  "copyNothing",
  "copyNoRows",
  "copyTooMany",
  "copyNoText",
  "copyLoading",
  "copyFailed",
  "copyNotLoaded",
  "copyPivotRows",
  "copyUnloaded",
  "noValues",
  "noValuesInRange",
  "loading",
  "rowsFailed",
  "notLoaded",
  "tryAgain",
  "refresh",
  "rowsChanged",
  "sourceSelects",
  "selectLoading",
  "selectGroupAlone",
  "rangeOneGroup",
  "rangeLoaded",
  "selectPivotRow",
] as const;
/** Words given as functions of their parts. */
const TEMPLATES = [
  "instructions",
  "groupExpanded",
  "groupCollapsed",
  "sorted",
  "selected",
  "columnMenu",
  "shortcut",
  "tooNarrowToPin",
  "columnPinned",
  "columnShown",
  "columnPlace",
  "columnWidth",
  "copiedRows",
  "sparkline",
  "interpolated",
  "notUpdating",
  "queryRefused",
  "someRowsFailed",
  "totalsFailed",
  "estimate",
  "week",
  "tooManyExpanded",
  "selectUnkeyed",
  "groupSelection",
  "showingKeys",
  "totalsIncludeAll",
] as const;
type Listed = (typeof TEXTS)[number] | (typeof TEMPLATES)[number];
// Every key of the type is listed, and only those: a key added to it fails here.
const complete: [Exclude<keyof GridMessages, Listed>, Exclude<Listed, keyof GridMessages>] extends [
  never,
  never,
]
  ? true
  : never = true;

/** Every key's marker, `‹key›`, or with a prefix `‹prefix:key›`. */
function markers(prefix = ""): Required<GridMessages> {
  const mark = (key: string) => `‹${prefix}${key}›`;
  return Object.fromEntries([
    ...TEXTS.map((key) => [key, mark(key)]),
    ...TEMPLATES.map((key) => [key, () => mark(key)]),
  ]) as Required<GridMessages>;
}
const MESSAGES = markers();

/**
 * Fragments of the English defaults: none may show, in text, names, or
 * announcements, while markers stand for every word. The data's own words
 * avoid them.
 */
const ENGLISH = [
  "Week",
  "Loading",
  "load",
  "Not loaded",
  "Try again",
  "Refresh",
  "refused",
  "changed where",
  "Arrow",
  "Total",
  "(missing)",
  "Several",
  "Showing",
  "include all",
  "About",
  "Select",
  "Move",
  "Narrower",
  "Wider",
  "Pin",
  "pinned",
  "Hide",
  "Columns",
  "column",
  "Shift",
  "expanded",
  "collapsed",
  "orted",
  "selected",
  "Copied",
  "copy",
  "pixels",
  "shown",
  "hidden",
  "No values",
  "value",
  "interpolated",
  "Not updating",
  "At most",
  "range",
  "Range",
  "pivot",
  "decides",
  "no key",
  "narrow",
  "Nothing",
  "Too many",
  "text",
];

const reached = new Set<string>();
const announced: string[] = [];

/** Every word `root` shows or names, and its announcements since the last read: markers reached, and no English. */
function check(root: HTMLElement, said: string[] = []): string[] {
  const words: string[] = [...said];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node: Node | null = walker.currentNode; node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.textContent) words.push(node.textContent);
      continue;
    }
    for (const name of ["aria-label", "aria-description", "title"])
      if ((node as Element).hasAttribute(name)) words.push((node as Element).getAttribute(name)!);
  }
  // The grid's description lives in its root, and is read through aria-describedby.
  for (const word of words) {
    for (const match of word.matchAll(/‹([a-zA-Z:]+)›/g)) reached.add(match[1]!);
    const left = word.replace(/‹[a-zA-Z:]+›/g, "");
    for (const english of ENGLISH)
      if (left.includes(english)) throw new Error(`English left: ${JSON.stringify(word)}`);
  }
  return words;
}

const viewport = { width: window.innerWidth, height: window.innerHeight };
beforeAll(() => page.viewport(1000, 700));
afterAll(() => page.viewport(viewport.width, viewport.height));

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  announced.length = 0;
});

/** A host in view, over any others: grids out of view do not draw. */
function host(size = "position:fixed;left:0;top:0;width:640px;height:320px"): HTMLDivElement {
  const element = document.createElement("div");
  element.style.cssText = size;
  document.body.append(element);
  cleanups.push(() => element.remove());
  return element;
}

/** Mounts a grid made by `make`, listening to what it announces. */
function mount<G extends { root: HTMLElement; destroy(): void }>(
  make: (host: HTMLElement) => G,
): G {
  const grid = make(host());
  cleanups.push(() => grid.destroy());
  const live = grid.root.querySelector("[aria-live]")!;
  const observer = new MutationObserver(() => {
    const text = live.textContent?.trim();
    if (text) announced.push(text);
  });
  observer.observe(live, { childList: true, characterData: true, subtree: true });
  cleanups.push(() => observer.disconnect());
  return grid;
}

/** What `root` shows and was announced, checked; announcements read once. */
const checked = (root: HTMLElement) => check(root, announced.splice(0));

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const frames = async () => {
  await frame();
  await frame();
};

async function until(ready: () => boolean, ms = 3000): Promise<void> {
  const start = performance.now();
  while (!ready()) {
    if (performance.now() - start > ms) throw new Error("timed out");
    await frame();
  }
}

/** What copy says of `model` now, checked. */
function copySays(model: unknown, options?: Parameters<typeof copySettings>[0]): string {
  const { say } = copied(model as BaseGridModel, copySettings(options, "test")!);
  check(document.body, [say]);
  return say;
}

/** `rows` rows of keys "w0" and "w1", their place as `n`. */
const many = (rows: number): Table =>
  table({
    k: category(Array.from({ length: rows }, (_, i) => `w${i % 2}`)),
    n: Float64Array.from({ length: rows }, (_, i) => i),
    y: Float64Array.from({ length: rows }, (_, i) => i % 7),
    at: time(Array.from({ length: rows }, (_, i) => i)),
  }) as unknown as Table;

// The data's words: keys "w1" and "w2", and a missing one.
const local = (): Table =>
  table({
    k: category(["w1", "w1", "w2", null, "w2"]),
    n: [1, 2, 3, 4, 5],
    y: [10, 20, 30, 30, 30],
    at: time([0, 1, 5, 6, 10]),
  }) as unknown as Table;

describe("a local grid's words", () => {
  it("are the markers, in what it shows, names, and announces", async () => {
    const data = local();
    const view = rowView(data);
    const groups = groupRows(view, { by: ["k"], ops: { c: count(), o: only("y") } });
    const series = table({ k: category(["w1", "w2", "w1"]), at: time([0, 1, 10]), y: [1, 2, 3] });
    const model = createGridModel({
      data: view,
      groups,
      totals: rowTotals(view, { ops: { c: count() } }),
      messages: MESSAGES,
      locale: "en-US",
      columns: [
        { field: "k", width: 120 },
        { field: "n", aggregate: "c" },
        { field: "y", aggregate: "o" },
        { id: "s", cell: sparklineCell({ data: series, key: "k", x: "at", y: "y" }) },
        {
          id: "w",
          cell: sparklineCell({ data: series, key: "k", x: "at", y: "y", xDomain: [4, 6] }),
        },
        {
          id: "e",
          cell: sparklineCell({ data: series, key: "k", x: "at", y: "y", xDomain: [20, 30] }),
        },
      ],
    } as never) as GridModel;
    const grid = mount((element) => createGrid(element, { model, ariaLabel: "G" }));
    model.expandAll();
    await frames();
    checked(grid.root);
    for (const key of ["instructions", "total", "missing", "several", "select", "sparkline"])
      expect(reached).toContain(key);
    expect(reached).toContain("noValues");
    expect(reached).toContain("interpolated");
    expect(reached).toContain("noValuesInRange");

    // Sorting, selecting, expanding and collapsing a group, from the keyboard.
    grid.focusCell(-1, "n");
    await userEvent.keyboard("{Enter}");
    grid.focusCell(1, "k");
    await userEvent.keyboard(" ");
    grid.focusCell(0, "k");
    await userEvent.keyboard("{Enter}");
    await frames();
    await userEvent.keyboard("{Enter}");
    await frames();
    checked(grid.root);
    for (const key of ["sorted", "selected", "groupExpanded", "groupCollapsed"])
      expect(reached).toContain(key);

    // A column moved and resized from its header, then its menu.
    grid.focusCell(-1, "n");
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await userEvent.keyboard("{Alt>}{ArrowRight}{/Alt}");
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await frames();
    checked(grid.root);
    const items = () => [...grid.root.querySelectorAll<HTMLElement>("[role^=menuitem]")];
    for (const key of [
      "columnPlace",
      "columnWidth",
      "columnMenu",
      "moveLeft",
      "moveRight",
      "narrower",
      "wider",
      "pinLeft",
      "pinRight",
      "hideColumn",
      "columns",
      "shortcut",
    ])
      expect(reached).toContain(key);
    items()
      .find((item) => item.firstChild!.textContent === "‹pinLeft›")!
      .click();
    await frames();
    grid.focusCell(-1, "n");
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await frames();
    checked(grid.root);
    items()
      .find((item) => item.firstChild!.textContent === "‹hideColumn›")!
      .click();
    await frames();
    checked(grid.root);
    for (const key of ["columnPinned", "unpin", "columnShown"]) expect(reached).toContain(key);

    // A pin chosen from a menu written for a wider grid.
    grid.focusCell(-1, "y");
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await frames();
    const pin = items().find((item) => item.firstChild!.textContent === "‹pinRight›")!;
    model.setViewport(150, 320);
    pin.click();
    checked(grid.root);
    expect(reached).toContain("tooNarrowToPin");
  });

  it("are the markers of a group's selection where groups show no checkboxes", async () => {
    const view = rowView(local());
    const model = createGridModel({
      data: view,
      groups: groupRows(view, { by: ["k"], ops: { c: count() } }),
      selection: { groupCheckboxes: false },
      messages: MESSAGES,
      columns: [{ field: "k" }, { field: "n", aggregate: "c" }],
    } as never) as GridModel;
    const grid = mount((element) => createGrid(element, { model, ariaLabel: "G" }));
    await frames();
    checked(grid.root);
    expect(reached).toContain("groupSelection");
    expect(grid.root.querySelector(".hg-check")).toBeNull();
  });

  it("are the markers in an empty grid", async () => {
    const view = rowView(local(), { filter: col("n").gt(100) });
    const model = createGridModel({
      data: view,
      totals: rowTotals(view, { ops: { c: count() } }),
      messages: MESSAGES,
      columns: [{ field: "k" }, { field: "n", aggregate: "c" }],
    } as never) as GridModel;
    const grid = mount((element) => createGrid(element, { model, ariaLabel: "G" }));
    await frames();
    checked(grid.root);
    expect(grid.root.querySelector(".hg-totals")?.textContent ?? "").not.toContain("Total");
  });

  it("are what copy says, of cells, headings, rows, and refusals", () => {
    const view = rowView(local());
    const model = createGridModel({
      data: view,
      messages: MESSAGES,
      // A column of no field and no text, which a renderer would draw.
      columns: [{ field: "k" }, { id: "s" }],
    } as never) as GridModel;
    // No column shown, no cell focused.
    const bare = createGridModel({
      data: view,
      messages: MESSAGES,
      columns: [{ field: "k", hidden: true }],
    } as never) as GridModel;
    expect(copySays(bare)).toBe("‹copyNothing›");
    model.focusCell(0, "k");
    expect(copySays(model)).toBe("‹copiedCell›");
    model.focusCell(-1, "k");
    expect(copySays(model)).toBe("‹copiedHeading›");
    model.focusCell(0, "s");
    expect(copySays(model)).toBe("‹copyNoText›");
    model.select(0);
    model.select(1, "range");
    expect(copySays(model)).toBe("‹copiedRows›");
    expect(copySays(model, { maxCells: 1 })).toBe("‹copyTooMany›");
    // Rows selected that the view does not show.
    const data = local();
    const filtered = createGridModel({
      data: rowView(data, { filter: col("n").lt(3) }),
      messages: MESSAGES,
      columns: [{ field: "k" }],
    } as never) as GridModel;
    filtered.selectionStore.set(filtered.channel, selectRows(new RowSet(data).add(4)));
    expect(copySays(filtered)).toBe("‹copyNoRows›");
  });
});

/** A local pivot at its limit of generated columns: one more pivot value stops it. */
function stopping(messages: GridMessages = MESSAGES) {
  const data = local();
  const options = { rows: "k", pivot: "n", ops: { s: sum("y") } };
  // The fewest columns that hold the pivot as it is.
  for (let generatedColumns = 1; ; generatedColumns++) {
    try {
      const pivot = pivotRows(rowView(data), { ...options, limits: { generatedColumns } } as never);
      const model = createPivotGridModel({ data: pivot, messages } as never);
      model.columnLayout;
      return { data, model };
    } catch {}
  }
}

describe("a local pivot's words", () => {
  const pivotOf = (data: Table, limits?: object) =>
    pivotRows(rowView(data), {
      rows: "k",
      pivot: "n",
      ops: { s: sum("y"), o: only("y") },
      totals: { row: true, columns: true },
      ...(limits && { limits }),
    } as never);

  it("are the markers in its totals, missing keys, and several values", async () => {
    const model = createPivotGridModel({ data: pivotOf(local()), messages: MESSAGES } as never);
    const grid = mount((element) => createPivotGrid(element, { model, ariaLabel: "G" } as never));
    await frames();
    checked(grid.root);
    for (const key of ["instructions", "total", "missing"]) expect(reached).toContain(key);
    model.select(0);
    expect(copySays(model)).toBe("‹copyPivotRows›");
  });

  it("are the markers once it stops at a limit, and when empty", async () => {
    const { model, data } = stopping();
    const grid = mount((element) => createPivotGrid(element, { model, ariaLabel: "G" } as never));
    await frames();
    data.append({ k: ["w1"], n: [99], y: [1], at: [0] } as never);
    await frames();
    checked(grid.root);
    expect(reached).toContain("notUpdating");
    const empty = createPivotGridModel({
      data: pivotOf(many(0)),
      messages: MESSAGES,
    } as never);
    const other = mount((element) =>
      createPivotGrid(element, { model: empty, ariaLabel: "G" } as never),
    );
    await frames();
    checked(other.root);
  });
});

/**
 * A memory source over `data` whose answers `behave` may hold back
 * ("pause"), refuse (an error), or answer otherwise (a window), by request.
 */
function remote(
  data: Table,
  behave: {
    rows?: (request: RowsRequest) => "pause" | Error | RowsWindow | undefined;
    totals?: () => Error | undefined;
    pivot?: (request: PivotRequest) => "pause" | Error | undefined;
    key?: string | null;
    textEquality?: "source";
  } = {},
): GridSource {
  const memory = memorySource(data, { key: behave.key === undefined ? "n" : behave.key });
  const held = <T>(answer: "pause" | Error | T | undefined, ask: () => Promise<T>): Promise<T> =>
    answer === "pause"
      ? new Promise<T>(() => {})
      : answer instanceof Error
        ? Promise.reject(answer)
        : answer !== undefined
          ? Promise.resolve(answer)
          : ask();
  return {
    schema: behave.textEquality
      ? { ...memory.schema, textEquality: behave.textEquality }
      : memory.schema,
    rows: (request, signal) => held(behave.rows?.(request), () => memory.rows(request, signal)),
    locate: (request, signal) => memory.locate(request, signal),
    totals: (request, signal) => held(behave.totals?.(), () => memory.totals(request, signal)),
    pivot: (request, signal) => held(behave.pivot?.(request), () => memory.pivot(request, signal)),
    release: (snapshot) => memory.release(snapshot),
  } as GridSource;
}

/** A remote grid over `source`, with every word a marker. */
function remoteGrid(source: GridSource, options: Record<string, unknown> = {}) {
  const model = createRemoteGridModel({
    source,
    columns: [{ field: "k" }, { field: "n" }, { field: "y" }],
    messages: MESSAGES,
    settleDelay: 0,
    locale: "en-US",
    ...options,
  } as never) as RemoteGridModel;
  cleanups.push(() => model.dispose());
  const grid = mount((element) => createRemoteGrid(element, { model, ariaLabel: "G" }));
  return { model, grid };
}

const unavailable = () => new GridSourceError("unavailable", "‹source›");

describe("a remote grid's words", () => {
  it("are the markers while rows load, and in what copy says of them", async () => {
    const { model, grid } = remoteGrid(remote(local(), { rows: () => "pause" }));
    await frames();
    checked(grid.root);
    expect(reached).toContain("loading");
    model.focusCell(0, "k");
    expect(copySays(model)).toBe("‹copyLoading›");
    model.select(0);
    await frames();
    checked(grid.root);
    expect(reached).toContain("selectLoading");
  });

  it("are the markers once rows fail, the query is refused, or the rows changed", async () => {
    let failing = true;
    const { model, grid } = remoteGrid(
      remote(local(), { rows: () => (failing ? unavailable() : undefined) }),
    );
    await until(() => model.status.error !== null || model.status.failed > 0);
    await frames();
    checked(grid.root);
    for (const key of ["rowsFailed", "someRowsFailed", "tryAgain"]) expect(reached).toContain(key);
    model.focusCell(0, "k");
    expect(copySays(model)).toBe("‹copyFailed›");
    failing = false;
    grid.root.querySelector<HTMLButtonElement>(".hg-status button")!.click();
    await until(() => model.row(0).kind === "row");

    const refused = remoteGrid(
      remote(local(), { rows: () => new GridSourceError("unsupported-query", "‹source›") }),
    );
    await until(() => refused.model.status.error !== null);
    await frames();
    checked(refused.grid.root);
    expect(reached).toContain("queryRefused");

    let expired = false;
    const changing = remoteGrid(
      remote(many(600), {
        rows: (request) =>
          expired && request.snapshot !== null
            ? new GridSourceError("snapshot-expired", "‹source›")
            : undefined,
      }),
      { blockSize: 64 },
    );
    await until(() => changing.model.row(0).kind === "row");
    expired = true;
    changing.model.scrollTo({ top: 400 * changing.model.rowHeight });
    await until(() => changing.model.status.error !== null);
    await frames();
    checked(changing.grid.root);
    for (const key of ["rowsChanged", "refresh"]) expect(reached).toContain(key);
  });

  it("are the markers once the totals fail", async () => {
    const { model, grid } = remoteGrid(remote(local(), { totals: unavailable }), {
      columns: [{ field: "k" }, { field: "y", aggregate: "s" }],
      totals: [{ op: "sum", field: "y", as: "s" }],
    });
    await until(() => model.status.error !== null);
    await frames();
    checked(grid.root);
    expect(reached).toContain("totalsFailed");
  });

  it("are the markers where a window is refused, and in what copy says of it", async () => {
    const { model, grid } = remoteGrid(
      remote(many(600), {
        rows: (request) =>
          request.offset >= 256 ? new GridSourceError("window-refused", "‹source›") : undefined,
      }),
      { blockSize: 128 },
    );
    await until(() => model.row(0).kind === "row");
    model.scrollTo({ top: 400 * model.rowHeight });
    await until(() => model.status.refused !== null);
    await frames();
    checked(grid.root);
    expect(reached).toContain("notLoaded");
    model.focusCell(400, "k");
    expect(copySays(model)).toBe("‹copyNotLoaded›");
  });

  it("are the markers of a list known only roughly, and of an empty one", async () => {
    const { model, grid } = remoteGrid(
      remote(local(), {
        rows: (request) => {
          const length = request.limit;
          const n = Float64Array.from({ length }, (_, i) => request.offset + i);
          return {
            kind: "rows",
            revision: request.revision,
            snapshot: "s1",
            parent: request.parent,
            offset: request.offset,
            length,
            total: null,
            estimate: 300_000,
            columns: { k: { codes: new Int32Array(length), dictionary: ["w1"] }, n, y: n },
          };
        },
      }),
    );
    await until(() => model.status.estimate !== null);
    await frames();
    checked(grid.root);
    expect(reached).toContain("estimate");
    const empty = remoteGrid(remote(many(0)));
    await until(() => !empty.model.status.starting);
    await frames();
    checked(empty.grid.root);
  });

  it("are the markers of selections it cannot make, or only the source can say", async () => {
    const grouped = remoteGrid(remote(local()), {
      query: { group: { by: ["k"], aggregate: [] } },
      maxExpanded: 2,
    });
    const { model, grid } = grouped;
    await until(() => model.row(0).kind === "group");
    model.setExpanded(["w1"], true);
    model.setExpanded(["w2"], true);
    model.setExpanded([null], true);
    await frames();
    checked(grid.root);
    expect(reached).toContain("tooManyExpanded");
    await until(() => model.rowCount === 7 && model.row(model.rowCount - 2).kind === "row");
    model.select(0, "range");
    await frames();
    checked(grid.root);
    expect(reached).toContain("selectGroupAlone");
    // Records of the two groups expanded.
    const records = Array.from({ length: model.rowCount }, (_, i) => i).filter(
      (i) => model.row(i).kind === "row",
    );
    model.select(records[0]!);
    model.select(records.at(-1)!, "range");
    await frames();
    checked(grid.root);
    expect(reached).toContain("rangeOneGroup");

    const far = remoteGrid(remote(many(600)), { blockSize: 64 });
    await until(() => far.model.row(0).kind === "row");
    far.model.select(0);
    // Past rows never loaded between.
    far.model.scrollTo({ top: 600 * far.model.rowHeight });
    await until(() => far.model.row(599).kind === "row");
    far.model.select(599, "range");
    await frames();
    checked(far.grid.root);
    expect(reached).toContain("rangeLoaded");

    const unkeyed = remoteGrid(remote(local(), { key: null }));
    await until(() => unkeyed.model.row(0).kind === "row");
    unkeyed.model.select(0);
    await frames();
    checked(unkeyed.grid.root);
    expect(reached).toContain("selectUnkeyed");

    const source = remote(local(), { textEquality: "source" });
    const store = remoteSelectionStore(source.schema);
    const owned = remoteGrid(source, { selectionStore: store });
    await until(() => owned.model.row(0).kind === "row");
    store.set(owned.model.channel, selectMatching(col("k").eq("w1")));
    await frames();
    checked(owned.grid.root);
    expect(reached).toContain("sourceSelects");
    expect(copySays(owned.model)).toBe("‹copyUnloaded›");
  });
});

/** A remote pivot over the local data by key across `at`, with every word a marker. */
function remotePivot(source: GridSource, pivot: Record<string, unknown> = {}) {
  const model = createRemotePivotModel({
    source,
    messages: MESSAGES,
    settleDelay: 0,
    locale: "en-US",
    query: {
      pivot: {
        by: ["k"],
        across: "n",
        aggregate: [{ op: "sum", field: "y", as: "s" }],
        totals: true,
        ...pivot,
      },
    },
  } as never) as RemotePivotModel;
  cleanups.push(() => model.dispose());
  const grid = mount((element) => createRemotePivotGrid(element, { model, ariaLabel: "G" }));
  return { model, grid };
}

describe("a remote pivot's words", () => {
  it("are the markers of weeks, in group rows and keys across", async () => {
    const weeks = remoteGrid(remote(local()), {
      query: { group: { by: [{ field: "at", unit: "week" }], aggregate: [] } },
      columns: [{ field: "n" }],
    });
    await until(() => weeks.model.row(0).kind === "group");
    await frames();
    expect(checked(weeks.grid.root).join(" ")).toContain("‹week›");
    const across = remotePivot(remote(local()), { across: { field: "at", unit: "week" } });
    await until(() => across.model.columnLayout.length > 1);
    await frames();
    checked(across.grid.root);
    // Its first day, where a format is given: the grid's words are not around it.
    const formatted = remoteGrid(remote(local()), {
      query: { group: { by: [{ field: "at", unit: "week" }], aggregate: [] } },
      columns: [{ field: "at", format: { time: "%Y-%m-%d" } }],
    });
    await until(() => formatted.model.row(0).kind === "group");
    expect(formatted.model.textAt(0, 0)).toBe("1969-12-29 (5)");
  });

  it("are the markers while it loads, once it fails, and when empty", async () => {
    const loading = remotePivot(remote(local(), { pivot: () => "pause" }));
    await frames();
    checked(loading.grid.root);
    let failing = true;
    const failed = remotePivot(
      remote(local(), { pivot: () => (failing ? unavailable() : undefined) }),
    );
    await until(() => failed.model.status.error !== null || failed.model.status.failed > 0);
    await frames();
    checked(failed.grid.root);
    failing = false;
    const empty = remotePivot(remote(many(0)));
    await until(() => !empty.model.status.starting);
    await frames();
    checked(empty.grid.root);
  });

  it("are the markers of keys left out, totals, missing keys, and refused selections", async () => {
    const { model, grid } = remotePivot(remote(local()), { maxKeys: 2 });
    await until(() => model.notice !== null && model.row(0).kind === "row");
    await frames();
    checked(grid.root);
    for (const key of ["showingKeys", "totalsIncludeAll", "total", "missing"])
      expect(reached).toContain(key);
    model.select(0);
    model.select(1, "range");
    await frames();
    checked(grid.root);
    expect(reached).toContain("selectPivotRow");
    model.select(0);
    expect(copySays(model)).toBe("‹copyPivotRows›");
  });
});

describe("words given anew", () => {
  it("reach what is shown already, an open menu too, without asking for rows", async () => {
    const view = rowView(local());
    const groups = groupRows(view, { by: ["k"], ops: { c: count() } });
    const model = createGridModel({
      data: view,
      groups,
      totals: rowTotals(view, { ops: { c: count() } }),
      messages: MESSAGES,
      columns: [{ field: "k" }, { field: "n", aggregate: "c" }],
    } as never) as GridModel;
    const grid = mount((element) => createGrid(element, { model, ariaLabel: "G" }));
    await frames();
    grid.focusCell(-1, "n");
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await frames();
    model.update({ messages: markers("new:") });
    await frames();
    const words = checked(grid.root).join(" ");
    for (const key of ["instructions", "select", "total", "missing", "columnMenu", "pinLeft"])
      expect(words).toContain(`‹new:${key}›`);
    expect(words).not.toMatch(/‹(?!new:)/);
    await userEvent.keyboard("{Escape}");
    // Undefined restores English.
    model.update({ messages: undefined });
    await frames();
    expect(grid.root.textContent).toContain("Total");
    expect(model.messages).toEqual({});

    const { model: pivot, data } = stopping();
    const shown = mount((element) =>
      createPivotGrid(element, { model: pivot, ariaLabel: "G" } as never),
    );
    await frames();
    data.append({ k: ["w1"], n: [99], y: [1], at: [0] } as never);
    await frames();
    pivot.update({ messages: markers("new:") });
    await frames();
    expect(shown.root.querySelector(".hg-notice")!.textContent).toBe("‹new:notUpdating›");

    let asked = 0;
    const { model: far, grid: farGrid } = remoteGrid(
      remote(local(), {
        rows: () => {
          asked++;
          return "pause";
        },
      }),
    );
    await frames();
    const before = asked;
    far.update({ messages: markers("new:") });
    await frames();
    expect(checked(farGrid.root).join(" ")).toContain("‹new:loading›");
    expect(asked).toBe(before);
  });

  it("refuse words that are neither text nor functions", () => {
    expect(() =>
      createGridModel({
        data: rowView(local()),
        columns: [{ field: "k" }],
        messages: { select: 1 },
      } as never),
    ).toThrow("grid messages.select: expected text or a function");
    expect(() =>
      createGridModel({
        data: rowView(local()),
        columns: [{ field: "k" }],
        messages: "x",
      } as never),
    ).toThrow("grid messages: expected an object of words");
  });
});

describe("every message key", () => {
  it("is reached", () => {
    expect(complete).toBe(true);
    const missing = [...TEXTS, ...TEMPLATES].filter((key) => !reached.has(key));
    expect(missing).toEqual([]);
  });
});
