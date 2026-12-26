<!-- A network of `source` and `target` nodes, placed by a force simulation, with `nodes` for groups and sizes; it has its chart to itself. -->
<script lang="ts" generics="S extends Schema, N extends Schema = Schema">
  import { type GraphOptions, graph, type Schema } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<GraphOptions<S, N>, S> = $props();
  const anchor = markAnchor("Graph", graph, () => props);
</script>

<template {@attach anchor}></template>
