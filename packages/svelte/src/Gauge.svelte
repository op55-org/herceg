<!-- A gauge: the last finite value of `value` on a dial. It has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="D extends TableData">
  import { type GaugeOptions, gauge, type SchemaIn, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<GaugeOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Gauge", gauge, () => props);
</script>

<template {@attach anchor}></template>
