import { expect, it, vi } from "vitest";
import { first, last } from "../../src/data/aggregations.ts";
import { time } from "../../src/data/column.ts";
import { GroupLevel } from "../../src/data/group-levels.ts";
import { MemberRuns } from "../../src/data/group-members.ts";
import { groupRows } from "../../src/data/groups.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";

it.each([false, true])("refreshes rolling first/last from endpoints (sorted: %s)", (sorted) => {
  const length = 100_000;
  const make = (start: number, length: number) => ({
    root: Array.from({ length }, (_, i) => `r${(start + i) % 2}`),
    g: Array.from({ length }, (_, i) => `g${(start + i) % 20}`),
    owner: Array.from({ length }, (_, i) =>
      (start + i) % 11 === 0 ? null : `owner-${(start + i) % 37}`,
    ),
    n: Float64Array.from({ length }, (_, i) => ((start + i) % 13 === 0 ? NaN : start + i)),
    at: Float64Array.from({ length }, (_, i) => ((start + i) % 17 === 0 ? NaN : start + i)),
    rank: Float64Array.from({ length }, (_, i) => -(start + i)),
  });
  const initial = make(0, length);
  const t = table({ ...initial, at: time(initial.at) }, { maxRows: length });
  const query = sorted ? { sort: [{ field: "rank" as const }] } : {};
  const view = rowView(t, query);
  const ops = {
    lead: first("owner"),
    tail: last("owner"),
    nFirst: first("n"),
    nLast: last("n"),
    tFirst: first("at"),
    tLast: last("at"),
  };
  const groups = groupRows(view, { by: ["root", "g"], ops });
  groups.members(0); // the maintained runs are already listed, as in a mounted grid
  const recompute = vi.spyOn(GroupLevel.prototype, "recompute");
  const copy = vi.spyOn(MemberRuns.prototype, "copy");
  const endpoint = vi.spyOn(MemberRuns.prototype, "at");
  try {
    for (let batch = 0; batch < 3; batch++) {
      endpoint.mockClear();
      t.append(make(length + batch * 1000, 1000));
      expect(recompute).not.toHaveBeenCalled();
      expect(copy).not.toHaveBeenCalled();
      expect(endpoint).toHaveBeenCalledTimes(40);
      for (const [, index] of endpoint.mock.calls) expect(index === 0 || index === 4999).toBe(true);
      const freshView = rowView(t, query);
      const fresh = groupRows(freshView, { by: ["root", "g"], ops });
      for (const depth of [0, 1])
        for (let g = 0; g < groups.countAt(depth); g++) {
          const other = fresh.indexOf(groups.keyOf(g, depth));
          for (const name of Object.keys(ops) as (keyof typeof ops)[])
            expect(groups.result(g, name, depth)).toEqual(fresh.result(other, name, depth));
        }
      fresh.dispose();
      freshView.dispose();
    }
  } finally {
    recompute.mockRestore();
    copy.mockRestore();
    endpoint.mockRestore();
    groups.dispose();
    view.dispose();
  }
});
