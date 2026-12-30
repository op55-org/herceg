<!-- Regions of a map from a table's geometry field, filled by `color`; maps' marks share a chart and its `projection`. -->
<script lang="ts" generics="D extends TableData">
  import { type GeoShapeOptions, geoshape, type SchemaIn, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<GeoShapeOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("GeoShape", geoshape, () => props);
</script>

<template {@attach anchor}></template>
