// Compile-time tests of <Grid>: checked by `npm run typecheck`, never executed.
import {
  count,
  type DataSelection,
  groupRows,
  lineage,
  rowTotals,
  rowView,
  selectionStore,
  table,
} from "herceg";
import { createGridModel, type Grid as HercegGrid } from "herceg/grid";
import { createPivotGridModel, type PivotGrid as PivotGridHandle } from "herceg/grid/pivot";
import {
  createRemoteGridModel,
  type GridSource,
  type RemoteGrid as RemoteGridHandle,
} from "herceg/grid/remote";
import { pivotRows } from "herceg/pivot";
import { useMemo, useRef } from "react";
import { PivotGrid } from "../src/grid/pivot.tsx";
import { RemoteGrid } from "../src/grid/remote.tsx";
import { Grid } from "../src/grid.tsx";

const requests = table({ latency: new Float64Array(3), host: ["a", "b", "c"] });
type Requests = { latency: "number"; host: "category" };

export function Requests() {
  const model = useMemo(
    () =>
      createGridModel({
        data: rowView(requests),
        columns: [{ field: "host" }, { field: "latency" }],
      }),
    [],
  );
  const ref = useRef<HercegGrid<Requests> | null>(null);
  return (
    <Grid
      model={model}
      ariaLabel="Requests"
      ariaDescription="Latest results"
      theme="dark"
      headerHeight={36}
      ref={ref}
      onSortRequest={({ sort }) => {
        model.setSort(sort);
        // @ts-expect-error proposals are immutable ordered key lists
        sort.push({ field: "latency" });
        // @ts-expect-error leaf fields are inferred from the model
        const absent: "missing" = sort[0]!.field;
        return absent;
      }}
      onSelect={({ selection, cause }) => {
        // A local grid's selection is of its table's rows, read-only.
        if (selection?.kind === "rows") selection.rows.copy().add(0);
        // @ts-expect-error a reported selection's rows are read-only: change a copy
        if (selection?.kind === "rows") selection.rows.add(0);
        // @ts-expect-error a grid's selection has no state options
        return cause === "options";
      }}
    />
  );
}

export function Unnamed() {
  const model = useMemo(() => createGridModel({ data: rowView(requests), columns: [] }), []);
  // @ts-expect-error grids need an accessible name
  return <Grid model={model} />;
}

export function Copy() {
  const model = useMemo(() => createGridModel({ data: rowView(requests), columns: [] }), []);
  return (
    <>
      <Grid model={model} ariaLabel="Requests" copy={{ maxCells: 1000, escapeFormulas: false }} />
      <Grid model={model} ariaLabel="Requests" copy={false} />
      {/* @ts-expect-error copy is false or its limits */}
      <Grid model={model} ariaLabel="Requests" copy={true} />
    </>
  );
}

export function Cells() {
  const model = useMemo(
    () =>
      createGridModel({
        data: rowView(requests),
        columns: [{ field: "host" }, { field: "latency" }, { id: "open", title: "" }],
      }),
    [],
  );
  const ref = useRef<HercegGrid<Requests> | null>(null);
  return (
    <Grid
      model={model}
      ariaLabel="Requests"
      ref={ref}
      cells={{
        host: (cell) => cell.text,
        latency: (cell) => {
          // Read as the row holds it: null where missing.
          const value: number | string | null | undefined = cell.value;
          return <span>{value}</span>;
        },
        open: {
          fields: ["host", "latency"],
          interaction: "control",
          render: (cell) => {
            const host: string | null = cell.read("host");
            const latency: number | null = cell.read("latency");
            // @ts-expect-error read gives a field's own kind
            const wrong: string = cell.read("latency");
            // @ts-expect-error a field the grid's table lacks
            cell.read("hots");
            return <button type="button">{`${host} ${latency} ${wrong}`}</button>;
          },
        },
      }}
    />
  );
}

