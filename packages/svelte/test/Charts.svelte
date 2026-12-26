<!-- Charts beside each other, their options and mark components given as the tests write them. -->
<script lang="ts">
  import type { Chart as HercegChart } from "herceg";
  import type { Component } from "svelte";
  import type { ChartView } from "../../herceg/test/browser/contracts/adapters.ts";
  import * as components from "../src/index.js";

  let {
    views,
    charts,
  }: { views: readonly ChartView[]; charts: Record<string, HercegChart | null> } = $props();
  const elements = components as unknown as Record<string, Component<Record<string, unknown>>>;
</script>

{#each views as { key, options, onClick, onCamera, marks } (key)}
  <components.Chart bind:chart={() => charts[key] ?? null, (chart) => (charts[key] = chart)} {...options} onclick={onClick} oncamera={onCamera}>
    {#each marks as [element, props] (element)}
      {@const Mark = elements[element]!}
      <Mark {...props} />
    {/each}
  </components.Chart>
{/each}
