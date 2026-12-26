// `interaction.clickable`: the items a click listener acts on, as the spec
// validator checks the portable forms and charts compile them against
// their marks. Which items match is proved live (click-cursor.test.ts).

import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { compileExpression } from "../../src/data/expression.ts";
import { table } from "../../src/data/table.ts";
import type { ItemTarget } from "../../src/dom/events.ts";
import { validateSpec } from "../../src/from-spec.ts";
import { graph } from "../../src/marks/graph.ts";
import { isPair, seriesKey } from "../../src/marks/mark.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { type ClickableKit, clickableOf, readsRows } from "../../src/model/clickable.ts";
import type { InteractionConfig } from "../../src/model/model.ts";
import { ChartError } from "../../src/spec/errors.ts";

/** What a chart lends its controller for compiling rules (KIT). */
const kit: ClickableKit = { ChartError, seriesKey, isPair };

const data = { orders: { columns: { t: [0, 1], v: [3, 4], open: [1, 0] } } };
const people = { columns: { name: ["ann", "bob"], team: ["x", "y"] } };
const talks = { columns: { from: ["ann"], to: ["bob"] } };

/** Validates a spec of points ("orders"), a rule of no data ("limit"), and a network ("net"). */
const validated =
  (clickable: unknown, net: object = {}) =>
  () =>
    validateSpec({
      data: { ...data, people, talks },
      marks: [
        { type: "point", data: "orders", x: "t", y: "v", id: "orders" },
        { type: "rule", y: 2, id: "limit" },
        { type: "graph", data: "talks", source: "from", target: "to", id: "net", ...net },
      ],
      interaction: { clickable },
    });

/** The error a thunk throws. */
function thrown(make: () => unknown): ChartError {
  try {
    make();
  } catch (error) {
    return error as ChartError;
  }
  throw new Error("nothing thrown");
}

describe("interaction.clickable in the spec", () => {
  it("takes true, false, and rules of a mark, an item, a series, a row, and a network's table", () => {
    for (const clickable of [
      true,
      false,
      [],
      [{ mark: "orders" }],
      [{ mark: "orders", item: ["a", 1, null, [0, 10], { missing: "from" }] }],
      [
        { mark: "orders", series: null },
        { mark: "orders", series: { field: "v", value: "x" } },
      ],
      [{ mark: "orders", series: "v", where: ["==", ["field", "open"], 1] }],
      [{ mark: "net", table: "links", where: ["==", ["field", "from"], "ann"] }],
    ])
      expect(validated(clickable), JSON.stringify(clickable)).not.toThrow();
    expect(
      validated([{ mark: "net", table: "nodes", where: ["==", ["field", "team"], "x"] }], {
        nodes: "people",
        node: "name",
      }),
    ).not.toThrow();
  });

  it("refuses forms it does not take, at their paths", () => {
    expect(validated("yes")).toThrow(
      'interaction.clickable: expected true, false, or a list of rules { mark, item, series, where }; received "yes"',
    );
    expect(validated([{ item: ["a"] }])).toThrow("interaction.clickable[0].mark: required");
    expect(validated([{ mark: "orders", item: "a" }])).toThrow(
      "interaction.clickable[0].item: expected the parts of the item's name after its mark's",
    );
    expect(validated([{ mark: "orders", item: [{ missing: 1 }] }])).toThrow(
      "interaction.clickable[0].item[0].missing: expected a string",
    );
    expect(validated([{ mark: "orders", series: 3 }])).toThrow(
      "interaction.clickable[0].series: expected a string, null, or a pair { field, value }; received 3",
    );
    expect(validated([{ mark: "orders", where: { open: 1 } }])).toThrow(
      "interaction.clickable[0].where: expected an expression",
    );
    expect(validated([{ mark: "orders", whre: ["field", "open"] }])).toThrow(
      'interaction.clickable[0].whre: not a property of herceg\'s spec format; did you mean "where"?',
    );
  });

  it("refuses a mark of no such id, and tables only a network's rules read", () => {
    const unknown = thrown(validated([{ mark: "nope" }]));
    expect(unknown.message).toBe(
      'interaction.clickable[0].mark: no mark has id "nope"; give the id of one of the marks',
    );
    expect(unknown).toMatchObject({
      code: "unknown-reference",
      path: "interaction.clickable[0].mark",
    });
    expect(validated([{ mark: "orders", table: "links", where: true }])).toThrow(
      "interaction.clickable[0].table: only a network's rules say which table where reads; drop table",
    );
    expect(validated([{ mark: "net", where: ["==", ["field", "from"], "ann"] }])).toThrow(
      'interaction.clickable[0].table: a network\'s where reads its nodes or its links; give table "nodes" or "links"',
    );
    expect(validated([{ mark: "net", table: "links" }])).toThrow(
      "interaction.clickable[0].table: says what where reads; give where, or drop table",
    );
    expect(validated([{ mark: "net", table: "nodes", where: true }])).toThrow(
      'interaction.clickable[0].table: the network has no nodes table; give the mark nodes, or read "links"',
    );
  });
});

