<!-- Hexagonal bins of `x` and `y`, colored by their rows' count or a number field's sum or mean. -->
<script lang="ts" generics="S extends Schema">
  import { type HexbinOptions, hexbin, type Schema } from "herceg";
  import { markAnchor, type WithRows } from "./marks.svelte.js";

  const props: WithRows<HexbinOptions<S>, S> = $props();
  const anchor = markAnchor("Hexbin", hexbin, () => props);
</script>

<template {@attach anchor}></template>
