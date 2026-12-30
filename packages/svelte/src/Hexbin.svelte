<!-- Hexagonal bins of `x` and `y`, colored by their rows' count or a number field's sum or mean. -->
<script lang="ts" generics="D extends MarkData">
  import { type HexbinOptions, hexbin, type MarkData, type SchemaIn } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<HexbinOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("Hexbin", hexbin, () => props);
</script>

<template {@attach anchor}></template>
