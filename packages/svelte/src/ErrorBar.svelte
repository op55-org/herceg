<!-- Error bars: `x`, `y1`, `y2` (vertical) or `y`, `x1`, `x2` (horizontal). -->
<script lang="ts" generics="D extends MarkData">
  import { type ErrorBarOptions, errorbar, type MarkData, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<ErrorBarOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("ErrorBar", errorbar, () => props);
</script>

<template {@attach anchor}></template>
