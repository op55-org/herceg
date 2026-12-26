<!-- A linkage tree whose leaves stand on category bands. -->
<script lang="ts" generics="S extends Schema">
  import { type DendrogramOptions, dendrogram, type Schema } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<DendrogramOptions<S>, S> = $props();
  const anchor = markAnchor("Dendrogram", dendrogram, () => props);
</script>

<template {@attach anchor}></template>
