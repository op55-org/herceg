// The full check of options with that of their messages: what exports,
// which check before they draw, import. Charts on the page load the two
// apart (dom/chart.ts), the messages' only for options that hold some.

import * as options from "./check.ts";
import { checkMessages } from "./messages.ts";
import type { ChartCheck } from "./refuse.ts";

export { checkOptions, clockInfo, PDF_KEYS, SNAPSHOT_KEYS } from "./check.ts";

export const checkChart: ChartCheck = (where, given, refusal, whole) => {
  options.checkChart(where, given, refusal, whole);
  checkMessages(where, given, refusal);
};
