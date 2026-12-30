import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "src");
// What grid cells draw with of charts' drawing: symbols' shapes, which import
// nothing (symbol cells, grid/cells.ts), and lines' paths, which write path
// data without a page (sparklines, grid/sparklines.ts).
const DRAWN = ["symbol-shapes.ts", "line.ts", "markup.ts"].map((file) => join(SRC, "draw", file));
// The chart engine must run without a DOM (servers, workers, Python exports).
const CORE = [
  "data",
  "encoding",
  "fields",
  "geo",
  "grid",
  "scale",
  "format",
  "lod",
  "marks",
  "model",
  "options",
  "scene",
  "spec",
  "three",
];
// The formats the lazy chunks write with, which they share.
const FORMATS = ["format/patterns.ts", "format/units.ts"];
// Keys' layout, which takes the text helpers it uses: bars' keys and display
// colors' come from the lazy chunks, points' and contours' from the marks,
// whose charts get it in a chunk of its own.
const KEYS = "marks/key-legend.ts";
// CSS's color names, for heatmaps' display colors; static output reads them
// too, live charts' first chunks not.
const COLOR_NAMES = "scale/color-names.ts";
// The display code (fields/compile.ts): what a chart loads for field displays
// and series named by parts, in a chunk of its own.
const DISPLAYS = [
  "fields/compile.ts",
  "fields/chart.ts",
  "fields/rules.ts",
  "fields/display.ts",
  "fields/check.ts",
  "fields/colors.ts",
  "fields/links.ts",
  "format/intl-options.ts",
  "guides/fields.ts",
  "marks/features/item-legends.ts",
  "marks/features/label-displays.ts",
  "marks/features/names.ts",
];
const DOM = /\b(document|window|HTMLElement|SVGElement|requestAnimationFrame|getComputedStyle)\b/;

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)],
  );
}

