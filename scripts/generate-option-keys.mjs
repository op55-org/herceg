// Writes the options each public function of herceg takes, from the
// TypeScript types of its parameters, so that the functions refuse options
// they do not know with no list kept by hand: packages/herceg/src/options/
// names.ts, the names of each function's options and the kinds of values
// they take, which the functions check at once (options/refuse.ts),
// grid-names.ts, the same of grids' and their columns', and keys.ts, what those options hold
// at every depth, which charts check once their full check loads and
// static exports check at once (options/check.ts).
//
//   node scripts/generate-option-keys.mjs           write them
//   node scripts/generate-option-keys.mjs --check   fail if one is stale
//
// Each mark function's options are its last parameter's type, over its
// overloads (text with a table and without); axis(), legend(), and
// colorbar() take theirs; createChart, update(), and static exports take
// ChartOptions (static options are a chart's, which may be the options of
// a mounted chart spread); renderToPDF's settings and renderToSnapshot's
// environment their own. A type's alternatives (a union's members,
// a conditional type's branches) are its forms, kept apart: a calendar
// heatmap does not take a grid's options. Options typed `never` are not
// their form's. Settings an option holds (an axis, its ticks, a tooltip's
// fields), at any depth, are checked against their own types' options,
// written once each, named after their types where those have names;
// settings held by any name (`scales`) are checked by what each holds.
// Forms told apart by a string tag (a guide's `type`) are checked as the
// tag given says, each with its own settings. What an option takes besides
// settings is not looked into: tables and other class instances, built
// marks, functions, and arrays of values. Settings met again inside
// themselves (a composite swatch's parts) are referred to lazily.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { API, SignatureKind, SymbolFlags, TypeFlags } from "typescript/unstable/sync";
import { alternativeTypes, recordValues, settingsObject } from "./contracts/inventory.mjs";
import { root } from "./contracts/source.mjs";

export const KEYS_PATH = join(root, "packages/herceg/src/options/keys.ts");
export const NAMES_PATH = join(root, "packages/herceg/src/options/names.ts");
export const GRID_NAMES_PATH = join(root, "packages/herceg/src/options/grid-names.ts");

/** Functions whose options are not a mark's, by name: where their options' type is declared. */
const NAMED = [
  { constant: "CHART_KEYS", file: "dom/chart.ts", type: "ChartOptions", kind: "chart" },
  { constant: "PDF_KEYS", file: "pdf.ts", type: "PdfExportOptions" },
  { constant: "SNAPSHOT_KEYS", file: "render/snapshot.ts", type: "SnapshotOptions" },
];
/** Grids' options and their columns', whose names and kinds alone are written (GRID_NAMES_PATH). */
const GRID = [
  { constant: "GRID_NAMES", file: "dom/grid.ts", type: "GridOptions" },
  { constant: "GRID_COLUMN_NAMES", file: "grid/columns.ts", type: "GridColumn" },
  { constant: "GRID_MODEL_NAMES", file: "grid/model.ts", type: "GridModelOptions" },
  { constant: "PIVOT_MODEL_NAMES", file: "grid/pivot.ts", type: "PivotGridModelOptions" },
  {
    constant: "REMOTE_MODEL_NAMES",
    file: "grid/remote-model-types.ts",
    type: "RemoteGridModelOptions",
  },
  { constant: "REMOTE_PIVOT_NAMES", file: "grid/remote-pivot.ts", type: "RemotePivotModelOptions" },
];
/** Guide functions, whose options are their only parameter. */
const GUIDES = ["axis", "legend", "colorbar"];

/** The kinds of values options take, in the order they are written (see `Describer.kinds`). */
const KINDS = ["s", "n", "b", "z", "o", "f", "l"];

/** A constant's name for a TypeScript name: AxisOptions as AXIS_OPTIONS. */
export const constantOf = (name) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/\W/g, "_")
    .toUpperCase();

/**
 * The options of herceg's functions, from the package in `directory`:
 * `{ nodes, exports }`, `nodes` the descriptions written (each `{ name,
 * options: { option: node index or 0 }, forms?, each?, kind? }`) in an
 * order where each comes after those it holds, `exports` the functions'
 * (`{ constant, node }`), and `grids` grids' (`{ constant, options, kinds }`).
 */
