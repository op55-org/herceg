<!-- Regions of a map from a table's geometry field, filled by `color`; maps' marks share a chart and its `projection`. -->
<script lang="ts" generics="S extends Schema">
  import { type GeoShapeOptions, geoshape, type Schema } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<GeoShapeOptions<S>, S> = $props();
  const anchor = markAnchor("GeoShape", geoshape, () => props);
</script>

<template {@attach anchor}></template>
