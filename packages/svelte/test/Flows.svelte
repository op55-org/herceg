<!-- A Sankey diagram whose item selection its parent binds. -->
<script lang="ts">
  import type { ChartOptions, ChartSelection, Chart as HercegChart, Table } from "herceg";
  import { Chart, Sankey } from "../src/index.js";

  let {
    flows,
    fields,
    chart = $bindable(null),
    selection = $bindable(null),
  }: {
    flows: Table<{ from: "category"; to: "category"; count: "number" }>;
    fields: ChartOptions["fields"];
    chart?: HercegChart | null;
    selection?: ChartSelection | null;
  } = $props();
</script>

<Chart bind:chart bind:selection {fields} interaction={{ select: "items" }}>
  <Sankey data={flows} id="flows" source="from" target="to" value="count" />
</Chart>
