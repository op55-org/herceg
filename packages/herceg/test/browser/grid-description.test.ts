import { describe, expect, it } from "vitest";
import { count } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { createGrid } from "../../src/dom/grid.ts";
import { createPivotGrid } from "../../src/dom/grid-pivot.ts";
import { createRemoteGrid } from "../../src/dom/grid-remote.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createGridModel } from "../../src/grid/model.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";
import { createRemoteGridModel } from "../../src/grid/remote.ts";

const data = () => table({ team: category(["A"]), status: category(["OK"]), n: [1] });
const options = { ariaLabel: "Results", ariaDescription: "Showing <100> results." };

const factories = {
  local: (host: HTMLElement) =>
    createGrid(host, {
      ...options,
      model: createGridModel({ data: rowView(data()), columns: [{ field: "team" }] }),
    }),
  pivot: (host: HTMLElement) =>
    createPivotGrid(host, {
      ...options,
      model: createPivotGridModel({
        data: pivotRows(rowView(data()), {
          rows: "team",
          pivot: "status",
          ops: { n: count() },
        }),
      }),
    }),
  remote: (host: HTMLElement) =>
    createRemoteGrid(host, {
      ...options,
      model: createRemoteGridModel({ source: memorySource(data()), columns: [{ field: "team" }] }),
    }),
};

describe("grid descriptions", () => {
  for (const [kind, create] of Object.entries(factories)) {
    it(`${kind}: describes, updates, removes, and destroys text with unique ids`, () => {
      const host = document.createElement("div");
      document.body.append(host);
      const first = create(host);
      const second = create(host);
      try {
        const role = first.root.querySelector("[role=grid]")!;
        const ids = () => role.getAttribute("aria-describedby")!.split(" ");
        const [id, keys] = ids();
        const text = document.getElementById(id!)!;
        expect(first.root.contains(text)).toBe(true);
        expect(text.textContent).toBe(options.ariaDescription);
        expect(text.children).toHaveLength(0);
        expect(text.hidden).toBe(false);
        expect(getComputedStyle(text).position).toBe("absolute");
        expect(text.getBoundingClientRect().width).toBe(1);
        expect(
          second.root.querySelector("[role=grid]")!.getAttribute("aria-describedby")!.split(" "),
        ).not.toContain(id);
        expect(document.getElementById(keys!)!.textContent).toContain("Arrow");
        const help = document.getElementById(keys!)!;
        first.update({ theme: "dark", copy: false });
        first.render();
        expect(ids()).toEqual([id, keys]);
        expect(document.getElementById(id!)).toBe(text);
        expect(text.textContent).toBe(options.ariaDescription);
        expect(help.textContent).not.toContain("Control C copies");
        first.update({ ariaDescription: "All results." });
        expect(document.getElementById(id!)!.textContent).toBe("All results.");
        first.update({ ariaDescription: undefined });
        expect(document.getElementById(id!)).toBeNull();
        expect(ids()).toEqual([keys]);
        first.update({ ariaDescription: "Again." });
        first.update({ ariaDescription: "" });
        expect(ids()).toEqual([keys]);
        expect(document.getElementById(id!)).toBeNull();
        first.update({ ariaDescription: "Last." });
        first.destroy();
        expect(document.getElementById(id!)).toBeNull();
        expect(document.getElementById(keys!)).toBeNull();
        expect(first.root.isConnected).toBe(false);
      } finally {
        first.destroy();
        second.destroy();
        if ("dispose" in first.model) first.model.dispose();
        if ("dispose" in second.model) second.model.dispose();
        host.remove();
      }
    });
  }
});