export function describeOptions(directory = join(root, "packages/herceg")) {
  const api = new API({ cwd: directory });
  try {
    const config = join(directory, "tsconfig.build.json");
    const snapshot = api.updateSnapshot({ openProject: config });
    const [project] = snapshot.getProjects();
    return new Describer(project.checker, project.program, join(directory, "src")).describe();
  } finally {
    api.close();
  }
}

class Describer {
  constructor(checker, program, sources) {
    this.checker = checker;
    this.program = program;
    this.sources = sources;
    /** Descriptions written, by their content: `{ name, options, forms, each, kind }`. */
    this.nodes = [];
    this.byContent = new Map();
    /** Settings being described (by their forms' types), met again inside themselves. */
    this.active = new Set();
    this.memo = new Map();
    /** The node each description was written as. */
    this.written = new Map();
  }

  describe() {
    const { checker } = this;
    const index = this.program.getSourceFile(join(this.sources, "index.ts"));
    const exports = [];
    for (const exported of checker.getExportsOfModule(checker.getSymbolAtLocation(index))) {
      const symbol =
        exported.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      if (!(symbol.flags & SymbolFlags.Function)) continue;
      const signatures = checker.getSignaturesOfType(
        checker.getTypeOfSymbol(symbol),
        SignatureKind.Call,
      );
      const guide = GUIDES.includes(exported.name);
      const marks = signatures.filter((signature) =>
        this.isMark(checker.getReturnTypeOfSignature(signature)),
      );
      if (!guide && marks.length === 0) continue;
      // A mark function's options are its last parameter, after the table where it takes one.
      const types = (guide ? signatures : marks).map((signature) =>
        checker.getTypeOfSymbol(signature.getParameters().at(-1)),
      );
      const kind = guide ? undefined : this.dataOf(marks);
      const constant = `${constantOf(exported.name)}_KEYS`;
      const node = this.write(this.settings(types), constantOf(exported.name));
      exports.push({ constant, node, kind, mark: guide ? undefined : exported.name });
    }
    for (const { constant, file, type, kind } of NAMED) {
      const declared = this.declared(file, type);
      exports.push({ constant, node: this.write(this.settings([declared]), constant), kind });
    }
    exports.sort((a, b) => (a.constant < b.constant ? -1 : 1));
    // Lazy references, to the nodes their settings were written as.
    const resolved = (held) => (typeof held === "object" ? { lazy: this.lazyAt(held) } : held);
    for (const node of this.nodes) {
      for (const option of Object.keys(node.options))
        node.options[option] = resolved(node.options[option]);
      node.each = resolved(node.each);
      node.items = resolved(node.items);
      if (node.tag)
        for (const value of Object.keys(node.tag.by))
          node.tag.by[value] = resolved(node.tag.by[value]);
    }
    const grids = GRID.map(({ constant, file, type }) => ({
      constant,
      ...this.settings([this.declared(file, type)]),
    }));
    return { nodes: this.nodes, exports, grids };
  }

  declared(file, name) {
    const document = join(this.sources, file);
    const symbol = this.checker.resolveName(
      name,
      SymbolFlags.Type,
      { document, position: 0 },
      false,
    );
    if (!symbol) throw new Error(`generate-option-keys: no type ${name} in ${file}`);
    return this.checker.getDeclaredTypeOfSymbol(symbol);
  }

  /**
   * Whether `type` is built by a function, never written by hand: it
   * carries a brand (a property keyed by a unique symbol), as a mark
   * (`[MARK]`) and prepared fonts do.
   */
  isBuilt(type) {
    return (
      !!type &&
      this.checker
        .getPropertiesOfType(type)
        .some(({ escapedName }) => escapedName.startsWith("__@"))
    );
  }

  /** Whether `type` is a mark (its brand `[MARK]`), as mark functions return. */
  isMark(type) {
    return (
      !!type &&
      this.checker
        .getPropertiesOfType(type)
        .some(({ escapedName }) => /^__@MARK@\d+$/.test(escapedName))
    );
  }

