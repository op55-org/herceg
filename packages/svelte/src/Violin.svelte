<!-- Violins: a category field on `x` or `y`, the values on the other, and optionally `series`. -->
<script lang="ts" generics="S extends Schema">
  import { type Schema, type ViolinOptions, violin } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<ViolinOptions<S>, S> = $props();
  const anchor = markAnchor("Violin", violin, () => props);
</script>

<template {@attach anchor}></template>
