<!-- Counts of a number or time field, `x` or `y`, in shared bins; of both, a 2D histogram's cells. -->
<script lang="ts" generics="S extends Schema">
  import { type HistogramOptions, histogram, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<HistogramOptions<S>, S> = $props();
  const anchor = markAnchor("Histogram", histogram, () => props);
</script>

<template {@attach anchor}></template>
