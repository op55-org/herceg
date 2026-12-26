<!-- A Sankey diagram of flows from `source` to `target` nodes; it has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="S extends Schema">
  import { type SankeyOptions, type Schema, sankey } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<SankeyOptions<S>, S> = $props();
  const anchor = markAnchor("Sankey", sankey, () => props);
</script>

<template {@attach anchor}></template>
