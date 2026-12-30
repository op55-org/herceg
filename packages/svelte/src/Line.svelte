<!-- Lines through x and y fields of `data`. -->
<script lang="ts" generics="D extends MarkData">
  import { type LineOptions, line, type MarkData, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<LineOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Line", line, () => props);
</script>

<template {@attach anchor}></template>
