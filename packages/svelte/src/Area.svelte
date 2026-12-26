<!-- Filled areas: to zero, stacked, or a band between two fields. -->
<script lang="ts" generics="S extends Schema">
  import { type AreaOptions, area, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<AreaOptions<S>, S> = $props();
  const anchor = markAnchor("Area", area, () => props);
</script>

<template {@attach anchor}></template>
