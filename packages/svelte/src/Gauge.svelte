<!-- A gauge: the last finite value of `value` on a dial. It has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="S extends Schema">
  import { type GaugeOptions, gauge, type Schema } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<GaugeOptions<S>, S> = $props();
  const anchor = markAnchor("Gauge", gauge, () => props);
</script>

<template {@attach anchor}></template>
