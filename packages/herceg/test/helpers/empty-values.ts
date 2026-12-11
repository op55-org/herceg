import { fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";

/** Novi's map ground and its cities: named regions with no color value. */
export function mapData() {
  const ground = fromGeoJSON({
    type: "FeatureCollection",
    features: (
      [
        ["Croatia", 14, 43],
        ["Serbia", 19, 43],
      ] as const
    ).map(([name, x, y]) => {
      return {
        type: "Feature" as const,
        properties: { name },
        geometry: {
          type: "Polygon" as const,
          coordinates: [
            [
              [x, y],
              [x + 4, y],
              [x + 4, y + 3],
              [x, y + 3],
              [x, y],
            ],
          ],
        },
      };
    }),
  });
  const cities = table({
    city: ["Zagreb", "Split"],
    lon: [15.98, 16.44],
    lat: [45.81, 43.51],
    customers: [340, 150],
  });
  return { ground, cities };
}
