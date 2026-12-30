<!-- A grid of colored cells. -->
<script lang="ts" generics="D extends MarkData">
  import { type HeatmapOptions, heatmap, type MarkData, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<HeatmapOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Heatmap", heatmap, () => props);
</script>

<template {@attach anchor}></template>
