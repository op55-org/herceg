<!-- Contours of a field sampled on a grid: lines at thresholds, or bands between them. -->
<script lang="ts" generics="S extends Schema">
  import { type ContourOptions, contour, type Schema } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<ContourOptions<S>, S> = $props();
  const anchor = markAnchor("Contour", contour, () => props);
</script>

<template {@attach anchor}></template>
