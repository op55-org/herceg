// Freezes what this release writes and reads into test/compat/v<version>/:
// the corpus every later release replays (docs/compatibility.md, "How the
// promise is tested"). The corpus changes only on purpose, so this never
// runs in CI, and it writes over an existing corpus only with --replace.
//
//   npm run build:python
//   node --experimental-strip-types scripts/freeze-compat.mjs [--replace]
//
// Each item holds its expected outcome. Expectations come from the
// fixtures the release's tests prove (rows.json and marks.json, contracts.json,
// defaults.json, cross-filter.json), or are worked out here from the rows
// themselves, not read from the engine. What Python writes comes from
// scripts/freeze_compat.py; the details of the page's DOM events from
// Chromium, on a page holding the frozen fragment.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";
import { encodePayload } from "../packages/herceg/src/web/payload.ts";
import { examples } from "./compat-charts.mjs";
import { root } from "./temp-project.mjs";

const replace = process.argv.includes("--replace");
assert(
  process.argv.length <= 3 && (process.argv.length === 2 || replace),
  "Usage: node --experimental-strip-types scripts/freeze-compat.mjs [--replace]",
);
assert(
  !process.env.CI,
  "freeze-compat: the corpus changes only on purpose; it is not written in CI",
);

const read = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const release = read("packages/herceg/package.json").version;
const directory = join(root, "test/compat", `v${release}`);
assert(
  replace || !existsSync(directory),
  `freeze-compat: test/compat/v${release} exists; pass --replace to write it again`,
);

const base64 = (bytes) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");

// ---- The capability rows' charts (rows.json), with what marks.json declares of each.

const ROWS = read("test/contracts/fixtures/rows.json");
const MARKS = read("test/contracts/marks.json");
const TABLES = Object.fromEntries(
  Object.entries(ROWS.tables).map(([name, columns]) => [name, { columns }]),
);
const NEIGHBOR = { type: "line", data: "samples", x: "x", y: "y" };

/** A row's cell of a capability: works, refused (with its error), or na. */
function cellOf(row, capability) {
  const cells = MARKS.rows[row];
  if (cells.works?.includes(capability)) return { state: "works" };
  const refused = cells.refused?.[capability];
  if (refused) return { state: "refused", code: refused.error.code, path: refused.error.path };
  if (cells.na?.[capability] !== undefined) return { state: "na" };
  throw new Error(`freeze-compat: ${row} declares no proved cell of ${capability}`);
}

/** How a row reads, over its table's defaults (as reading.test.ts resolves it). */
function readingOf(row) {
  const fixture = ROWS.rows[row];
  const { read: at, field } = ROWS.selections[fixture.table] ?? {};
  return { ...(at && { at }), ...(field && { field }), ...fixture.reading };
}

/** How a row's rows are selected, over its table's defaults (as selection.test.ts resolves it). */
function selectingOf(row) {
  const fixture = ROWS.rows[row];
  const own = fixture.selection ?? { rows: {} };
  return { data: fixture.table, ...ROWS.selections[own.data ?? fixture.table], ...own };
}

/** A chart read only through its labels and description is read in this mode across its plot. */
const DESCRIBED = { inspection: { mode: "nearest" } };

const SHAPES = { "brush-x": "x", "brush-y": "y", "brush-xy": "xy", lasso: "lasso" };

/** Where a gesture goes, in data values or by an item: what the replay turns into pixels. */
function placesOf(selecting, gesture) {
  const { x, y } = selecting;
  if (gesture === "brush-x") return { x };
  if (gesture === "brush-y") return { y };
  if (gesture === "brush-xy") return { x, y };
  if (gesture === "click") return { click: selecting.click };
  return {
    lasso: selecting.lasso ?? [
      [x[0], y[0]],
      [x[1], y[0]],
      [x[1], y[1]],
      [x[0], y[1]],
    ],
  };
}

/** The checks of a row's chart: its readings in each mode, its keys, and the rows each gesture selects. */
function checksOf(row, mark) {
  const checks = [];
  const reading = readingOf(row);
  const refused = (capability, cell, replaced) => ({
    capability,
    check: "refused",
    with: replaced,
    code: cell.code,
    path: cell.path,
  });
  for (const [mode, key] of [
    ["nearest", "points"],
    ["nearest-x", "x"],
    ["nearest-y", "y"],
  ]) {
    const capability = `reading.${mode}`;
    const cell = cellOf(row, capability);
    const replaced = { inspection: { mode } };
    if (cell.state === "refused") checks.push(refused(capability, cell, replaced));
    else if (cell.state === "na")
      checks.push(
        reading.points
          ? { capability, check: "nothing", with: replaced, at: reading.at }
          : { capability, check: "described", with: DESCRIBED },
      );
    else
      checks.push({
        capability,
        check: "hover",
        with: replaced,
        at: reading.at,
        points: reading[key] ?? reading.points,
        ...(mode === "nearest" && reading.inside && { inside: reading.inside }),
      });
  }
  const fieldsCell = cellOf(row, "reading.fields");
  const fieldsWith = {
    marks: [{ ...mark, ...reading.fieldsMark, tooltip: { fields: [reading.field] } }],
    inspection: { mode: "nearest" },
  };
  if (fieldsCell.state === "refused")
    checks.push(refused("reading.fields", fieldsCell, fieldsWith));
  else if (fieldsCell.state === "na")
    checks.push({ capability: "reading.fields", check: "described", with: DESCRIBED });
  else
    checks.push({
      capability: "reading.fields",
      check: "fields",
      with: fieldsWith,
      at: reading.fieldsAt ?? reading.at,
      fields: reading.fields,
    });
  const keysCell = cellOf(row, "reading.keyboard");
  checks.push(
    keysCell.state === "na"
      ? { capability: "reading.keyboard", check: "described", with: DESCRIBED }
      : { capability: "reading.keyboard", check: "keys", keys: reading.keys },
  );

  const selecting = selectingOf(row);
  const bound = (options = {}, binding = {}) => ({
    marks: [{ ...mark, id: "m" }],
    rowSelection: {
      data: selecting.data,
      channel: "focus",
      ...(selecting.events && { events: selecting.events }),
      ...(selecting.effect && { effect: selecting.effect }),
      ...binding,
    },
    ...options,
  });
  const gestures = [
    ...Object.entries(SHAPES).map(([gesture, shape]) => [
      gesture,
      `selection.rows-${shape}`,
      { interaction: { brush: shape } },
      [shape === "lasso" ? "lasso" : "brush"],
    ]),
    ["click", "selection.click", {}, ["click"]],
  ];
  for (const [gesture, capability, options, events] of gestures) {
    const cell = cellOf(row, capability);
    if (cell.state === "refused")
      checks.push(refused(capability, cell, bound(options, { events })));
    else if (cell.state === "na") {
      // A row of no table: beside a line of the samples, it leaves the line's rows selected.
      const beside = (marks) => ({
        marks,
        rowSelection: { data: "samples", channel: "focus" },
        ...options,
      });
      checks.push({
        capability,
        check: "beside",
        gesture,
        alone: beside([NEIGHBOR]),
        with: beside([NEIGHBOR, mark]),
        ...placesOf(selectingOf("line"), gesture),
      });
    } else
      checks.push({
        capability,
        check: gesture === "click" ? "click" : "brush",
        gesture,
        with: bound(options),
        ...placesOf(selecting, gesture),
        data: selecting.data,
        rows: selecting.rows[gesture],
      });
  }
  return checks;
}

