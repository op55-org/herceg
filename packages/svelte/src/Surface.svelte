<!-- A surface in a 3D chart over a grid of rows: `x` and `y` pick a grid point, `z` is its height. -->
<script lang="ts" generics="D extends TableData">
  import { type SchemaIn, type SurfaceOptions, surface, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<SurfaceOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Surface", surface, () => props);
</script>

<template {@attach anchor}></template>