  /**
   * What a mark function reads rows of: "rows" where its data may be a
   * row view, "table" where it must be a table; none without data.
   */
  dataOf(signatures) {
    let found;
    for (const signature of signatures) {
      const parameters = signature.getParameters();
      if (parameters.length < 2) continue;
      const data = this.checker.getTypeOfSymbol(parameters[0]);
      // Its type parameter's constraint says what it may be.
      const names = alternativeTypes(this.checker.getBaseConstraintOfType(data) ?? data).map(
        (part) => part.getSymbol()?.name,
      );
      found = names.includes("RowView") ? "rows" : (found ?? "table");
    }
    return found;
  }

  /**
   * The parts of what an option's value is that hold settings, through
   * unions and conditional types: objects of settings (`forms`, each a
   * list of the objects an intersection joins), those in lists (`items`),
   * and records of them by any name (`records`: the types of their values).
   */
  parts(type, found = { forms: [], items: [], records: [] }, seen = new Set(), listed = false) {
    const { checker } = this;
    if (seen.has(type.id)) return found;
    seen.add(type.id);
    if (type.flags & (TypeFlags.Union | TypeFlags.Conditional)) {
      const members =
        type.flags & TypeFlags.Union ? type.getTypes() : [type.getTrueType(), type.getFalseType()];
      for (const member of members) this.parts(member, found, seen, listed);
    } else if (checker.isArrayType(type) || checker.isTupleType(type)) {
      for (const element of checker.getTypeArguments(type)) this.parts(element, found, seen, true);
    } else if (type.flags & (TypeFlags.IndexedAccess | TypeFlags.TypeParameter)) {
      // Of a table's schema (a field's settings, by field): as any schema has them.
      const constraint = checker.getBaseConstraintOfType(type);
      if (constraint) this.parts(constraint, found, seen, listed);
    } else if (type.flags & TypeFlags.Intersection) {
      found[listed ? "items" : "forms"].push(...this.joined(type));
    } else if (this.isSettings(type)) {
      const values = recordValues(checker, type);
      if (values && !listed) found.records.push(...values);
      else found[listed ? "items" : "forms"].push([type]);
    }
    return found;
  }

  /**
   * The forms of an intersection: each a list of objects, one of each of
   * its members' forms; none where a member is not settings (`string & {}`).
   */
  joined(type) {
    let forms = [[]];
    for (const member of type.getTypes()) {
      const { forms: own } = this.parts(member);
      forms = forms.flatMap((form) => own.map((more) => [...form, ...more]));
    }
    return forms;
  }

  /**
   * Whether `type` is an object of settings: not an array, a function, an
   * instance of a class, or built; of a library's types, a bag of options
   * (Intl's), not an object with methods (a Date, a typed array).
   */
  isSettings(type) {
    const { checker } = this;
    if (settingsObject(checker, type)) return !this.isBuilt(type);
    const symbol = type.getSymbol();
    return (
      !!symbol &&
      symbol.declarations.length > 0 &&
      symbol.declarations.every(({ path }) => path.includes("/node_modules/")) &&
      !(symbol.flags & SymbolFlags.Class) &&
      (type.flags & TypeFlags.Object) !== 0 &&
      !checker.isArrayType(type) &&
      !checker.isTupleType(type) &&
      checker.getSignaturesOfType(type, SignatureKind.Call).length === 0 &&
      !checker.getPropertiesOfType(type).some((property) => property.flags & SymbolFlags.Method)
    );
  }

  /**
   * The kinds of values `types` take, as options/kinds.ts reads them: "s"
   * text, "n" numbers, "b" true and false, "z" null, "f" functions, "o"
   * objects, and "l" lists, after which come the kinds of their items; ""
   * for values, or items, of any kind.
   */
  kinds(types, depth = 0) {
    const found = new Set();
    const items = [];
    for (const type of types) this.addKinds(type, found, items, new Set());
    if (found.has("any")) return "";
    const listed = items.length > 0 && depth < 2 ? this.kinds(items, depth + 1) : "";
    return `${KINDS.filter((kind) => found.has(kind)).join("")}${found.has("l") ? listed : ""}`;
  }

