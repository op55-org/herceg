<!-- A waterfall: a running total carried across `x`, each row a step of `y`; `measure` names each step's role. -->
<script lang="ts" generics="S extends Schema">
  import { type Schema, type WaterfallOptions, waterfall } from "herceg";
  import { built, markAnchor, panelled, plain, type WithRows } from "./marks.js";

  let { data, ...options }: WithRows<WaterfallOptions<S>, S> = $props();
  const inPanel = panelled("Waterfall");
  const mark = $derived(
    built(() => waterfall(data, inPanel(plain(options)) as WaterfallOptions<S>)),
  );
  const anchor = markAnchor("Waterfall", () => mark);
</script>

<template {@attach anchor}></template>
