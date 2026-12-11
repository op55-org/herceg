import { createChart, geopoint, table } from "herceg";

export function render(element: HTMLElement, x: Float64Array, y: Float64Array) {
  // herceg-geo's points over a street map, whose tiles load after the first frame.
  const places = table({ lon: x, lat: y });
  return createChart(element, {
    basemap: {
      tiles: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      attribution: {
        text: "© OpenStreetMap contributors",
        url: "https://www.openstreetmap.org/copyright",
      },
    },
    marks: [geopoint(places, { longitude: "lon", latitude: "lat" })],
  });
}