  /** Adds the kinds of values `type` takes to `found`, the types of its lists' items to `items`. */
  addKinds(type, found, items, seen) {
    const { checker } = this;
    if (seen.has(type.id)) return;
    seen.add(type.id);
    const { flags } = type;
    const each = (parts) => {
      for (const part of parts) this.addKinds(part, found, items, seen);
    };
    if (flags & (TypeFlags.Undefined | TypeFlags.Void | TypeFlags.Never)) return;
    if (flags & (TypeFlags.String | TypeFlags.StringLiteral | TypeFlags.TemplateLiteral))
      found.add("s");
    else if (flags & (TypeFlags.Number | TypeFlags.NumberLiteral)) found.add("n");
    else if (flags & (TypeFlags.Boolean | TypeFlags.BooleanLiteral)) found.add("b");
    else if (flags & TypeFlags.Null) found.add("z");
    else if (flags & TypeFlags.Union) each(type.getTypes());
    else if (flags & TypeFlags.Conditional) each([type.getTrueType(), type.getFalseType()]);
    else if (flags & TypeFlags.Intersection) {
      // Text with a brand of its own (`string & {}`) is text; objects joined, an object.
      const text = type.getTypes().filter((part) => !(part.flags & TypeFlags.Object));
      each(text.length > 0 ? text : [type.getTypes()[0]]);
    } else if (flags & TypeFlags.Object) {
      if (checker.isArrayType(type) || checker.isTupleType(type)) {
        found.add("l");
        items.push(...checker.getTypeArguments(type));
      } else if (checker.getSignaturesOfType(type, SignatureKind.Call).length > 0) found.add("f");
      else found.add("o");
    } else {
      // Of a table's schema: a field's name, whose constraint is any key, or what any schema has there.
      const constraint = checker.getBaseConstraintOfType(type);
      if (
        constraint &&
        alternativeTypes(constraint).some((part) => part.flags & TypeFlags.ESSymbol)
      )
        found.add("s");
      else if (constraint && constraint !== type) each([constraint]);
      else found.add("any");
    }
  }

  /**
   * The settings values of `types` hold (`{ options, forms?, each?,
   * items?, name? }`), or 0 where they hold none. Beside a record, a
   * plain object is the record: other objects there are built by
   * functions, as class instances (compiled fields).
   */
  settings(types) {
    const defined = types.map((type) => this.checker.getNonNullableType(type));
    const { forms, items, records } = defined.reduce((found, type) => this.parts(type, found), {
      forms: [],
      items: [],
      records: [],
    });
    // Which messages there are, and what each holds, options/messages.ts says.
    if (this.nameOf(defined, forms) === "ChartMessages") return 0;
    if (records.length > 0) {
      const each = this.settings(records);
      const listed = items.length > 0 ? this.described(items, defined) : 0;
      // A record of values that hold no settings takes anything by any name.
      if (each === 0 && listed === 0) return 0;
      const kinds = { each: this.kinds(records) };
      return { each, items: listed || undefined, kinds, name: this.nameOf(defined, []) };
    }
    const all = [...forms, ...items];
    return all.length === 0 ? 0 : this.described(all, defined);
  }

  /** The settings of objects `forms` (see `settings`), once for each list of them. */
  described(forms, types) {
    const key = forms.map((form) => form.map((type) => type.id).join("&")).join("|");
    if (this.memo.has(key)) return this.memo.get(key);
    // Settings inside themselves: what they will be once described.
    if (this.active.has(key)) return { lazy: key };
    this.active.add(key);
    try {
      const described = { ...this.objects(forms), name: this.nameOf(types, forms) };
      const tag = this.tagOf(forms);
      // A tag's forms are checked apart where their settings are not those of every form.
      const by = tag?.groups
        .map(([value, group]) => [value, this.described(group, [])])
        .filter(([, held]) => !this.same(held, described));
      if (by?.length) described.tag = { name: tag.name, by: Object.fromEntries(by) };
      this.memo.set(key, described);
      return described;
    } finally {
      this.active.delete(key);
    }
  }

  /** Whether descriptions `a` and `b` take the same options, holding the same settings. */
  same(a, b) {
    if (a === b) return true;
    if (!a || !b || a.lazy !== undefined || b.lazy !== undefined) return false;
    const options = Object.keys(a.options ?? {});
    return (
      options.length === Object.keys(b.options ?? {}).length &&
      options.every(
        (option) =>
          Object.hasOwn(b.options, option) && this.same(a.options[option], b.options[option]),
      ) &&
      JSON.stringify(a.forms) === JSON.stringify(b.forms) &&
      this.same(a.each, b.each) &&
      this.same(a.items, b.items) &&
      a.tag?.name === b.tag?.name &&
      Object.keys(a.tag?.by ?? {}).every((value) => this.same(a.tag.by[value], b.tag.by[value]))
    );
  }