const rows = Object.keys(ROWS.rows).map((name) => {
  const fixture = ROWS.rows[name];
  if (!fixture.mark)
    return {
      name,
      spec: null,
      why: "a custom mark is a JavaScript function, which no spec holds; its proofs stay with the capability matrix",
    };
  const mark = { ...fixture.mark, data: fixture.table };
  return {
    name,
    spec: { data: TABLES, marks: [mark], locale: "en-US", timeZone: "UTC" },
    describes: fixture.reading.describes,
    checks: checksOf(name, mark),
  };
});

// ---- The spec contracts' cases (contracts.json): drawn, or refused by code, path, and stage.

const CONTRACTS = read("packages/herceg/test/fixtures/contracts.json");
const contracts = CONTRACTS.cases.map((c) => ({
  name: c.name,
  contract: c.contract,
  spec: { data: { data: { columns: CONTRACTS.data } }, ...c.spec },
  expect:
    c.code === undefined
      ? { draws: true, ...(c.legend && { legend: c.legend }) }
      : { refused: { code: c.code, ...(c.path && { path: c.path }), stage: c.stage } },
}));

for (const [contract, { name, spec, expect }] of Object.entries(examples))
  contracts.push({ contract, name, spec, expect: { draws: true, ...expect } });

// ---- Omitted options (defaults.json): a spec without one, with its default, and with another value.

const DEFAULTS = read("test/contracts/fixtures/defaults.json");
const defaults = DEFAULTS.defaults.map(({ contract, table, mark, at, option, value, other }) => {
  const omitted = {
    data: { [table]: { columns: DEFAULTS.tables[table] } },
    marks: [{ ...mark, data: table }],
    locale: "en-US",
  };
  const given = (setting) =>
    at === "chart"
      ? { ...omitted, [option]: setting }
      : { ...omitted, marks: [{ ...omitted.marks[0], [option]: setting }] };
  return { name: contract, option, omitted, given: given(value), other: given(other) };
});

// Defaults of options that decide what is drawn and where: a caption of what
// was left out, a place for a missing category, and slots in a band.
const defaultSales = {
  columns: {
    region: ["North", null, "South", "North"],
    kind: ["a", "b", "a", "b"],
    revenue: [3, 4, 5, 6],
    orders: [1, 2, 3, 4],
  },
};
/** A spec over the sales with these marks (each `with` the option set, if given) and chart options. */
const salesSpec = (marks, chart = {}) => ({
  data: { sales: defaultSales },
  marks: marks.map((mark) => ({ data: "sales", ...mark })),
  locale: "en-US",
  ...chart,
});
const regionBars = [{ type: "bar", x: "region", y: "revenue" }];
const regionRule = (setting) => [
  {
    match: "region",
    missing: "(none)",
    ...(setting !== undefined && { includeMissingCategory: setting }),
  },
];
/** Two marks on one category axis, the first with `dodge` as given (left out for undefined). */
const dodged = (first, second, setting) =>
  salesSpec([{ ...first, ...(setting !== undefined && { dodge: setting }) }, second]);
const barOfKind = { type: "bar", x: "kind", y: "revenue", series: "region" };
defaults.push(
  {
    name: "default.chart.omission-caption",
    option: "omissionCaption",
    omitted: salesSpec(regionBars),
    given: salesSpec(regionBars, { omissionCaption: false }),
    other: salesSpec(regionBars, { omissionCaption: true }),
  },
  {
    name: "default.fields.include-missing-category",
    option: "includeMissingCategory",
    ...Object.fromEntries(
      [
        ["omitted", undefined],
        ["given", false],
        ["other", true],
      ].map(([form, setting]) => [form, salesSpec(regionBars, { fields: regionRule(setting) })]),
    ),
  },
  ...[
    ["default.bar.dodge", { type: "bar", x: "kind", y: "orders" }, true, false],
    ["default.boxplot.dodge", { type: "boxplot", x: "kind", y: "orders" }, true, false],
    [
      "default.point.dodge",
      { type: "point", x: "kind", y: "orders", series: "region" },
      false,
      true,
    ],
  ].map(([name, mark, value, other]) => ({
    name,
    option: "dodge",
    omitted: dodged(mark, barOfKind),
    given: dodged(mark, barOfKind, value),
    other: dodged(mark, barOfKind, other),
  })),
);

// ---- Views by channels, groups, and totals over one table and its selection store.

const REGIONS = ["North", "South", "East", "West"];
const DAYS = [Date.UTC(2025, 0, 30), Date.UTC(2025, 0, 31), Date.UTC(2025, 1, 1)];
const sales = DAYS.flatMap((time, d) =>
  REGIONS.map((region, r) => ({
    time,
    region,
    month: d < 2 ? "Jan" : "Feb",
    revenue: 10 * (r + 1) + d,
    orders: r + 2 * d + 1,
  })),
);
const salesColumns = {
  time: { type: "time", values: sales.map(({ time }) => new Date(time).toISOString()) },
  region: sales.map(({ region }) => region),
  month: sales.map(({ month }) => month),
  revenue: sales.map(({ revenue }) => revenue),
  orders: sales.map(({ orders }) => orders),
};

/** The rows of `records` in each group of `by`, in the order the keys first appear, with their sums. */
function grouped(records, held, by, sums) {
  const keys = [...new Set(records.map((record) => record[by]))];
  return keys.flatMap((key) => {
    const rows = held.filter((i) => records[i][by] === key);
    if (rows.length === 0) return [];
    const record = { [by]: key };
    for (const [as, field] of Object.entries(sums))
      record[as] = rows.reduce((sum, i) => sum + records[i][field], 0);
    return [record];
  });
}

