<!-- Shaded x or y ranges, constant or one per row of `data`. -->
<script lang="ts" generics="T = undefined">
  import { region } from "herceg";
  import { annotationAnchor, type RegionProps } from "./marks.svelte.js";

  const props: RegionProps<T> = $props();
  const anchor = annotationAnchor("Region", region, () => props);
</script>

<template {@attach anchor}></template>
