<!-- Letter-value plots: a category field on `x` or `y`, the values on the other, and optionally `series`. -->
<script lang="ts" generics="S extends Schema">
  import { type BoxenOptions, boxen, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<BoxenOptions<S>, S> = $props();
  const anchor = markAnchor("Boxen", boxen, () => props);
</script>

<template {@attach anchor}></template>
