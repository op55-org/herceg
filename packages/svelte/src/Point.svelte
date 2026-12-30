<!-- Scatter points. -->
<script lang="ts" generics="D extends MarkData">
  import { type MarkData, type PointOptions, point, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<PointOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Point", point, () => props);
</script>

<template {@attach anchor}></template>
