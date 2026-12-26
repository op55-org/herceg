<!-- A funnel: a centered bar per stage of `category`, as wide as its `value`. It has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="S extends Schema">
  import { type FunnelOptions, funnel, type Schema } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<FunnelOptions<S>, S> = $props();
  const anchor = markAnchor("Funnel", funnel, () => props);
</script>

<template {@attach anchor}></template>
