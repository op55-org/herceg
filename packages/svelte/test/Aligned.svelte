<!-- Two charts of one alignment group; the upper names its series outside its plot. -->
<script lang="ts">
  import type { Chart as HercegChart, Table } from "herceg";
  import { alignGroup } from "herceg/layout";
  import { Chart, Line } from "../src/index.js";

  let {
    data,
    both = true,
    upper = $bindable(null),
    lower = $bindable(null),
  }: {
    data: Table<{ t: "number"; gate: "number"; hall: "number" }>;
    both?: boolean;
    upper?: HercegChart | null;
    lower?: HercegChart | null;
  } = $props();
  const labels = { at: "last", place: { outside: true, room: 64 } } as const;
</script>

{#if both}
  <Chart bind:chart={upper} align={alignGroup("svelte-ops")} height={200}>
    <Line {data} x="t" y={["gate", "hall"]} {labels} />
  </Chart>
{/if}
<Chart bind:chart={lower} align={alignGroup("svelte-ops")} height={200}>
  <Line {data} x="t" y="gate" />
</Chart>
