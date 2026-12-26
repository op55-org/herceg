<!-- Box plots: a category field on `x` or `y`, the values on the other, and optionally `series`. -->
<script lang="ts" generics="S extends Schema">
  import { type BoxPlotOptions, boxplot, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<BoxPlotOptions<S>, S> = $props();
  const anchor = markAnchor("BoxPlot", boxplot, () => props);
</script>

<template {@attach anchor}></template>