const CROSS = read("packages/herceg/test/fixtures/cross-filter.json");
const panels = Object.fromEntries(
  Object.entries(CROSS.spec).map(([name, spec]) => [
    name,
    { ...spec, data: { ...spec.data, sales: { columns: salesColumns } } },
  ]),
);
/** What each channel of the store holds at each step, as conditions on the rows or rows. */
const CHANNELS = {
  revenue: {
    where: ["and", [">=", ["field", "time"], DAYS[1]], ["<=", ["field", "time"], DAYS[2]]],
    holds: (s) => s.time >= DAYS[1] && s.time <= DAYS[2],
  },
  regions: {
    where: ["==", ["field", "region"], "North"],
    holds: (s) => s.region === "North",
  },
  // A channel the specs never name, made after they loaded: views by channels follow it too.
  grid: { rows: [0, 1, 5, 6, 9], holds: (_, i) => [0, 1, 5, 6, 9].includes(i) },
};
const STEPS = [[], ["revenue"], ["revenue", "regions"], ["revenue", "regions", "grid"], ["grid"]];
/** Each panel's view (by its rows of the source) and the groups it draws. */
const PANEL_GROUPS = {
  revenue: undefined,
  orders: ["byDay", "time", { orders: "orders" }],
  regions: ["byRegion", "region", { revenue: "revenue" }],
  months: ["byMonth", "month", { revenue: "revenue" }],
};
const steps = STEPS.map((set) => ({
  channels: Object.fromEntries(
    set.map((channel) => {
      const { where, rows } = CHANNELS[channel];
      return [channel, where ? { where } : { rows }];
    }),
  ),
  panels: Object.fromEntries(
    Object.entries(PANEL_GROUPS).map(([panel, groups]) => {
      const shown = sales.flatMap((s, i) =>
        set.every((channel) => channel === panel || CHANNELS[channel].holds(s, i)) ? [i] : [],
      );
      const expected = { shown };
      if (groups) {
        const [table, by, sums] = groups;
        expected[table] = grouped(sales, shown, by, sums);
      }
      return [panel, expected];
    }),
  ),
}));
const crossFilter = { sales: salesColumns, panels, steps };

// ---- Each column form, with its buffers and the values its table reads.

const columns = [
  {
    name: "binary",
    spec: {
      data: {
        d: {
          columns: {
            float64: { type: "number", dtype: "float64", buffer: 0 },
            float32: { type: "number", dtype: "float32", buffer: 1 },
            int32: { type: "number", dtype: "int32", buffer: 2 },
            uint32: { type: "number", dtype: "uint32", buffer: 3 },
            int16: { type: "number", dtype: "int16", buffer: 4 },
            uint16: { type: "number", dtype: "uint16", buffer: 5 },
            int8: { type: "number", dtype: "int8", buffer: 6 },
            uint8: { type: "number", dtype: "uint8", buffer: 7 },
            time: { type: "time", dtype: "float64", buffer: 8 },
          },
        },
      },
      marks: [{ type: "line", data: "d", x: "time", y: "float64" }],
    },
    buffers: [
      new Float64Array([1.5, Number.NaN, -2.25]),
      new Float32Array([0.5, Number.NaN, 4]),
      new Int32Array([-2_000_000_000, 0, 7]),
      new Uint32Array([4_000_000_000, 1, 2]),
      new Int16Array([-300, 0, 300]),
      new Uint16Array([65_000, 1, 2]),
      new Int8Array([-100, 0, 100]),
      new Uint8Array([255, 0, 1]),
      new Float64Array([Date.UTC(2026, 0, 5), Number.NaN, Date.UTC(2026, 0, 7, 12)]),
    ],
    values: {
      float64: [1.5, null, -2.25],
      float32: [0.5, null, 4],
      int32: [-2_000_000_000, 0, 7],
      uint32: [4_000_000_000, 1, 2],
      int16: [-300, 0, 300],
      uint16: [65_000, 1, 2],
      int8: [-100, 0, 100],
      uint8: [255, 0, 1],
      time: [Date.UTC(2026, 0, 5), null, Date.UTC(2026, 0, 7, 12)],
    },
  },
  {
    name: "category",
    spec: {
      data: {
        d: {
          columns: {
            buffered: { type: "category", codes: 0, dictionary: ["api", "web"] },
            inline: { type: "category", codes: [1, 1, -1, 0], dictionary: ["eu", "us"] },
            strings: ["eu", null, "us", "eu"],
            v: [1, 2, 3, 4],
          },
        },
      },
      marks: [{ type: "bar", data: "d", x: "buffered", y: "v" }],
    },
    buffers: [new Int32Array([0, 1, 1, -1])],
    values: {
      buffered: ["api", "web", "web", null],
      inline: ["us", "us", null, "eu"],
      strings: ["eu", null, "us", "eu"],
      v: [1, 2, 3, 4],
    },
  },
  {
    name: "time",
    spec: {
      data: {
        d: {
          columns: {
            when: {
              type: "time",
              values: [
                "2026-01-05",
                "2026-01-05T12:30:00Z",
                "2026-01-05T12:30:00+05:45",
                Date.UTC(2026, 0, 5, 18),
                null,
              ],
            },
            v: [1, 2, 3, 4, 5],
          },
        },
      },
      marks: [{ type: "point", data: "d", x: "when", y: "v" }],
    },
    buffers: [],
    values: {
      when: [
        Date.UTC(2026, 0, 5),
        Date.UTC(2026, 0, 5, 12, 30),
        Date.UTC(2026, 0, 5, 6, 45),
        Date.UTC(2026, 0, 5, 18),
        null,
      ],
      v: [1, 2, 3, 4, 5],
    },
  },
  {
    name: "geometry",
    spec: {
      data: {
        d: {
          columns: {
            name: ["east", "none", "west"],
            value: [7, 0, 3],
            shape: {
              type: "geometry",
              coordinates: 0,
              ringOffsets: 1,
              polygonOffsets: 2,
              geometryOffsets: [0, 1, 2],
              codes: 3,
            },
          },
        },
      },
      marks: [{ type: "geoshape", data: "d", labelField: "name", color: "value" }],
    },
    buffers: [
      new Float64Array([0, 0, 10, 0, 10, 10, 0, 10, 0, 0, 20, 0, 30, 0, 30, 10, 20, 10, 20, 0]),
      new Int32Array([0, 5, 10]),
      new Int32Array([0, 1, 2]),
      new Int32Array([1, -1, 0]),
    ],
    values: { name: ["east", "none", "west"], value: [7, 0, 3], shape: [1, -1, 0] },
    shapes: {
      coordinates: [0, 0, 10, 0, 10, 10, 0, 10, 0, 0, 20, 0, 30, 0, 30, 10, 20, 10, 20, 0],
      ringOffsets: [0, 5, 10],
      polygonOffsets: [0, 1, 2],
      geometryOffsets: [0, 1, 2],
    },
  },
  {
    name: "matrix",
    spec: {
      data: {
        d: {
          matrix: { x: "x", y: "y" },
          columns: {
            x: [10, 20, 30],
            y: { type: "number", dtype: "float64", buffer: 0 },
            z: { type: "number", dtype: "float32", buffer: 1 },
          },
        },
      },
      marks: [{ type: "heatmap", data: "d", x: "x", y: "y", color: "z" }],
    },
    buffers: [new Float64Array([1, 2]), new Float32Array([1, 2, 3, 4, 5, Number.NaN])],
    values: {
      x: [10, 20, 30, 10, 20, 30],
      y: [1, 1, 1, 2, 2, 2],
      z: [1, 2, 3, 4, 5, null],
    },
  },
].map(({ buffers, ...item }) => ({ ...item, buffers: buffers.map(base64) }));

