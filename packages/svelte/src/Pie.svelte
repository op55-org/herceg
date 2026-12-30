<!-- A pie, or with `innerRadius` a donut: `category`, and `value` to sum. It has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="D extends TableData">
  import { type PieOptions, pie, type SchemaIn, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<PieOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Pie", pie, () => props);
</script>

<template {@attach anchor}></template>
