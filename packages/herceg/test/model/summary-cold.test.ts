// Before the selection followers load (marks/summary-following.ts),
// summaries highlighting a store's selection count it by a pass each
// frame, drawing what they draw once loaded. A first frame (a mount, an
// export) never starts the load; the first frame drawing a changed
// selection does, and frames after it follow the changes.
import { expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { selectionStore, selectWhere } from "../../src/data/selection.ts";
import { type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { histogram } from "../../src/marks/histogram.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { pie } from "../../src/marks/pie.ts";
import { followWork } from "../../src/marks/selection-changes.ts";
import { followersLoaded, selectionFollowers } from "../../src/marks/summary-following.ts";
import { violin } from "../../src/marks/violin.ts";
import { ChartModel } from "../../src/model/model.ts";
import { rowSelection } from "../../src/model/row-selection.ts";

it("count the selection by a pass until the followers load, then follow it", async () => {
  const count = 3_000;
  const source = table({
    x: Float64Array.from({ length: count }, (_, i) => (i * 7919) % 1000),
    u: Float64Array.from({ length: count }, (_, i) => (i * 104729) % 100),
    g: category(Array.from({ length: count }, (_, i) => `g${i % 4}`)),
  }) as unknown as Table;
  const store = selectionStore(source);
  store.set("focus", selectWhere(col("u").lt(20)));
  const selection = rowSelection({ store, channel: "focus" });
  const families = [
    () => histogram(source, { x: "x" }),
    () => boxplot(source, { x: "g", y: "x" }),
    () => violin(source, { x: "g", y: "x" }),
    () => pie(source, { category: "g", value: "x", labels: false }),
  ];
  const chart = (mark: () => ChartMark) => {
    const model = new ChartModel({ marks: [mark()], rowSelection: selection });
    model.setSize(500, 300, 1);
    selection.highlight(model);
    return model;
  };
  const frame = (model: ChartModel) =>
    JSON.stringify(model.scene(estimateText).panels[0]!.marks, (key, value) =>
      key === "draw" ? undefined : ArrayBuffer.isView(value) ? Array.from(value as never) : value,
    );
  // A mark exported, its selection changed, and exported again: each
  // export's first frame, which loads nothing.
  const exported = families.map((make) => make());
  const exports = rowSelection({ store, channel: "focus" });
  const exportOf = (mark: ChartMark) => {
    const model = new ChartModel({ marks: [mark], rowSelection: exports });
    model.setSize(500, 300, 1);
    exports.highlight(model);
    return frame(model);
  };
  for (const mark of exported) exportOf(mark);
  store.set("focus", selectWhere(col("u").lt(19)));
  for (const mark of exported) exportOf(mark);
  store.set("focus", selectWhere(col("u").lt(20)));
  const followed = families.map(chart);
  // First frames of a held selection, as a mount or an export draws them.
  for (const model of followed) frame(model);
  await new Promise((done) => setTimeout(done, 20));
  expect(selectionFollowers()).toBeUndefined();
  /** Brushes to `at`, checking each chart against a new one, which counts by a pass. */
  const brush = (at: number) => {
    store.set("focus", selectWhere(col("u").lt(at)));
    for (const [i, model] of followed.entries())
      expect(frame(model), `chart ${i} at ${at}`).toBe(frame(chart(families[i]!)));
  };
  const [moved, rebuilds] = [followWork.moved, followWork.rebuilds];
  // The first change starts the load; until it arrives, frames count by a pass.
  for (let at = 21; at < 25; at++) brush(at);
  expect(selectionFollowers()).toBeUndefined();
  expect([followWork.moved, followWork.rebuilds]).toEqual([moved, rebuilds]);
  await followersLoaded();
  for (let at = 25; at < 30; at++) brush(at);
  expect(followWork.moved).toBeGreaterThan(moved);
});
