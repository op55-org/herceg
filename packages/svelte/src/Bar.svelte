<!-- Bars: vertical, or horizontal when `y` is a category. -->
<script lang="ts" generics="D extends MarkData">
  import { type BarOptions, bar, type MarkData, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<BarOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Bar", bar, () => props);
</script>

<template {@attach anchor}></template>
