<!-- Marks over rows that may not be here yet. -->
<script lang="ts">
  import type { Chart as HercegChart } from "herceg";
  import { Chart, Line, Rule } from "../src/index.js";

  let {
    data,
    width,
    chart = $bindable(null),
  }: {
    data: { t: number; v: number }[] | null | undefined;
    width: number;
    chart?: HercegChart | null;
  } = $props();
</script>

<Chart bind:chart {width}>
  <Line {data} x="t" y="v" />
  <Rule {data} x="t" />
</Chart>
