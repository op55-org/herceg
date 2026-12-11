/** UTC midnight of calendar fields, preserving years 0–99 (unlike Date.UTC). */
export function utcDate(year: number, month = 0, day = 1): number {
  return year >= 0 && year < 100
    ? new Date(0).setUTCFullYear(year, month, day)
    : Date.UTC(year, month, day);
}
