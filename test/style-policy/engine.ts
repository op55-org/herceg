// The engine's page under the style policy (server.ts): grids of every kind
// and charts with every part that styles itself, mounted in the page, in a
// shadow root, and in a frame of the page's origin, with what the test reads
// of their layout once it has used them with the mouse and the keyboard.

import {
  bar,
  type Chart,
  category,
  count,
  createChart,
  heatmap,
  line,
  mean,
  rangeNavigator,
  rowTotals,
  rowView,
  sum,
  table,
  time,
  treemap,
} from "herceg";
import { prepareFonts } from "herceg/fonts";
import {
  barCell,
  chipCell,
  createGrid,
  createGridModel,
  type Grid,
  type GridModel,
  sparklineCell,
  symbolCell,
} from "herceg/grid";
import { memorySource } from "herceg/grid/memory";
import { createPivotGrid, createPivotGridModel } from "herceg/grid/pivot";
import { createRemoteGrid, createRemoteGridModel } from "herceg/grid/remote";
import { pivotRows } from "herceg/pivot";
import { mount as mountFragment } from "herceg/web";

/** Where things are mounted: the page itself, a shadow root in it, or a frame's document. */
type Scope = "page" | "shadow" | "frame";

interface Mounted {
  grids: Record<string, { grid: Grid; model: GridModel; host: HTMLElement }>;
  charts: Record<string, Chart>;
  /** The application's own constructed sheet in the scope, which herceg must keep. */
  sheet: CSSStyleSheet;
  root: Document | ShadowRoot;
}

const SERVICES = 400;
const services = table({
  id: Float64Array.from({ length: SERVICES }, (_, i) => i),
  service: category(Array.from({ length: SERVICES }, (_, i) => `svc${i}`)),
  latency: Float64Array.from({ length: SERVICES }, (_, i) => (i * 37) % 100),
  status: category(Array.from({ length: SERVICES }, (_, i) => ["ok", "slow", "down"][i % 3]!)),
  host: category(Array.from({ length: SERVICES }, (_, i) => ["web", "api", "db"][i % 3]!)),
});
const requests = table({
  service: category(["svc0", "svc1", "svc0", "svc1", "svc0"]),
  time: time([0, 1, 5, 6, 10]),
  latency: [100, 3, 0, 900, 100],
});
const start = Date.UTC(2026, 0, 1);
const metrics = table({
  t: time(Array.from({ length: 200 }, (_, i) => start + i * 3_600_000)),
  a: Float64Array.from({ length: 200 }, (_, i) => 50 + 30 * Math.sin(i / 9)),
  b: Float64Array.from({ length: 200 }, (_, i) => 40 + 20 * Math.cos(i / 7)),
});
const sales = table({
  region: category(["Europe", "Europe", "Asia", "Asia", "Americas"]),
  country: category(["France", "Spain", "Japan", "India", "Peru"]),
  revenue: [40, 25, 50, 30, 20],
});
const SIDE = 70;
const cells = table({
  x: Float64Array.from({ length: SIDE * SIDE }, (_, i) => Math.floor(i / SIDE)),
  y: Float64Array.from({ length: SIDE * SIDE }, (_, i) => i % SIDE),
  v: Float64Array.from({ length: SIDE * SIDE }, (_, i) => (i * 7919) % 100),
});

/** A host of `width` by `height` CSS pixels in `parent`, sized through the CSSOM. */
function host(parent: ParentNode, id: string, width: number, height: number): HTMLDivElement {
  const document = (parent as Node).ownerDocument ?? (parent as Document);
  const element = document.createElement("div");
  element.id = id;
  element.style.width = `${width}px`;
  element.style.height = `${height}px`;
  element.style.marginBottom = "16px";
  parent.append(element);
  return element;
}

