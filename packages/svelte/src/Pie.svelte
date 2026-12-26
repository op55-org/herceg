<!-- A pie, or with `innerRadius` a donut: `category`, and `value` to sum. It has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="S extends Schema">
  import { type PieOptions, pie, type Schema } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<PieOptions<S>, S> = $props();
  const anchor = markAnchor("Pie", pie, () => props);
</script>

<template {@attach anchor}></template>
