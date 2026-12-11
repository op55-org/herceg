// Legends' exclude: what a legend leaves out of what it would list, by a
// mark's share of a key or of its entries ({ mark, channel }), a mark whole
// ({ mark }), or a scale by name; and every key a mark draws named so, for
// include as for exclude.
import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { type FeatureCollection, fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import { colorbar, legend } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG, type StaticOptions } from "../../src/render/static.ts";
import { renderSvg } from "../../src/render/svg.ts";
import { guidesOf, type Scene } from "../../src/scene/scene.ts";
import type { ChartSpec, LegendInclude } from "../../src/spec/spec.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { contractTest } from "../helpers/contracts.ts";

function build(config: ChartConfig) {
  const model = new ChartModel({ locale: "en-US", ...config }, undefined, staticCompilers());
  model.setSize(640, 400, 1);
  return { model, scene: model.scene(estimateText) };
}

/** What a scene's legends show, in order: entries by label, keys and ramps by title, and colorbars. */
const shown = (scene: Scene) =>
  scene.guides.flatMap((guide) =>
    guide.kind === "legend"
      ? guide.entries.map(({ label }) => label)
      : guide.kind === "key"
        ? [`key ${guide.title.text}`]
        : guide.kind === "ramp"
          ? [`ramp ${guide.title.text}`]
          : guide.kind === "colorbar"
            ? ["colorbar"]
            : [],
  );
/** Where the key titled `title` is drawn. */
const keyAt = (scene: Scene, title: string) =>
  guidesOf(scene, "key").find((key) => key.title.text === title)!.title;
const plots = (scene: Scene) => scene.panels.map(({ plot }) => plot);
const svg = (scene: Scene) => renderSvg(scene, { idPrefix: "x" });

const rows = (empty = false) =>
  table({
    x: empty ? [] : [0, 1, 0, 1],
    y: empty ? [] : [1, 2, 3, 4],
    n: empty ? [] : [10, 20, 30, 40],
    kind: category(empty ? [] : ["A", "B", "A", "B"]),
    shape: category(empty ? [] : ["o", "x", "x", "o"]),
  });
const cities = (empty = false) =>
  table({
    lon: empty ? [] : [2.35, -0.13, 13.4, 12.5],
    lat: empty ? [] : [48.86, 51.51, 52.52, 41.9],
    customers: empty ? [] : [120, 340, 80, 45],
    region: category(empty ? [] : ["West", "West", "East", "East"]),
  });
const squares = (): FeatureCollection => ({
  type: "FeatureCollection",
  features: [
    ["Ada", 10, 0],
    ["Bel", 30, 10],
  ].map(([name, gdp, x]) => ({
    type: "Feature" as const,
    properties: { name, gdp },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [x as number, 0],
          [(x as number) + 10, 0],
          [(x as number) + 10, 10],
          [x as number, 10],
          [x as number, 0],
        ],
      ],
    },
  })),
});

/** A mark drawing a size key, as `id`, and what else of it a legend shows by default. */
interface Producer {
  marks: (id: string, empty?: boolean) => ChartConfig["marks"];
  scales?: ChartConfig["scales"];
  /** References to the mark's other keys and entries, which `{ mark, channel: "size" }` leaves. */
  others: (id: string) => LegendInclude[];
  /** The size key's title. */
  size: string;
}

const producers: Record<string, Producer> = {
  "points with a number size": {
    marks: (id, empty) => [point(rows(empty), { x: "x", y: "y", size: "n", series: "kind", id })],
    others: (id) => [{ mark: id, channel: "series" }],
    size: "n",
  },
  "points with an encoded size and symbol": {
    scales: { sizes: { type: "ordinal", map: { A: 16, B: 64 } } },
    marks: (id, empty) => [
      point(rows(empty), {
        x: "x",
        y: "y",
        encode: { size: { field: "kind", scale: "sizes" }, symbol: { field: "shape" } },
        id,
      }),
    ],
    others: (id) => [{ mark: id, channel: "symbol" }],
    size: "kind",
  },
  "map points with a size": {
    marks: (id, empty) => [
      geopoint(cities(empty), {
        longitude: "lon",
        latitude: "lat",
        size: "customers",
        color: "region",
        id,
      }),
    ],
    others: (id) => [{ mark: id, channel: "color" }],
    size: "customers",
  },
};
const each = Object.entries(producers);
const of = ({ scales }: Producer) => (scales ? { scales } : {});

