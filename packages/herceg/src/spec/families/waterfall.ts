// Waterfalls: a running total carried across positions (marks/waterfall.ts).
// herceg/web loads it when a spec it loads names one (web/families.ts).

import { WaterfallMark } from "../../marks/waterfall.ts";
import type { AllMarks } from "../load-with.ts";

export const WATERFALL: Pick<AllMarks, "waterfall"> = {
  waterfall: (spec, table, view) => new WaterfallMark(spec, table(), view),
};
