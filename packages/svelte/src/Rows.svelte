<!-- Cells from the top down, as tall as `weights` say (equal by default): a <Panel>, <Columns>, <Rows>, or <GridLayout> each. -->
<script lang="ts">
  import type { GridLayoutSettings, Tracks } from "herceg/layout";
  import type { Snippet } from "svelte";
  import { layoutAnchor } from "./place.svelte.js";

  let {
    children,
    ...props
  }: GridLayoutSettings & { weights?: Tracks | undefined; children?: Snippet } = $props();
  const anchor = layoutAnchor("Rows", () => props);
</script>

<div {@attach anchor}>{@render children?.()}</div>
