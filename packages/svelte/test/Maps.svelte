<script lang="ts">
  import type { Table } from "herceg";
  import { Chart, GeoPoint, GeoShape } from "../src/index.js";

  let {
    regions,
    places,
    options = {},
  }: {
    regions: Table<{ name: "category"; gdp: "number"; shape: "geometry" }>;
    places: Table<{ lon: "number"; lat: "number" }>;
    options?: Record<string, unknown>;
  } = $props();
</script>

<Chart projection="mercator" locale="en-US" {...options}>
  <GeoShape data={regions} labelField="name" color="gdp" />
  <GeoPoint data={places} longitude="lon" latitude="lat" />
</Chart>
