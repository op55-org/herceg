<!-- Counts of a number or time field, `x` or `y`, in shared bins; of both, a 2D histogram's cells. -->
<script lang="ts" generics="D extends MarkData">
  import { type HistogramOptions, histogram, type MarkData, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<HistogramOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Histogram", histogram, () => props);
</script>

<template {@attach anchor}></template>
