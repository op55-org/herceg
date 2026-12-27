// Links from a node to itself, drawn as loops.
import { describe, expect, it } from "vitest";
import { type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { type GraphOptions, graph } from "../../src/marks/graph.ts";
import type { ChartModel, ItemInspection } from "../../src/model/model.ts";
import type { PathShape, ShapesGeometry } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";

const build = building(600, 400);
const calls = (loops = true) => {
  const rows = [
    ["a", "b", 3],
    ["b", "c", 5],
    ["a", "a", 4],
    ["a", "a", 2],
    ["c", "c", 1],
    ["d", "b", 2],
  ].filter(([from, to]) => loops || from !== to) as [string, string, number][];
  return table({
    from: rows.map(([from]) => from),
    to: rows.map(([, to]) => to),
    n: rows.map(([, , n]) => n),
  });
};
type Links = ReturnType<typeof calls>;
type Options = Partial<Pick<GraphOptions<never>, "directed" | "layout" | "labels">>;
const network = (links: Links, options: Options = {}) =>
  graph(links, { source: "from", target: "to", value: "n", ...options });
const item = (model: ChartModel, ...key: string[]) =>
  (model.inspectItem(JSON.stringify([0, ...key])) as ItemInspection).points[0]!;
const picked = (model: ChartModel, x: number, y: number) =>
  (model.inspect(x, y) as ItemInspection | undefined)?.key;

describe("a link from a node to itself", () => {
  it("is one link, summing its rows, which its node counts", () => {
    const links = calls();
    const { model } = build({ marks: [network(links, { directed: true })] });
    const loop = item(model, "a", "a");
    expect([loop.label, loop.text]).toEqual(["a → a", "6"]);
    expect(item(model, "a").text).toBe("2 links, n 6 in, 9 out");
    const { rowsOf } = model.items!.result()!;
    expect(rowsOf!('[0,"a","a"]', links as unknown as Table)).toEqual([2, 3]);
    // Without a direction, it brings in nothing apart from what it takes out.
    const undirected = build({ marks: [network(calls())] }).model;
    expect(item(undirected, "a", "a").label).toBe("a — a");
    expect(item(undirected, "a").text).toBe("2 links, n 9");
  });

  it.each<[string, Options]>([
    ["force", {}],
    ["force, directed", { directed: true }],
    ["circular", { layout: "circular" }],
    ["layered", { layout: "layered" }],
  ])("is drawn, and found on its stroke at any zoom: %s", (_name, options) => {
    const { model, scene } = build({ marks: [network(calls(), options)] });
    const loops = (scene.panels[0]!.marks as ShapesGeometry[])
      .filter(({ key }) => key.startsWith("graph-bows"))
      .flatMap(({ shapes }) => shapes as PathShape[]);
    // The heaviest link of 6 as wide as links go, c's of 1 thinner.
    expect(loops.map(({ strokeWidth }) => strokeWidth)).toEqual([1.75, 6]);
    const { x, y } = model.items!.result()!.plane!;
    const around = (range: readonly [number, number], share: number, zoom: number) => {
      const at = range[0] + (range[1] - range[0]) * share;
      const half = (range[1] - range[0]) / zoom / 2;
      return [at - half, at + half] as const;
    };
    const { px, py } = item(model, "a");
    for (const zoom of [1, 6, 0.5]) {
      const view = {
        x: around(
          x.domain,
          zoom === 1 ? 0.5 : (x.invert(px) - x.domain[0]) / (x.domain[1] - x.domain[0]),
          zoom,
        ),
        y: around(
          y.domain,
          zoom === 1 ? 0.5 : (y.invert(py) - y.domain[0]) / (y.domain[1] - y.domain[0]),
          zoom,
        ),
      };
      model.items!.setView(view, undefined);
      model.scene(estimateText);
      const loop = item(model, "a", "a");
      const node = item(model, "a");
      expect(picked(model, loop.px, loop.py), `zoom ${zoom}`).toBe('[0,"a","a"]');
      // So is its arrowhead, out to its sides' edges, off the loop's way.
      const { paints, item: itemOf } = model.items!.result()!;
      const drawn = [...paints!()].find(({ index }) => itemOf(index).key === '[0,"a","a"]')!;
      const curves = [...drawn.d.matchAll(/Q\S+ \S+ ([\d.-]+) ([\d.-]+)/g)].map((end) =>
        end.slice(1).map(Number),
      );
      const [tip, ...sides] = curves.slice(options.directed ? -3 : -1) as [number, number][];
      const [tx, ty] = tip!;
      for (const [wx, wy] of sides)
        for (const off of [-0.4, 0, 0.4]) {
          const at = (off * drawn.width) / Math.hypot(wx - tx, wy - ty);
          const px = wx + (tx - wx) * 0.03 + (wy - ty) * at;
          const py = wy + (ty - wy) * 0.03 - (wx - tx) * at;
          expect(picked(model, px, py), `zoom ${zoom}, ${off}`).toBe('[0,"a","a"]');
        }
      // It keeps its size, at least 14 pixels across, clear of its node.
      const far = Math.hypot(loop.px - node.px, loop.py - node.py);
      expect(far).toBeGreaterThan(20);
      expect(far).toBeLessThan(45);
    }
  });

  it("points away from its node's other links, moving nothing in the layout", () => {
    const direction = (model: ChartModel, name: string) => {
      const [node, loop] = [item(model, name), item(model, name, name)];
      const length = Math.hypot(loop.px - node.px, loop.py - node.py);
      return [(loop.px - node.px) / length, (loop.py - node.py) / length] as const;
    };
    const toward = (model: ChartModel, from: string, to: string) => {
      const [a, b] = [item(model, from), item(model, to)];
      const [dx, dy] = direction(model, from);
      return (dx * (b.px - a.px) + dy * (b.py - a.py)) / Math.hypot(b.px - a.px, b.py - a.py);
    };
    const force = build({ marks: [network(calls())] }).model;
    // a's and c's one neighbor each is b: straight away from it.
    expect(toward(force, "a", "b")).toBeCloseTo(-1, 3);
    expect(toward(force, "c", "b")).toBeCloseTo(-1, 3);
    const circle = build({ marks: [network(calls(), { layout: "circular" })] }).model;
    const { x, y } = circle.items!.result()!.plane!;
    const a = item(circle, "a");
    const [dx, dy] = direction(circle, "a");
    const out = Math.hypot(a.px - x.map(0), a.py - y.map(0));
    expect(dx).toBeCloseTo((a.px - x.map(0)) / out, 3);
    expect(dy).toBeCloseTo((a.py - y.map(0)) / out, 3);
    const layers = build({ marks: [network(calls(), { layout: "layered" })] }).model;
    expect(direction(layers, "a")[0]).toBeCloseTo(-1, 3);
    const alone = build({
      marks: [network(table({ from: ["a"], to: ["a"], n: [1] }) as Links)],
    }).model;
    expect(direction(alone, "a")[1]).toBeCloseTo(-1, 3);

    // The room makes way for loops on screen; in layout units, nodes stay.
    for (const layout of ["force", "circular", "layered"] as const) {
      const [looped, without] = [true, false].map((loops) => {
        const { model } = build({ marks: [network(calls(loops), { layout })] });
        const plane = model.items!.result()!.plane!;
        return ["a", "b", "c", "d"].map((name) => {
          const { px, py } = item(model, name);
          return [plane.x.invert(px), plane.y.invert(py)];
        });
      });
      looped!.flat().forEach((v, i) => {
        expect(v, layout).toBeCloseTo(without!.flat()[i]!, 6);
      });
    }
  });

  it("is drawn among links too many to curve", () => {
    const leaves = Array.from({ length: 20_001 }, (_, i) => `n${i}`);
    const links = table({ from: [...leaves.map(() => "hub"), "hub"], to: [...leaves, "hub"] });
    const { scene } = build({
      marks: [graph(links, { source: "from", target: "to", layout: "layered", labels: false })],
    });
    const drawn = scene.panels[0]!.marks as ShapesGeometry[];
    expect(drawn.filter(({ kind }) => kind === "shapes")).toHaveLength(1);
  });
});
