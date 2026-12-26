// Exact digits beside a remote window's doubles (`ColumnDigits`), written
// as the column's format writes values: Intl options and number patterns
// through Intl.NumberFormat's exact decimal input, so that a whole number
// past 2^53 or a decimal of more digits than a double holds is written as
// the source has it. The forms that turn a value into units (si, binary,
// duration) round it to read at a glance, and write the double, so that a
// column whose values have digits here and there reads in one unit. The
// grid compares the doubles; only the writing reads the digits.

import { KIT } from "../fields/compiled.ts";
import type { FieldText } from "../fields/display.ts";
import { type Formatter, numberFormatter } from "../format/format.ts";
import { formatWriter, formOf, intlOptions, NUMBER, PREFIXES } from "../format/patterns.ts";
import { minusSign } from "../format/units.ts";
import type { FormatSpec } from "../spec/guides.ts";
import {
  type ColumnContent,
  type FormatSettings,
  givesValue,
  type PlacedColumn,
  type ResultWriter,
  readableNumber,
} from "./columns.ts";
import { namedDisplay, remoteAggregateWriter } from "./named-aggregates.ts";
import { aggregateKind, type GridAggregate, type GridSchema } from "./query.ts";

/** Writes a value's digits; `value` is their double, which decides what a format decides by size. */
export type DigitsWriter = (digits: string, value: number) => string;

/** Intl's writer of decimal strings: its `format` takes them exactly, as numbers' mathematical values. */
const decimal = (write: Formatter, digits: string) => write(digits as unknown as number);

/**
 * What writes digits as `format` writes values of a number field: readably
 * where none is given (two decimals, or three significant digits below
 * one), Intl options and number patterns exactly, and the unit forms from
 * the double. `format` was checked where the column's writer was made.
 */
export function digitsWriter(
  format: FormatSpec | undefined,
  locale: string | undefined,
): DigitsWriter {
  if (format === undefined) {
    const write = readableNumber(locale);
    return (digits, value) => write(value, digits as unknown as number);
  }
  const form = formOf(format, "");
  if (form === "intl") {
    const write = numberFormatter(intlOptions(format as Intl.NumberFormatOptions, ""), locale);
    return (digits) => decimal(write, digits);
  }
  if (form === "number") return patternDigits(format as { number: string }, locale);
  const write = formatWriter(KIT, format, false, "UTC", locale, "");
  return (_, value) => write(value);
}

/**
 * A mapping matches the double. Its text wins even when it happens to
 * equal the formatted double. Without mapped text, write the exact digits.
 */
function mappedDigits(
  { mapped }: FieldText<number>,
  written: FormatSpec | undefined,
  locale: string | undefined,
): DigitsWriter {
  const exact = digitsWriter(written, locale);
  return mapped ? (digits, value) => mapped(value)?.text ?? exact(digits, value) : exact;
}

/** What writes values: a column's content, or a field's display. */
type Writes = Pick<ColumnContent, "format" | "written">;

const cells = new WeakMap<Writes, DigitsWriter>();

/** What writes digits in `content`'s cells (or as a display writes values), as it writes their values. */
export function cellDigits(content: Writes, settings: FormatSettings): DigitsWriter {
  let write = cells.get(content);
  if (!write) {
    write = mappedDigits(content.format, content.written, settings.locale);
    cells.set(content, write);
  }
  return write;
}

/** `write`, writing a value's exact digits, where a source gives them, as `exact` makes a writer of them. */
export function writingDigits(write: ResultWriter, exact: () => DigitsWriter): ResultWriter {
  let writeDigits: DigitsWriter | undefined;
  const writer: ResultWriter = (value, digits) => {
    if (digits == null || typeof value !== "number") return write(value);
    writeDigits ??= exact();
    return writeDigits(digits, value);
  };
  if (write.several !== undefined) writer.several = write.several;
  return writer;
}

/**
 * What writes digits of `aggregate`'s results in `column`, as
 * `remoteAggregateWriter` writes their values: an aggregate of the
 * column's own field in its format (first, last, and only as its cells),
 * others readably, a named one through its declared display.
 */
function aggregateDigits(
  column: PlacedColumn | null,
  aggregate: GridAggregate,
  schema: GridSchema,
  settings: FormatSettings,
  format?: FormatSpec,
): DigitsWriter {
  const { locale } = settings;
  if (aggregate.op !== undefined) {
    if (!column) return digitsWriter(format, locale);
    const { op, field } = aggregate;
    if (
      field !== column.field ||
      aggregateKind(aggregate, schema) !== column.kind ||
      op === "count"
    )
      return digitsWriter(undefined, locale);
    return givesValue(op)
      ? cellDigits(column.content, settings)
      : digitsWriter(column.content.written, locale);
  }
  const shown = namedDisplay(aggregate, schema, settings, format);
  return shown ? mappedDigits(shown.text, shown.written, locale) : digitsWriter(format, locale);
}

/**
 * What writes `aggregate`'s results in `column` (on group rows, the totals
 * row, or with null a pivot's cells): values as `remoteAggregateWriter`
 * does, with their exact digits where the source gives them.
 */
