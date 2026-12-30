// Field displays compiled without a chart: `compileFields` (herceg/fields),
// and grid models' `fields`, which a grid compiles when it is given rules,
// since it writes its cells synchronously. Displays write with the formatters
// and zone arithmetic imported here; a chart's own compile through its kit
// (fields/chart.ts).

import { origins } from "../data/origin.ts";
import type { RowView } from "../data/row-view.ts";
import type { PositionField, Schema, Table } from "../data/table.ts";
import { formatNumber, minusSign, numberFormatter, timeFormatter } from "../format/format.ts";
import { NUMBER, numberWriter } from "../format/plain.ts";
import { toWall } from "../format/zone.ts";
import type { DisplayedKind, FieldDisplay } from "../spec/fields.ts";
import { KINDS, shown } from "./check.ts";
import {
  type CompiledFields,
  type DisplayedField,
  type DisplaySettings,
  displayed,
  isCompiled,
  type ReadField,
} from "./display.ts";
import type { LinkRows, LinkWrite } from "./links.ts";
import {
  applies,
  type FieldDisplays,
  type FieldOf,
  fieldRule,
  lineOf,
  type Rule,
  resolve,
  rulesOf,
} from "./rules.ts";
import { missingValue } from "./values.ts";

/** The formatters and zone arithmetic displays write with, where there is no chart to hand them. */
export const KIT = {
  numberFormatter,
  numberWriter,
  NUMBER,
  minusSign,
  timeFormatter,
  toWall,
  formatNumber,
  missingValue,
};

/**
 * What a display is asked for: a table's field, or a field by name and
 * kind, of a table by name; with `reads`, the field its values are
 * computed from.
 */
export type FieldAsked<S extends Schema, F extends PositionField<S>, K extends DisplayedKind> =
  | { table: Table<S> | RowView<S>; field: F; reads?: ReadField }
  | { field: string; kind: K; table?: string; reads?: ReadField };

/**
 * `fields` (displays by name, or rules) checked and compiled, to resolve
 * displays of fields from: `compileFields(rules).displayOf(...)`.
 */
export function compileFields(fields: FieldDisplays): CompiledFields {
  return compile(fields, "compileFields");
}

/**
 * A surface's `fields` as displays to write with: those `compileFields`
 * made as given, rules and displays by name compiled, naming them on
 * `surface` ("grid fields[1]") in messages.
 */
export function compiledFields(
  fields: FieldDisplays | CompiledFields | undefined,
  surface: string,
): CompiledFields | undefined {
  if (fields === undefined) return undefined;
  return isCompiled(fields) ? fields : compile(fields, surface);
}

// A reactive proxy can wrap the compiled fields. The display function
// still identifies its rules without depending on the receiver.
const compiledRules = new WeakMap<CompiledFields["displayOf"], readonly Rule[]>();

/** A field's own defaults under the surface's rules, with each setting's original location. */
export function withDefaults(
  fields: CompiledFields | undefined,
  surface: string,
  name: string,
  settings: FieldDisplay,
  where: string,
): CompiledFields {
  const defaults = fieldRule(name, settings, surface, where, KIT);
  const displays = fields?.displays ?? [];
  const rules = (fields && compiledRules.get(fields.displayOf)) ?? rulesOf(displays, surface, KIT);
  return compile(displays, surface, [defaults, ...rules]);
}

