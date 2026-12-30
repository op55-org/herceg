<!-- A waterfall: a running total carried across `x`, each row a step of `y`; `measure` names each step's role. -->
<script lang="ts" generics="D extends MarkData">
  import { type MarkData, type SchemaIn, type WaterfallOptions, waterfall } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<WaterfallOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Waterfall", waterfall, () => props);
</script>

<template {@attach anchor}></template>