describe("every key a mark draws, by its channel", () => {
  it.each(each)("lists %s, size key included, by default", (_, producer) => {
    const listed = shown(build({ ...of(producer), marks: producer.marks("m") }).scene);
    expect(listed).toContain(`key ${producer.size}`);
    expect(listed.length).toBeGreaterThan(1);
  });

  contractTest(
    "legend.exclude.channel",
    () => {
      for (const [name, producer] of each) {
        const marks = producer.marks("m");
        const excluded = build({
          ...of(producer),
          marks,
          legend: { exclude: [{ mark: "m", channel: "size" }] },
        });
        const others = build({ ...of(producer), marks, legend: { include: producer.others("m") } });
        // What it lists is what the mark's other channels give, drawn as they draw.
        const listed = shown(excluded.scene);
        expect(listed, name).not.toContain(`key ${producer.size}`);
        expect(listed.length, name).toBeGreaterThan(0);
        expect(listed, name).toEqual(shown(others.scene));
        expect(svg(excluded.scene), name).toBe(svg(others.scene));
        expect(plots(excluded.scene), name).toEqual(plots(others.scene));
        // The description says nothing of a key no legend shows.
        expect(excluded.model.legendSummaries(), name).toEqual(others.model.legendSummaries());
        expect(excluded.model.legendSummaries().join(" "), name).not.toMatch(/^Size shows/);
      }
    },
    "a legend leaves out a mark's size key, and shows the rest of what it would",
  );

  contractTest(
    "legend.exclude.mark",
    () => {
      for (const [name, producer] of each) {
        const marks = producer.marks("m");
        const whole = build({ ...of(producer), marks, legend: { exclude: [{ mark: "m" }] } });
        const none = build({ ...of(producer), marks, legend: { include: [] } });
        expect(shown(whole.scene), name).toEqual([]);
        expect(svg(whole.scene), name).toBe(svg(none.scene));
        expect(plots(whole.scene), name).toEqual(plots(none.scene));
        expect(whole.model.legendSummaries(), name).toEqual([]);
        // Its entries are still the chart's, for controls of its own.
        expect(whole.model.legendEntries().length, name).toBeGreaterThan(0);
      }
    },
    "a legend leaves out a mark whole: its entries and every key it draws",
  );

  contractTest(
    "legend.include.channel",
    () => {
      for (const [name, producer] of each) {
        const { model, scene } = build({
          ...of(producer),
          marks: producer.marks("m"),
          legend: { include: [{ mark: "m", channel: "size" }] },
        });
        expect(shown(scene), name).toEqual([`key ${producer.size}`]);
        expect(model.legendSummaries(), name).toEqual([
          expect.stringMatching(new RegExp(`^Size shows ${producer.size}`)),
        ]);
        // Named whole, the mark shows its entries and its keys.
        const whole = shown(
          build({
            ...of(producer),
            marks: producer.marks("m"),
            legend: { include: [{ mark: "m" }] },
          }).scene,
        );
        expect(whole, name).toContain(`key ${producer.size}`);
      }
    },
    "a legend lists a mark's key by its channel: points' and map points' sizes, points' symbols",
  );

  it.each(each)("names %s's channels with no rows, which show nothing yet", (_, producer) => {
    const marks = producer.marks("m", true);
    for (const legend of [
      { exclude: [{ mark: "m", channel: "size" } as const] },
      { exclude: [{ mark: "m" }] },
    ])
      expect(shown(build({ ...of(producer), marks, legend }).scene)).not.toContain(
        `key ${producer.size}`,
      );
    // A key of numbers waits for some; one of a scale's map lists the map.
    const sizes = shown(
      build({ ...of(producer), marks, legend: { include: [{ mark: "m", channel: "size" }] } })
        .scene,
    );
    expect(sizes).toEqual(producer.scales ? [`key ${producer.size}`] : []);
  });

  contractTest(
    "legend.exclude.shared",
    () => {
      for (const [name, producer] of each) {
        // Two marks alike draw one key, each its share of it.
        const config = { ...of(producer), marks: [...producer.marks("a"), ...producer.marks("b")] };
        const key = `key ${producer.size}`;
        const a = { mark: "a", channel: "size" } as const;
        const b = { mark: "b", channel: "size" } as const;
        expect(shown(build({ ...config, legend: { exclude: [a] } }).scene), name).toContain(key);
        expect(shown(build({ ...config, legend: { exclude: [a, b] } }).scene), name).not.toContain(
          key,
        );
        expect(
          shown(build({ ...config, legend: { include: [a], exclude: [a] } }).scene),
          name,
        ).toEqual([]);
        expect(
          shown(build({ ...config, legend: { include: [a, b], exclude: [a] } }).scene),
          name,
        ).toEqual([key]);
      }
      // A scale by name, its share in every mark reading it.
      const encoded = producers["points with an encoded size and symbol"]!;
      const both = { ...of(encoded), marks: [...encoded.marks("a"), ...encoded.marks("b")] };
      const listed = shown(build({ ...both, legend: { exclude: [{ scale: "sizes" }] } }).scene);
      expect(listed).not.toContain("key kind");
      expect(listed).toContain("key shape");
    },
    "a key two marks draw stays while a mark the legend does not leave out draws it",
  );
});

