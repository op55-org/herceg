// Position scales of the chart's own, named in its `scales` with a type
// ("linear", "log", or "time"): marks place values on one with `{ field,
// scale }` and `{ data, scale }` (marks/row-bindings.ts). A scale has one
// domain per instance, the chart's or with scope "panel" each panel's, from
// what the marks there place on it, as its settings set it; and it
// projects along x or y over each panel's plot, padded as its settings
// say: by default with room for what marks draw past their values, sized
// for the shortest plot sharing the instance. Nothing zooms it: its domain
// holds all of its data.

import type { Formatter } from "../format/format.ts";
import type { Mark } from "../marks/mark.ts";
import type { AxisContext } from "../model/axis.ts";
import type { CompiledScales, GuideKit, MarkRoom, OwnScales } from "../model/guides.ts";
import type { MarkSeries } from "../model/inspect.ts";
import type { ChartConfig } from "../model/model.ts";
import type { ScaleSpec } from "../spec/spec.ts";
import type { AxisGuideOptions, AxisOptions } from "./options.ts";

/** The types of position scales. */
const TYPES = ["linear", "log", "time"];

/** Ticks a domain of the chart's own is rounded for: it is set before any plot's size is known. */
const COUNT = 5;

/** A scale instance's domain, and where its ticks go when fitted to one instant (`loneInstant`). */
type Instance = readonly [domain: [number, number], lone?: [number, number] | undefined];

/** The places of marks a scale of the chart's own may be named at. */
const PLACES = ["x", "y", "x1", "x2", "y1", "y2"];

/**
 * The chart's position scales of its own, with how each is planned
 * (`context`, the compiler's), checked against what marks name; undefined
 * when it has none.
 */
