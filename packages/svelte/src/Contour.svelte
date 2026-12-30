<!-- Contours of a field sampled on a grid: lines at thresholds, or bands between them. -->
<script lang="ts" generics="D extends TableData">
  import { type ContourOptions, contour, type SchemaIn, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<ContourOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Contour", contour, () => props);
</script>

<template {@attach anchor}></template>
