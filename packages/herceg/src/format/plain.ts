// The formats a chart's first code writes, for axes, labels, and field
// displays: Intl options, and number patterns in a subset of d3-format
// (`{ number: ",.2f" }`). The other forms (time patterns, durations, units
// with prefixes), and saying what is wrong with a format not read here, are
// format/patterns.ts', which charts load when they need it.

import type { NumberPatternFormat } from "../spec/guides.ts";
import {
  cached,
  type Formatter,
  intlReads,
  minusSign,
  numberFormatter,
  timeFormatter,
} from "./format.ts";
import type { TimeZone } from "./zone.ts";

// [sign][,][.precision][~][type]
export const NUMBER = /^([-+( ])?(,)?(?:\.(\d{1,2}))?(~)?([defgs%]?)$/;
export const PREFIXES = "y z a f p n µ m  k M G T P E Z Y".split(" ");

/** Patterns' formatters; emptied when full, as a prefix or suffix may be made from the data. */
const patterns = new Map<string, Formatter | undefined>();
const KEPT = 64;

/**
 * Writes numbers as a d3-format pattern says: a sign ("-" for negative
 * numbers only, the default; "+" for both; "(" for parentheses around
 * negative ones; " " for a space before positive ones), "," to group
 * thousands, ".precision", "~" to trim trailing zeros, and a type: d
 * (whole numbers), f (fixed decimals), e (exponent), g (significant
 * digits), s (significant digits with an SI prefix), % (percent), or none
 * (as "~g" with 12 digits); with the format's `prefix` before and `suffix`
 * after finite numbers, inside their sign ("-$5", "($5)"). Undefined for
 * other patterns, whose problem `numberPattern` (format/patterns.ts) says.
 */
export function numberWriter(
  { number: pattern, prefix = "", suffix = "" }: NumberPatternFormat,
  locale: string | undefined,
): Formatter | undefined {
  return cached(patterns, JSON.stringify([locale, pattern, prefix, suffix]), () => {
    if (patterns.size >= KEPT) patterns.clear();
    const match = NUMBER.exec(pattern);
    if (!match || typeof prefix !== "string" || typeof suffix !== "string") return undefined;
    const [, sign = "-", comma, given, tilde, kind] = match;
    const type = kind || "g";
    const trim = tilde !== undefined || !kind;
    const precision = given !== undefined ? Number(given) : kind ? 6 : 12;
    // d3-format's bounds, which are Intl's.
    if (/[gs]/.test(type) ? precision < 1 || precision > 21 : type !== "d" && precision > 20)
      return undefined;
    // The Intl formatters the pattern writes with, made once each, as values
    // first need them: by decimals (0 to 20), significant digits, and plain.
    const formatters: Formatter[] = [];
    const intl = (key: number, options: Intl.NumberFormatOptions) =>
      (formatters[key] ??= numberFormatter({ useGrouping: !!comma, ...options }, locale));
    const fixed = (p: number) =>
      intl(p, { minimumFractionDigits: trim ? 0 : p, maximumFractionDigits: p });
    const significant = () =>
      intl(21, {
        minimumSignificantDigits: trim ? 1 : precision,
        maximumSignificantDigits: precision,
      });
    /** A mantissa and exponent as toExponential writes them, the mantissa in the locale ("1.2e+4"). */
    const exponential = (text: string) => {
      const [mantissa, exponent] = text.split("e");
      const decimals = mantissa!.split(".")[1]?.length ?? 0;
      return `${fixed(decimals)(Number(mantissa))}e${exponent}`;
    };
    /** |value| as the type writes it, and the value its digits show (for the sign). */
    const body = (x: number): [string, number] => {
      switch (type) {
        case "d":
          return [fixed(0)(Math.round(x)), Math.round(x)];
        case "f":
          return [fixed(precision)(x), Number(x.toFixed(precision))];
        case "%":
          return [`${fixed(precision)(x * 100)}%`, Number((x * 100).toFixed(precision))];
        case "e": {
          const text = x.toExponential(precision);
          return [exponential(text), Number(text)];
        }
        case "s": {
          const shown = x === 0 ? 0 : Number(x.toPrecision(precision));
          const k = shown === 0 ? 0 : Math.max(-8, Math.min(8, Math.floor(Math.log10(shown) / 3)));
          return [significant()(shown / 10 ** (3 * k)) + PREFIXES[k + 8]!, shown];
        }
        default: {
          // Exponential where toPrecision writes one, as d3-format does.
          const text = x.toPrecision(precision);
          const shown = Number(text);
          return [text.includes("e") ? exponential(text) : significant()(shown), shown];
        }
      }
    };
    const minus = minusSign(locale);
    return (value) => {
      if (!Number.isFinite(value)) return intl(22, {})(value);
      // The text around the number goes inside its sign, as d3-format's "$" does: "-$5".
      const [written, shown] = body(Math.abs(value));
      const text = prefix + written + suffix;
      // Values that round to zero are written without a minus sign.
      if (value < 0 && shown !== 0) return sign === "(" ? `(${text})` : minus + text;
      return (sign === "+" ? "+" : sign === " " ? " " : "") + text;
    };
  });
}

/** Whether `format` gives a number pattern, which Intl options do not. */
export const isPattern = (format: unknown): format is NumberPatternFormat =>
  (format as { number?: unknown } | undefined)?.number !== undefined;

/**
 * Whether `numberWriter` reads all that `format`, of a pattern, says, on one
 * line: the compilers make room for more.
 */
const readsPattern = (format: NumberPatternFormat) =>
  Object.entries(format).every(
    ([key, value]) =>
      value === undefined ||
      (["number", "prefix", "suffix"].includes(key) && !String(value).includes("\n")),
  ) && !!numberWriter(format, undefined);

/**
 * The formatter of `format`, in a form read here, for values of a time or
 * number field or axis: a number pattern's writes numbers whatever they are.
 */
export function plainFormatter(
  format: object,
  time: boolean,
  zone: TimeZone,
  locale?: string,
): Formatter {
  if (isPattern(format)) return numberWriter(format, locale)!;
  return time ? timeFormatter(format, zone, locale) : numberFormatter(format, locale);
}

/** Whether `format` is read here whole, for times or numbers. */
export function plainReads(
  format: object,
  time: boolean,
  zone: TimeZone,
  locale?: string,
): boolean {
  return isPattern(format) ? !time && readsPattern(format) : intlReads(format, time, zone, locale);
}

/**
 * Whether the chart's lazily loaded code writes `format`
 * (format/patterns.ts), or refuses it: a time pattern, a duration, a unit
 * with prefixes, a number pattern not read here or in lines, or a fiscal year.
 */
export function lazyFormat(format: object | undefined): boolean {
  if (!format) return false;
  return isPattern(format)
    ? !readsPattern(format)
    : ["time", "duration", "si", "binary", "fiscal"].some(
        (key) => (format as Record<string, unknown>)[key] !== undefined,
      );
}
