// The version 1 corpus herceg 0.1.0 froze (test/compat/v0.1.0/, written by
// scripts/freeze-compat.mjs), replayed by this release: every spec loads
// and keeps its meaning, every refusal stays one, and every payload
// decodes and draws (docs/compatibility.md, "How the promise is tested").
// What needs a pointer and keys (the rows' readings, keys, and selected
// rows) replays in test/browser/compat.test.ts; what Python writes, in
// python/tests/test_compat.py.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { compileExpression, type Expression } from "../../src/data/expression.ts";
import { RowSet } from "../../src/data/row-set.ts";
import { type SelectionStore, selectRows, selectWhere } from "../../src/data/selection.ts";
import type { Table } from "../../src/data/table.ts";
import { specToSVG } from "../../src/from-spec.ts";
import { estimateText } from "../../src/layout/text.ts";
import { chartDescription } from "../../src/model/describe.ts";
import { ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { guidesOf } from "../../src/scene/scene.ts";
import { chartError, errorInfo } from "../../src/spec/errors.ts";
import { type LoadedSpec, loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { loadPayloadSpec } from "../../src/web/load.ts";
import { decodePayload, readInline } from "../../src/web/payload.ts";

const CORPUS = join(import.meta.dirname, "../../../../test/compat/v0.1.0");
// biome-ignore lint/suspicious/noExplicitAny: the corpus' JSON, whose shapes its files' about describe.
const read = (name: string): any => JSON.parse(readFileSync(join(CORPUS, name), "utf8"));

/** A capability row's chart: its spec, or none for a row the spec cannot hold. */
interface RowItem {
  name: string;
  spec: ChartSpec | null;
  describes?: string[];
}
const buffersOf = (encoded: readonly string[]) =>
  encoded.map((text) => Uint8Array.from(Buffer.from(text, "base64")));
const base64 = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");

/** A loaded chart drawn once, 600 by 400, with the compilers a live chart loads as it needs them. */
function drawn(config: LoadedSpec["config"], width = 600, height = 400) {
  const model = new ChartModel(config, undefined, staticCompilers());
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

/** The labels a scene's legends list, and the captions written beside them. */
function legendOf(scene: ReturnType<typeof drawn>["scene"]): string[] {
  return [
    ...guidesOf(scene, "legend").flatMap(({ entries }) => entries.map(({ label }) => label)),
    ...guidesOf(scene, "caption").flatMap(({ items }) =>
      items.flatMap((item) => (item.type === "text" ? [item.text] : [])),
    ),
  ];
}

/** A table's rows as records of the fields named. */
function records(table: Table, fields: readonly string[] = table.fields()) {
  return Array.from({ length: table.length }, (_, row) =>
    Object.fromEntries(fields.map((field) => [field, table.value(field, row)])),
  );
}

/** The rows of its source a loaded view shows. */
function shown(loaded: LoadedSpec, view: string): number[] {
  const { indices, length } = loaded.views.get(view)!.read();
  return indices ? Array.from(indices) : Array.from({ length }, (_, i) => i);
}

type Channel = { where: unknown } | { rows: number[] };

/** Sets a store's channels to those of a step, clearing the others it held. */
function setChannels(store: SelectionStore, held: Set<string>, channels: Record<string, Channel>) {
  for (const channel of held) if (!(channel in channels)) store.set(channel, null);
  for (const [channel, value] of Object.entries(channels)) {
    store.set(
      channel,
      "where" in value
        ? selectWhere(value.where as never)
        : selectRows(new RowSet(store.source).addAll(value.rows)),
    );
    held.add(channel);
  }
}

describe("the corpus of herceg 0.1.0", () => {
  it("holds the files it lists, each promised or not", () => {
    const corpus = read("corpus.json");
    expect(corpus.release).toBe("0.1.0");
    const payloads = read("payloads.json").items.map(({ file }: { file: string }) => file);
    const files = readdirSync(CORPUS, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(CORPUS, join(entry.parentPath, entry.name)));
    expect(files.sort()).toEqual(["corpus.json", ...Object.keys(corpus.files), ...payloads].sort());
    expect(
      Object.entries(corpus.files as Record<string, { promised: boolean }>).flatMap(
        ([name, { promised }]) => (promised ? [] : [name]),
      ),
    ).toEqual(["fragment.html", "events.json"]);
  });
});

describe("capability rows' charts", () => {
  const items: RowItem[] = read("rows.json").items;

  it("hold every row's chart but custom, which no spec holds", () => {
    expect(items).toHaveLength(40);
    expect(items.filter(({ spec }) => !spec).map(({ name }) => name)).toEqual(["custom"]);
  });

  for (const { name, spec, describes } of items.filter(({ spec }) => spec))
    it(`${name}: loads, draws, and describes what it draws`, () => {
      const { model } = drawn(loadSpec(spec!).config);
      const description = chartDescription(model);
      for (const part of describes!) expect(description).toContain(part);
    });
});

interface Expectation {
  draws?: true;
  legend?: string[];
  refused?: { code: string; path?: string; stage: "load" | "draw" };
}

/**
 * Expects a spec to draw (listing `legend` where given) or to be refused
 * as `refused` says. A valid spec refused as unsupported may draw in a
 * later release, which lifting the refusal needs no new version for.
 */
function expectOutcome(
  spec: ChartSpec,
  buffers: Uint8Array[],
  expected: Expectation,
  valid?: boolean,
): void {
  let stage: "load" | "draw" = "load";
  let thrown: unknown;
  let legend: string[] = [];
  try {
    const { config } = loadSpec(spec, buffers);
    stage = "draw";
    legend = legendOf(drawn(config, 400, 200).scene);
  } catch (error) {
    thrown = error;
  }
  const { refused } = expected;
  if (!refused || (thrown === undefined && refused.code === "unsupported" && valid)) {
    expect(thrown).toBeUndefined();
    if (expected.legend) expect(legend).toEqual(expected.legend);
    return;
  }
  expect(thrown, "refused").toBeDefined();
  const info = errorInfo(chartError(thrown, "validate"));
  expect({ code: info.code, path: info.path, stage }).toEqual({
    code: refused.code,
    path: refused.path,
    stage: refused.stage,
  });
}

describe("spec contracts", () => {
  for (const { name, spec, expect: expected, valid } of read("contracts.json").items)
    it(`${name}: ${expected.refused ? `refused (${expected.refused.code})` : "drawn"}`, () =>
      expectOutcome(spec, [], expected, valid));
});

describe("Python's specs", () => {
  for (const { name, spec, buffers, legend } of read("python.json").items)
    it(`${name}: loads with its buffers and draws`, () =>
      expectOutcome(spec, buffersOf(buffers), { draws: true, ...(legend && { legend }) }));
});

describe("views by channels, groups, and totals", () => {
  it("follow the dashboard's channels, each panel's own left out, groups in first-seen order", () => {
    const { panels, steps } = read("cross-filter.json");
    const [first, ...others] = Object.keys(panels);
    const loaded = { [first!]: loadSpec(panels[first!]) };
    const sales = loaded[first!]!.tables.get("sales")!;
    const store = loaded[first!]!.stores.get("sales")!;
    for (const panel of others)
      loaded[panel] = loadSpec(panels[panel], [], { tables: { sales }, stores: { sales: store } });
    const held = new Set<string>();
    for (const { channels, panels: expected } of steps) {
      setChannels(store, held, channels);
      // Each panel's view's rows (shown), and its groups tables' records.
      const panelsExpected = expected as Record<string, Record<string, Record<string, unknown>[]>>;
      for (const [panel, { shown: rows, ...groups }] of Object.entries(panelsExpected)) {
        expect(shown(loaded[panel]!, "shown"), `${panel}'s view`).toEqual(rows);
        for (const [table, want] of Object.entries(groups)) {
          const fields = want[0] ? Object.keys(want[0]) : [];
          expect(records(loaded[panel]!.tables.get(table)!, fields), `${panel}'s ${table}`).toEqual(
            want,
          );
        }
      }
    }
  });

  const [views, lineage] = read("additions.json").items;

  it("follow channels made after they loaded: every channel, those listed, all but those excluded", () => {
    const loaded = loadSpec(views.spec);
    const store = loaded.stores.get("team")!;
    const held = new Set<string>();
    for (const { channels, views: rows, byRegion, byService, total } of views.steps) {
      setChannels(store, held, channels);
      for (const [view, want] of Object.entries(rows))
        expect(shown(loaded, view), view).toEqual(want);
      const fields = (want: object[], base: string[]) => (want[0] ? Object.keys(want[0]) : base);
      expect(records(loaded.tables.get("byRegion")!, fields(byRegion, []))).toEqual(byRegion);
      expect(records(loaded.tables.get("byService")!, fields(byService, []))).toEqual(byService);
      expect(records(loaded.tables.get("total")!, fields(total, []))).toEqual(total);
    }
    drawn(loaded.config);
  });

  it("draw lineage near the default budget, the selection holding its rows, telling of the budget at most once", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const loaded = loadSpec(lineage.spec);
      const sales = loaded.tables.get("sales")!;
      const selection = loaded.stores.get("sales")!.get("c");
      expect(selection?.kind).toBe("predicate");
      const holds = compileExpression((selection as { expression: Expression }).expression, sales);
      const rows = Array.from({ length: sales.length }, (_, row) => row).filter((row) =>
        holds.at(row),
      );
      expect(rows).toEqual(lineage.selected);
      // How marks of the groups show the selection is look; past its budget, a
      // release may stop highlighting through lineage, saying so once.
      const exported = () => {
        logged.mockClear();
        const svg = specToSVG(lineage.spec, [], { idPrefix: "l" });
        const told = logged.mock.calls.map(([error]) => error);
        expect(told.length, "budget errors of one chart").toBeLessThanOrEqual(1);
        for (const error of told)
          expect(error).toMatchObject({ code: "unsupported", path: "rowSelection.budget" });
        return { svg, told: told.length };
      };
      // Drawn again, alike, telling of its budget as the first did.
      expect(exported()).toEqual(exported());
    } finally {
      logged.mockRestore();
    }
  });
});

describe("omitted options", () => {
  // A local time zone neither UTC nor any case's other, so that "local" draws as itself alone.
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "America/New_York";
  });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const svg = (spec: ChartSpec) => specToSVG(spec, [], { idPrefix: "d" });
  for (const { name, option, omitted, given, other } of read("defaults.json").items)
    it(`${name}: ${option} left out draws as its default`, () => {
      expect(svg(omitted)).toBe(svg(given));
      expect(svg(omitted)).not.toBe(svg(other));
    });
});

