<!-- A linkage tree whose leaves stand on category bands. -->
<script lang="ts" generics="D extends TableData">
  import { type DendrogramOptions, dendrogram, type SchemaIn, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<DendrogramOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Dendrogram", dendrogram, () => props);
</script>

<template {@attach anchor}></template>
