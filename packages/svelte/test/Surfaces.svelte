<!-- A contract case's chart through the components: its chart options as
     props and a component per mark, by the mark type of the spec. -->
<script lang="ts">
  import type { Chart as HercegChart, Table } from "herceg";
  import type { Component } from "svelte";
  import matrix from "../../../test/contracts/marks.json";
  import * as components from "../src/index.js";

  let {
    chart = $bindable(null),
    options,
    marks,
    data,
  }: {
    chart?: HercegChart | null;
    options: Record<string, unknown>;
    marks: { type: string; [option: string]: unknown }[];
    data: Table;
  } = $props();
  /** The component of a mark type of the spec, as the matrix names it. */
  function componentOf(type: string) {
    const { inventory } = (matrix.rows as Record<string, { inventory: { svelte: string } }>)[type]!;
    return (components as unknown as Record<string, Component<Record<string, unknown>>>)[
      inventory.svelte
    ]!;
  }
</script>

<components.Chart bind:chart height={240} {...options}>
  {#each marks as { type, ...mark }, i (i)}
    {@const Mark = componentOf(type)}
    <Mark {data} {...mark} />
  {/each}
</components.Chart>
