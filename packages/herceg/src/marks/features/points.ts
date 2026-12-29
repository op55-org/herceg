// Points' channels, compiled (see `PointChannels`): what a channel reading
// a field through a scale, an identity scale, or a condition gives each row
// (`PointLooks`), for the table's current version. Rows read small integers
// (a field's dictionary code, a condition's truth) or, through an identity
// scale of numbers, their value: nothing is made per row. Points leave out
// a row missing a value a channel reads, as they leave out rows missing any
// value they encode; a value a scale leaves unmapped takes the channel's
// fallback: the theme's muted color, no shape drawn, the mark's own size,
// opaque. A list takes, for each row, its first entry's output the row
// has, else the channel's fallback; one ending in the series' color (see
// `seriesTail`) gives rows without another output their series' color.

import type { Table } from "../../data/table.ts";
import { symbolReach } from "../../draw/symbol-shapes.ts";
import {
  type Channel,
  type Check,
  channelRevision,
  compileChannel,
  type ScaleOf,
  scaledOutputs,
} from "../../encoding/channels.ts";
import type { ChartFields } from "../../fields/chart.ts";
import type { FeatureKit, PointChannel, PointChannels, PointLooks } from "../../model/features.ts";
import type { ChannelName } from "../../spec/channels.ts";
import type { SymbolName } from "../../spec/encoding.ts";
import { CYCLE, SYMBOLS } from "../../spec/symbols.ts";
import type { PaintReader, Theme } from "../../theme.ts";
import type { GlyphKey } from "../mark.ts";
import type { MarkRows } from "../rows.ts";
import type { Series } from "../series.ts";
import { displayFields, outputCheck, readsSeries, seriesTail } from "./channels.ts";
import { sourceOf } from "./identity.ts";
import { markerPath } from "./markers.ts";
import { keyedFields } from "./row-styles.ts";
import { subset } from "./runs.ts";

/** Legend glyphs: circles of this radius, other shapes reaching at most KEY_REACH (as points' series). */
const KEY_RADIUS = 4.5;
const KEY_REACH = 6;
/** The shapes symbol fields take in turn. */
const SHAPES = SYMBOLS.slice(0, CYCLE);

/** A channel compiled, with the check of its outputs and its option's path. */
interface Compiled<V> {
  readonly channel: Channel<V>;
  readonly check: Check;
  readonly path: string;
}

/** A channel's output for each row, as a number: a palette index, an area, a shape's index. */
type Rows = (row: number) => number;

/** Counts what no short key names. */
let made = 0;

export class PointStyles {
  readonly #kit: FeatureKit;
  readonly #table: Table;
  readonly #own: PointChannels;
  /** The field the mark's series are split by. */
  readonly #series: string | undefined;
  /** The color channel, where rows take colors of their own; else the series' colors are its. */
  readonly #color: Compiled<string> | undefined;
  readonly #seriesColor: Channel<string> | undefined;
  /** Whether the color channel is a list ending in the series' color, which rows without another take. */
  readonly #tail: boolean;
  /** With `#tail`: each series' color's index among the looks' colors, by its source, as series attach. */
  readonly #seriesTones = new Map<string | null, number>();
  /** The looks' colors' indexes, made as rows (and series) take colors. */
  #tone: ((color: string) => number) | undefined;
  /** What `#outputs` gives rows, for the looks' key. */
  #given: unknown[] = [];
  readonly #size: Compiled<number> | undefined;
  readonly #opacity: Compiled<number> | undefined;
  readonly #symbol: Compiled<SymbolName> | undefined;
  /** The chart's field displays, which name keys and write their values. */
  readonly #fields: ChartFields | undefined;
  /** The rows the mark draws (marks/rows.ts), which checks, keys, and reach read. */
  readonly #rows: () => MarkRows;
  #theme: Theme | undefined;
  #paint: PaintReader = (value) => value;
  #looks:
    | { version: number; subset: string | undefined; scaled: number; looks: PointLooks }
    | undefined;