/** The local grid of services: a column pinned, links, every cell kind, a custom renderer, and totals. */
function servicesGrid(parent: ParentNode, id: string) {
  const view = rowView(services);
  const model = createGridModel({
    data: view,
    locale: "en-US",
    fields: { service: { link: { url: ["/s/", { value: true }] } } },
    columns: [
      { field: "id", pin: "left", width: 60 },
      { field: "service", width: 100 },
      { field: "latency", cell: barCell(), width: 120, aggregate: "latency" },
      { field: "status", cell: chipCell(), width: 90 },
      { field: "host", cell: symbolCell(), width: 90 },
      {
        id: "trend",
        width: 116,
        cell: sparklineCell({ data: requests, key: "service", x: "time", y: "latency" }),
      },
      { id: "note", field: "host", width: 120 },
    ],
    totals: rowTotals(view, { ops: { latency: sum("latency") } }),
  }) as unknown as GridModel;
  const element = host(parent, id, 640, 300);
  const grid = createGrid(element, {
    model,
    ariaLabel: "Services",
    ariaDescription: "Every service, its latency, and its status.",
    cells: {
      note: {
        create(cell) {
          const span = cell.ownerDocument.createElement("span");
          cell.append(span);
          return {
            update(context) {
              span.textContent = `<${context.text}>`;
            },
          };
        },
      },
    },
  });
  return { grid, model, host: element };
}

/** A plain local grid. */
function hostsGrid(parent: ParentNode, id: string) {
  const model = createGridModel({
    data: rowView(services),
    locale: "en-US",
    columns: [{ field: "service" }, { field: "host" }, { field: "latency" }],
  }) as unknown as GridModel;
  const element = host(parent, id, 640, 200);
  return { grid: createGrid(element, { model, ariaLabel: "Hosts" }), model, host: element };
}

function pivotGrid(parent: ParentNode, id: string) {
  const pivot = pivotRows(rowView(services), {
    rows: "host",
    pivot: "status",
    ops: { n: count(), avg: mean("latency") },
  });
  const model = createPivotGridModel({ data: pivot, locale: "en-US" }) as unknown as GridModel;
  const element = host(parent, id, 640, 200);
  const grid = createPivotGrid(element, {
    model: model as never,
    ariaLabel: "Statuses",
  }) as unknown as Grid;
  return { grid, model, host: element };
}

function remoteGrid(parent: ParentNode, id: string) {
  const model = createRemoteGridModel({
    source: memorySource(services, { key: "id" }),
    locale: "en-US",
    columns: [{ field: "id" }, { field: "service" }, { field: "latency" }],
  }) as unknown as GridModel;
  const element = host(parent, id, 640, 200);
  const grid = createRemoteGrid(element, {
    model: model as never,
    ariaLabel: "Remote services",
  }) as unknown as Grid;
  return { grid, model, host: element };
}

/** A line chart with a legend, a tooltip, and a range navigator. */
function lineChart(parent: ParentNode, id: string): Chart {
  return createChart(host(parent, id, 640, 320), {
    title: "Latency",
    marks: [line(metrics, { x: "t", y: ["a", "b"] })],
    navigator: rangeNavigator(),
  });
}

/** An application's constructed sheet, adopted before herceg mounts anything. */
function applicationSheet(root: Document | ShadowRoot): CSSStyleSheet {
  const view = (root as Document).defaultView ?? root.ownerDocument!.defaultView!;
  const sheet = new view.CSSStyleSheet();
  sheet.replaceSync(".application-marker{color:rgb(1, 2, 3)}");
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  return sheet;
}

async function mountPage(): Promise<Mounted> {
  const sheet = applicationSheet(document);
  const body = document.body;
  const fonts = prepareFonts([
    {
      family: "Fixture",
      data: new Uint8Array(await (await fetch("/fonts/sans.ttf")).arrayBuffer()),
    },
  ]);
  const mounted: Mounted = {
    root: document,
    sheet,
    grids: {
      services: servicesGrid(body, "page-services"),
      hosts: hostsGrid(body, "page-hosts"),
      pivot: pivotGrid(body, "page-pivot"),
      remote: remoteGrid(body, "page-remote"),
    },
    charts: {
      line: lineChart(body, "page-line"),
      treemap: createChart(host(body, "page-treemap", 640, 320), {
        title: "Revenue",
        marks: [treemap(sales, { path: ["region", "country"], value: "revenue" })],
      }),
      heatmap: createChart(host(body, "page-heatmap", 640, 320), {
        title: "Cells",
        renderer: "svg",
        marks: [heatmap(cells, { x: "x", y: "y", color: "v" })],
      }),
      fonts: createChart(host(body, "page-fonts", 640, 320), {
        title: "Revenue by country",
        theme: { style: { text: { font: "Fixture, sans-serif" } } },
        marks: [bar(sales, { x: "revenue", y: "country" })],
        fonts,
      }),
      failure: createChart(host(body, "page-failure", 640, 200), {
        title: "Failing",
        // A theme there is none of: the chart shows why it cannot draw.
        theme: "missing" as "light",
        marks: [line(metrics, { x: "t", y: "a" })],
        onError: () => {},
      }),
    },
  };
  // A fragment as herceg.web writes one: sizes in data attributes, the payload inert.
  const fragment = document.createElement("div");
  fragment.id = "page-fragment";
  fragment.dataset.herceg = "";
  fragment.dataset.hercegWidth = "400";
  fragment.dataset.hercegHeight = "200";
  const payload = document.createElement("template");
  payload.setAttribute("data-herceg-payload", "");
  payload.content.textContent = JSON.stringify({
    protocol: 1,
    kind: "chart",
    spec: {
      version: 1,
      title: "Fragment",
      width: 400,
      height: 200,
      data: { d: { columns: { x: [0, 1, 2, 3], y: [1, 3, 2, 4] } } },
      marks: [{ type: "line", x: "x", y: "y", data: "d" }],
    },
    buffers: [],
  });
  fragment.append(payload);
  body.append(fragment);
  mounted.charts.fragment = await mountFragment(fragment);
  return mounted;
}

