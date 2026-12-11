import { type Formatter, numberFormatter } from "./format.ts";

/** Automatic shares keep one decimal unless rounding would imply zero or exactly the whole. */
export function shareFormatter(locale?: string): Formatter {
  const format = numberFormatter({ style: "percent", maximumFractionDigits: 1 }, locale);
  const zero = format(0);
  const whole = format(1);
  return (value) => {
    let text = format(value);
    if (value !== 0 && text === zero) {
      // One significant digit reaches zero's nearest nonzero decimal. A
      // leading 5–9 rounds up one place sooner. This also handles shares
      // smaller than Intl's maximumFractionDigits limit can express.
      const [leading, exponent] = Math.abs(value).toExponential().split("e");
      const rounded =
        Number(leading) >= 5 ? Math.sign(value) * 10 ** (Number(exponent) + 1) : value;
      return numberFormatter({ style: "percent", maximumSignificantDigits: 1 }, locale)(rounded);
    }
    for (let digits = 2; value !== 1 && text === whole; digits++)
      text = numberFormatter({ style: "percent", maximumFractionDigits: digits }, locale)(value);
    return text;
  };
}
