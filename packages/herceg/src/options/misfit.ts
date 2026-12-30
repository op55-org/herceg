// What options take, at every depth, and what given options do not: the
// keys keys.ts is written with, and the search the full check of options
// (check.ts) makes with them. It finds what is refused; refuse.ts says why.
// Settings an option holds are checked where they are plain objects;
// tables and other class instances, functions, and arrays of values are
// what the option takes, not settings.

/**
 * Settings an option holds, or a function giving them, for settings held
 * inside themselves (a composite swatch's parts), made after.
 */
export type Held = Keys | (() => Keys);

/** The options of a function or of settings an option holds. */
export interface Keys {
  /** The generated spelling and nested settings, released when the maps below are built. */
  packed?: { spec: string; held: Held[] } | undefined;
  /** Each option taken, with the settings its value holds (0: none to check); none for a record. */
  options?: ReadonlyMap<string, Held | 0>;
  /** The kinds of values each takes (see kinds.ts); of a record, what every name does. */
  kinds?: ReadonlyMap<string, string> | string;
  /**
   * Options only some forms take (a heatmap's grid and calendar), with a
   * bit for each form taking them; options left out every form takes.
   */
  forms?: ReadonlyMap<string, number> | undefined;
  /** Of a record, settings by any name (`scales`): what each holds. */
  readonly each?: Held | undefined;
  /** Of a record, what each item holds where a list is given instead (`fields` as rules). */
  readonly items?: Held | undefined;
  /**
   * The option telling forms apart (a guide's `type`), and the keys of the
   * forms each of its strings is of; these keys are for other values.
   */
  readonly tag?: string;
  readonly tagged?: Readonly<Record<string, Held>>;
}

/**
 * The keys of options from `spec`: the names every form takes, then each
 * form's own, "|" between them, space separated; of those starred
 * (`labels*`), what each holds, in `held`, in order; a name first written
 * followed by the kinds of values it takes (`title:so`, see kinds.ts).
 */
export function keys(spec: string, ...held: Held[]): Keys {
  return { packed: { spec, held } };
}

/** Build a settings object's lookup maps once, only when a chart uses those settings. */
export function unpack(keys: Keys): Keys {
  if (!keys.packed) return keys;
  const { spec, held } = keys.packed;
  const options = new Map<string, Held | 0>();
  const kinds = new Map<string, string>();
  const lists = spec.split("|");
  const forms = lists.length > 1 ? new Map<string, number>() : undefined;
  let next = 0;
  lists.forEach((names, form) => {
    for (const written of names.split(" ")) {
      if (!written) continue;
      const [, name, star, taken] = /^(\w+)(\*?):?(.*)$/.exec(written)! as unknown as string[];
      if (!options.has(name!)) {
        options.set(name!, star ? held[next++]! : 0);
        kinds.set(name!, taken!);
      }
      if (form) forms!.set(name!, (forms!.get(name!) ?? 0) | (1 << (form - 1)));
    }
  });
  keys.options = options;
  keys.kinds = kinds;
  keys.forms = forms;
  keys.packed = undefined;
  return keys;
}

/** The keys of a record of settings by any name, values of `kinds` holding `each`, or a list of `items`. */
export function record(kinds: string, each: Held | undefined, items?: Held): Keys {
  return { kinds, each, items };
}

/**
 * `otherwise`, the keys of every form, told apart by option `tag`: settings
 * whose tag is one of `values` (space separated) are checked by the keys
 * `by` gives in that order.
 */
export function tagged(tag: string, values: string, otherwise: Keys, ...by: Held[]): Keys {
  const forms: Record<string, Held> = {};
  values.split(" ").forEach((value, i) => {
    forms[value] = by[i]!;
  });
  return { ...otherwise, tag, tagged: forms };
}

const resolved = (held: Held): Keys => (typeof held === "function" ? held() : held);

/**
 * What options do not take: the first at `path` (its keys and indexes),
 * among settings `keys` describe, and where it is an option no form takes
 * beside another given, that one (`with`).
 */
export interface Misfit {
  path: (string | number)[];
  keys?: Keys;
  with?: string;
  /** Where its value is of none of the kinds it takes, those. */
  kinds?: string;
}

/** Whether a value is of one of `kinds` (kinds.ts `takes`, which the chart hands in). */
type Takes = (kinds: string, value: unknown) => boolean;

