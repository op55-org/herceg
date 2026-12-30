// The kinds of values options take, as the generated lists write them
// after each name (scripts/generate-option-keys.mjs): a letter each, as
// `typeof` begins (s, n, b, f, o), z for null, and l for lists, last, whose
// items' kinds follow it (`domain:lsnz`); none for values of any kind.
// Charts and marks check their own options with these at once (refuse.ts),
// and what the options hold with the full check (check.ts).

const WORDS: Readonly<Record<string, string>> = {
  s: "text",
  n: "a number",
  b: "true, false",
  f: "a function",
  o: "an object",
  l: "a list",
  z: "null",
};

const kindOf = (value: unknown) =>
  value === null ? "z" : Array.isArray(value) ? "l" : (typeof value)[0]!;

/** The kinds of a value itself, without those of a list's items. */
const own = (kinds: string) => kinds.replace(/l.*/, "l");

/** Whether `value` is of one of `kinds`; undefined is an option not given. */
export function takes(kinds: string, value: unknown): boolean {
  return (
    !kinds ||
    value === undefined ||
    own(kinds).includes(kindOf(value)) ||
    // A typed array where a list of numbers goes.
    (/l(\w*n|$)/.test(kinds) && ArrayBuffer.isView(value))
  );
}

/** Why `value` is refused, which is of none of `kinds`. */
export function wrongKind(kinds: string, value: unknown): string {
  const words = [...own(kinds)]
    .map((kind) => WORDS[kind])
    .join(", ")
    .replace(/(,.*)?, ([^,]+)$/, (_, more, last) => `${more ? `${more},` : ""} or ${last}`);
  return `expected ${words}; ${received(value)}`;
}

/** What was given, as refusals say it: text and numbers themselves, else what kind of value. */
export function received(value: unknown): string {
  const kind = kindOf(value);
  return `received ${/[flo]/.test(kind) ? WORDS[kind] : kind === "s" ? JSON.stringify(value) : value}`;
}
