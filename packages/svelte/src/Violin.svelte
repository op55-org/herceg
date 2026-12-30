<!-- Violins: a category field on `x` or `y`, the values on the other, and optionally `series`. -->
<script lang="ts" generics="D extends MarkData">
  import { type MarkData, type SchemaIn, type ViolinOptions, violin } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<ViolinOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Violin", violin, () => props);
</script>

<template {@attach anchor}></template>
