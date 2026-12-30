<!-- A funnel: a centered bar per stage of `category`, as wide as its `value`. It has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="D extends TableData">
  import { type FunnelOptions, funnel, type SchemaIn, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<FunnelOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Funnel", funnel, () => props);
</script>

<template {@attach anchor}></template>
