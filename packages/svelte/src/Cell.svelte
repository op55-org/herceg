<!-- A cell of a <GridLayout>: at `row` and `column` (from 0), spanning `rowSpan` and `columnSpan` tracks; it holds one <Panel>, <Columns>, <Rows>, or <GridLayout>. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { layoutAnchor } from "./place.svelte.js";

  let {
    children,
    ...props
  }: {
    row: number;
    column: number;
    rowSpan?: number | undefined;
    columnSpan?: number | undefined;
    children?: Snippet;
  } = $props();
  const anchor = layoutAnchor("Cell", () => props);
</script>

<div {@attach anchor}>{@render children?.()}</div>