  constructor(
    kit: FeatureKit,
    own: PointChannels,
    table: Table,
    rows: () => MarkRows,
    scales: ScaleOf,
    path: string,
    series: string | undefined,
    fields?: ChartFields,
  ) {
    this.#kit = kit;
    this.#fields = fields;
    this.#table = table;
    this.#rows = rows;
    this.#own = own;
    this.#series = series;
    const compile = <V>(
      given: PointChannel<V> | undefined,
      name: ChannelName,
    ): Compiled<V> | undefined => {
      if (!given) return undefined;
      const at = `${path} ${given.path}`;
      const { spec } = given;
      for (const [i, entry] of (Array.isArray(spec) ? spec : [spec]).entries()) {
        const where = Array.isArray(spec) ? `${at}[${i}]` : at;
        if (name !== "color" && "series" in entry)
          throw new TypeError(
            `${where}: { series: true } names series through a scale, which points' ${name === "symbol" ? "shapes" : "sizes and opacities"} do not read; give a field`,
          );
        // Categories' sizes and opacities have no default: a scale says them
        // (a missing field is refused as the channel compiles).
        if (
          (name === "size" || name === "opacity") &&
          "field" in entry &&
          entry.scale === undefined &&
          table.has(entry.field) &&
          table.kind(entry.field) === "category"
        )
          throw new TypeError(
            `${where}.field: field "${entry.field}" holds categories, which ${name === "size" ? "sizes" : "opacities"} read through a scale mapping them; give scale, the name of one of the chart's scales`,
          );
      }
      const check = outputCheck(name, kit.isColor);
      return {
        channel: compileChannel(spec, table, scales, name, check, at, name),
        check,
        path: at,
      };
    };
    const color = compile(own.color, "color");
    // A constant, the series field, and the series' names color series, not
    // rows; a list's rows its other entries, and its series its tail.
    const [byRow, tail] = seriesTail(color?.channel, series);
    const bySeries =
      !tail && color && (color.channel.kind === "value" || readsSeries(color.channel, series));
    this.#color = bySeries || !byRow ? undefined : color && { ...color, channel: byRow };
    this.#seriesColor = bySeries ? color.channel : tail;
    // A list of the tail alone colors series as the tail alone does.
    this.#tail = tail !== undefined && byRow !== undefined;
    this.#size = compile(own.size, "size");
    this.#opacity = compile(own.opacity, "opacity");
    this.#symbol = compile(own.symbol, "symbol");
  }

