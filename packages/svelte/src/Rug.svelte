<!-- Individual observations as short ticks at a plot edge. -->
<script lang="ts" generics="S extends Schema">
  import { type RugOptions, rug, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<RugOptions<S>, S> = $props();
  const anchor = markAnchor("Rug", rug, () => props);
</script>

<template {@attach anchor}></template>
