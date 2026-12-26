<!-- Bars: vertical, or horizontal when `y` is a category. -->
<script lang="ts" generics="S extends Schema">
  import { type BarOptions, bar, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<BarOptions<S>, S> = $props();
  const anchor = markAnchor("Bar", bar, () => props);
</script>

<template {@attach anchor}></template>
