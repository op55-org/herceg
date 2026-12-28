// Writes the gallery, docs/gallery/README.md and its images, and the strip
// of gallery images in README.md, from the examples in docs/gallery/:
//
//   node scripts/generate-gallery.mjs           write them
//   node scripts/generate-gallery.mjs --check   fail if any is stale
//
// Each TypeScript example (docs/gallery/examples/) exports its chart's
// `options`, which `npm run typecheck` checks and this script draws with
// renderToSVG. Each Python example (docs/gallery/python/) defines
// `chart(theme)`, drawn by Python's own `to_svg` (scripts/gallery_python.py,
// in the uv environment in python/, from the bundle `npm run build:python`
// writes). Every chart is drawn in the light and the dark theme, and the
// page shows each example's file as it is, so a picture never shows code
// that does not run.

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import * as esbuild from "esbuild";

const root = join(import.meta.dirname, "..");
const gallery = join(root, "docs/gallery");
const PAGE = join(gallery, "README.md");
const IMAGES = join(gallery, "images");
const README = join(root, "README.md");
const STRIP = ["<!-- gallery:start -->", "<!-- gallery:end -->"];

/** Every image's size unless its entry gives one, in CSS pixels. */
const SIZE = [720, 360];
/** The largest image allowed, in bytes, so the README stays quick to load. */
const MAX_IMAGE = 150 * 1024;
/** How tall README.md shows its strip's images, in CSS pixels. */
const STRIP_HEIGHT = 150;
const THEMES = ["light", "dark"];
/** Where images are drawn, so they are the same on every machine. */
const PLACE = { locale: "en-US", timeZone: "UTC" };

/**
 * The gallery's entries, in page order. `slug` names the example file
 * (`examples/<slug>.ts` or `python/<slug>.py`) and its images; `readme`
 * puts the entry in README.md's strip; `size` overrides SIZE.
 */
