// Compile-time tests: checked by `npm run typecheck`, never executed.

import { table } from "../../src/data/table.ts";
import type { AnyReadonlyTable, ChartMark, ReadonlyTable, TableMark } from "../../src/index.ts";
import { bar } from "../../src/marks/bar.ts";
import { graph } from "../../src/marks/graph.ts";
import { line } from "../../src/marks/line.ts";
import { rule } from "../../src/marks/rule.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { BarSpec, Frozen } from "../../src/spec/spec.ts";

const teams = table({ team: ["A", "B"], v: [1, 2] });
const bars = bar(teams, { x: "team", y: "v" });

// A mark keeps its table's fields in its type, and reads check them.
const typed: TableMark<Frozen<BarSpec>, { team: "category"; v: "number" }> = bars;
const value: number | null = bars.table.value("v", 0);
const name: string | null = bars.table.value("team", 1);
// @ts-expect-error: the table has no field "w"
bars.table.value("w", 0);
// @ts-expect-error: "team" holds categories, not numbers
bars.table.numbers("team");
// @ts-expect-error: a mark's table is read, never written through it
bars.table.append({ team: ["C"], v: [3] });
// @ts-expect-error: nor replaced
bars.table = teams;

// It goes wherever a mark does: in a chart's marks, as a ChartMark.
const erased: ChartMark = bars;
const marks: readonly ChartMark[] = [bars, line(teams, { x: "team", y: "v" }), rule({ y: 1 })];
// A mark of any table reads any field, checked when read.
const anyTable: AnyReadonlyTable | undefined = erased.table;
const read = anyTable?.value("whatever", 0);
// Every ReadonlyTable is one.
const reads: AnyReadonlyTable = bars.table;
// Constant annotations have no table.
const constant: undefined = rule({ y: 1 }).table as undefined;

// A network's nodes are typed by their table too.
const people = table({ name: ["a", "b"], team: ["x", "y"] });
const links = table({ a: ["a"], b: ["b"] });
const network = graph(links, { source: "a", target: "b", nodes: people, node: "name" });
const nodes: ReadonlyTable<{ name: "category"; team: "category" }> | undefined = network.nodes;
// @ts-expect-error: the nodes have no field "size"
network.nodes?.value("size", 0);

// A helper typed by a mark function's return type takes what it returns,
// reading its table as a mark's of any table.
function accept(mark: ReturnType<typeof bar>): AnyReadonlyTable {
  return mark.table;
}
accept(bars);
accept(bar(table({ team: ["A"], v: [1] }), { x: "team", y: "v" }));
const anyNetwork: ReturnType<typeof graph> = network;
const anyNodes: AnyReadonlyTable | undefined = anyNetwork.nodes;

// Loaded marks narrow by their spec's type, and read their tables as any mark of any table does.
const loaded = loadSpec({
  version: 1,
  data: { t: { columns: { team: ["A"], v: [1] } } },
  marks: [{ type: "bar", data: "t", x: "team", y: "v" }],
}).config.marks[0]!;
// `stack` is a bar's: read only once the type says it is one.
const stacked = loaded.spec.type === "bar" ? loaded.spec.stack : undefined;
const loadedValue = loaded.table?.value("v", 0);

void [typed, value, name, marks, read, reads, constant, nodes, anyNodes, stacked, loadedValue];
