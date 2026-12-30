<!-- Segments: each row from one place to another, with dots or arrowheads at its ends. -->
<script lang="ts" generics="D extends MarkData">
  import { type MarkData, type SchemaIn, type SegmentOptions, segment } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<SegmentOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Segment", segment, () => props);
</script>

<template {@attach anchor}></template>
