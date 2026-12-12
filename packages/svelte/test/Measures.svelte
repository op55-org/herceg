<!--
  Novi's chart of three measures: revenue in bars on y, and orders and a
  rate on value axes of `yAxes` of their own, which the tests change.
-->
<script lang="ts">
  import type {
    ChartSelection,
    Chart as HercegChart,
    NamedYAxisOptions,
    Table,
    ViewportState,
  } from "herceg";
  import { Bar, Chart, Line } from "../src/index.js";

  let {
    data,
    axes,
    revenue = true,
    orders = true,
    rateAxis = "rate",
    chart = $bindable(null),
    selection = $bindable(null),
    viewport = $bindable(),
  }: {
    data: Table<{ month: "category"; revenue: "number"; orders: "number"; rate: "number" }>;
    axes: readonly NamedYAxisOptions[];
    revenue?: boolean;
    orders?: boolean;
    rateAxis?: string;
    chart?: HercegChart | null;
    selection?: ChartSelection | null;
    viewport?: ViewportState | undefined;
  } = $props();
</script>

<Chart
  bind:chart
  bind:selection
  bind:viewport
  animation={false}
  interaction={{ brush: "xy", zoom: "xy" }}
  y={{ title: "Revenue (USD)", tooltipFormat: { number: ",.0f", prefix: "$" } }}
  yAxes={axes}
>
  {#if revenue}
    <Bar {data} x="month" y="revenue" />
  {/if}
  {#if orders}
    <Line {data} x="month" y="orders" axis="orders" />
  {/if}
  <Line {data} x="month" y="rate" axis={rateAxis} />
</Chart>