describe("exclusions", () => {
  it("leave out one layer's key of a map and keep the others'", () => {
    const marks = [
      geoshape(fromGeoJSON(squares()), { color: "gdp", id: "regions" }),
      geopoint(cities(), { longitude: "lon", latitude: "lat", size: "customers", id: "cities" }),
    ];
    const all = shown(build({ marks }).scene);
    expect(all).toEqual(["ramp gdp", "key customers"]);
    const excluded = build({ marks, legend: { exclude: [{ mark: "cities", channel: "size" }] } });
    expect(shown(excluded.scene)).toEqual(["ramp gdp"]);
    const ramp = build({ marks, legend: { include: [{ mark: "regions", channel: "color" }] } });
    expect(svg(excluded.scene)).toBe(svg(ramp.scene));
    expect(excluded.model.legendSummaries()).toEqual([expect.stringMatching(/^Color shows gdp/)]);
    // Two layers sizing alike share a key, each its share.
    const twice = [
      ...marks,
      geopoint(cities(), { longitude: "lon", latitude: "lat", size: "customers", id: "more" }),
    ];
    const one = { exclude: [{ mark: "cities", channel: "size" } as const] };
    expect(shown(build({ marks: twice, legend: one }).scene)).toEqual(
      shown(build({ marks: twice }).scene),
    );
    expect(
      shown(
        build({ marks: twice, legend: { exclude: [{ mark: "cities" }, { mark: "more" }] } }).scene,
      ),
    ).toEqual(["ramp gdp"]);
  });

  it("leave out a mark's ramp, symbol key, or display key by its color or symbol", () => {
    const sized = point(rows(), {
      x: "x",
      y: "y",
      size: "n",
      color: "y",
      encode: { symbol: { field: "shape" } },
      id: "p",
    });
    expect(shown(build({ marks: [sized] }).scene)).toEqual(["ramp y", "key n", "key shape"]);
    const without = (channel: "color" | "size" | "symbol") =>
      shown(build({ marks: [sized], legend: { exclude: [{ mark: "p", channel }] } }).scene);
    expect(without("color")).toEqual(["key n", "key shape"]);
    expect(without("symbol")).toEqual(["ramp y", "key n"]);
    // A key of a field's display colors is its mark's colors'.
    const fields = {
      y: { thresholds: { base: "#008800", steps: [{ value: 2, color: "#cc0000" }] } },
    } as const;
    const bars = bar(rows(), { x: "kind", y: "y", encode: { color: { field: "y" } }, id: "bars" });
    const keyed = build({ fields, marks: [bars] });
    expect(shown(keyed.scene)).toEqual(["key y"]);
    const out = build({
      fields,
      marks: [bars],
      legend: { exclude: [{ mark: "bars", channel: "color" }] },
    });
    expect(shown(out.scene)).toEqual([]);
    expect(out.model.legendSummaries()).toEqual([]);
  });

  it("leave an explicit colorbar drawn", () => {
    const marks = [point(rows(), { x: "x", y: "y", size: "n", color: "y", id: "p" })];
    const guides = [colorbar({ scale: { mark: "p", channel: "color" } })];
    for (const channel of ["size", "color"] as const) {
      const { model, scene } = build({
        marks,
        guides,
        legend: { exclude: [{ mark: "p", channel }] },
      });
      expect(guidesOf(scene, "colorbar")).toHaveLength(1);
      expect(shown(scene)).toEqual(channel === "size" ? ["colorbar"] : ["key n", "colorbar"]);
      expect(model.legendSummaries().join(" ")).toContain("Color shows y");
      expect(model.legendSummaries().join(" ").includes("Size shows n")).toBe(channel === "color");
    }
  });

  it("let a listed legend claim only what it shows, the automatic legend the rest", () => {
    const marks = producers["points with a number size"]!.marks("m");
    const { scene } = build({
      marks,
      guides: [legend({ place: { side: "right" }, exclude: [{ mark: "m", channel: "size" }] })],
    });
    const plot = scene.panels[0]!.plot;
    // The listed legend, beside the plot, lists the series; the automatic one, above it, the key.
    const [listed] = guidesOf(scene, "legend");
    expect(listed!.entries.map(({ label }) => label)).toEqual(["A", "B"]);
    for (const { x } of listed!.entries) expect(x).toBeGreaterThan(plot.x + plot.width);
    expect(shown(scene)).toEqual(["key n", "A", "B"]);
    expect(keyAt(scene, "n").y).toBeLessThan(plot.y);
    // Left out of both, it shows in neither.
    const neither = build({
      marks,
      legend: { exclude: [{ mark: "m", channel: "size" }] },
      guides: [legend({ exclude: [{ mark: "m", channel: "size" }] })],
    });
    expect(shown(neither.scene)).toEqual(["A", "B"]);
  });

  it("leave out of swatches the looks of the marks they leave out", () => {
    const data = rows();
    const lines = line(data, { x: "x", y: "y", series: "kind", id: "lines" });
    const dots = (legend?: false) =>
      point(data, {
        x: "x",
        y: "y",
        series: "kind",
        id: "dots",
        ...(legend === false && { legend }),
      });
    const excluded = build({
      marks: [lines, dots()],
      legend: { swatches: "mark", exclude: [{ mark: "dots" }] },
    });
    const unlisted = build({ marks: [lines, dots(false)], legend: { swatches: "mark" } });
    expect(shown(excluded.scene)).toEqual(["A", "B"]);
    expect(svg(excluded.scene)).toBe(svg(unlisted.scene));
  });

  it("give an entry two marks draw the look of the one they leave", () => {
    const data = rows();
    const lines = (legend?: false) =>
      line(data, {
        x: "x",
        y: "y",
        series: "kind",
        stroke: "#cc0000",
        id: "lines",
        ...(legend === false && { legend }),
      });
    const dots = point(data, { x: "x", y: "y", series: "kind", fill: "#0000cc", id: "dots" });
    const excluded = build({ marks: [lines(), dots], legend: { exclude: [{ mark: "lines" }] } });
    const unlisted = build({ marks: [lines(false), dots] });
    expect(shown(excluded.scene)).toEqual(["A", "B"]);
    expect(guidesOf(excluded.scene, "legend")[0]!.entries.map(({ color }) => color)).toEqual([
      "#0000cc",
      "#0000cc",
    ]);
    expect(svg(excluded.scene)).toBe(svg(unlisted.scene));
  });

  it("give a declared domain's undrawn values the look of the marks they leave", () => {
    const scales = { color: { type: "ordinal", domain: ["A", "B", "C"] } } as const;
    const data = rows();
    const lines = (legend?: false) =>
      line(data, {
        x: "x",
        y: "y",
        series: "kind",
        stroke: "#cc0000",
        id: "lines",
        ...(legend === false && { legend }),
      });
    const dots = point(data, { x: "x", y: "y", series: "kind", fill: "#0000cc", id: "dots" });
    const excluded = build({
      scales,
      marks: [lines(), dots],
      legend: { exclude: [{ mark: "lines" }] },
    });
    const unlisted = build({ scales, marks: [lines(false), dots] });
    expect(shown(excluded.scene)).toEqual(["A", "B", "C"]);
    expect(svg(excluded.scene)).toBe(svg(unlisted.scene));
  });

  it("keep an undrawn value's glyph in drawing order when only a size key is excluded", () => {
    const config: ChartConfig = {
      scales: { color: { type: "ordinal", domain: ["A", "B", "C"] } },
      marks: [
        point(table({ x: [0], y: [1], n: [10], kind: category(["B"]) }), {
          x: "x",
          y: "y",
          series: "kind",
          size: "n",
          id: "dots",
        }),
        line(table({ x: [0, 1], y: [2, 3], kind: category(["A", "A"]) }), {
          x: "x",
          y: "y",
          series: "kind",
          id: "lines",
        }),
      ],
    };
    const before = guidesOf(build(config).scene, "legend")[0]!.entries;
    expect(before.map(({ label }) => label)).toEqual(["A", "B", "C"]);
    expect(before[2]!.glyph).toBeTruthy();
    expect(before[2]!.glyph).toBe(before[1]!.glyph);
    const excluded = build({
      ...config,
      legend: { exclude: [{ mark: "dots", channel: "size" }] },
    });
    const after = guidesOf(excluded.scene, "legend")[0]!.entries;
    expect(after.map(({ label, color, glyph }) => ({ label, color, glyph }))).toEqual(
      before.map(({ label, color, glyph }) => ({ label, color, glyph })),
    );
    expect(shown(excluded.scene)).toEqual(["A", "B", "C"]);
  });

  it("read a layout mark's items once a scene where no legend names marks", () => {
    const calls = (legend?: ChartConfig["legend"]) => {
      const mark = producers["map points with a size"]!.marks("cities")[0]!;
      const read = mark as unknown as { legend: (...args: unknown[]) => unknown };
      const own = read.legend.bind(mark);
      let count = 0;
      read.legend = (...args) => {
        count++;
        return own(...args);
      };
      const model = new ChartModel(
        { locale: "en-US", marks: [mark], ...(legend !== undefined && { legend }) },
        undefined,
        staticCompilers(),
      );
      model.setSize(640, 400, 1);
      model.scene(estimateText);
      return count;
    };
    expect(calls()).toBe(1);
    expect(calls({ place: { side: "right" } })).toBe(1);
  });

  it("leave out a map's groups of points, with or without a series field", () => {
    const sized = (series?: "region") =>
      geopoint(cities(), {
        longitude: "lon",
        latitude: "lat",
        size: "customers",
        id: "cities",
        ...(series && { series }),
      });
    const groups = { mark: "cities", channel: "series" } as const;
    for (const [series, entries] of [
      [undefined, ["Points"]],
      ["region", ["West", "East"]],
    ] as const) {
      const placed = { place: { side: "top" } } as const;
      expect(shown(build({ marks: [sized(series)], legend: placed }).scene)).toEqual([
        ...entries,
        "key customers",
      ]);
      expect(
        shown(build({ marks: [sized(series)], legend: { ...placed, exclude: [groups] } }).scene),
      ).toEqual(["key customers"]);
    }
  });

  it("leave out a map's values a declared domain lists, drawn or not", () => {
    const scales = { color: { type: "ordinal", domain: ["West", "East", "North"] } } as const;
    const marks = [
      geopoint(cities(), { longitude: "lon", latitude: "lat", color: "region", id: "cities" }),
    ];
    expect(shown(build({ scales, marks }).scene)).toEqual(["West", "East", "North"]);
    expect(
      shown(build({ scales, marks, legend: { include: [{ mark: "cities" }] } }).scene),
    ).toEqual(["West", "East", "North"]);
    for (const exclude of [[{ mark: "cities" }], [{ mark: "cities", channel: "color" }]] as const)
      expect(shown(build({ scales, marks, legend: { exclude } }).scene)).toEqual([]);
    // A panel's legend too.
    const inPanel = (exclude: LegendInclude[]) =>
      shown(
        build({
          scales,
          panels: panels([{ id: "map" }]),
          marks: [
            geopoint(cities(), {
              longitude: "lon",
              latitude: "lat",
              color: "region",
              id: "cities",
              panel: "map",
            }),
          ],
          legend: false,
          guides: [legend({ panel: "map", exclude })],
        }).scene,
      );
    expect(inPanel([])).toEqual(["West", "East", "North"]);
    expect(inPanel([{ mark: "cities" }])).toEqual([]);
  });

  it("leave out an annotation's entries by its label", () => {
    const marks = [
      line(rows(), { x: "x", y: "y", series: "kind" }),
      rule({ y: 2, label: "Floor", legend: true, id: "floor" }),
    ];
    expect(shown(build({ marks }).scene)).toEqual(["A", "B", "Floor"]);
    expect(shown(build({ marks, legend: { exclude: [{ mark: "floor" }] } }).scene)).toEqual([
      "A",
      "B",
    ]);
  });

  it("leave out a scale's values in every mark reading it", () => {
    const data = rows();
    const sites = { field: "kind", scale: "sites" } as const;
    const { scene } = build({
      scales: { sites: { type: "ordinal" } },
      marks: [
        line(data, { x: "x", y: "y", encode: { color: sites }, id: "lines" }),
        point(data, { x: "x", y: "y", size: "n", id: "dots" }),
      ],
      legend: { exclude: [{ scale: "sites" }] },
    });
    expect(shown(scene)).toEqual(["y", "key n"]);
  });
});

