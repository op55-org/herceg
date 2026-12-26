<!--
  A panel: its settings (`id`, `title`, `x`, `y`, ...; the id may be left
  out), with the marks, legends, and insets drawn in it as children. Marks
  take its id as their `panel`.
-->
<script lang="ts">
  import type { PanelDefinition } from "herceg/layout";
  import type { Snippet } from "svelte";
  import { panelAnchor } from "./place.svelte.js";

  let { children, ...props }: PanelDefinition & { children?: Snippet } = $props();
  const anchor = panelAnchor("Panel", () => props);
</script>

<div {@attach anchor}>{@render children?.()}</div>
