// Native titles on layout marks' items and on cells (render/layout-targets.ts,
// render/cell-targets.ts): a target per item, of what it paints, titled as
// its tooltip reads it alone; the drawing as it is without titles.
import { describe, expect } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { contour } from "../../src/marks/contour.ts";
import { gauge } from "../../src/marks/gauge.ts";
import { graph } from "../../src/marks/graph.ts";
import { hexbin } from "../../src/marks/hexbin.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { radar } from "../../src/marks/radar.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { treemap } from "../../src/marks/treemap.ts";
import type { ItemInspection } from "../../src/model/inspect.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { NO_PAGE } from "../../src/render/fallbacks.ts";
import { renderSvg } from "../../src/render/svg.ts";
import { titlesOf } from "../../src/render/titles.ts";
import { contractTest } from "../helpers/contracts.ts";

type Config = Omit<ChartConfig, "locale">;

/** `config` drawn plain and with titles, and its model; `prepare` runs once it has drawn. */
function render(config: Config, prepare?: (model: ChartModel) => void) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", legend: false, ...config },
    NO_PAGE,
    staticCompilers(),
  );
  model.setSize(400, 300, 1);
  if (prepare) {
    model.scene(estimateText);
    prepare(model);
  }
  const plain = renderSvg(model.scene(estimateText), { idPrefix: "t" });
  const { scene, titles } = titlesOf(model, estimateText);
  return { plain, titled: renderSvg(scene, { idPrefix: "t", titles }), model };
}

/** The titles in `svg`, in order, unescaped. */
const titles = (svg: string) =>
  [...svg.matchAll(/<title>([^<]*)<\/title>/g)].map(([, text]) =>
    text!.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code))),
  );

/** Every target in `svg`: a path, or a group of paths, with its title. */
const targets = (svg: string) =>
  svg.match(
    /<(path|g)\b[^>]*pointer-events="all"><title>[^<]*<\/title>(?:<path [^>]*\/>)*<\/\1>/g,
  ) ?? [];

/** `svg` without its titled targets. */
const untargeted = (svg: string) => targets(svg).reduce((out, t) => out.replace(t, ""), svg);

/** The target titled `title` in `svg`, as its first line, or the first after its heading, starts. */
const targetOf = (svg: string, title: string) =>
  targets(svg).find((target) =>
    [`<title>${title}`, `\n${title}`, `&#10;${title}`].some((start) => target.includes(start)),
  );

/**
 * What the tooltip of the one-panel chart of `model` says, a line each,
 * with the pointer `dx`, `dy` pixels from (x, y): its heading, then its points.
 */
function readAt(model: ChartModel, x: number, y: number, dx = 0, dy = 0): string[] {
  const inspector = model.inspectorOf("")!;
  const { frame } = inspector.marks[0]!;
  const reading = inspector.inspect(frame.x.map(x) + dx, frame.y.map(y) + dy, "nearest")!;
  return [reading.label, ...reading.points.map((p) => `${p.label}: ${p.text}`)];
}

const sales = table({
  region: ["N", "N", "S", "S"],
  country: ["a", "b", "c", "d"],
  revenue: [1, 2, 3, 4],
});
const flows = table({ from: ["A", "A", "B", "A"], to: ["B", "C", "C", "D"], v: [3, 1, 2, 2] });
const links = table({ a: ["x", "y", "x", "z"], b: ["y", "z", "z", "x"], w: [1, 2, 3, 4] });
const scores = table({
  skill: ["s", "p", "r", "s", "p", "r"],
  score: [1, 2, 3, 3, 2, 1],
  player: ["a", "a", "a", "b", "b", "b"],
});
const points = table({ x: [1, 2, 2, 3, 7, 8], y: [1, 1, 2, 3, 8, 9] });
/** Distances from (4, 4) on a 9 by 9 grid: rings of contours around its middle. */
const field = (() => {
  const [x, y, v]: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < 9; i++)
    for (let j = 0; j < 9; j++) {
      x.push(i);
      y.push(j);
      v.push(Math.hypot(i - 4, j - 4));
    }
  return table({ x, y, v });
})();