// ---- Fable's additions: lineage near its default budget, levels of groups, views by channels.

const team = [
  { region: "North", service: "api", day: 1, revenue: 10 },
  { region: "South", service: "web", day: 1, revenue: 20 },
  { region: "North", service: "web", day: 2, revenue: 30 },
  { region: "East", service: "api", day: 2, revenue: 40 },
  { region: "South", service: "api", day: 3, revenue: 50 },
  { region: "North", service: "api", day: 3, revenue: 60 },
];
const teamColumns = Object.fromEntries(
  Object.keys(team[0]).map((field) => [field, team.map((record) => record[field])]),
);
const TEAM_CHANNELS = {
  early: { where: ["<=", ["field", "day"], 2], holds: (r) => r.day <= 2 },
  api: { where: ["==", ["field", "service"], "api"], holds: (r) => r.service === "api" },
  later: { rows: [0, 3, 4, 5], holds: (_, i) => [0, 3, 4, 5].includes(i) },
};
const teamViews = {
  following: { selection: {} },
  listed: { selection: { channels: ["api"] } },
  excluding: { selection: { excluding: ["early", "later"] } },
};
const viewsItem = {
  name: "views by channels",
  spec: {
    data: {
      team: { columns: teamColumns },
      ...Object.fromEntries(
        Object.entries(teamViews).map(([name, view]) => [name, { source: "team", view }]),
      ),
      byRegion: {
        source: "following",
        groups: {
          by: ["region", "service"],
          ops: { revenue: { op: "sum", field: "revenue" }, n: { op: "count" } },
          level: "region",
        },
      },
      byService: {
        source: "following",
        groups: {
          by: ["region", "service"],
          ops: { revenue: { op: "sum", field: "revenue" }, n: { op: "count" } },
        },
      },
      total: {
        source: "following",
        totals: { ops: { revenue: { op: "sum", field: "revenue" }, n: { op: "count" } } },
      },
    },
    marks: [{ type: "bar", data: "byRegion", x: "region", y: "revenue" }],
  },
  // Every channel is made after the spec loaded: a view of every channel follows them all.
  steps: [[], ["early"], ["early", "api"], ["early", "api", "later"], ["later"]].map((set) => {
    const views = {
      following: set,
      listed: set.filter((channel) => channel === "api"),
      excluding: set.filter((channel) => channel !== "early" && channel !== "later"),
    };
    const held = Object.fromEntries(
      Object.entries(views).map(([view, channels]) => [
        view,
        team.flatMap((r, i) => (channels.every((c) => TEAM_CHANNELS[c].holds(r, i)) ? [i] : [])),
      ]),
    );
    const following = held.following;
    const level = (fields) =>
      [...new Set(team.map((r) => fields.map((f) => r[f]).join("\u0000")))].flatMap((key) => {
        const rows = following.filter((i) => fields.map((f) => team[i][f]).join("\u0000") === key);
        if (rows.length === 0) return [];
        const record = Object.fromEntries(fields.map((f) => [f, team[rows[0]][f]]));
        return [
          { ...record, revenue: rows.reduce((s, i) => s + team[i].revenue, 0), n: rows.length },
        ];
      });
    return {
      channels: Object.fromEntries(
        set.map((channel) => {
          const { where, rows } = TEAM_CHANNELS[channel];
          return [channel, where ? { where } : { rows }];
        }),
      ),
      views: held,
      byRegion: level(["region"]),
      byService: level(["region", "service"]),
      total: [{ revenue: following.reduce((s, i) => s + team[i].revenue, 0), n: following.length }],
    };
  }),
};

// A row selection highlighting groups of its rows through lineage, its indexes
// within its default budget (16 bytes a row, at least 64 KiB) by little: 0.1.0
// counts 86,100 bytes of its 96,000, and 2,400 groups would pass it.
const LINEAGE_ROWS = 6000;
const LINEAGE_GROUPS = 2100;
const lineageItem = {
  name: "lineage near its default budget",
  spec: {
    data: {
      sales: {
        columns: {
          g: Array.from({ length: LINEAGE_ROWS }, (_, i) => `g${i % LINEAGE_GROUPS}`),
          v: Array.from({ length: LINEAGE_ROWS }, (_, i) => i % 7),
        },
      },
      byGroup: { source: "sales", groups: { by: ["g"], ops: { s: { op: "sum", field: "v" } } } },
    },
    marks: [{ type: "bar", data: "byGroup", x: "g", y: "s" }],
    rowSelection: {
      data: "sales",
      channel: "c",
      selection: { kind: "predicate", expression: ["<", ["field", "v"], 3] },
    },
  },
  // The rows its predicate holds: v is the row's position modulo 7.
  selected: Array.from({ length: LINEAGE_ROWS }, (_, i) => i).filter((i) => i % 7 < 3),
};
const additions = [viewsItem, lineageItem];

// ---- Raw references and missing keys: what a spec names series, panels, and bands by.

const money = {
  columns: {
    month: ["Jan", "Jan", "Feb", "Feb"],
    region: ["North", "South", "North", "South"],
    revenue: [5, 6, 7, 8],
    cost: [2, 3, 4, 5],
  },
};
const MONEY_PAIRS = ["revenue", "cost"].flatMap((field) =>
  ["North", "South"].map((value) => [
    { mark: "money", series: { field, value } },
    `${field}, ${value}`,
  ]),
);
const missingRule = (field) => [{ match: field, includeMissingCategory: true, missing: "(none)" }];
const keys = [
  {
    name: "a pair's series",
    spec: {
      data: { money },
      marks: [
        {
          type: "bar",
          id: "money",
          data: "money",
          x: "month",
          y: ["revenue", "cost"],
          series: "region",
        },
      ],
      selection: {
        kind: "series",
        series: [{ mark: "money", series: { field: "cost", value: "South" } }],
      },
      locale: "en-US",
    },
    // A series per pair, field by field: each one's reference and label.
    series: MONEY_PAIRS,
    selected: [{ mark: "money", series: { field: "cost", value: "South" } }],
  },
  {
    name: "a missing category's series",
    spec: {
      data: {
        latency: {
          columns: { t: [0, 1, 2, 3], region: ["North", null, "South", null], v: [1, 2, 3, 4] },
        },
      },
      fields: missingRule("region"),
      marks: [{ type: "line", id: "l", data: "latency", x: "t", y: "v", series: "region" }],
      selection: { kind: "series", series: [{ mark: "l", series: null }] },
      locale: "en-US",
    },
    // Its key is null, never its text: the missing category's series comes after the others.
    series: [
      [{ mark: "l", series: "North" }, "North"],
      [{ mark: "l", series: "South" }, "South"],
      [{ mark: "l", series: null }, "(none)"],
    ],
    selected: [{ mark: "l", series: null }],
  },
  {
    name: "facet panels of a missing category beside its text",
    spec: {
      data: { d: { columns: { x: [0, 1, 2, 3], g: ["a", "[null]", null, "a"], v: [1, 2, 3, 4] } } },
      fields: missingRule("g"),
      facet: { field: "g" },
      marks: [{ type: "point", data: "d", x: "x", y: "v" }],
      locale: "en-US",
    },
    // Each panel's key, as state names it, and its header: the real "[null]" is a JSON array.
    panels: [
      ["a", "a"],
      ['["[null]"]', "[null]"],
      ["[null]", "(none)"],
    ],
  },
  {
    name: "a missing category in a category order",
    spec: {
      data: { d: { columns: { region: ["North", null, "South"], v: [1, 2, 3] } } },
      x: { domain: ["South", null, "North"] },
      marks: [{ type: "bar", data: "d", x: "region", y: "v" }],
      locale: "en-US",
    },
    // Listed, null takes its band there, with the rows missing the category.
    bands: ["South", null, "North"],
    omissions: [{ mark: 0, omissions: [] }],
  },
];

