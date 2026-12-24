import { describe, expect, it, vi } from "vitest";
import { count, sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { rowTotals } from "../../src/data/totals.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createGridModel } from "../../src/grid/model.ts";
import { createRemoteGridModel } from "../../src/grid/remote.ts";
import { sumCases } from "../helpers/sums.ts";

describe("grid sums", () => {
  it.each(sumCases)(
    "$name in local and remote totals, text and CSV",
    async ({ values, sum: expected }) => {
      const t = table({
        id: values.map((_, i) => i),
        g: category(values.map(() => "g")),
        v: values,
      });
      const view = rowView(t);
      const totals = rowTotals(view, { ops: { s: sum("v"), n: count() } });
      const memory = memorySource(t, { key: "id" });
      for (const missing of ["—", ""]) {
        const options = {
          columns: [
            { field: "g" },
            { field: "v", aggregate: "s" },
            { field: "v", id: "n", aggregate: "n" },
          ],
          fields: [{ match: "v", missing }],
          locale: "en-US",
        } as const;
        const local = createGridModel({ ...options, data: view, totals });
        const remote = createRemoteGridModel({
          ...options,
          source: {
            schema: memory.schema,
            rows: memory.rows.bind(memory),
            async totals(request, signal) {
              const answer = await memory.totals(request, signal);
              expect((answer.columns.s as Float64Array)[0]).toEqual(expected);
              // A remote answer carries missing totals as NaN, independently of its producer.
              return { ...answer, columns: { ...answer.columns, s: Float64Array.of(expected) } };
            },
          },
          totals: [
            { op: "sum", field: "v", as: "s" },
            { op: "count", as: "n" },
          ],
        });
        for (const model of [local, remote]) {
          model.setViewport(600, 300);
          await vi.waitFor(() => expect(model.totalsRow!.state).toBe("loaded"));
          const missingSum = Number.isNaN(expected);
          const text = missingSum ? missing : String(expected);
          expect(model.totalsRow!.textAt(1)).toBe(text);
          expect(model.totalsRow!.cellAt(1)).toMatchObject({
            state: missingSum ? "missing" : "value",
            value: missingSum ? null : expected,
          });
          expect(model.totalsRow!.textAt(2)).toBe(String(values.length));
          for (const raw of [false, true]) {
            const csv = await (
              await exportGrid(model, { headers: false, values: raw ? "raw" : "text" })
            ).text();
            expect(csv.split("\r\n").at(-2)).toBe(
              `Total,${raw && missingSum ? "" : text},${values.length}`,
            );
          }
          model.dispose();
        }
      }
      memory.dispose();
      totals.dispose();
      view.dispose();
    },
  );
});