export function remoteResultWriter(
  column: PlacedColumn | null,
  aggregate: GridAggregate,
  schema: GridSchema,
  settings: FormatSettings,
  format?: FormatSpec,
  plain?: ResultWriter,
): ResultWriter {
  return writingDigits(
    remoteAggregateWriter(column, aggregate, schema, settings, format, plain),
    () => aggregateDigits(column, aggregate, schema, settings, format),
  );
}

/**
 * Writes digits as a number pattern (format/patterns.ts) writes values:
 * the same sign, grouping, precision, type, and text around them, with the
 * digits rounded exactly (half away from zero, as toFixed and toPrecision
 * round a double's exact value).
 */
function patternDigits(
  format: { number: string; prefix?: string; suffix?: string },
  locale: string | undefined,
): DigitsWriter {
  const { number: pattern, prefix = "", suffix = "" } = format;
  const [, sign = "-", comma, given, tilde, kind] = NUMBER.exec(pattern)!;
  const type = kind || "g";
  const trim = tilde !== undefined || !kind;
  const precision = given !== undefined ? Number(given) : kind ? 6 : 12;
  const intl = (options: Intl.NumberFormatOptions) =>
    numberFormatter({ useGrouping: !!comma, ...options }, locale);
  const fixed = (p: number) =>
    intl({ minimumFractionDigits: trim ? 0 : p, maximumFractionDigits: p });
  const significant = (digits: string) =>
    decimal(
      intl({ minimumSignificantDigits: trim ? 1 : precision, maximumSignificantDigits: precision }),
      digits,
    );
  /** A mantissa ("1.20") and exponent as toExponential writes them ("1.20e+4"), the mantissa in the locale. */
  const exponential = ([mantissa, exponent]: [string, number]) =>
    `${decimal(fixed(mantissa.length > 1 ? mantissa.length - 2 : 0), mantissa)}e${exponent < 0 ? "-" : "+"}${Math.abs(exponent)}`;
  /** |value|'s digits as the type writes them, and whether they show zero (for the sign). */
  const body = (abs: string): [string, boolean] => {
    switch (type) {
      case "d":
        return [decimal(fixed(0), abs), roundsToZero(abs, 0)];
      case "f":
        return [decimal(fixed(precision), abs), roundsToZero(abs, precision)];
      case "%": {
        const percent = shift(abs, 2);
        return [`${decimal(fixed(precision), percent)}%`, roundsToZero(percent, precision)];
      }
      case "e":
        return [exponential(scientific(abs, precision + 1)), !/[1-9]/.test(abs)];
      case "s": {
        const [mantissa, exponent] = scientific(abs, precision);
        const zero = !/[1-9]/.test(abs);
        const k = zero ? 0 : Math.max(-8, Math.min(8, Math.floor(exponent / 3)));
        return [significant(shift(mantissa, exponent - 3 * k)) + PREFIXES[k + 8]!, zero];
      }
      default: {
        // Exponential where toPrecision writes one, as d3-format does.
        const rounded = scientific(abs, precision);
        const exponent = rounded[1];
        const text =
          exponent < -6 || exponent >= precision ? exponential(rounded) : significant(abs);
        return [text, !/[1-9]/.test(abs)];
      }
    }
  };
  const minus = minusSign(locale);
  return (digits) => {
    const negative = digits.startsWith("-");
    const [written, zero] = body(negative ? digits.slice(1) : digits);
    const text = prefix + written + suffix;
    // Values that round to zero are written without a minus sign.
    if (negative && !zero) return sign === "(" ? `(${text})` : minus + text;
    return (sign === "+" ? "+" : sign === " " ? " " : "") + text;
  };
}

/** A plain decimal without its sign, its point moved `places` to the right (left where negative). */
function shift(abs: string, places: number): string {
  const point = abs.indexOf(".");
  const whole = point < 0 ? abs : abs.slice(0, point);
  const all = point < 0 ? abs : whole + abs.slice(point + 1);
  const at = whole.length + places;
  if (at <= 0) return `0.${"0".repeat(-at)}${all}`;
  if (at >= all.length) return all + "0".repeat(at - all.length);
  return `${all.slice(0, at)}.${all.slice(at)}`;
}

/** Whether a plain decimal without its sign rounds to zero at `decimals` places, half away from zero. */
function roundsToZero(abs: string, decimals: number): boolean {
  const [whole, fraction = ""] = abs.split(".");
  return !/[1-9]/.test(whole! + fraction.slice(0, decimals)) && !(fraction[decimals]! >= "5");
}

/**
 * A plain decimal without its sign rounded to `count` significant digits,
 * half away from zero: its digits as a mantissa ("1.20", one digit before
 * the point) and its exponent, as toExponential and toPrecision write them.
 */
function scientific(abs: string, count: number): [mantissa: string, exponent: number] {
  const [whole, fraction = ""] = abs.split(".");
  const all = whole! + fraction;
  const first = all.search(/[1-9]/);
  let kept = "0".repeat(count);
  let exponent = 0;
  if (first >= 0) {
    exponent = whole!.length - 1 - first;
    kept = all.slice(first, first + count).padEnd(count, "0");
    if (all[first + count]! >= "5") {
      // One more in the last place: 9.99 becomes 10.0, a place up.
      const up = (BigInt(kept) + 1n).toString();
      if (up.length > count) exponent++;
      kept = up.slice(0, count);
    }
  }
  return [count > 1 ? `${kept[0]}.${kept.slice(1)}` : kept, exponent];
}
