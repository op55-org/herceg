<!-- A Sankey diagram of flows from `source` to `target` nodes; it has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="D extends TableData">
  import { type SankeyOptions, type SchemaIn, sankey, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<SankeyOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Sankey", sankey, () => props);
</script>

<template {@attach anchor}></template>