export function WrongCells() {
  const model = useMemo(
    () => createGridModel({ data: rowView(requests), columns: [{ field: "host" }] }),
    [],
  );
  return (
    <Grid
      model={model}
      ariaLabel="Requests"
      cells={{
        host: {
          // @ts-expect-error a field the grid's table lacks
          fields: ["hots"],
          render: () => null,
        },
        latency: {
          // @ts-expect-error the three ways a cell takes the keyboard
          interaction: "button",
          render: () => null,
        },
      }}
    />
  );
}

// Through lineage: a grid of groups of requests reports selections of requests.
const focus = selectionStore(requests);
export function Hosts() {
  const model = useMemo(
    () =>
      createGridModel({
        data: rowView(groupRows(rowView(requests), { by: ["host"], ops: { n: count() } }).table),
        columns: [{ field: "host" }, { field: "n" }],
        selectionStore: focus,
        channel: "focus",
        lineage,
      }),
    [],
  );
  return (
    <Grid
      model={model}
      ariaLabel="Hosts"
      onSelect={({ selection }) => {
        const rows: DataSelection<Requests> | null = selection;
        return rows;
      }}
    />
  );
}

export function WrongRef() {
  const model = useMemo(
    () => createGridModel({ data: rowView(requests), columns: [{ field: "host" }] }),
    [],
  );
  const ref = useRef<HercegGrid<{ other: "number" }> | null>(null);
  // @ts-expect-error the ref's grid is of the model's schema
  return <Grid model={model} ariaLabel="Requests" ref={ref} />;
}

export function Remote({ source }: { source: GridSource<Requests> }) {
  const model = useMemo(
    () => createRemoteGridModel({ source, columns: [{ field: "host" }] }),
    [source],
  );
  const ref = useRef<RemoteGridHandle<Requests> | null>(null);
  return (
    <RemoteGrid
      ariaDescription="Latest results"
      model={model}
      ariaLabel="Requests"
      ref={ref}
      // A remote grid's selection is of keys or a condition.
      onSelect={({ selection }) => selection?.kind === "keys" && selection.keys.length}
      cells={{ host: { fields: ["latency"], render: (cell) => cell.read("latency") } }}
    />
  );
}

export function Pivot() {
  const model = useMemo(
    () =>
      createPivotGridModel({
        data: pivotRows(rowView(requests), { rows: "host", pivot: "host", ops: { n: count() } }),
      }),
    [],
  );
  const ref = useRef<PivotGridHandle<Requests> | null>(null);
  return (
    <>
      <PivotGrid
        ariaDescription="Latest results"
        model={model}
        ariaLabel="Requests by host"
        ref={ref}
      />
      {/* @ts-expect-error pivot grids take no React cells */}
      <PivotGrid model={model} ariaLabel="Requests by host" cells={{}} />
    </>
  );
}

// Totals rows and headings are the model's: <Grid> draws what the model holds.
export function Totals() {
  const view = useMemo(() => rowView(requests), []);
  const totals = useMemo(() => rowTotals(view, { ops: { n: count() } }), [view]);
  const model = useMemo(
    () =>
      createGridModel({
        data: view,
        totals,
        columns: [
          { field: "host", heading: "Who" },
          { field: "latency", heading: ["Speed", { id: "p", title: "Latency" }], aggregate: "n" },
        ],
      }),
    [view, totals],
  );
  return <Grid model={model} ariaLabel="Requests" />;
}

export function WrongTotal() {
  const view = useMemo(() => rowView(requests), []);
  const totals = useMemo(() => rowTotals(view, { ops: { n: count() } }), [view]);
  const model = useMemo(
    () =>
      createGridModel({
        data: view,
        totals,
        // @ts-expect-error the totals have no "p95"
        columns: [{ field: "latency", aggregate: "p95" }],
      }),
    [view, totals],
  );
  return <Grid model={model} ariaLabel="Requests" />;
}
