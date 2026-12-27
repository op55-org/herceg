// Writes the words a chart says itself: as the application gives them
// (`messages`), or else the English written where they are said.

import { type Formatter, numberFormatter } from "../format/format.ts";
import type { MESSAGE_PLACES } from "../options/messages.ts";
import type { ChartMessages, PluralMessage } from "../spec/messages.ts";

type Places<Text extends string> = Text extends `${infer First} ${infer Rest}`
  ? First | Places<Rest>
  : Text extends ""
    ? never
    : Text;

/** A message's parts, by its places: text as it is, numbers to be written in the chart's locale. */
type Parts<K extends keyof ChartMessages> = {
  readonly [Place in Places<(typeof MESSAGE_PLACES)[K]>]: string | number;
};

/**
 * Writes message `key` with `parts` in its places: the chart's own, or
 * `english`, given as one text or as those for a `count` of one and others.
 */
export type Say = <K extends keyof ChartMessages>(
  key: K,
  english: string | readonly [one: string, other: string],
  ...parts: keyof Parts<K> extends never ? [] : [Parts<K>]
) => string;

/**
 * What `say` writes in a chart of these `messages` and `locale`. The
 * chart checks messages after it is drawn (options/messages.ts), so one
 * that is no text reads as its English until it is refused.
 */
export function sayIn(messages: ChartMessages | undefined, locale: string | undefined): Say {
  let write: Formatter | undefined;
  let plurals: Intl.PluralRules | undefined;
  return (key, english, ...[given]) => {
    const parts = given as Record<string, string | number> | undefined;
    let text: unknown = messages?.[key];
    const count = parts?.count;
    if (text && typeof text === "object" && typeof count === "number") {
      const forms = text as PluralMessage;
      plurals ??= new Intl.PluralRules(locale);
      text = forms[plurals.select(count)] ?? forms.other;
    }
    if (typeof text !== "string")
      text = typeof english === "string" ? english : english[count === 1 ? 0 : 1];
    if (!parts) return text as string;
    // Every mount writes its description: split, as a replacer costs twice the time.
    const pieces = (text as string).split(/\{(\w+)\}/);
    for (let i = 1; i < pieces.length; i += 2) {
      const part = parts[pieces[i]!];
      if (typeof part === "number") write ??= numberFormatter({ maximumFractionDigits: 2 }, locale);
      pieces[i] = typeof part === "number" ? write!(part) : (part ?? `{${pieces[i]}}`);
    }
    return pieces.join("");
  };
}
