<!-- Points of a map at `longitude` and `latitude`, sized and colored as points are. -->
<script lang="ts" generics="S extends Schema">
  import { type GeoPointOptions, geopoint, type Schema } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<GeoPointOptions<S>, S> = $props();
  const anchor = markAnchor("GeoPoint", geopoint, () => props);
</script>

<template {@attach anchor}></template>
