<!-- Two bar marks sharing number positions, the second on the right axis. -->
<script lang="ts">
  import type { Chart as HercegChart, Table } from "herceg";
  import { Bar, Chart } from "../src/index.js";

  let {
    data,
    chart = $bindable(null),
  }: {
    data: Table<{ t: "number"; a: "number"; b: "number" }>;
    chart?: HercegChart | null;
  } = $props();
</script>

<Chart bind:chart renderer="svg">
  <Bar {data} x="t" y="a" dodge />
  <Bar {data} x="t" y="b" axis="right" dodge={{ group: "b" }} />
</Chart>
