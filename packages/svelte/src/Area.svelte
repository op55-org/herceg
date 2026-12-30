<!-- Filled areas: to zero, stacked, or a band between two fields. -->
<script lang="ts" generics="D extends MarkData">
  import { type AreaOptions, area, type MarkData, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<AreaOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Area", area, () => props);
</script>

<template {@attach anchor}></template>
