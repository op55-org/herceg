// Compile-time tests of the grid components in TSX (`jsxImportSource:
// "vue"`), run by `npm run typecheck`: JSX checks a component as templates
// do, so the schema is inferred from `model`, and `cells` follows it.
import {
  count,
  type DataSelection,
  groupRows,
  lineage,
  rowView,
  selectionStore,
  table,
} from "herceg";
import { createGridModel } from "herceg/grid";
import { Grid } from "../src/grid.ts";

const requests = table({ latency: new Float64Array(3), host: ["a", "b", "c"] });
const model = createGridModel({
  data: rowView(requests),
  columns: [{ field: "host" }, { field: "latency" }, { id: "open", title: "" }],
});

export const Requests = () => (
  <Grid
    model={model}
    ariaLabel="Requests"
    cells={{
      open: {
        fields: ["host", "latency"],
        interaction: "control",
        render: (cell) => {
          const latency: number | null = cell.read("latency");
          // @ts-expect-error read gives a field's own kind
          const wrong: string | null = cell.read("latency");
          return <button type="button">{`${latency} ${wrong}`}</button>;
        },
      },
    }}
    onSortRequest={({ sort }) => {
      model.setSort(sort);
      // @ts-expect-error proposals are immutable ordered key lists
      sort.push({ field: "latency" });
      // @ts-expect-error leaf fields are inferred from the model
      const absent: "missing" = sort[0]!.field;
      return absent;
    }}
    onRowClick={({ ref }) => ref.id}
    onSelect={({ selection }) => {
      // A local grid's selection is of its table's rows, read-only.
      if (selection?.kind === "rows") selection.rows.copy().add(0);
      // @ts-expect-error a reported selection's rows are read-only: change a copy
      if (selection?.kind === "rows") selection.rows.add(0);
    }}
  />
);

// Through lineage: a grid of groups of requests reports selections of requests.
type Requests = { latency: "number"; host: "category" };
const hosts = createGridModel({
  data: rowView(groupRows(rowView(requests), { by: ["host"], ops: { n: count() } }).table),
  columns: [{ field: "host" }, { field: "n" }],
  selectionStore: selectionStore(requests),
  channel: "focus",
  lineage,
});
export const Hosts = () => (
  <Grid
    model={hosts}
    ariaLabel="Hosts"
    onSelect={({ selection }) => {
      const rows: DataSelection<Requests> | null = selection;
      return rows;
    }}
  />
);

export const WrongField = () => (
  <Grid
    model={model}
    ariaLabel="Requests"
    cells={{
      // @ts-expect-error a field the grid's table lacks
      open: { fields: ["hots"], render: () => null },
    }}
  />
);

// @ts-expect-error grids need an accessible name
export const Unnamed = () => <Grid model={model} />;