const ENTRIES = [
  {
    slug: "lines",
    title: "Lines with an annotation",
    about: "Two series of 90 days, a shaded incident window, and a labeled threshold rule.",
    alt: "Line chart of p50 and p99 request latency over 90 days; p99 crosses a dashed SLO rule at 300 ms during a shaded incident window.",
    readme: true,
  },
  {
    slug: "stacked-area",
    title: "Stacked area",
    about: "Three fields stacked: 288 rows, one every five minutes.",
    alt: "Stacked area chart of CPU time in user, system, and iowait states over a day.",
  },
  {
    slug: "grouped-bars",
    title: "Grouped bars",
    about: "A bar per field, grouped by category.",
    alt: "Grouped bar chart of revenue in five regions for 2024, 2025, and 2026.",
  },
  {
    slug: "stacked-bars",
    title: "Stacked bars",
    about: "Horizontal bars stacked to shares, labeled with percentages.",
    alt: "Horizontal bars of five survey questions, each split into disagree, neutral, and agree shares with percentage labels.",
  },
  {
    slug: "scatter",
    title: "Scatter",
    about: "3,000 points in three series.",
    alt: "Scatter plot of 3,000 points in three colored clusters.",
  },
  {
    slug: "large-line",
    title: "108,000 points",
    about:
      "Two lines of 54,000 readings each, reduced to the plot's pixel columns by level of detail: the SVG holds what can be seen, not every point.",
    alt: "Two noisy lines of inlet and outlet coolant temperature over an hour and a half, with periodic spikes in the outlet.",
  },
  {
    slug: "heatmap",
    title: "Calendar heatmap",
    about: "A year of daily values, a column per week and a row per weekday.",
    alt: "Calendar heatmap of daily commits in 2025, darker on busy weekdays and pale on weekends and holidays.",
    size: [720, 200],
  },
  {
    slug: "candlesticks",
    title: "Candlesticks",
    about: "90 trading days with volume in a panel below, weekends left out of the time axis.",
    alt: "Candlestick chart of 90 trading days with a volume bar panel underneath.",
  },
  {
    slug: "timeline",
    title: "Timeline",
    about:
      "Shifts of five people: overlapping ones stand side by side, and those still open end in arrowheads.",
    alt: "Timeline of one day's shifts in five rows, colored by station; two people have overlapping shifts on lines of their own, and two shifts still open end in arrowheads.",
  },
  {
    slug: "waterfall",
    title: "Waterfall",
    about:
      "A running total from revenue through costs and a subtotal to the closing figure, each step labeled.",
    alt: "Waterfall chart from revenue of 4,200 through cost of goods sold, a gross profit subtotal, and four more steps to operating income of 965 thousand dollars.",
  },
  {
    slug: "violins",
    title: "Split violins",
    about: "Two releases' distributions side by side in each category, with quartiles: 1,600 rows.",
    alt: "Split violin plots of response times for releases v1 and v2 in four regions.",
    readme: true,
  },
  {
    slug: "histogram",
    title: "Histogram",
    about: "2,000 values binned by series.",
    alt: "Overlapping histograms of departure delays at two airports.",
  },
  {
    slug: "hexbin",
    title: "Hexagonal bins",
    about: "20,000 points counted in hexagons, colored by how many each holds.",
    alt: "Hexagonal bins of taxi fares against distance, densest at short rides and thinning along a rising line.",
  },
  {
    slug: "donut",
    title: "Donut",
    about: "A pie with an inner radius.",
    alt: "Donut chart of visits by browser, Chrome taking about two thirds.",
  },
  {
    slug: "sunburst",
    title: "Sunburst",
    about: "Three levels of a hierarchy from a row per leaf.",
    alt: "Sunburst of storage by team, project, and kind of data.",
    size: [720, 480],
    readme: true,
  },
  {
    slug: "tree",
    title: "Tree",
    about: "A hierarchy as branches, from a row per leaf, each node's area its total.",
    alt: "Tree of household spending growing right from all of it through four categories to fourteen kinds of expense.",
    size: [720, 420],
  },
  {
    slug: "sankey",
    title: "Sankey",
    about: "Flows between stages, sized by value.",
    alt: "Sankey diagram of sign-ups flowing from search, social, and referral through trial and free plans to paid or churned.",
  },
  {
    slug: "network",
    title: "Network",
    about: "60 nodes in four teams, sized by followers, laid out by force.",
    alt: "Network of 60 people in four colored teams, linked by messages, clustered by team.",
    readme: true,
  },
  {
    slug: "map",
    title: "Map",
    about: "Points sized by population over 176 countries' shapes, on the Equal Earth projection.",
    alt: "World map with the 30 largest cities as circles sized by population and colored by continent.",
    size: [720, 400],
    readme: true,
  },
  {
    slug: "custom-mark",
    title: "Custom mark",
    about: "Arrows drawn by a custom mark on the scales a line shares with it.",
    alt: "Line of hourly wind speed over two days with an arrow at each hour pointing where the wind blows.",
  },
  {
    slug: "facets",
    title: "Small multiples",
    about: "A panel per city, sharing one y scale.",
    alt: "Six small line charts of monthly mean temperature, one per city, on a shared scale.",
  },
  {
    slug: "dashboard",
    title: "Dashboard",
    about:
      "Subplots of lines, bars, a donut, and a gauge over one table of 504 rows, with a deploy marked.",
    alt: "Dashboard of hourly requests by region as lines, daily errors as grouped bars, a donut of requests by region, and an availability gauge.",
    size: [960, 540],
    readme: true,
  },
  {
    slug: "histplot",
    language: "python",
    title: "Histogram with densities",
    about: "`hx.histplot` with `kde=True`: 600 values in three series, each with a kernel density.",
    alt: "Overlapping histograms of flipper length for three penguin species, each with a density curve.",
  },
  {
    slug: "kdeplot",
    language: "python",
    title: "Density contours",
    about: "`hx.kdeplot` of two variables, filled: 270 points.",
    alt: "Filled density contours of geyser eruptions, showing two clusters of waiting time and duration.",
  },
  {
    slug: "regplot",
    language: "python",
    title: "Regression",
    about:
      "`hx.regplot` per series: points, fitted lines, and bootstrap confidence bands for 240 rows.",
    alt: "Scatter of tips against bills for smokers and non-smokers, each with a fitted line and confidence band.",
  },
];

/** The GitHub anchor of a heading. */
const anchor = (title) =>
  title
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, "")
    .replaceAll(" ", "-");

const image = (entry, theme) => `${entry.slug}-${theme}.svg`;
const source = (entry) =>
  entry.language === "python" ? `python/${entry.slug}.py` : `examples/${entry.slug}.ts`;