describe("column forms", () => {
  for (const { name, spec, buffers, values, shapes } of read("columns.json").items)
    it(`${name}: reads its values from its buffers`, () => {
      const loaded = loadSpec(spec, buffersOf(buffers));
      const [table] = [...loaded.tables.values()];
      for (const [field, want] of Object.entries(values as Record<string, unknown[]>))
        expect(
          Array.from({ length: table!.length }, (_, row) => {
            const value = table!.value(field, row);
            return typeof value === "number" && Number.isNaN(value) ? null : value;
          }),
          field,
        ).toEqual(want);
      if (shapes) {
        const { set } = table!.geometries("shape");
        for (const [part, want] of Object.entries(shapes as Record<string, number[]>))
          expect(Array.from(set[part as keyof typeof set] as ArrayLike<number>), part).toEqual(
            want,
          );
      }
      drawn(loaded.config);
    });
});

describe("payloads", () => {
  for (const { name, file, spec, buffers } of read("payloads.json").items)
    it(`${name}'s decodes to its spec and buffers, and draws`, async () => {
      const bytes = Uint8Array.from(readFileSync(join(CORPUS, file)));
      const { header, buffers: decoded } = decodePayload(bytes);
      expect([header.protocol, header.kind]).toEqual([1, "chart"]);
      expect(header.spec).toEqual(spec);
      expect(decoded.map(base64)).toEqual(buffers);
      drawn((await loadPayloadSpec(bytes)).config);
    });
});

describe("page fragments (experimental at 0.1, frozen for reference)", () => {
  it("hold the payload's envelope as JSON, which loads and draws", () => {
    const html = readFileSync(join(CORPUS, "fragment.html"), "utf8");
    const text = /<template data-herceg-payload>([\s\S]*)<\/template>/.exec(html)![1]!;
    const json = text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
    const { spec, buffers } = readInline(json);
    const expected = read("payloads.json").items.find(
      ({ name }: { name: string }) => name === "python",
    );
    expect(spec).toEqual(expected.spec);
    expect(buffers.map(base64)).toEqual(expected.buffers);
    drawn(loadSpec(spec, buffers).config);
  });
});
