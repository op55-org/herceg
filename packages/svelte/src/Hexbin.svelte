<!-- Hexagonal bins of `x` and `y`, colored by their rows' count or a number field's sum or mean. -->
<script lang="ts" generics="S extends Schema">
  import { type HexbinOptions, hexbin, type Schema } from "herceg";
  import { built, markAnchor, panelled, plain, type WithRows } from "./marks.js";

  let { data, ...options }: WithRows<HexbinOptions<S>, S> = $props();
  const inPanel = panelled("Hexbin");
  const mark = $derived(built(() => hexbin(data, inPanel(plain(options)) as HexbinOptions<S>)));
  const anchor = markAnchor("Hexbin", () => mark);
</script>

<template {@attach anchor}></template>
