<!-- Lines through x and y fields of `data`. -->
<script lang="ts" generics="S extends Schema">
  import { type LineOptions, line, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<LineOptions<S>, S> = $props();
  const anchor = markAnchor("Line", line, () => props);
</script>

<template {@attach anchor}></template>