  /**
   * The option that tells `forms` apart, where one does: in each form, a
   * string or strings (`type: "axis"`); with the forms each string is of,
   * for strings not of every form. `type` is taken first, then the others
   * by name.
   */
  tagOf(forms) {
    if (forms.length < 2) return undefined;
    const { checker } = this;
    // The strings `name` takes in `form`; undefined where it takes others too or is not there.
    const strings = (form, name) => {
      let found;
      for (const object of form) {
        const property = checker.getPropertyOfType(object, name);
        if (!property) continue;
        const type = checker.getNonNullableType(checker.getTypeOfSymbol(property));
        const parts = type.flags & TypeFlags.Union ? type.getTypes() : [type];
        if (!parts.every((part) => part.flags & TypeFlags.StringLiteral)) return undefined;
        const values = parts.map((part) => JSON.parse(checker.typeToString(part)));
        found = found ? found.filter((value) => values.includes(value)) : values;
      }
      return found;
    };
    const names = new Set(
      forms.flatMap((form) =>
        form.flatMap((object) => checker.getPropertiesOfType(object).map(({ name }) => name)),
      ),
    );
    for (const name of [...names].sort((a, b) =>
      a === "type" ? -1 : b === "type" ? 1 : a < b ? -1 : 1,
    )) {
      const each = forms.map((form) => strings(form, name));
      if (each.some((values) => !values?.length)) continue;
      const groups = [...new Set(each.flat())]
        .sort()
        .map((value) => [value, forms.filter((_, i) => each[i].includes(value))])
        .filter(([, group]) => group.length < forms.length);
      if (groups.length > 0) return { name, groups };
    }
    return undefined;
  }

  /**
   * A name for settings: their alias's (a union's, GuideOptions), else the
   * one interface or alias their objects all have, where there is one.
   */
  nameOf(types, forms) {
    const named = (type) => {
      const symbol = type.getAliasSymbol() ?? type.getSymbol();
      const library = symbol?.declarations.every(({ path }) => path.includes("/node_modules/"));
      return !symbol || symbol.name.startsWith("__") || library ? undefined : symbol.name;
    };
    const aliases = new Set(types.map((type) => type.getAliasSymbol() && named(type)));
    if (aliases.size === 1 && !aliases.has(undefined)) return [...aliases][0];
    const names = new Set(
      forms.flatMap((form) => (form.length === 1 ? [named(form[0])] : [undefined])),
    );
    return names.size === 1 ? [...names][0] : undefined;
  }

  /**
   * Settings of `forms`, each a list of objects joined: their options
   * (those typed `never` in any of them not taken), forms whose options
   * another's include dropped, and of each option, the settings its value
   * holds in any form.
   */
  objects(forms) {
    const { checker } = this;
    const options = forms.map((objects) => {
      const form = new Map();
      const refused = new Set();
      for (const object of objects)
        for (const property of checker.getPropertiesOfType(object)) {
          const value = checker.getTypeOfSymbol(property);
          // `x?: never`: not an option of this form.
          if (checker.getNonNullableType(value).flags & TypeFlags.Never) refused.add(property.name);
          else form.set(property.name, [...(form.get(property.name) ?? []), value]);
        }
      for (const name of refused) form.delete(name);
      return form;
    });
    const within = (a, b) => [...a.keys()].every((option) => b.has(option));
    const kept = options.filter(
      (form, i) =>
        !options.some(
          (other, j) => j !== i && within(form, other) && (other.size > form.size || j < i),
        ),
    );
    // What each option holds in every form, those dropped too (the same
    // options of another instance of a generic type, `ItemRefOf<never>`).
    const values = new Map();
    for (const form of options)
      for (const [option, types] of form)
        values.set(option, [...(values.get(option) ?? []), ...types]);
    const held = {};
    const kinds = {};
    for (const option of [...values.keys()].sort()) {
      held[option] = this.settings(values.get(option));
      kinds[option] = this.kinds(values.get(option));
    }
    // Options some forms take but not all: each form's own.
    const shared = [...values.keys()].filter((option) => kept.every((form) => form.has(option)));
    const own =
      kept.length > 1
        ? kept.map((form) => [...form.keys()].filter((option) => !shared.includes(option)).sort())
        : undefined;
    return { options: held, kinds, forms: own };
  }

