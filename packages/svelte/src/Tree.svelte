<!-- A tree given by `path` fields, or `node` and `parent`, drawn as branches; it has its chart, each facet panel, or its `panel` to itself. -->
<script lang="ts" generics="S extends Schema">
  import { type Schema, type TreeOptions, tree } from "herceg";
  import { markAnchor, type WithData } from "./marks.svelte.js";

  const props: WithData<TreeOptions<S>, S> = $props();
  const anchor = markAnchor("Tree", tree, () => props);
</script>

<template {@attach anchor}></template>
