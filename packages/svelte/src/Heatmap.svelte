<!-- A grid of colored cells. -->
<script lang="ts" generics="S extends Schema">
  import { type HeatmapOptions, heatmap, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<HeatmapOptions<S>, S> = $props();
  const anchor = markAnchor("Heatmap", heatmap, () => props);
</script>

<template {@attach anchor}></template>