describe("exclusions in panels", () => {
  const mixed = (guides?: ChartConfig["guides"], chart?: ChartConfig["legend"]): ChartConfig => ({
    panels: panels([{ id: "map" }, { id: "points" }]),
    marks: [
      geopoint(cities(), {
        longitude: "lon",
        latitude: "lat",
        size: "customers",
        id: "cities",
        panel: "map",
      }),
      point(rows(), { x: "x", y: "y", size: "n", id: "dots", panel: "points" }),
    ],
    ...(guides && { guides }),
    ...(chart !== undefined && { legend: chart }),
  });
  const cities_ = { mark: "cities", channel: "size" } as const;

  it("leave out a map's key in a chart of maps and points", () => {
    expect(shown(build(mixed()).scene)).toEqual(["Points", "y", "key customers", "key n"]);
    const out = build(mixed(undefined, { exclude: [cities_] }));
    expect(shown(out.scene)).toEqual(["Points", "y", "key n"]);
    expect(out.model.legendSummaries()).toEqual([expect.stringMatching(/^Size shows n/)]);
  });

  it("leave to the chart's legend what a panel's legend leaves out", () => {
    const below = { place: { side: "bottom" } } as const;
    // A panel's legend lists its map's key above the map.
    const listing = build(mixed([legend({ panel: "map" }), legend({ panel: "points" })], below));
    expect(keyAt(listing.scene, "customers").y).toBeLessThan(listing.scene.panels[0]!.plot.y);
    const guides = [legend({ panel: "map", exclude: [cities_] }), legend({ panel: "points" })];
    const { scene } = build(mixed(guides, below));
    const [map, points] = scene.panels.map(({ plot }) => plot);
    // The chart's legend, below the plots, shows what no panel's legend lists.
    expect(shown(scene).filter((label) => label.startsWith("key"))).toEqual([
      "key customers",
      "key n",
    ]);
    expect(keyAt(scene, "customers").y).toBeGreaterThan(points!.y + points!.height);
    expect(keyAt(scene, "n").y).toBeLessThan(points!.y);
    expect(keyAt(scene, "n").y).toBeGreaterThan(map!.y + map!.height);
    // Unless it leaves it out too.
    const both = build(mixed(guides, { ...below, exclude: [cities_] }));
    expect(shown(both.scene)).not.toContain("key customers");
  });

  it("judge a key two panels' marks share by the marks drawn in the panel", () => {
    const sized = (id: string, panel: string) =>
      point(rows(), { x: "x", y: "y", size: "n", id, panel });
    const { scene } = build({
      panels: panels([{ id: "a" }, { id: "b" }]),
      marks: [sized("left", "a"), sized("right", "b")],
      legend: false,
      guides: [
        legend({ panel: "a", exclude: [{ mark: "left", channel: "size" }] }),
        legend({ panel: "b" }),
      ],
    });
    // One key, panel b's legend's, between the plots.
    const [a, b] = scene.panels.map(({ plot }) => plot);
    expect(shown(scene).filter((label) => label.startsWith("key"))).toEqual(["key n"]);
    expect(keyAt(scene, "n").y).toBeGreaterThan(a!.y + a!.height);
    expect(keyAt(scene, "n").y).toBeLessThan(b!.y);
  });
});

