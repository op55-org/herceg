<!-- Points in a 3D chart at the number or time fields `x`, `y`, and `z`; 3D marks share a chart, its box, and its `camera`. -->
<script lang="ts" generics="D extends TableData">
  import { type Point3DOptions, point3d, type SchemaIn, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<Point3DOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Point3D", point3d, () => props);
</script>

<template {@attach anchor}></template>