describe("architecture", () => {
  // A live chart loads the guide compiler when a configuration needs it. A
  // module both imported would move out of the chart's first chunk into a
  // chunk of its own (esbuild's splitting), so the compiler is handed what
  // it uses of the chart's code (GUIDE_KIT) and imports only types from it.
  // Legend swatches draw symbols with the markers' code, which the feature
  // compiler loads too: a chunk of the two compilers' own. The guide
  // functions (guides/options.ts: `axis`, `legend`, `colorbar`) check their
  // options as the chart does, with the chart's code: the compiler takes
  // only their types.
  it("the guide compiler imports only types from the chart's modules", () => {
    const shared = [
      ...FORMATS,
      "marks/features/markers.ts",
      "draw/symbol-shapes.ts",
      "layout/block.ts",
    ];
    const chartSide = ["guides/fields.ts", "guides/options.ts"].map((file) => join(SRC, file));
    const own = (path: string) =>
      (path.startsWith(join(SRC, "guides")) && !chartSide.includes(path)) ||
      shared.some((file) => path === join(SRC, file));
    for (const file of [
      ...files(join(SRC, "guides")).filter((file) => !chartSide.includes(file)),
      ...FORMATS.map((file) => join(SRC, file)),
    ]) {
      const source = readFileSync(file, "utf8");
      for (const [, path] of source.matchAll(/^import (?!type )[^;]*?from "([^"]+)"/gm))
        expect(own(resolve(dirname(file), path!)), `${file} imports ${path}`).toBe(true);
    }
  });

  // Mounted charts load the full check of options (options/check.ts) once
  // they mount, by the same rule: it is handed what it uses of the chart's
  // code (refuse.ts `REFUSAL`) and imports only its lists, their search,
  // and the shared checks of marks' axis values and of axes' types.
  it("the full check of options imports only types from the chart's modules", () => {
    const own = [
      "check.ts",
      "keys.ts",
      "messages.ts",
      "misfit.ts",
      "mark-axis.ts",
      "axis-type.ts",
      "elsewhere.ts",
      "format-here.ts",
    ].map((file) => join(SRC, "options", file));
    for (const file of own)
      for (const [, path] of readFileSync(file, "utf8").matchAll(
        /^(?:import|export) (?!type )[^;]*?from "([^"]+)"/gm,
      ))
        expect(own.includes(resolve(dirname(file), path!)), `${file} imports ${path}`).toBe(true);
  });

  // The display code loads only for charts that give fields or name series
  // by parts: the compilers take it from the chart, importing only its
  // types, and it imports only types from the chart's and the compilers'
  // modules but their formats and keys' layout, and what to write for a
  // format given as text, which the full check of options, as late, says
  // too. The tooltip content checks
  // its fields' formats with the Intl option lists alone, so it brings none
  // of it.
  it("the display code is a chunk of its own, which the compilers import only types of", () => {
    const displays = DISPLAYS.map((file) => join(SRC, file));
    const runtime = (file: string) =>
      [...readFileSync(file, "utf8").matchAll(/^import (?!type )[^;]*?from "([^"]+)"/gm)].map(
        ([, path]) => resolve(dirname(file), path!),
      );
    for (const file of displays)
      for (const path of runtime(file))
        expect(
          displays.includes(path) ||
            [...FORMATS, KEYS, COLOR_NAMES, "options/format-here.ts"].some(
              (one) => path === join(SRC, one),
            ),
          `${file} imports ${path}`,
        ).toBe(true);
    for (const file of [
      ...files(join(SRC, "guides")),
      ...files(join(SRC, "marks/features")),
      join(SRC, "dom/tooltip-content.ts"),
    ].filter((file) => !displays.includes(file)))
      for (const path of runtime(file))
        expect(
          !displays.includes(path) || path.endsWith("intl-options.ts"),
          `${file} imports ${path}`,
        ).toBe(true);
    const chart = runtime(join(SRC, "dom/chart.ts"));
    expect(chart.filter((path) => displays.includes(path))).toEqual([]);
  });

  // The feature compiler follows the same rule. What it imports besides its
  // own modules no line chart's module imports: expression compilation (the
  // builders `col` and `when` are data/expr.ts), channels' compilation,
  // scales, and rank tests (encoding/), symbols' names and shapes, automatic
  // padding's solver (for lines' markers), the guide compiler's pattern
  // formats, what channels draw (`outputProblem`), the placement of labels
  // following series, of text blocks, and of text by its baseline, and the
  // boxes bars' labels that hide keep apart by (layout/label-boxes.ts),
  // the panel placer bars' labels in overlap groups are placed by
  // (layout/placer.ts, which annotations import too), keys' layout, and the
  // slots marks sharing a category axis stand in.
  // Charts that import these themselves (grids the first two, points
  // symbols, padding, and keys, bars and box plots the slots) get them in a
  // chunk of their own.
  // Colors are told from names through the kit (FeatureKit.isColor).
  it("the feature compiler imports only types from the line chart's modules", () => {
    const features = join(SRC, "marks/features");
    const allowed = [
      ...FORMATS,
      KEYS,
      "data/expression.ts",
      "encoding/category-scales.ts",
      "encoding/channel-scales.ts",
      "encoding/channels.ts",
      "encoding/ranks.ts",
      "draw/symbol-shapes.ts",
      "spec/symbols.ts",
      "model/clearance.ts",
      "spec/channels.ts",
      "layout/attached.ts",
      "layout/baseline.ts",
      "layout/block.ts",
      "layout/label-boxes.ts",
      "layout/placer.ts",
      "draw/text-items.ts",
      "marks/band-slots.ts",
    ].map((path) => join(SRC, path));
    // Its modules of the display code import the rest of it (see below).
    const displays = DISPLAYS.map((path) => join(SRC, path));
    for (const file of files(features)) {
      const source = readFileSync(file, "utf8");
      for (const [, path] of source.matchAll(/^import (?!type )[^;]*?from "([^"]+)"/gm)) {
        const target = resolve(dirname(file), path!);
        expect(
          target.startsWith(features) ||
            allowed.includes(target) ||
            (displays.includes(file) && displays.includes(target)),
          `${file} imports ${path}`,
        ).toBe(true);
      }
    }
    const runtime = (file: string) =>
      [
        ...readFileSync(join(SRC, file), "utf8").matchAll(
          /^(?:import|export) (?!type )[^;]*?from "([^"]+)"/gm,
        ),
      ].map(([, path]) => resolve(dirname(join(SRC, file)), path!));
    for (const file of ["index.ts", "draw/text.ts", "draw/symbols.ts"])
      expect(
        runtime(file).filter(
          (path) => allowed.includes(path) && !/(symbol-shapes|spec\/symbols)\.ts$/.test(path),
        ),
        file,
      ).toEqual([]);
  });

  // What moves custom marks' values (dom/value-custom.ts) loads only for
  // charts with custom marks that animate values: value transitions load
  // it, importing only its types, and it imports only types itself. Value
  // transitions take their easing from the view transitions they load
  // beside, importing only their types too: a module both imported would
  // move into a chunk of its own, which both would then load.
  it("value transitions load custom marks' motion apart, and import only types of the view transitions", () => {
    const runtime = (file: string) =>
      [
        ...readFileSync(file, "utf8").matchAll(
          /^(?:import|export) (?!type )[^;]*?from "([^"]+)"/gm,
        ),
      ].map(([, path]) => resolve(dirname(file), path!));
    const custom = join(SRC, "dom/value-custom.ts");
    const values = join(SRC, "dom/value-transition.ts");
    expect(runtime(custom)).toEqual([]);
    expect(runtime(values)).not.toContain(join(SRC, "dom/transition.ts"));
    for (const file of files(SRC)) {
      expect(runtime(file), `${file} imports value-custom.ts`).not.toContain(custom);
      const loads = [...readFileSync(file, "utf8").matchAll(/\bimport\("([^"]+)"\)/g)].map(
        ([, path]) => resolve(dirname(file), path!),
      );
      if (loads.includes(custom)) expect(file, "loads value-custom.ts").toBe(values);
    }
  });

  // The interaction controller and value transitions load after a chart's
  // first chunk; what they use of the chart's own value axes comes in the
  // kits the chart hands them. Importing the model, or the helpers both
  // use, would move those into chunks of their own, which compress worse.
  it("the interaction controller, value transitions, and selected rows import only types of the model and its value axes", () => {
    const runtime = (file: string) =>
      [
        ...readFileSync(file, "utf8").matchAll(
          /^(?:import|export) (?!type )[^;]*?from "([^"]+)"/gm,
        ),
      ].map(([, path]) => resolve(dirname(file), path!));
    const first = ["model/model.ts", "model/value-axes.ts", "marks/value-axis.ts", "dom/chart.ts"];
    for (const lazy of ["dom/interaction.ts", "dom/value-transition.ts", "model/selected-rows.ts"])
      for (const module of first)
        expect(runtime(join(SRC, lazy)), `${lazy} imports ${module}`).not.toContain(
          join(SRC, module),
        );
  });

  // Marks import their drawings, so drawings must load and write SVG without
  // a DOM. Canvas painting reaches the DOM only through the canvas it is
  // handed (rasters fall back to creating a canvas in its document).
  it("src/draw renders SVG without a DOM and paints only through its canvas", () => {
    for (const file of files(join(SRC, "draw"))) {
      const source = readFileSync(file, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      expect(DOM.test(source), `${file} uses a DOM global`).toBe(false);
      expect(/from "\.\.\/(dom|render)\//.test(source), `${file} imports browser code`).toBe(false);
      const reaches = source.match(/[\w.]*ownerDocument/g) ?? [];
      for (const reach of reaches)
        expect(reach, `${file} reaches the DOM other than through its canvas`).toBe(
          "context.canvas.ownerDocument",
        );
    }
  });

  // PDF export runs wherever the engine does, including the JavaScript engine
  // embedded in Python, which has no DOM or web APIs such as TextEncoder.
  it("PDF export uses no DOM or web APIs", () => {
    const render = join(SRC, "render");
    const modules = ["pdf.ts", "pdf-document.ts", "pdf-paper.ts", "pdf-fonts.ts", "deflate.ts"];
    for (const file of [
      join(SRC, "pdf.ts"),
      join(SRC, "scale/css-color.ts"),
      join(SRC, "draw/svg-path.ts"),
      ...modules.map((name) => join(render, name)),
    ]) {
      const source = readFileSync(file, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      // Types (the chart handle a mounted chart's export takes) load no code.
      const imports = [...source.matchAll(/^import (?!type )[^;]*?from "([^"]+)"/gm)].map(
        ([, path]) => path!,
      );
      const code = source.replace(/from "[^"]+"/g, "");
      expect(DOM.test(code), `${file} uses a DOM API`).toBe(false);
      expect(/\b(TextEncoder|btoa|atob|Blob|CompressionStream)\b/.test(code), file).toBe(false);
      for (const path of imports)
        expect(path, `${file} imports browser code`).not.toMatch(/\/dom\//);
    }
  });

  // `herceg/grid/model` runs without a DOM (servers, workers, tests in Node):
  // nothing it imports, however indirectly, may reach browser code.
  it("herceg/grid/model imports only DOM-free modules", () => {
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      // Types load no code.
      for (const [, path] of source.matchAll(
        /^(?:import|export) (?!type )[^;]*?from "(\.[^"]+)"/gm,
      ))
        visit(resolve(dirname(file), path!));
    };
    visit(join(SRC, "grid", "model.ts"));
    for (const file of seen) {
      const directory = file.slice(SRC.length + 1).split("/")[0]!;
      // Symbol cells and sparklines draw shapes and paths as charts do.
      if (DRAWN.includes(file)) continue;
      expect(CORE, `herceg/grid/model reaches ${file}`).toContain(directory);
    }
  });

  // Grids compile their looks with the code charts share (encoding/), not
  // charts' own: nothing a grid entry loads, however indirectly, is a mark's
  // or a shape's.
  it("grids load no code of marks or shapes", () => {
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      // Types load no code.
      for (const [, path] of source.matchAll(
        /^(?:import|export) (?!type )[^;]*?from "(\.[^"]+)"/gm,
      ))
        visit(resolve(dirname(file), path!));
    };
    for (const entry of ["grid.ts", "grid-pivot.ts", "grid-remote.ts"]) visit(join(SRC, entry));
    for (const file of seen)
      if (!DRAWN.includes(file))
        expect(file.slice(SRC.length + 1), "a grid entry loads it").not.toMatch(/^(marks|draw)\//);
  });

  // Static exports leave a chart's street map out (`basemap`) and fetch
  // nothing: what they load, however indirectly and also on demand, is
  // the geo code that checks the option and projects the marks, and no
  // module that reaches the network or loads images. The PNG encoder's
  // image is its own SVG, from a blob. The tile layer is loaded by the
  // geo family's one loader (`MapBase.underlay`), which only a mounted chart
  // calls.
  it("static exports load no tile code and reach no network", () => {
    const TILES = join(SRC, "dom/tile-layer.ts");
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      for (const [, path] of source.matchAll(
        /^(?:import|export) (?!type )[^;]*?from "(\.[^"]+)"/gm,
      ))
        visit(resolve(dirname(file), path!));
      for (const [, path] of source.matchAll(/\bimport\(\s*"(\.[^"]+)"\s*\)/g)) {
        const target = resolve(dirname(file), path!);
        if (target === TILES) expect(file, "loads the tile layer").toBe(join(SRC, "marks/geo.ts"));
        else visit(target);
      }
      expect(/\bbasemap\b[!?]*\.underlay\b/.test(source), `${file} loads the tile layer`).toBe(
        false,
      );
    };
    const entries = [
      "render/static.ts",
      "render/omissions.ts",
      "render/snapshot.ts",
      "pdf.ts",
      "image.ts",
      "spec/load.ts",
      "marks/geopoint.ts",
      "marks/geoshape.ts",
    ];
    for (const entry of entries) visit(join(SRC, entry));
    // Python's exports, in its embedded engine and in notebooks.
    visit(join(SRC, "../../../python/js/static.ts"));
    expect(seen.has(join(SRC, "geo/basemap.ts")), "the option's check is reached").toBe(true);
    expect(seen.has(join(SRC, "marks/geo.ts")), "the geo family is reached").toBe(true);
    expect(seen.has(TILES)).toBe(false);
    // Only the mounted chart calls the loader, and only the geo family has it.
    for (const file of files(SRC)) {
      const source = readFileSync(file, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      if (/\bbasemap\b[!?]*\.underlay\b/.test(source))
        expect(file, "calls the tile loader").toBe(join(SRC, "dom/chart.ts"));
      if (/\bimport\(\s*"[^"]*tile-layer\.ts"\s*\)/.test(source))
        expect(file, "imports the tile layer").toBe(join(SRC, "marks/geo.ts"));
    }
    const geo = [...seen].filter((file) => file.startsWith(join(SRC, "geo/")));
    for (const file of geo)
      expect(
        [
          "basemap.ts",
          "clip.ts",
          "project.ts",
          "projection.ts",
          "shape-index.ts",
          "shapes.ts",
          "underlay.ts",
        ],
        `a static export loads ${file}`,
      ).toContain(file.slice(join(SRC, "geo/").length));
    const reaching =
      /\bfetch\(|XMLHttpRequest|new Image\b|createElement\(\s*"img"|createElementNS\([^)]*"image"|WebSocket|EventSource|sendBeacon/;
    for (const file of seen) {
      const source = readFileSync(file, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      const found = source.match(reaching)?.[0];
      if (file === join(SRC, "image/raster.ts")) expect(found).toBe('createElement("img"');
      else expect(found, `${file} reaches the network or loads images`).toBeUndefined();
    }
  });

  // The tile planner and the option's check are pure: no page, no clock, no I/O.
  it("geo/tiles.ts imports only types, and geo/basemap.ts closest names", () => {
    for (const [file, allowed] of [
      ["geo/tiles.ts", []],
      ["geo/basemap.ts", ["../options/closest.ts"]],
    ] as const) {
      const source = readFileSync(join(SRC, file), "utf8").replace(
        /\/\/.*$|\/\*[\s\S]*?\*\//gm,
        "",
      );
      const imports = [...source.matchAll(/^import (?!type )[^;]*?from "([^"]+)"/gm)].map(
        ([, path]) => path!,
      );
      expect(imports, file).toEqual(allowed);
      expect(DOM.test(source), `${file} uses a DOM global`).toBe(false);
      expect(/\b(performance|Date\.now|setTimeout|fetch|Image)\b/.test(source), file).toBe(false);
    }
  });

  // `herceg/pivot` is data: charts read its tables, and grids load it only to show one.
  it("herceg/pivot imports only the data layer", () => {
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      for (const [, path] of source.matchAll(/from "(\.[^"]+)"/g))
        visit(resolve(dirname(file), path!));
    };
    visit(join(SRC, "pivot.ts"));
    for (const file of seen) {
      const directory = file.slice(SRC.length + 1).split("/")[0]!;
      expect(["pivot.ts", "data", "lod"], `herceg/pivot reaches ${file}`).toContain(directory);
    }
  });

  // Cell kinds' drawings (grid/cells.ts, grid/sparklines.ts) run only when a grid mounts them:
  // they name the element they are given, and reach the page only through it.
  const KINDS = ["cells.ts", "sparklines.ts"].map((file) => join(SRC, "grid", file));
  for (const directory of CORE) {
    it(`src/${directory} does not use the DOM or import browser code`, () => {
      for (const file of files(join(SRC, directory))) {
        const source = readFileSync(file, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
        const kinds = KINDS.includes(file);
        // Words in quoted text (a fixture's description, a message) are not the DOM's.
        const code = source.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
        expect(
          DOM.test(kinds ? code.replace(/\bHTMLElement\b/g, "") : code),
          `${file} uses a DOM API`,
        ).toBe(false);
        if (kinds)
          for (const reach of source.match(/[\w.]*ownerDocument/g) ?? [])
            expect(reach, `${file} reaches the DOM other than through its element`).toBe(
              "element.ownerDocument",
            );
        expect(/from "\.\.\/(dom|render)\//.test(source), `${file} imports browser code`).toBe(
          false,
        );
      }
    });
  }
});
