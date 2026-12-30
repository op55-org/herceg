<!-- Box plots: a category field on `x` or `y`, the values on the other, and optionally `series`. -->
<script lang="ts" generics="D extends MarkData">
  import { type BoxPlotOptions, boxplot, type MarkData, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<BoxPlotOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("BoxPlot", boxplot, () => props);
</script>

<template {@attach anchor}></template>