// ---- Aggregate states: values of a kind, and what an aggregate's rows held.

const tasks = {
  columns: {
    team: ["A", "A", "A", "A", "B"],
    month: ["Jan", "Jan", "Feb", "Feb", "Jan"],
    owner: ["Ann", "Ann", "Ann", "Bob", null],
    opened: {
      type: "time",
      values: ["2026-01-05", "2026-01-07", "2026-02-02", "2026-02-09", null],
    },
  },
};
const TASK_OPS = {
  owner: { op: "only", field: "owner" },
  firstOwner: { op: "first", field: "owner" },
  lastOpened: { op: "last", field: "opened" },
};
const day = (text) => Date.parse(`${text}T00:00:00Z`);
const one = (value) => ({ state: "one", value });
const NONE = { state: "none" };
const SEVERAL = { state: "several" };
const ABSENT = { state: "absent" };
const aggregates = [
  {
    name: "groups of only, first, and last",
    spec: {
      data: {
        tasks,
        byMonth: { source: "tasks", groups: { by: ["team", "month"], ops: TASK_OPS } },
      },
      marks: [],
    },
    // A table holds none and several alike, as missing: A's February owners disagree, B's is missing.
    byMonth: [
      { team: "A", month: "Jan", owner: "Ann", firstOwner: "Ann", lastOpened: day("2026-01-07") },
      { team: "A", month: "Feb", owner: null, firstOwner: "Ann", lastOpened: day("2026-02-09") },
      { team: "B", month: "Jan", owner: null, firstOwner: null, lastOpened: null },
    ],
  },
  {
    name: "a pivot's results of only, first, and last",
    data: { tasks },
    pivot: { rows: "team", pivot: "month", ops: TASK_OPS, totals: true },
    values: ["Jan", "Feb"],
    // [row, index, results]: -1 for a row's total, the totals row, and the grand total. First
    // and last are of the rows first and last in the view, which may miss the value (B's).
    results: [
      [0, 0, { owner: one("Ann"), firstOwner: one("Ann"), lastOpened: one(day("2026-01-07")) }],
      [0, 1, { owner: SEVERAL, firstOwner: one("Ann"), lastOpened: one(day("2026-02-09")) }],
      [0, -1, { owner: SEVERAL, firstOwner: one("Ann"), lastOpened: one(day("2026-02-09")) }],
      [1, 0, { owner: NONE, firstOwner: NONE, lastOpened: NONE }],
      [1, 1, { owner: ABSENT, firstOwner: ABSENT, lastOpened: ABSENT }],
      [1, -1, { owner: NONE, firstOwner: NONE, lastOpened: NONE }],
      [-1, 0, { owner: one("Ann"), firstOwner: one("Ann"), lastOpened: NONE }],
      [-1, 1, { owner: SEVERAL, firstOwner: one("Ann"), lastOpened: one(day("2026-02-09")) }],
      [-1, -1, { owner: SEVERAL, firstOwner: one("Ann"), lastOpened: NONE }],
    ],
  },
];

// ---- Slots in a band: pairs of value fields and a series stacked by part, marks of a dodge group.

const plan = {
  columns: { month: ["Jan", "Feb"], target: [10, 12], actual: [9, 13], forecast: [11, 12] },
};
const pairBars = (groupBy) => ({
  data: { money },
  marks: [
    {
      type: "bar",
      data: "money",
      x: "month",
      y: ["revenue", "cost"],
      series: "region",
      stack: { groupBy },
    },
  ],
  locale: "en-US",
});
// Each bar of the first band (January): [series, slot from the left, from, to] in data values.
const slots = [
  {
    name: "pairs stacked by value field",
    spec: pairBars("field"),
    bars: [
      ["revenue, North", 0, 0, 5],
      ["revenue, South", 0, 5, 11],
      ["cost, North", 1, 0, 2],
      ["cost, South", 1, 2, 5],
    ],
  },
  {
    name: "pairs stacked by series value",
    spec: pairBars("series"),
    bars: [
      ["revenue, North", 0, 0, 5],
      ["revenue, South", 1, 0, 6],
      ["cost, North", 0, 5, 7],
      ["cost, South", 1, 6, 9],
    ],
  },
  {
    name: "marks of a dodge group in one slot",
    spec: {
      data: { plan },
      marks: [
        {
          type: "bar",
          id: "target",
          data: "plan",
          x: "month",
          y: "target",
          dodge: { group: "sales" },
        },
        {
          type: "bar",
          id: "actual",
          data: "plan",
          x: "month",
          y: "actual",
          dodge: { group: "sales" },
        },
        { type: "bar", id: "forecast", data: "plan", x: "month", y: "forecast" },
      ],
      locale: "en-US",
    },
    // Target and actual overlay in one slot, from zero; the forecast stands beside them.
    bars: [
      ["target", 0, 0, 10],
      ["actual", 0, 0, 9],
      ["forecast", 1, 0, 11],
    ],
  },
];

// ---- One export with its report for each reason a mark leaves something out.

