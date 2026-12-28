// The code a page's specs draw with, loaded as they need it: herceg/web
// carries series and annotations, and imports the families of other marks
// (custom shapes, distributions, matrices, layouts, networks, maps, 3D,
// waterfalls) and of spec features (tables made from tables, row selection
// and its lineage, facets and subplots, navigators, time breaks, alignment
// groups) when a spec it loads names them, each once per page however many
// charts need it. The spec then loads as `loadSpec` loads it
// (spec/load-with.ts).

import { contributorsOf } from "../data/contributor-records.ts";
import type { Table } from "../data/table.ts";
import { ChartError, chartError } from "../spec/errors.ts";
import { SERIES } from "../spec/families/series.ts";
import {
  checkUnknown,
  type LoadedSpec,
  type LoadKit,
  type LoadOptions,
  loadWith,
  type SpecBuffer,
} from "../spec/load-with.ts";
import type { ChartSpec, MarkSpec } from "../spec/spec.ts";

/** Each family's module: what the kit takes of it is in `kitOf`. */
const IMPORTS = {
  shapes: () => import("../spec/families/shapes.ts"),
  distributions: () => import("../spec/families/distributions.ts"),
  matrix: () => import("../spec/families/matrix.ts"),
  layouts: () => import("../spec/families/layouts.ts"),
  networks: () => import("../spec/families/networks.ts"),
  maps: () => import("../spec/families/maps.ts"),
  "three-d": () => import("../spec/families/three-d.ts"),
  waterfall: () => import("../spec/families/waterfall.ts"),
  tables: () => import("../spec/features/tables.ts"),
  selection: () => import("../spec/features/selection.ts"),
  lineage: () => import("../model/lineage-kit.ts"),
  panels: () => import("../spec/features/panels.ts"),
  navigator: () => import("../model/navigator.ts"),
  breaks: () => import("../scale/breaks.ts"),
  align: () => import("../layout/align.ts"),
};

/** A family of code a spec can need, which herceg/web loads when one does. */
export type Family = keyof typeof IMPORTS;

/** Every family, in the order of their imports. */
export const FAMILIES = Object.keys(IMPORTS) as Family[];

type Modules = { [F in Family]: Awaited<ReturnType<(typeof IMPORTS)[F]>> };

type MarkFamily =
  | "shapes"
  | "distributions"
  | "matrix"
  | "layouts"
  | "networks"
  | "maps"
  | "three-d"
  | "waterfall";

/** The family of each mark type herceg/web does not carry. */
export const FAMILY_OF: Record<Exclude<MarkSpec["type"], keyof typeof SERIES>, MarkFamily> = {
  segment: "shapes",
  histogram: "distributions",
  hexbin: "distributions",
  boxplot: "distributions",
  boxen: "distributions",
  violin: "distributions",
  heatmap: "matrix",
  contour: "matrix",
  dendrogram: "matrix",
  pie: "layouts",
  funnel: "layouts",
  gauge: "layouts",
  radar: "layouts",
  treemap: "layouts",
  sunburst: "layouts",
  tree: "layouts",
  sankey: "layouts",
  graph: "networks",
  geoshape: "maps",
  geopoint: "maps",
  point3d: "three-d",
  line3d: "three-d",
  surface: "three-d",
  waterfall: "waterfall",
};

type FeatureFamily = Exclude<Family, MarkFamily>;

/**
 * Where a spec names the features whose code herceg/web does not carry
 * ("*" stands for any entry). Python reads it, with FAMILY_OF, to embed the
 * code a chart's HTML needs (python/js/build.mjs).
 */
export const FEATURE_PATHS: Record<FeatureFamily, readonly string[]> = {
  // Views, derived tables, groups, and totals are made from a source.
  tables: ["data.*.source"],
  // Views following a store's channels, and bindings, hold selection stores.
  selection: ["data.*.view.selection", "rowSelection"],
  lineage: ["rowSelection"],
  panels: ["facet", "panels"],
  navigator: ["navigator"],
  breaks: ["x.breaks"],
  align: ["align"],
};

/** Families imported, or importing: one import each per page, until one fails. */
const loading = new Map<Family, Promise<unknown>>();
/** The families imported, for specs that need nothing more. */
const loaded: Partial<Modules> = {};
/** How a family is imported: `load`, its own import, unless a test says otherwise. */
type Importer = (family: Family, load: () => Promise<unknown>) => Promise<unknown>;
let importFamily: Importer = (_, load) => load();

/**
 * Forgets the families imported, so that the next spec imports what it
 * needs as the first on a page does, through `importer` (given each
 * family's own import): for this package's tests of loading.
 */
export function forgetFamilies(importer: Importer = (_, load) => load()): void {
  loading.clear();
  for (const family of Object.keys(loaded) as Family[]) delete loaded[family];
  importFamily = importer;
}

/**
 * Loads `spec` as `loadSpec` does, once the code of the marks and features
 * it names is in: checked first, so a spec refused loads nothing. Rejects
 * with a ChartError, of phase "validate" for a spec the engine refuses and
 * "load" for code that could not load, and with the signal's reason when
 * it aborts first.
 */