describe("restyled entries in panels", () => {
  it("take a panel's own look when the excluded first drawer is outside it", () => {
    const data = rows();
    const { scene } = build({
      panels: panels([{ id: "a" }, { id: "b" }]),
      marks: [
        line(data, { x: "x", y: "y", series: "kind", stroke: "#cc0000", id: "lines", panel: "a" }),
        point(data, { x: "x", y: "y", series: "kind", fill: "#00aa00", id: "dots", panel: "b" }),
      ],
      legend: false,
      guides: [legend({ panel: "b", exclude: [{ mark: "lines" }] })],
    });
    const entries = guidesOf(scene, "legend")[0]!.entries;
    expect(entries.map(({ label, color }) => [label, color])).toEqual([
      ["A", "#00aa00"],
      ["B", "#00aa00"],
    ]);
    for (const entry of entries) expect(entry.glyph).toBeTruthy();
  });

  it("take the look of the first mark the panel's legend leaves in that panel", () => {
    const data = rows();
    const { scene } = build({
      panels: panels([{ id: "a" }, { id: "b" }]),
      marks: [
        line(data, { x: "x", y: "y", series: "kind", stroke: "#cc0000", id: "lines", panel: "a" }),
        point(data, { x: "x", y: "y", series: "kind", fill: "#00aa00", id: "near", panel: "a" }),
        point(data, { x: "x", y: "y", series: "kind", fill: "#0000cc", id: "far", panel: "b" }),
      ],
      legend: false,
      guides: [legend({ panel: "a", exclude: [{ mark: "lines" }] }), legend({ panel: "b" })],
    });
    const [a] = guidesOf(scene, "legend").filter(({ key }) => key === "legend|0");
    expect(a!.entries.map(({ label, color }) => [label, color])).toEqual([
      ["A", "#00aa00"],
      ["B", "#00aa00"],
    ]);
  });
});

