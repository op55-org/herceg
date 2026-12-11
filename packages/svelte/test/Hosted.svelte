<!-- A chart given props by any name: options, its element's attributes, and others it refuses. -->
<script lang="ts">
  import type { Table } from "herceg";
  import { Chart, Line } from "../src/index.js";

  let {
    data,
    extra,
    heard,
  }: {
    data: Table<{ t: "number"; a: "number"; b: "number" }>;
    extra: Record<string, unknown>;
    heard?: (error: Error) => void;
  } = $props();
</script>

<Chart {...extra as object} onerror={heard}>
  <Line {data} x="t" y="a" />
</Chart>