  /** Reads `theme`'s palette for values the scales do not map, and colors by `paint`. */
  use(theme: Theme, paint: PaintReader): void {
    if (theme !== this.#theme || paint !== this.#paint) this.#looks = undefined;
    this.#theme = theme;
    this.#paint = paint;
  }

  /**
   * The color of the series of `name` (its label `label`): its channel's,
   * where the channel colors series; the theme's muted color where rows
   * have colors of their own (as legends list the series); else undefined.
   */
  seriesColor(name: string | null, label: string | null | undefined): string | undefined {
    const theme = this.#theme;
    const channel = this.#seriesColor;
    if (!channel) return this.#color ? theme?.muted : undefined;
    if (!theme) return undefined;
    if (channel.kind === "value") return channel.value;
    if (channel.kind !== "field" && channel.kind !== "series") return undefined;
    const value = channel.kind === "series" ? (label === undefined ? name : label) : name;
    return channel.scale.output(value, theme.palette, theme.muted);
  }

  /** The number fields whose display colors a color list reads, which the chart's legends key. */
  get displayColors(): string[] | undefined {
    const c = this.#color?.channel;
    const fields = c?.kind === "list" ? displayFields(c) : [];
    return fields.length > 0 ? fields : undefined;
  }

  /**
   * Takes series `s`'s color among the looks' colors, which its rows that
   * no other entry of a color list ending in the series' color take.
   */
  attach(s: Series): void {
    if (!this.#tail) return;
    this.looks();
    this.#seriesTones.set(sourceOf(s.key), this.#tone!(s.color));
  }

  /** How far points reach past their centers at most, outlines included: automatic padding's room. */
  inset(): number {
    return this.looks().reach;
  }

  /** What the channels give each row, for the table's current version and the rows drawn. */
  looks(): PointLooks {
    const table = this.#table;
    const rows = this.#rows();
    const drawn = subset(rows);
    // Outputs through channel scales change with their domains, which other marks' rows may move.
    const scaled = channelRevision([this.#color, this.#size, this.#opacity].map((c) => c?.channel));
    if (
      this.#looks?.version === table.version &&
      this.#looks.subset === drawn &&
      this.#looks.scaled === scaled
    )
      return this.#looks.looks;
    const theme = this.#theme;
    const paint = this.#paint;
    const own = this.#own;
    const colors: string[] = [];
    const indexes = new Map<string, number>();
    const tone = (value: string) => {
      const painted = paint(value, this.#color!.path);
      let index = indexes.get(painted);
      if (index === undefined) {
        index = colors.push(painted) - 1;
        indexes.set(painted, index);
      }
      return index;
    };
    this.#tone = tone;
    this.#given = [];
    this.#seriesTones.clear();
    const muted = theme?.muted ?? "#999999";
    // A list ending in the series' color leaves the rows no other entry colors to it.
    let color =
      this.#color &&
      this.#outputs(
        rows,
        this.#color,
        theme?.palette ?? [],
        muted,
        tone,
        -1,
        this.#tail ? () => -1 : undefined,
      );
    if (color && this.#tail) {
      // Rows no other entry colors take their series' color, as series attach.
      const byRow = color;
      const series = this.#series;
      const codes = series === undefined ? undefined : table.categories(series as never);
      const tones = this.#seriesTones;
      color = (row) => {
        const at = byRow(row);
        if (at >= 0) return at;
        const code = codes ? codes.codes[row]! : 0;
        const source = codes ? codes.dictionary[code] : tones.keys().next().value;
        return (source === undefined ? undefined : tones.get(source)) ?? tone(muted);
      };
    }
    const fallback = Math.PI * own.radius * own.radius;
    const area = this.#size && this.#outputs(rows, this.#size, [], fallback, Number, Number.NaN);
    const opacity = this.#opacity && this.#outputs(rows, this.#opacity, [], 1, Number, Number.NaN);
    const shapeOf = (symbol: SymbolName) => SYMBOLS.indexOf(symbol);
    const shape =
      this.#symbol &&
      this.#outputs(rows, this.#symbol, SHAPES, undefined as unknown as SymbolName, shapeOf, -1);
    const symbol = this.#symbol?.channel;
    const fieldOf = (channel: Channel<unknown>): string | undefined =>
      "field" in channel
        ? channel.field
        : channel.kind === "list"
          ? channel.entries.map(fieldOf).find((field) => field !== undefined)
          : undefined;
    const required = [
      [this.#size, area],
      [this.#color, color],
      [this.#opacity, opacity],
      [this.#symbol, shape],
    ] as const;
    const checks = required.flatMap(([compiled, output]) => {
      const field = compiled && fieldOf(compiled.channel);
      return field !== undefined && output ? [[field, output] as const] : [];
    });
    // Series take colors after this, and long lists make long keys.
    const listed = this.#tail || colors.length > 100 ? ++made : colors;
    const looks = {
      key: JSON.stringify([this.#given, listed]),
      missing: checks.length
        ? (row: number) => checks.find(([, output]) => !(output(row) >= 0))?.[0]
        : undefined,
      color,
      bySeries: this.#tail,
      colors,
      area,
      opacity,
      shape,
      seriesShape:
        symbol?.kind === "field" && symbol.field === this.#series
          ? (s: Series) => shapeOf(symbol.scale.output(sourceOf(s.key), SHAPES, "circle"))
          : undefined,
      keys: this.#keys(rows),
      text: (row: number, format: (value: number) => string) => this.#text(row, format),
      ...this.#extent(rows),
    };
    this.#looks = { version: table.version, subset: drawn, scaled, looks };
    return looks;
  }

  /**
   * A channel's output for each row through `of`, `none` for a row missing
   * the value it reads; values a scale leaves unmapped take `fallback`, or
   * where it is undefined, `none`. Rows no output reaches (a failing
   * condition without otherwise, a list none of whose entries gives one)
   * take `unmet()`: `fallback`'s by default, or `none` without one; a list's
   * entries pass them on. Identity values are checked at the rows the mark
   * draws.
   */
  #outputs<V>(
    rows: MarkRows,
    { channel, check, path }: Compiled<V>,
    defaults: readonly V[],
    fallback: V | undefined,
    of: (value: V) => number,
    none: number,
    unmet = () => (fallback === undefined ? none : of(fallback)),
  ): Rows {
    const table = this.#table;
    // Of these looks alone, but where few values say all a row is given.
    const given = this.#given.push(++made) - 1;
    if (channel.kind === "value") {
      const value = of(channel.value);
      this.#given[given] = [path, value];
      return () => value;
    }
    if (channel.kind === "condition") {
      const then = of(channel.then);
      const otherwise = channel.otherwise === undefined ? unmet() : of(channel.otherwise);
      return (row) => (channel.when(row) ? then : otherwise);
    }
    if (channel.kind === "list") {
      // Values an entry's scale leaves unmapped give no output, so the next entry is read.
      const entries = channel.entries.map((entry, i) =>
        this.#outputs(
          rows,
          { channel: entry, check, path: `${path}[${i}]` },
          defaults,
          undefined,
          of,
          none,
          () => none,
        ),
      );
      const rest = unmet();
      return (row) => {
        for (const entry of entries) {
          const out = entry(row);
          if (!(out === none || Number.isNaN(out))) return out;
        }
        return rest;
      };
    }
    if (channel.kind === "display") {
      // Values without a display color give none.
      const values = table.numbers(channel.field as never);
      const { colors, index } = channel.colors;
      const tones = colors.map((color) => of(color as V));
      return (row) => tones[index(values[row]!) - 1] ?? none;
    }
    if (channel.kind === "series") return () => none;
    if (channel.kind === "scaled") {
      const values = table.numbers(channel.field as never);
      // Sizes and opacities are their outputs.
      if (!channel.scale.colors) {
        const map = channel.scale.numberOutputs(channel.limits);
        return (row) => {
          const out = map(values[row]!);
          return Number.isNaN(out) ? none : out;
        };
      }
      // Rows of one color share its number: a ramp's colors, each read once.
      const color = channel.scale.colorOutputs();
      const known = new Map<string | number, number>();
      return (row) => {
        const output = color(values[row]!);
        if (output === undefined) return none;
        let at = known.get(output);
        if (at === undefined) {
          at = of(output as V);
          known.set(output, at);
        }
        return at;
      };
    }
    if (channel.kind === "identity" && channel.numbers) {
      // The values are the outputs, checked over their extent; others are missing.
      const values = table.numbers(channel.field as never);
      for (const value of extentOf(rows, channel.field) ?? []) check(value, `${path}.field`);
      return (row) => (Number.isFinite(values[row]!) ? values[row]! : none);
    }
    const { codes, dictionary } = table.categories(channel.field as never);
    const held = heldCodes(rows, codes, dictionary.length);
    const outputs = dictionary.map((value, code) => {
      if (channel.kind === "identity") {
        // Values of rows the mark does not draw are neither checked nor drawn.
        if (held && !held[code]) return none;
        check(value, `${path}.field`);
      }
      // Number fields read without a scale (display colors too) are the mark's own (marks/point.ts).
      const output =
        channel.kind === "identity"
          ? (value as V)
          : (channel as Extract<Channel<V>, { kind: "field" }>).scale.output(
              value,
              defaults,
              fallback as V,
            );
      return output === undefined ? none : of(output);
    });
    // A field whose display keeps its missing category maps null too, where
    // rows miss it (an unseen null takes no palette place).
    let missing = none;
    if (channel.kind === "field" && channel.missing && lacksCategory(rows, codes)) {
      const output = channel.scale.output(null, defaults, fallback as V);
      if (output !== undefined) missing = of(output);
    }
    if (dictionary.length <= 100)
      this.#given[given] = [path, channel.field, dictionary, outputs, missing];
    return (row) => {
      const code = codes[row]!;
      return code < 0 ? missing : outputs[code]!;
    };
  }

  /**
   * Keys of the values field channels map through ordinal scales (none for
   * the series field, which the series' entries show): a declared domain's
   * values, held or not, else the values rows hold, in the scale's order,
   * written as the field's display writes them.
   */
  #keys(rows: MarkRows): GlyphKey[] {
    const keys: GlyphKey[] = [];
    const kit = this.#kit;
    const key = <V>(
      compiled: Compiled<V> | undefined,
      channel: GlyphKey["channel"],
      entry: (
        value: string | null,
        c: Extract<Channel<V>, { kind: "field" }>,
      ) => GlyphKey["entries"][number],
    ) => {
      // A field alone, or a list's: each scale read in a list keys its values.
      for (const c of keyedFields(compiled?.channel, this.#series)) {
        const { codes, dictionary } = this.#table.categories(c.field as never);
        const held = heldCodes(rows, codes, dictionary.length) ?? new Uint8Array(dictionary.length);
        if (!rows.positions) for (const code of codes) if (code >= 0) held[code] = 1;
        const placeOf = (value: string | null) => c.scale.place(value) ?? Infinity;
        let values: (string | null)[] = dictionary.filter((_, code) => held[code]);
        // The missing category, where kept and a row lacks one.
        if (c.missing && lacksCategory(rows, codes)) values.push(null);
        values.sort((a, b) => placeOf(a) - placeOf(b));
        // A declared domain whole, then values held outside it; null only
        // where kept. A field's values are categories: pairs are series'.
        const domain = c.scale.spec?.domain?.filter((value): value is string | null =>
          value === null ? !!c.missing : typeof value === "string",
        );
        if (domain) values = [...domain, ...values.filter((value) => !domain.includes(value))];
        const raw: GlyphKey = {
          title: c.field,
          channel,
          scale: c.scale.name,
          entries: values.map((value) => ({
            ...entry(value, c),
            ...(value === null && { missing: true }),
          })),
        };
        // Named and written as the field's display writes them.
        keys.push(this.#fields?.key(this.#table, c.field, raw) ?? raw);
      }
    };
    const circle = markerPath(kit, "circle", 0, 0, KEY_RADIUS);
    // Entries are labeled by their values, the missing category's by its text.
    key(this.#color, "color", (value, c) => {
      const theme = this.#theme;
      const output = c.scale.output(value, theme?.palette ?? [], theme?.muted ?? "#999999");
      const color = this.#paint(output, this.#color!.path);
      return { label: value ?? "–", glyph: circle, r: KEY_RADIUS, color };
    });
    key(this.#symbol, "shape", (value, c) => {
      const label = value ?? "–";
      const shape = c.scale.output(value, SHAPES, undefined as unknown as SymbolName);
      if (shape === undefined) return { label, glyph: "", r: 0 };
      const reach = symbolReach(shape);
      const r = Math.min(KEY_RADIUS, KEY_REACH / reach);
      return { label, glyph: markerPath(kit, shape, 0, 0, r), r: r * reach, shape };
    });
    key(this.#size, "size", (value, c) => {
      const area = c.scale.output(value, [], Math.PI * this.#own.radius ** 2);
      const r = Math.sqrt(area / Math.PI);
      return { label: value ?? "–", glyph: markerPath(kit, "circle", 0, 0, r), r };
    });
    return keys;
  }

  /** The values a row's channels read, after its y value in its text: ", kind Threshold". */
  #text(row: number, format: (value: number) => string): string {
    const table = this.#table;
    const named = new Set<string>();
    let text = "";
    // The fields of a list's entries too, each once.
    const channels = [this.#color, this.#size, this.#opacity, this.#symbol].flatMap(
      (compiled): readonly (Channel<unknown> | undefined)[] => {
        const c = compiled?.channel as Channel<unknown> | undefined;
        return c?.kind === "list" ? c.entries : [c];
      },
    );
    for (const c of channels) {
      if (!c || (c.kind !== "field" && c.kind !== "identity" && c.kind !== "scaled")) continue;
      if (c.field === this.#series || named.has(c.field)) continue;
      named.add(c.field);
      // Named and written as the field's display does.
      const labeled = this.#fields?.labeled(table, c.field, row, format);
      if (labeled) text += `, ${labeled}`;
      else if (table.kind(c.field) === "category") {
        const { codes, dictionary } = table.categories(c.field as never);
        text += `, ${c.field} ${dictionary[codes[row]!] ?? ""}`;
      } else text += `, ${c.field} ${format(table.numbers(c.field as never)[row]!)}`;
    }
    return text;
  }

  /** Points' largest radius, and how far they reach from their centers at most: by the farthest-reaching shape, and half the outline. */
  #extent(rows: MarkRows): Pick<PointLooks, "radius" | "reach"> {
    const own = this.#own;
    const table = this.#table;
    const most = <V>(c: Channel<V> | undefined, defaults: readonly V[], fallback: V): V[] => {
      if (!c) return [];
      if (c.kind === "value") return [c.value];
      if (c.kind === "condition") return [c.then, c.otherwise ?? fallback];
      // A list's entries', and the fallback rows none of them gives an output take.
      if (c.kind === "list")
        return [...c.entries.flatMap((entry) => most(entry, defaults, fallback)), fallback];
      if (c.kind === "identity") {
        if (c.numbers) return (extentOf(rows, c.field) ?? []) as V[];
        const { codes, dictionary } = table.categories(c.field as never);
        const held = heldCodes(rows, codes, dictionary.length);
        return (held ? dictionary.filter((_, code) => held[code]) : dictionary) as V[];
      }
      if (c.kind === "scaled") {
        // Its outputs are monotonic: the farthest are at the ends of the values
        // it can take (a log's positive ones) or of the domain.
        const ends = [...(c.scale.extentOf(rows, c.field) ?? []), ...(c.scale.domain ?? [])];
        const of = scaledOutputs(c);
        return ends.flatMap((value) => of(value) ?? []) as V[];
      }
      if (c.kind !== "field") return [];
      // Values the scale leaves unmapped take `unknown`, else the fallback.
      const { map, unknown } = c.scale.spec ?? {};
      return [
        ...defaults,
        ...(Object.values(map ?? {}) as V[]),
        (unknown as V | undefined) ?? fallback,
      ];
    };
    const areas = most(this.#size?.channel, [], Math.PI * own.radius ** 2);
    const radius = areas.length > 0 ? Math.sqrt(Math.max(...areas) / Math.PI) : own.radius;
    const shapes = this.#symbol ? most(this.#symbol.channel, SHAPES, own.shape) : [own.shape];
    const reach = Math.max(
      0,
      ...shapes.filter((s) => SYMBOLS.includes(s)).map((s) => symbolReach(s)),
    );
    return { radius, reach: radius * reach + own.outline / 2 };
  }
}

/**
 * Which categories the rows a mark draws hold, 1 each, where it draws some
 * of its table's rows; undefined where it draws them all.
 */
function heldCodes(rows: MarkRows, codes: Int32Array, count: number): Uint8Array | undefined {
  const { positions } = rows;
  if (!positions) return undefined;
  const held = new Uint8Array(count);
  for (let k = 0; k < positions.length; k++) {
    const code = codes[positions[k]!]!;
    if (code >= 0) held[code] = 1;
  }
  return held;
}

/** Whether a row a mark draws lacks a category (its code -1). */
function lacksCategory({ positions }: MarkRows, codes: Int32Array): boolean {
  const count = positions ? positions.length : codes.length;
  for (let k = 0; k < count; k++) if (codes[positions ? positions[k]! : k]! < 0) return true;
  return false;
}

/**
 * The least and greatest finite value of a number field at the rows a mark
 * draws: as `extentAt` (marks/rows.ts) gives it, which this chunk does not
 * import from the line chart's.
 */
function extentOf(rows: MarkRows, field: string): readonly [number, number] | undefined {
  const { table, positions } = rows;
  if (!positions) return table.extent(field as never);
  const values = table.numbers(field as never);
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < positions.length; k++) {
    const value = values[positions[k]!]!;
    if (value < min && value > Number.NEGATIVE_INFINITY) min = value;
    if (value > max && value < Number.POSITIVE_INFINITY) max = value;
  }
  return min <= max ? [min, max] : undefined;
}
