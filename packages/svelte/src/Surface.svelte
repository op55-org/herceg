<!-- A surface in a 3D chart over a grid of rows: `x` and `y` pick a grid point, `z` is its height. -->
<script lang="ts" generics="S extends Schema">
  import { type Schema, type SurfaceOptions, surface } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<SurfaceOptions<S>, S> = $props();
  const anchor = markAnchor("Surface", surface, () => props);
</script>

<template {@attach anchor}></template>
