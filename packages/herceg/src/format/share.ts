import { type Formatter, numberFormatter } from "./format.ts";

/** Automatic shares add up to three percent decimals before writing a bound. */
export function shareFormatter(locale?: string): Formatter {
  const format = numberFormatter({ style: "percent", maximumFractionDigits: 1 }, locale);
  const zero = format(0);
  const whole = format(1);
  return (value) => {
    if (value === 0 || value === 1) return format(value);
    let precise = format;
    let text = format(value);
    for (let digits = 2; digits <= 3 && (text === zero || text === whole); digits++) {
      precise = numberFormatter({ style: "percent", maximumFractionDigits: digits }, locale);
      text = precise(value);
    }
    // Still zero at three decimals: below the bound, on its side of zero.
    if (text === zero) return value < 0 ? `>${precise(-0.00001)}` : `<${precise(0.00001)}`;
    if (value < 1 && text === whole) return `>${precise(0.99999)}`;
    return text;
  };
}
