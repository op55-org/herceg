<!-- A radar: `category` and `value`, or a list of `fields`, a spoke each. It has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="S extends Schema">
  import { type RadarOptions, radar, type Schema } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<RadarOptions<S>, S> = $props();
  const anchor = markAnchor("Radar", radar, () => props);
</script>

<template {@attach anchor}></template>
