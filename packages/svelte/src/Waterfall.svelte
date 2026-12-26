<!-- A waterfall: a running total carried across `x`, each row a step of `y`; `measure` names each step's role. -->
<script lang="ts" generics="S extends Schema">
  import { type Schema, type WaterfallOptions, waterfall } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<WaterfallOptions<S>, S> = $props();
  const anchor = markAnchor("Waterfall", waterfall, () => props);
</script>

<template {@attach anchor}></template>
