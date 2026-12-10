// Scales of categories with fixed outputs: a chart's or a grid's `scales`
// of type "ordinal", and the default ones an unnamed field reads ("symbol",
// "dash", and "color" where the chart or grid declares it). A value's
// place in the domain is kept for the scale's life, so a value keeps its
// output as data streams, leaves, and comes back, in every mark, panel, or
// cell reading the scale. Without a declared "color", a chart's field
// takes the chart's colors of what its values stand for
// (marks/features/identity-colors.ts). A missing category, where a field
// display includes it, is the value null: its place is null's in a given
// domain, else after the values read before it; `map` names categories
// only (its key "null" is the category "null"). A pair of a value field and
// a series value (`{ field, value }`) is a value of its own, by its parts,
// apart from every category whatever their text.

import type { Table } from "../data/table.ts";
import type { OrdinalOutput, OrdinalScaleSpec, OrdinalValue } from "../spec/encoding.ts";
import type { SeriesPair } from "../spec/state.ts";

/**
 * A value of a scale of categories as identity keys write it (see
 * model/identity.ts): a category (null, the missing category) as JSON, a
 * pair as its parts `["revenue","North"]`, so that no two values, whatever
 * they write, share one.
 */
export function ordinalKey(value: OrdinalValue): string {
  return JSON.stringify(isPairValue(value) ? [value.field, value.value] : value);
}

/** Whether a scale's value is a pair (`{ field, value }`) rather than a category. */
export function isPairValue(value: OrdinalValue): value is SeriesPair {
  return value !== null && typeof value === "object";
}

/**
 * The outputs values take by their place in a scale's domain where its
 * `map` gives none: a list cycled (a theme's palette), or an output per
 * place (a grid's palette references, which its renderer cycles).
 */
export type Defaults<V> = readonly V[] | ((place: number) => V);

/** What channels read a field's values through: a scale of the chart's or grid's, or a chart's colors by identity. */
export interface CategoryScale {
  readonly name: string;
  readonly spec: OrdinalScaleSpec | undefined;
  /** Reads `field` of `table` into the domain from now on. */
  read(table: Table, field: string): void;
  /** A value's place in the domain (null: the missing category's); undefined outside an explicit domain. */
  place(value: OrdinalValue): number | undefined;
  /** A value's output, as `OrdinalScale.output`. */
  output<V>(value: OrdinalValue, defaults: Defaults<V>, fallback: V): V;
  /** The output of missing values, where the scale gives them one. */
  missing?(): string | undefined;
}

/** A field of a mark's table a scale reads its values from. */
interface Source {
  table: Table;
  field: string;
  /** The table version last read. */
  version: number;
}

export class OrdinalScale implements CategoryScale {
  readonly name: string;
  readonly spec: OrdinalScaleSpec | undefined;
  /** Each category's place in the domain: sticky once given. */
  readonly #places = new Map<string | null, number>();
  /** Each pair's place, by its parts (`ordinalKey`), in the same order as categories'. */
  readonly #pairs = new Map<string, number>();
  /** The domain's values, in order. */
  readonly #values: OrdinalValue[] = [];
  /** `map`'s outputs of categories and of pairs (by `ordinalKey`), where given as entries. */
  readonly #mapped: Map<string, OrdinalOutput> | undefined;
  readonly #sources: Source[] = [];

  /**
   * `previous`, the scale of the configuration before with the same
   * settings, hands over its values' places, not the tables it read.
   */
  constructor(name: string, spec: OrdinalScaleSpec | undefined, previous?: OrdinalScale) {
    this.name = name;
    this.spec = spec;
    const map = spec?.map;
    this.#mapped = Array.isArray(map)
      ? new Map(map.map(([value, output]) => [ordinalKey(value), output]))
      : undefined;
    if (previous) for (const value of previous.#values) this.#add(value);
    for (const value of spec?.domain ?? []) this.#add(value);
  }

  /** Reads `field` of `table` into the domain from now on, unless the domain is given. */
  read(table: Table, field: string): void {
    if (this.spec?.domain) return;
    if (!this.#sources.some((s) => s.table === table && s.field === field))
      this.#sources.push({ table, field, version: -1 });
  }

  /**
   * Brings the domain up to date with the fields it reads, in the order the
   * marks read them: each field's dictionary in its order (a pandas
   * Categorical's or Arrow dictionary's own; first appearance for strings).
   */
  update(): void {
    for (const source of this.#sources) {
      const { table, field } = source;
      if (source.version === table.version) continue;
      source.version = table.version;
      for (const value of table.categories(field as never).dictionary) this.#add(value);
    }
  }

  #add(value: OrdinalValue): void {
    if (isPairValue(value)) {
      const key = ordinalKey(value);
      if (this.#pairs.has(key)) return;
      this.#pairs.set(key, this.#values.length);
    } else if (!this.#places.has(value)) this.#places.set(value, this.#values.length);
    else return;
    this.#values.push(value);
  }

  /** A value's place in the domain; undefined outside an explicit domain. */
  place(value: OrdinalValue): number | undefined {
    if (!this.spec?.domain) this.#add(value);
    return isPairValue(value) ? this.#pairs.get(ordinalKey(value)) : this.#places.get(value);
  }

  /** The domain's values, in order. */
  get domain(): readonly OrdinalValue[] {
    return this.#values;
  }

  /**
   * A value's output: its `map` entry, else the output of its place among
   * `defaults` (cycled), else (outside an explicit domain, or with no
   * defaults) `unknown`, or `fallback` without one.
   */
  output<V>(value: OrdinalValue, defaults: Defaults<V>, fallback: V): V {
    // A pair takes its place as it is looked up, mapped or not, since no
    // field's dictionary reads pairs in: a mapped pair moves no other's.
    if (isPairValue(value)) this.place(value);
    const map = this.spec?.map;
    const mapped =
      value === null
        ? undefined
        : this.#mapped
          ? this.#mapped.get(ordinalKey(value))
          : typeof value === "string" && map && Object.hasOwn(map, value)
            ? (map as Readonly<Record<string, OrdinalOutput>>)[value]
            : undefined;
    if (mapped !== undefined) return mapped as V;
    const place = this.place(value);
    const output = place === undefined ? undefined : defaultAt(defaults, place);
    return output ?? (this.spec?.unknown as V | undefined) ?? fallback;
  }
}

/** The default output at `place`: the list's, cycled; undefined for an empty list. */
export function defaultAt<V>(defaults: Defaults<V>, place: number): V | undefined {
  if (typeof defaults === "function") return defaults(place);
  return defaults.length > 0 ? defaults[place % defaults.length] : undefined;
}