  /** Writes a description, and those it holds, once each by content; its index. */
  write(described, name) {
    if (described === 0) return 0;
    if (described.lazy !== undefined) return { lazy: described.lazy };
    const options = {};
    for (const [option, held] of Object.entries(described.options ?? {}))
      options[option] = this.write(held, `${name}_${constantOf(option)}`);
    const each = described.each && this.write(described.each, `${name}_EACH`);
    const items = described.items && this.write(described.items, `${name}_ITEMS`);
    const forms = described.forms && [...new Set(described.forms.map((form) => form.join(" ")))];
    const tag = described.tag && {
      name: described.tag.name,
      by: Object.fromEntries(
        Object.entries(described.tag.by).map(([value, held]) => [
          value,
          this.write(held, `${name}_${constantOf(value)}`),
        ]),
      ),
    };
    const { kinds = {} } = described;
    const node = { options, kinds, forms, each: each || undefined, items: items || undefined, tag };
    const content = JSON.stringify(node);
    let at = this.byContent.get(content);
    if (at === undefined) {
      at = this.nodes.length + 1;
      this.nodes.push({ ...node, name: described.name ? constantOf(described.name) : name });
      this.byContent.set(content, at);
    }
    this.written.set(described, at);
    return at;
  }

  /** The node a lazy reference (`{ lazy: key }`) is to: the settings described by that key. */
  lazyAt({ lazy }) {
    const at = this.written.get(this.memo.get(lazy));
    if (at === undefined)
      throw new Error(`generate-option-keys: settings ${lazy} were never written`);
    return at;
  }
}

/**
 * The modules' sources, as the files hold them (formatted as Biome formats
 * them): `names`, each function's option names (NAMES_PATH), `gridNames`,
 * grids' (GRID_NAMES_PATH), and `keys`, what each takes at every depth
 * (KEYS_PATH).
 */
export function optionLists(directory) {
  const { nodes, exports, grids } = describeOptions(directory);
  return {
    names: namesText(nodes, exports),
    gridNames: gridNamesText(grids),
    keys: keysText(nodes, exports),
  };
}

/** Option names with their kinds, as refuse.ts `Names` holds them: of a list, that it is one (keys.ts says of what). */
const namesOf = ({ options, kinds }) =>
  JSON.stringify(
    ` ${Object.keys(options)
      .sort()
      .map((option) => `${option}:${kinds[option].replace(/l.*/, "l")}`)
      .join(" ")} `,
  );

/** Each function's option names, those of every form, and whose options they are. */
function namesText(nodes, exports) {
  return listText(
    NAMES_PATH,
    exports.map(({ constant, node, kind }) => {
      const names = namesOf(node === 0 ? { options: {}, kinds: {} } : nodes[node - 1]);
      const name = constant.replace(/_KEYS$/, "_NAMES");
      return `export const ${name}: Names = [${kind ? `${names}, ${JSON.stringify(kind)}` : names}];`;
    }),
  );
}

/** Grids' option names. */
const gridNamesText = (grids) =>
  listText(
    GRID_NAMES_PATH,
    grids.map((grid) => `export const ${grid.constant}: Names = [${namesOf(grid)}];`),
  );

/** The module at `path` of the names `lines` declare. */
function listText(path, lines) {
  return formatted(path, [
    "// Generated by scripts/generate-option-keys.mjs from the types of herceg's",
    "// public functions' options; do not edit: `npm run option-keys` writes it.",
    "// The names of the options each function takes, each with the kinds of",
    "// values it takes (see refuse.ts `Names`, kinds.ts).",
    "",
    'import type { Names } from "./refuse.ts";',
    "",
    ...lines,
  ]);
}

