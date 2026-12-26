<!-- Horizontal (`y`) or vertical (`x`) reference lines, constant or one per row of `data`. -->
<script lang="ts" generics="T = undefined">
  import { rule } from "herceg";
  import { annotationAnchor, type RuleProps } from "./marks.svelte.js";

  const props: RuleProps<T> = $props();
  const anchor = annotationAnchor("Rule", rule, () => props);
</script>

<template {@attach anchor}></template>
