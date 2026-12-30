import { utcDate } from "./utc-date.ts";

/** The number that `count` digits of `text` from `at` write: NaN where one of them is none. */
function digits(text: string, at: number, count: number): number {
  let n = 0;
  for (let i = at; i < at + count; i++) {
    const digit = text.charCodeAt(i) - 48;
    n = digit >= 0 && digit < 10 ? n * 10 + digit : Number.NaN;
  }
  return n;
}

const COLON = 58;
const DASH = 45;
const PLUS = 43;

/**
 * The time ISO 8601 text writes, as epoch milliseconds: a year (four
 * digits, or a sign and six), a month, or a date, and after a date, past a
 * "T" or a space, a time of day to the minute or finer (to the
 * millisecond, the rest cut), and its offset. Text without an offset is
 * read as written, its parts in UTC, where `Date.parse` reads a date so
 * and a date and time in the runtime's zone. Blanks around it count for
 * nothing. NaN for any other text, of which engines read different kinds.
 */
export function isoTime(value: string): number {
  const text = value.trim();
  const first = text.charCodeAt(0);
  const signed = first === PLUS || first === DASH;
  const year = signed ? digits(text, 1, 6) * (first === DASH ? -1 : 1) : digits(text, 0, 4);
  let at = signed ? 7 : 4;
  let month = 1;
  let day = 1;
  let dated = false;
  if (text.charCodeAt(at) === DASH) {
    month = digits(text, at + 1, 2);
    at += 3;
    dated = text.charCodeAt(at) === DASH;
    if (dated) {
      day = digits(text, at + 1, 2);
      at += 3;
    }
  }
  let time = utcDate(year, month - 1, day);
  // A month no year has, or a day its month has not, would run into the next.
  if (!(month > 0 && month < 13 && day > 0 && day < 32)) return Number.NaN;
  if (day > 28 && new Date(time).getUTCDate() !== day) return Number.NaN;
  if (at === text.length) return time;
  // A "T", a "t", or a space.
  const separator = text.charCodeAt(at);
  if (!dated || (separator !== 84 && separator !== 116 && separator !== 32)) return Number.NaN;
  const hour = digits(text, at + 1, 2);
  const minute = digits(text, at + 4, 2);
  if (text.charCodeAt(at + 3) !== COLON) return Number.NaN;
  let second = 0;
  let millisecond = 0;
  at += 6;
  if (text.charCodeAt(at) === COLON) {
    second = digits(text, at + 1, 2);
    at += 3;
    const point = text.charCodeAt(at);
    if (point === 46 || point === 44) {
      const from = ++at;
      for (let unit = 100; ; unit = (unit / 10) | 0) {
        const digit = text.charCodeAt(at) - 48;
        if (!(digit >= 0 && digit < 10)) break;
        millisecond += digit * unit;
        at++;
      }
      if (at === from) return Number.NaN;
    }
  }
  const of = ((hour * 60 + minute) * 60 + second) * 1000 + millisecond;
  // 24:00 is the midnight a day ends at.
  if (!(minute < 60 && second < 60 && of <= 86_400_000)) return Number.NaN;
  time += of;
  const rest = text.length - at;
  if (rest === 0) return time;
  const sign = text.charCodeAt(at);
  if (rest === 1) return sign === 90 || sign === 122 ? time : Number.NaN;
  // +hh, +hhmm, or +hh:mm.
  const parted = text.charCodeAt(at + 3) === COLON;
  const minutes = rest === 3 ? 0 : digits(text, at + (parted ? 4 : 3), 2);
  if ((sign !== PLUS && sign !== DASH) || !(rest === 3 || rest === (parted ? 6 : 5)))
    return Number.NaN;
  const hours = digits(text, at + 1, 2);
  if (!(hours < 24 && minutes < 60)) return Number.NaN;
  return time - (sign === PLUS ? 60_000 : -60_000) * (hours * 60 + minutes);
}

/** Whether text `isoTime` reads gives an offset, which makes it an instant: a "Z", or a sign past its date. */
export function hasOffset(value: string): boolean {
  const text = value.trim();
  const { length } = text;
  const last = text.charCodeAt(length - 1);
  if (last === 90 || last === 122) return true;
  for (let at = length - 3; at > 13 && at >= length - 6; at--) {
    const sign = text.charCodeAt(at);
    if (sign === PLUS || sign === DASH) return true;
  }
  return false;
}