/** Representative grids and a chart in a shadow root of the page. */
function mountShadow(): Mounted {
  const outer = document.createElement("div");
  outer.id = "shadow-host";
  document.body.append(outer);
  const root = outer.attachShadow({ mode: "open" });
  const sheet = applicationSheet(root);
  return {
    root,
    sheet,
    grids: { services: servicesGrid(root, "shadow-services") },
    charts: { line: lineChart(root, "shadow-line") },
  };
}

/** The same in a frame of the page's origin, whose document has a window, and a policy, of its own. */
async function mountFrame(): Promise<Mounted> {
  const frame = document.createElement("iframe");
  frame.id = "frame";
  frame.width = "700";
  frame.height = "800";
  frame.src = "/frame";
  await new Promise((resolve) => {
    frame.addEventListener("load", resolve, { once: true });
    document.body.append(frame);
  });
  const root = frame.contentDocument!;
  const sheet = applicationSheet(root);
  return {
    root,
    sheet,
    grids: { services: servicesGrid(root.body, "frame-services") },
    charts: { line: lineChart(root.body, "frame-line") },
  };
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** What the test reads of a scope's grid and chart. */
function measure(scope: Mounted) {
  const { grid, model, host: element } = scope.grids.services!;
  const view = element.ownerDocument.defaultView!;
  const style = (target: Element) => view.getComputedStyle(target);
  const scroller = grid.root.querySelector<HTMLElement>("[role=grid]")!;
  const box = scroller.getBoundingClientRect();
  const headers = [...grid.root.querySelectorAll<HTMLElement>("[role=columnheader]")];
  const layout = model.columnLayout;
  const footer = grid.root.querySelector<HTMLElement>(".hg-footer")!;
  const header = grid.root.querySelector<HTMLElement>(".hg-header")!;
  const description = grid.root.querySelector<HTMLElement>(`[id^="herceg-grid-"]:not([hidden])`)!;
  const cellOf = (selector: string) => grid.root.querySelector<HTMLElement>(selector);
  const chart = scope.charts.line!;
  const tooltip = [...chart.root.querySelectorAll<HTMLElement>("div[aria-hidden=true]")].find(
    (element) => style(element).display !== "none" && element.textContent,
  );
  const rootBox = chart.root.getBoundingClientRect();
  const active = (scope.root as Document).activeElement;
  return {
    // Column headers where the model lays them out, from the scroller's content start.
    columns: headers.map((cell) => ({
      left: Math.round(cell.getBoundingClientRect().left - box.left + scroller.scrollLeft),
      width: Math.round(cell.getBoundingClientRect().width),
    })),
    layout: layout.map(({ x, width }) => ({ left: Math.round(x), width: Math.round(width) })),
    headerTop: Math.round(header.getBoundingClientRect().top - box.top),
    footerBottom: Math.round(box.bottom - footer.getBoundingClientRect().bottom),
    footerPosition: style(footer).position,
    scrollTop: scroller.scrollTop,
    focus: active
      ? {
          role: active.getAttribute("role"),
          outline: `${style(active).outlineStyle} ${style(active).outlineWidth}`,
        }
      : null,
    description: {
      position: style(description).position,
      width: style(description).width,
      clip: style(description).clipPath + style(description).clip,
      text: description.textContent,
    },
    kinds: {
      bar: cellOf(".hg-bar") && style(cellOf(".hg-bar")!).position,
      chip: cellOf(".hg-chip") && style(cellOf(".hg-chip")!).paddingLeft,
      symbol: cellOf(".hg-symbol") && style(cellOf(".hg-symbol")!).verticalAlign,
      spark: cellOf(".hg-spark") && style(cellOf(".hg-spark")!).position,
      link: cellOf(".hg-link") && style(cellOf(".hg-link")!).textDecorationLine,
      host: cellOf(".hg-host") && style(cellOf(".hg-host")!).height,
    },
    tooltip: tooltip
      ? {
          left: tooltip.getBoundingClientRect().left - rootBox.left,
          top: tooltip.getBoundingClientRect().top - rootBox.top,
          width: tooltip.getBoundingClientRect().width,
          position: style(tooltip).position,
        }
      : null,
    sheetKept: scope.root.adoptedStyleSheets.includes(scope.sheet),
  };
}

export interface EnginePage {
  ready: Promise<void>;
  scopes: Record<Scope, Mounted>;
  measure(scope: Scope): ReturnType<typeof measure>;
  /** Scrolls a scope's services grid to `top`, and waits for it to draw. */
  scroll(scope: Scope, top: number): Promise<void>;
  /** The line chart's static SVG, inlined into the page as markup. */
  inlineSvg(): Promise<{ strokes: string[] }>;
  /** The prepared-font chart's PNG: its type, size, and a hash of its pixels. */
  png(): Promise<{ type: string; width: number; height: number; pixels: number }>;
  frame(): Promise<void>;
  /** The failure view's look, once its style has loaded. */
  failure(): Promise<{ background: string; position: string } | null>;
  /** The pivot's notice and the remote grid's status bar, positioned under the rows. */
  notices(): { pivot: string; remote: string };
}

declare global {
  interface Window {
    page: EnginePage;
  }
}

const scopes = {} as Record<Scope, Mounted>;
window.page = {
  scopes,
  ready: (async () => {
    scopes.page = await mountPage();
    scopes.shadow = mountShadow();
    scopes.frame = await mountFrame();
    for (const scope of Object.values(scopes))
      await Promise.all(Object.values(scope.charts).map((chart) => chart.ready.catch(() => {})));
    await frame();
    await frame();
  })(),
  measure: (scope) => measure(scopes[scope]),
  async scroll(scope, top) {
    const { grid, model } = scopes[scope].grids.services!;
    model.scrollTo({ top });
    grid.render();
    await frame();
  },
  async inlineSvg() {
    const svg = scopes.page.charts.line!.toSVG({ strokeScaling: "fixed" });
    const holder = document.createElement("div");
    holder.id = "page-inline-svg";
    holder.innerHTML = svg;
    document.body.append(holder);
    await frame();
    const strokes = [...holder.querySelectorAll("path,line,rect,circle")].map(
      (element) => getComputedStyle(element).vectorEffect,
    );
    return { strokes: [...new Set(strokes)] };
  },
  async png() {
    const blob = await scopes.page.charts.fonts!.toPNG();
    const image = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    let pixels = 0;
    for (const byte of context.getImageData(0, 0, image.width, image.height).data)
      pixels = (Math.imul(pixels, 31) + byte) | 0;
    return { type: blob.type, width: image.width, height: image.height, pixels };
  },
  frame,
  async failure() {
    const root = scopes.page.charts.failure!.root;
    const alert = root.querySelector<HTMLElement>("[role=alert]");
    if (!alert) return null;
    for (let i = 0; i < 60 && getComputedStyle(alert).backgroundColor === "rgba(0, 0, 0, 0)"; i++)
      await frame();
    return {
      background: getComputedStyle(alert).backgroundColor,
      position: getComputedStyle(alert).position,
    };
  },
  notices() {
    const of = (name: string, selector: string) => {
      const element = scopes.page.grids[name]!.grid.root.querySelector(selector);
      return element ? getComputedStyle(element).position : "missing";
    };
    return { pivot: of("pivot", ".hg-notice"), remote: of("remote", ".hg-status") };
  },
};