/** What each function's options hold, at every depth (see misfit.ts `keys`). */
function keysText(nodes, exports) {
  // Each node's constant: its type's name, numbered where two take one.
  const names = [];
  const taken = new Map();
  for (const node of nodes) {
    const count = (taken.get(node.name) ?? 0) + 1;
    taken.set(node.name, count);
    names.push(count === 1 ? node.name : `${node.name}_${count}`);
  }
  const exported = new Map(exports.map(({ constant, node }) => [node, constant]));
  const named = (at) => exported.get(at) ?? `_${names[at - 1]}`;
  // A node's constant, or a function giving it where it is not made yet (`{ lazy }`).
  const constant = (held) => (typeof held === "object" ? `() => ${named(held.lazy)}` : named(held));
  const lines = nodes.map((node, i) => {
    const at = i + 1;
    let value;
    if (node.each !== undefined || node.items !== undefined)
      value = `record(${[JSON.stringify(node.kinds.each), node.each ? constant(node.each) : "undefined", ...(node.items ? [constant(node.items)] : [])].join(", ")})`;
    else {
      // Names every form takes, then each form's own, "|" between them;
      // each where first written with the kinds of values it takes, those
      // holding settings starred, their settings given in that order.
      const own = new Set(node.forms?.flatMap((form) => form.split(" ")));
      const common = Object.keys(node.options).filter((option) => !own.has(option));
      const held = [];
      const written = new Set();
      const spec = [common, ...(node.forms ?? []).map((form) => form.split(" "))]
        .map((names) =>
          names
            .map((name) => {
              if (written.has(name)) return name;
              written.add(name);
              const of = node.options[name];
              if (of) held.push(constant(of));
              return `${name}${of ? "*" : ""}${node.kinds[name] && `:${node.kinds[name]}`}`;
            })
            .join(" "),
        )
        .join("|");
      value = `keys(${[JSON.stringify(spec), ...held].join(", ")})`;
      if (node.tag) {
        const tags = Object.keys(node.tag.by);
        // Pure as the call around it, so that tree shaking drops both unused.
        value = `tagged(${[JSON.stringify(node.tag.name), JSON.stringify(tags.join(" ")), `/* @__PURE__ */ ${value}`, ...tags.map((tag) => constant(node.tag.by[tag]))].join(", ")})`;
      }
    }
    const prefix = exported.has(at) ? "export const" : "const";
    return `${prefix} ${named(at)}: Keys = /* @__PURE__ */ ${value};`;
  });
  // Functions whose options are the same share one.
  for (const { constant: name, node } of exports)
    if (exported.get(node) !== name) lines.push(`export const ${name}: Keys = ${named(node)};`);
  // A mark's options are checked by the chart it is given to, by the name of its function.
  const marks = exports
    .filter(({ mark }) => mark)
    .sort((a, b) => (a.mark < b.mark ? -1 : 1))
    .map(({ mark, constant }) => `${mark}: ${constant}`);
  lines.push(
    "",
    "/** Each mark function's keys, by its name. */",
    `export const MARK_KEYS: Readonly<Record<string, Keys>> = { ${marks.join(", ")} };`,
  );
  return formatted(KEYS_PATH, [
    "// Generated by scripts/generate-option-keys.mjs from the types of herceg's",
    "// public functions' options; do not edit: `npm run option-keys` writes it.",
    "",
    'import { type Keys, keys, record, tagged } from "./misfit.ts";',
    "",
    ...lines,
  ]);
}

/** `lines` as Biome formats the file at `path`. */
function formatted(path, lines) {
  return execFileSync(
    join(root, "node_modules/.bin/biome"),
    ["format", `--stdin-file-path=${path}`],
    {
      input: `${lines.join("\n")}\n`,
      encoding: "utf8",
    },
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({ options: { check: { type: "boolean" } } });
  const lists = optionLists();
  let stale = false;
  for (const [path, text] of [
    [NAMES_PATH, lists.names],
    [GRID_NAMES_PATH, lists.gridNames],
    [KEYS_PATH, lists.keys],
  ]) {
    const shown = relative(root, path);
    if (!values.check) {
      writeFileSync(path, text);
      console.log(`generate-option-keys: wrote ${shown}`);
      continue;
    }
    let current;
    try {
      current = readFileSync(path, "utf8");
    } catch {}
    if (current === text) console.log(`generate-option-keys: ${shown} is current`);
    else {
      console.error(`generate-option-keys: ${shown} is stale; run npm run option-keys`);
      stale = true;
    }
  }
  if (stale) process.exit(1);
}
