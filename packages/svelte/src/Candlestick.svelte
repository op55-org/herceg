<!-- Open-high-low-close candles: `x`, `open`, `high`, `low`, `close`. -->
<script lang="ts" generics="D extends MarkData">
  import { type CandlestickOptions, candlestick, type MarkData, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<CandlestickOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Candlestick", candlestick, () => props);
</script>

<template {@attach anchor}></template>
