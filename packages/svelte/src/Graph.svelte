<!-- A network of `source` and `target` nodes, placed by a force simulation, with `nodes` for groups and sizes; it has its chart to itself. -->
<script lang="ts" generics="D extends TableData, N extends TableData = Table">
  import { type GraphOptions, graph, type SchemaIn, type Table, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<GraphOptions<SchemaIn<D>, SchemaIn<N>, N>, D> = $props();
  const anchor = markAnchor("Graph", graph, () => props);
</script>

<template {@attach anchor}></template>
