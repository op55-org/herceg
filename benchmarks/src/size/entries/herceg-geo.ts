import { createChart, geopoint, table } from "herceg";

export function render(element: HTMLElement, x: Float64Array, y: Float64Array) {
  // Points on a map, x's values as longitudes and y's as latitudes.
  const places = table({ lon: x, lat: y });
  return createChart(element, {
    marks: [geopoint(places, { longitude: "lon", latitude: "lat" })],
  });
}
