<!-- A sunburst of a tree given by `path` fields, or `node` and `parent`; it has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="D extends TableData">
  import { type SchemaIn, type SunburstOptions, sunburst, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<SunburstOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Sunburst", sunburst, () => props);
</script>

<template {@attach anchor}></template>
