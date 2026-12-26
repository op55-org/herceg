<!-- Open-high-low-close candles: `x`, `open`, `high`, `low`, `close`. -->
<script lang="ts" generics="S extends Schema">
  import { type CandlestickOptions, candlestick, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<CandlestickOptions<S>, S> = $props();
  const anchor = markAnchor("Candlestick", candlestick, () => props);
</script>

<template {@attach anchor}></template>