const d = (columns) => ({ d: { columns } });
const omissions = [
  {
    reason: "missing-category",
    spec: {
      data: d({ region: ["North", null, "South"], sales: [3, 4, 5] }),
      marks: [{ type: "bar", data: "d", x: "region", y: "sales" }],
    },
    omissions: [{ reason: "missing-category", unit: "row", count: 1, field: "region" }],
  },
  {
    reason: "missing-value",
    spec: {
      data: d({ t: [0, 1, 2, 3], v: [1, null, 3, 4] }),
      marks: [{ type: "line", data: "d", x: "t", y: "v" }],
    },
    omissions: [{ reason: "missing-value", unit: "row", count: 1, field: "v" }],
  },
  {
    reason: "non-positive-log",
    spec: {
      data: d({ x: [1, 2, 3], y: [10, 0, 100] }),
      marks: [{ type: "point", data: "d", x: "x", y: "y" }],
      y: { type: "log" },
    },
    omissions: [{ reason: "non-positive-log", unit: "row", count: 1, field: "y" }],
  },
  {
    reason: "time-break",
    spec: {
      // A Saturday among weekdays, on an axis leaving weekends out.
      data: d({
        t: { type: "time", values: ["2026-01-02", "2026-01-03", "2026-01-05"] },
        v: [1, 2, 3],
      }),
      marks: [{ type: "point", data: "d", x: "t", y: "v" }],
      x: { breaks: [{ weekdays: ["sat", "sun"] }] },
      timeZone: "UTC",
    },
    omissions: [{ reason: "time-break", unit: "row", count: 1 }],
  },
  {
    reason: "negative",
    spec: {
      data: d({ c: ["a", "b", "c"], v: [3, -1, 2] }),
      marks: [{ type: "pie", data: "d", category: "c", value: "v" }],
    },
    omissions: [{ reason: "negative", unit: "row", count: 1, field: "v" }],
  },
  {
    reason: "replaced",
    spec: {
      // Two rows at one cell: the later one is kept (reduce "last", the default).
      data: d({ x: ["a", "a", "b"], y: ["p", "p", "p"], z: [9, 1, 2] }),
      marks: [{ type: "heatmap", data: "d", x: "x", y: "y", color: "z" }],
    },
    omissions: [{ reason: "replaced", unit: "row", count: 1 }],
  },
  {
    reason: "cycle",
    spec: {
      // c to a closes a cycle through b; its flow sums two rows.
      data: d({ s: ["a", "b", "c", "c"], t: ["b", "c", "a", "a"], v: [1, 2, 3, 4] }),
      marks: [{ type: "sankey", data: "d", source: "s", target: "t", value: "v" }],
    },
    omissions: [{ reason: "cycle", unit: "flow", count: 1, sourceRows: 2 }],
  },
  {
    reason: "overflow",
    spec: {
      // Slice a's two rows sum past the largest number.
      data: d({ c: ["a", "a", "b"], v: [1.5e308, 1.5e308, 1] }),
      marks: [{ type: "pie", data: "d", category: "c", value: "v" }],
    },
    omissions: [{ reason: "overflow", unit: "slice", count: 1, sourceRows: 2 }],
  },
].map(({ reason, spec, omissions }) => ({
  reason,
  spec: { ...spec, locale: "en-US" },
  reports: [{ revision: 0, marks: [{ mark: 0, omissions }] }],
}));

// ---- Defaults of TypeScript APIs that no spec holds: how a grid model sorts.

const apiDefaults = [
  {
    name: "a grid model's sortMode",
    option: "sortMode",
    value: "auto",
    other: "manual",
    data: { tasks },
    columns: [{ field: "team" }, { field: "owner" }],
    sort: [{ field: "owner", order: "descending" }],
    // The source rows in the grid's order after setSort: sorted (missing last), or as supplied.
    rows: { auto: [3, 0, 1, 2, 4], manual: [0, 1, 2, 3, 4] },
  },
];

// ---- What the TypeScript encoder writes.

const typescriptSpec = {
  data: {
    d: {
      columns: {
        time: { type: "time", dtype: "float64", buffer: 0 },
        latency: { type: "number", dtype: "float32", buffer: 1 },
        service: { type: "category", codes: 2, dictionary: ["api", "web"] },
      },
    },
  },
  marks: [{ type: "line", data: "d", x: "time", y: "latency", color: "service" }],
};
const typescriptBuffers = [
  new Float64Array([Date.UTC(2026, 0, 5), Date.UTC(2026, 0, 6), Date.UTC(2026, 0, 7)]),
  new Float32Array([120.5, 98, 143.25]),
  new Int32Array([0, 1, 0]),
];

// ---- Python: to_spec() of the contracts' builders, its payloads and fragment, schema verdicts.

/** The rows' refusals, each of its spec with the options the check replaces. */
const refusals = rows.flatMap(({ spec, checks = [] }) =>
  checks
    .filter(({ check }) => check === "refused")
    .map((check) => [check, { ...spec, ...check.with }]),
);
const promisedSpecs = [
  ...rows.filter(({ spec }) => spec).map(({ spec }) => spec),
  ...contracts.map(({ spec }) => spec),
  ...defaults.flatMap(({ omitted, given, other }) => [omitted, given, other]),
  ...Object.values(panels),
  ...columns.map(({ spec }) => spec),
  ...additions.map(({ spec }) => spec),
  ...keys.map(({ spec }) => spec),
  aggregates[0].spec,
  ...slots.map(({ spec }) => spec),
  ...omissions.map(({ spec }) => spec),
  typescriptSpec,
];
const refusedSpecs = [
  ...contracts.filter(({ expect }) => expect.refused).map(({ spec }) => spec),
  ...refusals.map(([, spec]) => spec),
];
const python = spawnSync(
  "uv",
  ["run", "--group", "dev", "python", join(root, "scripts/freeze_compat.py")],
  {
    cwd: join(root, "python"),
    input: JSON.stringify({ specs: [...promisedSpecs, ...refusedSpecs] }),
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  },
);
assert.equal(python.status, 0, `freeze-compat: scripts/freeze_compat.py failed\n${python.stderr}`);
const made = JSON.parse(python.stdout);
const valid = new Map([...promisedSpecs, ...refusedSpecs].map((spec, i) => [spec, made.valid[i]]));
// Which refusals are of valid specs: those refused as unsupported a later release may lift.
for (const item of contracts) item.valid = valid.get(item.spec);
for (const [check, spec] of refusals) check.valid = valid.get(spec);
for (const spec of promisedSpecs)
  assert(
    valid.get(spec) || contracts.some((item) => item.spec === spec && item.expect.refused),
    `freeze-compat: a spec that should draw fails the JSON Schema: ${JSON.stringify(spec).slice(0, 200)}`,
  );
const drawn = CONTRACTS.cases.filter((c) => c.code === undefined && c.builder);
assert.equal(made.python.length, drawn.length);
const pythonSpecs = made.python.map(({ name, spec, buffers }, i) => ({
  name,
  contract: drawn[i].contract,
  builder: drawn[i].builder,
  spec,
  buffers,
  ...(drawn[i].legend && { legend: drawn[i].legend }),
}));

assert.deepEqual(Object.keys(made.examples).sort(), Object.keys(examples).sort());
for (const [contract, { name, spec, expect }] of Object.entries(examples)) {
  const written = made.examples[contract];
  // The same options and marks on columns encoded as buffers. A derived
  // table still names its inputs and carries its steps in the spec.
  for (const [key, value] of Object.entries(spec)) {
    if (key !== "data") assert.deepEqual(written.spec[key], value, `${name}: ${key}`);
    else
      for (const [table, source] of Object.entries(value))
        if (source.transform) assert.deepEqual(written.spec.data[table], source, name);
  }
  pythonSpecs.push({
    name,
    contract,
    builder: contract,
    ...written,
    expect: { draws: true, ...expect },
  });
}

