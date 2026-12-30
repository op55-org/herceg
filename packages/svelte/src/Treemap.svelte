<!-- A treemap of a tree given by `path` fields, or `node` and `parent`; it has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="D extends TableData">
  import { type SchemaIn, type TableData, type TreemapOptions, treemap } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<TreemapOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Treemap", treemap, () => props);
</script>

<template {@attach anchor}></template>
