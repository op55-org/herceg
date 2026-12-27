// CSS colors as numbers, for output formats that cannot pass a CSS color
// through to a browser (PDF), and for text halo contrast. Mark colors may be
// any color a browser reads; this covers what `colorChannels` reads and the
// named colors.

import { colorChannels } from "./color.ts";
import { named } from "./color-names.ts";

/**
 * Red, green, and blue from 0 to 255 and alpha from 0 to 1, or undefined for
 * syntax this does not read (such as `var()` or `color-mix()`).
 */
export function cssColor(color: string): [number, number, number, number] | undefined {
  const c = color.trim().toLowerCase();
  return c === "transparent" ? [0, 0, 0, 0] : colorChannels(named(c) ?? c);
}