// ---- The page's DOM events, from Chromium, on a page holding the frozen fragment.

/** A host whose payload is a spec of a later version, which this release refuses. */
const LATER = `<div id="later" data-herceg data-herceg-height="200"><template data-herceg-payload>${JSON.stringify(
  {
    protocol: 1,
    kind: "chart",
    spec: { version: 2, data: { d: { columns: { x: [0, 1] } } }, marks: [] },
    buffers: [],
  },
)}</template></div>`;

async function domEvents() {
  const page = `<!doctype html><html><head><meta charset="utf-8">${made.assets}
<script>
window.heard = [];
for (const type of ["ready", "error", "click", "select", "viewport", "edge", "rowselection", "visibility"])
  document.addEventListener("herceg:" + type, (event) => {
    if (type === "error") event.preventDefault();
    window.heard.push({ type: event.type, detail: event.detail });
  });
</script></head><body style="margin:0">${made.fragment}${LATER}</body></html>`;
  const server = createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (name === "/") {
      response.writeHead(200, { "content-type": "text/html" }).end(page);
      return;
    }
    const file = name.startsWith("/assets/") && join(made.assetDirectory, name.slice(8));
    if (!file || !existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/javascript" }).end(readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const tab = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await tab.goto(`http://127.0.0.1:${server.address().port}/`);
    const heard = (type, count = 1) =>
      tab.waitForFunction(
        ([type, count]) => window.heard.filter((e) => e.type === type).length >= count,
        [`herceg:${type}`, count],
      );
    await heard("ready");
    await heard("error");
    const entry = new URL(/src="([^"]+)"/.exec(made.assets)[1], "http://127.0.0.1/").pathname;
    // The chart's controller loads after its first frame; its edges are the controller's.
    await tab.evaluate(async (entry) => {
      const web = await import(entry);
      const chart = web.getChart(document.getElementById("frozen"));
      await chart.loading;
      window.chart = chart;
    }, entry);
    const at = await tab.evaluate(() => {
      const { chart } = window;
      const rect = chart.root.getBoundingClientRect();
      return [
        rect.left + chart.toPixel(2, { axis: "x" }),
        rect.top + chart.toPixel(2, { axis: "y" }),
      ];
    });
    await tab.mouse.click(at[0], at[1]);
    await heard("click");
    await tab.evaluate(() => {
      const { chart } = window;
      chart.select({ kind: "brush", x: [0.5, 1.5], y: null, lasso: null });
      chart.setViewport({ x: [1, 2] });
      chart.render();
      chart.setViewport({ x: [0, 1] });
      chart.render();
      chart.setHiddenKeys(["b"]);
    });
    for (const type of ["select", "rowselection", "viewport", "edge", "visibility"])
      await heard(type);
    const events = await tab.evaluate(() => window.heard);
    // The first of each, as the page heard it.
    return Object.fromEntries(
      ["ready", "error", "click", "select", "viewport", "edge", "rowselection", "visibility"].map(
        (type) => [`herceg:${type}`, events.find((e) => e.type === `herceg:${type}`).detail],
      ),
    );
  } finally {
    await browser.close();
    server.close();
  }
}
const events = await domEvents();

// ---- Write the corpus.

const ABOUT = {
  "corpus.json":
    'What herceg 0.1.0 wrote and read, frozen at its release candidate by scripts/freeze-compat.mjs, which never runs in CI. Every later release replays it (docs/compatibility.md, "How the promise is tested"). Each file says what its items hold and expect; promised says whether docs/compatibility.md promises what it holds, and the replay names which suites read it.',
};
const FILES = {
  "rows.json": {
    promised: true,
    about:
      "Each capability row's chart (test/contracts/fixtures/rows.json), as a spec over the rows' tables: every mark type, custom aside (a JavaScript function, which no spec holds). describes are parts of its text alternative. checks are what the chart does in the page: each names the capability, the top-level spec options it replaces (with), and what is expected. hover: the pointer at a place (data values, or an item by its label and text) reads these points, [label, row, text], and inside an item, nearer another's edge, the item it is in; fields: the tooltip field read there; keys: the first two announcements of ArrowRight; nothing: the pointer at its place reads nothing in that mode; described: the pointer across the plot and the arrow keys read nothing, and the description names what it draws; refused: the chart is refused with that code and path (valid says whether the shipped JSON Schema takes its spec: a valid one refused as unsupported may draw in a later release); brush and click: the gesture through those places (brushes at the plot's middle along the other axis; lassos through the outline) selects exactly those rows of the bound table's store, channel focus; beside: alone, a line of the samples selects rows by the gesture, and the mark beside it leaves them as they are.",
  },
  "contracts.json": {
    promised: true,
    about:
      "The spec contracts and the charts of scripts/compat-charts.mjs, each a spec with its data: drawn (with the legend's labels where given), or refused with a code, a path, and the stage (load: loadSpec throws; draw: drawing the loaded chart does). weeks lists calculated bucket starts in epoch milliseconds, omittedLayers the layers an export omits, itemRows the rows named by each item key. valid says whether the shipped JSON Schema takes the spec. A valid spec refused as unsupported may draw in a later release; every other refusal stays.",
  },
  "python.json": {
    promised: true,
    about:
      "What Python's to_spec() wrote for each drawing contract case with a builder: the chart's data (data), then the builder's options for hg.Chart and its methods' calls (an object with \"hg\" is that class of herceg's, made with \"args\"), and the spec and buffers (base64) it wrote. A string builder names a chart of python/tests/compat_charts.py, with its own data and the expectations of contracts.json. Each loads with its buffers and draws, with the legend's labels where given. Python wrote them; what later releases write for these charts may differ.",
  },
  "cross-filter.json": {
    promised: true,
    about:
      "The data guide's cross-filtered dashboard (packages/herceg/test/fixtures/cross-filter.json), its four panels over one table of sales and one selection store: each panel's view leaves out its own channel, and groups its rows. Each step sets the store's channels (a condition, where, or rows), and each panel's view then shows the rows of sales listed (shown) and its groups table these rows, in the order their keys first appeared. The grid channel is one no spec names, made after the specs loaded.",
  },
  "defaults.json": {
    promised: true,
    about:
      "Documented defaults (test/contracts/fixtures/defaults.json, then omissionCaption, includeMissingCategory, and dodge on bars, box plots, and points): a spec leaving an option out (omitted) draws as the one giving its default (given), and otherwise than the one giving another value (other), drawn by the same release as static SVG in a local time zone that is neither UTC nor other's.",
  },
  "keys.json": {
    promised: true,
    about:
      "What a spec names series, panels, and bands by. series: each series the chart draws, in order, as [the reference naming it, its label]; selected: the references the spec's selection of series resolves to in a mounted chart; panels: each facet panel's key (what state names a panel by) and its header; bands: a category axis' bands in order, null for the missing category; omissions: the chart's report.",
  },
  "aggregates.json": {
    promised: true,
    about:
      "Aggregates of a category and a time field. A groups table's records (byMonth), none and several held alike as missing (null); then a pivot (herceg/pivot's pivotRows over a row view of the table, with these options) whose crosstab has these values, in column order, and whose result(row, index, aggregate) is as listed, -1 standing for a row's total, the totals row, and the grand total: one with its value, none, several, or absent. Result states keep their meaning in every release; a minor may add states.",
  },
  "slots.json": {
    promised: true,
    about:
      "Marks of several value fields split by a series field, stacked by value field or by series value, and marks of one dodge group. bars: each bar of the first category's band as [series label, slot, from, to]: its slot counts the distinct places in the band from the left, and from and to are its ends in data values. Where slots stand and how wide they are is look.",
  },
  "omissions.json": {
    promised: true,
    about:
      "One export with report: true (specToSVG) for each reason a mark leaves rows out, but limit: a radar's spokes past what it draws, which no spec reaches, since a spec's radar of fewer than 3 or more than 100 spokes is refused as it loads. reports: what the export returned. A reason and a unit keep their meaning; a minor may add reasons and units, and counts follow what a release draws, so a release that draws more counts less.",
  },
  "api-defaults.json": {
    promised: true,
    about:
      "Defaults of stable TypeScript APIs that no spec holds: a grid model (herceg/grid's createGridModel over a row view of the table, with these columns) leaving the option out behaves as the one giving value, and otherwise than the one giving other: after setSort(sort), rows lists the source rows in the grid's order under each. Stable APIs follow the release table: before 1.0 a minor may change them, with a changelog entry.",
  },
  "columns.json": {
    promised: true,
    about:
      "One spec of each column form, with its buffers (base64): each table's fields read these values (epoch milliseconds for times, null for missing values; a geometry column its rows' shape codes, and its shapes as given).",
  },
  "additions.json": {
    promised: true,
    about:
      "Views by channels (every channel, those listed, and all but those excluded), groups at a level and at the last, and totals, over a table whose store's channels are all made after the spec loaded: each step sets them, and each view then shows those rows, each groups table those records in the order their keys first appeared, and the totals that one row. Then a chart highlighting groups of rows through lineage, its indexes within its default budget: it draws, and its selection holds these rows (selected); the release that froze it highlights through lineage, and a later one counting its indexes otherwise may instead draw without highlighting through lineage, saying so once.",
  },
  "payloads.json": {
    promised: true,
    about:
      "One payload from each encoder (payloads/): TypeScript's encodePayload, Python's herceg.web.payload, and the Streamlit component's, whose header has fields of its own that other readers ignore. Each decodes to protocol 1 with this spec and these buffers (base64), and draws.",
  },
  "fragment.html": {
    promised: false,
    about:
      "The inline fragment Python's herceg.web.fragment wrote. Experimental at 0.1, with herceg/web: frozen for reference, not promised.",
  },
  "events.json": {
    promised: false,
    about:
      "The detail of each documented DOM event, as a page holding fragment.html heard them: a click on the line, a brush selecting rows, a view nearing its limits, a series hidden, and a host holding a spec of version 2 refused. Experimental at 0.1, with herceg/web: frozen for reference, not promised. basis and revision values are the page's own.",
  },
};