/** `displays` compiled, their messages naming them on `surface`. */
export function compile(
  displays: FieldDisplays,
  surface: string,
  rules = rulesOf(displays, surface, KIT),
): CompiledFields {
  const displayOf = (
    of: FieldAsked<Schema, string, DisplayedKind>,
    settings: DisplaySettings = {},
  ): DisplayedField => {
    const field = fieldOf(of, surface);
    // Links write other fields of their rows through those fields' displays,
    // in the surface's place and missing text, without its own format; the
    // fields of the table this display is of, which rules naming tables
    // match, whatever reads the rows.
    const { format: _, ...others } = settings;
    const texts = new WeakMap<LinkRows, Map<string, DisplayedField["text"]>>();
    const textOf = (rows: LinkRows, name: string) => {
      let byName = texts.get(rows);
      if (!byName) {
        byName = new Map();
        texts.set(rows, byName);
      }
      let text = byName.get(name);
      if (!text) {
        const other: FieldOf = {
          name,
          kind: rows.kind(name) as DisplayedKind,
          clock: (rows as { clock?: Table["clock"] }).clock?.(name),
          tables: field.tables && lineOf(origins, field.tables[0]!, name),
          table: field.table,
        };
        text = displayed(other, resolve(rules, other, surface), KIT, others, surface, textOf).text;
        byName.set(name, text);
      }
      return text as LinkWrite;
    };
    // Settings its own rules leave out come from the field it reads, of its
    // kind: that field's rules first, as rules of this one, which its own
    // then override or reset, the merged bounds checked once.
    const { reads } = of as { reads?: ReadField };
    const read = reads && fieldOf(reads, surface);
    const inherited =
      read?.kind === field.kind
        ? rules
            .filter((rule) => applies(rule, read))
            .map((rule) => ({
              ...rule,
              names: rule.names && [field.name],
              regex: undefined,
              kinds: undefined,
              table: undefined,
            }))
        : [];
    const resolved = resolve([...inherited, ...rules], field, surface);
    return displayed(field, resolved, KIT, settings, surface, textOf);
  };
  const fields = new Compiled(displays, displayOf as CompiledFields["displayOf"]);
  compiledRules.set(fields.displayOf, rules);
  return fields;
}

/**
 * Compiled fields: an instance, not a plain object, so that checks of
 * options (options/misfit.ts) take them as built rather than as displays
 * by field name.
 */
class Compiled implements CompiledFields {
  readonly displays: FieldDisplays;
  readonly displayOf: CompiledFields["displayOf"];
  constructor(displays: FieldDisplays, displayOf: CompiledFields["displayOf"]) {
    this.displays = displays;
    this.displayOf = displayOf;
  }
}

/** The field `of` asks for, refused where its table lacks it or its kind is not one displays write. */
function fieldOf(of: FieldAsked<Schema, string, DisplayedKind>, surface: string): FieldOf {
  const { field: name, table } = of as { field: unknown; table?: unknown; kind?: unknown };
  if (typeof table === "object" && table !== null) {
    const ref = table as Table | RowView;
    const source = "source" in ref ? ref.source : ref;
    return {
      name: name as string,
      kind: kindOf(source, name as string, surface),
      clock: source.clock(name as string),
      tables: lineOf(origins, source, name as string),
    };
  }
  const { kind } = of as { kind?: unknown };
  if (typeof name !== "string")
    throw new Error(`${surface} field: expected a field's name; received ${shown(name)}`);
  if (!KINDS.includes(kind as DisplayedKind))
    throw new Error(
      `${surface} kind: expected "number", "time", or "category"; received ${shown(kind)}`,
    );
  if (table !== undefined && typeof table !== "string")
    throw new Error(
      `${surface} table: expected a table, a row view, or a table's name; received ${shown(table)}`,
    );
  return { name, kind: kind as DisplayedKind, table };
}

/** The kind of `table`'s field `name`, refused where the table lacks it or displays write none of it. */
export function kindOf(table: Table, name: string, surface: string): DisplayedKind {
  if (!table.has(name))
    throw new Error(
      `${surface}: no field ${JSON.stringify(name)}; the table has ${table
        .fields()
        .map((field) => JSON.stringify(field))
        .join(", ")}`,
    );
  const kind = table.kind(name);
  if (kind === "geometry")
    throw new Error(
      `${surface}: ${JSON.stringify(name)} holds shapes, which displays do not write; give a number, time, or category field`,
    );
  return kind;
}