describe("interaction.clickable in code", () => {
  const orders = () =>
    table({ t: [0, 1, 2], v: [3, 4, 5], open: [1, 0, 1], region: category(["N", "S", "N"]) });
  const marks = (data = orders()) => [
    point(data, { x: "t", y: "v", id: "orders", series: "region" }),
    rule({ y: 2, id: "limit" }),
  ];
  const compiled = (clickable: InteractionConfig["clickable"], data = orders()) =>
    clickableOf(clickable, marks(data), kit, compileExpression);
  /** An item of `markId` as picked: its key, series, and the row it is of (none for an aggregate). */
  const target = (markId: string, item: string, series?: string): ItemTarget => ({
    kind: "item",
    mark: markId === "orders" ? 0 : 1,
    markId,
    item,
    series,
    row: undefined,
    panel: "",
    box: { x: 0, y: 0, width: 0, height: 0 },
  });

  it("matches a rule's mark, item, series, and row together, and any rule", () => {
    const data = orders();
    const matches = compiled(
      [
        { mark: "orders", series: "N", where: col("open").eq(1) },
        { mark: "limit", item: [0] },
      ],
      data,
    )!;
    const row = (position: number) => (of: unknown) => (of === data ? position : undefined);
    const north = target("orders", '["orders","x"]', '["orders","N"]');
    expect(matches(north, row(0))).toBe(true);
    expect(matches(north, row(1))).toBe(false);
    // An item of no one row fails a row's condition.
    expect(matches(north, () => undefined)).toBe(false);
    expect(matches(target("orders", '["orders","x"]', '["orders","S"]'), row(0))).toBe(false);
    expect(matches(target("limit", '["limit",0]'), () => undefined)).toBe(true);
    expect(matches(target("limit", '["limit",1]'), () => undefined)).toBe(false);
    // The row read as it is now: the condition is compiled again as the table changes.
    data.replace(1, { open: [1] });
    expect(matches(north, row(1))).toBe(true);
  });

  it("reads rows once the expression compiler is given: until then no row holds a where", () => {
    const data = orders();
    const rules: InteractionConfig["clickable"] = [
      { mark: "orders", where: col("open").eq(1) },
      { mark: "limit" },
    ];
    expect(readsRows(rules)).toBe(true);
    expect(readsRows([{ mark: "limit" }])).toBe(false);
    expect(readsRows(true)).toBe(false);
    const waiting = clickableOf(rules, marks(data), kit)!;
    const row = (of: unknown) => (of === data ? 0 : undefined);
    expect(waiting(target("orders", '["orders",0]'), row)).toBe(false);
    expect(waiting(target("limit", '["limit",0]'), () => undefined)).toBe(true);
    expect(compiled(rules, data)!(target("orders", '["orders",0]'), row)).toBe(true);
    // Fields are checked once it is given; the rest at once.
    expect(
      clickableOf([{ mark: "orders", where: col("shut").eq(1) }], marks(data), kit),
    ).toBeDefined();
    expect(() =>
      clickableOf([{ mark: "limit", where: col("open").eq(1) }], marks(data), kit),
    ).toThrow("drop where");
  });

  it("refuses what it cannot declare, naming the rule's path", () => {
    const refused = (clickable: unknown) =>
      thrown(() => compiled(clickable as InteractionConfig["clickable"]));
    expect(refused("yes").message).toBe(
      'interaction.clickable: expected true, false, a list of rules { mark, item, series, where }, or a function; received "yes"',
    );
    expect(refused([3]).message).toBe(
      "interaction.clickable[0]: expected a rule { mark, item, series, where }; received 3",
    );
    expect(refused([{ mark: "nope" }])).toMatchObject({
      code: "unknown-reference",
      path: "interaction.clickable[0].mark",
      message:
        'interaction.clickable[0].mark: no mark has id "nope"; give the id of one of the marks',
    });
    expect(refused([{ mark: "orders", item: [{ missing: "a", also: 1 }] }]).message).toMatch(
      /^interaction\.clickable\[0\]\.item: expected a list of parts, each a name, a number, null/,
    );
    expect(refused([{ mark: "orders", series: 3 }]).message).toBe(
      "interaction.clickable[0].series: expected a string, null, or a pair { field, value }; received 3",
    );
    expect(refused([{ mark: "orders", where: col("shut").eq(1) }])).toMatchObject({
      code: "unknown-field",
      path: "interaction.clickable[0].where",
      message:
        'interaction.clickable[0].where: no field "shut"; the table has "t", "v", "open", "region"',
    });
    expect(refused([{ mark: "orders", where: null }])).toMatchObject({
      path: "interaction.clickable[0].where",
    });
    expect(refused([{ mark: "orders", where: col("open").add(1) }]).message).toBe(
      'interaction.clickable[0].where: gives a number, not a condition; compare it, such as col("open").eq(1)',
    );
    expect(refused([{ mark: "limit", where: col("open").eq(1) }]).message).toBe(
      'interaction.clickable[0].where: mark "limit" draws no table\'s rows; drop where',
    );
    expect(refused([{ mark: "orders", table: "nodes", where: col("open").eq(1) }]).message).toBe(
      "interaction.clickable[0].table: only a network's rules say which table where reads; drop table",
    );
  });

  it("refuses what it cannot declare, naming the rule's path", () => {
    const refused = (clickable: unknown) =>
      thrown(() => compiled(clickable as InteractionConfig["clickable"]));
    expect(refused("yes").message).toBe(
      'interaction.clickable: expected true, false, a list of rules { mark, item, series, where }, or a function; received "yes"',
    );
    expect(refused([3]).message).toBe(
      "interaction.clickable[0]: expected a rule { mark, item, series, where }; received 3",
    );
    expect(refused([{ mark: "orders", where: col("shut").eq(1) }])).toMatchObject({
      code: "unknown-field",
      path: "interaction.clickable[0].where",
      message:
        'interaction.clickable[0].where: no field "shut"; the table has "t", "v", "open", "region"',
    });
    expect(refused([{ mark: "orders", where: null }])).toMatchObject({
      path: "interaction.clickable[0].where",
    });
    expect(refused([{ mark: "orders", where: col("open").add(1) }]).message).toBe(
      'interaction.clickable[0].where: gives a number, not a condition; compare it, such as col("open").eq(1)',
    );
    expect(refused([{ mark: "limit", where: col("open").eq(1) }]).message).toBe(
      'interaction.clickable[0].where: mark "limit" draws no table\'s rows; drop where',
    );
    expect(refused([{ mark: "orders", table: "nodes", where: col("open").eq(1) }]).message).toBe(
      "interaction.clickable[0].table: only a network's rules say which table where reads; drop table",
    );
  });

  it("reads a network's nodes table or its links table, as the rule says", () => {
    const nodes = table({ name: ["ann", "bob"], team: category(["x", "y"]) });
    const links = table({ from: ["ann"], to: ["bob"] });
    const net = [graph(links, { source: "from", target: "to", nodes, node: "name", id: "net" })];
    const matches = clickableOf(
      [{ mark: "net", table: "nodes", where: col("team").eq("x") }],
      net,
      kit,
      compileExpression,
    )!;
    const node = target("net", '["net","ann"]');
    expect(matches(node, (of: unknown) => (of === nodes ? 0 : undefined))).toBe(true);
    expect(matches(node, (of: unknown) => (of === links ? 0 : undefined))).toBe(false);
    // Nodes and links that are rows of one table: a rule declares those its table names.
    const both = table({ name: ["ann", "bob"], from: ["ann", "bob"], to: ["bob", "ann"] });
    const shared = [
      graph(both, { source: "from", target: "to", nodes: both, node: "name", id: "net" }),
    ];
    const rowOfBoth = (of: unknown) => (of === both ? 0 : undefined);
    const link = target("net", '["net","ann","bob"]');
    const named = (rule: "nodes" | "links") =>
      clickableOf(
        [{ mark: "net", table: rule, where: col("name").eq("ann") }],
        shared,
        kit,
        compileExpression,
      )!;
    expect(named("nodes")(node, rowOfBoth)).toBe(true);
    expect(named("nodes")(link, rowOfBoth)).toBe(false);
    expect(named("links")(link, rowOfBoth)).toBe(true);
    expect(named("links")(node, rowOfBoth)).toBe(false);
    expect(() =>
      clickableOf(
        [{ mark: "net", table: "links", where: col("team").eq("x") }],
        net,
        kit,
        compileExpression,
      ),
    ).toThrow('interaction.clickable[0].where: no field "team"; the table has "from", "to"');
    expect(() => clickableOf([{ mark: "net", where: col("from").eq("ann") }], net, kit)).toThrow(
      'interaction.clickable[0].table: a network\'s where reads its nodes or its links; give table "nodes" or "links"',
    );
  });
});
