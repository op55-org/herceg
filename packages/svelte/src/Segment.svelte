<!-- Segments: each row from one place to another, with dots or arrowheads at its ends. -->
<script lang="ts" generics="S extends Schema">
  import { type Schema, type SegmentOptions, segment } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<SegmentOptions<S>, S> = $props();
  const anchor = markAnchor("Segment", segment, () => props);
</script>

<template {@attach anchor}></template>
