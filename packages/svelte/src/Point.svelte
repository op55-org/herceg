<!-- Scatter points. -->
<script lang="ts" generics="S extends Schema">
  import { type PointOptions, point, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<PointOptions<S>, S> = $props();
  const anchor = markAnchor("Point", point, () => props);
</script>

<template {@attach anchor}></template>
