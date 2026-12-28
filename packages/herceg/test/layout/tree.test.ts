// Where trees drawn as branches put their nodes: the levels, each node's
// row, and the rows about it that are its own.

import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { hierarchy, subtreeValues } from "../../src/data/hierarchy.ts";
import { table } from "../../src/data/table.ts";
import { layoutTree } from "../../src/layout/tree.ts";

describe("layoutTree", () => {
  // Nodes by name, each under the one after "<", with a value of its own.
  // Then, per level from the root's, "name row/room" of each node.
  const cases: [name: string, nodes: string[], levels: number, expected: string[]][] = [
    ["one leaf", ["a 1"], 9, ["0.5/1", "a 0.5/1"]],
    // The parent of three is midway between the first and the last, whatever is between.
    [
      "leaves at several depths",
      ["a 0", "b 3<a", "c 0<a", "d 2<c", "e 1<c", "f 1<a"],
      9,
      ["2/4", "a 2/4", "b 0.5/1 c 2/1.5 f 3.5/1", "d 1.5/1 e 2.5/1"],
    ],
    // c's rows keep clear of a's, a leaf a level before whose name runs past it.
    [
      "a leaf beside a deeper branch",
      ["a 9", "b 0", "c 0<b", "d 2<c", "e 1<c"],
      9,
      ["1.25/2.5", "a 0.5/1 b 2/1.5", "c 2/1.5", "d 1.5/1 e 2.5/1"],
    ],
    // A value of a parent's own takes no row, a zero has one, and a negative draws nothing.
    [
      "values of parents",
      ["a 5", "b 1<a", "c 0<a", "d -2<a"],
      9,
      ["1/2", "a 1/2", "b 0.5/1 c 1.5/1"],
    ],
    // Nodes at the last level take a row each, whatever is under them.
    ["a limit of levels", ["a 1", "b 1<a", "c 1<a", "d 1"], 1, ["1/2", "a 0.5/1 d 1.5/1"]],
    ["nothing with a value", ["a -1"], 9, []],
  ];
  for (const [name, nodes, levels, expected] of cases)
    it(`places ${name}`, () => {
      const parts = nodes.map((node) => /^(\w) (-?\d)(?:<(\w))?$/.exec(node)!);
      const data = table({
        id: parts.map(([, id]) => id!),
        up: category(parts.map(([, , , up]) => up ?? null)),
        v: parts.map(([, , v]) => Number(v)),
      });
      const tree = hierarchy(data, { id: "id", parent: "up" });
      const values = subtreeValues(tree, data.numbers("v"), undefined, undefined, Number.NaN);
      const layout = layoutTree(tree, values, true, levels);
      expect(
        layout.levels.map((level) =>
          level.map((n) => `${tree.names[n]} ${layout.row[n]}/${layout.room[n]}`.trim()).join(" "),
        ),
      ).toEqual(expected);
    });
});