/** The TypeScript entries' images: bundled with herceg's source and drawn. */
async function typeScriptImages(entries) {
  const out = mkdtempSync(join(tmpdir(), "herceg-gallery-"));
  try {
    await esbuild.build({
      entryPoints: {
        herceg: join(root, "packages/herceg/src/index.ts"),
        ...Object.fromEntries(entries.map((entry) => [entry.slug, join(gallery, source(entry))])),
      },
      bundle: true,
      splitting: true,
      format: "esm",
      platform: "node",
      outdir: out,
      // The examples import herceg by name, resolved through its `paths`.
      tsconfig: join(gallery, "tsconfig.json"),
      logLevel: "warning",
    });
    const { renderToSVG } = await import(pathToFileURL(join(out, "herceg.js")).href);
    const images = {};
    for (const entry of entries) {
      const { options } = await import(pathToFileURL(join(out, `${entry.slug}.js`)).href);
      if (options === undefined)
        fail(`${source(entry)}: export the chart's options as \`options\``);
      // The page says the theme and size: an example's own would contradict it.
      for (const key of ["theme", "width", "height"])
        if (Object.hasOwn(options, key))
          fail(`${source(entry)}: options.${key} is the gallery's; leave it out`);
      const [width, height] = entry.size ?? SIZE;
      // Without a locale and zone of their own, charts write the machine's.
      for (const theme of THEMES)
        images[image(entry, theme)] = renderToSVG(
          { ...PLACE, ...options, width, height, theme },
          { idPrefix: `${entry.slug}-${theme}` },
        );
    }
    return images;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/**
 * The Python entries' images, each example in a process of its own: element
 * ids count the exports of a process, so each file's images are the same
 * whatever runs before it.
 */
function pythonImages(entries) {
  const images = {};
  for (const entry of entries) {
    const [width, height] = entry.size ?? SIZE;
    const run = spawnSync(
      "uv",
      [
        "run",
        "--group",
        "dev",
        "python",
        join(root, "scripts/gallery_python.py"),
        join(gallery, source(entry)),
        String(width),
        String(height),
      ],
      {
        cwd: join(root, "python"),
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        // The embedded engine writes the locale of the environment.
        env: {
          ...process.env,
          LANG: "en_US.UTF-8",
          LC_ALL: "en_US.UTF-8",
          TZ: PLACE.timeZone,
          PYTHONDONTWRITEBYTECODE: "1",
        },
      },
    );
    if (run.error?.code === "ENOENT")
      fail("the Python examples need uv (https://docs.astral.sh/uv/)");
    if (run.status !== 0)
      fail(`${source(entry)}: ended with ${run.signal ?? run.status}; ${run.stderr.trim()}`);
    const drawn = JSON.parse(run.stdout);
    for (const theme of THEMES) images[image(entry, theme)] = drawn[theme];
  }
  return images;
}

const attribute = (text) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** `<picture>` of an entry's light and dark images, from `base`, shown `height` tall. */
function picture(entry, base, height) {
  const [w, h] = entry.size ?? SIZE;
  const shown = height ?? h;
  return [
    "<picture>",
    `<source media="(prefers-color-scheme: dark)" srcset="${base}${image(entry, "dark")}">`,
    `<img alt="${attribute(entry.alt)}" src="${base}${image(entry, "light")}" width="${Math.round((shown * w) / h)}" height="${shown}">`,
    "</picture>",
  ];
}

function page(entries) {
  const code = (entry) => readFileSync(join(gallery, source(entry)), "utf8").trimEnd();
  const typeScript = entries.filter((entry) => entry.language !== "python");
  const python = entries.filter((entry) => entry.language === "python");
  const link = (entry) => `[${entry.title}](#${anchor(entry.title)})`;
  const lines = [
    "<!-- Generated by scripts/generate-gallery.mjs from docs/gallery/; do not edit. -->",
    "",
    "# Gallery",
    "",
    "Charts drawn by Herceg, each with the code that made it. Every",
    "TypeScript example exports its chart's `options`: show them in a page",
    "with `createChart(element, options)`, or write an SVG anywhere with",
    `\`renderToSVG({ ...options, width: ${SIZE[0]}, height: ${SIZE[1]} })\`. The images are`,
    `those SVGs, ${SIZE[0]} × ${SIZE[1]} unless noted, in the \`light\` theme, or in`,
    '`theme: "dark"` when your system prefers dark, written in the',
    `\`${PLACE.locale}\` locale and ${PLACE.timeZone}. Examples that need random data draw it`,
    "from [a seeded generator](data/random.ts), so every render is the same.",
    "",
    "`npm run gallery` writes this page and its images from the examples,",
    "which `npm run typecheck` checks; CI fails when they are stale.",
    "",
    ...typeScript.map((entry) => `- ${link(entry)}`),
    ...(python.length > 0
      ? ["- [Python](#python)", ...python.map((entry) => `  - ${link(entry)}`)]
      : []),
    "",
  ];
  const entry = (entry, heading, fence) => {
    const [w, h] = entry.size ?? SIZE;
    const size = entry.size ? ` Drawn at ${w} × ${h}.` : "";
    lines.push(
      `${heading} ${entry.title}`,
      "",
      `${entry.about}${size}`,
      "",
      ...picture(entry, "images/"),
      "",
      `[\`${source(entry)}\`](${source(entry)})`,
      "",
      `\`\`\`${fence}`,
      code(entry),
      "```",
      "",
    );
  };
  for (const each of typeScript) entry(each, "##", "ts");
  if (python.length > 0) {
    lines.push(
      "## Python",
      "",
      "`herceg.express` makes Seaborn's statistical charts in one call",
      "([herceg.express](../guide/python/express.md)). Each Python example",
      "defines `chart(theme)`, and its images are that chart's own",
      "`chart.to_svg(size=(width, height))`.",
      "",
    );
    for (const each of python) entry(each, "###", "python");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/** README.md with its strip of the `readme` entries written between the markers. */
function readme(entries, text) {
  const [start, end] = STRIP.map((marker) => text.indexOf(marker));
  if (start < 0 || end < start) fail(`README.md: mark the gallery strip with ${STRIP.join(" … ")}`);
  const strip = entries
    .filter((entry) => entry.readme)
    // One line each: whitespace inside a link is drawn underlined.
    .map(
      (entry) =>
        `<a href="docs/gallery/README.md#${anchor(entry.title)}">${picture(entry, "docs/gallery/images/", STRIP_HEIGHT).join("")}</a>`,
    );
  return `${text.slice(0, start)}${STRIP[0]}\n<p>\n${strip.join("\n")}\n</p>\n${text.slice(end)}`;
}

class GalleryError extends Error {}

function fail(message) {
  throw new GalleryError(message);
}

/** Every file the gallery writes, by path; fails for examples ENTRIES leaves out. */
async function expected() {
  const listed = new Set(ENTRIES.map(source));
  for (const [dir, extension] of [
    ["examples", ".ts"],
    ["python", ".py"],
  ])
    for (const name of readdirSync(join(gallery, dir)))
      if (name.endsWith(extension) && !listed.has(`${dir}/${name}`))
        fail(`docs/gallery/${dir}/${name} is not in the gallery; add it to ENTRIES`);
  const images = {
    ...(await typeScriptImages(ENTRIES.filter((entry) => entry.language !== "python"))),
    ...pythonImages(ENTRIES.filter((entry) => entry.language === "python")),
  };
  for (const [name, svg] of Object.entries(images)) {
    const bytes = Buffer.byteLength(svg);
    if (bytes > MAX_IMAGE)
      fail(
        `images/${name} is ${Math.round(bytes / 1024)} KB, over ${MAX_IMAGE / 1024} KB; draw fewer points`,
      );
  }
  return {
    ...Object.fromEntries(Object.entries(images).map(([name, svg]) => [join(IMAGES, name), svg])),
    [PAGE]: page(ENTRIES),
    [README]: readme(ENTRIES, readFileSync(README, "utf8")),
  };
}

async function main() {
  const { values } = parseArgs({ options: { check: { type: "boolean" } } });
  const files = await expected();
  const stray = (existsSync(IMAGES) ? readdirSync(IMAGES) : [])
    .map((name) => join(IMAGES, name))
    .filter((path) => !Object.hasOwn(files, path));
  if (values.check) {
    const stale = Object.entries(files)
      .filter(([path, text]) => !existsSync(path) || readFileSync(path, "utf8") !== text)
      .map(([path]) => path);
    const problems = [...stale, ...stray].map((path) => relative(root, path));
    if (problems.length > 0) fail(`${problems.join(", ")} stale; run npm run gallery`);
    console.log("generate-gallery: the gallery is current");
  } else {
    mkdirSync(IMAGES, { recursive: true });
    for (const path of stray) rmSync(path);
    for (const [path, text] of Object.entries(files)) writeFileSync(path, text);
    const images = Object.keys(files).filter((path) => path.startsWith(IMAGES));
    const bytes = images.reduce((sum, path) => sum + Buffer.byteLength(files[path]), 0);
    console.log(
      `generate-gallery: wrote ${images.length} images (${Math.round(bytes / 1024)} KB), docs/gallery/README.md, and README.md's strip`,
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  await main().catch((error) => {
    if (!(error instanceof GalleryError)) throw error;
    console.error(`generate-gallery: ${error.message}`);
    process.exit(1);
  });
