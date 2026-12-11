import { afterEach, describe, expect, it, vi } from "vitest";
import { sum } from "../../src/data/aggregations.ts";
import { contributorsOf } from "../../src/data/contributor-records.ts";
import { relationTo } from "../../src/data/contributors.ts";
import { col } from "../../src/data/expr.ts";
import { groupRows } from "../../src/data/groups.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectWhere } from "../../src/data/selection.ts";
import { type Table, table } from "../../src/data/table.ts";
import { SvgLayer } from "../../src/dom/svg-layer.ts";
import { bar } from "../../src/marks/bar.ts";
import { lineage } from "../../src/model/lineage-kit.ts";
import { ChartModel } from "../../src/model/model.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { renderToSnapshot } from "../../src/render/snapshot.ts";

afterEach(() => vi.restoreAllMocks());

describe("renderToSnapshot", () => {
  it.each(["success", "scene failure", "markup failure"])(
    "releases what bound highlighting holds after %s",
    (result) => {
      const source = table(
        { region: ["a", "b", "a", "b"], v: [1, 2, 3, 4] },
        { name: "sales", maxRows: 4 },
      ) as unknown as Table;
      const store = selectionStore(source);
      store.set("c", selectWhere(col("v").le(2)));
      const groups = groupRows(rowView(source), { by: ["region"], ops: { s: sum("v") } });
      const target = groups.table as unknown as Table;
      const record = contributorsOf(target)!;
      const relation = relationTo(target, source)!;
      const options = {
        marks: [bar(target, { x: "region", y: "s" })],
        rowSelection: rowSelection({ store, channel: "c", lineage }),
      };
      const failure = new Error(result);
      const held = () => {
        expect(record.kind === "links" && record.log).not.toBe(null);
        expect(relation.byteLength).toBeGreaterThan(0);
      };
      if (result === "scene failure") {
        const scene = ChartModel.prototype.scene;
        vi.spyOn(ChartModel.prototype, "scene").mockImplementationOnce(function (
          this: ChartModel,
          ...args
        ) {
          scene.apply(this, args);
          held();
          throw failure;
        });
      } else {
        const render = SvgLayer.prototype.render;
        vi.spyOn(SvgLayer.prototype, "render").mockImplementationOnce(function (
          this: SvgLayer,
          ...args
        ) {
          held();
          if (result === "markup failure") throw failure;
          return render.apply(this, args);
        });
      }
      const snapshot = () =>
        renderToSnapshot(options, { width: 300, height: 200, idPrefix: "sales" });
      if (result === "success") expect(snapshot().html).toContain("2 of 4 rows of sales selected");
      else expect(snapshot).toThrow(failure);
      expect(record.kind === "links" && record.log).toBe(null);
      expect(relation.byteLength).toBe(0);
    },
  );
});