/**
 * The first option `keys` do not have in `options`, or one no form takes
 * beside the others given, at any depth; undefined where they take all.
 * Options are given as undefined too; settings inside them so given are
 * not given (as forms take them), since adapters, comparing settings
 * without them, could not take them back.
 */
export function misfit(options: object, keys: Keys, takes: Takes): Misfit | undefined {
  return objectMisfit(options as Record<string, unknown>, keys, takes, true);
}

/** Whether `value` is an object of settings: an object literal, not an instance of a class. */
function isPlain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  // Of any realm (a frame's): its prototype is the last.
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

/**
 * What an option's value holds that its `kinds` or `keys` refuse: the
 * value itself, of an object of settings, or of each item of a list.
 */
function valueMisfit(
  value: unknown,
  kinds: string,
  keys: Keys | undefined,
  takes: Takes,
): Misfit | undefined {
  if (!takes(kinds, value)) return { path: [], kinds };
  if (Array.isArray(value)) {
    const each = kinds.slice(kinds.indexOf("l") + 1 || kinds.length);
    if (!each && !keys) return undefined;
    const items = keys?.items ? resolved(keys.items) : keys;
    for (let i = 0; i < value.length; i++) {
      // Nothing in a list's place (`shown ? axis("x") : undefined`) is an item given.
      const misfit =
        value[i] === undefined && each
          ? { path: [], kinds: each }
          : valueMisfit(value[i], each, items, takes);
      if (misfit) {
        misfit.path.unshift(i);
        return misfit;
      }
    }
    return undefined;
  }
  return keys && isPlain(value) ? objectMisfit(value, keys, takes) : undefined;
}

function objectMisfit(
  value: Record<string, unknown>,
  given: Keys,
  takes: Takes,
  top = false,
): Misfit | undefined {
  // Settings of a form its tag names are checked as that form's.
  const tag = given.tag === undefined ? undefined : value[given.tag];
  const keys =
    typeof tag === "string" && Object.hasOwn(given.tagged!, tag)
      ? resolved(given.tagged![tag]!)
      : given;
  const { options, kinds, forms } = unpack(keys);
  for (const name in value) {
    if (!Object.hasOwn(value, name) || (value[name] === undefined && !top)) continue;
    const held = options ? options.get(name) : (keys.each ?? 0);
    // Of another form than the tag's (a force layout's `settle` on a circular one).
    if (held === undefined)
      return keys !== given && unpack(given).options?.has(name)
        ? { path: [name], keys, with: `${given.tag} ${JSON.stringify(tag)}` }
        : { path: [name], keys };
    const misfit = valueMisfit(
      value[name],
      (typeof kinds === "string" ? kinds : kinds?.get(name)) ?? "",
      held === 0 ? undefined : resolved(held),
      takes,
    );
    if (misfit) {
      misfit.path.unshift(name);
      return misfit;
    }
  }
  return forms && formMisfit(value, keys, forms);
}

/**
 * Where options of different forms are given together: of the form
 * taking the most of those given, the first it does not take, with one
 * given that no form takes beside it. Options given as undefined are not
 * given.
 */
function formMisfit(
  value: Record<string, unknown>,
  keys: Keys,
  forms: ReadonlyMap<string, number>,
): Misfit | undefined {
  let given = -1;
  let all = 0;
  for (const name in value) {
    const bits = forms.get(name);
    if (bits === undefined || value[name] === undefined || !Object.hasOwn(value, name)) continue;
    given &= bits;
    all |= bits;
  }
  if (given !== 0) return undefined;
  // Options given beside the form taking most of them, and the first of them.
  const missed = (form: number) => {
    let count = 0;
    let first: string | undefined;
    for (const name in value) {
      const bits = forms.get(name);
      if (bits === undefined || value[name] === undefined || bits & (1 << form)) continue;
      count++;
      first ??= name;
    }
    return { count, first: first! };
  };
  let best = missed(0);
  for (let form = 1; form < 32 - Math.clz32(all); form++) {
    const next = missed(form);
    if (next.count < best.count) best = next;
  }
  // An option given with it that no form takes beside it, if one does.
  const bits = forms.get(best.first)!;
  for (const other in value) {
    const others = forms.get(other);
    if (others !== undefined && value[other] !== undefined && !(others & bits))
      return { path: [best.first], keys, with: other };
  }
  return { path: [best.first], keys, with: "the others given" };
}
