<!-- Letter-value plots: a category field on `x` or `y`, the values on the other, and optionally `series`. -->
<script lang="ts" generics="D extends MarkData">
  import { type BoxenOptions, boxen, type MarkData, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<BoxenOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Boxen", boxen, () => props);
</script>

<template {@attach anchor}></template>
