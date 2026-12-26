<!--
  A panel drawn over its parent <Panel>'s plot (or another inset's), at
  `place` and `width` by `height` (the top right, 35%, by default), with
  scales of its own: its settings, and the marks, legends, and insets drawn
  in it as children.
-->
<script lang="ts">
  import type { InsetOptions, PanelDefinition } from "herceg/layout";
  import type { Snippet } from "svelte";
  import { panelAnchor } from "./place.svelte.js";

  let {
    children,
    ...props
  }: PanelDefinition & Omit<InsetOptions, "panel" | "insets"> & { children?: Snippet } = $props();
  const anchor = panelAnchor("Inset", () => props);
</script>

<div {@attach anchor}>{@render children?.()}</div>
