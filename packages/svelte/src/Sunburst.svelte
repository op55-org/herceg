<!-- A sunburst of a tree given by `path` fields, or `node` and `parent`; it has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="S extends Schema">
  import { type Schema, type SunburstOptions, sunburst } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<SunburstOptions<S>, S> = $props();
  const anchor = markAnchor("Sunburst", sunburst, () => props);
</script>

<template {@attach anchor}></template>
