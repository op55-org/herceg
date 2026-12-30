<!-- Points of a map at `longitude` and `latitude`, sized and colored as points are. -->
<script lang="ts" generics="D extends TableData">
  import { type GeoPointOptions, geopoint, type SchemaIn, type TableData } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<GeoPointOptions<SchemaIn<D>>, D> = $props();
  const anchor = markAnchor("GeoPoint", geopoint, () => props);
</script>

<template {@attach anchor}></template>