describe("titles on layout marks and cells", () => {
  contractTest("svg.titles.layouts", () => {
    // Each item titled as its tooltip reads it alone, once: nodes and
    // links, a gauge's value, a radar's values with dots or without.
    const drilled = (model: ChartModel) => model.items!.setDrillRoot(["S"]);
    const tree = { path: ["region", "country"], value: "revenue" } as const;
    const cases: [string, Config["marks"][number], string[], typeof drilled?][] = [
      [
        "treemap",
        treemap(sales, tree),
        [
          "revenue\nS: 7 (70%)",
          "revenue\nS / d: 4 (40%)",
          "revenue\nS / c: 3 (30%)",
          "revenue\nN: 3 (30%)",
          "revenue\nN / b: 2 (20%)",
          "revenue\nN / a: 1 (10%)",
        ],
      ],
      [
        "sunburst",
        sunburst(sales, tree),
        [
          "revenue\nS: 7 (70%)",
          "revenue\nS / d: 4 (40%)",
          "revenue\nS / c: 3 (30%)",
          "revenue\nN: 3 (30%)",
          "revenue\nN / b: 2 (20%)",
          "revenue\nN / a: 1 (10%)",
        ],
      ],
      [
        "drilled sunburst",
        sunburst(sales, tree),
        ["revenue\nS: 7", "revenue\nS / d: 4 (57.1% in S)", "revenue\nS / c: 3 (42.9% in S)"],
        drilled,
      ],
      [
        "sankey",
        sankey(flows, { source: "from", target: "to", value: "v" }),
        [
          "v\nA → B: 3",
          "v\nA → C: 1",
          "v\nA → D: 2",
          "v\nB → C: 2",
          "v\nA: 6 out",
          "v\nB: 3 in, 2 out",
          "v\nC: 3 in",
          "v\nD: 2 in",
        ],
      ],
      [
        "graph",
        graph(links, { source: "a", target: "b", value: "w", directed: true }),
        [
          "w\nx → y: 1",
          "w\ny → z: 2",
          "w\nx → z: 3",
          "w\nz → x: 4",
          "w\nx: 3 links, w 4 in, 4 out",
          "w\ny: 2 links, w 1 in, 2 out",
          "w\nz: 3 links, w 5 in, 4 out",
        ],
      ],
      [
        "gauge",
        gauge(table({ cpu: [42] }), { value: "cpu", bands: [{ to: 70 }, { to: 100 }] }),
        ["cpu\ncpu: 42 of 0 to 100"],
      ],
      ...([true, false] as const).map((dots): (typeof cases)[number] => [
        `radar${dots ? "" : " without dots"}`,
        radar(scores, { category: "skill", value: "score", series: "player", points: dots }),
        [
          "score\na: s: 1 (of 0 to 3)",
          "score\na: p: 2 (of 0 to 3)",
          "score\na: r: 3 (of 0 to 3)",
          "score\nb: s: 3 (of 0 to 3)",
          "score\nb: p: 2 (of 0 to 3)",
          "score\nb: r: 1 (of 0 to 3)",
        ],
      ]),
    ];
    for (const [name, mark, expected, prepare] of cases) {
      const { plain, titled, model } = render({ marks: [mark] }, prepare);
      expect(titles(titled), name).toEqual(expected);
      expect(targets(titled), name).toHaveLength(expected.length);
      expect(untargeted(titled), name).toBe(plain);
      // As the chart inspects each item: every item it reads is titled.
      const read: string[] = [];
      for (let key = model.items?.stepItem(undefined, 1); key && !read.includes(key); )
        [read[read.length], key] = [key, model.items?.stepItem(key, 1)];
      expect(read, name).toHaveLength(expected.length);
    }
  });

  contractTest("svg.titles.cells", () => {
    // 2D bins and hexagons by their place and count, each read as the
    // keyboard reads it; contour bands and levels by the values they stand
    // for, without the heading that names where the pointer is along them.
    const cases: [string, Config["marks"][number], string[]][] = [
      [
        "2D histogram",
        histogram(points, { x: "x", y: "y", bins: 3 }),
        ["1\nx 0 – 2, y 0 – 5: 1", "3\nx 2 – 4, y 0 – 5: 3", "7\nx 6 – 8, y 5 – 10: 2"],
      ],
      [
        // Color by color, as they paint, neighbors' hairlines over each other.
        "hexbin",
        hexbin(points, { x: "x", y: "y" }),
        [
          "1\nx 1, y 1: 1",
          "2.05\nx 2.05, y 1: 1",
          "2.05\nx 2.05, y 2.04: 1",
          "6.95\nx 6.95, y 7.96: 1",
          "8\nx 8, y 9: 1",
          "3.01\nx 3.01, y 2.91: 1",
        ],
      ],
      [
        "contour lines",
        contour(field, { x: "x", y: "y", color: "v", thresholds: [1, 2, 3] }),
        ["v: 1", "v: 2", "v: 3"],
      ],
      [
        "contour bands",
        contour(field, { x: "x", y: "y", color: "v", variant: "bands", thresholds: [1, 2, 3] }),
        ["v: 1 – 2", "v: 2 – 3"],
      ],
    ];
    for (const [name, mark, expected] of cases) {
      const { plain, titled } = render({ marks: [mark] });
      expect(titles(titled), name).toEqual(expected);
      expect(targets(titled), name).toHaveLength(expected.length);
      expect(untargeted(titled), name).toBe(plain);
    }
    // A band is its region with its own holes, filled even-odd as drawn: a
    // ring around the middle, the band inside it its hole.
    const { titled } = render({
      marks: [
        contour(field, { x: "x", y: "y", color: "v", variant: "bands", thresholds: [1, 2, 3] }),
      ],
    });
    const ring = targetOf(titled, "v: 2 – 3")!;
    expect(ring).toContain('fill-rule="evenodd"');
    expect(ring.match(/M/g)).toHaveLength(2);
    // Polygons' outlines take the pointer with their joins round, as drawn.
    expect(ring).toContain('stroke-linejoin="round"');
    const hexagons = targets(render({ marks: [hexbin(points, { x: "x", y: "y" })] }).titled);
    for (const target of hexagons) expect(target).toContain('stroke-linejoin="round"');

    // A title says what the tooltip says anywhere in its item: a bin's and
    // a hexagon's heading is their place, wherever the pointer is in them.
    const bins = render({ marks: [histogram(points, { x: "x", y: "y", bins: 3 })] });
    expect(titles(bins.titled)).toContain("3\nx 2 – 4, y 0 – 5: 3");
    for (const [x, y] of [
      [2.5, 1],
      [3.5, 4],
    ])
      expect(readAt(bins.model, x!, y!)).toEqual(["3", "x 2 – 4, y 0 – 5: 3"]);
    const hexed = render({ marks: [hexbin(points, { x: "x", y: "y" })] });
    expect(titles(hexed.titled)).toContain("8\nx 8, y 9: 1");
    for (const [dx, dy] of [
      [0, 0],
      [2, -1],
      [-1, 2],
    ])
      expect(readAt(hexed.model, 8, 9, dx, dy)).toEqual(["8", "x 8, y 9: 1"]);
    // A contour's heading follows the pointer along it; its title is the
    // rest, which every reading of it shares.
    for (const [variant, title, at] of [
      ["bands", "v: 2 – 3", [4, 6.5, 6.5, 4]],
      ["lines", "v: 2", [4, 6, 6, 4]],
    ] as const) {
      const { titled, model } = render({
        marks: [contour(field, { x: "x", y: "y", color: "v", variant, thresholds: [1, 2, 3] })],
      });
      expect(titles(titled)).toContain(title);
      const [first, second] = [readAt(model, at[0], at[1]), readAt(model, at[2], at[3])];
      expect([first[0], second[0]]).toEqual([String(at[0]), String(at[2])]);
      expect([first.slice(1), second.slice(1)]).toEqual([[title], [title]]);
    }
  });

  contractTest("svg.titles.layouts.paint", () => {
    const tree = { path: ["region", "country"], value: "revenue" } as const;
    // A treemap's regions, unfilled above the level its colors name, take
    // no pointer; filled, each comes before the tiles drawn over it.
    const colored = render({ marks: [treemap(sales, { ...tree, color: "country" })] }).titled;
    expect(titles(colored).map((title) => title.split("\n")[1]!.split(":")[0])).toEqual([
      "S / d",
      "S / c",
      "N / b",
      "N / a",
    ]);
    const plain = titles(render({ marks: [treemap(sales, tree)] }).titled);
    expect(plain.indexOf("revenue\nS: 7 (70%)")).toBeLessThan(
      plain.indexOf("revenue\nS / d: 4 (40%)"),
    );
    // Filled with no opacity is unpainted too: branches see-through, or
    // every node, a drilled sunburst's middle with them.
    const leaves = render({ marks: [treemap(sales, { ...tree, branch: { fillOpacity: 0 } })] });
    expect(titles(leaves.titled).map((title) => title.split("\n")[1]!.split(":")[0])).toEqual([
      "S / d",
      "S / c",
      "N / b",
      "N / a",
    ]);
    expect(
      targets(render({ marks: [treemap(sales, { ...tree, fillOpacity: 0 })] }).titled),
    ).toEqual([]);
    const clear = render(
      { marks: [sunburst(sales, { ...tree, fillOpacity: 0, labels: false })] },
      (model) => model.items!.setDrillRoot(["S"]),
    );
    expect(targets(clear.titled)).toEqual([]);
    // Tree nodes filled with no color paint nothing either: leaves of
    // "none", or every node of a sunburst clear, its drilled middle too.
    const framed = render({
      marks: [treemap(sales, { ...tree, leaf: { fill: "none" }, labels: false })],
    });
    expect(titles(framed.titled).map((title) => title.split("\n")[1]!.split(":")[0])).toEqual([
      "S",
      "N",
    ]);
    const see = render(
      {
        marks: [
          sunburst(sales, {
            ...tree,
            leaf: { fill: "transparent" },
            branch: { fill: "rgba(0, 0, 0, 0)" },
            labels: false,
          }),
        ],
      },
      (model) => model.items!.setDrillRoot(["S"]),
    );
    expect(targets(see.titled)).toEqual([]);
    // Each tile's target is the path its tile paints, number for number:
    // its box in single precision, as drawn.
    const tiles = render({
      marks: [
        // The edge between them at 256.05 pixels, 256.0499... in single precision.
        treemap(table({ name: ["a", "b"], v: [248.05, 135.95] }), {
          path: ["name"],
          value: "v",
          gap: 0,
          sort: "input",
          labels: false,
        }),
      ],
    });
    expect(targets(tiles.titled)).toHaveLength(2);
    for (const target of targets(tiles.titled))
      expect(tiles.plain).toContain(target.match(/ d="([^"]+)"/)![1]!);
    // A tile too thin for tenths of a pixel keeps its exact size, as drawn
    // (single precision there).
    const thin = render({
      marks: [
        treemap(table({ name: ["big", "small"], v: [1_000_000, 1] }), {
          path: ["name"],
          value: "v",
          gap: 0,
          labels: false,
        }),
      ],
    });
    const sliver = targetOf(thin.titled, "small: 1")!;
    const width = sliver.match(/ d="M[^h]+h([^v]+)v/)![1]!;
    expect(Number(width)).toBeGreaterThan(0);
    expect(Number(width)).toBeLessThan(0.05);
    const drawn = thin.plain.match(/ d="M[^h]+h(0\.0[^v]+)v/)![1]!;
    expect(width).toBe(drawn);
    // So does a 2D bin thinner than that: its cells are drawn exact then.
    const narrow = render({
      marks: [
        histogram(table({ x: [0.0000005, 0.5], y: [0.5, 0.5] }), {
          x: "x",
          y: "y",
          bins: { x: [0, 0.000001, 1], y: [0, 1] },
        }),
      ],
    });
    const [x0, x1] = targets(narrow.titled)[0]!
      .match(/ d="M([^ ]+) [^H]+H([^V]+)V/)!
      .slice(1);
    expect(Number(x1) - Number(x0)).toBeGreaterThan(0);
    expect(Number(x1) - Number(x0)).toBeLessThan(0.01);
    expect(narrow.plain).toContain(`x="${x0}"`);
    // A sunburst's sectors are their outlines, gaps left out; a drilled
    // one's middle, its root, the disc it paints.
    const ring = render({ marks: [sunburst(sales, tree)] }, (model) =>
      model.items!.setDrillRoot(["S"]),
    );
    const root = ring.model.inspectItem(
      ring.model.items!.stepItem(undefined, 1)!,
    ) as ItemInspection;
    expect(root.points[0]!.label).toBe("S");
    expect(targets(ring.titled)[0]).toContain(` d="${root.outline}"`);
    for (const key of [
      ring.model.items!.stepItem(root.key, 1)!,
      ring.model.items!.stepItem(root.key, 2)!,
    ])
      expect(ring.titled).toContain(
        ` d="${(ring.model.inspectItem(key) as ItemInspection).outline}"`,
      );
    // A Sankey diagram's links, each its band, then its nodes over their ends.
    const diagram = render({
      marks: [sankey(flows, { source: "from", target: "to", value: "v" })],
    });
    const bands = targets(diagram.titled);
    expect(bands.slice(0, 4).every((band) => / d="M[^"]*C/.test(band))).toBe(true);
    expect(bands.slice(4).every((node) => / d="M[^"]*Z"/.test(node))).toBe(true);
    // A directed network's links each paint their arrowhead; a link with
    // one back bows, its curve and its arrowhead one target, stroked alone.
    const network = render({
      marks: [graph(links, { source: "a", target: "b", directed: true, labels: false })],
    }).titled;
    const bowed = targetOf(network, "x → z")!;
    expect(bowed).toMatch(/^<g [^>]*><title>[^<]*<\/title><path d="M[^"]*Q[^"]*(M[^"]*L[^"]*){2}"/);
    expect(bowed).toContain('stroke-width="1" pointer-events="stroke"');
    const straight = targetOf(network, "x → y")!;
    expect(straight.match(/ d="([^"]*)"/)![1]!.match(/M/g)).toHaveLength(3);
    // Nodes, their circles and rings, over the links.
    expect(
      titles(network)
        .slice(4)
        .map((title) => title.split("\n")[1]),
    ).toEqual(["x: 3 links", "y: 2 links", "z: 3 links"]);
    // A gauge's dial, the track and the value along it, and its two bands.
    const dial = render({
      marks: [gauge(table({ cpu: [42] }), { value: "cpu", bands: [{ to: 70 }, { to: 100 }] })],
    }).titled;
    expect(targets(dial)[0]!.match(/Z/g)).toHaveLength(4);
    // A radar's dots; without them, a circle around each value.
    const radius = (svg: string) => [
      ...new Set(targets(svg).map((target) => target.match(/a([\d.]+) /)![1])),
    ];
    const spokes = { category: "skill", value: "score", series: "player" } as const;
    expect(radius(render({ marks: [radar(scores, spokes)] }).titled)).toEqual(["3"]);
    expect(radius(render({ marks: [radar(scores, { ...spokes, points: false })] }).titled)).toEqual(
      ["5"],
    );
  });

  contractTest("svg.titles.layouts.content", () => {
    // Names escaped as XML; a tree's heading and content as its tooltip writes them.
    const named = table({
      region: ['<north> & "south"', "it's"],
      revenue: [3, 1],
      note: ["a < b", "c"],
    });
    const { plain, titled } = render({
      marks: [
        treemap(named, {
          path: ["region"],
          value: "revenue",
          tooltip: { heading: ["Region ", { path: true }], content: [{ field: "note" }] },
        }),
      ],
    });
    expect(titles(titled)).toEqual(['Region <north> & "south"\na < b', "Region it's\nc"]);
    expect(titled).toContain("Region &#60;north&#62; &#38; &#34;south&#34;");
    expect(untargeted(titled)).toBe(plain);
    // The chart's `heading: false` leaves headings out.
    const bare = render({
      tooltip: { heading: false },
      marks: [gauge(table({ cpu: [42] }), { value: "cpu" })],
    });
    expect(titles(bare.titled)).toEqual(["cpu: 42 of 0 to 100"]);
    // Hidden items take no pointer: a radar's series the legend hides, a tree's group.
    const hidden = render(
      { marks: [radar(scores, { category: "skill", value: "score", series: "player" })] },
      (model) => model.hidden.add(model.legendEntries().find(({ label }) => label === "b")!.key),
    );
    expect(titles(hidden.titled).map((title) => title.split(":")[0])).toEqual([
      "score\na",
      "score\na",
      "score\na",
    ]);
    const pruned = render(
      { marks: [treemap(sales, { path: ["region", "country"], value: "revenue" })] },
      (model) => model.hidden.add(model.legendEntries().find(({ label }) => label === "N")!.key),
    );
    expect(titles(pruned.titled).every((title) => title.includes("\nS"))).toBe(true);
  });

  contractTest("svg.titles.layouts.budget", () => {
    // 5,000 tiles are written; one more refuses the export, as do more
    // hexagons, as with every mark.
    const tiles = (count: number) =>
      render({
        marks: [
          treemap(table({ c: Array.from({ length: count }, (_, i) => `c${i}`) }), {
            path: ["c"],
            labels: false,
          }),
        ],
      });
    expect(targets(tiles(5000).titled)).toHaveLength(5000);
    expect(() => tiles(5001)).toThrow(/^chart tooltip: titles in SVG go on at most 5000 items/);
    const spread = table({
      x: Float64Array.from({ length: 6000 }, (_, i) => i % 100),
      y: Float64Array.from({ length: 6000 }, (_, i) => Math.floor(i / 100)),
    });
    expect(() => render({ marks: [hexbin(spread, { x: "x", y: "y", bins: 90 })] })).toThrow(
      /^chart tooltip: titles in SVG go on at most 5000 items/,
    );
  });
});
