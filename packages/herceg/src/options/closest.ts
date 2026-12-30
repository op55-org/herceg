// The name a misspelling, or another library's name, likely means, for
// messages refusing a name: an option a function does not take, a property
// the spec format does not have.

/**
 * The known name a misspelling most likely means, the first of the
 * closest: one or two edits away (one for names under four letters), or
 * the same but for case, dashes, and underscores (`stroke-width`,
 * `stroke_width` for strokeWidth).
 */
export function closest(name: string, known: Iterable<string>): string | undefined {
  const given = plain(name);
  let best: string | undefined;
  let least = given.length < 4 ? 2 : 3;
  for (const candidate of known) {
    const distance = edits(given, plain(candidate));
    if (distance < least) {
      best = candidate;
      least = distance;
    }
  }
  return best;
}

/**
 * Options as other libraries name them, each with Herceg's name. Those of
 * axes' settings, which take more to say, are in elsewhere.ts.
 */
const ELSEWHERE =
  " smooth:curve points:markers dots:markers hole:innerRadius radius:innerRadius horizontal:orient orientation:orient stacked:stack width:strokeWidth y2:yRight xAxis:x yAxis:y subtitle:title dark:theme colors:theme data:marks series:marks label:title position:place rotation:labels overlap:labels ";

/** The option of `known` a name given likely means: another library's name of it, else the closest. */
export function likely(name: string, known: readonly string[]): string | undefined {
  const here = ELSEWHERE.split(` ${name}:`)[1]?.split(" ")[0];
  return here && known.includes(here) ? here : closest(name, known);
}

/** A name as names are compared: lowercase, without dashes and underscores. */
const plain = (name: string) => name.toLowerCase().replace(/[-_]/g, "");

/** Levenshtein distance between `a` and `b`. */
function edits(a: string, b: string): number {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++)
      next[j + 1] = Math.min(row[j + 1]! + 1, next[j]! + 1, row[j]! + (a[i] === b[j] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}