export async function loadSpecWithFamilies(
  spec: ChartSpec,
  buffers: readonly SpecBuffer[] = [],
  options: LoadOptions & { signal?: AbortSignal | undefined } = {},
): Promise<LoadedSpec> {
  const { signal, ...load } = options;
  let unknown: ReturnType<typeof checkUnknown>;
  try {
    unknown = checkUnknown(spec, load);
  } catch (error) {
    throw chartError(error, "validate");
  }
  // A chart already gone starts no imports.
  signal?.throwIfAborted();
  const needed = familiesOf(spec, load);
  const pending = [...needed].flatMap(([family, what]) =>
    family in loaded
      ? []
      : [importOnce(family).catch((error) => Promise.reject(failed(what, error)))],
  );
  if (pending.length > 0) await abortable(Promise.all(pending), signal);
  signal?.throwIfAborted();
  try {
    return loadWith(
      kitOf(needed, (family) => loaded[family]!),
      spec,
      buffers,
      load,
      unknown,
    );
  } catch (error) {
    throw chartError(error, "validate");
  }
}

/** A family's module, by its name. */
export type FamilyModules = <F extends Family>(family: F) => Modules[F];

/** Loads `spec` at once, as `loadSpec` does, with the modules `given` has of the families it names. */
export function loadSpecWithModules(
  spec: ChartSpec,
  buffers: readonly SpecBuffer[],
  given: FamilyModules,
): LoadedSpec {
  const unknown = checkUnknown(spec);
  return loadWith(kitOf(familiesOf(spec), given), spec, buffers, {}, unknown);
}

/**
 * The kit of the families `needed`, and of no others that `given` has: a
 * spec loads alike whatever others loaded before it.
 */
function kitOf(needed: ReadonlyMap<Family, string>, given: FamilyModules): LoadKit {
  const of = <F extends Family>(family: F) => (needed.has(family) ? given(family) : undefined);
  return {
    marks: {
      ...SERIES,
      ...of("shapes")?.SHAPES,
      ...of("distributions")?.DISTRIBUTIONS,
      ...of("matrix")?.MATRIX,
      ...of("layouts")?.LAYOUTS,
      ...of("networks")?.NETWORKS,
      ...of("maps")?.MAPS,
      ...of("three-d")?.THREE_D,
      ...of("waterfall")?.WATERFALL,
    },
    tables: of("tables"),
    selection: of("selection"),
    lineage: of("lineage")?.lineage,
    panels: of("panels"),
    navigator: of("navigator")?.rangeNavigator,
    breaks: of("breaks")?.timeBreaks,
    align: of("align")?.alignGroup,
  };
}

/**
 * The families `spec` needs beyond what herceg/web carries, each with what
 * of the spec needs it first, as a failure names it. Mark types the format
 * lacks need none: checking the spec refused them.
 */
function familiesOf(spec: ChartSpec, options: LoadOptions = {}): Map<Family, string> {
  const needed = new Map<Family, string>();
  const need = (family: Family, what: string) => {
    if (!needed.has(family)) needed.set(family, what);
  };
  for (const { type } of spec.marks)
    if (Object.hasOwn(FAMILY_OF, type))
      need(FAMILY_OF[type as keyof typeof FAMILY_OF], `"${type}" marks`);
  for (const [family, paths] of Object.entries(FEATURE_PATHS) as [FeatureFamily, string[]][])
    for (const path of paths) {
      const at = givenAt(spec, path.split("."));
      if (at !== undefined && (family !== "lineage" || readsLineage(spec, options)))
        need(family, at);
    }
  return needed;
}

/** Where `path` leads to something given in `value`, "*" standing for any key of an object. */
function givenAt(value: unknown, [key, ...rest]: string[], at = ""): string | undefined {
  if (key === undefined)
    return value === undefined || value === null || value === false ? undefined : at;
  if (typeof value !== "object" || value === null) return undefined;
  for (const name of key === "*" ? Object.keys(value) : [key]) {
    const found = givenAt(
      (value as Record<string, unknown>)[name],
      rest,
      at ? `${at}.${name}` : name,
    );
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Whether row selections of `spec` may bind marks of other tables than
 * theirs: only derived tables, groups, and totals record the rows they
 * come from, so only marks of them, or of tables given that do, route
 * through lineage.
 */
function readsLineage(spec: ChartSpec, { tables = {} }: LoadOptions): boolean {
  const given: Iterable<Table> = tables instanceof Map ? tables.values() : Object.values(tables);
  return (
    Object.values(spec.data ?? {}).some((entry) => "source" in entry && !("view" in entry)) ||
    [...given].some((table) => contributorsOf(table) !== undefined)
  );
}

/** Imports `family` once per page; a failed import is forgotten, so a later spec tries again. */
function importOnce(family: Family): Promise<unknown> {
  let importing = loading.get(family);
  if (!importing) {
    importing = importFamily(family, IMPORTS[family]).then(
      (part) => {
        Object.assign(loaded, { [family]: part });
        return part;
      },
      (error: unknown) => {
        // Browsers that keep a failed module's result reject it until the page reloads.
        loading.delete(family);
        throw error;
      },
    );
    loading.set(family, importing);
  }
  return importing;
}

/** Why a spec's chart cannot draw: the code of `what` it names did not load. */
function failed(what: string, error: unknown): ChartError {
  const reason = error instanceof Error ? error.message : String(error);
  return new ChartError(
    {
      code: "load-failed",
      phase: "load",
      message: `payload: the code of ${what} could not load (${reason}); check that the page serves every file of herceg's assets`,
    },
    error,
  );
}

/**
 * `promise`, or the signal's reason as soon as it aborts. It handles
 * `promise` either way, so a failure after the abort is not left unhandled.
 */
function abortable<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