export function ownScales(
  kit: GuideKit,
  config: ChartConfig,
  context: (context: AxisContext, name: string) => AxisContext,
  path: (name: string) => string,
): CompiledScales | undefined {
  const own = new Map<string, ScaleSpec>();
  // Scales with a range map channels other than position (encoding/channel-scales.ts).
  for (const [name, spec] of Object.entries(config.scales ?? {}))
    if (
      !["x", "y", "yRight"].includes(name) &&
      TYPES.includes(spec?.type as string) &&
      !("range" in spec!)
    ) {
      // Scales of their own are continuous: their domain is two ends. Specs
      // are checked so before; options given in code here.
      const at = path(name);
      const { domain, type } = spec as ScaleSpec;
      if (domain && !kit.domainEnds(domain, type === "time" ? "UTC" : undefined))
        throw new kit.ChartError({
          code: "invalid-option",
          path: `${at}.domain`,
          message: kit.unsuitedDomain(`chart ${at}`, true).message,
        });
      own.set(name, spec as ScaleSpec);
    }
  const declared = new Set(config.yAxes?.map(({ name }) => name));
  config.marks.forEach((mark, i) => {
    const axis = kit.scaleOfAxis(mark.spec.axis);
    for (const [at, name, value] of named(mark)) {
      // A rule's span runs across it: along y for a rule at an x.
      const along = at.startsWith("span")
        ? (mark.spec as { x?: unknown }).x !== undefined
          ? "y"
          : "x"
        : at.replace("at.", "")[0];
      // A y naming the value axis the mark is on is on that axis (marks/row-bindings.ts).
      if (name === axis && along === "y") continue;
      if (!own.has(name))
        throw new kit.ChartError({
          code: "unknown-reference",
          path: `marks[${i}].${at}.scale`,
          message: `chart marks[${i}].${at}.scale: ${
            !declared.has(name)
              ? `the chart has no position scale "${name}"; name x, y, or yRight, or add scales: { ${name}: { type: "linear" } }`
              : along === "y"
                ? `value axis "${name}" of yAxes places the y of marks on it; give the mark axis: "${name}"`
                : `value axis "${name}" of yAxes places values along y only; name x, or a scale of the chart's own`
          }`,
        });
      if (typeof value === "string")
        throw new kit.ChartError({
          code: "invalid-option",
          path: `marks[${i}].${at}.data`,
          message: `chart marks[${i}].${at}.data: scale "${name}" places numbers and times, not "${value}"; give a number`,
        });
    }
  });
  if (own.size === 0) return undefined;
  // The scale's ticks are written in its axis' format, as the axes x and y
  // have their home axis'; its values in its tooltipFormat, else the format
  // its fields agree on, else the default.
  const specOf = (name: string, spec: ScaleSpec): AxisOptions => {
    const axis = config.guides?.find(
      (guide): guide is AxisGuideOptions =>
        guide.type === "axis" && guide.scale === name && guide.format !== undefined,
    );
    return axis ? { ...spec, format: axis.format! } : spec;
  };
  // Each instance's domain, by what it was found from, kept while that stays.
  const kept = new Map<string, readonly [string, Instance]>();
  return {
    resolve({
      split,
      hidden,
      groups,
      zone,
      weekStart,
      locale,
      instances,
      room,
      headroom,
      length,
      features,
    }) {
      const contexts = new Map(
        [...own].map(([name, spec]) => [
          name,
          context({ type: spec.type!, spec: specOf(name, spec), zone, weekStart, locale }, name),
        ]),
      );
      /**
       * The domain of `name` over what `among` draws, and where its ticks
       * go when fitted to one instant (`loneInstant`).
       */
      const domainOf = (name: string, among: readonly MarkSeries[]): Instance => {
        const ctx = contexts.get(name)!;
        const spec = own.get(name)!;
        if (spec.domain)
          return [kit.usableDomain(kit.domainEnds(spec.domain, ctx.zone)!, ctx.type)];
        const log = ctx.type === "log";
        // Zero where the settings say, else where marks stand on it (bars).
        let stands = false;
        // Whether it measures values, as the chart's y does and its x over categories.
        let measures = false;
        const extents = among.map(
          ({ mark, series, rows }): [Mark, [number, number] | undefined] => {
            const parts: (readonly [number, number] | undefined)[] = [];
            const shown = series.filter((s) => !hidden(mark, s));
            for (const axis of ["x", "y"] as const) {
              if (!on(mark, axis, name)) {
                parts.push(mark.scaleExtent?.(name, axis, log, rows, features));
                continue;
              }
              // As the mark measures its values on its axes: what its
              // features draw, positions of hidden series too.
              parts.push(
                axis === "x"
                  ? mark.xExtent(
                      mark.tooltip === "y" ? shown : series,
                      log,
                      undefined,
                      rows,
                      features,
                    )
                  : mark.yExtent(shown, -Infinity, Infinity, log, undefined, rows, features),
              );
              if (mark.zero === axis && shown.length > 0) stands = true;
              if (axis === "y" || mark.zero === axis || mark.channelKind("y") === "category")
                measures = true;
            }
            return [mark, kit.unionExtent(parts)];
          },
        );
        let extent = kit.domainExtent(extents);
        if ((spec.zero ?? stands) && !log && extent) extent = kit.unionExtent([extent, [0, 0]]);
        const domain = kit.niceAxisDomain(
          (measures ? kit.valueDomain : kit.usableDomain)(extent, ctx.type),
          ctx,
          COUNT,
          spec.nice ?? true,
        );
        return [domain, kit.loneInstant(extent, ctx.type)];
      };
      /**
       * What a domain is found from: the marks, their tables' versions and
       * views' revisions, the panel's parts of their rows, and the series shown.
       */
      const drawn = (among: readonly MarkSeries[]) =>
        among
          .map(({ mark, series, rows }) => {
            const shown = series.filter((s) => !hidden(mark, s));
            const keys = shown.map((s) => `${s.key}#${s.length}`).join();
            const parts = rows?.map((part) => part.length).join(".");
            return `${config.marks.indexOf(mark)} ${mark.table?.version} ${mark.view?.revision} ${parts} ${keys}`;
          })
          .join("|");
      // Each panel's instance of each scale, as its scope says, each
      // instance's domain, and what its panels draw.
      const domains = new Map<
        string,
        { of: readonly number[]; instances: Instance[]; among: MarkSeries[][] }
      >();
      for (const [name, spec] of own) {
        const of = instances(spec.scope, `chart ${path(name)}.scope`);
        const among: MarkSeries[][] = [];
        split.panels.forEach((entries, i) => {
          const g = of[i]!;
          among[g] = [
            ...(among[g] ?? []),
            ...entries.filter((_, m) => split.members?.[i]?.[m] !== false),
          ];
        });
        const found = Array.from(among, (entries = [], g): Instance => {
          const key = `${name} ${g}`;
          const from = drawn(entries);
          const cached = kept.get(key);
          if (cached?.[0] === from) return cached[1];
          const made = domainOf(name, entries);
          kept.set(key, [from, made]);
          return made;
        });
        domains.set(name, { of, instances: found, among });
      }
      /** Scale `name`'s instance in panel `i`. */
      const instance = (name: string, i: number) => {
        const { of, instances: found } = domains.get(name)!;
        return found[of[i] ?? 0] ?? found[0]!;
      };
      /** Scale `name`'s domain in panel `i`. */
      const domain = (name: string, i: number) => instance(name, i)[0];
      /**
       * What scale `name` shows in panel `i` along `axis`, `pixels` long
       * (by default the shortest of the instance's plots): its domain with
       * the padding given, or room for what its marks draw past their values.
       */
      const shown = (name: string, i: number, axis: "x" | "y", pixels?: number) => {
        const { of, among } = domains.get(name)!;
        const g = of[i] ?? 0;
        const size =
          pixels ?? Math.min(...of.flatMap((h, j) => (h === g ? [length(j, axis)] : [])), Infinity);
        const context = contexts.get(name)!;
        const fitted = domain(name, i);
        if (context.padding) return context.padding.pad(fitted, size);
        if (own.get(name)!.domain) return fitted;
        let [low, high] = [0, 0];
        let clear: MarkRoom["clearDomain"];
        for (const { mark, series } of among[g] ?? []) {
          if (!on(mark, axis, name)) continue;
          const drawn = room(mark);
          const inset = drawn?.inset?.[axis] ?? 0;
          const head =
            mark.zero === axis
              ? headroom(
                  mark,
                  series.filter((s) => !hidden(mark, s)),
                )
              : 0;
          if (mark.spec.type === "bar" || ((inset || head) && !clear)) clear = drawn?.clearDomain;
          const log = context.type === "log";
          low = Math.max(low, inset + (!log && fitted[0] < 0 ? head : 0));
          high = Math.max(high, inset + (log || fitted[1] > 0 ? head : 0));
        }
        return (
          clear?.(fitted, low, high, size, context.type, {
            axis,
            marks: among[g] ?? [],
            groups,
            name,
            context,
          }) ?? fitted
        );
      };
      const scales: OwnScales = {
        groupOf: (name) => domains.get(name)?.of,
        set: [...own].flatMap(([name, spec]) => (spec.domain ? [name] : [])),
        scale(name, axis, i, plot) {
          const range: [number, number] =
            axis === "x" ? [plot.x, plot.x + plot.width] : [plot.y + plot.height, plot.y];
          return kit.createScale(contexts.get(name)!, shown(name, i, axis), range);
        },
        plan(name, i, size, across, start) {
          const context = contexts.get(name);
          if (!context) return undefined;
          const from = start ?? 0;
          const range: [number, number] = across ? [from, from + size] : [from + size, from];
          const count = kit.tickCountOf(context, size, across);
          // Ticks within the domain, inside its padding; before panels are
          // placed (no `start`), padded for the size given.
          const shows = shown(name, i, across ? "x" : "y", start === undefined ? size : undefined);
          const [fitted, lone] = instance(name, i);
          return kit.planAxis(context, shows, range, count, lone ?? fitted);
        },
        formats(mark, i, plot, numbers) {
          const formats: { x?: Formatter; y?: Formatter } = {};
          for (const axis of ["x", "y"] as const) {
            const bound = mark.bound?.[axis];
            if (bound?.kind === "scale")
              formats[axis] = kit.tooltipFormatter(
                contexts.get(bound.scale)!,
                scales.scale(bound.scale, axis, i, plot),
                numbers,
              );
          }
          return formats;
        },
      };
      return scales;
    },
  };
}

/** Whether `mark` places its rows along `axis` on scale `name`. */
function on(mark: Mark, axis: "x" | "y", name: string): boolean {
  const bound = mark.bound?.[axis];
  return bound?.kind === "scale" && bound.scale === name;
}

/**
 * The scales of the chart's own `mark` places values on: each place's
 * path, the scale's name, and the value given there.
 */
function named(mark: ChartConfig["marks"][number]): [string, string, unknown][] {
  const spec = mark.spec as unknown as Record<string, unknown> & {
    at?: Record<string, unknown>;
    span?: readonly unknown[];
  };
  const places: [string, unknown][] = [
    ...PLACES.map((key): [string, unknown] => [key, spec[key]]),
    ...Object.entries(spec.at ?? {}).map(([key, place]): [string, unknown] => [`at.${key}`, place]),
    ...(spec.span ?? []).map((place, k): [string, unknown] => [`span[${k}]`, place]),
  ];
  return places.flatMap(([at, place]) => {
    const { scale, data } = (place ?? {}) as { scale?: unknown; data?: unknown };
    return typeof scale === "string" && !["x", "y", "yRight"].includes(scale)
      ? [[at, scale, data] as [string, string, unknown]]
      : [];
  });
}