describe("refusals", () => {
  const marks = producers["map points with a size"]!.marks("cities");
  const refusal = (config: ChartConfig) => {
    try {
      build(config);
    } catch (error) {
      const { code, path, message } = error as { code: string; path: string; message: string };
      return { code, path, message };
    }
    throw new Error("expected a refusal");
  };

  contractTest(
    "legend.exclude.refused",
    () => {
      expect(refusal({ marks, legend: { exclude: [{ mark: "towns", channel: "size" }] } })).toEqual(
        {
          code: "unknown-reference",
          path: "legend.exclude[0].mark",
          message:
            'chart legend.exclude[0].mark: no mark has id "towns"; give the mark id: "towns"',
        },
      );
      expect(
        refusal({ marks, legend: { exclude: [{ mark: "cities", channel: "symbol" }] } }),
      ).toEqual({
        code: "invalid-option",
        path: "legend.exclude[0].channel",
        message:
          'chart legend.exclude[0].channel: mark "cities" has no "symbol" scale; name one it has, as channel: "series" or channel: "size" or channel: "color"',
      });
      expect(refusal({ marks, guides: [legend({ exclude: [{ scale: "sizes" }] })] })).toMatchObject(
        {
          code: "unknown-reference",
          path: "guides[0].exclude[0].scale",
        },
      );
      // Malformed references, as the spec's validator finds them.
      const spec = (exclude: unknown) => () =>
        validateSpec({
          marks: [{ type: "point", x: "x", y: "y" }],
          legend: { exclude },
        } as ChartSpec);
      expect(spec([{ mark: "m", channel: "size" }, { mark: "m" }, { scale: "s" }])).not.toThrow();
      expect(spec({ mark: "m" })).toThrow(
        "legend.exclude: expected a list of scales or marks, such as { mark, channel }",
      );
      expect(spec([{ mark: "m", scale: "s" }])).toThrow(
        "legend.exclude[0]: expected a mark's scale, { mark, channel }, or a scale's name, { scale }; not both",
      );
      expect(spec([{ mark: "m", channel: "shape" }])).toThrow(/^legend\.exclude\[0\]\.channel: /);
      expect(spec([{ channel: "size" }])).toThrow(/^legend\.exclude\[0\]/);
    },
    "references to no mark, to a channel the mark does not draw, or of no reference's shape are refused at their paths",
  );
});

describe("Novi's map", () => {
  it("leaves out its size key and keeps everything else", () => {
    const draw = (legend: StaticOptions["legend"] | undefined, color?: "region") =>
      renderToSVG({
        width: 360,
        height: 220,
        ...(legend !== undefined && { legend }),
        marks: [
          geopoint(cities(), {
            longitude: "lon",
            latitude: "lat",
            size: "customers",
            id: "cities",
            ...(color && { color }),
          }),
        ],
      });
    const texts = (out: string) =>
      [...out.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
    const exclude = { exclude: [{ mark: "cities", channel: "size" } as const] };
    expect(texts(draw(undefined))).toEqual(["customers", "100", "150", "340"]);
    expect(texts(draw(exclude))).toEqual([]);
    const same = (out: string) => out.replace(/herceg-svg-\d+/g, "svg");
    expect(same(draw(exclude))).toBe(same(draw(false)));
    // A color key, where there is one, stays.
    expect(texts(draw(exclude, "region"))).toEqual(["West", "East"]);
  });
});
