<script lang="ts" module>
  // The frameworks guide's snippets, typed by a schema the module script
  // declares: checked by svelte-check, with props, which move snippets out
  // of the component's script.
  import { rowView, type SchemaOf, table } from "herceg";
  import { createGridModel, type GridCellContext, type GridModel } from "herceg/grid";

  const columns = { service: ["api", "db"], latency: [12, 30] };
  const services = table(columns);
  type Services = SchemaOf<typeof columns>;
</script>

<script lang="ts">
  import { Grid } from "../src/grid.ts";

  let { label }: { label: string } = $props();
  const model: GridModel<Services> = createGridModel({
    data: rowView(services),
    columns: [{ field: "service" }, { field: "latency" }],
  });
</script>

{#snippet name(cell: GridCellContext<Services>)}<b>{cell.read("service")}</b>{/snippet}

<Grid {model} ariaLabel={label} cells={{ service: name }} />
