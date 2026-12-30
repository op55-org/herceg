<!-- Individual observations as short ticks at a plot edge. -->
<script lang="ts" generics="D extends MarkData">
  import { type MarkData, type RugOptions, rug, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<RugOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Rug", rug, () => props);
</script>

<template {@attach anchor}></template>
