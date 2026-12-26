<!-- A chart of data and options of its own, its tooltips a snippet's while `tooltips` is set. -->
<script lang="ts">
  import type { Chart as HercegChart } from "herceg";
  import type { OwnData } from "../../herceg/test/browser/helpers.ts";
  import { Chart, Line } from "../src/index.js";

  let {
    own,
    tooltips,
    chart = $bindable(null),
  }: { own: OwnData; tooltips: boolean; chart?: HercegChart | null } = $props();
</script>

{#snippet tip({ value }: import("herceg").Inspection)}
  <b>{own.format(Number(value))}</b>
{/snippet}

<Chart
  bind:chart
  height={150}
  y={{ format: own.format }}
  onerror={() => own.format(0)}
  renderTooltip={tooltips ? tip : undefined}
>
  <Line data={own.data} x="t" y="a" />
</Chart>