rmSync(directory, { recursive: true, force: true });
mkdirSync(join(directory, "payloads"), { recursive: true });
/**
 * JSON indented by objects: what fits in a line of 100 is written on one,
 * as are arrays of values (and of arrays of values), however long.
 */
function stringify(value, indent = "") {
  const flat = (v) => v === null || typeof v !== "object";
  const line = JSON.stringify(value);
  if (flat(value) || indent.length + line.length <= 100) return line;
  if (Array.isArray(value) && value.every((v) => flat(v) || (Array.isArray(v) && v.every(flat))))
    return line;
  const inner = `${indent}  `;
  const entries = Array.isArray(value)
    ? value.map((v) => `${inner}${stringify(v, inner)}`)
    : Object.entries(value).map(([k, v]) => `${inner}${JSON.stringify(k)}: ${stringify(v, inner)}`);
  if (entries.length === 0) return Array.isArray(value) ? "[]" : "{}";
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  return `${open}\n${entries.join(",\n")}\n${indent}${close}`;
}
const write = (name, value) => writeFileSync(join(directory, name), `${stringify(value)}\n`);
write("corpus.json", {
  release,
  about: ABOUT["corpus.json"],
  files: Object.fromEntries(
    Object.entries(FILES).map(([name, { promised }]) => [name, { promised }]),
  ),
});
write("rows.json", { about: FILES["rows.json"].about, items: rows });
write("contracts.json", { about: FILES["contracts.json"].about, items: contracts });
write("python.json", {
  about: FILES["python.json"].about,
  data: CONTRACTS.data,
  items: pythonSpecs,
});
write("cross-filter.json", { about: FILES["cross-filter.json"].about, ...crossFilter });
write("defaults.json", { about: FILES["defaults.json"].about, items: defaults });
write("columns.json", { about: FILES["columns.json"].about, items: columns });
write("additions.json", { about: FILES["additions.json"].about, items: additions });
write("keys.json", { about: FILES["keys.json"].about, items: keys });
write("aggregates.json", { about: FILES["aggregates.json"].about, items: aggregates });
write("slots.json", { about: FILES["slots.json"].about, items: slots });
write("omissions.json", { about: FILES["omissions.json"].about, items: omissions });
write("api-defaults.json", { about: FILES["api-defaults.json"].about, items: apiDefaults });
const payloads = {
  typescript: encodePayload(typescriptSpec, typescriptBuffers),
  python: Buffer.from(made.payload, "base64"),
  streamlit: Buffer.from(made.streamlit, "base64"),
};
for (const [name, bytes] of Object.entries(payloads))
  writeFileSync(join(directory, "payloads", `${name}.bin`), bytes);
write("payloads.json", {
  about: FILES["payloads.json"].about,
  items: [
    {
      name: "typescript",
      file: "payloads/typescript.bin",
      spec: typescriptSpec,
      buffers: typescriptBuffers.map(base64),
    },
    ...["python", "streamlit"].map((name) => ({
      name,
      file: `payloads/${name}.bin`,
      spec: made.web.spec,
      buffers: made.web.buffers,
    })),
  ],
});
writeFileSync(join(directory, "fragment.html"), `${made.fragment}\n`);
write("events.json", { about: FILES["events.json"].about, events });
console.log(
  `freeze-compat: wrote test/compat/v${release}: ${rows.length} rows, ${contracts.length} contract cases, ${pythonSpecs.length} Python specs, ${steps.length} cross-filter steps, ${defaults.length} defaults, ${columns.length} column forms, ${additions.length} additions, ${keys.length} keys, ${aggregates.length} aggregates, ${slots.length} slots, ${omissions.length} omission reports, ${apiDefaults.length} API defaults, ${Object.keys(payloads).length} payloads, a fragment, ${Object.keys(events).length} DOM events`,
);
