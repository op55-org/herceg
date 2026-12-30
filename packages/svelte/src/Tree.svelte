<!-- A tree given by `path` fields, or `node` and `parent`, drawn as branches; it has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="D extends TableData">
  import { type SchemaIn, type TableData, type TreeOptions, tree } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<TreeOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Tree", tree, () => props);
</script>

<template {@attach anchor}></template>
