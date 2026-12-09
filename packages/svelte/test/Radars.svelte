<script lang="ts">
  import { table } from "herceg";
  import { Chart, Radar } from "../src/index.js";

  const data = table({ speed: [8], power: [6], range: [4] });
</script>

<Chart legend={true}>
  <Radar {data} fields={["speed", "power", "range"]} color="#111111" />
</Chart>
