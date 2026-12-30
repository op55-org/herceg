<!-- Lines in a 3D chart through the number or time fields `x`, `y`, and `z`: each series' rows, in table order, are one path. -->
<script lang="ts" generics="D extends TableData">
  import { type Line3DOptions, line3d, type SchemaIn, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<Line3DOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Line3D", line3d, () => props);
</script>

<template {@attach anchor}></template>
