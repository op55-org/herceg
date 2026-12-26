<!-- Text labels, constant or one per row of `data`. -->
<script lang="ts" generics="T = undefined">
  import { text } from "herceg";
  import { annotationAnchor, type TextProps } from "./marks.svelte.js";

  const props: TextProps<T> = $props();
  const anchor = annotationAnchor("Text", text, () => props);
</script>

<template {@attach anchor}></template>
