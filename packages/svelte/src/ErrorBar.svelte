<!-- Error bars: `x`, `y1`, `y2` (vertical) or `y`, `x1`, `x2` (horizontal). -->
<script lang="ts" generics="S extends Schema">
  import { type ErrorBarOptions, errorbar, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<ErrorBarOptions<S>, S> = $props();
  const anchor = markAnchor("ErrorBar", errorbar, () => props);
</script>

<template {@attach anchor}></template>
